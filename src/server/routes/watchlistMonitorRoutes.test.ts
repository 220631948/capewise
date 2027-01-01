/**
 * ============================================================
 * FILE: src/server/routes/watchlistMonitorRoutes.test.ts
 * PURPOSE:
 *   Integration tests for `POST /api/watchlists/monitor/run` and
 *   `POST /api/watchlists/monitor/batch`:
 *   - Unauthenticated requests receive HTTP 401
 *   - Cross-user watchlist IDs are rejected with HTTP 403
 *   - Invalid, degenerate, and Null-Island bboxes return HTTP 400
 *   - CoCT Building Plan Approvals & Zoning FeatureServers are queried with
 *     esriGeometryEnvelope (inSR=4326, outSR=4326), creating unread match_logs
 *     with sourceRegister, changeSummary, retrievedAt, and verified tenantId
 *   - Re-running with identical upstream responses creates 0 duplicate match_logs
 *   - Batch route fails closed with HTTP 503 when secret is unset, 401 on wrong
 *     secret, and processes bounded batches with cursor pagination
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP status codes, authz boundaries, spatial validation,
 *     upstream query parameters, deduplication, and batch pagination
 *
 * ARCHITECTURE ROLE:
 *   Automated route & service contract test for watchlist spatial monitoring.
 *
 * KEY ELEMENTS:
 *   - In-memory WatchlistMonitorStore + stubbed fetch + Express test server
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./watchlistMonitorRoutes.ts
 *   - ../services/watchlistMonitorService.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests against mounted createWatchlistMonitorRouter
 *   Output: Verified HTTP responses, stored monitor state, and match_logs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added tests for deterministic `match_logs` IDs, retry
 *     idempotency after `saveMonitorState` failure, stale hash pruning and key
 *     caps, non-merge state writes, `FieldPath.documentId()` deleted-cursor
 *     pagination, concurrent register queries, and time-bounded batching.
 *   - 2026-12-29: Initial test suite for Express bbox watchlist monitoring.
 *   - 2026-12-30: Added regression tests for bounded concurrency, parallel
 *     register polling, deterministic ordering, and in-flight tenantCache
 *     coalescing/eviction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { createWatchlistMonitorRouter } from './watchlistMonitorRoutes.ts';
import {
  boundMonitorStateHashes,
  buildDeterministicMatchLogId,
  createFirestoreWatchlistMonitorStore,
  runBatchWatchlistMonitor,
  runUserWatchlistMonitor,
  WATCHLIST_MONITOR_MAX_STATE_KEYS,
  type MonitorMatchLogEntry,
  type StoredWatchlist,
  type WatchlistMonitorStateDoc,
  type WatchlistMonitorStore,
} from '../services/watchlistMonitorService.ts';
import type { AuthedRequest } from '../authGuard.ts';

function createInMemoryStore(seed: {
  watchlists: StoredWatchlist[];
  userTenants: Record<string, string | null>;
}) {
  const watchlists = new Map<string, StoredWatchlist>(
    seed.watchlists.map((w) => [w.id, w]),
  );
  const monitorStates = new Map<string, WatchlistMonitorStateDoc>();
  const matchLogs: MonitorMatchLogEntry[] = [];

  const store: WatchlistMonitorStore = {
    getWatchlistById: async (id) => watchlists.get(id) ?? null,
    getWatchlistsByOwner: async (ownerUid) =>
      Array.from(watchlists.values()).filter((w) => w.ownerUid === ownerUid),
    listAlertEnabledWatchlistsBatch: async (limit, cursor) => {
      const eligible = Array.from(watchlists.values())
        .filter((w) => w.alertsEnabled)
        .sort((a, b) => a.id.localeCompare(b.id));
      let startIdx = 0;
      if (cursor) {
        const idx = eligible.findIndex((w) => w.id === cursor);
        startIdx = idx >= 0 ? idx + 1 : 0;
      }
      const page = eligible.slice(startIdx, startIdx + limit);
      const hasMore = startIdx + limit < eligible.length;
      return {
        watchlists: page,
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
      };
    },
    getUserTenantId: async (ownerUid) => seed.userTenants[ownerUid] ?? null,
    getMonitorState: async (watchlistId) => monitorStates.get(watchlistId) ?? null,
    saveMonitorState: async (state) => {
      monitorStates.set(state.watchlistId, {
        ...state,
        recordHashes: { ...state.recordHashes },
      });
    },
    commitMatchLogs: async (entries) => {
      matchLogs.push(...entries);
    },
  };

  return { store, monitorStates, matchLogs };
}

function createFakeAuthMiddleware(): RequestHandler {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'missing bearer token', code: 'UNAUTHENTICATED' });
      return;
    }
    const uid = authHeader.slice('Bearer '.length).trim();
    if (!uid) {
      res.status(401).json({ error: 'invalid token', code: 'UNAUTHENTICATED' });
      return;
    }
    (req as AuthedRequest).auth = {
      decodedToken: { uid } as AuthedRequest['auth']['decodedToken'],
      identity: {
        uid,
        role: 'standard_user',
        email: `${uid}@example.com`,
        isSuperAdmin: false,
      },
    };
    next();
  };
}

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function createStubCoctFetch(capturedUrls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    capturedUrls.push(url);

    if (url.includes('Building_Plan_Approvals')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                Case_ID: 'BP-2026-001',
                ERF_Number: 1234,
                Suburb: 'CAMPS BAY',
                Case_Type: 'Building Plan',
                Type_of_Work_Description: 'New double-storey dwelling',
                Submission_Date: Date.UTC(2026, 4, 10),
                Approval_Date: Date.UTC(2026, 5, 15),
                Area_of_New_Work: 280,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes('/Zoning/FeatureServer/0/query')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 77,
              geometry: null,
              properties: {
                OBJECTID: 77,
                SL_LAND_PRCL_KEY: 'PRCL-99',
                LU_IZNG_CD_KEY: 'GR4',
                INT_ZONE_DESC: 'General Residential Subzone 4',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    }

    if (url.includes('/Property/FeatureServer/0/query')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 1,
              geometry: null,
              properties: {
                SL_LAND_PRCL_KEY: 'PRCL-99',
                PRTY_NMBR: '5678',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'GR4',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    }

    return new Response(JSON.stringify({ features: [] }), { status: 200 });
  }) as typeof fetch;
}

describe('Watchlist monitoring Express routes', () => {
  it('returns 401 when unauthenticated, 403 for cross-user watchlistId, and 400 for invalid/Null-Island bbox', async () => {
    const { store } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-alice',
          ownerUid: 'alice',
          name: 'Alice Watchlist',
          alertsEnabled: true,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
        },
        {
          id: 'wl-bob',
          ownerUid: 'bob',
          name: 'Bob Watchlist',
          alertsEnabled: true,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
        },
      ],
      userTenants: { alice: 'tenant-a', bob: 'tenant-b' },
    });

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl: createStubCoctFetch([]),
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Unauthenticated -> 401
      const unauthRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watchlistId: 'wl-alice' }),
      });
      assert.equal(unauthRes.status, 401);

      // 2. Cross-user watchlistId -> 403
      const crossUserRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-bob' }),
      });
      assert.equal(crossUserRes.status, 403);

      // 3. Invalid inverted bbox -> 400
      const invertedRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-alice', bbox: [18.40, -33.97, 18.36, -33.93] }),
      });
      assert.equal(invertedRes.status, 400);

      // 4. Null-Island bbox -> 400
      const nullIslandRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-alice', bbox: [-0.00001, -0.00001, 0.00001, 0.00001] }),
      });
      assert.equal(nullIslandRes.status, 400);
    });
  });

  it('detects building plan & zoning changes using esriGeometryEnvelope (4326), writes unread match_logs with provenance, and produces zero duplicates on rerun', async () => {
    const capturedUrls: string[] = [];
    const { store, matchLogs, monitorStates } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-cb',
          ownerUid: 'alice',
          name: 'Camps Bay AOI',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans', 'zoning'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl: createStubCoctFetch(capturedUrls),
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // First run -> detects 1 building plan + 1 zoning change
      const firstRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-cb' }),
      });
      assert.equal(firstRes.status, 200);
      const firstBody = (await firstRes.json()) as {
        checkedWatchlists: number;
        createdMatchLogs: number;
      };
      assert.equal(firstBody.checkedWatchlists, 1);
      assert.equal(firstBody.createdMatchLogs, 2);
      assert.equal(matchLogs.length, 2);

      // Verify esriGeometryEnvelope + inSR=4326 + outSR=4326 on all upstream queries
      assert.ok(capturedUrls.length >= 2);
      for (const u of capturedUrls) {
        assert.ok(u.includes('geometryType=esriGeometryEnvelope'), `Expected esriGeometryEnvelope in ${u}`);
        assert.ok(u.includes('inSR=4326'), `Expected inSR=4326 in ${u}`);
        assert.ok(u.includes('outSR=4326'), `Expected outSR=4326 in ${u}`);
      }

      const bpLog = matchLogs.find((m) => m.sourceRegister === 'building_plans');
      const zLog = matchLogs.find((m) => m.sourceRegister === 'zoning');
      assert.ok(bpLog, 'Expected building_plans match_log');
      assert.equal(bpLog.read, false);
      assert.equal(bpLog.ownerUid, 'alice');
      assert.equal(bpLog.tenantId, 'tenant-a');
      assert.equal(bpLog.erfNumber, '1234');
      assert.equal(bpLog.retrievedAt, '2026-12-29T10:00:00.000Z');
      assert.match(bpLog.changeSummary, /BP-2026-001/);

      assert.ok(zLog, 'Expected zoning match_log');
      assert.equal(zLog.read, false);
      assert.equal(zLog.erfNumber, '5678');
      assert.equal(zLog.allotmentArea, 'CAMPS BAY');
      assert.match(zLog.changeSummary, /GR4/);

      assert.ok(monitorStates.has('wl-cb'), 'Monitor state hashes should be persisted');

      // Second run with identical upstream responses -> 0 new match_logs
      const secondRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-cb' }),
      });
      assert.equal(secondRes.status, 200);
      const secondBody = (await secondRes.json()) as { createdMatchLogs: number };
      assert.equal(secondBody.createdMatchLogs, 0);
      assert.equal(matchLogs.length, 2, 'Zero duplicate match_logs should be created');
    });
  });

  it('fails closed with 503 when scheduler secret is unset, 401 on wrong secret, and paginates bounded batches', async () => {
    const { store } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-1',
          ownerUid: 'alice',
          name: 'WL 1',
          alertsEnabled: true,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-2',
          ownerUid: 'bob',
          name: 'WL 2',
          alertsEnabled: true,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-3-disabled',
          ownerUid: 'bob',
          name: 'WL 3 Disabled',
          alertsEnabled: false,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
      ],
      userTenants: { alice: 'tenant-a', bob: 'tenant-b' },
    });

    // Unset secret -> HTTP 503
    const unconfiguredRouter = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      getSchedulerSecret: () => undefined,
      fetchImpl: createStubCoctFetch([]),
    });

    await withTestServer(unconfiguredRouter, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 1 }),
      });
      assert.equal(res.status, 503);
    });

    // Configured secret -> 401 on wrong secret, 200 with pagination on valid secret
    const configuredRouter = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      getSchedulerSecret: () => 'super-secret-cron-token',
      fetchImpl: createStubCoctFetch([]),
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(configuredRouter, async (baseUrl) => {
      const badRes = await fetch(`${baseUrl}/api/watchlists/monitor/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-watchlist-monitor-secret': 'wrong-token',
        },
        body: JSON.stringify({ limit: 1 }),
      });
      assert.equal(badRes.status, 401);

      const page1Res = await fetch(`${baseUrl}/api/watchlists/monitor/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-watchlist-monitor-secret': 'super-secret-cron-token',
        },
        body: JSON.stringify({ limit: 1 }),
      });
      assert.equal(page1Res.status, 200);
      const page1 = (await page1Res.json()) as {
        processed: number;
        createdMatchLogs: number;
        nextCursor: string | null;
      };
      assert.equal(page1.processed, 1);
      assert.equal(page1.createdMatchLogs, 1);
      assert.equal(page1.nextCursor, 'wl-1');

      const page2Res = await fetch(`${baseUrl}/api/watchlists/monitor/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-watchlist-monitor-secret': 'super-secret-cron-token',
        },
        body: JSON.stringify({ limit: 1, cursor: page1.nextCursor }),
      });
      assert.equal(page2Res.status, 200);
      const page2 = (await page2Res.json()) as {
        processed: number;
        createdMatchLogs: number;
        nextCursor: string | null;
      };
      assert.equal(page2.processed, 1);
      assert.equal(page2.createdMatchLogs, 1);
      assert.equal(page2.nextCursor, null);
    });
  });

  it('uses deterministic match_logs document IDs so retry after saveMonitorState failure writes at most one doc per change', async () => {
    const writtenMatchLogs = new Map<string, MonitorMatchLogEntry>();
    let failSaveState = true;

    const mockDb = {
      collection(name: string) {
        if (name === 'match_logs') {
          return {
            doc(id?: string) {
              assert.ok(typeof id === 'string' && id.startsWith('ml_'), `Expected deterministic ID, got ${String(id)}`);
              return { id };
            },
          };
        }
        if (name === 'watchlist_monitor_state') {
          return {
            doc(id: string) {
              return {
                async set(data: WatchlistMonitorStateDoc, options?: unknown) {
                  assert.equal(
                    options,
                    undefined,
                    'saveMonitorState must overwrite without { merge: true } so pruned keys are removed',
                  );
                  if (failSaveState) {
                    throw new Error('Simulated saveMonitorState failure');
                  }
                  void id;
                  void data;
                },
              };
            },
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
      batch() {
        const staged: Array<{ id: string; data: MonitorMatchLogEntry }> = [];
        return {
          set(ref: { id: string }, data: MonitorMatchLogEntry) {
            staged.push({ id: ref.id, data });
          },
          async commit() {
            for (const item of staged) {
              writtenMatchLogs.set(item.id, item.data);
            }
          },
        };
      },
    } as unknown as Firestore;

    const firestoreStore = createFirestoreWatchlistMonitorStore(mockDb);
    const { store: memStore } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-idempotent',
          ownerUid: 'alice',
          name: 'Idempotent WL',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const hybridStore: WatchlistMonitorStore = {
      ...memStore,
      commitMatchLogs: firestoreStore.commitMatchLogs,
      saveMonitorState: firestoreStore.saveMonitorState,
    };

    const deps = {
      store: hybridStore,
      fetchImpl: createStubCoctFetch([]),
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    };

    // Run 1: commitMatchLogs succeeds, saveMonitorState fails
    await assert.rejects(
      () => runUserWatchlistMonitor({ ownerUid: 'alice', watchlistId: 'wl-idempotent' }, deps),
      /Simulated saveMonitorState failure/,
    );
    assert.equal(writtenMatchLogs.size, 1);

    // Run 2 (retry): saveMonitorState succeeds; deterministic doc ID prevents duplicate match_logs
    failSaveState = false;
    await runUserWatchlistMonitor({ ownerUid: 'alice', watchlistId: 'wl-idempotent' }, deps);
    assert.equal(writtenMatchLogs.size, 1, 'Retry after saveMonitorState failure must produce at most 1 match_logs doc');

    const [docId, savedEntry] = Array.from(writtenMatchLogs.entries())[0];
    assert.equal(
      docId,
      buildDeterministicMatchLogId({
        watchlistId: savedEntry.watchlistId,
        sourceRegister: savedEntry.sourceRegister,
        erfNumber: savedEntry.erfNumber,
        changeFingerprint: savedEntry.changeHash,
      }),
    );
  });

  it('prunes stale hashes on successful registers, preserves hashes on failed registers, and bounds retained key count', async () => {
    const { store, monitorStates } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-prune',
          ownerUid: 'alice',
          name: 'Prune WL',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans', 'zoning'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    // Seed stale keys for both registers
    monitorStates.set('wl-prune', {
      watchlistId: 'wl-prune',
      ownerUid: 'alice',
      lastCheckedAt: '2026-12-28T10:00:00.000Z',
      recordHashes: {
        'building_plans:STALE-BP': 'old-bp-hash',
        'zoning:STALE-ZONE': 'old-zone-hash',
      },
    });

    // Building plans succeeds with BP-2026-001; zoning fails with 503
    const partialFailFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/Zoning/FeatureServer/0/query')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return createStubCoctFetch([])(input);
    }) as typeof fetch;

    await runUserWatchlistMonitor(
      { ownerUid: 'alice', watchlistId: 'wl-prune' },
      { store, fetchImpl: partialFailFetch, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    const updatedState = monitorStates.get('wl-prune');
    assert.ok(updatedState);
    assert.equal('building_plans:STALE-BP' in updatedState.recordHashes, false, 'Stale building_plans key must be pruned');
    assert.ok('building_plans:BP-2026-001' in updatedState.recordHashes, 'Active building_plans key must be retained');
    assert.equal(
      updatedState.recordHashes['zoning:STALE-ZONE'],
      'old-zone-hash',
      'Failed register keys must be preserved',
    );

    // Verify boundMonitorStateHashes caps retained keys well below 1 MiB
    const oversized: Record<string, string> = {};
    for (let i = 0; i < WATCHLIST_MONITOR_MAX_STATE_KEYS + 200; i += 1) {
      oversized[`building_plans:BP-${String(i).padStart(5, '0')}`] = 'a'.repeat(24);
    }
    const bounded = boundMonitorStateHashes(oversized);
    assert.equal(Object.keys(bounded).length, WATCHLIST_MONITOR_MAX_STATE_KEYS);
    assert.ok(Buffer.byteLength(JSON.stringify(bounded), 'utf8') < 256 * 1024);
  });

  it('listAlertEnabledWatchlistsBatch advances past a deleted cursor ID using FieldPath.documentId()', async () => {
    const docs = [
      { id: 'wl-1', data: () => ({ ownerUid: 'a', name: '1', alertsEnabled: true, filters: {} }) },
      // wl-2 was deleted!
      { id: 'wl-3', data: () => ({ ownerUid: 'a', name: '3', alertsEnabled: true, filters: {} }) },
      { id: 'wl-4', data: () => ({ ownerUid: 'a', name: '4', alertsEnabled: true, filters: {} }) },
    ];

    let capturedOrderBy: unknown;
    let capturedStartAfter: unknown;
    let docLookupCalled = false;

    const mockDb = {
      collection(name: string) {
        assert.equal(name, 'watchlists');
        let limitVal = 10;
        let startAfterVal: string | undefined;
        const queryObj = {
          where() {
            return queryObj;
          },
          orderBy(field: unknown) {
            capturedOrderBy = field;
            return queryObj;
          },
          limit(n: number) {
            limitVal = n;
            return queryObj;
          },
          startAfter(cursor: unknown) {
            capturedStartAfter = cursor;
            startAfterVal = String(cursor);
            return queryObj;
          },
          async get() {
            const filtered = startAfterVal
              ? docs.filter((d) => d.id > startAfterVal!)
              : docs;
            return { docs: filtered.slice(0, limitVal) };
          },
        };
        return {
          where: () => queryObj,
          doc() {
            docLookupCalled = true;
            throw new Error('Must not look up cursor document via .doc(cursor).get()');
          },
        };
      },
    } as unknown as Firestore;

    const store = createFirestoreWatchlistMonitorStore(mockDb);
    const page = await store.listAlertEnabledWatchlistsBatch(2, 'wl-2');

    assert.equal(docLookupCalled, false, 'Deleted-cursor pagination must not call .doc(cursor).get()');
    assert.deepEqual(capturedOrderBy, FieldPath.documentId());
    assert.equal(capturedStartAfter, 'wl-2');
    assert.deepEqual(
      page.watchlists.map((w) => w.id),
      ['wl-3', 'wl-4'],
      'Pagination must advance past deleted cursor wl-2 instead of restarting at wl-1',
    );
    assert.equal(page.nextCursor, null);
  });

  it('runBatchWatchlistMonitor runs watchlists with bounded concurrency and stops cleanly when wall-clock budget expires', async () => {
    const watchlists: StoredWatchlist[] = Array.from({ length: 6 }, (_, i) => ({
      id: `wl-${i + 1}`,
      ownerUid: 'alice',
      name: `WL ${i + 1}`,
      alertsEnabled: true,
      filters: {
        bbox: [18.36, -33.97, 18.40, -33.93],
        externalRegisters: ['building_plans'],
      },
    }));

    const { store } = createInMemoryStore({
      watchlists,
      userTenants: { alice: 'tenant-a' },
    });

    let inFlight = 0;
    let maxInFlight = 0;
    let simulatedNowMs = Date.parse('2026-12-30T10:00:00.000Z');

    const delayedFetch = (async (input: string | URL | Request) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      // Advance simulated clock by 60ms per completed upstream call
      simulatedNowMs += 60;
      return createStubCoctFetch([])(input);
    }) as typeof fetch;

    const batchSummary = await runBatchWatchlistMonitor(
      { limit: 6 },
      {
        store,
        fetchImpl: delayedFetch,
        now: () => new Date(simulatedNowMs),
        batchConcurrency: 2,
        batchBudgetMs: 100,
      },
    );

    assert.equal(maxInFlight, 2, 'Watchlists must execute with bounded concurrency = 2');
    assert.equal(batchSummary.processed, 2, 'Batch must stop cleanly after chunk 1 when budget expires');
    assert.equal(
      batchSummary.nextCursor,
      'wl-2',
      'nextCursor must return the last completed watchlist ID for resumable pagination',
    );
  });

  it('evaluateWatchlist queries building_plans and zoning concurrently via Promise.all', async () => {
    const { store } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-concurrent-registers',
          ownerUid: 'alice',
          name: 'Concurrent Registers WL',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans', 'zoning'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    let inFlight = 0;
    let maxInFlight = 0;
    const concurrentFetch = (async (input: string | URL | Request) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return createStubCoctFetch([])(input);
    }) as typeof fetch;

    const summary = await runUserWatchlistMonitor(
      { ownerUid: 'alice', watchlistId: 'wl-concurrent-registers' },
      { store, fetchImpl: concurrentFetch, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    assert.equal(summary.checkedWatchlists, 1);
    assert.ok(
      maxInFlight >= 2,
      `Expected building_plans and zoning queries to run concurrently (maxInFlight >= 2), got ${maxInFlight}`,
    );
  });

  it('populates upstreamErrors when Zoning FeatureServer returns HTTP 200 ArcGIS error payload instead of silently returning zero changes', async () => {
    const { store, matchLogs } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-err',
          ownerUid: 'alice',
          name: 'Camps Bay Zoning Error Watchlist',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['zoning'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const http200ArcGisErrorFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/Zoning/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 500,
              message: 'Error performing query operation',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/geo+json' },
      });
    }) as typeof fetch;

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl: http200ArcGisErrorFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer alice',
        },
        body: JSON.stringify({ watchlistId: 'wl-err' }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        checkedWatchlists: number;
        createdMatchLogs: number;
        results: Array<{ watchlistId: string; upstreamErrors: string[] }>;
      };
      assert.equal(body.checkedWatchlists, 1);
      assert.equal(body.createdMatchLogs, 0);
      assert.equal(matchLogs.length, 0);
      assert.deepEqual(
        body.results[0]?.upstreamErrors,
        ['zoning:upstream_error'],
        'HTTP 200 ArcGIS error payload must populate upstreamErrors instead of silently returning zero changes',
      );
    });
  });
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Watchlist monitoring concurrency and parallel register polling', () => {
  it('bounds batch concurrency, overlaps I/O, preserves input order, and isolates per-watchlist errors', async () => {
    const watchlists: StoredWatchlist[] = Array.from({ length: 12 }, (_, idx) => {
      const id = `wl-${String(idx + 1).padStart(2, '0')}`;
      return {
        id,
        ownerUid: `user-${idx % 4}`,
        name: `Watchlist ${idx + 1}`,
        alertsEnabled: true,
        filters: {
          // Intentionally invalidate wl-04 to test per-watchlist error isolation in order
          bbox: idx === 3 ? [18.40, -33.97, 18.36, -33.93] : [18.36, -33.97, 18.40, -33.93],
          externalRegisters: ['building_plans'],
        },
      };
    });

    const { store: baseStore } = createInMemoryStore({
      watchlists,
      userTenants: {
        'user-0': 'tenant-0',
        'user-1': 'tenant-1',
        'user-2': 'tenant-2',
        'user-3': 'tenant-3',
      },
    });

    let activeWatchlists = 0;
    let maxActiveWatchlists = 0;
    let activeFetches = 0;
    let maxActiveFetches = 0;

    const store: WatchlistMonitorStore = {
      ...baseStore,
      getMonitorState: async (watchlistId) => {
        activeWatchlists += 1;
        maxActiveWatchlists = Math.max(maxActiveWatchlists, activeWatchlists);
        try {
          // Vary latency so later watchlists finish before earlier ones
          const num = Number(watchlistId.slice(3));
          await delay(num % 2 === 0 ? 10 : 25);
          if (watchlistId === 'wl-09') {
            throw new Error('simulated monitor state read failure');
          }
          return await baseStore.getMonitorState(watchlistId);
        } finally {
          // Keep activeWatchlists tracked until saveMonitorState or error
          if (watchlistId === 'wl-09') {
            activeWatchlists -= 1;
          }
        }
      },
      saveMonitorState: async (state) => {
        try {
          await baseStore.saveMonitorState(state);
        } finally {
          activeWatchlists -= 1;
        }
      },
    };

    const baseFetch = createStubCoctFetch([]);
    const delayedFetch: typeof fetch = (async (input, init) => {
      activeFetches += 1;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      try {
        await delay(20);
        return await baseFetch(input, init);
      } finally {
        activeFetches -= 1;
      }
    }) as typeof fetch;

    const summary = await runBatchWatchlistMonitor(
      { limit: 12 },
      {
        store,
        fetchImpl: delayedFetch,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
        concurrency: 3,
      },
    );

    assert.equal(summary.processed, 12);
    assert.equal(summary.results.length, 10);
    assert.equal(summary.errors.length, 2);
    assert.equal(summary.createdMatchLogs, 10);

    // Must overlap I/O (> 1) while never exceeding the configured concurrency cap (3)
    assert.ok(
      maxActiveWatchlists > 1 && maxActiveWatchlists <= 3,
      `Expected 1 < maxActiveWatchlists <= 3, got ${maxActiveWatchlists}`,
    );
    assert.ok(
      maxActiveFetches > 1 && maxActiveFetches <= 3,
      `Expected 1 < maxActiveFetches <= 3, got ${maxActiveFetches}`,
    );

    // Input order must be preserved for both results and errors
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      ['wl-01', 'wl-02', 'wl-03', 'wl-05', 'wl-06', 'wl-07', 'wl-08', 'wl-10', 'wl-11', 'wl-12'],
    );
    assert.deepEqual(
      summary.errors.map((e) => e.watchlistId),
      ['wl-04', 'wl-09'],
    );
    assert.match(summary.errors[1].error, /simulated monitor state read failure/);
  });

  it('overlaps Firestore reads and register queries inside evaluateWatchlist while preserving deterministic merge order', async () => {
    const { store: baseStore, matchLogs, monitorStates } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-parallel',
          ownerUid: 'alice',
          name: 'Parallel Registers',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans', 'zoning'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    let activeReads = 0;
    let maxActiveReads = 0;
    const store: WatchlistMonitorStore = {
      ...baseStore,
      getUserTenantId: async (uid) => {
        activeReads += 1;
        maxActiveReads = Math.max(maxActiveReads, activeReads);
        try {
          await delay(25);
          return await baseStore.getUserTenantId(uid);
        } finally {
          activeReads -= 1;
        }
      },
      getMonitorState: async (id) => {
        activeReads += 1;
        maxActiveReads = Math.max(maxActiveReads, activeReads);
        try {
          await delay(25);
          return await baseStore.getMonitorState(id);
        } finally {
          activeReads -= 1;
        }
      },
    };

    const baseFetch = createStubCoctFetch([]);
    let activeRegisterFetches = 0;
    let maxActiveRegisterFetches = 0;
    const settlementOrder: string[] = [];

    const staggeredFetch: typeof fetch = (async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      activeRegisterFetches += 1;
      maxActiveRegisterFetches = Math.max(maxActiveRegisterFetches, activeRegisterFetches);
      try {
        // Make building_plans noticeably slower than zoning so zoning settles first
        if (url.includes('Building_Plan_Approvals')) {
          await delay(40);
          settlementOrder.push('building_plans');
        } else {
          await delay(5);
          if (url.includes('/Zoning/FeatureServer/0/query')) {
            settlementOrder.push('zoning');
          }
        }
        return await baseFetch(input, init);
      } finally {
        activeRegisterFetches -= 1;
      }
    }) as typeof fetch;

    const summary = await runUserWatchlistMonitor(
      { ownerUid: 'alice', watchlistId: 'wl-parallel' },
      {
        store,
        fetchImpl: staggeredFetch,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(summary.checkedWatchlists, 1);
    assert.equal(summary.createdMatchLogs, 2);

    // getUserTenantId + getMonitorState must overlap
    assert.equal(maxActiveReads, 2, `Expected getUserTenantId and getMonitorState to run in parallel, got max=${maxActiveReads}`);

    // building_plans + zoning (+ parcels) must overlap in flight
    assert.ok(
      maxActiveRegisterFetches >= 2,
      `Expected register fetches to overlap concurrently, got max=${maxActiveRegisterFetches}`,
    );

    // Confirm zoning actually finished before building_plans in wall-clock time
    assert.deepEqual(settlementOrder, ['zoning', 'building_plans']);

    // Merge order must remain deterministic: building_plans then zoning
    assert.deepEqual(
      matchLogs.map((entry) => entry.sourceRegister),
      ['building_plans', 'zoning'],
    );
    const savedState = monitorStates.get('wl-parallel');
    assert.ok(savedState);
    assert.deepEqual(Object.keys(savedState.recordHashes), [
      'building_plans:BP-2026-001',
      'zoning:PRCL-99',
    ]);
  });

  it('coalesces concurrent /users/{ownerUid} reads in createFirestoreWatchlistMonitorStore and evicts rejected entries', async () => {
    const watchlistsData = Array.from({ length: 6 }, (_, idx) => ({
      id: `wl-u-${idx + 1}`,
      data: () => ({
        ownerUid: 'alice',
        name: `Alice WL ${idx + 1}`,
        alertsEnabled: true,
        filters: {
          bbox: [18.36, -33.97, 18.40, -33.93],
          externalRegisters: ['building_plans'],
        },
      }),
    }));

    const userReadsByUid = new Map<string, number>();
    let failBobOnce = true;

    const fakeDb = {
      collection: (name: string) => {
        if (name === 'watchlists') {
          return {
            where: () => ({
              get: async () => ({ docs: watchlistsData }),
            }),
          };
        }
        if (name === 'users') {
          return {
            doc: (uid: string) => ({
              get: async () => {
                userReadsByUid.set(uid, (userReadsByUid.get(uid) ?? 0) + 1);
                await delay(20);
                if (uid === 'bob' && failBobOnce) {
                  failBobOnce = false;
                  throw new Error('transient Firestore error');
                }
                return {
                  exists: true,
                  data: () => ({ tenantId: `tenant-${uid}` }),
                };
              },
            }),
          };
        }
        if (name === 'watchlist_monitor_state') {
          return {
            doc: () => ({
              get: async () => ({ exists: false }),
              set: async () => undefined,
            }),
          };
        }
        if (name === 'match_logs') {
          return {
            doc: () => ({ id: 'log-id' }),
          };
        }
        throw new Error(`Unexpected collection ${name}`);
      },
      batch: () => ({
        set: () => undefined,
        commit: async () => undefined,
      }),
    } as unknown as Firestore;

    const store = createFirestoreWatchlistMonitorStore(fakeDb);
    const summary = await runUserWatchlistMonitor(
      { ownerUid: 'alice' },
      {
        store,
        fetchImpl: createStubCoctFetch([]),
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(summary.checkedWatchlists, 6);
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      ['wl-u-1', 'wl-u-2', 'wl-u-3', 'wl-u-4', 'wl-u-5', 'wl-u-6'],
    );
    // All 6 concurrent watchlists for alice must share exactly one /users/alice Firestore read
    assert.equal(userReadsByUid.get('alice'), 1);

    // Concurrent calls on a failing lookup share the in-flight rejection, then cache evicts it
    const [bobFirst, bobSecond] = await Promise.allSettled([
      store.getUserTenantId('bob'),
      store.getUserTenantId('bob'),
    ]);
    assert.equal(bobFirst.status, 'rejected');
    assert.equal(bobSecond.status, 'rejected');
    assert.equal(userReadsByUid.get('bob'), 1);

    // Subsequent lookup after eviction must retry Firestore and succeed
    const bobRetry = await store.getUserTenantId('bob');
    assert.equal(bobRetry, 'tenant-bob');
    assert.equal(userReadsByUid.get('bob'), 2);
  });
});
