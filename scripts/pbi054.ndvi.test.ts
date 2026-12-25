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
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { createNdviRouter, createTileProxyHandler } from '../src/server/routes/ndviRoutes.ts';
import {
  NdviQueryValidationError,
  NdviStacService,
  normalizeStacScene,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileCoords,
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
    setHeader() { return this; },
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

function fakeResponse(state: { statusCode?: number; body?: unknown; headers: Record<string, string>; sent?: Buffer }) {
  return {
    status(code: number) { state.statusCode = code; return this; },
    json(body: unknown) { state.body = body; },
    setHeader(name: string, value: string) { state.headers[name.toLowerCase()] = value; return this; },
    type() { return this; },
    send(body: Buffer) { state.sent = body; }
  } as never;
}

const ALLOWED_ASSET = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/collection/S2A/B08.tif';

test('confines assetUrl to allowlisted https STAC asset hosts', () => {
  assert.equal(validateNdviAssetUrl(ALLOWED_ASSET), ALLOWED_ASSET);
  assert.doesNotThrow(() => validateNdviTileQuery({ assetUrl: ALLOWED_ASSET }));

  const rejected = [
    'http://sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif',
    'https://169.254.169.254/latest/meta-data/',
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com.evil.test/B08.tif',
    'https://evil.test/sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif',
    'https://user:pass@sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif',
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com:8443/B08.tif',
    'file:///etc/passwd'
  ];
  for (const candidate of rejected) {
    assert.throws(() => validateNdviAssetUrl(candidate), NdviQueryValidationError, candidate);
    assert.throws(() => validateNdviTileQuery({ assetUrl: candidate }), NdviQueryValidationError, candidate);
  }
});

test('refuses to proxy a non-allowlisted assetUrl without calling upstream', async () => {
  const state = { headers: {} as Record<string, string> };
  let fetched = false;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => { fetched = true; throw new Error('must not fetch'); }) as typeof fetch
  });

  await handler({ z: '2', x: '2', y: '3', query: { assetUrl: 'https://evil.test/B08.tif' } }, fakeResponse(state));
  assert.equal(fetched, false);
  assert.equal(state.statusCode, 400);
  assert.match(String((state.body as { code?: string }).code), /INVALID_NDVI_QUERY/);
  assert.equal(state.headers['cache-control'], 'no-store');
});

test('requires an assetUrl when TiTiler is configured', async () => {
  const state = { headers: {} as Record<string, string> };
  let fetched = false;
  await createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => { fetched = true; throw new Error('must not fetch'); }) as typeof fetch
  })({ z: '2', x: '2', y: '3', query: {} }, fakeResponse(state));

  assert.equal(fetched, false);
  assert.equal(state.statusCode, 400);
  assert.equal(state.headers['cache-control'], 'no-store');
});

test('emits the seven-day public caching contract on success and no-store on failure', async () => {
  let requested: string | undefined;
  const okHandler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async (input: RequestInfo | URL) => {
      requested = String(input);
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/png' }
      });
    }) as typeof fetch
  });
  const okState = { headers: {} as Record<string, string> };
  await okHandler({ z: '2', x: '2', y: '3', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(okState));

  assert.equal(okState.statusCode, 200);
  assert.equal(okState.headers['cache-control'], 'public, max-age=604800');
  assert.match(String(requested), /\/cog\/tiles\/2\/2\/3\.png\?/);
  assert.match(String(requested), /url=https%3A%2F%2Fsentinel-cogs/);

  const failHandler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch
  });
  const failState = { headers: {} as Record<string, string> };
  await failHandler({ z: '2', x: '2', y: '3', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(failState));

  assert.equal(failState.statusCode, 502);
  assert.equal(failState.headers['cache-control'], 'no-store');
});

test('validates canonical integer Web Mercator tile coordinates and bounds', () => {
  assert.deepEqual(validateNdviTileCoords('0', '0', '0'), { z: 0, x: 0, y: 0 });
  assert.deepEqual(validateNdviTileCoords('1', '1', '1'), { z: 1, x: 1, y: 1 });
  assert.deepEqual(validateNdviTileCoords('22', '4194303', '4194303'), { z: 22, x: 4194303, y: 4194303 });

  const invalidCases: Array<[unknown, unknown, unknown]> = [
    ['abc', '0', '0'],
    ['2', 'xyz', '0'],
    ['2', '0', 'def'],
    ['-1', '0', '0'],
    ['2', '-1', '0'],
    ['2', '0', '-3'],
    ['+2', '0', '0'],
    ['2.0', '0', '0'],
    ['2', '1.5', '0'],
    [' 2', '0', '0'],
    ['2 ', '0', '0'],
    ['', '0', '0'],
    ['%2e%2e', '0', '0'],
    ['2', '../admin', '0'],
    ['2', '0', '1/2'],
    ['23', '0', '0'],
    ['0', '1', '0'],
    ['0', '0', '1'],
    ['1', '2', '0'],
    ['1', '0', '2'],
    ['22', '4194304', '0'],
    [2, 0, 0],
    [undefined, '0', '0'],
    [null, '0', '0']
  ];

  for (const [z, x, y] of invalidCases) {
    assert.throws(
      () => validateNdviTileCoords(z, x, y),
      NdviQueryValidationError,
      `expected rejection for (${String(z)}, ${String(x)}, ${String(y)})`
    );
  }
});

test('rejects invalid tile coordinates in createTileProxyHandler without calling fetchImpl', async () => {
  let fetched = false;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => { fetched = true; throw new Error('must not fetch'); }) as typeof fetch
  });

  const invalidInputs = [
    { z: 'abc', x: '0', y: '0' },
    { z: '-1', x: '0', y: '0' },
    { z: '23', x: '0', y: '0' },
    { z: '1', x: '2', y: '0' },
    { z: '2', x: '../secret', y: '0' },
    { z: '2', x: '0', y: '1/2' },
    { z: '2', x: '1.5', y: '0' }
  ];

  for (const coords of invalidInputs) {
    const state = { headers: {} as Record<string, string> };
    await handler({ ...coords, query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(state));
    assert.equal(fetched, false);
    assert.equal(state.statusCode, 400);
    assert.equal((state.body as { code?: string }).code, 'INVALID_NDVI_QUERY');
    assert.equal(state.headers['cache-control'], 'no-store');
  }
});

test('returns 502 with no-store when upstream 200 response is not image/png, and accepts parameterized image/png', async () => {
  const nonPngHeaders: Array<Record<string, string>> = [
    {},
    { 'content-type': 'text/html; charset=utf-8' },
    { 'content-type': 'application/json' },
    { 'content-type': 'image/jpeg' },
    { 'content-type': 'image/png+xml' }
  ];

  for (const headers of nonPngHeaders) {
    const handler = createTileProxyHandler({
      titilerUrl: 'https://titiler.invalid',
      fetchImpl: (async () => new Response('<html>not a png</html>', { status: 200, headers })) as typeof fetch
    });
    const state = { headers: {} as Record<string, string> };
    await handler({ z: '2', x: '1', y: '1', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(state));

    assert.equal(state.statusCode, 502);
    assert.equal(state.headers['cache-control'], 'no-store');
    assert.equal(state.sent, undefined);
    assert.equal((state.body as { code?: string }).code, 'TITILER_ERROR');
  }

  const paramHandler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => new Response(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { 'content-type': 'IMAGE/PNG; charset=binary' }
    })) as typeof fetch
  });
  const okState = { headers: {} as Record<string, string> };
  await paramHandler({ z: '2', x: '1', y: '1', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(okState));

  assert.equal(okState.statusCode, 200);
  assert.equal(okState.headers['cache-control'], 'public, max-age=604800');
  assert.deepEqual(okState.sent, Buffer.from([137, 80, 78, 71]));
});

test('createNdviRouter rejects invalid tile coordinates with 400 and no-store before calling tileProxy', async () => {
  let fetched = false;
  const app = express();
  app.use(createNdviRouter(
    new NdviStacService({ search: async () => [] }),
    createTileProxyHandler({
      titilerUrl: 'https://titiler.invalid',
      fetchImpl: (async () => {
        fetched = true;
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' }
        });
      }) as typeof fetch
    })
  ));

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const invalidPaths = [
      '/api/raster/stac/tiles/abc/0/0.png',
      '/api/raster/stac/tiles/-1/0/0.png',
      '/api/raster/stac/tiles/23/0/0.png',
      '/api/raster/stac/tiles/1/2/3.png',
      '/api/raster/stac/tiles/2/..%2fadmin/0.png'
    ];

    for (const path of invalidPaths) {
      const response = await fetch(`${baseUrl}${path}?assetUrl=${encodeURIComponent(ALLOWED_ASSET)}`);
      assert.equal(response.status, 400, path);
      assert.equal(response.headers.get('cache-control'), 'no-store', path);
      assert.equal(fetched, false, path);
    }

    const validResponse = await fetch(`${baseUrl}/api/raster/stac/tiles/2/2/3.png?assetUrl=${encodeURIComponent(ALLOWED_ASSET)}`);
    assert.equal(validResponse.status, 200);
    assert.equal(validResponse.headers.get('cache-control'), 'public, max-age=604800');
    assert.equal(fetched, true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
  }
});
