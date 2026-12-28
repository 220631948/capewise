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
  NDVI_ASSET_HOST_ALLOWLIST,
  NdviQueryValidationError,
  NdviStacService,
  TITILER_STAC_NDVI_EXPRESSION,
  normalizeStacScene,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery
} from '../src/services/earthObservation/ndviService.ts';
import {
  StacSentinelProvider,
  stacSentinelProvider
} from '../src/services/geospatialProviders/StacSentinelProvider.ts';
import { getLayer } from '../src/registry/mapLayerRegistry.ts';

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

const ELEMENT84_ITEM_URL =
  'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2A_34HBH_20261015_0_L2A';

test('single-date query includes daytime Sentinel-2 overpass at 08:30:00.000Z and excludes adjacent days', async () => {
  const service = new NdviStacService({
    search: async () => [
      {
        ...scene,
        id: 'PREV_DAY_END',
        datetime: '2026-10-14T23:59:59.999Z'
      },
      {
        ...scene,
        id: 'CAPE_TOWN_OVERPASS',
        itemUrl: ELEMENT84_ITEM_URL,
        datetime: '2026-10-15T08:30:00.000Z'
      },
      {
        ...scene,
        id: 'NEXT_DAY_START',
        datetime: '2026-10-16T00:00:00.000Z'
      }
    ]
  });

  const results = await service.searchScenes(
    validateNdviQuery({
      bbox: '18.3,-34.2,18.5,-34.0',
      date: '2026-10-15',
      maxCloudCover: '15'
    })
  );

  assert.deepEqual(
    results.map(item => item.id),
    ['CAPE_TOWN_OVERPASS']
  );
  assert.equal(results[0].itemUrl, ELEMENT84_ITEM_URL);
  assert.equal(results[0].provenance.itemUrl, ELEMENT84_ITEM_URL);
});

test('NdviStacService forwards date, maxCloudCover, and AbortSignal to StacSentinelProvider.fetchStacScenes and aborts hung fetches', async () => {
  const originalFetchStacScenes = stacSentinelProvider.fetchStacScenes.bind(stacSentinelProvider);
  let capturedArgs:
    | { bbox: [number, number, number, number]; options: unknown }
    | undefined;
  let signalAborted = false;

  stacSentinelProvider.fetchStacScenes = (async (
    bbox: [number, number, number, number],
    options?: unknown
  ) => {
    capturedArgs = { bbox, options };
    const signal = (options as { signal?: AbortSignal } | undefined)?.signal;
    return await new Promise((_, reject) => {
      signal?.addEventListener('abort', () => {
        signalAborted = true;
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      });
    });
  }) as typeof stacSentinelProvider.fetchStacScenes;

  try {
    const service = new NdviStacService({ timeoutMs: 15 });
    await assert.rejects(
      service.searchScenes(
        validateNdviQuery({
          bbox: '18.3,-34.2,18.5,-34.0',
          date: '2026-10-15',
          maxCloudCover: '12'
        })
      ),
      /timed out/
    );

    assert.ok(capturedArgs, 'fetchStacScenes must be called');
    assert.deepEqual(capturedArgs.bbox, [18.3, -34.2, 18.5, -34.0]);
    const opts = capturedArgs.options as {
      date?: string;
      maxCloudCover?: number;
      signal?: AbortSignal;
    };
    assert.equal(opts.date, '2026-10-15');
    assert.equal(opts.maxCloudCover, 12);
    assert.ok(opts.signal instanceof AbortSignal);
    assert.equal(signalAborted, true);
  } finally {
    stacSentinelProvider.fetchStacScenes = originalFetchStacScenes;
  }
});

test('StacSentinelProvider.fetchStacScenes queries Element84 Earth Search only with cloud cover filter, AbortSignal, and STAC itemUrl', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: Record<string, unknown>; signal?: AbortSignal | null }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, body, signal: init?.signal });
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            id: 'S2A_34HBH_20261015_0_L2A',
            collection: 'sentinel-2-l2a',
            links: [{ rel: 'self', href: ELEMENT84_ITEM_URL }],
            properties: {
              datetime: '2026-10-15T08:30:00.000Z',
              'eo:cloud_cover': 6.5
            },
            assets: {
              red: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B04.tif' },
              nir: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif' }
            }
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const provider = new StacSentinelProvider();
    const controller = new AbortController();
    const scenes = await provider.fetchStacScenes([18.3, -34.2, 18.5, -34.0], {
      date: '2026-10-15',
      maxCloudCover: 15,
      signal: controller.signal,
      throwOnError: true
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://earth-search.aws.element84.com/v1/search');
    assert.equal(calls[0].body.datetime, '2026-10-15T00:00:00.000Z/2026-10-15T23:59:59.999Z');
    assert.deepEqual(calls[0].body.query, { 'eo:cloud_cover': { lte: 15 } });
    assert.equal(calls[0].signal, controller.signal);
    assert.equal(scenes.length, 1);
    assert.equal(scenes[0].itemUrl, ELEMENT84_ITEM_URL);

    // Verify no Planetary Computer fallback when Element84 fails
    calls.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: {}, signal: init?.signal });
      return new Response('upstream error', { status: 503 });
    }) as typeof fetch;

    await assert.rejects(
      provider.fetchStacScenes([18.3, -34.2, 18.5, -34.0], {
        date: '2026-10-15',
        maxCloudCover: 15,
        throwOnError: true
      }),
      /STAC search failed with status 503/
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://earth-search.aws.element84.com/v1/search');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('NDVI_ASSET_HOST_ALLOWLIST allows Element84 STAC and AWS COG hosts and rejects Planetary Computer', () => {
  assert.deepEqual(
    [...NDVI_ASSET_HOST_ALLOWLIST].sort(),
    ['earth-search.aws.element84.com', 'sentinel-cogs.s3.us-west-2.amazonaws.com']
  );
  assert.equal(validateNdviAssetUrl(ELEMENT84_ITEM_URL), ELEMENT84_ITEM_URL);
  assert.throws(
    () => validateNdviAssetUrl('https://ai4edataeuwest.blob.core.windows.net/sentinel-2-l2a/B08.tif'),
    NdviQueryValidationError
  );
});

test('createTileProxyHandler targets TiTiler-STAC /stac/tiles with nir/red assets, Baseline 04.00+ offset expression, rescale, and colormap', async () => {
  let requestedUrl: URL | undefined;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.example.test',
    fetchImpl: (async (input: RequestInfo | URL) => {
      requestedUrl = new URL(String(input));
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 });
    }) as typeof fetch
  });

  const state = { headers: {} as Record<string, string> };
  await handler(
    { z: '12', x: '2256', y: '2459', query: { assetUrl: ELEMENT84_ITEM_URL } },
    fakeResponse(state)
  );

  assert.equal(state.statusCode, 200);
  assert.equal(state.headers['cache-control'], 'public, max-age=604800');
  assert.ok(requestedUrl, 'TiTiler upstream must be requested');
  assert.equal(requestedUrl.pathname, '/stac/tiles/12/2256/2459.png');
  assert.equal(requestedUrl.searchParams.get('url'), ELEMENT84_ITEM_URL);
  assert.deepEqual(requestedUrl.searchParams.getAll('assets'), ['nir', 'red']);
  assert.equal(requestedUrl.searchParams.get('expression'), TITILER_STAC_NDVI_EXPRESSION);
  assert.equal(
    requestedUrl.searchParams.get('expression'),
    '((nir-1000)-(red-1000))/((nir-1000)+(red-1000))'
  );
  assert.equal(requestedUrl.searchParams.get('rescale'), '-1,1');
  assert.equal(requestedUrl.searchParams.get('colormap_name'), 'rdylgn');
});

async function withRouterServer(
  router: ReturnType<typeof createNdviRouter>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(router);
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(err => (err ? reject(err) : resolve()))
    );
  }
}

test('createNdviRouter returns HTTP 400 only for validation errors, HTTP 504 for TiTiler timeouts, and HTTP 502 for TiTiler failures', async () => {
  const timeoutProxy = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => {
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch
  });

  await withRouterServer(createNdviRouter(new NdviStacService(), timeoutProxy), async baseUrl => {
    // Validation error (Planetary Computer host rejected -> 400)
    const badHostRes = await fetch(
      `${baseUrl}/api/raster/stac/tiles/12/2256/2459.png?assetUrl=${encodeURIComponent(
        'https://ai4edataeuwest.blob.core.windows.net/sentinel-2-l2a/B08.tif'
      )}`
    );
    assert.equal(badHostRes.status, 400);
    assert.equal(badHostRes.headers.get('cache-control'), 'no-store');

    // Upstream timeout -> 504
    const timeoutRes = await fetch(
      `${baseUrl}/api/raster/stac/tiles/12/2256/2459.png?assetUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`
    );
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.headers.get('cache-control'), 'no-store');
  });

  const errorProxy = createTileProxyHandler({
    titilerUrl: 'https://titiler.invalid',
    fetchImpl: (async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    }) as typeof fetch
  });

  await withRouterServer(createNdviRouter(new NdviStacService(), errorProxy), async baseUrl => {
    // Upstream network error -> 502
    const errorRes = await fetch(
      `${baseUrl}/api/raster/stac/tiles/12/2256/2459.png?assetUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`
    );
    assert.equal(errorRes.status, 502);
    assert.equal(errorRes.headers.get('cache-control'), 'no-store');
  });
});

test('createTileProxyHandler and createNdviRouter reject non-integer or path-traversal z/x/y tile coordinates with HTTP 400 without calling upstream', async () => {
  let fetched = false;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.example.test',
    fetchImpl: (async () => {
      fetched = true;
      throw new Error('must not fetch');
    }) as typeof fetch
  });

  const invalidCoords = [
    { z: '..', x: '2', y: '3' },
    { z: '12', x: '..', y: '3' },
    { z: '12', x: '2', y: '../admin' },
    { z: '-1', x: '2', y: '3' },
    { z: '25', x: '2', y: '3' },
    { z: '12.5', x: '2', y: '3' },
    { z: '12', x: '2?foo=bar', y: '3' },
    { z: '12', x: '2', y: 'abc' }
  ];

  for (const coords of invalidCoords) {
    const state = { headers: {} as Record<string, string> };
    await handler({ ...coords, query: { assetUrl: ELEMENT84_ITEM_URL } }, fakeResponse(state));
    assert.equal(fetched, false, `must not fetch for ${JSON.stringify(coords)}`);
    assert.equal(state.statusCode, 400, `expected 400 for ${JSON.stringify(coords)}`);
    assert.equal(state.headers['cache-control'], 'no-store');
    assert.equal((state.body as { code?: string }).code, 'INVALID_NDVI_QUERY');
  }

  await withRouterServer(createNdviRouter(new NdviStacService(), handler), async baseUrl => {
    const nonIntRes = await fetch(
      `${baseUrl}/api/raster/stac/tiles/12/not-a-number/2459.png?assetUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`
    );
    assert.equal(fetched, false);
    assert.equal(nonIntRes.status, 400);
    assert.equal(nonIntRes.headers.get('cache-control'), 'no-store');

    const traversalStatus = await new Promise<{ status?: number; cacheControl?: string }>((resolve, reject) => {
      const req = http.get(
        `${baseUrl}/api/raster/stac/tiles/12/..%2Fadmin/2459.png?assetUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`,
        res => {
          res.resume();
          resolve({
            status: res.statusCode,
            cacheControl: typeof res.headers['cache-control'] === 'string' ? res.headers['cache-control'] : undefined
          });
        }
      );
      req.on('error', reject);
    });
    assert.equal(fetched, false);
    assert.equal(traversalStatus.status, 400);
    assert.equal(traversalStatus.cacheControl, 'no-store');
  });
});

test('mapLayerRegistry sentinel2_ndvi entry aligns with /api/raster/stac/tiles/{z}/{x}/{y}.png and Element84 Earth Search attribution', () => {
  const layer = getLayer('sentinel2_ndvi');
  assert.ok(layer, 'sentinel2_ndvi must exist in mapLayerRegistry');
  assert.ok(layer.tileUrl?.includes('/api/raster/stac/tiles/{z}/{x}/{y}.png'));
  assert.ok(layer.tileUrl?.includes('assetUrl='));
  assert.match(String(layer.attribution), /Element84 Earth Search/);
  assert.doesNotMatch(String(layer.attribution), /Planetary Computer/i);
  assert.match(String(layer.metadata?.provider), /Element84 Earth Search/);
});
