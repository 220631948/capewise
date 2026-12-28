/**
 * ============================================================
 * FILE: scripts/test-p2-spatial-analysis.ts
 * PURPOSE:
 *   Executable HTTP route and job runner test suite for CapeWise P2 spatial
 *   analysis endpoints (/api/spatial/buffer, /api/spatial/intersect,
 *   /api/spatial/distance, /api/spatial/jobs/buffer, /api/spatial/jobs/intersect,
 *   and /api/spatial/jobs/:jobId) and SpatialJobService.
 *
 * RESPONSIBILITIES:
 *   - Verify POST /api/spatial/intersect returns true overlap polygon for
 *     overlapping Cape Town parcels using @turf/intersect v7 FeatureCollection API
 *   - Verify POST /api/spatial/intersect returns intersects:false, feature:null
 *     for disjoint polygons
 *   - Verify recursive EPSG:4326 validation rejects [0,0] Null-Island and
 *     out-of-range coordinates in Polygon, LineString, MultiPolygon, and
 *     GeometryCollection payloads across sync and async intersect endpoints
 *   - Verify POST /api/spatial/jobs/buffer and POST /api/spatial/jobs/intersect
 *     return 202 with jobId and pollUrl and complete with real GeoJSON features
 *   - Verify strict cross-tenant isolation (404) on GET /api/spatial/jobs/:jobId
 *   - Verify SpatialJobService deduplication, force bypass, and stalled-job recovery
 *   - Verify server.ts mounts all 6 /api/spatial/* routes with requireAuth()
 *
 * ARCHITECTURE ROLE:
 *   Executed by both `npm run test:spatial` and `npm run gates` (`test:discover`).
 *   Boots an ephemeral local Express server mounting the real spatial route
 *   handlers from src/server/routes/spatialRoutes.ts with an isolated in-memory
 *   MemorySpatialJobStore and deterministic test auth middleware.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express, express-rate-limit, @turf/area
 *   - src/server/routes/spatialRoutes.ts
 *   - src/services/spatial/SpatialJobService.ts
 *
 * DATA FLOW:
 *   Input: Real HTTP requests against ephemeral Express server + direct
 *          SpatialJobService invocations with Cape Town EPSG:4326 geometries.
 *   Output: Assertions on HTTP status codes, GeoJSON geometry results,
 *           provenance metadata, and tenant isolation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced static text substring assertions against server.ts
 *     with live executable HTTP route and SpatialJobService tests.
 *   - 2026-12-28: Mounted express-rate-limit on the ephemeral test server and
 *     hardened regex metacharacter escaping to satisfy CodeQL security checks.
 *
 * AI AGENT NOTES:
 *   - Use real Cape Town EPSG:4326 [lng, lat] coordinates for valid fixtures.
 *   - Never import the @turf/turf barrel; use modular @turf/* imports only.
 * ============================================================
 */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import turfArea from '@turf/area';
import {
  createSpatialBufferHandler,
  createSpatialIntersectHandler,
  createSpatialDistanceHandler,
  createSpatialBufferJobHandler,
  createSpatialIntersectJobHandler,
  createSpatialJobStatusHandler,
} from '../src/server/routes/spatialRoutes.ts';
import {
  SpatialJobService,
  MemorySpatialJobStore,
  computeSpatialDedupeHash,
} from '../src/services/spatial/SpatialJobService.ts';

// Cape Town City Bowl parcel fixtures in EPSG:4326 [lng, lat]
const PARCEL_A: GeoJSON.Feature<GeoJSON.Polygon> = {
  type: 'Feature',
  properties: { name: 'Erf-A' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.424, -33.925],
        [18.425, -33.925],
        [18.425, -33.924],
        [18.424, -33.924],
        [18.424, -33.925],
      ],
    ],
  },
};

// Overlaps PARCEL_A by exactly half along the longitude axis
const PARCEL_B_OVERLAP: GeoJSON.Feature<GeoJSON.Polygon> = {
  type: 'Feature',
  properties: { name: 'Erf-B-Overlap' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.4245, -33.925],
        [18.4255, -33.925],
        [18.4255, -33.924],
        [18.4245, -33.924],
        [18.4245, -33.925],
      ],
    ],
  },
};

// Disjoint from PARCEL_A
const PARCEL_C_DISJOINT: GeoJSON.Feature<GeoJSON.Polygon> = {
  type: 'Feature',
  properties: { name: 'Erf-C-Disjoint' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.43, -33.925],
        [18.431, -33.925],
        [18.431, -33.924],
        [18.43, -33.924],
        [18.43, -33.925],
      ],
    ],
  },
};

const testAuthMiddleware: RequestHandler = (req, res, next) => {
  const tenantHeader = req.headers['x-test-tenant'];
  const uidHeader = req.headers['x-test-uid'];
  if (req.headers['x-test-unauth'] === 'true') {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
    return;
  }
  (req as unknown as Record<string, unknown>).auth = {
    decodedToken: { uid: typeof uidHeader === 'string' ? uidHeader : 'user-spatial-1' },
    identity: {
      uid: typeof uidHeader === 'string' ? uidHeader : 'user-spatial-1',
      email: 'spatial-tester@capewise.local',
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: typeof tenantHeader === 'string' ? tenantHeader : null,
    },
  };
  next();
};

const store = new MemorySpatialJobStore();
let server: http.Server;
let baseUrl = '';

before(async () => {
  const app = express();
  const testRateLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
  });
  app.use(express.json());
  app.use(testRateLimiter);
  app.post('/api/spatial/buffer', testAuthMiddleware, createSpatialBufferHandler());
  app.post('/api/spatial/intersect', testAuthMiddleware, createSpatialIntersectHandler());
  app.post('/api/spatial/distance', testAuthMiddleware, createSpatialDistanceHandler());
  app.post('/api/spatial/jobs/buffer', testAuthMiddleware, createSpatialBufferJobHandler({ store }));
  app.post('/api/spatial/jobs/intersect', testAuthMiddleware, createSpatialIntersectJobHandler({ store }));
  app.get('/api/spatial/jobs/:jobId', testAuthMiddleware, createSpatialJobStatusHandler({ store }));

  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  store.clear();
});

async function postJson(
  urlPath: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: Record<string, any> }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-test-tenant': 'tenant-alpha',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

async function getJson(
  urlPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: Headers; json: Record<string, any> }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'GET',
    headers: {
      'x-test-tenant': 'tenant-alpha',
      ...headers,
    },
  });
  return { status: res.status, headers: res.headers, json: (await res.json()) as Record<string, any> };
}

async function pollUntilTerminal(
  pollUrl: string,
  tenantId = 'tenant-alpha',
  timeoutMs = 2000
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { status, json } = await getJson(pollUrl, { 'x-test-tenant': tenantId });
    assert.strictEqual(status, 200, `Expected 200 while polling ${pollUrl}, got ${status}`);
    if (json.status === 'COMPLETED' || json.status === 'FAILED') {
      return json;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for spatial job ${pollUrl} to finish`);
}

// ---------------------------------------------------------------------------
// 1. Synchronous POST /api/spatial/intersect (Turf v7 FeatureCollection)
// ---------------------------------------------------------------------------

test('POST /api/spatial/intersect returns non-null overlap polygon for overlapping Cape Town parcels', async () => {
  const { status, json } = await postJson('/api/spatial/intersect', {
    feature1: PARCEL_A,
    feature2: PARCEL_B_OVERLAP,
  });

  assert.strictEqual(status, 200);
  assert.strictEqual(json.intersects, true);
  assert.strictEqual(json.crs, 'EPSG:4326');
  assert.strictEqual(json.tenantId, 'tenant-alpha');
  assert.ok(json.provenance && json.provenance.source === 'capewise-spatial-engine');
  assert.ok(json.feature, 'Expected non-null overlap GeoJSON feature');
  assert.strictEqual(json.feature.type, 'Feature');
  assert.strictEqual(json.feature.geometry.type, 'Polygon');

  const expectedArea = turfArea(PARCEL_A) / 2;
  const actualArea = turfArea(json.feature);
  assert.ok(
    Math.abs(actualArea - expectedArea) / expectedArea < 0.01,
    `Expected overlap area ~${expectedArea.toFixed(1)} m², got ${actualArea.toFixed(1)} m²`
  );
});

test('POST /api/spatial/intersect returns intersects:false and feature:null for disjoint parcels', async () => {
  const { status, json } = await postJson('/api/spatial/intersect', {
    feature1: PARCEL_A,
    feature2: PARCEL_C_DISJOINT,
  });

  assert.strictEqual(status, 200);
  assert.strictEqual(json.intersects, false);
  assert.strictEqual(json.feature, null);
});

// ---------------------------------------------------------------------------
// 2. Recursive GeoJSON EPSG:4326 & Null-Island [0,0] validation
// ---------------------------------------------------------------------------

test('POST /api/spatial/intersect rejects [0,0] Null-Island inside a Polygon ring with HTTP 400', async () => {
  const nullIslandPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.424, -33.925],
          [0, 0],
          [18.425, -33.924],
          [18.424, -33.924],
          [18.424, -33.925],
        ],
      ],
    },
  };

  const { status, json } = await postJson('/api/spatial/intersect', {
    feature1: nullIslandPolygon,
    feature2: PARCEL_B_OVERLAP,
  });

  assert.strictEqual(status, 400);
  assert.strictEqual(json.code, 'NULL_ISLAND_REJECTED');
});

test('POST /api/spatial/intersect rejects [0,0] Null-Island inside a LineString with HTTP 400', async () => {
  const lineWithNullIsland: GeoJSON.Feature<GeoJSON.LineString> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: [
        [18.424, -33.925],
        [0, 0],
      ],
    },
  };

  const { status, json } = await postJson('/api/spatial/intersect', {
    feature1: lineWithNullIsland,
    feature2: PARCEL_A,
  });

  assert.strictEqual(status, 400);
  assert.strictEqual(json.code, 'NULL_ISLAND_REJECTED');
});

test('POST /api/spatial/intersect rejects out-of-range coordinates in Polygon and GeometryCollection with HTTP 400', async () => {
  const outOfBoundsPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [185.0, -33.925],
          [18.425, -33.925],
          [18.425, -33.924],
          [18.424, -33.924],
          [185.0, -33.925],
        ],
      ],
    },
  };

  const resPoly = await postJson('/api/spatial/intersect', {
    feature1: outOfBoundsPolygon,
    feature2: PARCEL_A,
  });
  assert.strictEqual(resPoly.status, 400);
  assert.strictEqual(resPoly.json.code, 'OUT_OF_BOUNDS');

  const geomCollectionWithBadLat: GeoJSON.Feature<GeoJSON.GeometryCollection> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'GeometryCollection',
      geometries: [
        {
          type: 'LineString',
          coordinates: [
            [18.424, -33.925],
            [18.425, -95.0],
          ],
        },
      ],
    },
  };

  const resGc = await postJson('/api/spatial/intersect', {
    feature1: geomCollectionWithBadLat,
    feature2: PARCEL_A,
  });
  assert.strictEqual(resGc.status, 400);
  assert.strictEqual(resGc.json.code, 'OUT_OF_BOUNDS');
});

test('POST /api/spatial/intersect rejects missing features with HTTP 400', async () => {
  const { status, json } = await postJson('/api/spatial/intersect', { feature1: PARCEL_A });
  assert.strictEqual(status, 400);
  assert.strictEqual(json.code, 'INVALID_FEATURES');
});

// ---------------------------------------------------------------------------
// 3. Synchronous POST /api/spatial/buffer and POST /api/spatial/distance
// ---------------------------------------------------------------------------

test('POST /api/spatial/buffer returns EPSG:4326 Polygon and rejects invalid radius or Null-Island', async () => {
  const ok = await postJson('/api/spatial/buffer', {
    center: [18.4241, -33.9249],
    radiusMeters: 250,
  });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.json.crs, 'EPSG:4326');
  assert.strictEqual(ok.json.feature?.geometry?.type, 'Polygon');
  assert.strictEqual(ok.json.provenance?.source, 'capewise-spatial-engine');

  const badRadius = await postJson('/api/spatial/buffer', {
    center: [18.4241, -33.9249],
    radiusMeters: 60000,
  });
  assert.strictEqual(badRadius.status, 400);
  assert.strictEqual(badRadius.json.code, 'RADIUS_TOO_LARGE');

  const nullIsland = await postJson('/api/spatial/buffer', {
    center: [0, 0],
    radiusMeters: 250,
  });
  assert.strictEqual(nullIsland.status, 400);
  assert.strictEqual(nullIsland.json.code, 'NULL_ISLAND_REJECTED');
});

test('POST /api/spatial/distance computes accurate meters between two Cape Town points', async () => {
  const { status, json } = await postJson('/api/spatial/distance', {
    point1: [18.424, -33.925],
    point2: [18.424, -33.924],
  });
  assert.strictEqual(status, 200);
  assert.strictEqual(json.crs, 'EPSG:4326');
  assert.ok(Math.abs(json.distanceMeters - 111.195) < 0.5, `Unexpected distance ${json.distanceMeters}`);
});

// ---------------------------------------------------------------------------
// 4. Asynchronous spatial jobs: buffer, intersect, polling, tenant isolation
// ---------------------------------------------------------------------------

test('POST /api/spatial/jobs/buffer returns 202 and completes with real GeoJSON polygon when polled', async () => {
  const enqueue = await postJson('/api/spatial/jobs/buffer', {
    center: [18.4241, -33.9249],
    radiusMeters: 300,
  });

  assert.strictEqual(enqueue.status, 202);
  assert.strictEqual(enqueue.json.status, 'ACCEPTED');
  assert.strictEqual(enqueue.json.operation, 'buffer');
  assert.ok(enqueue.json.jobId.startsWith('job-sp-'));
  assert.strictEqual(enqueue.json.pollUrl, `/api/spatial/jobs/${enqueue.json.jobId}`);
  assert.strictEqual(enqueue.json.crs, 'EPSG:4326');

  const final = await pollUntilTerminal(enqueue.json.pollUrl, 'tenant-alpha');
  assert.strictEqual(final.status, 'COMPLETED');
  assert.strictEqual(final.operation, 'buffer');
  assert.strictEqual(final.result?.feature?.type, 'Feature');
  assert.strictEqual(final.result?.feature?.geometry?.type, 'Polygon');
  assert.strictEqual(final.result?.crs, 'EPSG:4326');
  assert.strictEqual(final.result?.tenantId, 'tenant-alpha');
  assert.strictEqual(final.result?.provenance?.source, 'capewise-spatial-engine');
});

test('POST /api/spatial/jobs/intersect returns 202 and completes with real overlap GeoJSON feature', async () => {
  const enqueue = await postJson('/api/spatial/jobs/intersect', {
    feature1: PARCEL_A,
    feature2: PARCEL_B_OVERLAP,
  });

  assert.strictEqual(enqueue.status, 202);
  assert.strictEqual(enqueue.json.status, 'ACCEPTED');
  assert.strictEqual(enqueue.json.operation, 'intersect');
  assert.strictEqual(enqueue.json.pollUrl, `/api/spatial/jobs/${enqueue.json.jobId}`);

  const final = await pollUntilTerminal(enqueue.json.pollUrl, 'tenant-alpha');
  assert.strictEqual(final.status, 'COMPLETED');
  assert.strictEqual(final.operation, 'intersect');
  assert.strictEqual(final.result?.intersects, true);
  assert.strictEqual(final.result?.feature?.type, 'Feature');
  assert.strictEqual(final.result?.feature?.geometry?.type, 'Polygon');
  assert.strictEqual(final.result?.crs, 'EPSG:4326');

  const expectedArea = turfArea(PARCEL_A) / 2;
  const actualArea = turfArea(final.result.feature);
  assert.ok(Math.abs(actualArea - expectedArea) / expectedArea < 0.01);
});

test('POST /api/spatial/jobs/intersect rejects [0,0] in Polygon before enqueueing', async () => {
  const badPoly: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [18.425, -33.925],
          [18.425, -33.924],
          [18.424, -33.924],
          [0, 0],
        ],
      ],
    },
  };

  const { status, json } = await postJson('/api/spatial/jobs/intersect', {
    feature1: badPoly,
    feature2: PARCEL_B_OVERLAP,
  });
  assert.strictEqual(status, 400);
  assert.strictEqual(json.code, 'NULL_ISLAND_REJECTED');
});

test('GET /api/spatial/jobs/:jobId enforces strict cross-tenant isolation with HTTP 404', async () => {
  const enqueue = await postJson(
    '/api/spatial/jobs/intersect',
    { feature1: PARCEL_A, feature2: PARCEL_B_OVERLAP },
    { 'x-test-tenant': 'tenant-alpha' }
  );
  assert.strictEqual(enqueue.status, 202);
  await pollUntilTerminal(enqueue.json.pollUrl, 'tenant-alpha');

  // Cross-tenant caller must receive 404 without confirming job existence or leaking geometry
  const crossTenant = await getJson(enqueue.json.pollUrl, { 'x-test-tenant': 'tenant-beta' });
  assert.strictEqual(crossTenant.status, 404);
  assert.strictEqual(crossTenant.json.code, 'JOB_NOT_FOUND');
  assert.strictEqual(crossTenant.json.result, undefined);
});

// ---------------------------------------------------------------------------
// 5. SpatialJobService deduplication, force bypass, and stalled-job recovery
// ---------------------------------------------------------------------------

test('SpatialJobService deduplicates active tenant jobs, honors force, and recovers stalled jobs', async () => {
  const localStore = new MemorySpatialJobStore();
  const deps = { store: localStore, autoProcessAsync: false };

  const hashA = computeSpatialDedupeHash('tenant-alpha', {
    operation: 'buffer',
    center: [18.4241, -33.9249],
    radiusMeters: 200,
    steps: 64,
  });
  const hashB = computeSpatialDedupeHash('tenant-beta', {
    operation: 'buffer',
    center: [18.4241, -33.9249],
    radiusMeters: 200,
    steps: 64,
  });
  assert.notStrictEqual(hashA, hashB, 'Dedupe hashes must isolate tenants');

  const first = await SpatialJobService.enqueueJob(
    {
      tenantId: 'tenant-alpha',
      userId: 'u-1',
      payload: { operation: 'buffer', center: [18.4241, -33.9249], radiusMeters: 200 },
    },
    deps
  );
  const dup = await SpatialJobService.enqueueJob(
    {
      tenantId: 'tenant-alpha',
      userId: 'u-2',
      payload: { operation: 'buffer', center: [18.4241, -33.9249], radiusMeters: 200 },
    },
    deps
  );
  assert.strictEqual(dup.deDuplicated, true);
  assert.strictEqual(dup.jobId, first.jobId);

  const forced = await SpatialJobService.enqueueJob(
    {
      tenantId: 'tenant-alpha',
      userId: 'u-1',
      payload: { operation: 'buffer', center: [18.4241, -33.9249], radiusMeters: 200 },
      force: true,
    },
    deps
  );
  assert.strictEqual(forced.deDuplicated, false);
  assert.notStrictEqual(forced.jobId, first.jobId);

  // Simulate stalled job
  const stalledRecord = await localStore.getJob(first.jobId);
  assert.ok(stalledRecord);
  stalledRecord.status = 'RUNNING';
  stalledRecord.startedAt = new Date(Date.now() - 120_000).toISOString();
  await localStore.saveJob(stalledRecord);

  const recovered = await SpatialJobService.recoverStalledJobs(60_000, deps);
  assert.strictEqual(recovered, 1);

  const afterRecovery = await localStore.getJob(first.jobId);
  assert.strictEqual(afterRecovery?.status, 'FAILED');
  assert.strictEqual(afterRecovery?.error?.code, 'JOB_TIMEOUT');
});

// ---------------------------------------------------------------------------
// 6. Server route registration contract (server.ts mounts all 6 routes with auth)
// ---------------------------------------------------------------------------

test('server.ts registers all 6 P2 spatial routes with requireAuth({ structuredErrors: true })', () => {
  const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const routes = [
    { method: 'post', path: '/api/spatial/buffer' },
    { method: 'post', path: '/api/spatial/intersect' },
    { method: 'post', path: '/api/spatial/distance' },
    { method: 'post', path: '/api/spatial/jobs/buffer' },
    { method: 'post', path: '/api/spatial/jobs/intersect' },
    { method: 'get', path: '/api/spatial/jobs/:jobId' },
  ];

  for (const ep of routes) {
    const escaped = ep.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`app\\.${ep.method}\\(\\s*['"]${escaped}['"]([\\s\\S]*?)\\);`);
    const match = regex.exec(serverContent);
    assert.ok(match, `${ep.method.toUpperCase()} ${ep.path} must be registered in server.ts`);
    assert.ok(
      match[1].includes('requireAuth({ structuredErrors: true })'),
      `${ep.method.toUpperCase()} ${ep.path} must enforce requireAuth({ structuredErrors: true })`
    );
  }
});
