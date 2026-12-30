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
 *   - 2026-12-29: Updated Building_Plan_Approvals mocks and assertions for the
 *     two-stage Property-to-ERF spatial join, cross-suburb collision filtering,
 *     empty-parcel short-circuiting, tightened allotment filter, upstream errors,
 *     and truncation metadata.
 *   - 2026-12-29: Initial test suite for Express bbox watchlist monitoring.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createWatchlistMonitorRouter } from './watchlistMonitorRoutes.ts';
import {
  matchesAllotmentFilter,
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
            {
              type: 'Feature',
              id: 2,
              geometry: null,
              properties: {
                SL_LAND_PRCL_KEY: 'PRCL-100',
                PRTY_NMBR: '1234',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'SR1',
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

      // Verify spatial params on Property/Zoning queries and NO spatial params on Building_Plan_Approvals
      assert.ok(capturedUrls.length >= 3);
      const bpUrls = capturedUrls.filter((u) => u.includes('Building_Plan_Approvals'));
      const spatialUrls = capturedUrls.filter((u) => !u.includes('Building_Plan_Approvals'));
      assert.equal(bpUrls.length, 1, 'Expected one stage-2 Building_Plan_Approvals batch request');
      assert.ok(spatialUrls.length >= 2, 'Expected spatial Property and Zoning requests');

      for (const u of spatialUrls) {
        const parsed = new URL(u);
        assert.equal(parsed.searchParams.get('geometryType'), 'esriGeometryEnvelope', `Expected esriGeometryEnvelope in ${u}`);
        assert.equal(parsed.searchParams.get('inSR'), '4326', `Expected inSR=4326 in ${u}`);
        assert.equal(parsed.searchParams.get('outSR'), '4326', `Expected outSR=4326 in ${u}`);
        assert.ok(!(parsed.searchParams.get('outFields') ?? '').includes('VALUATION'));
      }

      for (const u of bpUrls) {
        const parsed = new URL(u);
        assert.equal(parsed.searchParams.get('geometry'), null, 'Building_Plan_Approvals must not receive geometry');
        assert.equal(parsed.searchParams.get('geometryType'), null, 'Building_Plan_Approvals must not receive geometryType');
        assert.equal(parsed.searchParams.get('spatialRel'), null, 'Building_Plan_Approvals must not receive spatialRel');
        assert.equal(parsed.searchParams.get('inSR'), null, 'Building_Plan_Approvals must not receive inSR');
        assert.equal(parsed.searchParams.get('outSR'), null, 'Building_Plan_Approvals must not receive outSR');
        assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
        assert.match(parsed.searchParams.get('where') ?? '', /^ERF_Number IN \(\d+(,\d+)*\)$/);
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

  it('filters cross-suburb ERF collisions in stage 2 and normalises -RE suffixes and parenthetical suburbs', async () => {
    const capturedUrls: string[] = [];
    const { store, matchLogs } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-collision',
          ownerUid: 'alice',
          name: 'Camps Bay Collision Test',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedUrls.push(url);

      if (url.includes('/Property/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  PRTY_NMBR: '1234-RE',
                  OFC_SBRB_NAME: 'CAMPS BAY',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('Building_Plan_Approvals')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  Case_ID: 'BP-CB-1234',
                  ERF_Number: 1234,
                  Suburb: 'CAMPS BAY',
                  Case_Type: 'Building Plan',
                  Type_of_Work_Description: 'Local Camps Bay dwelling',
                  Submission_Date: Date.UTC(2026, 4, 10),
                },
              },
              {
                attributes: {
                  Case_ID: 'BP-NY-1234',
                  ERF_Number: 1234,
                  Suburb: 'NYANGA (CAPE)',
                  Case_Type: 'Building Plan',
                  Type_of_Work_Description: 'Unrelated Nyanga plan',
                  Submission_Date: Date.UTC(2026, 4, 11),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer alice' },
        body: JSON.stringify({ watchlistId: 'wl-collision' }),
      });
      assert.equal(res.status, 200);
      assert.equal(matchLogs.length, 1, 'Only the matching CAMPS BAY row should be accepted');
      assert.equal(matchLogs[0].allotmentArea, 'CAMPS BAY');
      assert.equal(matchLogs[0].erfNumber, '1234');
      assert.match(matchLogs[0].changeSummary, /BP-CB-1234/);
    });
  });

  it('short-circuits stage 2 when an out-of-city bbox (Antarctica) returns zero Property parcels', async () => {
    const capturedUrls: string[] = [];
    const { store, matchLogs } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-antarctica',
          ownerUid: 'alice',
          name: 'Antarctica Bbox',
          alertsEnabled: true,
          filters: {
            bbox: [0, -80, 1, -79],
            externalRegisters: ['building_plans'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedUrls.push(url);
      if (url.includes('/Property/FeatureServer/0/query')) {
        return new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Stage 2 must not be called when stage 1 yields zero parcels: ${url}`);
    }) as typeof fetch;

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer alice' },
        body: JSON.stringify({ watchlistId: 'wl-antarctica' }),
      });
      assert.equal(res.status, 200);
      assert.equal(capturedUrls.length, 1);
      assert.ok(capturedUrls[0].includes('/Property/FeatureServer/0/query'));
      assert.equal(matchLogs.length, 0);
    });
  });

  it('tightens matchesAllotmentFilter so empty or Unknown suburbs do not bypass an explicit suburb filter', () => {
    assert.equal(matchesAllotmentFilter({ allotmentArea: 'CAMPS BAY' }, ''), false);
    assert.equal(matchesAllotmentFilter({ allotmentArea: 'CAMPS BAY' }, 'Unknown'), false);
    assert.equal(matchesAllotmentFilter({ allotmentArea: 'CAMPS BAY' }, 'unknown'), false);
    assert.equal(matchesAllotmentFilter({ allotmentArea: 'CAMPS BAY' }, 'CAMPS BAY'), true);
    assert.equal(matchesAllotmentFilter({}, 'Unknown'), true);
  });

  it('preserves prior hash state, emits zero alerts, and records upstream error on stage 1 or stage 2 ArcGIS JSON failure', async () => {
    const { store, matchLogs, monitorStates } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-err',
          ownerUid: 'alice',
          name: 'Error Preservation Test',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.40, -33.93],
            externalRegisters: ['building_plans'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    await store.saveMonitorState({
      watchlistId: 'wl-err',
      ownerUid: 'alice',
      lastCheckedAt: '2026-12-28T10:00:00.000Z',
      recordHashes: { 'building_plans:BP-EXISTING': 'prior-hash-123' },
    });

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/Property/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { PRTY_NMBR: '1234', OFC_SBRB_NAME: 'CAMPS BAY' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('Building_Plan_Approvals')) {
        return new Response(
          JSON.stringify({ error: { code: 400, message: 'Unable to complete operation.' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer alice' },
        body: JSON.stringify({ watchlistId: 'wl-err' }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        createdMatchLogs: number;
        results: Array<{ upstreamErrors: string[] }>;
      };
      assert.equal(body.createdMatchLogs, 0);
      assert.equal(matchLogs.length, 0);
      assert.deepEqual(body.results[0].upstreamErrors, ['building_plans:upstream_error']);
      assert.deepEqual(monitorStates.get('wl-err')?.recordHashes, {
        'building_plans:BP-EXISTING': 'prior-hash-123',
      });
    });
  });

  it('surfaces truncated=true when stage 1 exceeds the parcel page cap', async () => {
    const { store } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-trunc',
          ownerUid: 'alice',
          name: 'Dense Urban Bbox',
          alertsEnabled: true,
          filters: {
            bbox: [18.36, -33.97, 18.45, -33.90],
            externalRegisters: ['building_plans'],
          },
        },
      ],
      userTenants: { alice: 'tenant-a' },
    });

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/Property/FeatureServer/0/query')) {
        return new Response(
          JSON.stringify({
            exceededTransferLimit: true,
            features: [{ attributes: { PRTY_NMBR: '1234', OFC_SBRB_NAME: 'CAMPS BAY' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('Building_Plan_Approvals')) {
        return new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      fetchImpl,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer alice' },
        body: JSON.stringify({ watchlistId: 'wl-trunc' }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        results: Array<{ truncated?: boolean }>;
      };
      assert.equal(body.results[0].truncated, true);
    });
  });
});
