/**
 * ============================================================
 * FILE: scripts/test-p2-spatial-analysis.ts
 * PURPOSE:
 *   Executable unit and HTTP integration regression suite for P2 spatial
 *   analysis: geodesic WGS84 metric buffering (`getBufferPolygon`,
 *   `createParametricBuffer`, `POST /api/spatial/buffer`) and P2 route
 *   auth/provenance contracts.
 *
 * RESPONSIBILITIES:
 *   - Verify geodesic WGS84 vertex coordinates, radial distance (within 1%),
 *     polygon area (within 1% of pi*r^2), closed ring structure (65 positions
 *     for steps=64), and zero self-intersections for Cape Town buffers
 *   - Verify parity between `getBufferPolygon` (used by MapPage `handleGisBuffer`)
 *     and `createParametricBuffer`
 *   - Verify EPSG:4326 coordinate validation, Null-Island `[0, 0]` rejection,
 *     radius bounds (`0 < radiusMeters <= 50000`), and topology rejection on
 *     degenerate outputs
 *   - Execute live HTTP integration tests against an ephemeral Express server
 *     mounting `POST /api/spatial/buffer`
 *   - Guard `requireAuth()` middleware registration on all P2 spatial routes
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:spatial`, `npm run test:quality`,
 *   `npm run test:discover`, and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - Unit tests for `getBufferPolygon`, `createParametricBuffer`,
 *     `isValidBufferRadiusMeters`, and `assertSpatialCoord`
 *   - HTTP integration tests for `POST /api/spatial/buffer`
 *   - Route registration auth guard verification on `server.ts`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express
 *   - Modular @turf/distance, @turf/area, @turf/kinks
 *   - ../src/services/spatialAnalysisBus.ts
 *   - ../src/server/routes/spatialBufferRoute.ts
 *
 * DATA FLOW:
 *   Input:  Cape Town EPSG:4326 coordinates `[18.4241, -33.9249]` and edge cases
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced static `fs.readFileSync` substring buffer checks
 *     with executable geodesic buffer unit and HTTP integration tests.
 *   - 2026-12-28: Replaced incomplete slash-only regex path escaping in P2
 *     route auth-guard checks with direct substring extraction (CodeQL fix).
 *
 * AI AGENT NOTES:
 *   - Keep modular `@turf/*` imports only (never `@turf/turf` barrel).
 *   - Do not weaken geodesic radius or area accuracy tolerances (1%).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import turfDistance from '@turf/distance';
import turfArea from '@turf/area';
import turfKinks from '@turf/kinks';

import {
  getBufferPolygon,
  createParametricBuffer,
  isValidBufferRadiusMeters,
} from '../src/services/spatialAnalysisBus.ts';
import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';
import {
  assertSpatialCoord,
  createSpatialBufferHandler,
  createSpatialProvenance,
} from '../src/server/routes/spatialBufferRoute.ts';

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

function assertGeodesicBufferAccuracy(
  feature: GeoJSON.Feature<GeoJSON.Polygon>,
  center: [number, number],
  radiusMeters: number,
  expectedRingPositions: number
) {
  assert.equal(feature.type, 'Feature');
  assert.equal(feature.geometry.type, 'Polygon');
  assert.equal(feature.geometry.coordinates.length, 1, 'outer ring only');

  const ring = feature.geometry.coordinates[0];
  assert.equal(
    ring.length,
    expectedRingPositions,
    `expected ${expectedRingPositions} ring positions, got ${ring.length}`
  );

  // Closed ring invariant
  assert.deepStrictEqual(ring[0], ring[ring.length - 1], 'polygon ring must be closed');

  // Every vertex must be in valid EPSG:4326 around the center and within 1% of radiusMeters
  for (let i = 0; i < ring.length; i += 1) {
    const [lng, lat] = ring[i];
    assert.ok(Number.isFinite(lng) && Number.isFinite(lat), `vertex ${i} must be finite`);
    assert.ok(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90, `vertex ${i} in EPSG:4326 bounds`);
    assert.ok(
      !(Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001),
      `vertex ${i} [${lng}, ${lat}] must not collapse near Null Island`
    );

    const dist = turfDistance(center, [lng, lat], { units: 'meters' });
    const relErr = Math.abs(dist - radiusMeters) / radiusMeters;
    assert.ok(
      relErr <= 0.01,
      `vertex ${i} geodesic distance ${dist.toFixed(3)} m deviates ${(relErr * 100).toFixed(3)}% from ${radiusMeters} m`
    );
  }

  // Polygon geodesic area must match pi * r^2 within 1%
  const expectedArea = Math.PI * radiusMeters * radiusMeters;
  const computedArea = turfArea(feature);
  const areaRelErr = Math.abs(computedArea - expectedArea) / expectedArea;
  assert.ok(
    areaRelErr <= 0.01,
    `buffer area ${computedArea.toFixed(1)} m^2 deviates ${(areaRelErr * 100).toFixed(3)}% from expected ${expectedArea.toFixed(1)} m^2`
  );

  // Non-self-intersecting topology
  const kinks = turfKinks(feature);
  assert.equal(kinks.features.length, 0, 'buffer polygon must have zero self-intersections');
}

// ---------------------------------------------------------------------------
// 1. Geodesic WGS84 unit tests for getBufferPolygon & createParametricBuffer
// ---------------------------------------------------------------------------

test('getBufferPolygon computes an accurate 500 m geodesic WGS84 buffer around Cape Town', () => {
  const poly = getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: 64, units: 'meters' });
  assert.ok(poly, 'expected non-null Feature<Polygon>');
  assertGeodesicBufferAccuracy(poly, CAPE_TOWN_CENTER, 500, 65);
});

test('getBufferPolygon and createParametricBuffer produce identical geodesic polygons', () => {
  // Matches MapPage.tsx handleGisBuffer call signature: getBufferPolygon([lng, lat], targetRadius)
  const fromMapHandler = getBufferPolygon(CAPE_TOWN_CENTER, 500);
  const fromParametric = createParametricBuffer(CAPE_TOWN_CENTER, 500, 'meters');

  assert.ok(fromMapHandler, 'getBufferPolygon must return a polygon');
  assert.equal(fromParametric.isValid, true);
  assert.equal(fromParametric.error, null);
  assert.ok(fromParametric.feature, 'createParametricBuffer must return a polygon');
  assert.deepStrictEqual(
    fromMapHandler.geometry.coordinates,
    fromParametric.feature.geometry.coordinates,
    'handleGisBuffer and createParametricBuffer must produce identical polygon coordinates'
  );
});

test('getBufferPolygon accepts 50,000 m upper bound and rejects invalid radii', () => {
  assert.equal(isValidBufferRadiusMeters(50000).valid, true);
  assert.equal(isValidBufferRadiusMeters(50001).valid, false);
  assert.equal(isValidBufferRadiusMeters(0).valid, false);
  assert.equal(isValidBufferRadiusMeters(-100).valid, false);
  assert.equal(isValidBufferRadiusMeters(Number.NaN).valid, false);

  const maxBuf = getBufferPolygon(CAPE_TOWN_CENTER, 50000, { steps: 64, units: 'meters' });
  assert.ok(maxBuf, '50,000 m buffer must succeed');
  assertGeodesicBufferAccuracy(maxBuf, CAPE_TOWN_CENTER, 50000, 65);

  assert.throws(() => getBufferPolygon(CAPE_TOWN_CENTER, 0), /invalid/i);
  assert.throws(() => getBufferPolygon(CAPE_TOWN_CENTER, -50), /invalid/i);
  assert.throws(() => getBufferPolygon(CAPE_TOWN_CENTER, 50001), /invalid/i);
});

test('getBufferPolygon and createParametricBuffer reject Null Island [0, 0] and out-of-range coords', () => {
  assert.throws(() => getBufferPolygon([0, 0], 500), /Null Island/i);
  assert.throws(() => getBufferPolygon([181, -33.9249], 500), /EPSG:4326|violates/i);
  assert.throws(() => getBufferPolygon([18.4241, -91], 500), /EPSG:4326|violates/i);

  const nullIslandResult = createParametricBuffer([0, 0], 500, 'meters');
  assert.equal(nullIslandResult.isValid, false);
  assert.equal(nullIslandResult.feature, null);
  assert.match(nullIslandResult.error ?? '', /Null Island/i);

  const tooLargeResult = createParametricBuffer(CAPE_TOWN_CENTER, 51, 'kilometers');
  assert.equal(tooLargeResult.isValid, false);
  assert.equal(tooLargeResult.feature, null);
});

test('getBufferPolygon throws structured error on degenerate ring output and validateGeometry rejects self-intersections', () => {
  assert.throws(
    () => getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: 2, units: 'meters' }),
    /\[Buffer\]/
  );

  const validPoly = getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: 64, units: 'meters' });
  assert.ok(validPoly);
  const validTopo = SpatialComputationService.validateGeometry(validPoly.geometry);
  assert.equal(validTopo.isValid, true);
  assert.equal(validTopo.hasSelfIntersection, false);

  // Self-intersecting bowtie polygon near Cape Town must be flagged invalid
  const bowtie: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [[
      [18.42, -33.92],
      [18.43, -33.93],
      [18.43, -33.92],
      [18.42, -33.93],
      [18.42, -33.92],
    ]],
  };
  const bowtieTopo = SpatialComputationService.validateGeometry(bowtie);
  assert.equal(bowtieTopo.isValid, false);
  assert.equal(bowtieTopo.hasSelfIntersection, true);
});

// ---------------------------------------------------------------------------
// 2. Executable HTTP integration tests for POST /api/spatial/buffer
// ---------------------------------------------------------------------------

async function withSpatialBufferServer(
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { auth?: unknown }).auth = {
      identity: { tenantId: 'tenant-cape-town-test' },
    };
    next();
  });
  app.post('/api/spatial/buffer', createSpatialBufferHandler());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('POST /api/spatial/buffer returns accurate EPSG:4326 geodesic polygon and provenance', async () => {
  await withSpatialBufferServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/spatial/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        center: CAPE_TOWN_CENTER,
        radiusMeters: 500,
        steps: 64,
      }),
    });

    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      feature: GeoJSON.Feature<GeoJSON.Polygon>;
      center: [number, number];
      radiusMeters: number;
      crs: string;
      tenantId: string;
      provenance: ReturnType<typeof createSpatialProvenance>;
    };

    assert.equal(body.crs, 'EPSG:4326');
    assert.deepStrictEqual(body.center, CAPE_TOWN_CENTER);
    assert.equal(body.radiusMeters, 500);
    assert.equal(body.tenantId, 'tenant-cape-town-test');
    assert.equal(body.provenance.source, 'capewise-spatial-engine');
    assert.equal(body.provenance.provider, 'capewise');
    assert.equal(body.provenance.crs, 'EPSG:4326');
    assert.equal(body.provenance.confidence, 1.0);
    assert.ok(body.provenance.limitation.includes('geodesic WGS84'));

    assertGeodesicBufferAccuracy(body.feature, CAPE_TOWN_CENTER, 500, 65);
  });
});

test('POST /api/spatial/buffer rejects Null Island [0, 0], out-of-bounds coords, and invalid radii with HTTP 400', async () => {
  await withSpatialBufferServer(async (baseUrl) => {
    const cases: Array<{ name: string; payload: Record<string, unknown>; expectedCode: string }> = [
      {
        name: 'Null Island [0, 0]',
        payload: { center: [0, 0], radiusMeters: 500 },
        expectedCode: 'NULL_ISLAND_REJECTED',
      },
      {
        name: 'out-of-bounds longitude',
        payload: { center: [200, -33.9249], radiusMeters: 500 },
        expectedCode: 'OUT_OF_BOUNDS',
      },
      {
        name: 'malformed center',
        payload: { center: 'not-a-tuple', radiusMeters: 500 },
        expectedCode: 'INVALID_COORDINATES',
      },
      {
        name: 'zero radius',
        payload: { center: CAPE_TOWN_CENTER, radiusMeters: 0 },
        expectedCode: 'INVALID_RADIUS',
      },
      {
        name: 'negative radius',
        payload: { center: CAPE_TOWN_CENTER, radiusMeters: -250 },
        expectedCode: 'INVALID_RADIUS',
      },
      {
        name: 'radius above 50,000 m',
        payload: { center: CAPE_TOWN_CENTER, radiusMeters: 50001 },
        expectedCode: 'RADIUS_TOO_LARGE',
      },
    ];

    for (const tc of cases) {
      const res = await fetch(`${baseUrl}/api/spatial/buffer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(tc.payload),
      });
      assert.equal(res.status, 400, `${tc.name}: expected HTTP 400, got ${res.status}`);
      const body = (await res.json()) as { error: string; code: string };
      assert.equal(body.code, tc.expectedCode, `${tc.name}: unexpected error code`);
    }

    // Exact 50,000 m upper bound succeeds with HTTP 200
    const maxRes = await fetch(`${baseUrl}/api/spatial/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ center: CAPE_TOWN_CENTER, radiusMeters: 50000 }),
    });
    assert.equal(maxRes.status, 200, 'radiusMeters=50000 must succeed with HTTP 200');
  });
});

test('assertSpatialCoord validates EPSG:4326 bounds and rejects Null Island', () => {
  assert.deepStrictEqual(assertSpatialCoord(CAPE_TOWN_CENTER, 'center'), CAPE_TOWN_CENTER);
  assert.throws(() => assertSpatialCoord([0, 0], 'center'), { code: 'NULL_ISLAND_REJECTED' });
  assert.throws(() => assertSpatialCoord([181, 0], 'center'), { code: 'OUT_OF_BOUNDS' });
  assert.throws(() => assertSpatialCoord([18.42], 'center'), { code: 'INVALID_COORDINATES' });
});

// ---------------------------------------------------------------------------
// 3. Route registration auth guard: all P2 spatial routes must have requireAuth()
// ---------------------------------------------------------------------------

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

const spatialRoutes = [
  { method: 'post', path: '/api/spatial/buffer' },
  { method: 'post', path: '/api/spatial/intersect' },
  { method: 'post', path: '/api/spatial/distance' },
  { method: 'post', path: '/api/spatial/jobs/buffer' },
  { method: 'post', path: '/api/spatial/jobs/intersect' },
];

function extractRouteMiddlewareChain(
  source: string,
  method: string,
  routePath: string
): string | null {
  const markers = [`app.${method}('${routePath}'`, `app.${method}("${routePath}"`];
  const startIdx = markers
    .map((marker) => source.indexOf(marker))
    .find((idx) => idx !== -1);
  if (startIdx === undefined) return null;

  const afterPath = source.slice(startIdx);
  const arrowIdx = afterPath.indexOf('=>');
  const fnIdx = afterPath.indexOf('function');
  const endIdx =
    arrowIdx !== -1 && fnIdx !== -1
      ? Math.min(arrowIdx, fnIdx)
      : arrowIdx !== -1
        ? arrowIdx
        : fnIdx;
  return endIdx === -1 ? null : afterPath.slice(0, endIdx);
}

for (const ep of spatialRoutes) {
  test(`P2-server: ${ep.method.toUpperCase()} ${ep.path} has requireAuth()`, () => {
    const middlewareChain = extractRouteMiddlewareChain(serverContent, ep.method, ep.path);
    assert.ok(middlewareChain, `${ep.path}: route must exist in server.ts`);
    assert.ok(
      middlewareChain.includes('requireAuth(') || middlewareChain.includes('adminRequireRole('),
      `${ep.path}: must have requireAuth() or adminRequireRole() guard`
    );
  });
}
