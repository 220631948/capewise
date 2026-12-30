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
import type { SubscriptionRecord } from '../../services/billing/types.ts';

function createInMemoryStore(seed: {
  watchlists: StoredWatchlist[];
  userTenants: Record<string, string | null>;
  subscriptions?: Record<string, SubscriptionRecord | null>;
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
    getSubscription: async (tenantId) => seed.subscriptions?.[tenantId] ?? null,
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

  it('rejects over-quota and daily-cadence requests from Free workspaces with HTTP 403 PLAN_UPGRADE_REQUIRED while allowing Pro workspaces', async () => {
    const { store } = createInMemoryStore({
      watchlists: [
        {
          id: 'wl-free-1',
          ownerUid: 'free-user',
          name: 'Free WL 1',
          alertsEnabled: true,
          monitoringCadence: 'weekly',
          createdAt: '2026-12-01T00:00:00.000Z',
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-free-2',
          ownerUid: 'free-user',
          name: 'Free WL 2 (Grandfathered over quota)',
          alertsEnabled: true,
          monitoringCadence: 'weekly',
          createdAt: '2026-12-02T00:00:00.000Z',
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-free-daily',
          ownerUid: 'free-daily-user',
          name: 'Free Daily WL',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          createdAt: '2026-12-01T00:00:00.000Z',
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-pro-1',
          ownerUid: 'pro-user',
          name: 'Pro WL 1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          createdAt: '2026-12-01T00:00:00.000Z',
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
        {
          id: 'wl-pro-2',
          ownerUid: 'pro-user',
          name: 'Pro WL 2',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          createdAt: '2026-12-02T00:00:00.000Z',
          filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
        },
      ],
      userTenants: {
        'free-user': 'tenant-free',
        'free-daily-user': 'tenant-free-daily',
        'pro-user': 'tenant-pro',
      },
      subscriptions: {
        'tenant-free': {
          tenantId: 'tenant-free',
          planId: 'free',
          status: 'active',
          currentPeriodStart: '2026-12-01T00:00:00.000Z',
          currentPeriodEnd: '2027-01-01T00:00:00.000Z',
          exportQuota: 5,
          exportsUsed: 0,
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        'tenant-pro': {
          tenantId: 'tenant-pro',
          planId: 'pro',
          status: 'active',
          currentPeriodStart: '2026-12-01T00:00:00.000Z',
          currentPeriodEnd: '2027-01-01T00:00:00.000Z',
          exportQuota: 50,
          exportsUsed: 0,
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      },
    });

    const router = createWatchlistMonitorRouter({
      getStore: () => store,
      requireAuthMiddleware: createFakeAuthMiddleware(),
      getSchedulerSecret: () => 'batch-secret',
      fetchImpl: createStubCoctFetch([]),
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Free workspace checking 1st grandfathered weekly watchlist -> 200 OK
      const okFreeRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer free-user',
        },
        body: JSON.stringify({ watchlistId: 'wl-free-1' }),
      });
      assert.equal(okFreeRes.status, 200);

      // 2. Free workspace checking 2nd watchlist beyond maxWatchlists (1) -> 403 PLAN_UPGRADE_REQUIRED
      const overQuotaRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer free-user',
        },
        body: JSON.stringify({ watchlistId: 'wl-free-2' }),
      });
      assert.equal(overQuotaRes.status, 403);
      const overQuotaBody = (await overQuotaRes.json()) as { code: string; planId: string; maxWatchlists: number };
      assert.equal(overQuotaBody.code, 'PLAN_UPGRADE_REQUIRED');
      assert.equal(overQuotaBody.planId, 'free');
      assert.equal(overQuotaBody.maxWatchlists, 1);

      // 3. Free workspace running all watchlists while over quota -> 403 PLAN_UPGRADE_REQUIRED
      const runAllOverQuotaRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer free-user',
        },
        body: JSON.stringify({}),
      });
      assert.equal(runAllOverQuotaRes.status, 403);
      const runAllBody = (await runAllOverQuotaRes.json()) as { code: string };
      assert.equal(runAllBody.code, 'PLAN_UPGRADE_REQUIRED');

      // 4. Free workspace with daily cadence watchlist -> 403 PLAN_UPGRADE_REQUIRED
      const dailyFreeRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer free-daily-user',
        },
        body: JSON.stringify({ watchlistId: 'wl-free-daily' }),
      });
      assert.equal(dailyFreeRes.status, 403);
      const dailyFreeBody = (await dailyFreeRes.json()) as { code: string; monitorCadence: string };
      assert.equal(dailyFreeBody.code, 'PLAN_UPGRADE_REQUIRED');
      assert.equal(dailyFreeBody.monitorCadence, 'weekly');

      // 5. Free workspace requesting daily cadence explicitly -> 403 PLAN_UPGRADE_REQUIRED
      const explicitDailyRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer free-user',
        },
        body: JSON.stringify({ watchlistId: 'wl-free-1', monitoringCadence: 'daily' }),
      });
      assert.equal(explicitDailyRes.status, 403);
      const explicitDailyBody = (await explicitDailyRes.json()) as { code: string };
      assert.equal(explicitDailyBody.code, 'PLAN_UPGRADE_REQUIRED');

      // 6. Pro workspace running all 2 daily watchlists -> 200 OK
      const proRunRes = await fetch(`${baseUrl}/api/watchlists/monitor/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer pro-user',
        },
        body: JSON.stringify({}),
      });
      assert.equal(proRunRes.status, 200);
      const proRunBody = (await proRunRes.json()) as { checkedWatchlists: number };
      assert.equal(proRunBody.checkedWatchlists, 2);

      // 7. Batch run skips over-quota and daily-cadence watchlists on Free workspaces
      const batchRes = await fetch(`${baseUrl}/api/watchlists/monitor/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-watchlist-monitor-secret': 'batch-secret',
        },
        body: JSON.stringify({ limit: 10 }),
      });
      assert.equal(batchRes.status, 200);
      const batchBody = (await batchRes.json()) as {
        results: Array<{ watchlistId: string; skipped: boolean; skipReason?: string }>;
      };
      const free2Result = batchBody.results.find((r) => r.watchlistId === 'wl-free-2');
      const freeDailyResult = batchBody.results.find((r) => r.watchlistId === 'wl-free-daily');
      const pro2Result = batchBody.results.find((r) => r.watchlistId === 'wl-pro-2');
      assert.equal(free2Result?.skipped, true);
      assert.equal(free2Result?.skipReason, 'plan_quota_exceeded');
      assert.equal(freeDailyResult?.skipped, true);
      assert.equal(freeDailyResult?.skipReason, 'plan_cadence_restricted');
      assert.equal(pro2Result?.skipped, false);
    });
  });
});
