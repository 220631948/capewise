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
import {
  createNdviRouter,
  createSpectralSampleHandler,
  createTileProxyHandler
} from '../src/server/routes/ndviRoutes.ts';
import {
  NdviQueryValidationError,
  NdviStacService,
  normalizeStacScene,
  validateNdviAssetUrl,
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

  await handler({ z: '1', x: '2', y: '3', query: { assetUrl: 'https://evil.test/B08.tif' } }, fakeResponse(state));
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
  })({ z: '1', x: '2', y: '3', query: {} }, fakeResponse(state));

  assert.equal(fetched, false);
  assert.equal(state.statusCode, 400);
  assert.equal(state.headers['cache-control'], 'no-store');
});

test('rejects non-integer or path-traversal tile coordinates without calling upstream', async () => {
  let fetched = false;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => { fetched = true; throw new Error('must not fetch'); }) as typeof fetch
  });

  const invalidCoords = [
    { z: '..', x: '2', y: '3' },
    { z: '1', x: '2/../../admin', y: '3' },
    { z: '1', x: '2', y: '3@evil.test' },
    { z: '25', x: '0', y: '0' },
    { z: '-1', x: '0', y: '0' },
  ];

  for (const coords of invalidCoords) {
    const state = { headers: {} as Record<string, string> };
    await handler({ ...coords, query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(state));
    assert.equal(fetched, false);
    assert.equal(state.statusCode, 400);
    assert.equal((state.body as { code?: string }).code, 'INVALID_NDVI_QUERY');
    assert.equal(state.headers['cache-control'], 'no-store');
  }
});

test('emits the seven-day public caching contract on success and no-store on failure', async () => {
  let requested: string | undefined;
  const okHandler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async (input: RequestInfo | URL) => {
      requested = String(input);
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch
  });
  const okState = { headers: {} as Record<string, string> };
  await okHandler({ z: '1', x: '2', y: '3', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(okState));

  assert.equal(okState.statusCode, 200);
  assert.equal(okState.headers['cache-control'], 'public, max-age=604800');
  assert.match(String(requested), /url=https%3A%2F%2Fsentinel-cogs/);

  const failHandler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch
  });
  const failState = { headers: {} as Record<string, string> };
  await failHandler({ z: '1', x: '2', y: '3', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(failState));

  assert.equal(failState.statusCode, 502);
  assert.equal(failState.headers['cache-control'], 'no-store');
});

test('createTileProxyHandler classifies TiTiler timeout as 504 TITILER_TIMEOUT and reports to Sentry', async () => {
  const captured: unknown[] = [];
  const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => {
      throw timeoutErr;
    }) as typeof fetch,
    captureException: (err) => captured.push(err),
  });

  const state = { headers: {} as Record<string, string> };
  await handler({ z: '10', x: '20', y: '30', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(state));

  assert.equal(state.statusCode, 504);
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.equal((state.body as { code?: string }).code, 'TITILER_TIMEOUT');
  assert.equal(captured.length, 1);
  assert.equal(captured[0], timeoutErr);
});

test('createTileProxyHandler classifies TiTiler network rejection as 502 TITILER_ERROR and reports to Sentry', async () => {
  const captured: unknown[] = [];
  const netErr = new Error('ECONNREFUSED');
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => {
      throw netErr;
    }) as typeof fetch,
    captureException: (err) => captured.push(err),
  });

  const state = { headers: {} as Record<string, string> };
  await handler({ z: '10', x: '20', y: '30', query: { assetUrl: ALLOWED_ASSET } }, fakeResponse(state));

  assert.equal(state.statusCode, 502);
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.equal((state.body as { code?: string }).code, 'TITILER_ERROR');
  assert.equal(captured.length, 1);
  assert.equal(captured[0], netErr);
});

test('createNdviRouter classifies STAC search timeout vs upstream error with no-store and Sentry capture', async () => {
  const captured: unknown[] = [];
  const timeoutService = new NdviStacService({
    timeoutMs: 5,
    search: () => new Promise(() => undefined),
  });
  const upstreamErr = new Error('STAC 503 upstream failure');
  const failingService = new NdviStacService({
    search: async () => {
      throw upstreamErr;
    },
  });

  const app = express();
  app.use('/timeout', createNdviRouter(timeoutService, undefined, undefined, {
    captureException: (err) => captured.push(err),
  }));
  app.use('/upstream', createNdviRouter(failingService, undefined, undefined, {
    captureException: (err) => captured.push(err),
  }));
  app.use('/tile-crash', createNdviRouter(
    timeoutService,
    async () => {
      throw new Error('unexpected tile proxy crash');
    },
    undefined,
    { captureException: (err) => captured.push(err) },
  ));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Validation error -> 400 with no-store and no Sentry capture
    const invalidRes = await fetch(`${baseUrl}/timeout/api/raster/stac/ndvi?bbox=bad`);
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.headers.get('cache-control'), 'no-store');
    assert.equal(captured.length, 0);

    // 2. STAC timeout -> 504 STAC_TIMEOUT with no-store and Sentry capture
    const timeoutRes = await fetch(
      `${baseUrl}/timeout/api/raster/stac/ndvi?bbox=18.3,-34.2,18.5,-34.0&date=2026-10-01`,
    );
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.headers.get('cache-control'), 'no-store');
    const timeoutBody = (await timeoutRes.json()) as { code: string };
    assert.equal(timeoutBody.code, 'STAC_TIMEOUT');
    assert.equal(captured.length, 1);

    // 3. STAC non-timeout upstream error -> 502 STAC_UNAVAILABLE with no-store and Sentry capture
    const upstreamRes = await fetch(
      `${baseUrl}/upstream/api/raster/stac/ndvi?bbox=18.3,-34.2,18.5,-34.0&date=2026-10-01`,
    );
    assert.equal(upstreamRes.status, 502);
    assert.equal(upstreamRes.headers.get('cache-control'), 'no-store');
    const upstreamBody = (await upstreamRes.json()) as { code: string };
    assert.equal(upstreamBody.code, 'STAC_UNAVAILABLE');
    assert.equal(captured.length, 2);
    assert.equal(captured[1], upstreamErr);

    // 4. Unexpected tile proxy crash -> 500 via sendSafeError with no-store and Sentry capture (not 400)
    const crashRes = await fetch(
      `${baseUrl}/tile-crash/api/raster/stac/tiles/10/20/30.png?assetUrl=${encodeURIComponent(ALLOWED_ASSET)}`,
    );
    assert.equal(crashRes.status, 500);
    assert.equal(crashRes.headers.get('cache-control'), 'no-store');
    const crashBody = (await crashRes.json()) as { code: string };
    assert.equal(crashBody.code, 'NDVI_TILE_ERROR');
    assert.equal(captured.length, 3);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('createSpectralSampleHandler reports exceptions to Sentry unless client disconnected', async () => {
  const captured: unknown[] = [];
  const sampleErr = new Error('COG read failure');
  const handler = createSpectralSampleHandler(
    async () => {
      throw sampleErr;
    },
    { captureException: (err) => captured.push(err) },
  );

  const state = { headers: {} as Record<string, string> };
  await handler(
    { query: { bbox: '18.3,-34.2,18.5,-34.0' } } as never,
    fakeResponse(state),
  );
  assert.equal(state.statusCode, 502);
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.equal((state.body as { code?: string }).code, 'STAC_UNAVAILABLE');
  assert.equal(captured.length, 1);
  assert.equal(captured[0], sampleErr);

  // Client disconnect must not report to Sentry
  const disconnectCaptured: unknown[] = [];
  const listeners: Record<string, () => void> = {};
  const disconnectHandler = createSpectralSampleHandler(
    async (_query, deps) => {
      return await new Promise((_, reject) => {
        deps?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    },
    { captureException: (err) => disconnectCaptured.push(err) },
  );
  const req = {
    query: { bbox: '18.3,-34.2,18.5,-34.0' },
    aborted: false,
    complete: false,
    on(event: string, cb: () => void) {
      listeners[`req:${event}`] = cb;
    },
    off() {},
  } as never;
  const disconnectState = { headers: {} as Record<string, string> };
  const res = {
    writableEnded: false,
    status(code: number) { disconnectState.statusCode = code; return this; },
    json(body: unknown) { disconnectState.body = body; },
    setHeader(name: string, value: string) { disconnectState.headers[name.toLowerCase()] = value; return this; },
    on(event: string, cb: () => void) { listeners[`res:${event}`] = cb; },
    off() {},
  } as never;

  const pending = disconnectHandler(req, res);
  listeners['res:close']?.();
  await pending;
  assert.equal(disconnectCaptured.length, 0);
});
