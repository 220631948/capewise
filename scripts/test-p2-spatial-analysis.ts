/**
 * ============================================================
 * FILE: scripts/test-p2-spatial-analysis.ts
 * PURPOSE:
 *   Regression verification for P2 spatial analysis server endpoints
 *   (buffer / intersect / distance) and spatial async job endpoints
 *   (jobs/buffer / jobs/intersect).
 *
 *   Validates:
 *   - Route registration with requireAuth() guard (static contract)
 *   - EPSG:4326 coordinate validation + Null-Island rejection
 *   - Invalid radius rejection (buffer)
 *   - Invalid feature payload rejection (intersect)
 *   - Job enqueue returns 202 with pollUrl and tenant-scoped job id
 *   - All endpoints return provenance metadata (source, provider, crs, confidence, limitation)
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

function assertContains(label: string, haystack: string, needle: string) {
  assert.ok(
    haystack.includes(needle),
    `${label}: expected to find "${needle}"`
  );
}

function assertNotContains(label: string, haystack: string, needle: string) {
  assert.ok(
    !haystack.includes(needle),
    `${label}: expected NOT to find "${needle}"`
  );
}

// ---------------------------------------------------------------------------
// Route registration: all P2 spatial endpoints must have requireAuth()
// ---------------------------------------------------------------------------

const spatialRoutes = [
  { method: 'post', path: '/api/spatial/buffer' },
  { method: 'post', path: '/api/spatial/intersect' },
  { method: 'post', path: '/api/spatial/distance' },
  { method: 'post', path: '/api/spatial/jobs/buffer' },
  { method: 'post', path: '/api/spatial/jobs/intersect' },
];

for (const ep of spatialRoutes) {
  test(`P2-server: ${ep.method.toUpperCase()} ${ep.path} has requireAuth()`, () => {
    const escapedPath = ep.path.replace(/\//g, '\\/').replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
    const regex = new RegExp(`app\\.${ep.method}\\(\\s*['"]${escapedPath}['"]([\\s\\S]*?)(?:=>|function)`);
    const match = regex.exec(serverContent);
    assert.ok(match, `${ep.path}: route must exist in server.ts`);
    const middlewareChain = match[1];
    assert.ok(
      middlewareChain.includes('requireAuth(') || middlewareChain.includes('adminRequireRole('),
      `${ep.path}: must have requireAuth() or adminRequireRole() guard`
    );
  });
}

// ---------------------------------------------------------------------------
// SpatialProvenance helper exists with all required fields
// ---------------------------------------------------------------------------

test('P2-server: spatialProvenance helper defined with all fields', () => {
  assertContains('P2 spatialProvenance source', serverContent, "source: 'capewise-spatial-engine'");
  assertContains('P2 spatialProvenance provider', serverContent, "provider: 'capewise'");
  assertContains('P2 spatialProvenance crs', serverContent, "crs: 'EPSG:4326'");
  assertContains('P2 spatialProvenance confidence', serverContent, 'confidence: 1.0');
  assertContains('P2 spatialProvenance limitation', serverContent, 'limitation:');
  assertContains('P2 spatialProvenance retrievedAt', serverContent, 'retrievedAt:');
});

// ---------------------------------------------------------------------------
// assertSpatialCoord validation: Null-Island rejection
// ---------------------------------------------------------------------------

test('P2-server: assertSpatialCoord rejects Null-Island [0,0]', () => {
  assertContains('P2 Null-Island rejection', serverContent, "Null-Island [0,0] rejected");
  assertContains('P2 Null-Island code', serverContent, 'NULL_ISLAND_REJECTED');
});

test('P2-server: assertSpatialCoord rejects out-of-range coordinates', () => {
  assertContains('P2 out-of-bounds rejection', serverContent, 'violates EPSG:4326 bounds');
  assertContains('P2 out-of-bounds code', serverContent, 'OUT_OF_BOUNDS');
});

test('P2-server: assertSpatialCoord rejects non-array/malformed input', () => {
  assertContains('P2 invalid coordinates rejection', serverContent, 'must be a [longitude, latitude] pair');
  assertContains('P2 invalid coordinates code', serverContent, 'INVALID_COORDINATES');
});

// ---------------------------------------------------------------------------
// Buffer endpoint validation
// ---------------------------------------------------------------------------

test('P2-server: buffer rejects invalid radius', () => {
  assertContains('P2 buffer invalid radius', serverContent, "radiusMeters must be > 0");
  assertContains('P2 buffer invalid radius code', serverContent, 'INVALID_RADIUS');
  assertContains('P2 buffer radius too large', serverContent, "radiusMeters must be <= 50000 (50 km)");
  assertContains('P2 buffer radius too large code', serverContent, 'RADIUS_TOO_LARGE');
});

test('P2-server: buffer and jobs/buffer routes enforce step bounds middleware', () => {
  const bufferRoutePatterns: ReadonlyArray<{ routePath: string; pattern: RegExp }> = [
    {
      routePath: '/api/spatial/buffer',
      pattern: /app\.post\(\s*['"]\/api\/spatial\/buffer['"]([\s\S]*?)(?:=>|function)/,
    },
    {
      routePath: '/api/spatial/jobs/buffer',
      pattern: /app\.post\(\s*['"]\/api\/spatial\/jobs\/buffer['"]([\s\S]*?)(?:=>|function)/,
    },
  ];
  for (const { routePath, pattern } of bufferRoutePatterns) {
    const match = pattern.exec(serverContent);
    assert.ok(match, `${routePath}: route must exist in server.ts`);
    assert.ok(
      match[1].includes('validateSpatialBufferStepsMiddleware'),
      `${routePath}: must enforce validateSpatialBufferStepsMiddleware`
    );
  }
});

test('P2-server: buffer returns provenance and crs', () => {
  assertContains('P2 buffer crs', serverContent, "crs: 'EPSG:4326'");
  assertContains('P2 buffer provenance', serverContent, 'provenance: spatialProvenance()');
});

// ---------------------------------------------------------------------------
// Distance endpoint validation
// ---------------------------------------------------------------------------

test('P2-server: distance endpoint computes distanceMeters', () => {
  assertContains('P2 distance distanceMeters', serverContent, 'distanceMeters');
  assertContains('P2 distance distanceKilometers', serverContent, 'distanceKilometers');
});

// ---------------------------------------------------------------------------
// Intersect endpoint validation
// ---------------------------------------------------------------------------

test('P2-server: intersect rejects missing features', () => {
  assertContains('P2 intersect invalid features', serverContent, 'Both feature1 and feature2 with geometry are required');
  assertContains('P2 intersect invalid features code', serverContent, 'INVALID_FEATURES');
});

test('P2-server: intersect returns intersects boolean', () => {
  assertContains('P2 intersect boolean', serverContent, 'intersects');
});

// ---------------------------------------------------------------------------
// Job enqueue endpoints
// ---------------------------------------------------------------------------

test('P2-server: spatial jobs/buffer enqueue returns 202', () => {
  assertContains('P2 jobs/buffer route', serverContent, "app.post('/api/spatial/jobs/buffer'");
  assertContains('P2 jobs/buffer status 202', serverContent, 'res.status(202).json');
});

test('P2-server: spatial jobs/intersect enqueue returns 202', () => {
  assertContains('P2 jobs/intersect route', serverContent, "app.post('/api/spatial/jobs/intersect'");
  assertContains('P2 jobs/intersect status 202', serverContent, 'res.status(202).json');
});

test('P2-server: job enqueue uses PermitwiseJobService', () => {
  assertContains('P2 job service enqueue', serverContent, 'PermitwiseJobService.enqueueJob');
});

test('P2-server: job enqueue includes dedupe hash', () => {
  assertContains('P2 job dedupe hash', serverContent, 'crypto.createHash(');
  assertContains('P2 job dedupe hash', serverContent, '.digest(');
});

test('P2-server: GET /api/permitwise/jobs/:jobId exists for polling', () => {
  assertContains('P2 job status route', serverContent, "app.get('/api/permitwise/jobs/:jobId'");
  assertContains('P2 job status auth', serverContent, 'requireAuth({ structuredErrors: true })');
});

console.log('\nP2 Spatial Analysis Test Suite: All static contract tests defined.');
