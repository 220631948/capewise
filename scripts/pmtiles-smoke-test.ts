/**
 * ============================================================
 * FILE: scripts/pmtiles-smoke-test.ts
 * PURPOSE:
 *   Smoke test for Azure Blob Storage Range + SAS authentication
 *   against a PMTiles archive. Verifies that MapLibre can read
 *   arbitrary byte ranges from a PMTiles archive via SAS-authenticated
 *   HTTP requests — the core assumption behind PBI-051's direct-to-blob
 *   tile delivery architecture.
 *
 * RESPONSIBILITIES:
 *   - Accept a PMTiles archive SAS URL (and optional tile coordinate overrides)
 *   - Strip query strings, credentials, and fragments before logging any URL
 *   - Fetch and validate the archive header (MVT tile type, addressed tiles > 0)
 *   - Compute an in-bounds sample tile coordinate from header zoom and bounds
 *   - Fetch the sample tile via HTTP Range request and validate gzip/protobuf MVT bytes
 *   - Fail closed with exit code 1 on any header, tile, or payload validation error
 *
 * ARCHITECTURE ROLE:
 *   Pre-implementation / pre-rollout operator validation script for PBI-051.
 *   Run before enabling direct-to-blob tile delivery.
 *
 * KEY ELEMENTS:
 *   - redactUrl / sanitizeErrorMessage: prevents SAS credential leakage in logs
 *   - lonLatToTileXY / computeSampleTile: derives in-bounds XYZ from header metadata
 *   - validateMvtTileBytes: verifies gzip or raw MVT protobuf wire framing
 *   - parseCliArgs / runPmtilesSmokeTest / main: CLI and testable programmatic API
 *
 * DEPENDENCIES:
 *   - pmtiles (^4.5.0)
 *   - node:path, node:url, node:zlib
 *
 * DATA FLOW:
 *   Input:  SAS URL + optional --z/--x/--y or --tile z/x/y (CLI args)
 *   Output: Redacted header/tile diagnostics and fail-closed exit code (0 or 1)
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created for PBI-051 smoke testing
 *   - 2026-12-28: Redact SAS URLs, compute in-bounds sample tile from header,
 *                 validate MVT gzip/protobuf bytes, and fail closed on errors
 *
 * AI AGENT NOTES:
 *   - Run with: npm run smoke:pmtiles -- <sas-url> [--tile z/x/y | --z Z --x X --y Y]
 *   - Never log raw SAS query parameters, credentials, or sig= values
 *   - Exit 0 = Range+SAS and MVT payload verified; exit 1 = any validation failure
 * ============================================================
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { PMTiles, TileType, type Header } from 'pmtiles';

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface TileOverride {
  z?: number;
  x?: number;
  y?: number;
}

export interface ParsedCliArgs {
  url: string;
  tileOverride?: TileOverride;
}

export interface MvtValidationSuccess {
  ok: true;
  format: 'mvt' | 'gzip-mvt';
  layerCount: number;
}

export interface MvtValidationFailure {
  ok: false;
  reason: string;
}

export type MvtValidationResult = MvtValidationSuccess | MvtValidationFailure;

export interface SmokeLogger {
  log: (message: string) => void;
  error: (message: string) => void;
}

export interface SmokeTestOptions {
  url: string;
  tileOverride?: TileOverride;
  logger?: SmokeLogger;
}

export interface SmokeTestResult {
  ok: boolean;
  exitCode: 0 | 1;
  redactedUrl: string;
  tile?: TileCoord;
  byteLength?: number;
  format?: 'mvt' | 'gzip-mvt';
  reason?: string;
}

const MAX_MERCATOR_LAT = 85.05112878;
const MAX_TILE_ZOOM = 26;

/**
 * Strip credentials, query strings, and hash fragments from a URL before logging.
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
      .replace(/\/\/[^/@\s]+@/g, '//')
      .replace(/[?#].*$/, '');
  }
}

/**
 * Ensure logged error messages never leak SAS query parameters or credentials.
 */
export function sanitizeErrorMessage(err: unknown, rawUrl?: string): string {
  let msg = err instanceof Error ? err.message : String(err);
  if (rawUrl) {
    const redacted = redactUrl(rawUrl);
    if (msg.includes(rawUrl)) {
      msg = msg.split(rawUrl).join(redacted);
    }
  }
  msg = msg.replace(
    /(https?:\/\/)([^/\s@]+@)?([^\s?#]+)([?#][^\s'"]*)?/gi,
    (_match, proto: string, _auth: string | undefined, hostAndPath: string) => `${proto}${hostAndPath}`,
  );
  msg = msg.replace(/\bsig=[^\s&'"]+/gi, 'sig=<redacted>');
  return msg;
}

/**
 * Convert WGS84 longitude/latitude (EPSG:4326) to Web Mercator XYZ tile indices.
 */
export function lonLatToTileXY(lon: number, lat: number, z: number): { x: number; y: number } {
  if (!Number.isInteger(z) || z < 0 || z > MAX_TILE_ZOOM) {
    throw new Error(`Invalid zoom level: ${z}`);
  }
  const n = 2 ** z;
  const clampedLon = Math.max(-180, Math.min(180, lon));
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = (clampedLat * Math.PI) / 180;

  const rawX = Math.floor(((clampedLon + 180) / 360) * n);
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );

  return {
    x: Math.max(0, Math.min(n - 1, rawX)),
    y: Math.max(0, Math.min(n - 1, rawY)),
  };
}

/**
 * Compute an in-bounds sample tile coordinate from archive header metadata,
 * honoring optional CLI overrides.
 */
export function computeSampleTile(header: Header, override?: TileOverride): TileCoord {
  if (
    !Number.isInteger(header.minZoom) ||
    !Number.isInteger(header.maxZoom) ||
    header.minZoom < 0 ||
    header.maxZoom > MAX_TILE_ZOOM ||
    header.minZoom > header.maxZoom
  ) {
    throw new Error(`Invalid archive zoom range: ${header.minZoom}-${header.maxZoom}`);
  }

  const z = override?.z ?? header.minZoom;
  if (!Number.isInteger(z) || z < 0 || z > MAX_TILE_ZOOM) {
    throw new Error(`Invalid target zoom level: ${z}`);
  }

  if (override?.x !== undefined && override?.y !== undefined) {
    const maxIndex = 2 ** z - 1;
    if (
      !Number.isInteger(override.x) ||
      !Number.isInteger(override.y) ||
      override.x < 0 ||
      override.x > maxIndex ||
      override.y < 0 ||
      override.y > maxIndex
    ) {
      throw new Error(`Tile coordinate (${z}/${override.x}/${override.y}) is out of range for zoom ${z}`);
    }
    return { z, x: override.x, y: override.y };
  }

  let sampleLon: number;
  let sampleLat: number;

  if (
    Number.isFinite(header.minLon) &&
    Number.isFinite(header.maxLon) &&
    Number.isFinite(header.minLat) &&
    Number.isFinite(header.maxLat) &&
    header.minLon <= header.maxLon &&
    header.minLat <= header.maxLat
  ) {
    sampleLon = (header.minLon + header.maxLon) / 2;
    sampleLat = (header.minLat + header.maxLat) / 2;
  } else if (Number.isFinite(header.centerLon) && Number.isFinite(header.centerLat)) {
    sampleLon = header.centerLon;
    sampleLat = header.centerLat;
  } else {
    throw new Error('Archive header does not contain valid geographic bounds');
  }

  const { x, y } = lonLatToTileXY(sampleLon, sampleLat, z);
  return { z, x, y };
}

interface VarintReadResult {
  value: number;
  nextOffset: number;
}

function readProtobufVarint(bytes: Uint8Array, offset: number, end: number): VarintReadResult | null {
  let result = 0;
  let shift = 0;
  let pos = offset;

  while (pos < end && shift <= 63) {
    const byte = bytes[pos++];
    // Keep JS number precision safe for tag/length varints (<= 53 bits)
    if (shift < 53) {
      result += (byte & 0x7f) * 2 ** shift;
    }
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7;
  }

  return null;
}

function validateMvtLayerMessage(bytes: Uint8Array, start: number, end: number): boolean {
  let pos = start;
  let hasNonEmptyName = false;

  while (pos < end) {
    const tag = readProtobufVarint(bytes, pos, end);
    if (!tag) return false;
    pos = tag.nextOffset;

    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 0x07;
    if (fieldNumber < 1) return false;

    if (wireType === 0) {
      const val = readProtobufVarint(bytes, pos, end);
      if (!val) return false;
      pos = val.nextOffset;
    } else if (wireType === 1) {
      if (pos + 8 > end) return false;
      pos += 8;
    } else if (wireType === 2) {
      const len = readProtobufVarint(bytes, pos, end);
      if (!len || !Number.isSafeInteger(len.value) || len.value < 0) return false;
      pos = len.nextOffset;
      if (pos + len.value > end) return false;
      if (fieldNumber === 1 && len.value > 0) {
        hasNonEmptyName = true;
      }
      pos += len.value;
    } else if (wireType === 5) {
      if (pos + 4 > end) return false;
      pos += 4;
    } else {
      return false;
    }
  }

  return pos === end && hasNonEmptyName;
}

function validateMvtProtobufBytes(bytes: Uint8Array): { ok: true; layerCount: number } | MvtValidationFailure {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'MVT protobuf payload is empty' };
  }

  let pos = 0;
  const end = bytes.byteLength;
  let layerCount = 0;

  while (pos < end) {
    const tag = readProtobufVarint(bytes, pos, end);
    if (!tag) {
      return { ok: false, reason: 'Invalid protobuf varint tag in tile payload' };
    }
    pos = tag.nextOffset;

    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 0x07;
    if (fieldNumber < 1) {
      return { ok: false, reason: `Invalid protobuf field number ${fieldNumber}` };
    }

    if (wireType === 0) {
      const val = readProtobufVarint(bytes, pos, end);
      if (!val) return { ok: false, reason: 'Truncated protobuf varint field' };
      pos = val.nextOffset;
    } else if (wireType === 1) {
      if (pos + 8 > end) return { ok: false, reason: 'Truncated protobuf 64-bit field' };
      pos += 8;
    } else if (wireType === 2) {
      const len = readProtobufVarint(bytes, pos, end);
      if (!len || !Number.isSafeInteger(len.value) || len.value < 0) {
        return { ok: false, reason: 'Invalid protobuf length-delimited field length' };
      }
      pos = len.nextOffset;
      if (pos + len.value > end) {
        return { ok: false, reason: 'Truncated protobuf length-delimited field' };
      }
      if (fieldNumber === 3) {
        if (!validateMvtLayerMessage(bytes, pos, pos + len.value)) {
          return { ok: false, reason: 'Invalid MVT Layer message (field 3)' };
        }
        layerCount += 1;
      }
      pos += len.value;
    } else if (wireType === 5) {
      if (pos + 4 > end) return { ok: false, reason: 'Truncated protobuf 32-bit field' };
      pos += 4;
    } else {
      return { ok: false, reason: `Unsupported protobuf wire type ${wireType}` };
    }
  }

  if (layerCount === 0) {
    return { ok: false, reason: 'Tile protobuf contains no MVT layers (field 3)' };
  }

  return { ok: true, layerCount };
}

/**
 * Validate that tile bytes are non-empty and represent either gzip-compressed
 * MVT protobuf bytes or raw MVT protobuf bytes.
 */
export function validateMvtTileBytes(data: ArrayBuffer | Uint8Array): MvtValidationResult {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'Tile payload is empty (0 bytes)' };
  }

  const isGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    let inflated: Uint8Array;
    try {
      inflated = zlib.gunzipSync(bytes);
    } catch {
      return { ok: false, reason: 'Tile payload starts with gzip magic bytes but failed gunzip decompression' };
    }
    const inner = validateMvtProtobufBytes(inflated);
    if (!inner.ok) {
      return { ok: false, reason: `Gzipped payload is not valid MVT protobuf: ${inner.reason}` };
    }
    return { ok: true, format: 'gzip-mvt', layerCount: inner.layerCount };
  }

  const parsed = validateMvtProtobufBytes(bytes);
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, format: 'mvt', layerCount: parsed.layerCount };
}

function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Expected non-negative integer for ${label}, received "${raw}"`);
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Value out of range for ${label}`);
  }
  return value;
}

/**
 * Parse CLI arguments: <sas-url> [--tile z/x/y | --z Z [--x X --y Y]]
 */
export function parseCliArgs(argv: string[]): ParsedCliArgs {
  let url: string | undefined;
  let z: number | undefined;
  let x: number | undefined;
  let y: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tile' || arg.startsWith('--tile=')) {
      const value = arg.includes('=') ? arg.slice('--tile='.length) : argv[++i];
      if (!value) throw new Error('Missing value for --tile (expected z/x/y)');
      const parts = value.split('/');
      if (parts.length !== 3) {
        throw new Error(`Invalid --tile value "${value}" (expected z/x/y)`);
      }
      z = parseNonNegativeInt(parts[0], 'z');
      x = parseNonNegativeInt(parts[1], 'x');
      y = parseNonNegativeInt(parts[2], 'y');
    } else if (arg === '--z' || arg.startsWith('--z=')) {
      const value = arg.includes('=') ? arg.slice('--z='.length) : argv[++i];
      if (!value) throw new Error('Missing value for --z');
      z = parseNonNegativeInt(value, '--z');
    } else if (arg === '--x' || arg.startsWith('--x=')) {
      const value = arg.includes('=') ? arg.slice('--x='.length) : argv[++i];
      if (!value) throw new Error('Missing value for --x');
      x = parseNonNegativeInt(value, '--x');
    } else if (arg === '--y' || arg.startsWith('--y=')) {
      const value = arg.includes('=') ? arg.slice('--y='.length) : argv[++i];
      if (!value) throw new Error('Missing value for --y');
      y = parseNonNegativeInt(value, '--y');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!url) {
      url = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  if (!url) {
    throw new Error('Missing required PMTiles archive URL');
  }

  if ((x !== undefined) !== (y !== undefined)) {
    throw new Error('Both --x and --y must be provided together');
  }
  if (x !== undefined && z === undefined) {
    throw new Error('--z is required when specifying --x and --y');
  }

  const tileOverride: TileOverride | undefined =
    z !== undefined || x !== undefined || y !== undefined ? { z, x, y } : undefined;

  return { url, tileOverride };
}

function printUsage(logger: SmokeLogger): void {
  logger.error('Usage: npx tsx scripts/pmtiles-smoke-test.ts <sas-url> [--tile z/x/y | --z Z [--x X --y Y]]');
  logger.error('');
  logger.error('Example:');
  logger.error('  npx tsx scripts/pmtiles-smoke-test.ts "https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles?<sas-query>"');
}

/**
 * Execute the PMTiles Range + SAS smoke test against the given archive URL.
 */
export async function runPmtilesSmokeTest(options: SmokeTestOptions): Promise<SmokeTestResult> {
  const logger: SmokeLogger = options.logger ?? {
    log: (msg: string) => console.log(msg),
    error: (msg: string) => console.error(msg),
  };

  const redactedUrl = redactUrl(options.url);
  logger.log(`[SMOKE] Testing PMTiles archive at: ${redactedUrl}`);
  logger.log('');

  // Test 1: Fetch and validate archive header
  logger.log('[SMOKE] Test 1: Fetching archive header...');
  const client = new PMTiles(options.url);
  let header: Header;
  try {
    header = await client.getHeader();
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, options.url);
    logger.error(`[SMOKE]   FAILED to fetch archive header: ${safeErr}`);
    logger.error('[SMOKE]   Range + SAS authentication is NOT working.');
    return { ok: false, exitCode: 1, redactedUrl, reason: safeErr };
  }

  logger.log('[SMOKE]   Header fetched successfully:');
  logger.log(`[SMOKE]     tileType: ${TileType[header.tileType] ?? header.tileType} (${header.tileType})`);
  logger.log(`[SMOKE]     minZoom: ${header.minZoom}, maxZoom: ${header.maxZoom}`);
  logger.log(`[SMOKE]     numAddressedTiles: ${header.numAddressedTiles}, numTileContents: ${header.numTileContents}`);
  logger.log(`[SMOKE]     bounds: [${header.minLon}, ${header.minLat}] - [${header.maxLon}, ${header.maxLat}]`);

  if (header.tileType !== TileType.Mvt) {
    const reason = `Archive tileType is ${TileType[header.tileType] ?? header.tileType} (${header.tileType}), expected MVT (${TileType.Mvt})`;
    logger.error(`[SMOKE]   FAILED header validation: ${reason}`);
    return { ok: false, exitCode: 1, redactedUrl, reason };
  }

  if (header.numAddressedTiles <= 0) {
    const reason = `Archive contains no addressed tiles (numAddressedTiles=${header.numAddressedTiles})`;
    logger.error(`[SMOKE]   FAILED header validation: ${reason}`);
    return { ok: false, exitCode: 1, redactedUrl, reason };
  }

  // Test 2: Compute an in-bounds sample tile coordinate and fetch it
  let targetTile: TileCoord;
  try {
    targetTile = computeSampleTile(header, options.tileOverride);
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, options.url);
    logger.error(`[SMOKE]   FAILED to compute sample tile coordinate: ${safeErr}`);
    return { ok: false, exitCode: 1, redactedUrl, reason: safeErr };
  }

  logger.log(`[SMOKE] Test 2: Fetching tile z=${targetTile.z} x=${targetTile.x} y=${targetTile.y}...`);
  let tileData: ArrayBuffer;
  try {
    const result = await client.getZxy(targetTile.z, targetTile.x, targetTile.y);
    if (!result) {
      const reason = `Tile z=${targetTile.z} x=${targetTile.x} y=${targetTile.y} not found in archive`;
      logger.error(`[SMOKE]   FAILED: ${reason}`);
      return { ok: false, exitCode: 1, redactedUrl, tile: targetTile, reason };
    }
    tileData = result.data;
    if (tileData.byteLength === 0) {
      const reason = `Tile z=${targetTile.z} x=${targetTile.x} y=${targetTile.y} is empty (0 bytes)`;
      logger.error(`[SMOKE]   FAILED: ${reason}`);
      return { ok: false, exitCode: 1, redactedUrl, tile: targetTile, byteLength: 0, reason };
    }
    logger.log(`[SMOKE]   Tile fetched: ${tileData.byteLength} bytes`);
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, options.url);
    logger.error(`[SMOKE]   FAILED to fetch tile: ${safeErr}`);
    logger.error('[SMOKE]   Range + SAS authentication is NOT working for tile requests.');
    return { ok: false, exitCode: 1, redactedUrl, tile: targetTile, reason: safeErr };
  }

  // Test 3: Validate gzip or protobuf MVT payload bytes
  logger.log('[SMOKE] Test 3: Validating MVT tile payload...');
  const validation = validateMvtTileBytes(tileData);
  if (!validation.ok) {
    logger.error(`[SMOKE]   FAILED MVT validation: ${validation.reason}`);
    return {
      ok: false,
      exitCode: 1,
      redactedUrl,
      tile: targetTile,
      byteLength: tileData.byteLength,
      reason: validation.reason,
    };
  }

  logger.log(
    `[SMOKE]   Tile payload verified as valid ${validation.format} (${validation.layerCount} layer${validation.layerCount === 1 ? '' : 's'}).`,
  );
  logger.log('');
  logger.log('[SMOKE] All tests passed — Range + SAS authentication works with PMTiles archive.');
  return {
    ok: true,
    exitCode: 0,
    redactedUrl,
    tile: targetTile,
    byteLength: tileData.byteLength,
    format: validation.format,
  };
}

export async function main(argv: string[] = process.argv.slice(2), logger?: SmokeLogger): Promise<0 | 1> {
  const activeLogger: SmokeLogger = logger ?? {
    log: (msg: string) => console.log(msg),
    error: (msg: string) => console.error(msg),
  };

  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    activeLogger.error(`[SMOKE] ${sanitizeErrorMessage(err)}`);
    printUsage(activeLogger);
    return 1;
  }

  const result = await runPmtilesSmokeTest({
    url: parsed.url,
    tileOverride: parsed.tileOverride,
    logger: activeLogger,
  });
  return result.exitCode;
}

const invokedDirectly =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main()
    .then((exitCode) => {
      process.exit(exitCode);
    })
    .catch((err: unknown) => {
      console.error(`[SMOKE] Unexpected error: ${sanitizeErrorMessage(err)}`);
      process.exit(1);
    });
}
