/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for the public /api/earth-engine/* family
 *   backed by provider-agnostic STAC/COG tile adapters
 *   (src/server/routes/earthEngineRoutes.ts) and EarthEngineProvider
 *   per-layer readiness.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/earth-engine/status runs cached live per-layer probes and
 *     reports failover cleanly when the primary provider fails
 *   - Assert disabling or configuring a non-allowlisted host fails closed with
 *     503 and 0 outbound fetches (and never leaks raw env values)
 *   - Assert the catalog serves all four open STAC datasets with honest attribution
 *   - Assert both Planetary Computer titiler-pgstac (with registered searchId
 *     and asset_as_band=true) and standard TiTiler COG (/cog/tiles/WebMercatorQuad)
 *     work end-to-end across all four layers and historical years
 *   - Assert image/png content type, caching headers, and exact byte passthrough
 *   - Assert upstream failures map to 502/503 with Cache-Control: no-store
 *   - Assert invalid/unsupported/traversal parameters fail closed with 400 and
 *     0 outbound fetches
 *   - Assert EarthEngineProvider.checkHealth() and discoverLayers() expose
 *     per-layer live probe readiness and matching tile URL templates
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
 * CHANGE NOTES:
 *   - 2026-12-30: Updated for live per-layer status probes, provider failover,
 *     Planetary Computer registered mosaic + asset_as_band=true, and standard
 *     TiTiler COG end-to-end contract tests.
 *   - 2026-12-30: Added offline unit and regression tests for LRU cache hits,
 *     single-flight coalescing, partial waiter abort survival, non-caching of
 *     errors/timeouts, LRU byte eviction, disabled toggle enforcement, and a
 *     24-request burst benchmark.
 *   - 2026-12-29: Initial open STAC/COG route tests.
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
  type EarthEngineStatusHandlerOptions,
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

interface StubHandlerReply {
  ok?: boolean;
  status?: number;
  bytes?: number[];
  throwError?: Error;
  failPlanetaryComputer?: boolean;
  failLayers?: string[];
}

/**
 * Stub outbound fetches for Planetary Computer (/mosaic/register + /mosaic/tiles),
 * Element84 STAC (/search), and TiTiler COG (/cog/tiles).
 */
function stubStacFetch(reply: StubHandlerReply = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const pngBytes = reply.bytes ?? [137, 80, 78, 71];

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
    const parsedUrl = new URL(urlStr);
    calls.push({ url: urlStr, init });

    if (reply.throwError) {
      throw reply.throwError;
    }

    if (reply.failPlanetaryComputer && parsedUrl.hostname === 'planetarycomputer.microsoft.com') {
      return {
        ok: false,
        status: 503,
        json: async () => ({ detail: 'Planetary Computer unavailable' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }

    // Check layer-specific failure simulation
    if (reply.failLayers && reply.failLayers.length > 0) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const combined = `${urlStr} ${bodyStr}`;
      if (reply.failLayers.some((token) => combined.includes(token))) {
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: 'Simulated layer probe failure' }),
          arrayBuffer: async () => new Uint8Array().buffer,
        };
      }
    }

    if (reply.status !== undefined && (reply.ok === false || reply.status >= 400)) {
      return {
        ok: false,
        status: reply.status,
        json: async () => ({ error: `HTTP ${reply.status}` }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }

    if (urlStr.endsWith('/mosaic/register')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const coll = String(body.collections?.[0] ?? 'default').replace(/[^A-Za-z0-9_-]/g, '_');
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: `reg_${coll}` }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }

    if (urlStr.endsWith('/search')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              id: 'item_capetown_1',
              assets: {
                B08: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif' },
                B04: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B04.tif' },
                map: { href: 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/map.tif' },
                data: { href: 'https://copernicus-dem-30m.s3.amazonaws.com/dem.tif' },
                red: { href: 'https://usgs-landsat.s3.us-west-2.amazonaws.com/red.tif' },
                green: { href: 'https://usgs-landsat.s3.us-west-2.amazonaws.com/green.tif' },
                blue: { href: 'https://usgs-landsat.s3.us-west-2.amazonaws.com/blue.tif' },
              },
            },
          ],
        }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }

    const status = reply.status ?? 200;
    return {
      ok: reply.ok ?? (status >= 200 && status < 300),
      status,
      arrayBuffer: async () => new Uint8Array(pngBytes).buffer,
    };
  }) as unknown as typeof fetch;

  return calls;
}

const savedEnv = {
  GOOGLE_EARTH_ENGINE_API: process.env.GOOGLE_EARTH_ENGINE_API,
  EE_SERVICE_ACCOUNT: process.env.EE_SERVICE_ACCOUNT,
  OPEN_STAC_TILE_PROVIDER_URL: process.env.OPEN_STAC_TILE_PROVIDER_URL,
  OPEN_STAC_TILE_FALLBACK_URL: process.env.OPEN_STAC_TILE_FALLBACK_URL,
  OPEN_STAC_CATALOG_API_URL: process.env.OPEN_STAC_CATALOG_API_URL,
  OPEN_STAC_TILES_DISABLED: process.env.OPEN_STAC_TILES_DISABLED,
};

function clearEnv() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  delete process.env.OPEN_STAC_TILE_PROVIDER_URL;
  delete process.env.OPEN_STAC_TILE_FALLBACK_URL;
  delete process.env.OPEN_STAC_CATALOG_API_URL;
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
// Live Per-Layer Status Probes & Caching
// ---------------------------------------------------------------------------

test('status runs cached live per-layer probes and tiles return 200 PNG out of the box', async () => {
  clearEnv();
  await start();
  const calls = stubStacFetch({ bytes: [137, 80, 78, 71] });

  const statusRes = await client('/api/earth-engine/status');
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as {
    configured: boolean;
    status: string;
    provider: string;
    providerHost: string;
    adapterKind: string;
    failoverActive: boolean;
    availableLayerCount: number;
    totalLayerCount: number;
    layers: Record<string, { available: boolean; status: string }>;
    supportedLayers: string[];
  };
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.status, 'configured');
  assert.equal(statusBody.provider, 'open-stac-cog');
  assert.equal(statusBody.providerHost, 'planetarycomputer.microsoft.com');
  assert.equal(statusBody.adapterKind, 'planetary-computer-pgstac');
  assert.equal(statusBody.failoverActive, false);
  assert.equal(statusBody.availableLayerCount, 4);
  assert.equal(statusBody.totalLayerCount, 4);
  assert.equal(statusBody.layers['sentinel2-ndvi'].available, true);
  assert.equal(statusBody.layers['dynamic-world-landcover'].available, true);
  assert.equal(statusBody.layers['srtm-elevation'].available, true);
  assert.equal(statusBody.layers['landsat-annual'].available, true);

  const callsAfterFirstStatus = calls.length;
  // Second status call should hit the probe cache (0 new outbound fetches)
  const cachedStatusRes = await client('/api/earth-engine/status');
  assert.equal(cachedStatusRes.status, 200);
  assert.equal(calls.length, callsAfterFirstStatus, 'status probes should be cached');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 200);
  assert.equal(tileRes.headers.get('content-type'), 'image/png');
});

test('status and tiles switch cleanly to fallback TiTiler COG provider when Planetary Computer fails', async () => {
  clearEnv();
  await start();
  stubStacFetch({ failPlanetaryComputer: true, bytes: [137, 80, 78, 71] });

  const statusRes = await client('/api/earth-engine/status');
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as {
    configured: boolean;
    status: string;
    providerHost: string;
    primaryProviderHost: string;
    adapterKind: string;
    failoverActive: boolean;
    availableLayerCount: number;
  };
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.status, 'configured');
  assert.equal(statusBody.failoverActive, true);
  assert.equal(statusBody.primaryProviderHost, 'planetarycomputer.microsoft.com');
  assert.equal(statusBody.providerHost, 'titiler.xyz');
  assert.equal(statusBody.adapterKind, 'stac-cog-titiler');
  assert.equal(statusBody.availableLayerCount, 4);

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2256/2460');
  assert.equal(tileRes.status, 200);
  assert.equal(tileRes.headers.get('x-tile-provider'), 'titiler.xyz');
  assert.equal(tileRes.headers.get('x-tile-adapter'), 'stac-cog-titiler');
});

test('configuring OPEN_STAC_TILE_PROVIDER_URL=https://titiler.xyz works end-to-end across all four layers', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_PROVIDER_URL = 'https://titiler.xyz';
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start();
  const calls = stubStacFetch({ bytes: [137, 80, 78, 71, 13, 10] });

  for (const layer of [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual-2024',
  ]) {
    const res = await client(`/api/earth-engine/tiles/${layer}/11/1128/1230`);
    assert.equal(res.status, 200, `expected 200 for ${layer} on TiTiler COG`);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-tile-adapter'), 'stac-cog-titiler');
  }

  const cogCalls = calls.filter((c) => {
    const parsed = new URL(c.url);
    return (
      parsed.hostname === 'titiler.xyz' &&
      parsed.pathname.startsWith('/cog/tiles/WebMercatorQuad/')
    );
  });
  assert.equal(cogCalls.length, 4);
  const ndviCogUrl = new URL(cogCalls[0].url);
  assert.equal(ndviCogUrl.searchParams.get('asset_as_band'), 'true');
  assert.equal(ndviCogUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
});

test('status and tiles both report disabled and make 0 outbound fetches when OPEN_STAC_TILES_DISABLED=true', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  await start();
  const calls = stubStacFetch();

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
  const calls = stubStacFetch();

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
  stubStacFetch();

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
// Planetary Computer Registered Mosaic Tile Proxy
// ---------------------------------------------------------------------------

test('tiles registers Planetary Computer mosaic searchId and passes asset_as_band=true for NDVI', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start();
  const calls = stubStacFetch({ bytes: [137, 80, 78, 71, 13, 10] });

  const ndviRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  assert.equal(ndviRes.status, 200);
  const tileCall = calls.find((c) => c.url.includes('/mosaic/tiles/'));
  assert.ok(tileCall, 'expected registered mosaic tile fetch');
  const ndviUrl = new URL(tileCall.url);
  assert.equal(
    ndviUrl.pathname,
    '/api/data/v1/mosaic/tiles/reg_sentinel-2-l2a/WebMercatorQuad/14/3/4@1x.png',
  );
  assert.equal(ndviUrl.searchParams.get('collection'), 'sentinel-2-l2a');
  assert.equal(ndviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(ndviUrl.searchParams.get('asset_as_band'), 'true');
  assert.ok(tileCall.init?.signal, 'upstream fetch must pass an abort/timeout signal');

  // Historical 4-digit year (MapPage.tsx historical slider contract)
  const yearRes = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(yearRes.status, 200);
  const yearTileCall = calls.find(
    (c) => c.url.includes('/mosaic/tiles/') && c.url.includes('landsat-c2-l2'),
  );
  assert.ok(yearTileCall);
});

test('tiles returns the upstream bytes as image/png with caching headers', async () => {
  clearEnv();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubStacFetch({ bytes: png });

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

test('tiles maps upstream HTTP failures to 502/503 with no-store cache header when all providers fail', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start();

  stubStacFetch({ status: 404, ok: false });
  const notFoundRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(notFoundRes.status, 502);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');

  stubStacFetch({ status: 503, ok: false });
  const unavailableRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(unavailableRes.status, 502);
  assert.equal(unavailableRes.headers.get('cache-control'), 'no-store');
});

test('tiles returns 503 when upstream tile renderer times out', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start();

  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  stubStacFetch({ throwError: timeoutErr });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { error: string; code: string };
  assert.equal(body.code, 'UPSTREAM_UNREACHABLE');
  assert.match(body.error, /timed out/i);
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';

  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler());
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const calls = stubStacFetch();
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/sentinel2-ndvi/9/8/7`,
    );
    assert.equal(res.status, 200);
    const tileCall = calls.find((c) => c.url.includes('/mosaic/tiles/'));
    assert.ok(tileCall);
    const fetched = new URL(tileCall.url);
    assert.equal(
      fetched.pathname,
      '/api/data/v1/mosaic/tiles/reg_sentinel-2-l2a/WebMercatorQuad/9/8/7@1x.png',
    );
  } finally {
    srv.close();
  }
});

test('all three earth-engine routes stay public and demand no authentication', async () => {
  clearEnv();
  await start();
  stubStacFetch();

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
  const calls = stubStacFetch();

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
    assert.equal(res.status, 400, `expected 400 for ${p}, got ${res.status}`);
  }
  assert.equal(calls.length, 0, 'invalid tile requests must never reach upstream fetch');
});

// ---------------------------------------------------------------------------
// EarthEngineProvider Per-Layer Readiness & Path Alignment
// ---------------------------------------------------------------------------

test('EarthEngineProvider exposes per-layer live readiness and matching tile URL templates', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      configured: true,
      status: 'degraded',
      providerHost: 'titiler.xyz',
      message: 'Partially degraded (3/4 layers available)',
      layers: {
        'sentinel2-ndvi': { layerId: 'sentinel2-ndvi', available: true, status: 'ready' },
        'dynamic-world-landcover': {
          layerId: 'dynamic-world-landcover',
          available: false,
          status: 'unavailable',
          error: 'Upstream 502',
        },
        'srtm-elevation': { layerId: 'srtm-elevation', available: true, status: 'ready' },
        'landsat-annual': { layerId: 'landsat-annual', available: true, status: 'ready' },
      },
    }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const health = await provider.checkHealth();
  assert.equal(health.status, 'degraded');

  const layers = await provider.discoverLayers();
  assert.equal(layers.length, 4);

  const lc = layers.find((l) => l.id === 'dynamic-world-landcover');
  const ndvi = layers.find((l) => l.id === 'sentinel2-ndvi');
  assert.equal(ndvi?.isConfigured, true);
  assert.equal(lc?.isConfigured, false);
  assert.equal(lc?.unconfiguredReason, 'Upstream 502');
  assert.equal(provider.getLayerReadiness('dynamic-world-landcover')?.available, false);

  for (const layer of layers) {
    assert.equal(
      layer.tileUrlTemplate,
      provider.getTileUrlTemplate(layer.id),
      `tileUrlTemplate mismatch for ${layer.id}`,
    );
  }
  assert.equal(
    provider.getTileUrlTemplate('dynamic-world'),
    '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}',
  );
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
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];
  let registerCount = 0;
  let tileFetchCount = 0;
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      registerCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(first.headers.get('x-tile-provider'), 'planetarycomputer.microsoft.com');
  assert.equal(first.headers.get('x-tile-adapter'), 'planetary-computer-pgstac');
  assert.deepEqual([...new Uint8Array(await first.arrayBuffer())], png);

  const second = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('content-type'), 'image/png');
  assert.equal(second.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.equal(second.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(second.headers.get('x-tile-provider'), 'planetarycomputer.microsoft.com');
  assert.equal(second.headers.get('x-tile-adapter'), 'planetary-computer-pgstac');
  assert.deepEqual([...new Uint8Array(await second.arrayBuffer())], png);

  assert.equal(registerCount, 1);
  assert.equal(tileFetchCount, 1, 'repeated requests for the same tile must hit upstream once');
});

test('concurrent misses for the same tile coalesce into 1 upstream fetch', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 9, 8, 7, 6];
  let registerCount = 0;
  let tileFetchCount = 0;
  let releaseUpstream!: () => void;
  const upstreamGate = new Promise<void>((resolve) => {
    releaseUpstream = resolve;
  });

  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      registerCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_landsat' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(registerCount, 1);
  assert.equal(tileFetchCount, 1, 'all parallel misses must share one upstream fetch');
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
  assert.equal(tileFetchCount, 1);
  assert.equal(coordinator.inFlightCount, 0);
});

test('partial waiter abort survival keeps shared upstream fetch alive for remaining waiter', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 42, 43, 44];
  let tileFetchCount = 0;
  let upstreamAborted = false;
  let releaseUpstream!: () => void;
  const upstreamGate = new Promise<void>((resolve) => {
    releaseUpstream = resolve;
  });

  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(tileFetchCount, 1);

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
  assert.equal(tileFetchCount, 1);
});

test('does not negative-cache upstream 404, 503, or timeout errors', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 99, 100];
  let mode: '404' | '503' | 'timeout' | 'ok' = '404';
  let tileAttempts = 0;

  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileAttempts += 1;
    if (mode === '404') {
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (mode === '503') {
      return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (mode === 'timeout') {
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

  mode = '404';
  const r1 = await client(path);
  assert.equal(r1.status, 502);
  assert.equal(r1.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  mode = '503';
  const r2 = await client(path);
  assert.equal(r2.status, 503);
  assert.equal(r2.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  mode = 'timeout';
  const r3 = await client(path);
  assert.equal(r3.status, 503);
  assert.equal(r3.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  mode = 'ok';
  const r4 = await client(path);
  assert.equal(r4.status, 200);
  assert.equal(r4.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await r4.arrayBuffer())], png);
  assert.equal(cache.size, 1);
  assert.ok(tileAttempts >= 4, 'each failed attempt must retry upstream without negative caching');
});

test('enforces LRU byte eviction and still serves oversized tiles without throwing', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const payloadA = new Uint8Array(10).fill(1);
  const payloadB = new Uint8Array(10).fill(2);
  const payloadC = new Uint8Array(10).fill(3);
  const payloadOversized = new Uint8Array(25).fill(9);

  let tileFetchCount = 0;
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(tileFetchCount, 4);

  // Oversized tile (> maxEntryBytes=15) is served 200 without throwing and is not cached
  const resBig1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/4');
  assert.equal(resBig1.status, 200);
  assert.equal(resBig1.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await resBig1.arrayBuffer())], [...payloadOversized]);

  const resBig2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/4');
  assert.equal(resBig2.status, 200);
  assert.equal(resBig2.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(tileFetchCount, 6);
});

test('enforces immediate 503 when OPEN_STAC_TILES_DISABLED=true even for warm cached tiles', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 7, 7];
  let tileFetchCount = 0;
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(tileFetchCount, 1);

  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  const disabledRes = await client(path);
  assert.equal(disabledRes.status, 503);
  assert.equal(disabledRes.headers.get('cache-control'), 'no-store');
  const body = (await disabledRes.json()) as { configured: boolean; status: string };
  assert.equal(body.configured, false);
  assert.equal(body.status, 'disabled');
  assert.equal(tileFetchCount, 1);
});

test('24-request burst of repeated and concurrent tiles drastically reduces upstream fetches and latency', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 5, 6, 7, 8];
  const simulatedUpstreamDelayMs = 40;
  let tileFetchCount = 0;

  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/mosaic/register')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ searchid: 'reg_s2' }),
        arrayBuffer: async () => new Uint8Array().buffer,
      };
    }
    tileFetchCount += 1;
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
  assert.equal(tileFetchCount, uniqueTiles.length);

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
  assert.equal(tileFetchCount, 4, '24 repeated and concurrent tile requests across 4 tiles must issue only 4 upstream fetches');
  assert.ok(
    wave2Ms < wave1Ms,
    `expected warm cache wave (${wave2Ms.toFixed(1)}ms) to be faster than cold coalesced wave (${wave1Ms.toFixed(1)}ms)`,
  );
});
