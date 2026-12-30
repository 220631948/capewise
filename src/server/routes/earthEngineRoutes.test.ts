/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for the public /api/earth-engine/* family
 *   backed by the stateless STAC item-search tile adapter
 *   (src/server/stacTileAdapter.ts, src/server/routes/earthEngineRoutes.ts)
 *   and EarthEngineProvider health/path alignment.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/earth-engine/status probes both STAC search and tile renderer
 *     endpoints and reports degraded when either fails
 *   - Assert disabling or configuring a non-allowlisted host fails closed with
 *     503 and 0 outbound fetches (and never leaks raw env values)
 *   - Assert the catalog serves all four open STAC datasets with honest attribution
 *   - Assert stateless STAC item search, coarse spatial cell caching, low-cloud
 *     selection, and item-tile URL generation for Planetary Computer and generic
 *     allowlisted TiTiler backends (including asset_as_band=true for NDVI)
 *   - Assert proxy egress guards: redirect: 'manual', 3xx rejection as HTTP 502,
 *     image/* Content-Type validation, and bounded chunked payload cap
 *   - Assert invalid/unsupported/traversal parameters fail closed with 400 and
 *     0 outbound fetches
 *   - Assert EarthEngineProvider propagates degraded health and keeps
 *     discoverLayers() and getTileUrlTemplate() aligned
 *   - Provide an opt-in live STAC probe test gated behind RUN_LIVE_STAC_PROBES=1
 *
 * ARCHITECTURE ROLE:
 *   Offline deterministic node:test suite for the open STAC raster tile proxy.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts
 *   - ../stacTileAdapter.ts
 *   - ../../services/geospatialProviders/EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests issued with realFetch against an Express app mounting
 *   the three route handlers; upstream STAC search and tile fetches hit
 *   injected/stubbed fetch handlers.
 *   Output: Verified status codes, headers, STAC search payloads, item-tile
 *   URLs, JSON and PNG bodies.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated for stateless STAC item-search tile adapter,
 *     Planetary Computer /item/tiles and generic TiTiler /stac/tiles modes,
 *     proxy egress hardening (redirects, content-type, byte cap), cached
 *     health probing with degraded propagation, and opt-in live probes.
 *
 * AI AGENT NOTES:
 *   - These routes are public by contract: never add an auth guard.
 *   - Keep CI unit tests deterministic and offline; only execute live network
 *     probes when RUN_LIVE_STAC_PROBES=1.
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
import { tileCoordsToBbox } from '../stacTileAdapter.ts';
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

interface MockSearchFeature {
  id: string;
  collection: string;
  properties?: Record<string, unknown>;
  links?: Array<{ rel: string; href: string }>;
  assets?: Record<string, { href: string }>;
}

interface StubStacOptions {
  searchStatus?: number;
  searchError?: Error;
  searchFeaturesByCollection?: Record<string, MockSearchFeature[]>;
  tileStatus?: number;
  tileContentType?: string;
  tileBytes?: number[];
  tileChunks?: Uint8Array[];
  tileContentLength?: string;
  tileError?: Error;
}

function makeDefaultFeature(collection: string, stacOrigin = 'https://planetarycomputer.microsoft.com/api/stac/v1'): MockSearchFeature {
  const idMap: Record<string, string> = {
    'sentinel-2-l2a': 'S2B_MSIL2A_20261225T082259_R121_T34HBH_20261225T124128',
    'esa-worldcover': 'ESA_WorldCover_10m_2021_v200_S36E018',
    'cop-dem-glo-30': 'Copernicus_DSM_COG_10_S34_00_E018_00_DEM',
    'landsat-c2-l2': 'LC08_L2SP_175083_20241114_02_T1',
  };
  const id = idMap[collection] ?? `ITEM_${collection}`;
  return {
    id,
    collection,
    properties: { 'eo:cloud_cover': 1.2 },
    links: [{ rel: 'self', href: `${stacOrigin}/collections/${collection}/items/${id}` }],
    assets: { data: { href: `https://planetarycomputer.microsoft.com/assets/${id}.tif` } },
  };
}

/**
 * Stub outbound STAC /search POSTs and TiTiler item-tile GETs.
 * Records every call with URL, method, redirect mode, and parsed body.
 */
function stubStacAndTileFetch(opts: StubStacOptions = {}) {
  const calls: Array<{ url: string; init?: RequestInit; body?: Record<string, unknown> }> = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
    const parsedBody =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url: urlStr, init, body: parsedBody });

    const isSearch = urlStr.endsWith('/search');
    if (isSearch) {
      if (opts.searchError) {
        throw opts.searchError;
      }
      const status = opts.searchStatus ?? 200;
      const collection = Array.isArray(parsedBody?.collections)
        ? String(parsedBody.collections[0])
        : 'sentinel-2-l2a';
      const stacBase = urlStr.replace(/\/search$/, '');
      const features =
        opts.searchFeaturesByCollection?.[collection] ?? [makeDefaultFeature(collection, stacBase)];
      return new globalThis.Response(JSON.stringify({ type: 'FeatureCollection', features }), {
        status,
        headers: { 'Content-Type': 'application/geo+json' },
      });
    }

    if (opts.tileError) {
      throw opts.tileError;
    }

    const status = opts.tileStatus ?? 200;
    const headers: Record<string, string> = {};
    if (opts.tileContentType !== '') {
      headers['Content-Type'] = opts.tileContentType ?? 'image/png';
    }
    if (opts.tileContentLength) {
      headers['Content-Length'] = opts.tileContentLength;
    }

    if (status >= 300 && status < 400) {
      headers.Location = 'https://evil.example.com/internal-redirect';
      return new globalThis.Response(null, { status, headers });
    }

    if (opts.tileChunks) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of opts.tileChunks!) {
            controller.enqueue(chunk);
          }
          controller.close();
        },
      });
      return new globalThis.Response(stream, { status, headers });
    }

    return new globalThis.Response(
      new Uint8Array(opts.tileBytes ?? [137, 80, 78, 71]),
      { status, headers },
    );
  }) as unknown as typeof fetch;

  return calls;
}

const savedEnv = {
  GOOGLE_EARTH_ENGINE_API: process.env.GOOGLE_EARTH_ENGINE_API,
  EE_SERVICE_ACCOUNT: process.env.EE_SERVICE_ACCOUNT,
  OPEN_STAC_TILE_PROVIDER_URL: process.env.OPEN_STAC_TILE_PROVIDER_URL,
  OPEN_STAC_API_URL: process.env.OPEN_STAC_API_URL,
  OPEN_STAC_TILES_DISABLED: process.env.OPEN_STAC_TILES_DISABLED,
};

function clearEnv() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  delete process.env.OPEN_STAC_TILE_PROVIDER_URL;
  delete process.env.OPEN_STAC_API_URL;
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
// Unified Readiness & Probed Health Status
// ---------------------------------------------------------------------------

test('status probes STAC search + tile renderer and reports ready out of the box without GEE credentials', async () => {
  clearEnv();
  await start();
  const calls = stubStacAndTileFetch({ tileBytes: [137, 80, 78, 71] });

  const statusRes = await client('/api/earth-engine/status');
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as {
    configured: boolean;
    status: string;
    provider: string;
    providerHost: string;
    stacApiHost: string;
    supportedLayers: string[];
    health: { stacReachable: boolean; tileRendererReachable: boolean };
  };
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.status, 'configured');
  assert.equal(statusBody.provider, 'open-stac-cog');
  assert.equal(statusBody.providerHost, 'planetarycomputer.microsoft.com');
  assert.equal(statusBody.stacApiHost, 'planetarycomputer.microsoft.com');
  assert.equal(statusBody.health.stacReachable, true);
  assert.equal(statusBody.health.tileRendererReachable, true);
  assert.deepEqual(statusBody.supportedLayers, [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);
  assert.equal(calls.length, 2, 'status probe must check both STAC /search and tile renderer');
  assert.equal(calls[0].init?.redirect, 'manual');
  assert.equal(calls[1].init?.redirect, 'manual');

  // Second /status call hits cached health probe (0 additional outbound fetches)
  const cachedStatusRes = await client('/api/earth-engine/status');
  assert.equal(cachedStatusRes.status, 200);
  assert.equal(calls.length, 2, 'subsequent /status call must reuse cached health probe');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(tileRes.status, 200);
  assert.equal(calls.length, 4, 'tile request performs STAC search + item-tile GET');
});

test('status reports degraded when STAC catalog search or tile renderer probe fails', async () => {
  clearEnv();

  // Case 1: STAC search returns 503
  await start();
  stubStacAndTileFetch({ searchStatus: 503 });
  const stacFailBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
    health: { stacReachable: boolean; tileRendererReachable: boolean };
  };
  assert.equal(stacFailBody.configured, false);
  assert.equal(stacFailBody.status, 'degraded');
  assert.equal(stacFailBody.health.stacReachable, false);
  assert.equal(stacFailBody.health.tileRendererReachable, false);

  // Case 2: STAC search succeeds, but tile renderer returns 404
  await start();
  stubStacAndTileFetch({ tileStatus: 404 });
  const tileFailBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
    health: { stacReachable: boolean; tileRendererReachable: boolean };
  };
  assert.equal(tileFailBody.configured, false);
  assert.equal(tileFailBody.status, 'degraded');
  assert.equal(tileFailBody.health.stacReachable, true);
  assert.equal(tileFailBody.health.tileRendererReachable, false);

  // Case 3: Tile renderer returns non-image content-type
  await start();
  stubStacAndTileFetch({ tileStatus: 200, tileContentType: 'text/html' });
  const badCtBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(badCtBody.configured, false);
  assert.equal(badCtBody.status, 'degraded');
});

test('status and tiles both report disabled and make 0 outbound fetches when OPEN_STAC_TILES_DISABLED=true', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  await start();
  const calls = stubStacAndTileFetch();

  const statusBody = (await (await client('/api/earth-engine/status')).json()) as {
    configured: boolean;
    status: string;
  };
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.status, 'disabled');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(tileRes.status, 503);
  assert.equal(tileRes.headers.get('cache-control'), 'no-store');
  const tileBody = (await tileRes.json()) as { configured: boolean; status: string };
  assert.equal(tileBody.configured, false);
  assert.equal(tileBody.status, 'disabled');
  assert.equal(calls.length, 0);
});

test('status and tiles fail closed when OPEN_STAC_TILE_PROVIDER_URL or OPEN_STAC_API_URL points to a non-allowlisted host', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_PROVIDER_URL = 'https://evil-internal-host.local/secret-token-123';
  await start();
  const calls = stubStacAndTileFetch();

  const statusRaw = await (await client('/api/earth-engine/status')).text();
  assert.ok(!statusRaw.includes('secret-token-123'), 'status must never leak raw env values');
  const statusBody = JSON.parse(statusRaw) as { configured: boolean; status: string };
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.status, 'unconfigured');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(tileRes.status, 503);
  assert.equal(calls.length, 0, 'non-allowlisted provider URL must never be fetched');

  // Non-allowlisted OPEN_STAC_API_URL also fails closed
  clearEnv();
  process.env.OPEN_STAC_API_URL = 'https://evil-stac.local/stac-secret-456';
  const apiStatusRaw = await (await client('/api/earth-engine/status')).text();
  assert.ok(!apiStatusRaw.includes('stac-secret-456'));
  assert.equal(JSON.parse(apiStatusRaw).status, 'unconfigured');
  assert.equal(calls.length, 0);
});

test('status never leaks legacy GEE credential values if set in env', async () => {
  clearEnv();
  process.env.GOOGLE_EARTH_ENGINE_API = 'EE-API-SECRET-abcdef123456';
  process.env.EE_SERVICE_ACCOUNT = 'service@project.iam.gserviceaccount.com';
  await start();
  stubStacAndTileFetch();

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
// Stateless STAC Item-Search, Caching & Item-Tile URL Generation
// ---------------------------------------------------------------------------

test('tiles resolves lowest-cloud STAC items and builds Planetary Computer item-tile URLs for all layers and historical years', async () => {
  clearEnv();
  await start();
  const calls = stubStacAndTileFetch({
    tileBytes: [137, 80, 78, 71, 13, 10],
    searchFeaturesByCollection: {
      'sentinel-2-l2a': [
        {
          id: 'S2A_CLOUDY_ITEM',
          collection: 'sentinel-2-l2a',
          properties: { 'eo:cloud_cover': 15.5 },
        },
        {
          id: 'S2B_CLEAREST_ITEM',
          collection: 'sentinel-2-l2a',
          properties: { 'eo:cloud_cover': 0 },
        },
      ],
    },
  });

  // 1. Historical 4-digit year (MapPage.tsx historical slider contract)
  const yearRes = await client('/api/earth-engine/tiles/2021/12/2257/2458');
  assert.equal(yearRes.status, 200);
  assert.equal(calls[0].url, 'https://planetarycomputer.microsoft.com/api/stac/v1/search');
  assert.deepEqual(calls[0].body?.collections, ['landsat-c2-l2']);
  assert.equal(calls[0].body?.datetime, '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z');
  assert.deepEqual(calls[0].body?.bbox, tileCoordsToBbox(12, 2257, 2458));

  const yearTileUrl = new URL(calls[1].url);
  assert.equal(yearTileUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(
    yearTileUrl.pathname,
    '/api/data/v1/item/tiles/WebMercatorQuad/12/2257/2458@1x.png',
  );
  assert.equal(yearTileUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(yearTileUrl.searchParams.get('item'), 'LC08_L2SP_175083_20241114_02_T1');
  assert.equal(calls[1].init?.redirect, 'manual');
  assert.ok(calls[1].init?.signal, 'upstream fetch must pass an abort/timeout signal');

  // 2. Sentinel-2 NDVI selects lowest-cloud item (0%) and appends asset_as_band=true
  await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  const ndviTileUrl = new URL(calls[3].url);
  assert.equal(ndviTileUrl.pathname, '/api/data/v1/item/tiles/WebMercatorQuad/12/2257/2458@1x.png');
  assert.equal(ndviTileUrl.searchParams.get('collection'), 'sentinel-2-l2a');
  assert.equal(ndviTileUrl.searchParams.get('item'), 'S2B_CLEAREST_ITEM');
  assert.equal(ndviTileUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(ndviTileUrl.searchParams.get('asset_as_band'), 'true');
  assert.deepEqual(ndviTileUrl.searchParams.getAll('assets'), ['B08', 'B04']);

  // 3. Adjacent tile in same coarse cell reuses cached STAC search item (no extra /search call!)
  const callsBeforeCacheHit = calls.length;
  const cachedTileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2258/2458');
  assert.equal(cachedTileRes.status, 200);
  assert.equal(
    calls.length,
    callsBeforeCacheHit + 1,
    'neighbouring tile in same coarse cell must reuse cached STAC search result',
  );
  const cachedTileUrl = new URL(calls[calls.length - 1].url);
  assert.equal(cachedTileUrl.searchParams.get('item'), 'S2B_CLEAREST_ITEM');

  // 4. Land cover (ESA WorldCover)
  await client('/api/earth-engine/tiles/dynamic-world-landcover/12/2257/2458');
  const lcTileUrl = new URL(calls[calls.length - 1].url);
  assert.equal(lcTileUrl.searchParams.get('collection'), 'esa-worldcover');
  assert.equal(lcTileUrl.searchParams.get('item'), 'ESA_WorldCover_10m_2021_v200_S36E018');
  assert.deepEqual(lcTileUrl.searchParams.getAll('assets'), ['map']);

  // 5. Elevation (Copernicus DEM GLO-30)
  await client('/api/earth-engine/tiles/srtm-elevation/12/2257/2458');
  const demTileUrl = new URL(calls[calls.length - 1].url);
  assert.equal(demTileUrl.searchParams.get('collection'), 'cop-dem-glo-30');
  assert.equal(demTileUrl.searchParams.get('item'), 'Copernicus_DSM_COG_10_S34_00_E018_00_DEM');
  assert.deepEqual(demTileUrl.searchParams.getAll('assets'), ['data']);
});

test('tiles supports generic allowlisted TiTiler backend (titiler.xyz) with /stac/tiles?url=...', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_PROVIDER_URL = 'https://titiler.xyz';
  process.env.OPEN_STAC_API_URL = 'https://earth-search.aws.element84.com/v1';
  await start();
  const calls = stubStacAndTileFetch({ tileBytes: [137, 80, 78, 71] });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://earth-search.aws.element84.com/v1/search');

  const tileUrl = new URL(calls[1].url);
  assert.equal(tileUrl.origin, 'https://titiler.xyz');
  assert.equal(tileUrl.pathname, '/stac/tiles/WebMercatorQuad/12/2257/2458@1x.png');
  assert.equal(
    tileUrl.searchParams.get('url'),
    'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2B_MSIL2A_20261225T082259_R121_T34HBH_20261225T124128',
  );
  assert.equal(tileUrl.searchParams.get('asset_as_band'), 'true');
  assert.equal(tileUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
});

test('tiles returns the upstream bytes as image/png with caching headers', async () => {
  clearEnv();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubStacAndTileFetch({ tileBytes: png });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.deepEqual(
    [...new Uint8Array(await res.arrayBuffer())],
    png,
    'tile bytes must pass through unaltered',
  );
});

// ---------------------------------------------------------------------------
// Proxy Egress Hardening (Redirects, Content-Type, Byte Cap, Errors)
// ---------------------------------------------------------------------------

test('tiles blocks 3xx redirects, non-image Content-Type, and oversized chunked payloads with HTTP 502 and no-store', async () => {
  clearEnv();

  // 1. 3xx redirect from tile renderer -> 502 UPSTREAM_REDIRECT_BLOCKED
  await start();
  stubStacAndTileFetch({ tileStatus: 302 });
  const redirectRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(redirectRes.status, 502);
  assert.equal(redirectRes.headers.get('cache-control'), 'no-store');
  assert.equal((await redirectRes.json() as { code: string }).code, 'UPSTREAM_REDIRECT_BLOCKED');

  // 2. 3xx redirect from STAC /search -> 502 UPSTREAM_REDIRECT_BLOCKED
  await start();
  stubStacAndTileFetch({ searchStatus: 301 });
  const searchRedirectRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(searchRedirectRes.status, 502);
  assert.equal(searchRedirectRes.headers.get('cache-control'), 'no-store');
  assert.equal((await searchRedirectRes.json() as { code: string }).code, 'UPSTREAM_REDIRECT_BLOCKED');

  // 3. Non-image Content-Type -> 502 UPSTREAM_INVALID_CONTENT_TYPE
  await start();
  stubStacAndTileFetch({ tileStatus: 200, tileContentType: 'application/json' });
  const nonImageRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(nonImageRes.status, 502);
  assert.equal(nonImageRes.headers.get('cache-control'), 'no-store');
  assert.equal((await nonImageRes.json() as { code: string }).code, 'UPSTREAM_INVALID_CONTENT_TYPE');

  // 4. Chunked payload exceeding maxTileBytes -> 502 UPSTREAM_PAYLOAD_TOO_LARGE
  await start({ maxTileBytes: 1024 });
  stubStacAndTileFetch({
    tileStatus: 200,
    tileContentType: 'image/png',
    tileChunks: [new Uint8Array(600), new Uint8Array(600)],
  });
  const oversizedRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(oversizedRes.status, 502);
  assert.equal(oversizedRes.headers.get('cache-control'), 'no-store');
  assert.equal((await oversizedRes.json() as { code: string }).code, 'UPSTREAM_PAYLOAD_TOO_LARGE');
});

test('tiles maps upstream HTTP failures to 502/503 with no-store cache header', async () => {
  clearEnv();
  await start();

  stubStacAndTileFetch({ tileStatus: 404 });
  const notFoundRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(notFoundRes.status, 502);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await notFoundRes.json(), {
    error: 'Open STAC tile provider returned HTTP 404',
    code: 'UPSTREAM_ERROR',
  });

  stubStacAndTileFetch({ tileStatus: 503 });
  const unavailableRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
  assert.equal(unavailableRes.status, 503);
  assert.equal(unavailableRes.headers.get('cache-control'), 'no-store');
});

test('tiles returns 503 when upstream tile renderer is unreachable or times out', async () => {
  clearEnv();
  await start();

  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  stubStacAndTileFetch({ tileError: timeoutErr });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2257/2458');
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
    const calls = stubStacAndTileFetch();
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/sentinel2-ndvi/9/8/7`,
    );
    assert.equal(res.status, 200);
    const fetched = new URL(calls[1].url);
    assert.equal(fetched.pathname, '/api/data/v1/item/tiles/WebMercatorQuad/9/8/7@1x.png');
    assert.equal(fetched.searchParams.get('collection'), 'sentinel-2-l2a');
    assert.equal(fetched.searchParams.get('asset_as_band'), 'true');
  } finally {
    srv.close();
  }
});

test('all three earth-engine routes stay public and demand no authentication', async () => {
  clearEnv();
  await start();
  stubStacAndTileFetch();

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
  const calls = stubStacAndTileFetch();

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
// EarthEngineProvider Health Propagation & Path Alignment
// ---------------------------------------------------------------------------

test('EarthEngineProvider.checkHealth propagates degraded status and marks layers unconfigured', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      configured: false,
      status: 'degraded',
      message: 'Open STAC tile renderer returned HTTP 502 during health probe.',
    }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const health = await provider.checkHealth();
  assert.equal(health.status, 'degraded');
  assert.match(health.message, /HTTP 502/);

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
// Opt-In Live STAC Probe (gated behind RUN_LIVE_STAC_PROBES=1)
// ---------------------------------------------------------------------------

test(
  'live Planetary Computer STAC probes return HTTP 200 image/png for all four catalog layers',
  { skip: process.env.RUN_LIVE_STAC_PROBES !== '1' },
  async () => {
    clearEnv();
    await start({ timeoutMs: 20_000 }, { timeoutMs: 20_000 });

    const statusRes = await client('/api/earth-engine/status');
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { configured: boolean; status: string };
    assert.equal(statusBody.configured, true);
    assert.equal(statusBody.status, 'configured');

    const layers = ['sentinel2-ndvi', 'dynamic-world-landcover', 'srtm-elevation', '2024'];
    for (const layer of layers) {
      const res = await client(`/api/earth-engine/tiles/${layer}/12/2257/2458`);
      assert.equal(res.status, 200, `expected HTTP 200 for live layer ${layer}`);
      assert.equal(res.headers.get('content-type'), 'image/png');
      const bytes = new Uint8Array(await res.arrayBuffer());
      assert.ok(bytes.byteLength > 100, `expected non-empty PNG for ${layer}`);
      assert.deepEqual([...bytes.slice(0, 4)], [137, 80, 78, 71], `expected PNG magic bytes for ${layer}`);
    }
  },
);
