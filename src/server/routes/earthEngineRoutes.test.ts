/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for the public /api/earth-engine/* family
 *   backed by open STAC & COG tile services (src/server/routes/earthEngineRoutes.ts)
 *   and EarthEngineProvider path alignment.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/earth-engine/status and /api/earth-engine/tiles/* share
 *     identical readiness without requiring GEE credentials
 *   - Assert disabling or configuring a non-allowlisted host fails closed with
 *     503 and 0 outbound fetches (and never leaks raw env values)
 *   - Assert the catalog serves all four open STAC datasets with honest attribution
 *   - Assert STAC/COG URL generation for sentinel2-ndvi, dynamic-world-landcover,
 *     srtm-elevation, landsat-annual, four-digit years, and :layerId alias
 *   - Assert image/png content type, caching headers, and exact byte passthrough
 *   - Assert upstream non-2xx becomes 502/503 with Cache-Control: no-store and
 *     network/timeout errors become 503
 *   - Assert invalid/unsupported/traversal parameters fail closed with 400 and
 *     0 outbound fetches
 *   - Assert EarthEngineProvider.discoverLayers() and getTileUrlTemplate() return
 *     matching paths for every supported layer ID
 *   - Assert byte-bounded ProxyLruCache warm hits, SingleFlightProxyCoordinator
 *     concurrent miss coalescing, partial waiter abort survival, non-caching of
 *     upstream errors/timeouts, LRU byte eviction, oversized tile passthrough,
 *     immediate 503 enforcement when disabled, and 24-request burst speedup
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the open STAC raster tile proxy contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator)
 *   - ../../services/geospatialProviders/EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests issued with realFetch against an Express app mounting
 *   the three route handlers; upstream tile fetches hit an injected/stubbed fetch.
 *   Output: Verified status codes, headers, STAC URLs, JSON and PNG bodies.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated from static GEE URL characterization tests to validate
 *     open STAC/COG URL generation, unified readiness, SSRF allowlisting,
 *     upstream timeouts/errors, and EarthEngineProvider path alignment.
 *   - 2026-12-30: Added offline unit and regression tests for LRU cache hits,
 *     single-flight coalescing, partial waiter abort survival, non-caching of
 *     errors/timeouts, LRU byte eviction, disabled toggle enforcement, and a
 *     24-request burst benchmark.
 *
 * AI AGENT NOTES:
 *   - These routes are public by contract: never add an auth guard.
 *   - Keep tests deterministic and offline (no live network requests).
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  OPEN_STAC_TILE_CACHE_CONTROL,
  OPEN_STAC_TILE_CACHE_MAX_ENTRIES,
  OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES,
  OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES,
  OPEN_STAC_TILE_CACHE_TTL_MS,
  createEarthEngineStatusHandler,
  createEarthEngineCatalogHandler,
  createEarthEngineTileHandler,
  type EarthEngineTileHandlerOptions,
  type OpenStacTileFetchOutcome,
} from './earthEngineRoutes.ts';
import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
} from '../http/proxyCoordinator.ts';
import { EarthEngineProvider } from '../../services/geospatialProviders/EarthEngineProvider.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp(tileOptions?: EarthEngineTileHandlerOptions) {
  const app = express();
  app.get('/api/earth-engine/status', createEarthEngineStatusHandler());
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler(tileOptions),
  );
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(tileOptions?: EarthEngineTileHandlerOptions) {
  server?.close();
  const srv = http.createServer(mountApp(tileOptions));
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function client(path: string, init?: RequestInit) {
  return realFetch(`${baseUrl}${path}`, init);
}

/** Stub only what the handlers fetch; records URLs and replays canned replies. */
function stubHandlerFetch(
  reply: { ok?: boolean; status?: number; bytes?: number[]; throwError?: Error } = {},
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (reply.throwError) {
      throw reply.throwError;
    }
    const status = reply.status ?? 200;
    return {
      ok: reply.ok ?? (status >= 200 && status < 300),
      status,
      arrayBuffer: async () => new Uint8Array(reply.bytes ?? [137, 80, 78, 71]).buffer,
    };
  }) as unknown as typeof fetch;
  return calls;
}

const savedEnv = {
  GOOGLE_EARTH_ENGINE_API: process.env.GOOGLE_EARTH_ENGINE_API,
  EE_SERVICE_ACCOUNT: process.env.EE_SERVICE_ACCOUNT,
  OPEN_STAC_TILE_PROVIDER_URL: process.env.OPEN_STAC_TILE_PROVIDER_URL,
  OPEN_STAC_TILES_DISABLED: process.env.OPEN_STAC_TILES_DISABLED,
};

function clearEnv() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  delete process.env.OPEN_STAC_TILE_PROVIDER_URL;
  delete process.env.OPEN_STAC_TILES_DISABLED;
}

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
  restoreEnv();
});

// ---------------------------------------------------------------------------
// Unified Readiness (Status + Tiles Parity)
// ---------------------------------------------------------------------------

test('status and tiles are ready out of the box without GEE credentials', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({ bytes: [137, 80, 78, 71] });

  const statusRes = await client('/api/earth-engine/status');
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as {
    configured: boolean;
    status: string;
    provider: string;
    providerHost: string;
    supportedLayers: string[];
  };
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.status, 'configured');
  assert.equal(statusBody.provider, 'open-stac-cog');
  assert.equal(statusBody.providerHost, 'planetarycomputer.microsoft.com');
  assert.deepEqual(statusBody.supportedLayers, [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 200);
  assert.equal(calls.length, 1);
});

test('status and tiles both report disabled and make 0 outbound fetches when OPEN_STAC_TILES_DISABLED=true', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  await start();
  const calls = stubHandlerFetch();

  const statusBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.status, 'disabled');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 503);
  assert.equal(tileRes.headers.get('cache-control'), 'no-store');
  const tileBody = (await tileRes.json()) as { configured: boolean; status: string };
  assert.equal(tileBody.configured, false);
  assert.equal(tileBody.status, 'disabled');
  assert.equal(calls.length, 0);
});

test('status and tiles fail closed when OPEN_STAC_TILE_PROVIDER_URL points to a non-allowlisted host', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_PROVIDER_URL = 'https://evil-internal-host.local/secret-token-123';
  await start();
  const calls = stubHandlerFetch();

  const statusRaw = await (await client('/api/earth-engine/status')).text();
  assert.ok(!statusRaw.includes('secret-token-123'), 'status must never leak raw env values');
  const statusBody = JSON.parse(statusRaw) as { configured: boolean; status: string };
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.status, 'unconfigured');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 503);
  assert.equal(calls.length, 0, 'non-allowlisted provider URL must never be fetched');
});

test('status never leaks legacy GEE credential values if set in env', async () => {
  clearEnv();
  process.env.GOOGLE_EARTH_ENGINE_API = 'EE-API-SECRET-abcdef123456';
  process.env.EE_SERVICE_ACCOUNT = 'service@project.iam.gserviceaccount.com';
  await start();

  const raw = await (await client('/api/earth-engine/status')).text();
  assert.ok(!raw.includes('EE-API-SECRET-abcdef123456'));
  assert.ok(!raw.includes('service@project.iam.gserviceaccount.com'));
});

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

test('catalog serves the four open STAC datasets with honest attribution', async () => {
  clearEnv();
  await start();

  const res = await client('/api/earth-engine/catalog');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { catalog: Array<Record<string, unknown>> };
  assert.deepEqual(
    body.catalog.map((d) => d.id),
    ['sentinel2-ndvi', 'dynamic-world-landcover', 'srtm-elevation', 'landsat-annual'],
  );

  const [ndvi, lc, dem, landsat] = body.catalog;
  assert.equal(ndvi.collection, 'sentinel-2-l2a');
  assert.equal(lc.collection, 'esa-worldcover');
  assert.match(String(lc.title), /ESA WorldCover/);
  assert.equal(dem.collection, 'cop-dem-glo-30');
  assert.match(String(dem.title), /Copernicus DEM/);
  assert.equal(landsat.collection, 'landsat-c2-l2');
});

// ---------------------------------------------------------------------------
// STAC/COG Tile Proxy URL Generation
// ---------------------------------------------------------------------------

test('tiles builds open STAC mosaic URLs for all four layers and four-digit historical years', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({ bytes: [137, 80, 78, 71, 13, 10] });

  // 1. Historical 4-digit year (MapPage.tsx historical slider contract)
  const yearRes = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(yearRes.status, 200);
  const yearUrl = new URL(calls[0].url);
  assert.equal(yearUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(yearUrl.pathname, '/api/data/v1/mosaic/tiles/WebMercatorQuad/12/2000/1300@1x.png');
  assert.equal(yearUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(yearUrl.searchParams.get('datetime'), '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z');
  assert.ok(calls[0].init?.signal, 'upstream fetch must pass an abort/timeout signal');

  // 2. Bare landsat-annual defaults to 2024
  await client('/api/earth-engine/tiles/landsat-annual/12/1/1');
  const annualUrl = new URL(calls[1].url);
  assert.equal(annualUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(annualUrl.searchParams.get('datetime'), '2024-01-01T00:00:00Z/2024-12-31T23:59:59Z');

  // 3. Sentinel-2 NDVI
  await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  const ndviUrl = new URL(calls[2].url);
  assert.equal(ndviUrl.searchParams.get('collection'), 'sentinel-2-l2a');
  assert.equal(ndviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.deepEqual(ndviUrl.searchParams.getAll('assets'), ['B08', 'B04']);

  // 4. Land cover (ESA WorldCover via dynamic-world-landcover)
  await client('/api/earth-engine/tiles/dynamic-world-landcover/11/100/200');
  const lcUrl = new URL(calls[3].url);
  assert.equal(lcUrl.searchParams.get('collection'), 'esa-worldcover');
  assert.deepEqual(lcUrl.searchParams.getAll('assets'), ['map']);

  // 5. Elevation (Copernicus DEM GLO-30 via srtm-elevation)
  await client('/api/earth-engine/tiles/srtm-elevation/10/50/60');
  const demUrl = new URL(calls[4].url);
  assert.equal(demUrl.searchParams.get('collection'), 'cop-dem-glo-30');
  assert.deepEqual(demUrl.searchParams.getAll('assets'), ['data']);
});

test('tiles returns the upstream bytes as image/png with caching headers', async () => {
  clearEnv();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubHandlerFetch({ bytes: png });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.deepEqual(
    [...new Uint8Array(await res.arrayBuffer())],
    png,
    'tile bytes must pass through unaltered',
  );
});

test('tiles maps upstream HTTP failures to 502/503 with no-store cache header', async () => {
  clearEnv();
  await start();

  stubHandlerFetch({ status: 404, ok: false });
  const notFoundRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(notFoundRes.status, 502);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await notFoundRes.json(), {
    error: 'Open STAC tile provider returned HTTP 404',
    code: 'UPSTREAM_ERROR',
  });

  stubHandlerFetch({ status: 503, ok: false });
  const unavailableRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(unavailableRes.status, 503);
  assert.equal(unavailableRes.headers.get('cache-control'), 'no-store');
});

test('tiles returns 503 when upstream tile renderer is unreachable or times out', async () => {
  clearEnv();
  await start();

  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  stubHandlerFetch({ throwError: timeoutErr });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { error: string; code: string };
  assert.equal(body.code, 'UPSTREAM_UNREACHABLE');
  assert.match(body.error, /timed out/i);
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearEnv();

  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler());
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const calls = stubHandlerFetch();
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/sentinel2-ndvi/9/8/7`,
    );
    assert.equal(res.status, 200);
    const fetched = new URL(calls[0].url);
    assert.equal(fetched.pathname, '/api/data/v1/mosaic/tiles/WebMercatorQuad/9/8/7@1x.png');
    assert.equal(fetched.searchParams.get('collection'), 'sentinel-2-l2a');
  } finally {
    srv.close();
  }
});

test('all three earth-engine routes stay public and demand no authentication', async () => {
  clearEnv();
  await start();
  stubHandlerFetch();

  const paths = [
    '/api/earth-engine/status',
    '/api/earth-engine/catalog',
    '/api/earth-engine/tiles/sentinel2-ndvi/1/1/1',
  ];
  for (const p of paths) {
    const anon = await client(p);
    const withToken = await client(p, { headers: { Authorization: 'Bearer not-a-real-token' } });
    for (const res of [anon, withToken]) {
      assert.notEqual(res.status, 401, `${p} must stay public`);
      assert.notEqual(res.status, 403, `${p} must stay public`);
    }
  }
});

test('tiles fails closed with 400 and 0 outbound fetches on traversal, query injection, unknown layers, and invalid coords', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch();

  const maliciousPaths = [
    '/api/earth-engine/tiles/%2E%2E%2F%2E%2E%2Fcanary-proj%2Fmaps%2Fcanary/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%3Fextra%3D1/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%26extra%3D1/1/2/3',
    '/api/earth-engine/tiles/unsupported-layer-id/1/2/3',
    '/api/earth-engine/tiles/1900/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi/25/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/-1/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/abc/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/1%26x%3D2/3',
  ];

  for (const p of maliciousPaths) {
    const res = await client(p);
    assert.equal(res.status, 400, `expected HTTP 400 for ${p}`);
  }
  assert.equal(calls.length, 0, 'malformed or unsupported tile requests must never invoke outbound fetch');
});

// ---------------------------------------------------------------------------
// EarthEngineProvider Path Alignment & Attribution
// ---------------------------------------------------------------------------

test('EarthEngineProvider.discoverLayers and getTileUrlTemplate return matching paths for every supported layer ID', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ configured: true, status: 'configured', message: 'Open STAC active' }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const layers = await provider.discoverLayers();
  assert.equal(layers.length, 4);

  for (const layer of layers) {
    const fromTemplate = provider.getTileUrlTemplate(layer.id);
    assert.ok(fromTemplate, `expected non-null tileUrlTemplate for ${layer.id}`);
    assert.equal(
      layer.tileUrlTemplate,
      fromTemplate,
      `discoverLayers tileUrlTemplate must match getTileUrlTemplate for ${layer.id}`,
    );
    assert.match(layer.metadata.attribution, /Open STAC/);
  }

  const landcover = layers.find((l) => l.id === 'dynamic-world-landcover');
  assert.ok(landcover);
  assert.equal(
    landcover.tileUrlTemplate,
    '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}',
  );
  assert.match(landcover.title, /ESA WorldCover/);
});

// ---------------------------------------------------------------------------
// Server-Side Byte-Bounded LRU Cache & Single-Flight Coalescing
// ---------------------------------------------------------------------------

test('exports expected tile cache defaults', () => {
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES, 64 * 1024 * 1024);
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_ENTRIES, 1000);
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES, 2 * 1024 * 1024);
  assert.equal(OPEN_STAC_TILE_CACHE_TTL_MS, 60 * 60 * 1000);
});

test('warm cache hit serves repeated tile requests from memory with 1 upstream fetch', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];
  let fetchCount = 0;
  const fetchImpl = (async () => {
    fetchCount += 1;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  await start({ fetchImpl });

  const first = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-type'), 'image/png');
  assert.equal(first.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.equal(first.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await first.arrayBuffer())], png);

  const second = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('content-type'), 'image/png');
  assert.equal(second.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.equal(second.headers.get('x-capewise-cache'), 'HIT');
  assert.deepEqual([...new Uint8Array(await second.arrayBuffer())], png);

  assert.equal(fetchCount, 1, 'repeated requests for the same tile must hit upstream once');
});

test('concurrent misses for the same tile coalesce into 1 upstream fetch', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 9, 8, 7, 6];
  let fetchCount = 0;
  let releaseUpstream!: () => void;
  const upstreamGate = new Promise<void>((resolve) => {
    releaseUpstream = resolve;
  });

  const fetchImpl = (async () => {
    fetchCount += 1;
    await upstreamGate;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  const coordinator = new SingleFlightProxyCoordinator<OpenStacTileFetchOutcome>(
    { kind: 'aborted' },
    { kind: 'retry' },
  );
  await start({ fetchImpl, coordinator });

  const requests = Array.from({ length: 6 }, () =>
    client('/api/earth-engine/tiles/2021/12/2001/1301'),
  );

  // Give all parallel callers a brief window to join the single-flight leader.
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(fetchCount, 1, 'all parallel misses must share one upstream fetch');
  assert.equal(coordinator.inFlightCount, 1);

  releaseUpstream();
  const responses = await Promise.all(requests);
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
    assert.equal(res.headers.get('x-capewise-cache'), 'MISS');
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], png);
  }
  assert.equal(fetchCount, 1);
  assert.equal(coordinator.inFlightCount, 0);
});

test('partial waiter abort survival keeps shared upstream fetch alive for remaining waiter', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 42, 43, 44];
  let fetchCount = 0;
  let upstreamAborted = false;
  let releaseUpstream!: () => void;
  const upstreamGate = new Promise<void>((resolve) => {
    releaseUpstream = resolve;
  });

  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    fetchCount += 1;
    init?.signal?.addEventListener('abort', () => {
      upstreamAborted = true;
    });
    await upstreamGate;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  const cache = new ProxyLruCache();
  await start({ fetchImpl, cache });

  const abortController = new AbortController();
  const abortedCaller = client('/api/earth-engine/tiles/sentinel2-ndvi/12/2002/1302', {
    signal: abortController.signal,
  }).catch((err: unknown) => err);
  const survivingCaller = client('/api/earth-engine/tiles/sentinel2-ndvi/12/2002/1302');

  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(fetchCount, 1);

  abortController.abort();
  await abortedCaller;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(upstreamAborted, false, 'aborting one waiter must not cancel upstream while another waiter remains');

  releaseUpstream();
  const survivingRes = await survivingCaller;
  assert.equal(survivingRes.status, 200);
  assert.deepEqual([...new Uint8Array(await survivingRes.arrayBuffer())], png);
  assert.equal(cache.size, 1, 'completed tile must still be cached for subsequent requests');

  const warmRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2002/1302');
  assert.equal(warmRes.status, 200);
  assert.equal(warmRes.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(fetchCount, 1);
});

test('does not negative-cache upstream 404, 503, or timeout errors', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 99, 100];
  let attempt = 0;
  const fetchImpl = (async () => {
    attempt += 1;
    if (attempt === 1) {
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (attempt === 2) {
      return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (attempt === 3) {
      const timeoutErr = new Error('The operation timed out');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  const cache = new ProxyLruCache();
  await start({ fetchImpl, cache });

  const path = '/api/earth-engine/tiles/sentinel2-ndvi/12/2003/1303';

  const r1 = await client(path);
  assert.equal(r1.status, 502);
  assert.equal(r1.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  const r2 = await client(path);
  assert.equal(r2.status, 503);
  assert.equal(r2.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  const r3 = await client(path);
  assert.equal(r3.status, 503);
  assert.equal(r3.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  const r4 = await client(path);
  assert.equal(r4.status, 200);
  assert.equal(r4.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await r4.arrayBuffer())], png);
  assert.equal(cache.size, 1);
  assert.equal(attempt, 4);
});

test('enforces LRU byte eviction and still serves oversized tiles without throwing', async () => {
  clearEnv();
  const payloadA = new Uint8Array(10).fill(1);
  const payloadB = new Uint8Array(10).fill(2);
  const payloadC = new Uint8Array(10).fill(3);
  const payloadOversized = new Uint8Array(25).fill(9);

  let fetchCount = 0;
  const fetchImpl = (async (url: string | URL | Request) => {
    fetchCount += 1;
    const u = String(url);
    let bytes = payloadA;
    if (u.includes('/12/1/2@1x.png')) bytes = payloadB;
    else if (u.includes('/12/1/3@1x.png')) bytes = payloadC;
    else if (u.includes('/12/1/4@1x.png')) bytes = payloadOversized;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => bytes.slice().buffer,
    };
  }) as unknown as typeof fetch;

  const cache = new ProxyLruCache({
    maxTotalBytes: 20,
    maxEntryBytes: 15,
    maxEntries: 10,
  });
  await start({ fetchImpl, cache });

  // Fill cache with A (10B) and B (10B) -> total 20B
  const resA1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(resA1.headers.get('x-capewise-cache'), 'MISS');
  const resB1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/2');
  assert.equal(resB1.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(cache.bytes, 20);

  // Touch A so B becomes least-recently-used
  const resA2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(resA2.headers.get('x-capewise-cache'), 'HIT');

  // Insert C (10B) -> must evict B, keeping A and C (total 20B)
  const resC1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/3');
  assert.equal(resC1.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(cache.bytes, 20);
  assert.equal(cache.size, 2);

  // A is still cached (HIT), B was evicted (MISS)
  const resA3 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(resA3.headers.get('x-capewise-cache'), 'HIT');
  const resB2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/2');
  assert.equal(resB2.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(fetchCount, 4);

  // Oversized tile (> maxEntryBytes=15) is served 200 without throwing and is not cached
  const resBig1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/4');
  assert.equal(resBig1.status, 200);
  assert.equal(resBig1.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await resBig1.arrayBuffer())], [...payloadOversized]);

  const resBig2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/4');
  assert.equal(resBig2.status, 200);
  assert.equal(resBig2.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(fetchCount, 6);
});

test('enforces immediate 503 when OPEN_STAC_TILES_DISABLED=true even for warm cached tiles', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 7, 7];
  let fetchCount = 0;
  const fetchImpl = (async () => {
    fetchCount += 1;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  await start({ fetchImpl });

  const path = '/api/earth-engine/tiles/sentinel2-ndvi/12/2004/1304';
  const warmUp = await client(path);
  assert.equal(warmUp.status, 200);
  assert.equal(warmUp.headers.get('x-capewise-cache'), 'MISS');

  const hit = await client(path);
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(fetchCount, 1);

  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  const disabledRes = await client(path);
  assert.equal(disabledRes.status, 503);
  assert.equal(disabledRes.headers.get('cache-control'), 'no-store');
  const body = (await disabledRes.json()) as { configured: boolean; status: string };
  assert.equal(body.configured, false);
  assert.equal(body.status, 'disabled');
  assert.equal(fetchCount, 1);
});

test('24-request burst of repeated and concurrent tiles drastically reduces upstream fetches and latency', async () => {
  clearEnv();
  const png = [137, 80, 78, 71, 5, 6, 7, 8];
  const simulatedUpstreamDelayMs = 40;
  let fetchCount = 0;

  const fetchImpl = (async () => {
    fetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, simulatedUpstreamDelayMs));
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  }) as unknown as typeof fetch;

  await start({ fetchImpl });

  const uniqueTiles = [
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2010/1310',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2010/1311',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2011/1310',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2011/1311',
  ];

  // Wave 1: 12 concurrent requests (3x each of 4 unique tiles) -> 4 coalesced upstream fetches
  const startWave1 = performance.now();
  const wave1Paths = [...uniqueTiles, ...uniqueTiles, ...uniqueTiles];
  const wave1Responses = await Promise.all(wave1Paths.map((p) => client(p)));
  const wave1Ms = performance.now() - startWave1;

  for (const res of wave1Responses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-capewise-cache'), 'MISS');
  }
  assert.equal(fetchCount, uniqueTiles.length);

  // Wave 2: 12 repeated requests across the same 4 tiles -> 0 upstream fetches (all HIT)
  const startWave2 = performance.now();
  const wave2Paths = [...uniqueTiles, ...uniqueTiles, ...uniqueTiles];
  const wave2Responses = await Promise.all(wave2Paths.map((p) => client(p)));
  const wave2Ms = performance.now() - startWave2;

  for (const res of wave2Responses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-capewise-cache'), 'HIT');
  }

  assert.equal(wave1Responses.length + wave2Responses.length, 24);
  assert.equal(fetchCount, 4, '24 repeated and concurrent tile requests across 4 tiles must issue only 4 upstream fetches');
  assert.ok(
    wave2Ms < wave1Ms,
    `expected warm cache wave (${wave2Ms.toFixed(1)}ms) to be faster than cold coalesced wave (${wave1Ms.toFixed(1)}ms)`,
  );
});
