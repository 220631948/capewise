/**
 * ============================================================
 * FILE: src/server/googleApiUrl.test.ts
 * PURPOSE:
 *   Unit tests for src/server/googleApiUrl.ts verifying strict parameter
 *   validation, safe URL / URLSearchParams construction, and origin + path
 *   prefix assertions across all five Google API proxy URL builders.
 *
 * RESPONSIBILITIES:
 *   - Verify valid inputs produce exact expected Google API URLs
 *   - Verify path traversal (.. / /), query injection (? / & / #), whitespace,
 *     out-of-range bounds, and non-numeric values throw GoogleApiValidationError
 *   - Verify API keys never appear in validation error messages
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the shared proxy URL security layer.
 *
 * KEY ELEMENTS:
 *   - Tests for validateSingleSegmentId, validateTileCoords,
 *     validateCoordinates, validatePhotoMaxWidth, resolveEarthEngineMapId
 *   - Tests for buildMapsTileUrl, buildElevationUrl, buildPlaceDetailUrl,
 *     buildPlacePhotoUrl, buildEarthEngineTileUrl
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./googleApiUrl.ts
 *
 * DATA FLOW:
 *   Input:  Valid and adversarial parameter combinations
 *   Output: Verified URL strings or GoogleApiValidationError assertions
 *
 * CHANGE NOTES:
 *   - Covers all five attack classes from the Google API proxy audit.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network calls).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GoogleApiValidationError,
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  OPEN_STAC_HOST_ADAPTER_MAP,
  validateSingleSegmentId,
  validateOpenStacSearchId,
  validateTileCoords,
  validateCoordinates,
  validatePhotoMaxWidth,
  validateOpenStacTileBaseUrl,
  validateStacAssetUrl,
  resolveOpenStacHostConfig,
  resolveEarthEngineMapId,
  resolveOpenStacTileSpec,
  buildMapsTileUrl,
  buildElevationUrl,
  buildPlaceDetailUrl,
  buildPlacePhotoUrl,
  buildPlanetaryComputerMosaicTileUrl,
  buildStacCogTileUrl,
  buildEarthEngineTileUrl,
  buildOpenStacTileUrl,
  buildPlacesNearbyCacheKey,
} from './googleApiUrl.ts';

const TEST_KEY = 'TEST-SECRET-KEY-987654';

// ---------------------------------------------------------------------------
// validateSingleSegmentId
// ---------------------------------------------------------------------------

test('validateSingleSegmentId accepts alphanumeric, hyphen, and underscore ids', () => {
  assert.equal(validateSingleSegmentId('ChIJN1t_tDeuEmsRUsoyG83frY4', 'placeId'), 'ChIJN1t_tDeuEmsRUsoyG83frY4');
  assert.equal(validateSingleSegmentId('sentinel2-ndvi', 'mapId'), 'sentinel2-ndvi');
  assert.equal(validateSingleSegmentId('session_abc-123', 'session', 512), 'session_abc-123');
});

test('validateSingleSegmentId rejects traversal, slashes, query chars, whitespace, empty, and non-strings', () => {
  const badValues: unknown[] = [
    '',
    '   ',
    '../v1/canary',
    '../../canary-proj/maps/canary',
    'a/b',
    'a\\b',
    'ref1&extra=canary',
    'id?marker=1',
    'id#frag',
    'id with space',
    'id.with.dot',
    'a'.repeat(257),
    ['array-val'],
    null,
    undefined,
    12345,
  ];
  for (const val of badValues) {
    assert.throws(
      () => validateSingleSegmentId(val, 'placeId', 256),
      GoogleApiValidationError,
      `expected rejection for ${JSON.stringify(val)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// validateTileCoords
// ---------------------------------------------------------------------------

test('validateTileCoords accepts valid non-negative integer coordinates within zoom bounds', () => {
  assert.deepEqual(validateTileCoords('0', '0', '0'), { z: 0, x: 0, y: 0 });
  assert.deepEqual(validateTileCoords('12', '2000', '1300'), { z: 12, x: 2000, y: 1300 });
  assert.deepEqual(validateTileCoords('24', '16777216', '16777216'), { z: 24, x: 16777216, y: 16777216 });
  assert.deepEqual(validateTileCoords(14, 3, 4), { z: 14, x: 3, y: 4 });
});

test('validateTileCoords rejects traversal, negative, decimal, non-numeric, and out-of-range values', () => {
  const badCases: Array<[unknown, unknown, unknown]> = [
    ['../../v1/canary', '2', '3'],
    ['25', '0', '0'],
    ['-1', '0', '0'],
    ['12', '-5', '0'],
    ['12', '1.5', '0'],
    ['12', '10&extra=1', '0'],
    ['12', '10', '20?key=override'],
    ['', '0', '0'],
    ['12', '16777217', '0'],
    [undefined, '0', '0'],
  ];
  for (const [z, x, y] of badCases) {
    assert.throws(
      () => validateTileCoords(z, x, y),
      GoogleApiValidationError,
      `expected rejection for z=${String(z)} x=${String(x)} y=${String(y)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// validateCoordinates
// ---------------------------------------------------------------------------

test('validateCoordinates accepts valid EPSG:4326 numeric and string coordinates', () => {
  assert.deepEqual(validateCoordinates(-33.9249, 18.4241), { lat: -33.9249, lng: 18.4241 });
  assert.deepEqual(validateCoordinates('-33.9', '18.4'), { lat: -33.9, lng: 18.4 });
  assert.deepEqual(validateCoordinates(0, 0), { lat: 0, lng: 0 });
  assert.deepEqual(validateCoordinates('-90', '180'), { lat: -90, lng: 180 });
  assert.deepEqual(validateCoordinates('90', '-180'), { lat: 90, lng: -180 });
});

test('validateCoordinates rejects injected query params, non-numeric values, and out-of-bounds values', () => {
  const badCases: Array<[unknown, unknown]> = [
    ['-33.9&extra=canary', '18.4&samples=5'],
    ['-33.9', '18.4&samples=5'],
    ['-90.001', '18.4'],
    ['90.001', '18.4'],
    ['-33.9', '180.001'],
    ['-33.9', '-180.001'],
    ['NaN', '18.4'],
    [Infinity, 18.4],
    ['', '18.4'],
    ['   ', '18.4'],
    [true, 18.4],
    [['-33.9'], '18.4'],
    ['0x10', '18.4'],
  ];
  for (const [lat, lng] of badCases) {
    assert.throws(
      () => validateCoordinates(lat, lng),
      GoogleApiValidationError,
      `expected rejection for lat=${JSON.stringify(lat)} lng=${JSON.stringify(lng)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// validatePhotoMaxWidth
// ---------------------------------------------------------------------------

test('validatePhotoMaxWidth defaults to 800 and accepts 1..1600', () => {
  assert.equal(validatePhotoMaxWidth(undefined), 800);
  assert.equal(validatePhotoMaxWidth('1'), 1);
  assert.equal(validatePhotoMaxWidth('400'), 400);
  assert.equal(validatePhotoMaxWidth('1600'), 1600);
  assert.equal(validatePhotoMaxWidth(800), 800);
});

test('validatePhotoMaxWidth rejects query injection, zero, negative, decimals, and >1600', () => {
  const badValues: unknown[] = [
    '400&extra2=canary2',
    '0',
    '-100',
    '1601',
    '400.5',
    '',
    'abc',
    ['400', '800'],
  ];
  for (const val of badValues) {
    assert.throws(
      () => validatePhotoMaxWidth(val),
      GoogleApiValidationError,
      `expected rejection for maxwidth=${JSON.stringify(val)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// URL Builders
// ---------------------------------------------------------------------------

test('buildMapsTileUrl constructs verified tile.googleapis.com URL and rejects malicious inputs', () => {
  const url = buildMapsTileUrl({
    session: 'sess_123-abc',
    z: '12',
    x: '2000',
    y: '1300',
    apiKey: TEST_KEY,
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://tile.googleapis.com');
  assert.equal(parsed.pathname, '/v1/2d-tiles/12/2000/1300');
  assert.equal(parsed.searchParams.get('session'), 'sess_123-abc');
  assert.equal(parsed.searchParams.get('key'), TEST_KEY);

  assert.throws(
    () => buildMapsTileUrl({ session: 'sess1&extra=canary', z: '../../v1/canary', x: '2', y: '3', apiKey: TEST_KEY }),
    (err: any) => err instanceof GoogleApiValidationError && !err.message.includes(TEST_KEY),
  );
});

test('buildElevationUrl constructs verified maps.googleapis.com URL and rejects malicious inputs', () => {
  const url = buildElevationUrl({ lat: '-33.9249', lng: '18.4241', apiKey: TEST_KEY });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://maps.googleapis.com');
  assert.equal(parsed.pathname, '/maps/api/elevation/json');
  assert.equal(parsed.searchParams.get('locations'), '-33.9249,18.4241');
  assert.equal(parsed.searchParams.get('key'), TEST_KEY);

  assert.throws(
    () => buildElevationUrl({ lat: '-33.9&extra=canary', lng: '18.4&samples=5', apiKey: TEST_KEY }),
    (err: any) => err instanceof GoogleApiValidationError && !err.message.includes(TEST_KEY),
  );
});

test('buildPlaceDetailUrl constructs verified places.googleapis.com URL and rejects traversal', () => {
  const url = buildPlaceDetailUrl({ placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4' });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://places.googleapis.com');
  assert.equal(parsed.pathname, '/v1/places/ChIJN1t_tDeuEmsRUsoyG83frY4');

  assert.throws(
    () => buildPlaceDetailUrl({ placeId: '../../v1/canary-check?marker=1' }),
    GoogleApiValidationError,
  );
});

test('buildPlacePhotoUrl constructs verified maps.googleapis.com photo URL and rejects injection', () => {
  const url = buildPlacePhotoUrl({ photoName: 'AelY_Ct123-abc', maxwidth: '400', apiKey: TEST_KEY });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://maps.googleapis.com');
  assert.equal(parsed.pathname, '/maps/api/place/photo');
  assert.equal(parsed.searchParams.get('maxwidth'), '400');
  assert.equal(parsed.searchParams.get('photoreference'), 'AelY_Ct123-abc');
  assert.equal(parsed.searchParams.get('key'), TEST_KEY);

  assert.throws(
    () => buildPlacePhotoUrl({ photoName: 'ref1&extra=canary', maxwidth: '400&extra2=canary2', apiKey: TEST_KEY }),
    (err: any) => err instanceof GoogleApiValidationError && !err.message.includes(TEST_KEY),
  );
});

test('validateOpenStacTileBaseUrl allows allowlisted HTTPS hosts and rejects SSRF payloads', () => {
  assert.equal(
    validateOpenStacTileBaseUrl('https://planetarycomputer.microsoft.com/api/data/v1/'),
    DEFAULT_OPEN_STAC_TILE_BASE_URL,
  );
  assert.equal(validateOpenStacTileBaseUrl('https://titiler.xyz'), 'https://titiler.xyz');

  const badUrls: unknown[] = [
    '',
    'http://planetarycomputer.microsoft.com/api/data/v1',
    'https://planetarycomputer.microsoft.com.evil.example/api/data/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://user:pass@planetarycomputer.microsoft.com/api/data/v1',
    'https://planetarycomputer.microsoft.com:8443/api/data/v1',
    'https://planetarycomputer.microsoft.com/api/data/v1?secret=1',
    'not-a-url',
    null,
  ];
  for (const val of badUrls) {
    assert.throws(
      () => validateOpenStacTileBaseUrl(val),
      GoogleApiValidationError,
      `expected rejection for ${JSON.stringify(val)}`,
    );
  }
});

test('OPEN_STAC_HOST_ADAPTER_MAP maps each allowlisted host to its supported adapter and validates STAC asset URLs', () => {
  assert.equal(
    resolveOpenStacHostConfig('https://planetarycomputer.microsoft.com/api/data/v1').adapter,
    'planetary-computer-pgstac',
  );
  assert.equal(
    resolveOpenStacHostConfig('https://titiler.xyz').adapter,
    'stac-cog-titiler',
  );
  assert.equal(
    resolveOpenStacHostConfig('https://earth-search.aws.element84.com/v1').adapter,
    'stac-cog-titiler',
  );
  assert.ok(Object.keys(OPEN_STAC_HOST_ADAPTER_MAP).length >= 3);

  assert.equal(
    validateStacAssetUrl('https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif'),
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif',
  );
  for (const badAsset of [
    'http://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/secret.tif',
    'https://127.0.0.1/secret.tif',
    'https://10.0.0.1/internal.tif',
    'https://user:pass@example.com/a.tif',
  ]) {
    assert.throws(
      () => validateStacAssetUrl(badAsset),
      GoogleApiValidationError,
      `expected rejection for STAC asset ${badAsset}`,
    );
  }
});

test('resolveEarthEngineMapId and adapter tile URL builders construct verified Planetary Computer pgstac and TiTiler COG URLs with asset_as_band=true', () => {
  assert.equal(resolveEarthEngineMapId('2021'), 'landsat-annual-2021');
  assert.equal(resolveEarthEngineMapId('landsat-annual'), 'landsat-annual-2024');
  assert.equal(resolveEarthEngineMapId('sentinel2-ndvi'), 'sentinel2-ndvi');
  assert.equal(resolveEarthEngineMapId('dynamic-world'), 'dynamic-world-landcover');
  assert.equal(resolveEarthEngineMapId('dynamic-world-landcover'), 'dynamic-world-landcover');
  assert.equal(resolveEarthEngineMapId('srtm-elevation'), 'srtm-elevation');

  // 1. Planetary Computer titiler-pgstac registered mosaic URL (requires searchId)
  const landsatUrl = new URL(
    buildPlanetaryComputerMosaicTileUrl({
      mapId: resolveEarthEngineMapId('2021'),
      searchId: 'pc1.1798724021.abc123def456',
      z: '12',
      x: '2000',
      y: '1300',
    }),
  );
  assert.equal(landsatUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(
    landsatUrl.pathname,
    '/api/data/v1/mosaic/pc1.1798724021.abc123def456/tiles/WebMercatorQuad/12/2000/1300@1x.png',
  );
  assert.equal(landsatUrl.searchParams.get('collection'), null);
  assert.deepEqual(landsatUrl.searchParams.getAll('assets'), ['red', 'green', 'blue']);

  const pcNdviUrl = new URL(
    buildOpenStacTileUrl({
      mapId: 'sentinel2-ndvi',
      searchId: 'ndvi_search_42',
      z: 14,
      x: 3,
      y: 4,
    }),
  );
  assert.equal(
    pcNdviUrl.pathname,
    '/api/data/v1/mosaic/ndvi_search_42/tiles/WebMercatorQuad/14/3/4@1x.png',
  );
  assert.equal(pcNdviUrl.searchParams.get('collection'), null);
  assert.equal(pcNdviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(pcNdviUrl.searchParams.get('asset_as_band'), 'true');

  // validateOpenStacSearchId accepts dotted Planetary Computer search IDs and rejects traversal
  assert.equal(
    validateOpenStacSearchId('pc1.1798868537.0fec44196947438fa8738d1a4e2d5129'),
    'pc1.1798868537.0fec44196947438fa8738d1a4e2d5129',
  );
  for (const badSearchId of ['', '..', '../secret', 'a..b', '.leading', 'trailing.', 'a/b', 'a?b=1']) {
    assert.throws(() => validateOpenStacSearchId(badSearchId), GoogleApiValidationError);
  }

  // Rejects unregistered Planetary Computer mosaic call without searchId
  assert.throws(
    () => buildOpenStacTileUrl({ mapId: 'sentinel2-ndvi', z: 14, x: 3, y: 4 }),
    GoogleApiValidationError,
  );

  // 2. Standard TiTiler COG URL with asset_as_band=true for NDVI expression
  const cogNdviUrl = new URL(
    buildStacCogTileUrl({
      mapId: 'sentinel2-ndvi',
      assetUrls: [
        'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif',
        'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B04.tif',
      ],
      z: 12,
      x: 2256,
      y: 2460,
      baseUrl: 'https://titiler.xyz',
    }),
  );
  assert.equal(cogNdviUrl.origin, 'https://titiler.xyz');
  assert.equal(cogNdviUrl.pathname, '/cog/tiles/WebMercatorQuad/12/2256/2460@1x.png');
  assert.equal(
    cogNdviUrl.searchParams.get('url'),
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com/s2/B08.tif',
  );
  assert.deepEqual(cogNdviUrl.searchParams.getAll('assets'), ['B08', 'B04']);
  assert.equal(cogNdviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.equal(cogNdviUrl.searchParams.get('asset_as_band'), 'true');

  // 3. Dispatched buildEarthEngineTileUrl routes titiler.xyz to /cog/tiles/
  const cogDemUrl = new URL(
    buildEarthEngineTileUrl({
      mapId: 'srtm-elevation',
      assetUrls: ['https://copernicus-dem-30m.s3.amazonaws.com/tile.tif'],
      z: 11,
      x: 1128,
      y: 1230,
      baseUrl: 'https://titiler.xyz',
    }),
  );
  assert.equal(cogDemUrl.origin, 'https://titiler.xyz');
  assert.equal(cogDemUrl.pathname, '/cog/tiles/WebMercatorQuad/11/1128/1230@1x.png');

  const worldCoverSpec = resolveOpenStacTileSpec('dynamic-world-landcover');
  assert.equal(worldCoverSpec.collection, 'esa-worldcover');

  const demSpec = resolveOpenStacTileSpec('srtm-elevation');
  assert.equal(demSpec.collection, 'cop-dem-glo-30');

  assert.throws(
    () => resolveEarthEngineMapId('../../canary-proj/maps/canary'),
    GoogleApiValidationError,
  );
  assert.throws(
    () => resolveEarthEngineMapId('unknown-layer'),
    GoogleApiValidationError,
  );
  assert.throws(
    () => resolveEarthEngineMapId('1900'),
    GoogleApiValidationError,
  );
  assert.throws(
    () =>
      buildEarthEngineTileUrl({
        mapId: 'sentinel2-ndvi',
        searchId: 'abc123',
        z: '1',
        x: '2',
        y: '3',
        baseUrl: 'https://evil.example.com/tiles',
      }),
    GoogleApiValidationError,
  );
});

test('buildPlacesNearbyCacheKey produces fixed-length SHA-256 hex doc ID without slashes', () => {
  const key = buildPlacesNearbyCacheKey({
    circle: {
      center: { latitude: -33.9249, longitude: 18.4241 },
      radius: 1000,
    },
  });

  assert.match(key, /^places_nearby_[0-9a-f]{64}$/);
  assert.equal(key.length, 'places_nearby_'.length + 64);
  assert.ok(!key.includes('/'), 'cache key must never contain Firestore path separators');

  // Payloads containing '?' characters that encode to '/' in standard base64 must stay slash-free
  const adversarialKey = buildPlacesNearbyCacheKey({
    circle: {
      center: { latitude: -33.9249, longitude: 18.4241 },
      radius: '??????' as unknown as number,
    },
    // Extra properties must not affect the canonical digest
    extra: '???///???',
  } as any);
  assert.match(adversarialKey, /^places_nearby_[0-9a-f]{64}$/);
  assert.ok(!adversarialKey.includes('/'));

  // Key order and extraneous fields do not alter canonical digest
  const sameCanonical = buildPlacesNearbyCacheKey({
    circle: {
      radius: 1000,
      center: { longitude: 18.4241, latitude: -33.9249 },
    },
  });
  assert.equal(sameCanonical, key);

  // Distinct radius produces distinct digest
  const differentRadius = buildPlacesNearbyCacheKey({
    circle: {
      center: { latitude: -33.9249, longitude: 18.4241 },
      radius: 2000,
    },
  });
  assert.notEqual(differentRadius, key);
});
