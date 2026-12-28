/**
 * ============================================================
 * FILE: scripts/pmtiles-smoke-test.ts
 * PURPOSE:
 *   Hardened smoke test for HTTP Range + SAS delivery against a
 *   PMTiles vector tile archive. Redacts URL credentials and query
 *   parameters, derives an in-bounds tile coordinate from archive
 *   header metadata, validates TileType.Mvt and gzip/protobuf MVT
 *   bytes, and fails closed (exit 1) on any error or malformed tile.
 *
 * RESPONSIBILITIES:
 *   - Redact URL credentials, query strings (e.g. SAS signatures), and fragments
 *   - Fetch and validate PMTiles archive header (TileType.Mvt, non-empty tiles)
 *   - Derive an in-bounds (z, x, y) tile from header zoom/bounds metadata
 *   - Fetch the derived tile via HTTP Range and fail closed on miss or empty data
 *   - Validate MVT payload bytes (gzip-wrapped or raw Mapbox Vector Tile protobuf)
 *   - Exit 0 only when all assertions pass; exit 1 on any failure
 *
 * ARCHITECTURE ROLE:
 *   Operator pre-production verification CLI (`npm run smoke:pmtiles <url>`)
 *   and CI verification target invoked by `.github/workflows/gis-tiles-verify.yml`.
 *
 * KEY ELEMENTS:
 *   - redactUrl / sanitizeErrorMessage
 *   - lonLatToTile / deriveProbeTile
 *   - validateMvtPayload
 *   - runPmtilesSmokeTest
 *
 * DEPENDENCIES:
 *   - pmtiles (^4.5.0)
 *   - node:zlib, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  PMTiles archive URL (CLI arg) or Source (unit tests)
 *   Output: Redacted header/tile diagnostics, exit code 0 (pass) or 1 (fail)
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created for PBI-051 smoke testing
 *   - 2026-12-28: Hardened to redact SAS URLs/credentials, derive in-bounds tile
 *     from header metadata, validate TileType.Mvt + gzip/protobuf MVT framing,
 *     and fail closed on missing or malformed tiles.
 *
 * AI AGENT NOTES:
 *   - Run with: npm run smoke:pmtiles -- <archive-url>
 *   - Never log raw URLs, credentials, or query parameters (`sig=`, `sp=`, etc.).
 *   - Exit 0 = Range serving + MVT archive verified; exit 1 = failure.
 * ============================================================
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { PMTiles, TileType, type Header, type Source } from 'pmtiles';

const MAX_MERCATOR_LAT = 85.0511;

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export type MvtValidationResult =
  | { ok: true; encoding: 'gzip' | 'protobuf'; byteLength: number; layerCount: number }
  | { ok: false; reason: string };

export interface SmokeLogger {
  log: (line: string) => void;
  error: (line: string) => void;
}

export interface SmokeTestResult {
  ok: boolean;
  redactedUrl: string;
  header?: Header;
  tile?: TileCoord;
  validation?: MvtValidationResult;
  error?: string;
}

/**
 * Redact credentials, query parameters (such as SAS tokens), and URL fragments
 * so secrets are never written to stdout, stderr, or CI logs.
 */
export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return rawUrl
      .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@\s]+)@/g, '$1')
      .replace(/[?#].*$/, '');
  }
}

/**
 * Strip query strings and embedded credentials from any URLs that might appear
 * inside thrown error messages (e.g. fetch/network diagnostics).
 */
export function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => redactUrl(match));
}

/**
 * Convert EPSG:4326 [lon, lat] to Web Mercator slippy tile coordinates (z/x/y).
 * Rejects Null Island [0, 0] and out-of-range coordinates without clamping lat.
 */
export function lonLatToTile(lon: number, lat: number, zoom: number): TileCoord {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 24) {
    throw new Error(`Invalid zoom level: ${zoom}`);
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new Error(`Non-finite coordinates: [${lon}, ${lat}]`);
  }
  if (lon === 0 && lat === 0) {
    throw new Error('Null Island [0, 0] is not a valid archive probe coordinate');
  }
  if (lon < -180 || lon > 180) {
    throw new Error(`Longitude ${lon} is outside [-180, 180]`);
  }
  if (lat < -MAX_MERCATOR_LAT || lat > MAX_MERCATOR_LAT) {
    throw new Error(`Latitude ${lat} is outside Web Mercator bounds [-${MAX_MERCATOR_LAT}, ${MAX_MERCATOR_LAT}]`);
  }

  const n = 2 ** zoom;
  const rawX = Math.floor(((lon + 180) / 360) * n);
  const x = Math.min(Math.max(rawX, 0), n - 1);

  const latRad = (lat * Math.PI) / 180;
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );
  const y = Math.min(Math.max(rawY, 0), n - 1);

  return { z: zoom, x, y };
}

/**
 * Derive an in-bounds (z, x, y) tile coordinate from a PMTiles archive header.
 * Prefers header center metadata when valid and inside bounds; otherwise falls
 * back to minZoom and the geographic midpoint of [minLon..maxLon, minLat..maxLat].
 */
export function deriveProbeTile(header: Header): TileCoord {
  if (
    !Number.isInteger(header.minZoom) ||
    !Number.isInteger(header.maxZoom) ||
    header.minZoom < 0 ||
    header.maxZoom < header.minZoom ||
    header.maxZoom > 24
  ) {
    throw new Error(`Invalid archive zoom range: ${header.minZoom}-${header.maxZoom}`);
  }

  const zoom =
    Number.isInteger(header.centerZoom) &&
    header.centerZoom >= header.minZoom &&
    header.centerZoom <= header.maxZoom
      ? header.centerZoom
      : header.minZoom;

  const hasValidBounds =
    Number.isFinite(header.minLon) &&
    Number.isFinite(header.maxLon) &&
    Number.isFinite(header.minLat) &&
    Number.isFinite(header.maxLat) &&
    header.minLon <= header.maxLon &&
    header.minLat <= header.maxLat;

  const centerUsable =
    Number.isFinite(header.centerLon) &&
    Number.isFinite(header.centerLat) &&
    !(header.centerLon === 0 && header.centerLat === 0) &&
    (!hasValidBounds ||
      (header.centerLon >= header.minLon &&
        header.centerLon <= header.maxLon &&
        header.centerLat >= header.minLat &&
        header.centerLat <= header.maxLat));

  let lon: number;
  let lat: number;
  if (centerUsable) {
    lon = header.centerLon;
    lat = header.centerLat;
  } else if (hasValidBounds) {
    lon = (header.minLon + header.maxLon) / 2;
    lat = (header.minLat + header.maxLat) / 2;
  } else {
    throw new Error('Archive header does not contain valid center or geographic bounds');
  }

  return lonLatToTile(lon, lat, zoom);
}

/**
 * Read an unsigned protobuf base-128 varint starting at `offset`.
 * Returns null if the varint is truncated or exceeds 64-bit wire bounds.
 */
function readProtobufVarint(bytes: Uint8Array, offset: number): { value: number; nextOffset: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;

  while (pos < bytes.length && shift <= 56) {
    const byte = bytes[pos++];
    if (shift < 32) {
      result += (byte & 0x7f) * 2 ** shift;
    }
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7;
  }

  return null;
}

/**
 * Validate top-level Mapbox Vector Tile protobuf framing (`message Tile { repeated Layer layers = 3; }`).
 * Ensures every field header and length-delimited payload stays in bounds and at
 * least one non-empty Layer entry (field 3, wire type 2 => tag 0x1a) is present.
 */
function inspectMvtProtobuf(bytes: Uint8Array): { ok: true; layerCount: number } | { ok: false; reason: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'MVT protobuf payload is empty' };
  }

  let pos = 0;
  let layerCount = 0;

  while (pos < bytes.length) {
    const tagVarint = readProtobufVarint(bytes, pos);
    if (!tagVarint || tagVarint.value === 0) {
      return { ok: false, reason: `Invalid protobuf tag at byte offset ${pos}` };
    }
    pos = tagVarint.nextOffset;

    const fieldNumber = Math.floor(tagVarint.value / 8);
    const wireType = tagVarint.value & 0x07;
    if (fieldNumber <= 0) {
      return { ok: false, reason: `Invalid protobuf field number 0 at byte offset ${pos}` };
    }

    switch (wireType) {
      case 0: {
        // Varint
        const val = readProtobufVarint(bytes, pos);
        if (!val) {
          return { ok: false, reason: `Truncated varint value at byte offset ${pos}` };
        }
        pos = val.nextOffset;
        break;
      }
      case 1: {
        // 64-bit fixed
        if (pos + 8 > bytes.length) {
          return { ok: false, reason: `Truncated 64-bit field at byte offset ${pos}` };
        }
        pos += 8;
        break;
      }
      case 2: {
        // Length-delimited
        const lenVarint = readProtobufVarint(bytes, pos);
        if (!lenVarint || lenVarint.value < 0) {
          return { ok: false, reason: `Invalid length-delimited size at byte offset ${pos}` };
        }
        pos = lenVarint.nextOffset;
        if (pos + lenVarint.value > bytes.length) {
          return {
            ok: false,
            reason: `Length-delimited field (${lenVarint.value} bytes) exceeds payload length (${bytes.length})`,
          };
        }
        if (fieldNumber === 3 && lenVarint.value > 0) {
          layerCount += 1;
        }
        pos += lenVarint.value;
        break;
      }
      case 5: {
        // 32-bit fixed
        if (pos + 4 > bytes.length) {
          return { ok: false, reason: `Truncated 32-bit field at byte offset ${pos}` };
        }
        pos += 4;
        break;
      }
      default:
        return { ok: false, reason: `Unsupported protobuf wire type ${wireType} at byte offset ${pos}` };
    }
  }

  if (layerCount === 0) {
    return { ok: false, reason: 'Protobuf payload contains no MVT Layer entries (field 3, wire type 2)' };
  }

  return { ok: true, layerCount };
}

/**
 * Validate that tile bytes are either gzip-compressed MVT or raw MVT protobuf.
 */
export function validateMvtPayload(data: ArrayBuffer | Uint8Array): MvtValidationResult {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (raw.byteLength === 0) {
    return { ok: false, reason: 'Tile payload is empty (0 bytes)' };
  }

  const isGzip = raw.byteLength >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
  if (isGzip) {
    let decompressed: Buffer;
    try {
      decompressed = gunzipSync(raw);
    } catch (err) {
      return { ok: false, reason: `Failed to gunzip tile payload: ${sanitizeErrorMessage(err)}` };
    }
    const protoCheck = inspectMvtProtobuf(new Uint8Array(decompressed.buffer, decompressed.byteOffset, decompressed.byteLength));
    if (!protoCheck.ok) {
      return { ok: false, reason: `Decompressed gzip tile is not valid MVT: ${protoCheck.reason}` };
    }
    return {
      ok: true,
      encoding: 'gzip',
      byteLength: raw.byteLength,
      layerCount: protoCheck.layerCount,
    };
  }

  const protoCheck = inspectMvtProtobuf(raw);
  if (!protoCheck.ok) {
    return { ok: false, reason: `Tile payload is not valid MVT protobuf: ${protoCheck.reason}` };
  }

  return {
    ok: true,
    encoding: 'protobuf',
    byteLength: raw.byteLength,
    layerCount: protoCheck.layerCount,
  };
}

export async function runPmtilesSmokeTest(
  target: string | Source,
  options: {
    client?: PMTiles;
    logger?: SmokeLogger;
  } = {},
): Promise<SmokeTestResult> {
  const logger: SmokeLogger = options.logger ?? {
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  };

  const redactedUrl =
    typeof target === 'string' ? redactUrl(target) : redactUrl(target.getKey());

  logger.log(`[SMOKE] Testing PMTiles archive at: ${redactedUrl}`);
  logger.log('');

  // Test 1: Fetch and validate archive header
  logger.log('[SMOKE] Test 1: Fetching archive header...');
  const client = options.client ?? new PMTiles(target);
  let header: Header;
  try {
    header = await client.getHeader();
    logger.log('[SMOKE]   Header fetched successfully:');
    logger.log(`[SMOKE]     tileType: ${TileType[header.tileType] ?? header.tileType} (${header.tileType})`);
    logger.log(`[SMOKE]     minZoom: ${header.minZoom}, maxZoom: ${header.maxZoom}`);
    logger.log(`[SMOKE]     numAddressedTiles: ${header.numAddressedTiles}, numTileContents: ${header.numTileContents}`);
    logger.log(`[SMOKE]     bounds: [${header.minLon}, ${header.minLat}] - [${header.maxLon}, ${header.maxLat}]`);
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err);
    logger.error(`[SMOKE]   FAILED to fetch archive header: ${safeMsg}`);
    logger.error('[SMOKE]   Range + SAS authentication is NOT working.');
    return { ok: false, redactedUrl, error: safeMsg };
  }

  if (header.tileType !== TileType.Mvt) {
    const msg = `Expected TileType.Mvt (${TileType.Mvt}), received ${TileType[header.tileType] ?? header.tileType} (${header.tileType})`;
    logger.error(`[SMOKE]   FAILED header tileType validation: ${msg}`);
    return { ok: false, redactedUrl, header, error: msg };
  }

  if (header.numAddressedTiles <= 0 || header.numTileContents <= 0) {
    const msg = `Archive contains no tiles (numAddressedTiles=${header.numAddressedTiles}, numTileContents=${header.numTileContents})`;
    logger.error(`[SMOKE]   FAILED header tile count validation: ${msg}`);
    return { ok: false, redactedUrl, header, error: msg };
  }

  // Test 2: Derive in-bounds tile coordinate and fetch via Range
  let tile: TileCoord;
  try {
    tile = deriveProbeTile(header);
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err);
    logger.error(`[SMOKE]   FAILED to derive in-bounds tile from header: ${safeMsg}`);
    return { ok: false, redactedUrl, header, error: safeMsg };
  }

  logger.log(`[SMOKE] Test 2: Fetching in-bounds tile z=${tile.z} x=${tile.x} y=${tile.y}...`);
  let tileData: ArrayBuffer;
  try {
    const result = await client.getZxy(tile.z, tile.x, tile.y);
    if (!result || !result.data || result.data.byteLength === 0) {
      const msg = `Tile z=${tile.z} x=${tile.x} y=${tile.y} not found or empty in archive`;
      logger.error(`[SMOKE]   FAILED: ${msg}`);
      return { ok: false, redactedUrl, header, tile, error: msg };
    }
    tileData = result.data;
    logger.log(`[SMOKE]   Tile fetched: ${tileData.byteLength} bytes`);
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err);
    logger.error(`[SMOKE]   FAILED to fetch tile: ${safeMsg}`);
    logger.error('[SMOKE]   Range + SAS authentication is NOT working for tile requests.');
    return { ok: false, redactedUrl, header, tile, error: safeMsg };
  }

  // Test 3: Validate MVT payload bytes (gzip or protobuf)
  logger.log('[SMOKE] Test 3: Validating MVT tile payload...');
  const validation = validateMvtPayload(tileData);
  if (!validation.ok) {
    const prefix = Array.from(new Uint8Array(tileData.slice(0, 8)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    logger.error(`[SMOKE]   FAILED MVT payload validation: ${validation.reason} (first bytes: ${prefix})`);
    return { ok: false, redactedUrl, header, tile, validation, error: validation.reason };
  }

  logger.log(
    `[SMOKE]   Valid MVT tile (${validation.encoding}, ${validation.byteLength} bytes, ${validation.layerCount} layer(s)).`,
  );
  logger.log('');
  logger.log('[SMOKE] All tests passed — Range delivery and MVT archive verified.');
  return { ok: true, redactedUrl, header, tile, validation };
}

async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const archiveUrl = argv[0] || process.env.PMTILES_ARCHIVE_URL;

  if (!archiveUrl) {
    console.error('Usage: npm run --silent smoke:pmtiles -- <archive-url>');
    console.error('   or: PMTILES_ARCHIVE_URL="<archive-url>" npm run --silent smoke:pmtiles');
    console.error('');
    console.error('Example:');
    console.error(
      '  npm run --silent smoke:pmtiles -- "https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles?<sas-query>"',
    );
    process.exit(1);
  }

  const result = await runPmtilesSmokeTest(archiveUrl);
  process.exit(result.ok ? 0 : 1);
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main().catch((err) => {
    console.error('[SMOKE] Unexpected error:', sanitizeErrorMessage(err));
    process.exit(1);
  });
}
