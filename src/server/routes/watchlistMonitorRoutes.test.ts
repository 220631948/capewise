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
 *   - 2026-12-29: Initial test suite for Express bbox watchlist monitoring.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createWatchlistMonitorRouter } from './watchlistMonitorRoutes.ts';
import type {
  MonitorMatchLogEntry,
  StoredWatchlist,
  WatchlistMonitorStateDoc,
  WatchlistMonitorStore,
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

  it('uses unified watchlist_monitor_snapshots with legacy watchlist_monitor_state read-fallback, stale-key pruning, and deterministic match_logs IDs', async () => {
    const {
      buildDeterministicMatchLogId,
      buildSnapshotId,
      createFirestoreWatchlistMonitorStore,
      LEGACY_MONITOR_STATE_COLLECTION,
      MONITOR_SNAPSHOTS_COLLECTION,
      runUserWatchlistMonitor,
    } = await import('../services/watchlistMonitorService.ts');
    const { createHash } = await import('node:crypto');

    // Seed legacy watchlist_monitor_state with unsorted SHA-256 hash matching BP-2026-001
    const legacyBpHash = createHash('sha256')
      .update(
        JSON.stringify({
          caseId: 'BP-2026-001',
          erfNumber: '1234',
          suburb: 'CAMPS BAY',
          stage: 'APPROVED',
          submissionDate: '2026-05-10',
          approvalDate: '2026-06-15',
          commencementDate: null,
          completionDate: null,
          workDescription: 'New double-storey dwelling',
          areaNewWorkSqm: 280,
        }),
      )
      .digest('hex');

    const snapshotsDb = new Map<string, Record<string, unknown>>();
    const legacyStatesDb = new Map<string, Record<string, unknown>>([
      [
        'wl-mig',
        {
          watchlistId: 'wl-mig',
          ownerUid: 'alice',
          lastCheckedAt: '2026-12-28T10:00:00.000Z',
          recordHashes: {
            'building_plans:BP-2026-001': legacyBpHash,
            'building_plans:STALE-OLD-CASE': 'c'.repeat(64),
          },
        },
      ],
    ]);
    let legacyStateWrites = 0;
    const matchLogWrites = new Map<string, Record<string, unknown>>();

    const mockDb: any = {
      collection(name: string) {
        if (name === 'watchlists') {
          return {
            doc(id: string) {
              return {
                async get() {
                  if (id !== 'wl-mig') return { exists: false };
                  return {
                    exists: true,
                    id,
                    data: () => ({
                      ownerUid: 'alice',
                      name: 'Migrated WL',
                      alertsEnabled: true,
                      filters: {
                        bbox: [18.36, -33.97, 18.40, -33.93],
                        externalRegisters: ['building_plans', 'zoning'],
                      },
                    }),
                  };
                },
              };
            },
          };
        }
        if (name === 'users') {
          return {
            doc(uid: string) {
              return {
                async get() {
                  return { exists: uid === 'alice', data: () => ({ tenantId: 'tenant-a' }) };
                },
              };
            },
          };
        }
        if (name === MONITOR_SNAPSHOTS_COLLECTION) {
          return {
            doc(id: string) {
              return {
                async get() {
                  const data = snapshotsDb.get(id);
                  return { exists: Boolean(data), data: () => data };
                },
                async set(data: Record<string, unknown>, opts?: unknown) {
                  assert.equal(opts, undefined, 'saveSnapshot must overwrite without { merge: true } to prune stale keys');
                  snapshotsDb.set(id, data);
                },
              };
            },
          };
        }
        if (name === LEGACY_MONITOR_STATE_COLLECTION) {
          return {
            doc(id: string) {
              return {
                async get() {
                  const data = legacyStatesDb.get(id);
                  return { exists: Boolean(data), data: () => data };
                },
                async set() {
                  legacyStateWrites += 1;
                },
              };
            },
          };
        }
        if (name === 'match_logs') {
          return {
            doc(id?: string) {
              assert.ok(id && id.startsWith('ml_'), `Expected deterministic match_logs ID, got ${String(id)}`);
              return { id };
            },
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
      batch() {
        const staged: Array<{ id: string; data: Record<string, unknown> }> = [];
        return {
          set(ref: { id: string }, data: Record<string, unknown>) {
            staged.push({ id: ref.id, data });
          },
          async commit() {
            for (const item of staged) {
              matchLogWrites.set(item.id, item.data);
            }
          },
        };
      },
    };

    const store = createFirestoreWatchlistMonitorStore(mockDb);
    const summary = await runUserWatchlistMonitor(
      { ownerUid: 'alice', watchlistId: 'wl-mig' },
      {
        store,
        fetchImpl: createStubCoctFetch([]),
        now: () => new Date('2026-12-29T10:00:00.000Z'),
      },
    );

    assert.equal(legacyStateWrites, 0, 'Unified engine must never write to legacy watchlist_monitor_state');
    // building_plans BP-2026-001 matched legacy hash -> 0 duplicate alerts; zoning is new -> 1 alert
    assert.equal(summary.createdMatchLogs, 1);
    assert.equal(matchLogWrites.size, 1);

    const [[writtenId, writtenEntry]] = Array.from(matchLogWrites.entries());
    assert.equal(writtenEntry.sourceRegister, 'zoning');
    assert.equal(
      writtenId,
      buildDeterministicMatchLogId({
        watchlistId: 'wl-mig',
        sourceRegister: 'zoning',
        erfNumber: String(writtenEntry.erfNumber),
        changeHash: String(writtenEntry.changeHash),
      }),
    );

    const bpSnap = snapshotsDb.get(buildSnapshotId('wl-mig', 'building_plans')) as
      | { recordHashes: Record<string, string> }
      | undefined;
    assert.ok(bpSnap, 'building_plans snapshot must be written to watchlist_monitor_snapshots');
    assert.deepEqual(
      Object.keys(bpSnap.recordHashes),
      ['building_plans:BP-2026-001'],
      'Stale legacy key STALE-OLD-CASE must be pruned on first successful poll',
    );
    assert.match(bpSnap.recordHashes['building_plans:BP-2026-001'], /^[0-9a-f]{64}$/);
  });

  it('survives deleted cursor watchlists via FieldPath.documentId() and stops cleanly with nextCursor when batch wall-clock budget expires', async () => {
    const {
      createFirestoreWatchlistMonitorStore,
      runBatchWatchlistMonitor,
    } = await import('../services/watchlistMonitorService.ts');

    let docLookupCalled = false;
    let capturedOrderBy: unknown;
    let capturedStartAfter: unknown;

    const mockCursorDb: any = {
      collection(name: string) {
        assert.equal(name, 'watchlists');
        const queryObj = {
          where() {
            return queryObj;
          },
          orderBy(field: unknown) {
            capturedOrderBy = field;
            return queryObj;
          },
          limit() {
            return queryObj;
          },
          startAfter(cursor: unknown) {
            capturedStartAfter = cursor;
            return queryObj;
          },
          async get() {
            return {
              docs: [
                {
                  id: 'wl-3',
                  data: () => ({ ownerUid: 'alice', name: 'WL 3', alertsEnabled: true, filters: {} }),
                },
              ],
            };
          },
        };
        return {
          ...queryObj,
          doc() {
            docLookupCalled = true;
            throw new Error('Must not look up cursor document by ID');
          },
        };
      },
    };

    const fsStore = createFirestoreWatchlistMonitorStore(mockCursorDb);
    const page = await fsStore.listAlertEnabledWatchlistsBatch(10, 'wl-2-deleted');
    assert.equal(docLookupCalled, false, 'Pagination must not depend on cursorSnap.exists');
    assert.ok(capturedOrderBy, 'Pagination must orderBy FieldPath.documentId()');
    assert.equal(capturedStartAfter, 'wl-2-deleted');
    assert.equal(page.watchlists.length, 1);
    assert.equal(page.watchlists[0].id, 'wl-3');

    // Verify wall-clock budget stops cleanly with resumable nextCursor
    let fakeNowMs = Date.parse('2026-12-29T10:00:00.000Z');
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
          ownerUid: 'alice',
          name: 'WL 2',
          alertsEnabled: true,
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const stubFetch = createStubCoctFetch([]);
    const budgetSummary = await runBatchWatchlistMonitor(
      { limit: 10 },
      {
        store,
        maxConcurrentWatchlists: 1,
        timeBudgetMs: 1_000,
        now: () => new Date(fakeNowMs),
        fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
          fakeNowMs += 1_500;
          return stubFetch(input, init);
        }) as typeof fetch,
      },
    );

    assert.equal(budgetSummary.processed, 1);
    assert.equal(budgetSummary.budgetExhausted, true);
    assert.equal(budgetSummary.nextCursor, 'wl-1');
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
