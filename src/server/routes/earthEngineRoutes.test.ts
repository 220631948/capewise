/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for the public /api/earth-engine/* family
 *   backed by open STAC & COG tile services (src/server/routes/earthEngineRoutes.ts),
 *   TiTiler-pgSTAC mosaic registration/caching (src/server/openStacMosaicRegistry.ts),
 *   and EarthEngineProvider health/path alignment.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/earth-engine/status probes upstream mosaic registration with
 *     short-TTL caching and reports degraded when upstream fails
 *   - Assert disabling or configuring a non-allowlisted host fails closed with
 *     503 and 0 outbound fetches (and never leaks raw env values)
 *   - Assert the catalog serves all four open STAC datasets with honest attribution
 *   - Assert mosaic registration payloads (collections + optional datetime),
 *     in-memory caching, single-flight deduplication, and 404 re-registration retry
 *   - Assert STAC/COG tile URLs include validated {searchid} and asset_as_band=true
 *     for sentinel2-ndvi
 *   - Assert proxy hardening: redirect: 'manual' and 3xx rejection, image/*
 *     Content-Type enforcement, and strict tile payload byte cap
 *   - Assert EarthEngineProvider.checkHealth surfaces degraded status and
 *     discoverLayers/getTileUrlTemplate stay aligned
 *   - Provide an opt-in live contract test against Microsoft Planetary Computer
 *     gated by LIVE_PLANETARY_COMPUTER_TEST=1
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the open STAC raster tile proxy contract
 *   (with an opt-in live contract test skipped by default in CI).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts
 *   - ../openStacMosaicRegistry.ts
 *   - ../../services/geospatialProviders/EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests issued with realFetch against an Express app mounting
 *   the three route handlers; upstream fetches hit an injected/stubbed fetch.
 *   Output: Verified status codes, headers, STAC URLs, JSON and PNG bodies.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated to verify TiTiler-pgSTAC mosaic registration, caching,
 *     single-flight deduplication, 404 re-registration, asset_as_band=true,
 *     redirect/content-type/size proxy hardening, upstream status probing,
 *     EarthEngineProvider degraded mapping, and opt-in live Planetary Computer check.
 *   - 2026-12-29: Updated from static GEE URL characterization tests to validate
 *     open STAC/COG URL generation, unified readiness, SSRF allowlisting,
 *     upstream timeouts/errors, and EarthEngineProvider path alignment.
 *
 * AI AGENT NOTES:
 *   - These routes are public by contract: never add an auth guard.
 *   - Keep default CI unit tests deterministic and offline; only run live
 *     Planetary Computer probes when LIVE_PLANETARY_COMPUTER_TEST=1.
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
  type EarthEngineStatusHandlerOptions,
  type EarthEngineTileHandlerOptions,
} from './earthEngineRoutes.ts';
import {
  createOpenStacMosaicRegistry,
  defaultOpenStacMosaicRegistry,
  type OpenStacMosaicRegistry,
} from '../openStacMosaicRegistry.ts';
import { EarthEngineProvider } from '../../services/geospatialProviders/EarthEngineProvider.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp(options?: {
  statusOptions?: EarthEngineStatusHandlerOptions;
  tileOptions?: EarthEngineTileHandlerOptions;
  registry?: OpenStacMosaicRegistry;
}) {
  const registry = options?.registry ?? createOpenStacMosaicRegistry();
  const app = express();
  app.get(
    '/api/earth-engine/status',
    createEarthEngineStatusHandler({ registry, ...options?.statusOptions }),
  );
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler({ registry, ...options?.tileOptions }),
  );
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(options?: {
  statusOptions?: EarthEngineStatusHandlerOptions;
  tileOptions?: EarthEngineTileHandlerOptions;
  registry?: OpenStacMosaicRegistry;
}) {
  server?.close();
  const srv = http.createServer(mountApp(options));
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function client(path: string, init?: RequestInit) {
  return realFetch(`${baseUrl}${path}`, init);
}

interface StubCall {
  url: string;
  init?: RequestInit;
}

interface StubOptions {
  registerSearchId?: string | ((callIndex: number, body: unknown) => string);
  registerStatus?: number;
  registerThrowError?: Error;
  registerDelayMs?: number;
  tileStatus?: number | ((callIndex: number, url: string) => number);
  tileContentType?: string | null;
  tileContentLength?: string | null;
  tileBytes?: number[];
  tileChunks?: Uint8Array[];
  tileThrowError?: Error;
}

function makeStreamBody(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

/**
 * Stub outbound fetches for both POST /mosaic/register and GET /mosaic/{searchid}/tiles/*.
 * Records all calls with URL and RequestInit so tests can assert redirect: 'manual',
 * payload structure, caching, and retry behavior.
 */
function stubHandlerFetch(opts: StubOptions = {}) {
  const calls: StubCall[] = [];
  let registerCount = 0;
  let tileCount = 0;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
    calls.push({ url: urlStr, init });

    if (urlStr.endsWith('/mosaic/register')) {
      registerCount += 1;
      if (opts.registerDelayMs) {
        await new Promise((r) => setTimeout(r, opts.registerDelayMs));
      }
      if (opts.registerThrowError) {
        throw opts.registerThrowError;
      }
      const status = opts.registerStatus ?? 200;
      const parsedBody =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      const searchId =
        typeof opts.registerSearchId === 'function'
          ? opts.registerSearchId(registerCount, parsedBody)
          : (opts.registerSearchId ?? `pc1.1798696926.test${registerCount}`);
      const headers = new Headers({ 'content-type': 'application/json' });
      return {
        ok: status >= 200 && status < 300,
        status,
        type: 'basic',
        headers,
        body: null,
        json: async () => ({ searchid: searchId }),
      };
    }

    tileCount += 1;
    if (opts.tileThrowError) {
      throw opts.tileThrowError;
    }
    const status =
      typeof opts.tileStatus === 'function'
        ? opts.tileStatus(tileCount, urlStr)
        : (opts.tileStatus ?? 200);
    const headers = new Headers();
    const contentType =
      opts.tileContentType === undefined ? 'image/png' : opts.tileContentType;
    if (contentType !== null) {
      headers.set('content-type', contentType);
    }
    if (opts.tileContentLength !== undefined && opts.tileContentLength !== null) {
      headers.set('content-length', opts.tileContentLength);
    }
    const bytes = new Uint8Array(opts.tileBytes ?? [137, 80, 78, 71]);
    const chunks = opts.tileChunks ?? [bytes];

    return {
      ok: status >= 200 && status < 300,
      status,
      type: 'basic',
      headers,
      body: makeStreamBody(chunks),
      arrayBuffer: async () => bytes.buffer,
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
  defaultOpenStacMosaicRegistry.clear();
  server?.close();
  server = undefined;
  restoreEnv();
});

// ---------------------------------------------------------------------------
// Unified Readiness & Upstream Probing
// ---------------------------------------------------------------------------

test('status probes upstream mosaic registration and shares cached searchid with tiles', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({
    registerSearchId: 'pc1.1798696926.shared01',
    tileBytes: [137, 80, 78, 71],
  });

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

  // Second status call within TTL reuses cached probe (still 1 register call total).
  const statusRes2 = await client('/api/earth-engine/status');
  assert.equal(statusRes2.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://planetarycomputer.microsoft.com/api/data/v1/mosaic/register');
  assert.equal(calls[0].init?.redirect, 'manual');

  // Tile request for sentinel2-ndvi reuses the searchid warmed by the status probe.
  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 200);
  assert.equal(calls.length, 2);
  const tileUrl = new URL(calls[1].url);
  assert.equal(
    tileUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.shared01/tiles/WebMercatorQuad/12/2000/1300@1x.png',
  );
  assert.equal(tileUrl.searchParams.get('asset_as_band'), 'true');
  assert.equal(calls[1].init?.redirect, 'manual');
});

test('status reports degraded with short-TTL caching when upstream mosaic registration fails and recovers after TTL', async () => {
  clearEnv();
  let fakeNow = 1_000_000;
  const registry = createOpenStacMosaicRegistry({
    probeCacheTtlMs: 5_000,
    now: () => fakeNow,
  });
  await start({ registry, statusOptions: { probeCacheTtlMs: 5_000 } });

  const failCalls = stubHandlerFetch({ registerStatus: 503 });
  const degradedRes = await client('/api/earth-engine/status');
  assert.equal(degradedRes.status, 200);
  const degradedBody = (await degradedRes.json()) as {
    configured: boolean;
    status: string;
    message: string;
  };
  assert.equal(degradedBody.configured, false);
  assert.equal(degradedBody.status, 'degraded');
  assert.match(degradedBody.message, /degraded/i);
  assert.equal(failCalls.length, 1);

  // Within TTL window, cached degraded result is returned without re-probing.
  fakeNow += 2_000;
  const cachedDegraded = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(cachedDegraded.status, 'degraded');
  assert.equal(failCalls.length, 1);

  // After TTL expires and upstream recovers, status returns configured.
  fakeNow += 4_000;
  const recoverCalls = stubHandlerFetch({ registerSearchId: 'pc1.1798696926.recovered' });
  const recoveredBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(recoveredBody.configured, true);
  assert.equal(recoveredBody.status, 'configured');
  assert.equal(recoverCalls.length, 1);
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
// Mosaic Registration, Caching, Single-Flight & 404 Re-registration
// ---------------------------------------------------------------------------

test('tiles registers and caches mosaic IDs for all four layers and historical years', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({
    registerSearchId: (idx) => `pc1.1798696926.layer${idx}`,
    tileBytes: [137, 80, 78, 71, 13, 10],
  });

  // 1. Historical 4-digit year (MapPage.tsx historical slider contract)
  const yearRes = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(yearRes.status, 200);
  assert.equal(calls[0].url, 'https://planetarycomputer.microsoft.com/api/data/v1/mosaic/register');
  assert.equal(calls[0].init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    collections: ['landsat-c2-l2'],
    datetime: '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z',
  });
  const yearUrl = new URL(calls[1].url);
  assert.equal(yearUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(
    yearUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer1/tiles/WebMercatorQuad/12/2000/1300@1x.png',
  );
  assert.equal(yearUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(yearUrl.searchParams.get('datetime'), '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z');
  assert.ok(calls[1].init?.signal, 'upstream fetch must pass an abort/timeout signal');
  assert.equal(calls[1].init?.redirect, 'manual');

  // 2. Repeated request for 2021 reuses cached searchid (no second /mosaic/register call)
  const yearRes2 = await client('/api/earth-engine/tiles/2021/12/2001/1300');
  assert.equal(yearRes2.status, 200);
  assert.equal(calls.length, 3);
  assert.equal(
    new URL(calls[2].url).pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer1/tiles/WebMercatorQuad/12/2001/1300@1x.png',
  );

  // 3. Bare landsat-annual defaults to 2024
  await client('/api/earth-engine/tiles/landsat-annual/12/1/1');
  assert.deepEqual(JSON.parse(String(calls[3].init?.body)), {
    collections: ['landsat-c2-l2'],
    datetime: '2024-01-01T00:00:00Z/2024-12-31T23:59:59Z',
  });
  const annualUrl = new URL(calls[4].url);
  assert.equal(
    annualUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer2/tiles/WebMercatorQuad/12/1/1@1x.png',
  );

  // 4. Sentinel-2 NDVI includes asset_as_band=true
  await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  assert.deepEqual(JSON.parse(String(calls[5].init?.body)), {
    collections: ['sentinel-2-l2a'],
  });
  const ndviUrl = new URL(calls[6].url);
  assert.equal(
    ndviUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer3/tiles/WebMercatorQuad/14/3/4@1x.png',
  );
  assert.equal(ndviUrl.searchParams.get('collection'), 'sentinel-2-l2a');
  assert.equal(ndviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(ndviUrl.searchParams.get('asset_as_band'), 'true');
  assert.deepEqual(ndviUrl.searchParams.getAll('assets'), ['B08', 'B04']);

  // 5. Land cover (ESA WorldCover via dynamic-world-landcover)
  await client('/api/earth-engine/tiles/dynamic-world-landcover/11/100/200');
  assert.deepEqual(JSON.parse(String(calls[7].init?.body)), {
    collections: ['esa-worldcover'],
  });
  const lcUrl = new URL(calls[8].url);
  assert.equal(
    lcUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer4/tiles/WebMercatorQuad/11/100/200@1x.png',
  );
  assert.deepEqual(lcUrl.searchParams.getAll('assets'), ['map']);

  // 6. Elevation (Copernicus DEM GLO-30 via srtm-elevation)
  await client('/api/earth-engine/tiles/srtm-elevation/10/50/60');
  assert.deepEqual(JSON.parse(String(calls[9].init?.body)), {
    collections: ['cop-dem-glo-30'],
  });
  const demUrl = new URL(calls[10].url);
  assert.equal(
    demUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798696926.layer5/tiles/WebMercatorQuad/10/50/60@1x.png',
  );
  assert.deepEqual(demUrl.searchParams.getAll('assets'), ['data']);
});

test('concurrent tile requests share a single in-flight mosaic registration call', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({
    registerDelayMs: 30,
    registerSearchId: (idx) => `pc1.1798696926.flight${idx}`,
  });

  const responses = await Promise.all([
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458'),
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2258/2458'),
    client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2459'),
  ]);

  for (const res of responses) {
    assert.equal(res.status, 200);
  }
  const registerCalls = calls.filter((c) => c.url.endsWith('/mosaic/register'));
  const tileCalls = calls.filter((c) => c.url.includes('/tiles/WebMercatorQuad/'));
  assert.equal(registerCalls.length, 1, 'concurrent tile requests must deduplicate mosaic registration');
  assert.equal(tileCalls.length, 3);
  for (const call of tileCalls) {
    assert.match(call.url, /\/mosaic\/pc1\.1798696926\.flight1\/tiles\/WebMercatorQuad\//);
  }
});

test('expired mosaic search ID returning HTTP 404 invalidates cache, re-registers once, and returns 200', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({
    registerSearchId: (idx) => `pc1.1798696926.v${idx}`,
    tileStatus: (tileIdx) => (tileIdx === 1 ? 404 : 200),
    tileBytes: [137, 80, 78, 71, 42],
  });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(res.status, 200);
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [137, 80, 78, 71, 42]);

  const registerCalls = calls.filter((c) => c.url.endsWith('/mosaic/register'));
  const tileCalls = calls.filter((c) => c.url.includes('/tiles/WebMercatorQuad/'));
  assert.equal(registerCalls.length, 2, 'must re-register once after 404');
  assert.equal(tileCalls.length, 2, 'must retry tile fetch once with refreshed searchid');
  assert.match(tileCalls[0].url, /\/mosaic\/pc1\.1798696926\.v1\/tiles\//);
  assert.match(tileCalls[1].url, /\/mosaic\/pc1\.1798696926\.v2\/tiles\//);
});

// ---------------------------------------------------------------------------
// Proxy Hardening (Redirects, Content-Type, Byte Cap, Errors)
// ---------------------------------------------------------------------------

test('tiles returns the upstream bytes as image/png with caching headers', async () => {
  clearEnv();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubHandlerFetch({ tileBytes: png });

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

test('tiles rejects 3xx redirects with HTTP 502 and Cache-Control: no-store', async () => {
  clearEnv();
  await start();

  // 1. Tile fetch returns 302 redirect
  const tileRedirectCalls = stubHandlerFetch({ tileStatus: 302 });
  const tileRedirectRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(tileRedirectRes.status, 502);
  assert.equal(tileRedirectRes.headers.get('cache-control'), 'no-store');
  assert.equal(tileRedirectCalls[1].init?.redirect, 'manual');

  // 2. Mosaic registration returns 307 redirect
  const regRedirectCalls = stubHandlerFetch({ registerStatus: 307 });
  const regRedirectRes = await client('/api/earth-engine/tiles/srtm-elevation/12/1/1');
  assert.equal(regRedirectRes.status, 502);
  assert.equal(regRedirectRes.headers.get('cache-control'), 'no-store');
  assert.equal(regRedirectCalls[0].init?.redirect, 'manual');
});

test('tiles rejects non-image Content-Type payloads with HTTP 502 and Cache-Control: no-store', async () => {
  clearEnv();
  await start();

  for (const badType of ['text/html; charset=utf-8', 'application/json', null]) {
    stubHandlerFetch({ tileContentType: badType });
    const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
    assert.equal(res.status, 502, `expected 502 for content-type ${String(badType)}`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

test('tiles aborts payloads exceeding maxTileBytes (via Content-Length or streamed chunks) with HTTP 502', async () => {
  clearEnv();
  await start({ tileOptions: { maxTileBytes: 16 } });

  // 1. Declared Content-Length exceeds cap
  stubHandlerFetch({
    tileContentLength: '1024',
    tileBytes: [137, 80, 78, 71],
  });
  const headerCapRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(headerCapRes.status, 502);
  assert.equal(headerCapRes.headers.get('cache-control'), 'no-store');

  // 2. Streamed chunks without Content-Length exceed cap
  stubHandlerFetch({
    tileContentLength: null,
    tileChunks: [new Uint8Array(10), new Uint8Array(10)],
  });
  const streamCapRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/2');
  assert.equal(streamCapRes.status, 502);
  assert.equal(streamCapRes.headers.get('cache-control'), 'no-store');

  // 3. Payload exactly at limit succeeds
  stubHandlerFetch({
    tileContentLength: null,
    tileChunks: [new Uint8Array(8), new Uint8Array(8)],
  });
  const okRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/3');
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.arrayBuffer()).byteLength, 16);
});

test('tiles maps persistent upstream HTTP failures to 502/503 with no-store cache header', async () => {
  clearEnv();
  await start();

  // Persistent 404 after single retry returns 502
  stubHandlerFetch({ tileStatus: 404 });
  const notFoundRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(notFoundRes.status, 502);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await notFoundRes.json(), {
    error: 'Open STAC tile provider returned HTTP 404',
    code: 'UPSTREAM_ERROR',
  });

  stubHandlerFetch({ tileStatus: 503 });
  const unavailableRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(unavailableRes.status, 503);
  assert.equal(unavailableRes.headers.get('cache-control'), 'no-store');
});

test('tiles returns 503 when upstream tile renderer is unreachable or times out', async () => {
  clearEnv();
  await start();

  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  stubHandlerFetch({ tileThrowError: timeoutErr });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { error: string; code: string };
  assert.equal(body.code, 'UPSTREAM_UNREACHABLE');
  assert.match(body.error, /timed out/i);
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearEnv();

  const registry = createOpenStacMosaicRegistry();
  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler({ registry }));
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const calls = stubHandlerFetch({ registerSearchId: 'pc1.1798696926.alias01' });
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/sentinel2-ndvi/9/8/7`,
    );
    assert.equal(res.status, 200);
    const fetched = new URL(calls[1].url);
    assert.equal(
      fetched.pathname,
      '/api/data/v1/mosaic/pc1.1798696926.alias01/tiles/WebMercatorQuad/9/8/7@1x.png',
    );
    assert.equal(fetched.searchParams.get('collection'), 'sentinel-2-l2a');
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
// EarthEngineProvider Health & Path Alignment
// ---------------------------------------------------------------------------

test('EarthEngineProvider.checkHealth maps server degraded status to degraded and marks layers unavailable', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      configured: false,
      status: 'degraded',
      message: 'Open STAC tile service degraded: upstream unreachable.',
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
// Opt-in Live Microsoft Planetary Computer Contract Check
// Run with: LIVE_PLANETARY_COMPUTER_TEST=1 npx tsx --test src/server/routes/earthEngineRoutes.test.ts
// ---------------------------------------------------------------------------

test(
  'live Planetary Computer contract: all four layers return HTTP 200 image/png at 12/2257/2458',
  { skip: process.env.LIVE_PLANETARY_COMPUTER_TEST !== '1' },
  async () => {
    clearEnv();
    await start({
      tileOptions: { timeoutMs: 25_000, fetchImpl: realFetch },
      statusOptions: { timeoutMs: 25_000, fetchImpl: realFetch },
    });

    const statusRes = await client('/api/earth-engine/status');
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { configured: boolean; status: string };
    assert.equal(statusBody.configured, true);
    assert.equal(statusBody.status, 'configured');

    const layers = [
      'sentinel2-ndvi',
      'dynamic-world-landcover',
      'srtm-elevation',
      'landsat-annual-2024',
    ];
    for (const layer of layers) {
      const res = await client(`/api/earth-engine/tiles/${layer}/12/2257/2458`);
      assert.equal(res.status, 200, `expected HTTP 200 for live layer ${layer}`);
      assert.equal(res.headers.get('content-type'), 'image/png', `expected image/png for ${layer}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      assert.ok(bytes.byteLength > 100, `expected non-empty PNG bytes for ${layer}, got ${bytes.byteLength}`);
      // PNG magic bytes: 89 50 4E 47
      assert.deepEqual([...bytes.slice(0, 4)], [137, 80, 78, 71], `expected PNG signature for ${layer}`);
    }
  },
);
