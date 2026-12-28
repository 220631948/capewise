/**
 * ============================================================
 * FILE: src/server/routes/staticThumbnailRoute.ts
 * PURPOSE:
 *   Express handler and pure-Node PNG builder for GET /api/map/static-thumbnail.
 *   Generates a tenant-agnostic cadastral-style placeholder PNG for PDF dossier
 *   export when client WebGL capture or Street View imagery is unavailable.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 bbox (including Null-Island [0,0] rejection) and dimensions
 *   - Rasterize scanlines directly into the PNG raw buffer (no duplicate pixel buffer)
 *   - Compress IDAT asynchronously off the main thread via util.promisify(zlib.deflate)
 *   - Cache dimension-only PNG prefix (IHDR) and suffix (IDAT + IEND) in a bounded
 *     64-entry LRU Map and coalesce concurrent cold misses per `${width}x${height}`
 *   - Assemble per-request PNG responses with isolated `tEXt` bbox/label metadata
 *
 * ARCHITECTURE ROLE:
 *   Extracted backend route module mounted inline in server.ts behind mapsLimiter
 *   to preserve middleware ordering and route-auth-parity contracts while keeping
 *   the Node.js event loop non-blocking under burst thumbnail requests.
 *
 * KEY ELEMENTS:
 *   - parseStaticThumbnailBbox(raw): EPSG:4326 bbox parser and validator
 *   - createStaticThumbnailCache(options): bounded LRU + in-flight coalescing cache
 *   - buildStaticThumbnailPng(width, height, bboxLabel, options): async PNG builder
 *   - createStaticThumbnailHandler(options): Express RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - node:util (promisify)
 *   - node:zlib (deflate)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/map/static-thumbnail?bbox=...&width=...&height=...&label=...
 *   Output: image/png binary buffer with Cache-Control and X-BBox headers, or JSON 400/500
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from server.ts; replaced synchronous zlib.deflateSync and
 *     dual pixel/scanline buffers with direct scanline rasterization, async deflate,
 *     64-entry LRU dimension chunk cache, and in-flight miss coalescing.
 *
 * AI AGENT NOTES:
 *   - Keep PNG output byte-for-byte identical to the original synchronous generator.
 *   - Never cache per-request `tEXt` chunks; only dimension-invariant prefix/suffix
 *     chunks belong in the LRU cache.
 *   - Always clear rejected in-flight promises in a `finally` block so cold misses recover.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { sendSafeError } from '../http/sendSafeError.ts';

const deflateAsync = promisify(zlib.deflate);

export const DEFAULT_STATIC_THUMB_CACHE_MAX_ENTRIES = 64;

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const BG: readonly [number, number, number] = [241, 245, 249];
const GRID: readonly [number, number, number] = [203, 213, 225];
const FRAME: readonly [number, number, number] = [15, 23, 42];
const ACCENT: readonly [number, number, number] = [14, 152, 217];

const STATIC_THUMB_CRC_TABLE: number[] = (() => {
  const table: number[] = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function staticThumbCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = STATIC_THUMB_CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function staticThumbChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(staticThumbCrc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const IEND_CHUNK = staticThumbChunk('IEND', Buffer.alloc(0));

export type StaticThumbBboxResult =
  | { ok: true; bbox: [number, number, number, number] }
  | { ok: false; error: string; code: string };

export function parseStaticThumbnailBbox(raw: unknown): StaticThumbBboxResult {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (typeof str !== 'string' || str.trim() === '') {
    return {
      ok: false,
      error: 'Missing bbox. Expected bbox=minLng,minLat,maxLng,maxLat in EPSG:4326.',
      code: 'missing_bbox',
    };
  }
  const parts = str.split(',').map((p) => parseFloat(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return {
      ok: false,
      error: 'Invalid bbox. Expected four finite numbers: minLng,minLat,maxLng,maxLat.',
      code: 'invalid_bbox',
    };
  }
  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    return {
      ok: false,
      error: `SpatialBoundaryFailure: bbox [${str}] out of EPSG:4326 bounds (lng [-180,180], lat [-90,90]).`,
      code: 'spatial_boundary_failure',
    };
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      ok: false,
      error: 'Invalid bbox. Require minLng<maxLng and minLat<maxLat (non-zero area).',
      code: 'invalid_bbox',
    };
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (Math.abs(centerLng) < 0.0001 && Math.abs(centerLat) < 0.0001) {
    return {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island [0,0] bbox strictly rejected.',
      code: 'spatial_threshold_failure',
    };
  }
  return { ok: true, bbox: [minLng, minLat, maxLng, maxLat] };
}

export type DeflateFn = (input: Buffer) => Promise<Buffer>;

export interface DimensionPngChunks {
  prefix: Buffer;
  suffix: Buffer;
}

export interface StaticThumbnailCacheOptions {
  maxEntries?: number;
  deflate?: DeflateFn;
}

export interface StaticThumbnailChunkCache {
  getOrBuild(width: number, height: number): Promise<DimensionPngChunks>;
  readonly size: number;
  readonly inFlightSize: number;
  has(width: number, height: number): boolean;
  clear(): void;
}

function rasterizeStaticThumbnailScanlines(width: number, height: number): Buffer {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(height * stride);
  // Filter byte at raw[y * stride] is already 0 from Buffer.alloc.
  // Fill row 0 with BG and copy it to every remaining scanline.
  for (let x = 0; x < width; x++) {
    const o = 1 + x * 3;
    raw[o] = BG[0];
    raw[o + 1] = BG[1];
    raw[o + 2] = BG[2];
  }
  for (let y = 1; y < height; y++) {
    raw.copy(raw, y * stride + 1, 1, stride);
  }
  const setPx = (x: number, y: number, c: readonly [number, number, number]): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = y * stride + 1 + x * 3;
    raw[o] = c[0];
    raw[o + 1] = c[1];
    raw[o + 2] = c[2];
  };
  for (let x = 0; x < width; x += 40) {
    for (let y = 0; y < height; y++) setPx(x, y, GRID);
  }
  for (let y = 0; y < height; y += 40) {
    for (let x = 0; x < width; x++) setPx(x, y, GRID);
  }
  for (let x = 0; x < width; x++) {
    for (let t = 0; t < 3; t++) {
      setPx(x, t, FRAME);
      setPx(x, height - 1 - t, FRAME);
    }
  }
  for (let y = 0; y < height; y++) {
    for (let t = 0; t < 3; t++) {
      setPx(t, y, FRAME);
      setPx(width - 1 - t, y, FRAME);
    }
  }
  const mx = Math.floor(width * 0.1);
  const my = Math.floor(height * 0.12);
  const x0 = mx;
  const x1 = width - 1 - mx;
  const y0 = my;
  const y1 = height - 1 - my;
  for (let x = x0; x <= x1; x++) {
    for (let t = 0; t < 2; t++) {
      setPx(x, y0 + t, ACCENT);
      setPx(x, y1 - t, ACCENT);
    }
  }
  for (let y = y0; y <= y1; y++) {
    for (let t = 0; t < 2; t++) {
      setPx(x0 + t, y, ACCENT);
      setPx(x1 - t, y, ACCENT);
    }
  }
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  for (let x = cx - 12; x <= cx + 12; x++) setPx(x, cy, ACCENT);
  for (let y = cy - 12; y <= cy + 12; y++) setPx(cx, y, ACCENT);
  return raw;
}

async function buildDimensionPngChunks(
  width: number,
  height: number,
  deflateFn: DeflateFn
): Promise<DimensionPngChunks> {
  const raw = rasterizeStaticThumbnailScanlines(width, height);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const prefix = Buffer.concat([PNG_SIGNATURE, staticThumbChunk('IHDR', ihdr)]);
  const compressed = await deflateFn(raw);
  const suffix = Buffer.concat([staticThumbChunk('IDAT', compressed), IEND_CHUNK]);
  return { prefix, suffix };
}

export function createStaticThumbnailCache(
  options: StaticThumbnailCacheOptions = {}
): StaticThumbnailChunkCache {
  const maxEntries = options.maxEntries ?? DEFAULT_STATIC_THUMB_CACHE_MAX_ENTRIES;
  const deflateFn = options.deflate ?? deflateAsync;
  const cache = new Map<string, DimensionPngChunks>();
  const inFlight = new Map<string, Promise<DimensionPngChunks>>();

  const touchAndGet = (key: string): DimensionPngChunks | undefined => {
    const existing = cache.get(key);
    if (!existing) return undefined;
    cache.delete(key);
    cache.set(key, existing);
    return existing;
  };

  const setWithLruCap = (key: string, value: DimensionPngChunks): void => {
    if (maxEntries <= 0) return;
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, value);
    while (cache.size > maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  };

  return {
    getOrBuild(width: number, height: number): Promise<DimensionPngChunks> {
      const key = `${width}x${height}`;
      const cached = touchAndGet(key);
      if (cached) {
        return Promise.resolve(cached);
      }
      const existingInFlight = inFlight.get(key);
      if (existingInFlight) {
        return existingInFlight;
      }
      const pending = buildDimensionPngChunks(width, height, deflateFn)
        .then((chunks) => {
          setWithLruCap(key, chunks);
          return chunks;
        })
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, pending);
      return pending;
    },
    get size(): number {
      return cache.size;
    },
    get inFlightSize(): number {
      return inFlight.size;
    },
    has(width: number, height: number): boolean {
      return cache.has(`${width}x${height}`);
    },
    clear(): void {
      cache.clear();
    },
  };
}

const defaultStaticThumbnailCache = createStaticThumbnailCache();

export interface BuildStaticThumbnailOptions {
  cache?: StaticThumbnailChunkCache;
}

export async function buildStaticThumbnailPng(
  width: number,
  height: number,
  bboxLabel: string,
  options?: BuildStaticThumbnailOptions
): Promise<Buffer> {
  const cache = options?.cache ?? defaultStaticThumbnailCache;
  const chunks = await cache.getOrBuild(width, height);
  const textData = Buffer.concat([
    Buffer.from('Description\0', 'latin1'),
    Buffer.from(bboxLabel.slice(0, 200), 'latin1'),
  ]);
  const textChunk = staticThumbChunk('tEXt', textData);
  return Buffer.concat([chunks.prefix, textChunk, chunks.suffix]);
}

export interface StaticThumbnailHandlerOptions extends StaticThumbnailCacheOptions {
  cache?: StaticThumbnailChunkCache;
}

export function createStaticThumbnailHandler(
  options?: StaticThumbnailHandlerOptions
): RequestHandler {
  const cache = options?.cache ?? createStaticThumbnailCache(options);
  return async (req, res) => {
    const { bbox, width = '600', height = '400', label = '' } = req.query;
    const parsed = parseStaticThumbnailBbox(bbox);
    if (parsed.ok !== true) {
      const errResult: { ok: false; error: string; code: string } = parsed;
      return res.status(400).json({ error: errResult.error, code: errResult.code, statusCode: 400 });
    }
    const wRaw = Array.isArray(width) ? width[0] : width;
    const hRaw = Array.isArray(height) ? height[0] : height;
    const w = Number.parseInt(String(wRaw), 10);
    const h = Number.parseInt(String(hRaw), 10);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 300 || w > 1200 || h < 200 || h > 800) {
      return res.status(400).json({
        error: 'Invalid dimensions. width must be 300-1200 and height 200-800.',
        code: 'invalid_dimensions',
        statusCode: 400,
      });
    }
    const labelRaw = Array.isArray(label) ? label[0] ?? '' : label;
    const safeLabel = String(labelRaw).replace(/[^ -~]/g, '').slice(0, 64);
    const [minLng, minLat, maxLng, maxLat] = parsed.bbox;
    const bboxLabel =
      `CapeWise static overview bbox=${minLng},${minLat},${maxLng},${maxLat}` +
      (safeLabel ? ` label=${safeLabel}` : '');
    try {
      const png = await buildStaticThumbnailPng(w, h, bboxLabel, { cache });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-BBox', `${minLng},${minLat},${maxLng},${maxLat}`);
      return res.send(png);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to render static thumbnail';
      return void sendSafeError(res, err, { code: 'thumbnail_render_failure', body: { error: message, code: 'thumbnail_render_failure', statusCode: 500 } });
    }
  };
}
