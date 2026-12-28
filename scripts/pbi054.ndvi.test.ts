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
import { getLayer, resolveSentinel2NdviTileUrl } from '../src/registry/mapLayerRegistry.ts';
import { createNdviRouter, createTileProxyHandler, type SasTokenCacheEntry } from '../src/server/routes/ndviRoutes.ts';
import {
  NdviQueryValidationError,
  NdviStacService,
  normalizeStacScene,
  toStacDatetimeRange,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery
} from '../src/services/earthObservation/ndviService.ts';
import { StacSentinelProvider } from '../src/services/geospatialProviders/StacSentinelProvider.ts';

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
const PLANETARY_ITEM_URL =
  'https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-2-l2a/items/S2A_MSIL2A_20261015T083000_R092_T34HBH';

test('single-date query includes daytime Sentinel-2 overpass at 08:30:00Z and bounds UTC day', async () => {
  const single = toStacDatetimeRange('2026-10-15');
  assert.equal(single.startIso, '2026-10-15T00:00:00.000Z');
  assert.equal(single.endIso, '2026-10-15T23:59:59.999Z');
  assert.equal(single.interval, '2026-10-15T00:00:00.000Z/2026-10-15T23:59:59.999Z');

  const multi = toStacDatetimeRange('2026-10-01/2026-10-15');
  assert.equal(multi.startIso, '2026-10-01T00:00:00.000Z');
  assert.equal(multi.endIso, '2026-10-15T23:59:59.999Z');

  const service = new NdviStacService({
    search: async () => [
      { ...scene, id: 'CAPE_TOWN_PASS', datetime: '2026-10-15T08:30:00.000Z', itemUrl: ELEMENT84_ITEM_URL },
      { ...scene, id: 'PREV_DAY_END', datetime: '2026-10-14T23:59:59.999Z', itemUrl: ELEMENT84_ITEM_URL },
      { ...scene, id: 'NEXT_DAY_START', datetime: '2026-10-16T00:00:00.000Z', itemUrl: ELEMENT84_ITEM_URL }
    ]
  });

  const results = await service.searchScenes(validateNdviQuery({
    bbox: '18.3,-34.2,18.5,-34.0',
    date: '2026-10-15'
  }));
  assert.deepEqual(results.map(item => item.id), ['CAPE_TOWN_PASS']);
  assert.equal(results[0].itemUrl, ELEMENT84_ITEM_URL);
});

test('NdviStacService forwards date, maxCloudCover, and AbortSignal and cancels hung fetches on timeout', async () => {
  let receivedContext: { date: string; datetime: string; maxCloudCover: number } | undefined;
  let signalAborted = false;

  const service = new NdviStacService({
    timeoutMs: 15,
    search: (_bbox, signal, context) => {
      receivedContext = context;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          signalAborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }
  });

  await assert.rejects(
    service.searchScenes(validateNdviQuery({
      bbox: '18.3,-34.2,18.5,-34.0',
      date: '2026-10-15',
      maxCloudCover: '12'
    })),
    /timed out/
  );

  assert.deepEqual(receivedContext, {
    date: '2026-10-15',
    datetime: '2026-10-15T00:00:00.000Z/2026-10-15T23:59:59.999Z',
    maxCloudCover: 12
  });
  assert.equal(signalAborted, true);
});

test('StacSentinelProvider forwards datetime, cloud cover query, and AbortSignal, and records Planetary Computer fallback provenance', async () => {
  const provider = new StacSentinelProvider();
  const calls: Array<{ url: string; body: Record<string, unknown>; hasSignal: boolean }> = [];

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const parsedUrl = new URL(url);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, body, hasSignal: Boolean(init?.signal) });

    if (parsedUrl.hostname === 'earth-search.aws.element84.com') {
      return new Response('unavailable', { status: 503 });
    }
    return new Response(JSON.stringify({
      features: [
        {
          id: 'S2A_MSIL2A_20261015T083000_R092_T34HBH',
          collection: 'sentinel-2-l2a',
          properties: {
            datetime: '2026-10-15T08:30:00.000Z',
            'eo:cloud_cover': 6.2
          },
          links: [{ rel: 'self', href: PLANETARY_ITEM_URL }],
          assets: {
            B04: { href: 'https://ai4edataeuwest.blob.core.windows.net/sentinel2/B04.tif' },
            B08: { href: 'https://ai4edataeuwest.blob.core.windows.net/sentinel2/B08.tif' }
          }
        }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const controller = new AbortController();
  const scenes = await provider.fetchStacScenes([18.3, -34.2, 18.5, -34.0], 90, {
    datetime: '2026-10-15T00:00:00.000Z/2026-10-15T23:59:59.999Z',
    maxCloudCover: 15,
    signal: controller.signal,
    fetchImpl: mockFetch
  });

  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0].url).hostname, 'earth-search.aws.element84.com');
  assert.equal(new URL(calls[1].url).hostname, 'planetarycomputer.microsoft.com');
  assert.equal(calls[0].hasSignal, true);
  assert.equal(calls[1].hasSignal, true);
  assert.equal(calls[0].body.datetime, '2026-10-15T00:00:00.000Z/2026-10-15T23:59:59.999Z');
  assert.deepEqual(calls[0].body.query, { 'eo:cloud_cover': { lte: 15 } });

  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].provider, 'Microsoft Planetary Computer');
  assert.equal(scenes[0].itemUrl, PLANETARY_ITEM_URL);

  const normalized = normalizeStacScene(scenes[0], '2026-10-15T09:00:00Z');
  assert.equal(normalized.provenance.provider, 'Microsoft Planetary Computer');
  assert.match(normalized.provenance.attribution, /Microsoft Planetary Computer/);
  assert.equal(normalized.itemUrl, PLANETARY_ITEM_URL);
});

test('TiTiler-STAC proxy sends multi-asset params, Baseline 04.00+ offset, rescale, and colormap for Element84', async () => {
  let requestedUrl: URL | undefined;
  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.example.test',
    fetchImpl: (async (input: RequestInfo | URL) => {
      requestedUrl = new URL(String(input));
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
    }) as typeof fetch
  });

  const state = { headers: {} as Record<string, string> };
  await handler({ z: '12', x: '2256', y: '2450', query: { itemUrl: ELEMENT84_ITEM_URL } }, fakeResponse(state));

  assert.equal(state.statusCode, 200);
  assert.equal(state.headers['cache-control'], 'public, max-age=604800');
  assert.ok(requestedUrl);
  assert.equal(requestedUrl.pathname, '/stac/tiles/12/2256/2450.png');
  assert.equal(requestedUrl.searchParams.get('url'), ELEMENT84_ITEM_URL);
  assert.deepEqual(requestedUrl.searchParams.getAll('assets'), ['nir', 'red']);
  assert.equal(requestedUrl.searchParams.get('expression'), '((nir-1000)-(red-1000))/((nir-1000)+(red-1000))');
  assert.equal(requestedUrl.searchParams.get('rescale'), '-1,1');
  assert.equal(requestedUrl.searchParams.get('colormap_name'), 'rdylgn');
});

test('Planetary Computer tile proxy fetches, caches, and forwards SAS token before reaching TiTiler', async () => {
  let sasFetchCount = 0;
  let currentNow = Date.parse('2026-10-15T10:00:00.000Z');
  const titilerRequests: URL[] = [];
  const sasCache = new Map<string, SasTokenCacheEntry>();

  const handler = createTileProxyHandler({
    titilerUrl: 'https://titiler.example.test',
    sasCache,
    now: () => currentNow,
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === 'planetarycomputer.microsoft.com' && url.pathname.includes('/api/sas/v1/token/')) {
        sasFetchCount += 1;
        return new Response(JSON.stringify({
          token: `st=2026-10-15&se=2026-10-15T11:00:00Z&sig=token_${sasFetchCount}`,
          'msft:expiry': new Date(currentNow + 45 * 60 * 1000).toISOString()
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      titilerRequests.push(url);
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
    }) as typeof fetch
  });

  // First request fetches SAS token
  const s1 = { headers: {} as Record<string, string> };
  await handler({ z: '12', x: '2256', y: '2450', query: { itemUrl: PLANETARY_ITEM_URL } }, fakeResponse(s1));
  assert.equal(s1.statusCode, 200);
  assert.equal(sasFetchCount, 1);

  // Second request within TTL reuses cached SAS token
  currentNow += 10 * 60 * 1000;
  const s2 = { headers: {} as Record<string, string> };
  await handler({ z: '12', x: '2257', y: '2450', query: { itemUrl: PLANETARY_ITEM_URL } }, fakeResponse(s2));
  assert.equal(s2.statusCode, 200);
  assert.equal(sasFetchCount, 1);

  // Third request inside expiry buffer refreshes SAS token
  currentNow += 32 * 60 * 1000;
  const s3 = { headers: {} as Record<string, string> };
  await handler({ z: '12', x: '2258', y: '2450', query: { itemUrl: PLANETARY_ITEM_URL } }, fakeResponse(s3));
  assert.equal(s3.statusCode, 200);
  assert.equal(sasFetchCount, 2);

  assert.equal(titilerRequests.length, 3);
  assert.equal(titilerRequests[0].pathname, '/stac/tiles/12/2256/2450.png');
  assert.deepEqual(titilerRequests[0].searchParams.getAll('assets'), ['B08', 'B04']);
  assert.equal(titilerRequests[0].searchParams.get('expression'), '((B08-1000)-(B04-1000))/((B08-1000)+(B04-1000))');
  assert.equal(titilerRequests[0].searchParams.get('rescale'), '-1,1');
  assert.equal(titilerRequests[0].searchParams.get('colormap_name'), 'rdylgn');
  assert.match(String(titilerRequests[0].searchParams.get('sas_token')), /sig=token_1/);
  assert.match(String(titilerRequests[2].searchParams.get('sas_token')), /sig=token_2/);
});

test('createNdviRouter returns HTTP 400 only for validation errors, 504 for timeouts, and 502 for SAS/TiTiler failures', async () => {
  const mode = { current: 'ok' as 'ok' | 'timeout' | 'sas_fail' | 'titiler_fail' };
  const tileProxy = createTileProxyHandler({
    titilerUrl: 'https://titiler.example.test',
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (mode.current === 'timeout') {
        throw new DOMException('Request timed out', 'TimeoutError');
      }
      if (url.includes('/api/sas/v1/token/')) {
        if (mode.current === 'sas_fail') {
          return new Response('sas error', { status: 503 });
        }
        return new Response(JSON.stringify({ token: 'sig=ok', 'msft:expiry': new Date(Date.now() + 3600_000).toISOString() }), { status: 200 });
      }
      if (mode.current === 'titiler_fail') {
        return new Response('bad gateway', { status: 500 });
      }
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
    }) as typeof fetch
  });

  const app = express();
  app.use(createNdviRouter(new NdviStacService({ search: async () => [] }), tileProxy));
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    // Validation error -> 400
    const badExpr = await fetch(`${base}/api/raster/stac/tiles/12/2256/2450.png?itemUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}&expression=B01+B02`);
    assert.equal(badExpr.status, 400);
    assert.equal(badExpr.headers.get('cache-control'), 'no-store');

    // Upstream timeout -> 504
    mode.current = 'timeout';
    const timedOut = await fetch(`${base}/api/raster/stac/tiles/12/2256/2450.png?itemUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`);
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.headers.get('cache-control'), 'no-store');

    // SAS signing failure -> 502
    mode.current = 'sas_fail';
    const sasFail = await fetch(`${base}/api/raster/stac/tiles/12/2256/2450.png?itemUrl=${encodeURIComponent(PLANETARY_ITEM_URL)}`);
    assert.equal(sasFail.status, 502);
    assert.equal(sasFail.headers.get('cache-control'), 'no-store');

    // TiTiler upstream failure -> 502
    mode.current = 'titiler_fail';
    const titilerFail = await fetch(`${base}/api/raster/stac/tiles/12/2256/2450.png?itemUrl=${encodeURIComponent(ELEMENT84_ITEM_URL)}`);
    assert.equal(titilerFail.status, 502);
    assert.equal(titilerFail.headers.get('cache-control'), 'no-store');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('mapLayerRegistry sentinel2_ndvi requests .png tiles with dynamic STAC itemUrl matching Express route contract', () => {
  const layer = getLayer('sentinel2_ndvi');
  assert.ok(layer);
  assert.ok(layer.tileUrl);
  assert.match(layer.tileUrl, /\/api\/raster\/stac\/tiles\/\{z\}\/\{x\}\/\{y\}\.png\?/);
  assert.match(layer.tileUrl, /itemUrl=\{itemUrl\}/);

  const resolved = resolveSentinel2NdviTileUrl(ELEMENT84_ITEM_URL);
  assert.match(resolved, /\/api\/raster\/stac\/tiles\/\{z\}\/\{x\}\/\{y\}\.png\?/);
  const parsed = new URL(resolved, 'https://capewise.test');
  assert.equal(parsed.searchParams.get('itemUrl'), ELEMENT84_ITEM_URL);
  assert.doesNotThrow(() => validateNdviTileQuery({
    itemUrl: parsed.searchParams.get('itemUrl'),
    expression: parsed.searchParams.get('expression')
  }));
});
