/**
 * ============================================================
 * FILE: scripts/pmtiles-smoke-test.ts
 * PURPOSE:
 *   Hardened smoke test for HTTP Range (+ optional SAS) delivery
 *   against a PMTiles v3 MVT archive. Verifies archive header metadata,
 *   fetches an in-bounds tile derived from the header (or CLI overrides),
 *   validates MVT protobuf/gzip payload framing, and fails closed without
 *   ever logging query credentials, userinfo, or URL fragments.
 *
 * RESPONSIBILITIES:
 *   - Redact query strings, userinfo, and fragments from all URLs and errors
 *   - Fetch and validate PMTiles v3 header (TileType.Mvt, numAddressedTiles > 0)
 *   - Derive an in-bounds (z, x, y) tile from header zoom/center/bounds or CLI flags
 *   - Fetch the target tile via HTTP Range and validate gzip/protobuf MVT framing
 *   - Exit non-zero whenever header, tile presence, or payload validation fails
 *
 * ARCHITECTURE ROLE:
 *   Operator pre-production verification CLI (`npm run smoke:pmtiles`) and
 *   reusable helper imported by `scripts/smoke-test-deployment.ts` when
 *   `PMTILES_SMOKE_EXPECT_ENABLED=true`.
 *
 * KEY ELEMENTS:
 *   - redactUrl / sanitizeErrorMessage
 *   - lonLatToTile / selectProbeTile / parseSmokeCliArgs
 *   - validateMvtPayload
 *   - runPmtilesSmokeTest
 *
 * DEPENDENCIES:
 *   - pmtiles (^4.5.0)
 *   - node:zlib, node:url
 *
 * DATA FLOW:
 *   Input:  PMTiles archive URL + optional --z/--zoom, --x, --y CLI flags
 *   Output: Redacted header/tile diagnostics and fail-closed exit code (0 or 1)
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created for PBI-051 smoke testing.
 *   - 2026-12-28: Hardened to redact SAS/userinfo/fragments, derive in-bounds
 *     tile coordinates from header metadata (replacing hardcoded z=0), validate
 *     MVT protobuf/gzip framing instead of ASCII 'MVT\x02', and fail closed.
 *
 * AI AGENT NOTES:
 *   - Run with: npm run smoke:pmtiles -- <archive-or-sas-url> [--z N] [--x N --y N]
 *   - Never log raw URLs or unredacted error messages that may contain SAS tokens.
 *   - Exit 0 only when header, tile presence, and MVT payload validation all pass.
 * ============================================================
 */
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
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

export interface SmokeCliArgs {
  url: string;
  tileOverride: TileOverride;
}

export interface MvtValidationSuccess {
  ok: true;
  compressed: boolean;
  byteLength: number;
  layers: string[];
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

export interface PmtilesSmokeResult {
  ok: boolean;
  redactedUrl: string;
  tile?: TileCoord;
  layers?: string[];
  error?: string;
}

const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;
const MAX_MERCATOR_LAT = 85.05112878;

/**
 * Strip userinfo, query parameters, and fragments from a URL before logging.
 */
export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    const withoutFragment = rawUrl.split('#', 1)[0] ?? '';
    const withoutQuery = withoutFragment.split('?', 1)[0] ?? '';
    return withoutQuery.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@]+@/g, '$1');
  }
}

/**
 * Redact any URLs, query parameters, userinfo, or SAS signatures from error text.
 */
export function sanitizeErrorMessage(err: unknown, rawUrl?: string): string {
  let text = err instanceof Error ? err.message : String(err);
  if (rawUrl) {
    text = text.split(rawUrl).join(redactUrl(rawUrl));
  }
  text = text.replace(/https?:\/\/[^\s'"<>]+/gi, (match) => redactUrl(match));
  text = text.replace(/([?&])(sig|sv|se|st|sp|sr|skoid|sktid|skt|ske|sks|skv)=[^&\s'"<>]*/gi, '$1$2=[REDACTED]');
  return text;
}

/**
 * Convert EPSG:4326 (lon, lat) at zoom z into Web Mercator XYZ tile indices.
 */
export function lonLatToTile(lon: number, lat: number, z: number): TileCoord {
  const n = 2 ** z;
  const clampedLon = Math.max(-180, Math.min(180, lon));
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((clampedLon + 180) / 360) * n)));
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n),
    ),
  );
  return { z, x, y };
}

function isPointInsideBounds(lon: number, lat: number, header: Header): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return false;
  if (header.minLon <= header.maxLon && header.minLat <= header.maxLat) {
    return lon >= header.minLon && lon <= header.maxLon && lat >= header.minLat && lat <= header.maxLat;
  }
  return true;
}

/**
 * Derive a target (z, x, y) tile coordinate from PMTiles header zoom/center/bounds,
 * honoring optional CLI zoom and tile overrides.
 */
export function selectProbeTile(header: Header, override: TileOverride = {}): TileCoord {
  let z: number;
  if (override.z !== undefined) {
    z = override.z;
  } else if (
    Number.isInteger(header.centerZoom) &&
    header.centerZoom >= header.minZoom &&
    header.centerZoom <= header.maxZoom
  ) {
    z = header.centerZoom;
  } else {
    z = header.minZoom;
  }

  if (override.x !== undefined && override.y !== undefined) {
    return { z, x: override.x, y: override.y };
  }

  const hasValidCenter =
    isPointInsideBounds(header.centerLon, header.centerLat, header) &&
    !(header.centerLon === 0 && header.centerLat === 0 && (header.minLon > 0 || header.maxLon < 0 || header.minLat > 0 || header.maxLat < 0));

  const targetLon = hasValidCenter ? header.centerLon : (header.minLon + header.maxLon) / 2;
  const targetLat = hasValidCenter ? header.centerLat : (header.minLat + header.maxLat) / 2;

  return lonLatToTile(targetLon, targetLat, z);
}

function readProtobufVarint(bytes: Uint8Array, startOffset: number): { value: number; nextOffset: number } | null {
  let offset = startOffset;
  let value = 0;
  let shift = 0;
  while (offset < bytes.length && shift <= 35) {
    const byte = bytes[offset++];
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: offset };
    }
    shift += 7;
  }
  return null;
}

function validateMvtLayerMessage(bytes: Uint8Array): { ok: true; name: string } | { ok: false; reason: string } {
  let offset = 0;
  let layerName: string | null = null;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  while (offset < bytes.length) {
    const key = readProtobufVarint(bytes, offset);
    if (!key || key.value === 0) {
      return { ok: false, reason: 'Invalid protobuf key inside MVT Layer message.' };
    }
    offset = key.nextOffset;
    const fieldNumber = Math.floor(key.value / 8);
    const wireType = key.value & 0x07;
    if (fieldNumber === 0) {
      return { ok: false, reason: 'Zero protobuf field number inside MVT Layer message.' };
    }

    if (wireType === 0) {
      const val = readProtobufVarint(bytes, offset);
      if (!val) return { ok: false, reason: 'Truncated varint inside MVT Layer message.' };
      offset = val.nextOffset;
    } else if (wireType === 1) {
      if (offset + 8 > bytes.length) return { ok: false, reason: 'Truncated 64-bit field inside MVT Layer message.' };
      offset += 8;
    } else if (wireType === 2) {
      const len = readProtobufVarint(bytes, offset);
      if (!len || offset + len.value > bytes.length) {
        return { ok: false, reason: 'Truncated length-delimited field inside MVT Layer message.' };
      }
      offset = len.nextOffset;
      const slice = bytes.subarray(offset, offset + len.value);
      offset += len.value;
      if (fieldNumber === 1) {
        try {
          layerName = decoder.decode(slice);
        } catch {
          return { ok: false, reason: 'MVT Layer name is not valid UTF-8.' };
        }
      }
    } else if (wireType === 5) {
      if (offset + 4 > bytes.length) return { ok: false, reason: 'Truncated 32-bit field inside MVT Layer message.' };
      offset += 4;
    } else {
      return { ok: false, reason: `Unsupported protobuf wire type ${wireType} inside MVT Layer message.` };
    }
  }

  if (!layerName || layerName.trim().length === 0) {
    return { ok: false, reason: 'MVT Layer message is missing a non-empty name (field 1).' };
  }
  return { ok: true, name: layerName };
}

/**
 * Validate non-empty tile bytes as gzip-framed or raw protobuf Mapbox Vector Tile (MVT).
 */
export function validateMvtPayload(input: ArrayBuffer | Uint8Array): MvtValidationResult {
  const rawBytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (rawBytes.byteLength === 0) {
    return { ok: false, reason: 'Tile payload is empty (0 bytes).' };
  }

  let compressed = false;
  let payload = rawBytes;
  if (rawBytes.byteLength >= 2 && rawBytes[0] === GZIP_MAGIC_0 && rawBytes[1] === GZIP_MAGIC_1) {
    compressed = true;
    try {
      payload = new Uint8Array(zlib.gunzipSync(rawBytes));
    } catch (err) {
      return {
        ok: false,
        reason: `Gzip decompression failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (payload.byteLength === 0) {
      return { ok: false, reason: 'Decompressed gzip tile payload is empty (0 bytes).' };
    }
  }

  let offset = 0;
  const layers: string[] = [];

  while (offset < payload.length) {
    const key = readProtobufVarint(payload, offset);
    if (!key || key.value === 0) {
      return { ok: false, reason: 'Tile payload is not valid protobuf (invalid field tag).' };
    }
    offset = key.nextOffset;
    const fieldNumber = Math.floor(key.value / 8);
    const wireType = key.value & 0x07;
    if (fieldNumber === 0) {
      return { ok: false, reason: 'Tile payload contains invalid protobuf field number 0.' };
    }

    if (wireType === 0) {
      const val = readProtobufVarint(payload, offset);
      if (!val) return { ok: false, reason: 'Tile payload contains a truncated varint.' };
      offset = val.nextOffset;
    } else if (wireType === 1) {
      if (offset + 8 > payload.length) return { ok: false, reason: 'Tile payload contains a truncated 64-bit field.' };
      offset += 8;
    } else if (wireType === 2) {
      const len = readProtobufVarint(payload, offset);
      if (!len || offset + len.value > payload.length) {
        return { ok: false, reason: 'Tile payload contains a truncated length-delimited field.' };
      }
      offset = len.nextOffset;
      const slice = payload.subarray(offset, offset + len.value);
      offset += len.value;
      if (fieldNumber === 3) {
        const layerResult = validateMvtLayerMessage(slice);
        if (!layerResult.ok) return layerResult;
        layers.push(layerResult.name);
      }
    } else if (wireType === 5) {
      if (offset + 4 > payload.length) return { ok: false, reason: 'Tile payload contains a truncated 32-bit field.' };
      offset += 4;
    } else {
      return { ok: false, reason: `Tile payload contains unsupported protobuf wire type ${wireType}.` };
    }
  }

  if (layers.length === 0) {
    return { ok: false, reason: 'Protobuf payload contains no MVT Layer messages (field 3).' };
  }

  return {
    ok: true,
    compressed,
    byteLength: rawBytes.byteLength,
    layers,
  };
}

function parseNonNegativeInt(raw: string, flagName: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid integer value for ${flagName}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid integer value for ${flagName}`);
  }
  return value;
}

/**
 * Parse CLI arguments: <archive-url> [--z|--zoom <n>] [--x <n>] [--y <n>].
 */
export function parseSmokeCliArgs(argv: string[]): SmokeCliArgs {
  let url: string | undefined;
  const tileOverride: TileOverride = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--z' || token === '--zoom') {
      const next = argv[++i];
      if (!next) throw new Error(`Missing value for ${token}`);
      tileOverride.z = parseNonNegativeInt(next, token);
    } else if (token.startsWith('--z=') || token.startsWith('--zoom=')) {
      const [flag, val] = token.split('=', 2);
      tileOverride.z = parseNonNegativeInt(val ?? '', flag);
    } else if (token === '--x') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --x');
      tileOverride.x = parseNonNegativeInt(next, '--x');
    } else if (token.startsWith('--x=')) {
      tileOverride.x = parseNonNegativeInt(token.slice(4), '--x');
    } else if (token === '--y') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --y');
      tileOverride.y = parseNonNegativeInt(next, '--y');
    } else if (token.startsWith('--y=')) {
      tileOverride.y = parseNonNegativeInt(token.slice(4), '--y');
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown flag: ${token}`);
    } else if (!url) {
      url = token;
    } else {
      throw new Error(`Unexpected positional argument: ${redactUrl(token)}`);
    }
  }

  if (!url) {
    throw new Error('Missing PMTiles archive URL.');
  }
  if ((tileOverride.x !== undefined) !== (tileOverride.y !== undefined)) {
    throw new Error('Both --x and --y must be provided together.');
  }

  return { url, tileOverride };
}

/**
 * Execute the PMTiles header + tile + MVT framing smoke test.
 * Never logs raw query parameters, userinfo, or fragments.
 */
export async function runPmtilesSmokeTest(options: {
  url: string;
  tileOverride?: TileOverride;
  logger?: SmokeLogger;
}): Promise<PmtilesSmokeResult> {
  const logger: SmokeLogger = options.logger ?? {
    log: (msg) => console.log(msg),
    error: (msg) => console.error(msg),
  };
  const rawUrl = options.url;
  const safeUrl = redactUrl(rawUrl);

  logger.log(`[SMOKE] Testing PMTiles archive at: ${safeUrl}`);
  logger.log('');

  // Test 1: Fetch and validate archive header
  logger.log('[SMOKE] Test 1: Fetching archive header...');
  const client = new PMTiles(rawUrl);
  let header: Header;
  try {
    header = await client.getHeader();
    logger.log('[SMOKE]   Header fetched successfully:');
    logger.log(`[SMOKE]     tileType: ${TileType[header.tileType] ?? header.tileType} (${header.tileType})`);
    logger.log(`[SMOKE]     minZoom: ${header.minZoom}, maxZoom: ${header.maxZoom}`);
    logger.log(`[SMOKE]     numAddressedTiles: ${header.numAddressedTiles}, numTileContents: ${header.numTileContents}`);
    logger.log(`[SMOKE]     bounds: [${header.minLon}, ${header.minLat}] - [${header.maxLon}, ${header.maxLat}]`);
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, rawUrl);
    logger.error(`[SMOKE]   FAILED to fetch archive header: ${safeErr}`);
    logger.error('[SMOKE]   Range request or archive authentication failed.');
    return { ok: false, redactedUrl: safeUrl, error: safeErr };
  }

  if (header.tileType !== TileType.Mvt) {
    const msg = `Archive tileType is ${TileType[header.tileType] ?? header.tileType} (${header.tileType}), expected Mvt (${TileType.Mvt}).`;
    logger.error(`[SMOKE]   FAILED header validation: ${msg}`);
    return { ok: false, redactedUrl: safeUrl, error: msg };
  }

  if (!Number.isFinite(header.numAddressedTiles) || header.numAddressedTiles <= 0) {
    const msg = `Archive numAddressedTiles is ${header.numAddressedTiles}, expected > 0.`;
    logger.error(`[SMOKE]   FAILED header validation: ${msg}`);
    return { ok: false, redactedUrl: safeUrl, error: msg };
  }

  if (header.minZoom > header.maxZoom) {
    const msg = `Archive zoom range is invalid: minZoom (${header.minZoom}) > maxZoom (${header.maxZoom}).`;
    logger.error(`[SMOKE]   FAILED header validation: ${msg}`);
    return { ok: false, redactedUrl: safeUrl, error: msg };
  }

  // Test 2: Derive or apply target tile coordinate and fetch tile via Range
  const target = selectProbeTile(header, options.tileOverride);
  logger.log(`[SMOKE] Test 2: Fetching tile z=${target.z} x=${target.x} y=${target.y}...`);
  let tileData: ArrayBuffer;
  try {
    const result = await client.getZxy(target.z, target.x, target.y);
    if (!result || !result.data || result.data.byteLength === 0) {
      const msg = `Tile z=${target.z} x=${target.x} y=${target.y} is missing or empty in archive.`;
      logger.error(`[SMOKE]   FAILED tile fetch: ${msg}`);
      return { ok: false, redactedUrl: safeUrl, tile: target, error: msg };
    }
    tileData = result.data;
    logger.log(`[SMOKE]   Tile fetched: ${tileData.byteLength} bytes`);
  } catch (err) {
    const safeErr = sanitizeErrorMessage(err, rawUrl);
    logger.error(`[SMOKE]   FAILED to fetch tile z=${target.z} x=${target.x} y=${target.y}: ${safeErr}`);
    return { ok: false, redactedUrl: safeUrl, tile: target, error: safeErr };
  }

  // Test 3: Validate gzip/protobuf MVT payload framing
  logger.log('[SMOKE] Test 3: Validating MVT payload framing...');
  const validation = validateMvtPayload(tileData);
  if (!validation.ok) {
    logger.error(`[SMOKE]   FAILED MVT validation: ${validation.reason}`);
    return { ok: false, redactedUrl: safeUrl, tile: target, error: validation.reason };
  }

  logger.log(
    `[SMOKE]   Valid MVT payload (${validation.compressed ? 'gzip+protobuf' : 'protobuf'}, ${validation.byteLength} bytes, layers: ${validation.layers.join(', ')}).`,
  );
  logger.log('');
  logger.log('[SMOKE] All tests passed — PMTiles Range delivery and MVT framing verified.');
  return {
    ok: true,
    redactedUrl: safeUrl,
    tile: target,
    layers: validation.layers,
  };
}

function printUsage(): void {
  console.error('Usage: npx tsx scripts/pmtiles-smoke-test.ts <archive-or-sas-url> [--z <zoom>] [--x <tileX> --y <tileY>]');
  console.error('');
  console.error('Example:');
  console.error('  npm run smoke:pmtiles -- "https://capewisefddev.blob.core.windows.net/tiles/coct-cadastre-v2026-11-04.pmtiles"');
  console.error('  npm run smoke:pmtiles -- "https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles?sp=r&..." --z 12');
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  let parsed: SmokeCliArgs;
  try {
    parsed = parseSmokeCliArgs(argv);
  } catch (err) {
    console.error(`[SMOKE] ${sanitizeErrorMessage(err)}`);
    printUsage();
    process.exit(1);
    return;
  }

  const result = await runPmtilesSmokeTest({
    url: parsed.url,
    tileOverride: parsed.tileOverride,
  });

  process.exit(result.ok ? 0 : 1);
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch((err) => {
    console.error('[SMOKE] Unexpected error:', sanitizeErrorMessage(err));
    process.exit(1);
  });
}
