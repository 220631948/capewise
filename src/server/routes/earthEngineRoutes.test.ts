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
 *   - Assert warm LRU cache hits, concurrent single-flight coalescing, partial
 *     waiter abort survival, byte-bounded LRU eviction, oversized tile bypass,
 *     no negative caching on upstream errors, and immediate 503 when disabled
 *   - Assert upstream failures map to 502/503 with Cache-Control: no-store and
 *     network/timeout errors map cleanly without negative caching
 *   - Assert invalid/unsupported/traversal parameters fail closed with 400 and
 *     0 outbound fetches
 *   - Assert EarthEngineProvider.checkHealth() and discoverLayers() expose
 *     per-layer live probe readiness and matching tile URL templates
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the open STAC raster tile proxy contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts
 *   - ../http/proxyCoordinator.ts
 *   - ../../services/geospatialProviders/EarthEngineProvider.ts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added regression tests for complete STAC outages returning
 *     HTTP 503 with Cache-Control: no-store, negative-cache expiry recovery,
 *     degraded no-store headers, and EarthEngineProvider.checkHealth() handling
 *     HTTP 503 JSON and non-JSON proxy error responses.
 *   - 2026-12-31: Integrated cache/coalescing test coverage with the
 *     provider-agnostic STAC adapter chain and failover contract.
 *   - 2026-12-30: Added offline unit and regression tests for byte-bounded
 *     ProxyLruCache hits/eviction, SingleFlightProxyCoordinator coalescing,
 *     partial waiter abort survival, non-caching of errors, disabled-flag
 *     precedence, and 24-request burst coalescing/cache behavior.
 *   - 2026-12-30: Updated for live per-layer status probes, provider failover,
 *     Planetary Computer registered mosaic + asset_as_band=true, and standard
 *     TiTiler COG end-to-end contract tests.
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
  OPEN_STAC_STATUS_UNAVAILABLE_TTL_MS,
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
} from './earthEngineRoutes.ts';
import { ProxyLruCache } from '../http/proxyCoordinator.ts';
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
  assert.equal(tileRes.headers.get('x-capewise-cache'), 'MISS');

  // Repeated request serves cached failover tile with preserved provider/adapter headers
  const cachedTileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2256/2460');
  assert.equal(cachedTileRes.status, 200);
  assert.equal(cachedTileRes.headers.get('x-tile-provider'), 'titiler.xyz');
  assert.equal(cachedTileRes.headers.get('x-tile-adapter'), 'stac-cog-titiler');
  assert.equal(cachedTileRes.headers.get('x-capewise-cache'), 'HIT');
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

test('status returns HTTP 503 with Cache-Control: no-store on total outage and recovers after negative-cache expiry', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  assert.equal(OPEN_STAC_STATUS_UNAVAILABLE_TTL_MS, 5_000);

  await start(undefined, { probeCacheTtlMs: 60_000, unavailableCacheTtlMs: 60 });
  const outageCalls = stubStacFetch({ status: 503, ok: false });

  const firstRes = await client('/api/earth-engine/status');
  assert.equal(firstRes.status, 503);
  assert.equal(firstRes.headers.get('cache-control'), 'no-store');
  const firstBody = (await firstRes.json()) as {
    configured: boolean;
    status: string;
    availableLayerCount: number;
    totalLayerCount: number;
  };
  assert.equal(firstBody.configured, false);
  assert.equal(firstBody.status, 'unavailable');
  assert.equal(firstBody.availableLayerCount, 0);
  assert.equal(firstBody.totalLayerCount, 4);

  const callsAfterOutage = outageCalls.length;
  assert.ok(callsAfterOutage > 0, 'expected upstream probes during initial outage');

  // Within the short negative-cache TTL window, repeated callers get the cached 503 + no-store
  // without hammering the failing upstream.
  const cachedOutageRes = await client('/api/earth-engine/status');
  assert.equal(cachedOutageRes.status, 503);
  assert.equal(cachedOutageRes.headers.get('cache-control'), 'no-store');
  assert.equal(outageCalls.length, callsAfterOutage, 'outage response should use short negative cache');

  // Upstream recovers; once the short negative-cache TTL expires, status recovers automatically
  // without waiting for the 60s healthy probeCacheTtlMs.
  stubStacFetch({ bytes: [137, 80, 78, 71] });
  await new Promise((r) => setTimeout(r, 90));

  const recoveredRes = await client('/api/earth-engine/status');
  assert.equal(recoveredRes.status, 200);
  assert.notEqual(recoveredRes.headers.get('cache-control'), 'no-store');
  const recoveredBody = (await recoveredRes.json()) as {
    configured: boolean;
    status: string;
    availableLayerCount: number;
  };
  assert.equal(recoveredBody.configured, true);
  assert.equal(recoveredBody.status, 'configured');
  assert.equal(recoveredBody.availableLayerCount, 4);
});

test('status skips negative caching when unavailableCacheTtlMs is 0', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start(undefined, { probeCacheTtlMs: 60_000, unavailableCacheTtlMs: 0 });

  stubStacFetch({ status: 503, ok: false });
  const outageRes = await client('/api/earth-engine/status');
  assert.equal(outageRes.status, 503);
  assert.equal(outageRes.headers.get('cache-control'), 'no-store');

  // Immediately recover with 0 wait because negative caching is disabled.
  stubStacFetch({ bytes: [137, 80, 78, 71] });
  const recoveredRes = await client('/api/earth-engine/status');
  assert.equal(recoveredRes.status, 200);
  const body = (await recoveredRes.json()) as { status: string; availableLayerCount: number };
  assert.equal(body.status, 'configured');
  assert.equal(body.availableLayerCount, 4);
});

test('status returns HTTP 200 with Cache-Control: no-store on degraded partial outages (fresh and cached)', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  await start(undefined, { probeCacheTtlMs: 60_000 });
  const calls = stubStacFetch({ failLayers: ['esa-worldcover'] });

  const firstRes = await client('/api/earth-engine/status');
  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.headers.get('cache-control'), 'no-store');
  const firstBody = (await firstRes.json()) as {
    configured: boolean;
    status: string;
    availableLayerCount: number;
    totalLayerCount: number;
  };
  assert.equal(firstBody.configured, true);
  assert.equal(firstBody.status, 'degraded');
  assert.equal(firstBody.availableLayerCount, 3);
  assert.equal(firstBody.totalLayerCount, 4);

  const callsAfterFirst = calls.length;
  const cachedRes = await client('/api/earth-engine/status');
  assert.equal(cachedRes.status, 200);
  assert.equal(cachedRes.headers.get('cache-control'), 'no-store');
  assert.equal(calls.length, callsAfterFirst, 'degraded probe result should still respect probe cache');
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

test('EarthEngineProvider maps HTTP 503 JSON unavailable payloads to offline with layer details', async () => {
  globalThis.fetch = (async () => ({
    ok: false,
    status: 503,
    json: async () => ({
      configured: false,
      status: 'unavailable',
      providerHost: 'planetarycomputer.microsoft.com',
      message: 'Open STAC & COG tile service unavailable: all 4 layer probes failed.',
      layers: {
        'sentinel2-ndvi': {
          layerId: 'sentinel2-ndvi',
          available: false,
          status: 'unavailable',
          error: 'Upstream 503',
        },
        'dynamic-world-landcover': {
          layerId: 'dynamic-world-landcover',
          available: false,
          status: 'unavailable',
          error: 'Upstream 503',
        },
        'srtm-elevation': {
          layerId: 'srtm-elevation',
          available: false,
          status: 'unavailable',
          error: 'Upstream 503',
        },
        'landsat-annual': {
          layerId: 'landsat-annual',
          available: false,
          status: 'unavailable',
          error: 'Upstream 503',
        },
      },
    }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const health = await provider.checkHealth();
  assert.equal(health.status, 'offline');
  assert.match(health.message, /all 4 layer probes failed/i);
  assert.equal(provider.getLayerReadiness('sentinel2-ndvi')?.available, false);
  assert.equal(provider.getLayerReadiness('sentinel2-ndvi')?.error, 'Upstream 503');

  const detailsLayers = health.details?.layers as Record<string, { available: boolean; error?: string }>;
  assert.equal(detailsLayers['sentinel2-ndvi']?.available, false);

  const layers = await provider.discoverLayers();
  assert.equal(layers.length, 4);
  for (const layer of layers) {
    assert.equal(layer.isConfigured, false);
    assert.equal(layer.unconfiguredReason, 'Upstream 503');
  }
});

test('EarthEngineProvider handles non-JSON 502 and 503 proxy error responses safely', async () => {
  for (const status of [502, 503]) {
    globalThis.fetch = (async () => ({
      ok: false,
      status,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON at position 0');
      },
    })) as unknown as typeof fetch;

    const provider = new EarthEngineProvider();
    const health = await provider.checkHealth();
    assert.equal(health.status, 'degraded');
    assert.match(health.message, new RegExp(`HTTP ${status}`));
    assert.equal(provider.getLayerReadiness('sentinel2-ndvi'), null);
  }
});

// ---------------------------------------------------------------------------
// Byte-Bounded LRU Cache & Single-Flight Request Coalescing
// ---------------------------------------------------------------------------

test('exports expected byte-bounded tile cache defaults', () => {
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_TOTAL_BYTES, 64 * 1024 * 1024);
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_ENTRIES, 1000);
  assert.equal(OPEN_STAC_TILE_CACHE_MAX_ENTRY_BYTES, 2 * 1024 * 1024);
  assert.equal(OPEN_STAC_TILE_CACHE_TTL_MS, 60 * 60 * 1000);
});

/**
 * Helper for cache/coalescing tests: handles Planetary Computer /mosaic/register
 * automatically and delegates actual tile fetches to `onTileFetch`.
 */
function createMosaicTileFetchImpl(
  onTileFetch: (url: string, init?: RequestInit) => Promise<{
    ok: boolean;
    status: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
  }>,
): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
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
    return onTileFetch(urlStr, init);
  }) as unknown as typeof fetch;
}

test('tiles serves warm cache hits from memory with only 1 upstream fetch', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  let tileFetchCalls = 0;
  const fetchImpl = createMosaicTileFetchImpl(async () => {
    tileFetchCalls += 1;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  });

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

  assert.equal(tileFetchCalls, 1, 'repeated tile requests must hit memory cache without refetching');
});

test('tiles coalesces concurrent misses for the same tile into 1 upstream fetch', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 1, 2, 3, 4];
  let tileFetchCalls = 0;
  let releaseFetch!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFetch = resolve;
  });

  const fetchImpl = createMosaicTileFetchImpl(async () => {
    tileFetchCalls += 1;
    await gate;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  });

  await start({ fetchImpl });

  const pending = Array.from({ length: 5 }, () =>
    client('/api/earth-engine/tiles/2021/12/2000/1300'),
  );
  await new Promise((r) => setTimeout(r, 25));
  releaseFetch();

  const responses = await Promise.all(pending);
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
    assert.equal(res.headers.get('x-capewise-cache'), 'MISS');
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], png);
  }
  assert.equal(tileFetchCalls, 1, 'concurrent misses must share a single upstream fetch');

  const warm = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(warm.status, 200);
  assert.equal(warm.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(tileFetchCalls, 1);
});

test('tiles survives partial waiter abort and still serves surviving concurrent callers', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 9, 8, 7, 6];
  let tileFetchCalls = 0;
  let upstreamAborted = false;
  let releaseFetch!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFetch = resolve;
  });

  const fetchImpl = createMosaicTileFetchImpl(async (_url, init) => {
    tileFetchCalls += 1;
    init?.signal?.addEventListener('abort', () => {
      upstreamAborted = true;
    });
    await gate;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  });

  await start({ fetchImpl });

  const abortController = new AbortController();
  const abortedReq = client('/api/earth-engine/tiles/srtm-elevation/10/50/60', {
    signal: abortController.signal,
  }).catch((err: unknown) => err);
  const survivingReq = client('/api/earth-engine/tiles/srtm-elevation/10/50/60');

  // Allow both callers to register with the coordinator, then abort the first caller.
  await new Promise((r) => setTimeout(r, 25));
  abortController.abort();
  await abortedReq;

  // Give the server close event a tick to propagate before releasing upstream.
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(
    upstreamAborted,
    false,
    'upstream fetch must remain active while another waiter is still connected',
  );

  releaseFetch();
  const survivingRes = await survivingReq;
  assert.equal(survivingRes.status, 200);
  assert.equal(survivingRes.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await survivingRes.arrayBuffer())], png);
  assert.equal(tileFetchCalls, 1);

  const cachedRes = await client('/api/earth-engine/tiles/srtm-elevation/10/50/60');
  assert.equal(cachedRes.status, 200);
  assert.equal(cachedRes.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(tileFetchCalls, 1);
});

test('tiles never caches upstream 404, 503, timeout, or network errors', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  let mode: '404' | '503' | 'timeout' | 'network' | 'ok' = '404';
  let tileFetchCalls = 0;
  const png = [137, 80, 78, 71, 42, 42];
  const fetchImpl = createMosaicTileFetchImpl(async () => {
    tileFetchCalls += 1;
    if (mode === '404') {
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (mode === '503') {
      return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (mode === 'timeout') {
      const timeoutErr = new Error('Simulated timeout');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    if (mode === 'network') {
      throw new Error('ECONNRESET');
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  });

  const cache = new ProxyLruCache();
  await start({ fetchImpl, cache });

  const path = '/api/earth-engine/tiles/sentinel2-ndvi/12/300/400';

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

  mode = 'network';
  const r4 = await client(path);
  assert.equal(r4.status, 502);
  assert.equal(r4.headers.get('cache-control'), 'no-store');
  assert.equal(cache.size, 0);

  mode = 'ok';
  const r5 = await client(path);
  assert.equal(r5.status, 200);
  assert.equal(r5.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await r5.arrayBuffer())], png);
  assert.equal(cache.size, 1);

  const callsAfterWarm = tileFetchCalls;
  const r6 = await client(path);
  assert.equal(r6.status, 200);
  assert.equal(r6.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(tileFetchCalls, callsAfterWarm);
});

test('tiles evicts least-recently-used entries when byte cap is exceeded and skips oversized tiles', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const tileBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]); // 8 bytes
  const oversizedBytes = new Uint8Array(24).fill(7); // 24 bytes > maxEntryBytes (16)
  let tileFetchCalls = 0;

  const fetchImpl = createMosaicTileFetchImpl(async (url) => {
    tileFetchCalls += 1;
    const isOversized = url.includes('/12/99/99');
    const payload = isOversized ? oversizedBytes : tileBytes;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => payload.slice().buffer,
    };
  });

  const cache = new ProxyLruCache({
    maxTotalBytes: 16,
    maxEntries: 10,
    maxEntryBytes: 16,
    ttlMs: 60_000,
  });
  await start({ fetchImpl, cache });

  const tileA = '/api/earth-engine/tiles/sentinel2-ndvi/12/1/1';
  const tileB = '/api/earth-engine/tiles/sentinel2-ndvi/12/1/2';
  const tileC = '/api/earth-engine/tiles/sentinel2-ndvi/12/1/3';
  const tileOversized = '/api/earth-engine/tiles/sentinel2-ndvi/12/99/99';

  assert.equal((await client(tileA)).headers.get('x-capewise-cache'), 'MISS');
  assert.equal((await client(tileB)).headers.get('x-capewise-cache'), 'MISS');
  assert.equal(cache.bytes, 16);

  // Touch tileA so tileB becomes least-recently-used.
  assert.equal((await client(tileA)).headers.get('x-capewise-cache'), 'HIT');

  // Loading tileC (8 bytes) must evict tileB to stay within the 16-byte cap.
  assert.equal((await client(tileC)).headers.get('x-capewise-cache'), 'MISS');
  assert.equal(cache.bytes, 16);
  assert.equal(cache.size, 2);

  // tileA is still warm; tileB was evicted and must refetch.
  assert.equal((await client(tileA)).headers.get('x-capewise-cache'), 'HIT');
  assert.equal((await client(tileB)).headers.get('x-capewise-cache'), 'MISS');
  assert.equal(tileFetchCalls, 4);

  // Oversized tile (> maxEntryBytes) is served without throwing and skipped by cache.
  const bigRes = await client(tileOversized);
  assert.equal(bigRes.status, 200);
  assert.equal(bigRes.headers.get('x-capewise-cache'), 'MISS');
  assert.deepEqual([...new Uint8Array(await bigRes.arrayBuffer())], [...oversizedBytes]);
  assert.equal(tileFetchCalls, 5);
  assert.ok(cache.bytes <= 16);
});

test('tiles immediately enforces 503 when OPEN_STAC_TILES_DISABLED=true even for warmed tiles', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  let tileFetchCalls = 0;
  const fetchImpl = createMosaicTileFetchImpl(async () => {
    tileFetchCalls += 1;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    };
  });

  await start({ fetchImpl });

  const path = '/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300';
  const warm = await client(path);
  assert.equal(warm.status, 200);
  assert.equal(warm.headers.get('x-capewise-cache'), 'MISS');
  assert.equal(tileFetchCalls, 1);

  const hit = await client(path);
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get('x-capewise-cache'), 'HIT');
  assert.equal(tileFetchCalls, 1);

  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  const disabled = await client(path);
  assert.equal(disabled.status, 503);
  assert.equal(disabled.headers.get('cache-control'), 'no-store');
  const body = (await disabled.json()) as { configured: boolean; status: string };
  assert.equal(body.configured, false);
  assert.equal(body.status, 'disabled');
  assert.equal(tileFetchCalls, 1, 'disabling tiles must short-circuit before cache or upstream');
});

test('tiles coalesces and caches a burst of 24 repeated and concurrent requests into 1 fetch per distinct tile', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_FALLBACK_URL = 'disabled';
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  let tileFetchCalls = 0;
  const fetchImpl = createMosaicTileFetchImpl(async () => {
    tileFetchCalls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(png).buffer,
    };
  });

  await start({ fetchImpl });

  const distinctTiles = [
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2001/1300',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1301',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/2001/1301',
  ];

  // Wave 1: 8 concurrent requests (2x each distinct tile) -> coalesced to 4 upstream fetches.
  const wave1 = await Promise.all([...distinctTiles, ...distinctTiles].map((p) => client(p)));
  // Waves 2 & 3: 16 repeated requests -> all served from LRU cache.
  const wave2 = await Promise.all([...distinctTiles, ...distinctTiles].map((p) => client(p)));
  const wave3 = await Promise.all([...distinctTiles, ...distinctTiles].map((p) => client(p)));

  const allResponses = [...wave1, ...wave2, ...wave3];
  assert.equal(allResponses.length, 24);
  for (const res of allResponses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], png);
  }
  for (const res of [...wave2, ...wave3]) {
    assert.equal(res.headers.get('x-capewise-cache'), 'HIT');
  }
  assert.equal(
    tileFetchCalls,
    distinctTiles.length,
    '24 concurrent and repeated requests across 4 tiles must trigger only 4 upstream fetches',
  );
});
