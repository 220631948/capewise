/**
 * ============================================================
 * FILE: scripts/pmtiles-smoke-test.test.ts
 * PURPOSE:
 *   Fast local unit tests for scripts/pmtiles-smoke-test.ts that run
 *   inside `npm run test:quality` and `npm run test:discover` without
 *   requiring `tippecanoe` or external network access.
 *
 * RESPONSIBILITIES:
 *   - Verify URL credential and SAS query-string redaction in logs and errors
 *   - Verify Web Mercator tile derivation from zoom 8-15 Cape Town headers
 *   - Verify Null Island and invalid coordinate rejection
 *   - Verify MVT payload validation for raw protobuf, gzip-wrapped protobuf,
 *     and malformed/empty/non-MVT byte sequences
 *   - Verify fail-closed exit behavior on missing tiles, wrong tileType,
 *     corrupt tiles, and Range fetch errors
 *
 * ARCHITECTURE ROLE:
 *   Quality test suite registered in package.json `test:quality` and
 *   auto-discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - redactUrl / sanitizeErrorMessage tests
 *   - lonLatToTile / deriveProbeTile tests
 *   - validateMvtPayload tests
 *   - runPmtilesSmokeTest mocked PMTiles client tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib
 *   - pmtiles (TileType, Compression, Header)
 *   - ./pmtiles-smoke-test
 *
 * DATA FLOW:
 *   Input:  Synthetic PMTiles headers, protobuf/gzip byte buffers, mocked client
 *   Output: Assertion pass/fail without external binaries or network calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside hardening of scripts/pmtiles-smoke-test.ts.
 *
 * AI AGENT NOTES:
 *   - Never use real SAS tokens or high-entropy secret-like literals in tests.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { Compression, TileType, type Header, type PMTiles } from 'pmtiles';
import {
  deriveProbeTile,
  lonLatToTile,
  redactUrl,
  runPmtilesSmokeTest,
  sanitizeErrorMessage,
  validateMvtPayload,
} from './pmtiles-smoke-test';

function makeCapeTownHeader(overrides: Partial<Header> = {}): Header {
  return {
    specVersion: 3,
    rootDirectoryOffset: 127,
    rootDirectoryLength: 64,
    jsonMetadataOffset: 191,
    jsonMetadataLength: 32,
    leafDirectoryOffset: 0,
    leafDirectoryLength: 0,
    tileDataOffset: 223,
    tileDataLength: 512,
    numAddressedTiles: 16,
    numTileEntries: 16,
    numTileContents: 12,
    clustered: true,
    internalCompression: Compression.Gzip,
    tileCompression: Compression.Gzip,
    tileType: TileType.Mvt,
    minZoom: 8,
    maxZoom: 15,
    minLon: 18.35,
    minLat: -33.98,
    maxLon: 18.50,
    maxLat: -33.88,
    centerZoom: 10,
    centerLon: 18.4241,
    centerLat: -33.9249,
    ...overrides,
  };
}

/**
 * Construct a minimal valid Mapbox Vector Tile protobuf `Tile` message:
 *   Tile.layers (field 3, wire type 2 => 0x1a), containing Layer { version=2 (0x78 0x02), name="properties" (0x0a 0x0a ...) }.
 */
function makeMinimalMvtProtobuf(): Uint8Array {
  const layerName = Buffer.from('properties', 'utf8');
  const layerBody = Buffer.concat([
    Buffer.from([0x78, 0x02]), // field 15 (version) = 2
    Buffer.from([0x0a, layerName.length]), // field 1 (name)
    layerName,
  ]);
  const tile = Buffer.concat([
    Buffer.from([0x1a, layerBody.length]), // field 3 (layers), wire type 2
    layerBody,
  ]);
  return new Uint8Array(tile.buffer, tile.byteOffset, tile.byteLength);
}

function makeArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

test('redactUrl strips SAS query parameters, credentials, and fragments', () => {
  const raw = 'https://user:pass@capewisefddev.blob.core.windows.net/tiles/cadastre.pmtiles?sp=r&st=2026-01-01&sig=test-sig-value#frag';
  const redacted = redactUrl(raw);
  assert.equal(redacted, 'https://capewisefddev.blob.core.windows.net/tiles/cadastre.pmtiles');
  assert.equal(redacted.includes('sig='), false);
  assert.equal(redacted.includes('user'), false);
  assert.equal(redacted.includes('pass'), false);
  assert.equal(redacted.includes('#frag'), false);
});

test('sanitizeErrorMessage redacts embedded URLs with query strings', () => {
  const err = new Error('Fetch failed for https://example.blob.core.windows.net/a.pmtiles?sp=r&sig=leaked-value (HTTP 403)');
  const safe = sanitizeErrorMessage(err);
  assert.equal(safe.includes('sig='), false);
  assert.equal(safe.includes('leaked-value'), false);
  assert.ok(safe.includes('https://example.blob.core.windows.net/a.pmtiles'));
});

test('lonLatToTile computes Cape Town z8 tile and rejects Null Island and out-of-range latitudes', () => {
  const coord = lonLatToTile(18.4241, -33.9249, 8);
  assert.deepEqual(coord, { z: 8, x: 141, y: 153 });

  assert.throws(() => lonLatToTile(0, 0, 8), /Null Island/);
  assert.throws(() => lonLatToTile(18.42, 86, 8), /Web Mercator bounds/);
  assert.throws(() => lonLatToTile(18.42, -86, 8), /Web Mercator bounds/);
  assert.throws(() => lonLatToTile(190, -33.9, 8), /Longitude/);
});

test('deriveProbeTile derives in-bounds tile for zoom 8-15 archive even when centerZoom/center are unset', () => {
  const withCenter = deriveProbeTile(makeCapeTownHeader());
  assert.equal(withCenter.z, 10);
  assert.ok(withCenter.x >= 0 && withCenter.y >= 0);

  const withoutCenter = deriveProbeTile(
    makeCapeTownHeader({ centerZoom: 0, centerLon: 0, centerLat: 0 }),
  );
  assert.equal(withoutCenter.z, 8);
  assert.deepEqual(withoutCenter, lonLatToTile(18.425, -33.93, 8));
});

test('validateMvtPayload accepts raw MVT protobuf and gzip-wrapped MVT protobuf', () => {
  const rawMvt = makeMinimalMvtProtobuf();
  const rawResult = validateMvtPayload(rawMvt);
  assert.equal(rawResult.ok, true);
  if (rawResult.ok) {
    assert.equal(rawResult.encoding, 'protobuf');
    assert.equal(rawResult.layerCount, 1);
  }

  const gzippedMvt = gzipSync(rawMvt);
  const gzipResult = validateMvtPayload(new Uint8Array(gzippedMvt));
  assert.equal(gzipResult.ok, true);
  if (gzipResult.ok) {
    assert.equal(gzipResult.encoding, 'gzip');
    assert.equal(gzipResult.layerCount, 1);
  }
});

test('validateMvtPayload rejects empty, HTML/JSON, corrupt gzip, truncated protobuf, and non-layer payloads', () => {
  assert.equal(validateMvtPayload(new Uint8Array(0)).ok, false);
  assert.equal(validateMvtPayload(Buffer.from('<html>404 Not Found</html>')).ok, false);
  assert.equal(validateMvtPayload(Buffer.from('{"error":"not_a_tile"}')).ok, false);
  // Corrupt gzip magic followed by garbage
  assert.equal(validateMvtPayload(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff])).ok, false);
  // Truncated length-delimited field 3 claiming 50 bytes with only 2 present
  assert.equal(validateMvtPayload(new Uint8Array([0x1a, 50, 0x01, 0x02])).ok, false);
  // Valid protobuf without field 3 (Layer)
  assert.equal(validateMvtPayload(new Uint8Array([0x08, 0x01])).ok, false);
  // Old ASCII string that previously caused false expectations
  assert.equal(validateMvtPayload(Buffer.from('MVT\x02')).ok, false);
});

test('runPmtilesSmokeTest succeeds on valid MVT header + in-bounds tile and never logs SAS query string', async () => {
  const header = makeCapeTownHeader();
  const expectedTile = deriveProbeTile(header);
  const mvtBytes = makeMinimalMvtProtobuf();
  const logs: string[] = [];

  const mockClient = {
    getHeader: async () => header,
    getZxy: async (z: number, x: number, y: number) => {
      assert.deepEqual({ z, x, y }, expectedTile);
      return { data: makeArrayBuffer(mvtBytes) };
    },
  } as unknown as PMTiles;

  const result = await runPmtilesSmokeTest(
    'https://storage.example.test/tiles/coct.pmtiles?sp=r&sig=must-not-appear',
    {
      client: mockClient,
      logger: { log: (l) => logs.push(l), error: (l) => logs.push(l) },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.redactedUrl, 'https://storage.example.test/tiles/coct.pmtiles');
  assert.deepEqual(result.tile, expectedTile);
  const joined = logs.join('\n');
  assert.equal(joined.includes('sig='), false);
  assert.equal(joined.includes('must-not-appear'), false);
  assert.equal(joined.includes('?sp=r'), false);
});

test('runPmtilesSmokeTest fails closed on non-MVT header, missing tile, malformed tile, and fetch error', async () => {
  const silentLogger = { log: () => {}, error: () => {} };

  // 1. Wrong tileType
  const pngClient = {
    getHeader: async () => makeCapeTownHeader({ tileType: TileType.Png }),
    getZxy: async () => {
      throw new Error('should not fetch tile for non-MVT archive');
    },
  } as unknown as PMTiles;
  const pngRes = await runPmtilesSmokeTest('https://example.test/a.pmtiles?sig=secret', {
    client: pngClient,
    logger: silentLogger,
  });
  assert.equal(pngRes.ok, false);
  assert.match(pngRes.error ?? '', /TileType\.Mvt/);

  // 2. Missing tile (must fail closed, NOT exit 0)
  const missingTileClient = {
    getHeader: async () => makeCapeTownHeader(),
    getZxy: async () => undefined,
  } as unknown as PMTiles;
  const missingRes = await runPmtilesSmokeTest('https://example.test/a.pmtiles?sig=secret', {
    client: missingTileClient,
    logger: silentLogger,
  });
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.error ?? '', /not found or empty/);

  // 3. Malformed tile bytes (must fail closed)
  const badTileClient = {
    getHeader: async () => makeCapeTownHeader(),
    getZxy: async () => ({ data: makeArrayBuffer(Buffer.from('not-a-vector-tile')) }),
  } as unknown as PMTiles;
  const badTileRes = await runPmtilesSmokeTest('https://example.test/a.pmtiles?sig=secret', {
    client: badTileClient,
    logger: silentLogger,
  });
  assert.equal(badTileRes.ok, false);

  // 4. Header fetch error must redact URL in logged errors
  const errorLogs: string[] = [];
  const failFetchClient = {
    getHeader: async () => {
      throw new Error('403 on https://example.test/a.pmtiles?sp=r&sig=never-leak-this');
    },
  } as unknown as PMTiles;
  const failRes = await runPmtilesSmokeTest('https://example.test/a.pmtiles?sp=r&sig=never-leak-this', {
    client: failFetchClient,
    logger: { log: (l) => errorLogs.push(l), error: (l) => errorLogs.push(l) },
  });
  assert.equal(failRes.ok, false);
  assert.equal(errorLogs.join('\n').includes('never-leak-this'), false);
  assert.equal(errorLogs.join('\n').includes('sig='), false);
});
