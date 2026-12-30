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
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the open STAC raster tile proxy contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts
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
  createEarthEngineStatusHandler,
  createEarthEngineCatalogHandler,
  createEarthEngineTileHandler,
  createOpenStacMosaicRegistry,
  resetOpenStacCachesForTesting,
  type EarthEngineStatusHandlerOptions,
  type EarthEngineTileHandlerOptions,
} from './earthEngineRoutes.ts';
import { EarthEngineProvider } from '../../services/geospatialProviders/EarthEngineProvider.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp(
  tileOptions?: EarthEngineTileHandlerOptions,
  statusOptions?: EarthEngineStatusHandlerOptions,
) {
  const app = express();
  app.get('/api/earth-engine/status', createEarthEngineStatusHandler(statusOptions));
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler(tileOptions),
  );
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(
  tileOptions?: EarthEngineTileHandlerOptions,
  statusOptions?: EarthEngineStatusHandlerOptions,
) {
  server?.close();
  const srv = http.createServer(mountApp(tileOptions, statusOptions));
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function client(path: string, init?: RequestInit) {
  return realFetch(`${baseUrl}${path}`, init);
}

interface StubHandlerOptions {
  ok?: boolean;
  status?: number;
  bytes?: number[];
  throwError?: Error;
  registerStatus?: number;
  registerOk?: boolean;
  registerSearchId?: string | (() => string);
  registerThrowError?: Error;
  tileStatusSequence?: number[];
  onRegister?: (body: unknown) => Promise<void> | void;
}

/** Stub only what the handlers fetch; handles POST /mosaic/register and GET /mosaic/{id}/tiles/... */
function stubHandlerFetch(reply: StubHandlerOptions = {}) {
  const calls: Array<{ url: string; method: string; body?: unknown; init?: RequestInit }> = [];
  let registerCounter = 0;
  let tileCounter = 0;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody =
      typeof init?.body === 'string'
        ? (() => {
            try {
              return JSON.parse(init.body);
            } catch {
              return init.body;
            }
          })()
        : init?.body;
    calls.push({ url: urlStr, method, body: parsedBody, init });

    if (urlStr.endsWith('/mosaic/register') && method === 'POST') {
      if (reply.onRegister) {
        await reply.onRegister(parsedBody);
      }
      if (reply.registerThrowError) {
        throw reply.registerThrowError;
      }
      if (reply.throwError && reply.registerStatus === undefined) {
        throw reply.throwError;
      }
      const regStatus = reply.registerStatus ?? 200;
      const regOk = reply.registerOk ?? (regStatus >= 200 && regStatus < 300);
      registerCounter += 1;
      const searchId =
        typeof reply.registerSearchId === 'function'
          ? reply.registerSearchId()
          : reply.registerSearchId ?? `pc1.1798724000.search${registerCounter}`;
      return {
        ok: regOk,
        status: regStatus,
        json: async () => ({ searchid: searchId }),
      };
    }

    if (reply.throwError) {
      throw reply.throwError;
    }
    const seqStatus = reply.tileStatusSequence?.[tileCounter];
    tileCounter += 1;
    const status = seqStatus ?? reply.status ?? 200;
    return {
      ok: seqStatus !== undefined ? status >= 200 && status < 300 : (reply.ok ?? (status >= 200 && status < 300)),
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
  resetOpenStacCachesForTesting();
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
  // 2 calls for status probe (register + tile) + 2 calls for sentinel2-ndvi (register + tile)
  assert.equal(calls.length, 4);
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
  stubHandlerFetch();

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

test('tiles registers mosaic searches and builds registered tile URLs for all four layers and four-digit historical years', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({ bytes: [137, 80, 78, 71, 13, 10] });

  // 1. Historical 4-digit year (MapPage.tsx historical slider contract)
  const yearRes = await client('/api/earth-engine/tiles/2021/12/2257/2457');
  assert.equal(yearRes.status, 200);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://planetarycomputer.microsoft.com/api/data/v1/mosaic/register');
  assert.deepEqual(calls[0].body, {
    collections: ['landsat-c2-l2'],
    datetime: '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z',
  });
  const yearUrl = new URL(calls[1].url);
  assert.equal(yearUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(
    yearUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798724000.search1/tiles/WebMercatorQuad/12/2257/2457@1x.png',
  );
  assert.equal(yearUrl.searchParams.get('collection'), null);
  assert.equal(yearUrl.searchParams.get('asset_as_band'), null);
  assert.ok(calls[1].init?.signal, 'upstream fetch must pass an abort/timeout signal');

  // 2. Bare landsat-annual defaults to 2024
  await client('/api/earth-engine/tiles/landsat-annual/12/1/1');
  assert.deepEqual(calls[2].body, {
    collections: ['landsat-c2-l2'],
    datetime: '2024-01-01T00:00:00Z/2024-12-31T23:59:59Z',
  });
  const annualUrl = new URL(calls[3].url);
  assert.equal(
    annualUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798724000.search2/tiles/WebMercatorQuad/12/1/1@1x.png',
  );
  assert.equal(annualUrl.searchParams.get('collection'), null);

  // 3. Sentinel-2 NDVI (must include asset_as_band=true)
  await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  assert.deepEqual(calls[4].body, { collections: ['sentinel-2-l2a'] });
  const ndviUrl = new URL(calls[5].url);
  assert.equal(
    ndviUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798724000.search3/tiles/WebMercatorQuad/14/3/4@1x.png',
  );
  assert.equal(ndviUrl.searchParams.get('collection'), null);
  assert.equal(ndviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(ndviUrl.searchParams.get('asset_as_band'), 'true');
  assert.deepEqual(ndviUrl.searchParams.getAll('assets'), ['B08', 'B04']);

  // 4. Land cover (ESA WorldCover via dynamic-world-landcover)
  await client('/api/earth-engine/tiles/dynamic-world-landcover/11/100/200');
  assert.deepEqual(calls[6].body, { collections: ['esa-worldcover'] });
  const lcUrl = new URL(calls[7].url);
  assert.equal(lcUrl.searchParams.get('collection'), null);
  assert.deepEqual(lcUrl.searchParams.getAll('assets'), ['map']);

  // 5. Elevation (Copernicus DEM GLO-30 via srtm-elevation)
  await client('/api/earth-engine/tiles/srtm-elevation/10/50/60');
  assert.deepEqual(calls[8].body, { collections: ['cop-dem-glo-30'] });
  const demUrl = new URL(calls[9].url);
  assert.equal(demUrl.searchParams.get('collection'), null);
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
    const fetched = new URL(calls[1].url);
    assert.equal(
      fetched.pathname,
      '/api/data/v1/mosaic/pc1.1798724000.search1/tiles/WebMercatorQuad/9/8/7@1x.png',
    );
    assert.equal(fetched.searchParams.get('collection'), null);
    assert.equal(fetched.searchParams.get('asset_as_band'), 'true');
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
// Mosaic Registration Cache, Single-Flight, 404 Refresh & Degraded Status
// ---------------------------------------------------------------------------

test('tiles caches mosaic searchId per mapId and deduplicates concurrent registrations', async () => {
  clearEnv();
  const registry = createOpenStacMosaicRegistry({ ttlMs: 60_000 });
  await start({ mosaicRegistry: registry });

  let registerCalls = 0;
  const calls = stubHandlerFetch({
    bytes: [137, 80, 78, 71],
    onRegister: async () => {
      registerCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
    },
  });

  // Fire 3 concurrent tile requests for the same uncached layer
  const [r1, r2, r3] = await Promise.all([
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2457'),
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2258/2457'),
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458'),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 200);
  assert.equal(registerCalls, 1, 'concurrent requests must deduplicate into a single POST /mosaic/register');

  // Subsequent request reuses cached searchId without re-registering
  const r4 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2259/2457');
  assert.equal(r4.status, 200);
  assert.equal(registerCalls, 1, 'cached searchId must be reused within TTL');
  assert.equal(calls.filter((c) => c.method === 'GET').length, 4);
});

test('tiles transparently invalidates expired searchId and re-registers once on upstream HTTP 404', async () => {
  clearEnv();
  const registry = createOpenStacMosaicRegistry({ ttlMs: 60_000 });
  await start({ mosaicRegistry: registry });

  const calls = stubHandlerFetch({
    bytes: [137, 80, 78, 71, 42],
    tileStatusSequence: [404, 200],
  });

  const res = await client('/api/earth-engine/tiles/srtm-elevation/12/2257/2457');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [137, 80, 78, 71, 42]);

  const registerCalls = calls.filter((c) => c.method === 'POST');
  const tileCalls = calls.filter((c) => c.method === 'GET');
  assert.equal(registerCalls.length, 2, 'must re-register once after 404');
  assert.equal(tileCalls.length, 2, 'must retry tile fetch once with refreshed searchId');
  assert.match(tileCalls[0].url, /\/mosaic\/pc1\.1798724000\.search1\/tiles\//);
  assert.match(tileCalls[1].url, /\/mosaic\/pc1\.1798724000\.search2\/tiles\//);
});

test('status caches live readiness probe results and reports degraded when upstream fails', async () => {
  clearEnv();
  let fakeNow = 1_000_000;
  const registry = createOpenStacMosaicRegistry({ ttlMs: 60_000, now: () => fakeNow });
  await start(
    { mosaicRegistry: registry },
    { mosaicRegistry: registry, probeTtlMs: 30_000, degradedTtlMs: 10_000, now: () => fakeNow },
  );

  // 1. Healthy upstream -> configured: true, cached across second request
  let calls = stubHandlerFetch({ bytes: [137, 80, 78, 71] });
  const ok1 = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(ok1.configured, true);
  assert.equal(ok1.status, 'configured');
  const callsAfterFirst = calls.length;
  assert.equal(callsAfterFirst, 2); // 1 register + 1 probe tile

  const ok2 = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(ok2.configured, true);
  assert.equal(calls.length, callsAfterFirst, 'second status check within TTL must use cached probe');

  // 2. Advance past TTL and simulate upstream registration outage -> degraded
  fakeNow += 31_000;
  registry.clear();
  calls = stubHandlerFetch({ registerStatus: 503, registerOk: false });
  const degraded = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
    message: string;
  };
  assert.equal(degraded.configured, false);
  assert.equal(degraded.status, 'degraded');
  assert.match(degraded.message, /degraded/i);
});

test('EarthEngineProvider.checkHealth maps degraded backend status cleanly and marks layers unconfigured', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      configured: false,
      status: 'degraded',
      message: 'Open STAC tile service via planetarycomputer.microsoft.com is degraded.',
    }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const health = await provider.checkHealth();
  assert.equal(health.status, 'degraded');
  assert.match(health.message, /degraded/i);

  const layers = await provider.discoverLayers();
  assert.equal(layers.length, 4);
  for (const layer of layers) {
    assert.equal(layer.isConfigured, false);
  }
});
