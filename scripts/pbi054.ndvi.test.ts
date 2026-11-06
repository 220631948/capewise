/**
 * ============================================================
 * FILE: scripts/pbi054.ndvi.test.ts
 * PURPOSE:   Focused regression tests for PBI-054 NDVI STAC behavior.
 * RESPONSIBILITIES:   - Verify validation, normalization, provenance, timeout, and tile fallback.
 * ARCHITECTURE ROLE:  Node test-runner coverage for the Earth Observation API abstraction.
 * KEY ELEMENTS:       - NDVI validation and service tests.
 * DEPENDENCIES:       - node:test, ndviService, ndviRoutes.
 * DATA FLOW:  Input: representative HTTP/service fixtures. Output: executable assertions.
 * CHANGE NOTES:  - Tests use injected STAC searches and never call public catalogs.
 * AI AGENT NOTES:  - Unavailable tiles must remain structured JSON, never fabricated PNG bytes.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTileProxyHandler } from '../src/server/routes/ndviRoutes.ts';
import {
  NdviQueryValidationError,
  NdviStacService,
  normalizeStacScene,
  validateNdviQuery,
  validateNdviTileQuery
} from '../src/services/earthObservation/ndviService.ts';

const scene = {
  id: 'S2A_TEST',
  datetime: '2026-10-15T10:00:00Z',
  cloudCoverPercent: 4,
  assets: { redUrl: 'https://example.test/B04.tif', nirUrl: 'https://example.test/B08.tif' }
};

test('validates bbox, date, cloud cover, and expression allowlist', () => {
  const query = validateNdviQuery({
    bbox: '18.3,-34.2,18.5,-34.0',
    date: '2026-10-01/2026-10-31',
    maxCloudCover: '15',
    expression: '(B08 - B04) / (B08 + B04)'
  });

  test('allows tile validation without a search bbox', () => {
    assert.doesNotThrow(() => validateNdviTileQuery({
      expression: 'ndvi',
      date: '2026-10-01/2026-10-31',
      maxCloudCover: '15'
    }));
  });
  assert.equal(query.expression, '(B08-B04)/(B08+B04)');
  assert.throws(() => validateNdviQuery({ bbox: '0,0,1,1', date: '2026-10-01', expression: 'B01+B02' }), NdviQueryValidationError);
  assert.throws(() => validateNdviQuery({ bbox: '18,-34,17,-33', date: '2026-10-01' }), NdviQueryValidationError);
});

test('normalizes STAC scene metadata with explicit Tier 1 provenance', () => {
  const normalized = normalizeStacScene(scene, '2026-11-05T00:00:00Z');
  assert.equal(normalized.assets.red, scene.assets.redUrl);
  assert.equal(normalized.provenance.evidenceTier, 1);
  assert.equal(normalized.provenance.collection, 'sentinel-2-l2a');
  assert.equal(normalized.provenance.sceneId, scene.id);
});

test('bounds STAC results and filters cloud/date before returning scenes', async () => {
  const service = new NdviStacService({
    search: async () => [scene, { ...scene, id: 'CLOUDY', cloudCoverPercent: 80 }, { ...scene, id: 'OLD', datetime: '2025-01-01T00:00:00Z' }]
  });
  const results = await service.searchScenes(validateNdviQuery({
    bbox: '18.3,-34.2,18.5,-34.0',
    date: '2026-10-01/2026-10-31'
  }));
  assert.deepEqual(results.map(item => item.id), ['S2A_TEST']);
});

test('returns a timeout when STAC search exceeds the bound', async () => {
  const service = new NdviStacService({
    timeoutMs: 5,
    search: () => new Promise(() => undefined)
  });
  await assert.rejects(
    service.searchScenes(validateNdviQuery({ bbox: '18.3,-34.2,18.5,-34.0', date: '2026-10-01' })),
    /timed out/
  );
});

test('returns structured unavailable tile response without PNG bytes', async () => {
  const responses: Array<{ statusCode?: number; body?: unknown }> = [];
  const response = {
    status(code: number) { responses[0].statusCode = code; return this; },
    json(body: unknown) { responses[0].body = body; },
    type() { return this; },
    send() { throw new Error('PNG must not be sent'); }
  } as never;
  responses.push({});
  await createTileProxyHandler({ titilerUrl: '' })({ z: '1', x: '2', y: '3', query: {} }, response);
  assert.equal(responses[0].statusCode, 503);
  assert.deepEqual(responses[0].body, {
    code: 'TITILER_UNAVAILABLE',
    message: 'NDVI tile rendering is unavailable because TiTiler is not configured.',
    available: false,
    provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
  });
});

test('rejects out-of-range tile coordinates', async () => {
  const responses: Array<{ statusCode?: number; body?: unknown }> = [];
  const response = {
    status(code: number) { responses[0].statusCode = code; return this; },
    json(body: unknown) { responses[0].body = body; },
    setHeader() { return this; },
    type() { return this; },
    send() { throw new Error('PNG must not be sent'); }
  } as never;
  responses.push({});
  await createTileProxyHandler({ titilerUrl: 'https://titiler.xyz', fetchImpl: async () => { throw new Error('fetch must not run'); } })(
    { z: '23', x: '1', y: '1', query: { url: 'https://example.test/cog.tif' } },
    response
  );
  assert.equal(responses[0].statusCode, 400);
  assert.equal((responses[0].body as { code?: string }).code, 'INVALID_TILE_COORDINATES');
});

test('blocks arbitrary upstream hosts for configured TiTiler URL', async () => {
  const responses: Array<{ statusCode?: number; body?: unknown }> = [];
  const response = {
    status(code: number) { responses[0].statusCode = code; return this; },
    json(body: unknown) { responses[0].body = body; },
    setHeader() { return this; },
    type() { return this; },
    send() { throw new Error('PNG must not be sent'); }
  } as never;
  responses.push({});
  await createTileProxyHandler({ titilerUrl: 'https://evil.example', fetchImpl: async () => { throw new Error('fetch must not run'); } })(
    { z: '1', x: '1', y: '1', query: { url: 'https://example.test/cog.tif' } },
    response
  );
  assert.equal(responses[0].statusCode, 503);
  assert.equal((responses[0].body as { code?: string }).code, 'TITILER_UNAVAILABLE');
});

test('drops unsupported tile query parameters and blocks unsupported-only requests', async () => {
  let seenUrl = '';
  const responses: Array<{ statusCode?: number; body?: unknown; type?: string }> = [];
  const response = {
    status(code: number) { responses[0].statusCode = code; return this; },
    json(body: unknown) { responses[0].body = body; },
    setHeader(name: string, value: string) { if (name.toLowerCase() === 'content-type') responses[0].type = value; return this; },
    type(value: string) { responses[0].type = value; return this; },
    send(body: unknown) { responses[0].body = body; }
  } as never;
  responses.push({});
  await createTileProxyHandler({
    titilerUrl: 'https://titiler.xyz',
    fetchImpl: async (url) => {
      seenUrl = String(url);
      return new Response(Buffer.from([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
  })({ z: '1', x: '1', y: '1', query: { expression: 'ndvi', evil: 'https://attacker.test', url: 'https://example.test/cog.tif' } }, response);
  assert.equal(responses[0].statusCode, 200);
  assert.ok(seenUrl.includes('expression=ndvi'));
  assert.ok(!seenUrl.includes('evil='));
});
