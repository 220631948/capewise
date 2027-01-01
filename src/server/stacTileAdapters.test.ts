/**
 * ============================================================
 * FILE: src/server/stacTileAdapters.test.ts
 * PURPOSE:
 *   Unit and contract tests for provider-agnostic STAC tile adapters
 *   (StandardStacCogTileAdapter, PlanetaryComputerTileAdapter, and
 *   StacTileFailoverCoordinator) in src/server/stacTileAdapters.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify WebMercatorQuad tile-to-EPSG:4326 bbox conversion and spatial
 *     grid cell cache key quantization
 *   - Verify StandardStacCogTileAdapter STAC /search resolution, cloud-cover
 *     filtering, spatial grid cell TTL caching, asset aliasing, and TiTiler
 *     /cog/tiles/WebMercatorQuad URL generation with asset_as_band=true
 *   - Verify PlanetaryComputerTileAdapter /mosaic/register caching,
 *     asset_as_band=true on expressions, and single retry on expired 404 searchId
 *   - Verify StacTileFailoverCoordinator automatic failover from primary to
 *     fallback provider on upstream failures
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite validating STAC adapter contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./stacTileAdapters.ts
 *   - ./googleApiUrl.ts
 *
 * DATA FLOW:
 *   Input: Stubbed fetch responses for STAC /search, /mosaic/register, and PNG tiles
 *   Output: Verified tile URLs, cache reuse counts, and failover behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for provider-agnostic STAC item tiling.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PlanetaryComputerTileAdapter,
  StandardStacCogTileAdapter,
  StacTileFailoverCoordinator,
  createStacTileAdapterChain,
  tileToBbox4326,
  toSpatialGridCellKey,
} from './stacTileAdapters.ts';
import { GoogleApiValidationError } from './googleApiUrl.ts';

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer,
  } as unknown as Response;
}

function pngResponse(bytes = PNG_BYTES, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Response;
}

test('tileToBbox4326 and toSpatialGridCellKey map Cape Town tile to valid EPSG:4326 bounds', () => {
  const bbox = tileToBbox4326(11, 1128, 1230);
  assert.equal(bbox.length, 4);
  const [west, south, east, north] = bbox;
  assert.ok(west > 18 && east < 19, `expected Cape Town longitude, got [${west}, ${east}]`);
  assert.ok(south < -33.5 && north > -34.5, `expected Cape Town latitude, got [${south}, ${north}]`);
  assert.ok(west < east && south < north);

  const keyA = toSpatialGridCellKey('sentinel-2-l2a', undefined, bbox, 0.25);
  const keyB = toSpatialGridCellKey('sentinel-2-l2a', undefined, tileToBbox4326(12, 2256, 2460), 0.25);
  assert.equal(keyA, keyB, 'child tile in same spatial cell should share cache key');
});

test('StandardStacCogTileAdapter resolves cloud-filtered STAC items, caches per grid cell, and sets asset_as_band=true', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: urlStr, method, body });

    if (urlStr.endsWith('/search')) {
      return jsonResponse({
        features: [
          {
            id: 'S2A_34HBH_20261201',
            assets: {
              nir: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif' },
              red: { href: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B04.tif' },
            },
          },
        ],
      });
    }
    return pngResponse();
  }) as unknown as typeof fetch;

  const adapter = new StandardStacCogTileAdapter({
    tileBaseUrl: 'https://titiler.xyz',
    stacApiUrl: 'https://earth-search.aws.element84.com/v1',
  });

  // First tile request triggers STAC /search + TiTiler COG fetch
  const res1 = await adapter.fetchTile({
    mapId: 'sentinel2-ndvi',
    z: 12,
    x: 2256,
    y: 2460,
    fetchImpl,
    timeoutMs: 5000,
  });

  assert.equal(res1.ok, true);
  assert.equal(res1.status, 200);
  assert.equal(res1.adapterKind, 'stac-cog-titiler');
  assert.equal(res1.providerHost, 'titiler.xyz');
  assert.equal(calls.length, 2);

  // Verify STAC /search request
  assert.equal(calls[0].url, 'https://earth-search.aws.element84.com/v1/search');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body?.collections, ['sentinel-2-l2a']);
  assert.deepEqual(calls[0].body?.query, { 'eo:cloud_cover': { lt: 20 } });

  // Verify TiTiler COG URL with alias-rewritten expression and asset_as_band=true
  const cogUrl = new URL(calls[1].url);
  assert.equal(cogUrl.origin, 'https://titiler.xyz');
  assert.equal(cogUrl.pathname, '/cog/tiles/WebMercatorQuad/12/2256/2460@1x.png');
  assert.equal(
    cogUrl.searchParams.get('url'),
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif',
  );
  assert.deepEqual(cogUrl.searchParams.getAll('assets'), ['nir', 'red']);
  assert.equal(cogUrl.searchParams.get('expression'), '(nir-red)/(nir+red)');
  assert.equal(cogUrl.searchParams.get('asset_as_band'), 'true');
  assert.equal(cogUrl.searchParams.get('colormap_name'), 'rdylgn');

  // Adjacent tile in same spatial grid cell reuses STAC search cache (only 1 new COG fetch)
  const res2 = await adapter.fetchTile({
    mapId: 'sentinel2-ndvi',
    z: 12,
    x: 2257,
    y: 2460,
    fetchImpl,
    timeoutMs: 5000,
  });
  assert.equal(res2.ok, true);
  assert.equal(calls.length, 3, 'second tile in same cell should skip STAC /search');
});

test('StandardStacCogTileAdapter rejects private/SSRF STAC asset URLs', async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      features: [
        {
          id: 'evil-item',
          assets: {
            data: { href: 'https://169.254.169.254/latest/meta-data/iam' },
          },
        },
      ],
    })) as unknown as typeof fetch;

  const adapter = new StandardStacCogTileAdapter();
  await assert.rejects(
    () =>
      adapter.resolveTileUrl({
        mapId: 'srtm-elevation',
        z: 11,
        x: 1128,
        y: 1230,
        fetchImpl,
        timeoutMs: 5000,
      }),
    GoogleApiValidationError,
  );
});

test('PlanetaryComputerTileAdapter registers mosaic searchId, sets asset_as_band=true, and retries once on expired 404', async () => {
  let registerCount = 0;
  let tileFetchCount = 0;
  const tileUrls: string[] = [];

  const fetchImpl = (async (url: string | URL | Request) => {
    const urlStr = String(url);
    if (urlStr.endsWith('/mosaic/register')) {
      registerCount += 1;
      return jsonResponse({ searchid: `pc1.1798724021.search_hash_${registerCount}` });
    }
    tileFetchCount += 1;
    tileUrls.push(urlStr);
    if (tileFetchCount === 1) {
      return pngResponse(new Uint8Array(), 404);
    }
    return pngResponse();
  }) as unknown as typeof fetch;

  const adapter = new PlanetaryComputerTileAdapter();
  const res = await adapter.fetchTile({
    mapId: 'sentinel2-ndvi',
    z: 11,
    x: 1128,
    y: 1230,
    fetchImpl,
    timeoutMs: 5000,
  });

  assert.equal(res.ok, true);
  assert.equal(registerCount, 2, 'should re-register once after 404 expired searchId');
  assert.equal(tileFetchCount, 2);

  const parsed = new URL(tileUrls[1]);
  assert.equal(
    parsed.pathname,
    '/api/data/v1/mosaic/pc1.1798724021.search_hash_2/tiles/WebMercatorQuad/11/1128/1230@1x.png',
  );
  assert.equal(parsed.searchParams.get('collection'), null);
  assert.equal(parsed.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(parsed.searchParams.get('asset_as_band'), 'true');
});

test('PlanetaryComputerTileAdapter deduplicates concurrent mosaic registrations via single-flight map', async () => {
  let registerCount = 0;

  const fetchImpl = (async (url: string | URL | Request) => {
    const urlStr = String(url);
    if (urlStr.endsWith('/mosaic/register')) {
      registerCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return jsonResponse({ searchid: 'pc1.1798724021.sharedhash' });
    }
    return pngResponse();
  }) as unknown as typeof fetch;

  const adapter = new PlanetaryComputerTileAdapter();
  const [r1, r2, r3] = await Promise.all([
    adapter.fetchTile({ mapId: 'sentinel2-ndvi', z: 11, x: 1128, y: 1230, fetchImpl, timeoutMs: 5000 }),
    adapter.fetchTile({ mapId: 'sentinel2-ndvi', z: 11, x: 1129, y: 1230, fetchImpl, timeoutMs: 5000 }),
    adapter.fetchTile({ mapId: 'sentinel2-ndvi', z: 11, x: 1128, y: 1231, fetchImpl, timeoutMs: 5000 }),
  ]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(registerCount, 1, 'concurrent tile requests must share a single mosaic/register call');
});

test('StacTileFailoverCoordinator switches to fallback TiTiler COG adapter when Planetary Computer fails', async () => {
  const fetchImpl = (async (url: string | URL | Request) => {
    const parsedUrl = new URL(String(url));
    if (parsedUrl.hostname === 'planetarycomputer.microsoft.com') {
      return jsonResponse({ detail: 'Unknown search ID.' }, 503);
    }
    if (
      parsedUrl.hostname === 'earth-search.aws.element84.com' &&
      parsedUrl.pathname === '/v1/search'
    ) {
      return jsonResponse({
        features: [
          {
            id: 'cop-dem-tile-1',
            assets: {
              data: { href: 'https://copernicus-dem-30m.s3.amazonaws.com/tile.tif' },
            },
          },
        ],
      });
    }
    if (
      parsedUrl.hostname === 'titiler.xyz' &&
      parsedUrl.pathname.startsWith('/cog/tiles/WebMercatorQuad/')
    ) {
      return pngResponse();
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const coordinator = createStacTileAdapterChain(
    'https://planetarycomputer.microsoft.com/api/data/v1',
    {},
  );
  assert.ok(coordinator instanceof StacTileFailoverCoordinator);

  const result = await coordinator.fetchTile({
    mapId: 'srtm-elevation',
    z: 11,
    x: 1128,
    y: 1230,
    fetchImpl,
    timeoutMs: 5000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.failoverUsed, true);
  assert.equal(result.adapterKind, 'stac-cog-titiler');
  assert.equal(result.providerHost, 'titiler.xyz');
});
