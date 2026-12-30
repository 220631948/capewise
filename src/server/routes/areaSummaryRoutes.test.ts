/**
 * ============================================================
 * FILE: src/server/routes/areaSummaryRoutes.test.ts
 * PURPOSE:
 *   Regression tests for POST /api/analytics/area-summary guardrails:
 *   bounding box span caps, BigQuery maximumBytesBilled enforcement,
 *   fail-closed tenant quota checks and usage recording, and rate limiting.
 *
 * RESPONSIBILITIES:
 *   - Verify oversized bounding boxes return HTTP 400 without invoking BigQuery, Gemini, or quota reads
 *   - Verify BigQuery queries always pass maximumBytesBilled, useLegacySql: false, and parameterMode: 'NAMED'
 *   - Verify exhausted or unavailable tenant quotas fail closed (HTTP 429 / 503) before BigQuery/Gemini
 *   - Verify successful Gemini synthesis records usage via recordTenantQuotaCall and fails closed on write errors
 *   - Verify callers without a tenantId claim fall back to per-UID daily quota keys rather than bypassing checks
 *   - Verify rapid bursts trigger HTTP 429 under rate limiting and server.ts mounts geminiLimiter ahead of requireAuth()
 *
 * ARCHITECTURE ROLE:
 *   Security regression test suite auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express, express-rate-limit
 *   - ./areaSummaryRoutes.ts, ./bigqueryAnalyticsRoutes.ts, ../quota/tenantQuotaGuard.ts
 *
 * DATA FLOW:
 *   Input: HTTP POST requests against ephemeral Express servers mounting createAreaSummaryHandler
 *   Output: Assertions on HTTP statuses, JSON responses, captured BigQuery options, and quota writes
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to prevent regression of unbounded area-summary compute and billing exposure.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import {
  AREA_SUMMARY_MAX_BBOX_SPAN_DEG,
  OPEN_DEM_PROVENANCE,
  OPEN_DEM_UNAVAILABLE_PROVENANCE,
  buildOpenDemElevationUrl,
  computeTerrainStatsFromElevationGrid,
  createAreaSummaryHandler,
  sampleOpenDemTerrainStats,
  type AreaSummaryBigQueryClientLike,
  type AreaSummaryBigQueryQueryOptions,
  type AreaTerrainStats,
} from './areaSummaryRoutes.ts';
import { BIGQUERY_MAX_BYTES_BILLED } from './bigqueryAnalyticsRoutes.ts';
import { QUOTA_RESPONSES, TENANT_DAILY_GEMINI_LIMIT } from '../quota/tenantQuotaGuard.ts';

const VALID_CAPE_TOWN_BBOX = [18.35, -34.05, 18.55, -33.85];
const FIXED_DATE = new Date('2026-12-26T12:00:00.000Z');
const FIXED_DAY = '2026-12-26';

interface MockQuotaStoreOptions {
  initialCounts?: Record<string, number>;
  failGet?: boolean;
  failSet?: boolean;
}

function createMockFirestore(opts: MockQuotaStoreOptions = {}) {
  const counts = new Map<string, number>(Object.entries(opts.initialCounts ?? {}));
  const reads: string[] = [];
  const writes: Array<{ docId: string; payload: Record<string, unknown> }> = [];

  const db = {
    collection(collectionName: string) {
      assert.equal(collectionName, 'tenantQuotas');
      return {
        doc(docId: string) {
          return {
            async get() {
              reads.push(docId);
              if (opts.failGet) {
                throw new Error('Firestore read unavailable');
              }
              if (!counts.has(docId)) {
                return { exists: false, data: () => undefined };
              }
              return {
                exists: true,
                data: () => ({ geminiCalls: counts.get(docId) }),
              };
            },
            async set(payload: Record<string, unknown>) {
              writes.push({ docId, payload });
              if (opts.failSet) {
                throw new Error('Firestore write unavailable');
              }
              const current = counts.get(docId) ?? 0;
              const inc = (payload.geminiCalls as { __inc?: number } | undefined)?.__inc ?? 1;
              counts.set(docId, current + inc);
            },
          };
        },
      };
    },
  } as unknown as Firestore;

  return { db, counts, reads, writes };
}

let server: http.Server | undefined;

interface StartServerOptions {
  auth?: Partial<AuthedRequest['auth']> | null;
  db?: Firestore | null;
  geminiApiKey?: string;
  bqError?: Error;
  geminiError?: Error;
  demElevations?: number[];
  demStatus?: number;
  rateLimitMax?: number;
}

const DEFAULT_CAPE_TOWN_DEM_GRID = [
  10, 25, 40, 60, 80,
  20, 45, 75, 110, 140,
  35, 80, 150, 220, 260,
  50, 120, 240, 380, 410,
  65, 140, 280, 450, 520,
];

async function startTestServer(opts: StartServerOptions = {}) {
  const capturedQueries: AreaSummaryBigQueryQueryOptions[] = [];
  const capturedPrompts: string[] = [];
  let cachedClient: AreaSummaryBigQueryClientLike | null = null;

  const mockBqClient: AreaSummaryBigQueryClientLike = {
    async query(options) {
      capturedQueries.push({ ...options, params: { ...options.params } });
      if (opts.bqError) {
        throw opts.bqError;
      }
      return [[{ feature_count: 42, types: 'building, road' }]];
    },
  };

  const mockStore = opts.db === undefined ? createMockFirestore() : null;
  const resolvedDb = opts.db === undefined ? mockStore!.db : opts.db;

  const app = express();
  app.use(express.json());

  const middlewares: express.RequestHandler[] = [];
  if (typeof opts.rateLimitMax === 'number') {
    middlewares.push(
      rateLimit({
        windowMs: 15 * 60 * 1000,
        max: opts.rateLimitMax,
        message: { error: 'Too many Gemini AI requests, please try again later.', isQuotaExceeded: true },
        validate: { trustProxy: false, forwardedHeader: false },
      }),
    );
  }

  middlewares.push((req, _res, next) => {
    if (opts.auth !== null) {
      (req as AuthedRequest).auth = (opts.auth ?? {
        decodedToken: { uid: 'user-1', tenantId: 'tenant-1' },
        identity: { uid: 'user-1', tenantId: 'tenant-1', role: 'standard_user', email: 'u@example.com', isSuperAdmin: false },
      }) as AuthedRequest['auth'];
    }
    next();
  });

  const capturedDemUrls: string[] = [];
  const mockDemFetch = (async (url: string | URL | Request) => {
    capturedDemUrls.push(String(url));
    const status = opts.demStatus ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ elevation: opts.demElevations ?? DEFAULT_CAPE_TOWN_DEM_GRID }),
    };
  }) as unknown as typeof fetch;

  app.post(
    '/api/analytics/area-summary',
    ...middlewares,
    createAreaSummaryHandler({
      getDb: () => resolvedDb,
      getBigQueryClient: () => cachedClient,
      setBigQueryClient: (client) => {
        cachedClient = client;
      },
      createBigQueryClient: () => mockBqClient,
      getGeminiApiKey: () => ('geminiApiKey' in opts ? opts.geminiApiKey : 'test-gemini-key'),
      fetchImpl: mockDemFetch,
      generateSummary: async ({ prompt }) => {
        capturedPrompts.push(prompt);
        if (opts.geminiError) {
          throw opts.geminiError;
        }
        return 'Concise Cape Town geospatial summary.';
      },
      increment: (n) => ({ __inc: n }),
      now: () => FIXED_DATE,
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  const port = (srv.address() as { port: number }).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    capturedQueries,
    capturedPrompts,
    capturedDemUrls,
    mockStore,
  };
}

afterEach(() => {
  server?.close();
  server = undefined;
});

test('rejects oversized bounding boxes with HTTP 400 and skips BigQuery, Gemini, and quota reads', async () => {
  const { baseUrl, capturedQueries, capturedPrompts, mockStore } = await startTestServer();

  const oversizedCases = [
    [-179, -89, 180, 90],
    [18.0, -34.0, 18.0 + AREA_SUMMARY_MAX_BBOX_SPAN_DEG + 0.01, -33.5],
    [18.0, -35.0, 18.5, -35.0 + AREA_SUMMARY_MAX_BBOX_SPAN_DEG + 0.01],
  ];

  for (const bbox of oversizedCases) {
    const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox }),
    });
    assert.equal(resp.status, 400);
    const body = (await resp.json()) as { error?: string };
    assert.match(body.error ?? '', /Bounding box span exceeds/i);
  }

  assert.equal(capturedQueries.length, 0);
  assert.equal(capturedPrompts.length, 0);
  assert.equal(mockStore!.reads.length, 0);
});

test('passes maximumBytesBilled, useLegacySql: false, and parameterMode: NAMED to BigQuery and records tenant quota', async () => {
  const { baseUrl, capturedQueries, capturedPrompts, mockStore } = await startTestServer();

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 200);
  const body = (await resp.json()) as {
    success: boolean;
    summary: string;
    data: { bbox: number[]; bigquery: string };
  };

  assert.equal(body.success, true);
  assert.equal(body.summary, 'Concise Cape Town geospatial summary.');
  assert.deepEqual(body.data.bbox, VALID_CAPE_TOWN_BBOX);
  assert.match(body.data.bigquery, /Found 42 OpenStreetMap features/);

  assert.equal(capturedQueries.length, 1);
  assert.match(capturedQueries[0].query, /STRING_AGG\(DISTINCT feature_type, ', ' LIMIT 5\) AS types/);
  assert.doesNotMatch(capturedQueries[0].query, /string_agg\(type,/i);
  assert.equal(capturedQueries[0].maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
  assert.equal(capturedQueries[0].useLegacySql, false);
  assert.equal(capturedQueries[0].parameterMode, 'NAMED');
  assert.match(capturedQueries[0].query, /\bfeature_type\b/);
  assert.match(capturedQueries[0].query, /UNNEST\(all_tags\)/);
  assert.doesNotMatch(capturedQueries[0].query, /string_agg\(\s*type\b/i);
  assert.deepEqual(capturedQueries[0].params, {
    minLng: 18.35,
    minLat: -34.05,
    maxLng: 18.55,
    maxLat: -33.85,
  });

  assert.equal(capturedPrompts.length, 1);
  assert.deepEqual(mockStore!.reads, [`tenant-1_${FIXED_DAY}`]);
  assert.equal(mockStore!.writes.length, 1);
  assert.equal(mockStore!.writes[0].docId, `tenant-1_${FIXED_DAY}`);
});

test('keeps graceful fallback when BigQuery rejects a query for exceeding maximumBytesBilled', async () => {
  const { baseUrl, capturedQueries } = await startTestServer({
    bqError: new Error('Query exceeded limit for bytes billed: 100000000.'),
  });

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 200);
  const body = (await resp.json()) as { success: boolean; data: { bigquery: string } };
  assert.equal(body.success, true);
  assert.equal(body.data.bigquery, 'No BigQuery data connected.');
  assert.equal(capturedQueries.length, 1);
  assert.equal(capturedQueries[0].maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
});

test('fails closed with HTTP 429 when tenant daily Gemini quota is exhausted', async () => {
  const quotaKey = `tenant-1_${FIXED_DAY}`;
  const store = createMockFirestore({ initialCounts: { [quotaKey]: TENANT_DAILY_GEMINI_LIMIT } });
  const { baseUrl, capturedQueries, capturedPrompts } = await startTestServer({ db: store.db });

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 429);
  const body = await resp.json();
  assert.deepEqual(body, QUOTA_RESPONSES.exceeded(TENANT_DAILY_GEMINI_LIMIT, TENANT_DAILY_GEMINI_LIMIT));
  assert.equal(capturedQueries.length, 0);
  assert.equal(capturedPrompts.length, 0);
  assert.equal(store.writes.length, 0);
});

test('fails closed with HTTP 503 when Firestore quota store is unavailable or lookup errors', async () => {
  {
    const { baseUrl, capturedQueries, capturedPrompts } = await startTestServer({ db: null });
    const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
    });
    assert.equal(resp.status, 503);
    assert.deepEqual(await resp.json(), QUOTA_RESPONSES.lookupUnavailable);
    assert.equal(capturedQueries.length, 0);
    assert.equal(capturedPrompts.length, 0);
  }

  server?.close();
  server = undefined;

  {
    const failingStore = createMockFirestore({ failGet: true });
    const { baseUrl, capturedQueries, capturedPrompts } = await startTestServer({ db: failingStore.db });
    const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
    });
    assert.equal(resp.status, 503);
    assert.deepEqual(await resp.json(), QUOTA_RESPONSES.lookupUnavailable);
    assert.equal(capturedQueries.length, 0);
    assert.equal(capturedPrompts.length, 0);
  }
});

test('fails closed with HTTP 503 when durable quota write fails after Gemini synthesis', async () => {
  const failingWriteStore = createMockFirestore({ failSet: true });
  const { baseUrl, capturedPrompts } = await startTestServer({ db: failingWriteStore.db });

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 503);
  const body = (await resp.json()) as { error?: string; code?: string };
  assert.equal(body.code, QUOTA_RESPONSES.recordFailed.code);
  assert.equal(capturedPrompts.length, 1);
  assert.equal(failingWriteStore.writes.length, 1);
});

test('falls back to per-UID daily quota key when caller lacks a tenantId claim and rejects missing identity', async () => {
  const uidKey = `uid-free-tier_${FIXED_DAY}`;
  const store = createMockFirestore({ initialCounts: { [uidKey]: TENANT_DAILY_GEMINI_LIMIT } });
  const { baseUrl, capturedPrompts } = await startTestServer({
    db: store.db,
    auth: {
      decodedToken: { uid: 'uid-free-tier' } as AuthedRequest['auth']['decodedToken'],
      identity: { uid: 'uid-free-tier', tenantId: null, role: 'standard_user', email: 'free@example.com', isSuperAdmin: false },
    },
  });

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 429);
  assert.deepEqual(store.reads, [uidKey]);
  assert.equal(capturedPrompts.length, 0);

  server?.close();
  server = undefined;

  const { baseUrl: noAuthUrl } = await startTestServer({ auth: null });
  const missingIdentityResp = await fetch(`${noAuthUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });
  assert.equal(missingIdentityResp.status, 403);
});

test('triggers HTTP 429 on rapid bursts once rate limit is exceeded', async () => {
  const { baseUrl } = await startTestServer({ rateLimitMax: 3 });

  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) {
    const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
    });
    statuses.push(resp.status);
  }

  assert.deepEqual(statuses, [200, 200, 200, 429, 429]);
});

test('server.ts mounts preAuthIpLimiter ahead of requireAuth() and identity-keyed geminiLimiter after requireAuth() on POST /api/analytics/area-summary', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const match = /app\.post\(\s*['"]\/api\/analytics\/area-summary['"]([\s\S]*?)createAreaSummaryHandler\(/.exec(serverSrc);
  assert.ok(match, 'POST /api/analytics/area-summary must be registered with createAreaSummaryHandler in server.ts');
  const chain = match[1];
  const preAuthIdx = chain.indexOf('preAuthIpLimiter');
  const authIdx = chain.indexOf('requireAuth(');
  const limiterIdx = chain.indexOf('geminiLimiter');
  assert.ok(preAuthIdx !== -1, 'preAuthIpLimiter must be mounted on POST /api/analytics/area-summary');
  assert.ok(authIdx !== -1, 'requireAuth() must be mounted on POST /api/analytics/area-summary');
  assert.ok(limiterIdx !== -1, 'geminiLimiter must be mounted on POST /api/analytics/area-summary');
  assert.ok(preAuthIdx < authIdx, 'preAuthIpLimiter must be mounted ahead of requireAuth()');
  assert.ok(authIdx < limiterIdx, 'identity-keyed geminiLimiter must be mounted after requireAuth()');
});

test('computes numeric average elevation and maximum slope from open 30m DEM data with accurate provenance', async () => {
  const { baseUrl, capturedDemUrls } = await startTestServer();

  const resp = await fetch(`${baseUrl}/api/analytics/area-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: VALID_CAPE_TOWN_BBOX }),
  });

  assert.equal(resp.status, 200);
  const body = (await resp.json()) as {
    success: boolean;
    data: { terrainStats: AreaTerrainStats };
  };

  assert.equal(capturedDemUrls.length, 1);
  const demUrl = new URL(capturedDemUrls[0]);
  assert.equal(demUrl.origin, 'https://api.open-meteo.com');
  assert.equal(demUrl.pathname, '/v1/elevation');
  assert.equal(demUrl.searchParams.get('latitude')?.split(',').length, 25);
  assert.equal(demUrl.searchParams.get('longitude')?.split(',').length, 25);

  const stats = body.data.terrainStats;
  assert.equal(typeof stats.avgElevation, 'number');
  assert.equal(typeof stats.maxSlope, 'number');
  assert.ok(stats.avgElevation! > 0);
  assert.ok(stats.maxSlope! > 0);
  assert.equal(stats.unitElevation, 'm');
  assert.equal(stats.unitSlope, 'deg');
  assert.equal(stats.sampleCount, 25);
  assert.equal(stats.provenance, OPEN_DEM_PROVENANCE);
});

test('computeTerrainStatsFromElevationGrid returns 0 slope on a flat plane and accurate slope on a ramp', () => {
  const flatGrid = Array(25).fill(120);
  const flatStats = computeTerrainStatsFromElevationGrid([18.4, -34.0, 18.5, -33.9], flatGrid, 5);
  assert.equal(flatStats.avgElevation, 120);
  assert.equal(flatStats.maxSlope, 0);
  assert.equal(flatStats.provenance, OPEN_DEM_PROVENANCE);

  // North-south ramp: 0.004 deg span (~445.28m across 4 steps -> dy = 111.32m per step)
  // Rising 111.32m per step -> dz/dy = 1.0 -> atan(1) = 45.0 degrees
  const rampGrid: number[] = [];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      rampGrid.push(r * 111.32);
    }
  }
  const rampStats = computeTerrainStatsFromElevationGrid([18.4, -34.0, 18.404, -33.996], rampGrid, 5);
  assert.equal(rampStats.avgElevation, 222.6);
  assert.equal(rampStats.maxSlope, 45);
});

test('buildOpenDemElevationUrl rejects non-allowlisted hosts and sampleOpenDemTerrainStats degrades gracefully on upstream failure', async () => {
  assert.throws(
    () =>
      buildOpenDemElevationUrl(
        [{ lat: -33.92, lng: 18.42 }],
        'https://evil.example.com/v1/elevation',
      ),
    /not allowlisted/i,
  );

  const failingFetch = (async () => ({
    ok: false,
    status: 503,
    json: async () => ({}),
  })) as unknown as typeof fetch;

  const fallback = await sampleOpenDemTerrainStats([18.35, -34.05, 18.55, -33.85], {
    fetchImpl: failingFetch,
  });
  assert.equal(fallback.avgElevation, null);
  assert.equal(fallback.maxSlope, null);
  assert.equal(fallback.sampleCount, 0);
  assert.equal(fallback.provenance, OPEN_DEM_UNAVAILABLE_PROVENANCE);
});
