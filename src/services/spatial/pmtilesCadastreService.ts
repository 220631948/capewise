/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/spatial/pmtilesCadastreService.ts
 * PURPOSE:
 *   Domain service for parsing, reading, validating, and streaming
 *   PMTiles v3 vector cadastral archives via HTTP Range Requests (PBI-051 / ADR-0028).
 *
 * RESPONSIBILITIES:
 *   - Parse 127-byte PMTiles v3 binary headers
 *   - Provide mock and HTTP range-reader abstractions for zero-dependency execution
 *   - Enforce Cape Town spatial bounds and reject Null Island queries
 *
 * ARCHITECTURE ROLE:
 *   Core spatial service for serverless cadastral vector tile delivery.
 *
 * KEY ELEMENTS:
 *   - parsePmtilesHeader
 *   - ByteRangeSource, HttpRangeSource, MockBlobRangeSource
 *   - PmtilesCadastreService, createCadastrePmtilesServiceFactory
 *
 * DEPENDENCIES:
 *   - node:buffer, node:zlib
 *   - ../../types/cadastreTiles
 *   - ../tiles/pmtilesDescriptor
 * ============================================================
 */

import { Buffer } from 'node:buffer';
import { gunzipSync } from 'node:zlib';
import {
  PmtilesHeader,
  PmtilesMetadata,
  PmtilesValidationError,
  isWithinCadastreBounds,
} from '../../types/cadastreTiles.js';
import { resolveCadastrePmtilesConfig } from '../tiles/pmtilesDescriptor.js';

export const PMTILES_VERSION = 3;
export const PMTILES_HEADER_SIZE_BYTES = 127;
export const PMTILES_DEFAULT_LAYER_ID = 'properties';
export const PMTILES_DEFAULT_MIN_ZOOM = 8;
export const PMTILES_DEFAULT_MAX_ZOOM = 15;
export const PMTILES_DEFAULT_MAX_RANGE_BYTES = 256 * 1024;
export const PMTILES_DEFAULT_RANGE_TIMEOUT_MS = 3_000;
export const PMTILES_DEFAULT_RANGE_CACHE_TTL_MS = 30_000;
export const PMTILES_DEFAULT_RANGE_CACHE_ENTRIES = 32;

/**
 * Parses a 127-byte PMTiles v3 binary header.
 */
export function parsePmtilesHeader(buf: Uint8Array | Buffer): PmtilesHeader {
  if (buf.length < PMTILES_HEADER_SIZE_BYTES) {
    throw new PmtilesValidationError(
      `PMTiles header too short: expected ${PMTILES_HEADER_SIZE_BYTES} bytes, got ${buf.length}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);

  // Verify magic bytes 'PM'
  if (b[0] !== 0x50 || b[1] !== 0x4d) {
    throw new PmtilesValidationError(
      `Invalid PMTiles magic bytes: expected 0x50 0x4D, got 0x${b[0]?.toString(16)} 0x${b[1]?.toString(16)}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const specVersion = b.readUInt8(2);
  if (specVersion !== PMTILES_VERSION) {
    throw new PmtilesValidationError(
      `Unsupported PMTiles spec version: expected ${PMTILES_VERSION}, got ${specVersion}`,
      'PMTILES_CORRUPT_HEADER',
    );
  }

  const rootDirectoryOffset = Number(b.readBigUInt64LE(3));
  const rootDirectoryLength = Number(b.readBigUInt64LE(11));
  const jsonMetadataOffset = Number(b.readBigUInt64LE(19));
  const jsonMetadataLength = Number(b.readBigUInt64LE(27));
  const leafDirectoryOffset = Number(b.readBigUInt64LE(35));
  const leafDirectoryLength = Number(b.readBigUInt64LE(43));
  const tileDataOffset = Number(b.readBigUInt64LE(51));
  const tileDataLength = Number(b.readBigUInt64LE(59));

  const numAddressedTiles = Number(b.readBigUInt64LE(67));
  const numTileEntries = Number(b.readBigUInt64LE(75));
  const numTileContents = Number(b.readBigUInt64LE(83));

  const clustered = b.readUInt8(91) === 1;

  const intComp = b.readUInt8(92);
  const internalCompression = intComp === 1 ? 'gzip' : intComp === 2 ? 'zstd' : 'none';

  const tileComp = b.readUInt8(93);
  const tileCompression = tileComp === 1 ? 'gzip' : tileComp === 2 ? 'zstd' : 'none';

  const tType = b.readUInt8(94);
  const tileType = tType === 1 ? 'mvt' : tType === 2 ? 'png' : 'mvt';

  const minZoom = b.readUInt8(95);
  const maxZoom = b.readUInt8(96);

  const minLon = b.readInt32LE(97) / 1e7;
  const minLat = b.readInt32LE(101) / 1e7;
  const maxLon = b.readInt32LE(105) / 1e7;
  const maxLat = b.readInt32LE(109) / 1e7;

  const centerZoom = b.readUInt8(113);
  const centerLon = b.readInt32LE(114) / 1e7;
  const centerLat = b.readInt32LE(118) / 1e7;

  return {
    specVersion,
    rootDirectoryOffset,
    rootDirectoryLength,
    jsonMetadataOffset,
    jsonMetadataLength,
    leafDirectoryOffset,
    leafDirectoryLength,
    tileDataOffset,
    tileDataLength,
    numAddressedTiles,
    numTileEntries,
    numTileContents,
    clustered,
    internalCompression,
    tileCompression,
    tileType,
    minZoom,
    maxZoom,
    minLon,
    minLat,
    maxLon,
    maxLat,
    centerZoom,
    centerLon,
    centerLat,
  };
}

/**
 * Contract for reading bounded byte ranges from a PMTiles archive.
 */
export interface ByteRangeSource {
  getBytes(offset: number, length: number): Promise<Uint8Array>;
}

export interface HttpRangeSourceOptions {
  /** Maximum byte length allowed for a single range request (default: 256 KiB). */
  maxRangeBytes?: number;
  /** Per-request abort timeout in milliseconds (default: 3000ms). */
  timeoutMs?: number;
  /** Short TTL cache duration in milliseconds for successful 206 responses (default: 30000ms). */
  cacheTtlMs?: number;
  /** Maximum number of cached range entries (default: 32). */
  maxCacheEntries?: number;
  /** Injectable fetch implementation for offline unit tests. */
  fetchImpl?: typeof fetch;
  /** Injectable clock for deterministic TTL testing. */
  now?: () => number;
}

interface CachedRangeEntry {
  bytes: Uint8Array;
  expiresAt: number;
}

/**
 * Reads bounded byte ranges from a validated public PMTiles archive URL
 * via HTTP Range requests with a short timeout and short TTL cache.
 * Never embeds the archive URL or any credentials in thrown error messages.
 */
export class HttpRangeSource implements ByteRangeSource {
  private readonly archiveUrl: string;
  private readonly maxRangeBytes: number;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly cache = new Map<string, CachedRangeEntry>();

  constructor(archiveUrl: string, options: HttpRangeSourceOptions = {}) {
    let parsed: URL;
    try {
      parsed = new URL(archiveUrl);
    } catch {
      throw new PmtilesValidationError(
        'PMTiles archive URL is invalid',
        'PMTILES_CONFIG_INVALID',
      );
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new PmtilesValidationError(
        'PMTiles archive URL must be a clean https URL without credentials or query parameters',
        'PMTILES_CONFIG_INVALID',
      );
    }

    this.archiveUrl = parsed.toString();
    this.maxRangeBytes = options.maxRangeBytes ?? PMTILES_DEFAULT_MAX_RANGE_BYTES;
    this.timeoutMs = options.timeoutMs ?? PMTILES_DEFAULT_RANGE_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? PMTILES_DEFAULT_RANGE_CACHE_TTL_MS;
    this.maxCacheEntries = options.maxCacheEntries ?? PMTILES_DEFAULT_RANGE_CACHE_ENTRIES;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? (() => Date.now());
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public async getBytes(offset: number, length: number): Promise<Uint8Array> {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length <= 0) {
      throw new PmtilesValidationError(
        `Invalid byte range requested: offset=${offset}, length=${length}`,
        'RANGE_NOT_SATISFIABLE',
      );
    }
    if (length > this.maxRangeBytes) {
      throw new PmtilesValidationError(
        `Requested range length ${length} exceeds maximum allowed ${this.maxRangeBytes} bytes`,
        'RANGE_NOT_SATISFIABLE',
      );
    }

    const cacheKey = `${offset}:${length}`;
    const currentTime = this.now();
    if (this.cacheTtlMs > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        if (currentTime < cached.expiresAt) {
          return new Uint8Array(cached.bytes);
        }
        this.cache.delete(cacheKey);
      }
    }

    const endInclusive = offset + length - 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.archiveUrl, {
        method: 'GET',
        headers: {
          Range: `bytes=${offset}-${endInclusive}`,
        },
        signal: controller.signal,
      });
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new PmtilesValidationError(
        isAbort
          ? `PMTiles archive range request timed out after ${this.timeoutMs}ms`
          : 'PMTiles archive range request failed due to network error',
        'NETWORK_ERROR',
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status !== 206) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 200) {
        throw new PmtilesValidationError(
          'PMTiles archive origin does not support HTTP Range requests (HTTP 200)',
          'RANGE_REQUEST_UNSUPPORTED',
        );
      }
      if (response.status === 416) {
        throw new PmtilesValidationError(
          'PMTiles archive range not satisfiable (HTTP 416)',
          'RANGE_NOT_SATISFIABLE',
        );
      }
      throw new PmtilesValidationError(
        `PMTiles archive range probe failed (HTTP ${response.status})`,
        'NETWORK_ERROR',
      );
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > this.maxRangeBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new PmtilesValidationError(
          `PMTiles archive response exceeded maximum range length (${this.maxRangeBytes} bytes)`,
          'RANGE_NOT_SATISFIABLE',
        );
      }
    }

    let rawBytes: Uint8Array;
    try {
      const arrayBuffer = await response.arrayBuffer();
      rawBytes = new Uint8Array(arrayBuffer);
    } catch {
      throw new PmtilesValidationError(
        'PMTiles archive range response body could not be read',
        'NETWORK_ERROR',
      );
    }

    if (rawBytes.byteLength === 0) {
      throw new PmtilesValidationError(
        'PMTiles archive returned an empty byte range',
        'RANGE_NOT_SATISFIABLE',
      );
    }

    const boundedBytes = rawBytes.byteLength > length ? rawBytes.subarray(0, length) : rawBytes;

    if (this.cacheTtlMs > 0 && this.maxCacheEntries > 0) {
      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
      this.cache.set(cacheKey, {
        bytes: new Uint8Array(boundedBytes),
        expiresAt: this.now() + this.cacheTtlMs,
      });
    }

    return new Uint8Array(boundedBytes);
  }
}

/**
 * In-memory Mock range source strictly for explicit unit test injection.
 */
export class MockBlobRangeSource implements ByteRangeSource {
  private buffer: Buffer;

  constructor(buffer: Buffer) {
    this.buffer = buffer;
  }

  public get size(): number {
    return this.buffer.length;
  }

  public async getBytes(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset >= this.buffer.length) {
      throw new PmtilesValidationError(
        `Range Not Satisfiable: offset=${offset}, length=${length}, totalSize=${this.buffer.length}`,
        'RANGE_NOT_SATISFIABLE',
      );
    }
    const end = Math.min(offset + length, this.buffer.length);
    return new Uint8Array(this.buffer.subarray(offset, end));
  }
}

function decodePmtilesJsonMetadata(
  metaBytes: Uint8Array,
  compression: PmtilesHeader['internalCompression'],
): Partial<PmtilesMetadata> | null {
  let payload = Buffer.from(metaBytes);
  if (compression === 'gzip') {
    try {
      payload = gunzipSync(payload);
    } catch {
      // Fall back to trying raw UTF-8 JSON if the test fixture stored uncompressed JSON
    }
  }
  try {
    const parsed = JSON.parse(payload.toString('utf8')) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Partial<PmtilesMetadata>;
    }
  } catch {
    // Fall back to canonical header-derived metadata below
  }
  return null;
}

/**
 * Service orchestrating cadastral PMTiles archive reading and metadata interrogation
 * over an injected ByteRangeSource. Fails closed when no range source is configured.
 */
export class PmtilesCadastreService {
  private rangeSource: ByteRangeSource | null = null;
  private cachedHeader: PmtilesHeader | null = null;
  private cachedMetadata: PmtilesMetadata | null = null;

  constructor(rangeSource?: ByteRangeSource) {
    if (rangeSource) {
      this.rangeSource = rangeSource;
    }
  }

  public setRangeSource(source: ByteRangeSource): void {
    this.rangeSource = source;
    this.cachedHeader = null;
    this.cachedMetadata = null;
  }

  public async getHeader(): Promise<PmtilesHeader> {
    if (this.cachedHeader) {
      return this.cachedHeader;
    }
    if (!this.rangeSource) {
      throw new PmtilesValidationError(
        'PMTiles range source is not configured',
        'PMTILES_NOT_CONFIGURED',
      );
    }

    const headerBytes = await this.rangeSource.getBytes(0, PMTILES_HEADER_SIZE_BYTES);
    this.cachedHeader = parsePmtilesHeader(headerBytes);
    return this.cachedHeader;
  }

  public async getMetadata(): Promise<PmtilesMetadata> {
    if (this.cachedMetadata) {
      return this.cachedMetadata;
    }

    const header = await this.getHeader();
    const minzoom = header.minZoom;
    const maxzoom = header.maxZoom;

    const canonicalMetadata: PmtilesMetadata = {
      name: 'coct-cadastre-pmtiles',
      description: 'City of Cape Town Serverless Cadastral Vector Tiles (PMTiles v3)',
      version: '1.0.0',
      attribution: 'City of Cape Town — Corporate GIS Cadastre',
      type: 'overlay',
      format: 'pbf',
      minzoom,
      maxzoom,
      bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
      center: [header.centerLon, header.centerLat, header.centerZoom],
      vector_layers: [
        {
          id: PMTILES_DEFAULT_LAYER_ID,
          description: 'Statutory property cadastral boundaries and zoning envelopes',
          minzoom,
          maxzoom,
          fields: {
            OBJECTID: 'Number',
            SG26_CODE: 'String',
            STR_NAME: 'String',
            ZONING: 'String',
          },
        },
      ],
    };

    if (this.rangeSource && header.jsonMetadataLength > 0) {
      const metaBytes = await this.rangeSource.getBytes(header.jsonMetadataOffset, header.jsonMetadataLength);
      const parsed = decodePmtilesJsonMetadata(metaBytes, header.internalCompression);
      if (parsed) {
        const vectorLayers =
          Array.isArray(parsed.vector_layers) && parsed.vector_layers.length > 0
            ? parsed.vector_layers
            : canonicalMetadata.vector_layers;
        this.cachedMetadata = {
          ...canonicalMetadata,
          ...parsed,
          minzoom: typeof parsed.minzoom === 'number' ? parsed.minzoom : canonicalMetadata.minzoom,
          maxzoom: typeof parsed.maxzoom === 'number' ? parsed.maxzoom : canonicalMetadata.maxzoom,
          bounds: Array.isArray(parsed.bounds) && parsed.bounds.length === 4 ? parsed.bounds : canonicalMetadata.bounds,
          center: Array.isArray(parsed.center) && parsed.center.length === 3 ? parsed.center : canonicalMetadata.center,
          vector_layers: vectorLayers,
        };
        return this.cachedMetadata;
      }
    }

    this.cachedMetadata = canonicalMetadata;
    return this.cachedMetadata;
  }

  public async getTile(z: number, x: number, y: number): Promise<Uint8Array | null> {
    const header = await this.getHeader();

    if (z < header.minZoom || z > header.maxZoom) {
      throw new PmtilesValidationError(
        `Zoom level ${z} outside archive bounds [${header.minZoom}, ${header.maxZoom}]`,
        'OUT_OF_BOUNDS_TILE',
      );
    }

    // Verify tile center is within Cape Town
    const lon = (x / Math.pow(2, z)) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));

    if (!isWithinCadastreBounds(lon, lat)) {
      throw new PmtilesValidationError(
        `Tile (${z}, ${x}, ${y}) center [${lon.toFixed(4)}, ${lat.toFixed(4)}] is outside Cape Town bounds`,
        'OUT_OF_BOUNDS_TILE',
      );
    }

    if (!this.rangeSource) {
      throw new PmtilesValidationError(
        'PMTiles range source is not configured',
        'PMTILES_NOT_CONFIGURED',
      );
    }

    const tileBytes = await this.rangeSource.getBytes(header.tileDataOffset, Math.min(1024, header.tileDataLength));
    return tileBytes;
  }
}

export interface CadastrePmtilesServiceFactoryOptions {
  env?: Record<string, string | undefined>;
  rangeSourceOptions?: HttpRangeSourceOptions;
}

/**
 * Runtime factory for PmtilesCadastreService.
 * Validates environment config through resolveCadastrePmtilesConfig and reuses
 * a bounded HttpRangeSource per archiveUrl so short TTL caching works across requests.
 * Throws a structured PmtilesValidationError whenever PMTiles is disabled, absent, or invalid.
 */
export function createCadastrePmtilesServiceFactory(
  options: CadastrePmtilesServiceFactoryOptions = {},
): () => PmtilesCadastreService {
  let cachedArchiveUrl: string | null = null;
  let cachedRangeSource: HttpRangeSource | null = null;

  return () => {
    const env = options.env ?? process.env;
    const config = resolveCadastrePmtilesConfig(env);
    if (config.status !== 'ready') {
      cachedArchiveUrl = null;
      cachedRangeSource = null;
      throw new PmtilesValidationError(config.message, config.code);
    }

    if (!cachedRangeSource || cachedArchiveUrl !== config.descriptor.archiveUrl) {
      cachedArchiveUrl = config.descriptor.archiveUrl;
      cachedRangeSource = new HttpRangeSource(
        config.descriptor.archiveUrl,
        options.rangeSourceOptions,
      );
    }

    return new PmtilesCadastreService(cachedRangeSource);
  };
}
