/**
 * ============================================================
 * FILE: src/server/print/cartographicMapCompositor.ts
 * PURPOSE:
 *   Server-side pure-Node cartographic map frame compositor for
 *   POST /api/map/print-sheet. Computes print-DPI pixel dimensions,
 *   geodesic scale bar metrics, Web Mercator (EPSG:3857) tile coverage,
 *   bounded upstream tile fetching with retries and timeouts, and a
 *   crisp high-DPI cartographic backdrop PNG + projected vector overlays.
 *
 * RESPONSIBILITIES:
 *   - Compute print-DPI frame pixel dimensions capped to safe memory bounds
 *   - Compute geodesic ground width and nice metric scale bar segments
 *   - Fetch optional upstream raster tiles with bounded concurrency,
 *     per-tile timeouts, bounded retries, and structured partial-failure tracking
 *   - Rasterize an async-deflated high-DPI cartographic base PNG with graticule
 *     grid so PDF generation never blocks the Node event loop
 *   - Project intersecting cadastral parcels and optional caller polygons
 *     into normalized frame coordinates with bearing rotation
 *
 * ARCHITECTURE ROLE:
 *   Backend cartographic rendering engine consumed by cartographicSheetBuilder.ts
 *   and mapPrintRoutes.ts. Runs in pure Node.js without a browser binary.
 *
 * KEY ELEMENTS:
 *   - computePrintPixelDimensions
 *   - computeGeodesicScaleBar
 *   - composeCartographicMapFrame
 *   - buildCartographicBackdropPng
 *
 * DEPENDENCIES:
 *   - node:util (promisify), node:zlib (deflate)
 *   - ../../utils/coordinateGuards.ts
 *   - ../../source_connectors/cctOpenDataClient.ts (CADASTRE_PARCELS_STORE)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';
import { CADASTRE_PARCELS_STORE } from '../../source_connectors/cctOpenDataClient.ts';

const deflateAsync = promisify(zlib.deflate);

const EARTH_RADIUS_M = 6371008.8;
const MAX_MERCATOR_LAT = 85.05112878;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export const MAX_COMPOSITOR_PIXELS = 1_920_000; // ~5.7 MB raw RGB cap per job
export const MAX_COMPOSITOR_TILES = 16;
export const DEFAULT_TILE_TIMEOUT_MS = 4500;
export const DEFAULT_TILE_RETRIES = 1;

export type PrintPaperSize = 'A4' | 'A3';
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintDpi = 150 | 300;

export interface MapBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface GeodesicScaleBarSpec {
  groundWidthMeters: number;
  representativeFraction: number;
  scaleLabel: string;
  barMeters: number;
  barLabel: string;
  halfLabel: string;
  barWidthPt: number;
  segments: number;
}

export interface UnavailableLayerInfo {
  layerId: string;
  layerName: string;
  reason: string;
}

export interface CompositedTilePlacement {
  z: number;
  x: number;
  y: number;
  contentType: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
  /** Normalized frame coordinates [0..1] where (0,0) is bottom-left and (1,1) is top-right */
  normX: number;
  normY: number;
  normWidth: number;
  normHeight: number;
}

export interface ProjectedParcelOverlay {
  id: string;
  erfNumber: string;
  zoning: string;
  /** Normalized [x, y] rings in [0..1] frame space (origin bottom-left) */
  ring: Array<[number, number]>;
  /** Normalized centroid in [0..1] frame space */
  centroid: [number, number];
}

export interface TileLayerRequest {
  layerId: string;
  layerName: string;
  tileUrlTemplate: string;
}

export type TileFetchFn = (
  url: string,
  signal: AbortSignal,
) => Promise<{ ok: boolean; status: number; contentType?: string; bytes?: Uint8Array }>;

export interface ComposeMapFrameInput {
  bounds: MapBounds;
  zoom: number;
  bearing: number;
  dpi: PrintDpi;
  frameWidthPt: number;
  frameHeightPt: number;
  tileLayers?: TileLayerRequest[];
  tileTimeoutMs?: number;
  tileRetries?: number;
  tileFetcher?: TileFetchFn;
  signal?: AbortSignal;
}

export interface CompositedMapFrame {
  pixelWidth: number;
  pixelHeight: number;
  dpi: PrintDpi;
  backdropPng: Buffer;
  tiles: CompositedTilePlacement[];
  parcels: ProjectedParcelOverlay[];
  scaleBar: GeodesicScaleBarSpec;
  unavailableLayers: UnavailableLayerInfo[];
  center: [number, number];
}

const CRC_TABLE: number[] = (() => {
  const table: number[] = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const IEND_CHUNK = pngChunk('IEND', Buffer.alloc(0));

/**
 * Computes bounded print-DPI pixel dimensions for a PDF frame measured in points (1 pt = 1/72 in).
 */
export function computePrintPixelDimensions(
  frameWidthPt: number,
  frameHeightPt: number,
  dpi: PrintDpi,
): { width: number; height: number } {
  const rawW = Math.max(240, Math.round((frameWidthPt / 72) * dpi));
  const rawH = Math.max(180, Math.round((frameHeightPt / 72) * dpi));
  const totalPixels = rawW * rawH;
  if (totalPixels <= MAX_COMPOSITOR_PIXELS) {
    return { width: rawW, height: rawH };
  }
  const scale = Math.sqrt(MAX_COMPOSITOR_PIXELS / totalPixels);
  return {
    width: Math.max(240, Math.floor(rawW * scale)),
    height: Math.max(180, Math.floor(rawH * scale)),
  };
}

/**
 * Haversine geodesic distance in metres between two WGS84 points.
 */
export function geodesicDistanceMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

const NICE_DISTANCES_M = [
  10, 20, 25, 50, 100, 200, 250, 500,
  1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000,
];

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return Number.isInteger(km) ? `${km} km` : `${km.toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

/**
 * Computes a cartographic geodesic scale bar and representative fraction (1 : N)
 * from the EPSG:4326 bounds and the PDF map frame width in points.
 */
export function computeGeodesicScaleBar(
  bounds: MapBounds,
  frameWidthPt: number,
  maxBarWidthPt = 140,
): GeodesicScaleBarSpec {
  const centerLat = (bounds.minLat + bounds.maxLat) / 2;
  const groundWidthMeters = Math.max(
    1,
    geodesicDistanceMeters(bounds.minLng, centerLat, bounds.maxLng, centerLat),
  );
  const paperWidthMeters = (frameWidthPt / 72) * 0.0254;
  const rawRf = groundWidthMeters / Math.max(0.001, paperWidthMeters);
  const representativeFraction =
    rawRf >= 1000 ? Math.round(rawRf / 50) * 50 : Math.max(50, Math.round(rawRf / 10) * 10);

  const metersPerPt = groundWidthMeters / Math.max(1, frameWidthPt);
  const maxMeters = metersPerPt * maxBarWidthPt;

  let chosenMeters = NICE_DISTANCES_M[0];
  for (const candidate of NICE_DISTANCES_M) {
    if (candidate <= maxMeters) {
      chosenMeters = candidate;
    } else {
      break;
    }
  }

  const barWidthPt = Math.max(36, Math.min(maxBarWidthPt, chosenMeters / metersPerPt));

  return {
    groundWidthMeters,
    representativeFraction,
    scaleLabel: `1 : ${representativeFraction.toLocaleString('en-US')}`,
    barMeters: chosenMeters,
    barLabel: formatDistanceLabel(chosenMeters),
    halfLabel: formatDistanceLabel(chosenMeters / 2),
    barWidthPt,
    segments: 4,
  };
}

function lngToMercatorX(lng: number): number {
  return (lng + 180) / 360;
}

function latToMercatorY(lat: number): number {
  if (Math.abs(lat) > MAX_MERCATOR_LAT) {
    throw new Error(`Latitude ${lat} exceeds Web Mercator bounds (±${MAX_MERCATOR_LAT}).`);
  }
  const rad = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function rotatePoint(
  nx: number,
  ny: number,
  bearingDeg: number,
): [number, number] {
  if (!bearingDeg) return [nx, ny];
  const rad = (-bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = nx - 0.5;
  const dy = ny - 0.5;
  return [0.5 + dx * cos - dy * sin, 0.5 + dx * sin + dy * cos];
}

/**
 * Generates an async-deflated high-DPI cartographic backdrop PNG with subtle
 * map canvas tone, graticule grid lines, and crisp hairline framing.
 */
export async function buildCartographicBackdropPng(
  width: number,
  height: number,
  gridDivisions = 6,
): Promise<Buffer> {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(height * stride);

  const bg: readonly [number, number, number] = [244, 247, 250];
  const minorGrid: readonly [number, number, number] = [226, 232, 240];
  const majorGrid: readonly [number, number, number] = [203, 213, 225];
  const accentTick: readonly [number, number, number] = [14, 152, 217];

  for (let x = 0; x < width; x++) {
    const o = 1 + x * 3;
    raw[o] = bg[0];
    raw[o + 1] = bg[1];
    raw[o + 2] = bg[2];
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

  const stepX = Math.max(24, Math.floor(width / gridDivisions));
  const stepY = Math.max(24, Math.floor(height / gridDivisions));
  const minorX = Math.max(12, Math.floor(stepX / 2));
  const minorY = Math.max(12, Math.floor(stepY / 2));

  for (let x = minorX; x < width; x += minorX) {
    const color = x % stepX === 0 ? majorGrid : minorGrid;
    for (let y = 0; y < height; y++) setPx(x, y, color);
  }
  for (let y = minorY; y < height; y += minorY) {
    const color = y % stepY === 0 ? majorGrid : minorGrid;
    for (let x = 0; x < width; x++) setPx(x, y, color);
  }

  // Subtle registration crosshairs at grid intersections
  for (let x = stepX; x < width; x += stepX) {
    for (let y = stepY; y < height; y += stepY) {
      for (let d = -4; d <= 4; d++) {
        setPx(x + d, y, accentTick);
        setPx(x, y + d, accentTick);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = await deflateAsync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    IEND_CHUNK,
  ]);
}

function projectParcelsForBounds(
  bounds: MapBounds,
  bearing: number,
): ProjectedParcelOverlay[] {
  const minMx = lngToMercatorX(bounds.minLng);
  const maxMx = lngToMercatorX(bounds.maxLng);
  const topMy = latToMercatorY(bounds.maxLat);
  const bottomMy = latToMercatorY(bounds.minLat);
  const spanMx = Math.max(1e-9, maxMx - minMx);
  const spanMy = Math.max(1e-9, bottomMy - topMy);

  const toFrameNorm = (lng: number, lat: number): [number, number] => {
    const nx = (lngToMercatorX(lng) - minMx) / spanMx;
    const ny = 1 - (latToMercatorY(lat) - topMy) / spanMy;
    return rotatePoint(nx, ny, bearing);
  };

  const overlays: ProjectedParcelOverlay[] = [];

  for (const parcel of CADASTRE_PARCELS_STORE) {
    const c = parcel.center;
    if (!c || !isWithinWgs84Bounds(c.lng, c.lat) || isNullIsland(c.lng, c.lat, NULL_ISLAND_EPSILON_1E4)) {
      continue;
    }
    if (
      c.lng < bounds.minLng - 0.01 ||
      c.lng > bounds.maxLng + 0.01 ||
      c.lat < bounds.minLat - 0.01 ||
      c.lat > bounds.maxLat + 0.01
    ) {
      continue;
    }

    const rawCoords = parcel.coordinates as unknown;
    const rawRing: unknown[] | null = Array.isArray(rawCoords) && rawCoords.length > 0
      ? Array.isArray(rawCoords[0]) && Array.isArray((rawCoords[0] as unknown[])[0])
        ? (rawCoords[0] as unknown[])
        : rawCoords
      : null;
    if (!rawRing || rawRing.length < 3) continue;

    const ring: Array<[number, number]> = [];
    for (const pt of rawRing) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (!isWithinWgs84Bounds(lng, lat)) continue;
      ring.push(toFrameNorm(lng, lat));
    }

    if (ring.length >= 3) {
      overlays.push({
        id: String(parcel.id || parcel.erfNumber),
        erfNumber: String(parcel.erfNumber || ''),
        zoning: String((parcel as { zoningCategory?: string; zoning?: string }).zoningCategory || (parcel as { zoning?: string }).zoning || ''),
        ring,
        centroid: toFrameNorm(c.lng, c.lat),
      });
    }

    if (overlays.length >= 60) break;
  }

  return overlays;
}

async function defaultTileFetcher(
  url: string,
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; contentType?: string; bytes?: Uint8Array }> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    return { ok: false, status: res.status };
  }
  const contentType = res.headers.get('content-type') || '';
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { ok: true, status: res.status, contentType, bytes };
}

function combineSignals(parent?: AbortSignal, timeoutMs = DEFAULT_TILE_TIMEOUT_MS): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!parent) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([parent, timeoutSignal]);
  }
  return timeoutSignal;
}

async function fetchTileWithRetry(
  url: string,
  fetcher: TileFetchFn,
  timeoutMs: number,
  retries: number,
  parentSignal?: AbortSignal,
): Promise<{ ok: true; contentType: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | { ok: false; reason: string }> {
  let lastReason = 'Upstream tile service unavailable';
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (parentSignal?.aborted) {
      return { ok: false, reason: 'Request cancelled or timed out' };
    }
    try {
      const result = await fetcher(url, combineSignals(parentSignal, timeoutMs));
      if (result.ok && result.bytes && result.bytes.byteLength > 0) {
        const ct = (result.contentType || '').toLowerCase();
        const isPng =
          ct.includes('png') ||
          (result.bytes.byteLength >= 4 &&
            result.bytes[0] === 0x89 &&
            result.bytes[1] === 0x50 &&
            result.bytes[2] === 0x4e &&
            result.bytes[3] === 0x47);
        const isJpeg =
          ct.includes('jpeg') ||
          ct.includes('jpg') ||
          (result.bytes.byteLength >= 2 && result.bytes[0] === 0xff && result.bytes[1] === 0xd8);
        if (isPng || isJpeg) {
          return {
            ok: true,
            contentType: isPng ? 'image/png' : 'image/jpeg',
            bytes: result.bytes,
          };
        }
        lastReason = 'Unsupported tile image format';
      } else {
        lastReason = result.status === 429
          ? 'Upstream layer rate limited'
          : `Upstream layer returned HTTP ${result.status}`;
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      lastReason =
        name === 'TimeoutError' || name === 'AbortError'
          ? 'Upstream layer timed out'
          : 'Upstream layer could not be reached';
    }
  }
  return { ok: false, reason: lastReason };
}

function selectTilesForBounds(bounds: MapBounds, requestedZoom: number): {
  z: number;
  tiles: Array<{ x: number; y: number; normX: number; normY: number; normWidth: number; normHeight: number }>;
} {
  let z = Math.max(1, Math.min(18, Math.round(requestedZoom)));
  const minMx = lngToMercatorX(bounds.minLng);
  const maxMx = lngToMercatorX(bounds.maxLng);
  const topMy = latToMercatorY(bounds.maxLat);
  const bottomMy = latToMercatorY(bounds.minLat);
  const spanMx = Math.max(1e-9, maxMx - minMx);
  const spanMy = Math.max(1e-9, bottomMy - topMy);

  // Reduce zoom until tile count fits within MAX_COMPOSITOR_TILES
  while (z > 1) {
    const n = 2 ** z;
    const xMin = Math.max(0, Math.floor(minMx * n));
    const xMax = Math.min(n - 1, Math.floor(maxMx * n));
    const yMin = Math.max(0, Math.floor(topMy * n));
    const yMax = Math.min(n - 1, Math.floor(bottomMy * n));
    const count = (xMax - xMin + 1) * (yMax - yMin + 1);
    if (count <= MAX_COMPOSITOR_TILES) break;
    z -= 1;
  }

  const n = 2 ** z;
  const xMin = Math.max(0, Math.floor(minMx * n));
  const xMax = Math.min(n - 1, Math.floor(maxMx * n));
  const yMin = Math.max(0, Math.floor(topMy * n));
  const yMax = Math.min(n - 1, Math.floor(bottomMy * n));

  const tiles: Array<{ x: number; y: number; normX: number; normY: number; normWidth: number; normHeight: number }> = [];
  for (let x = xMin; x <= xMax; x++) {
    for (let y = yMin; y <= yMax; y++) {
      const tileMinMx = x / n;
      const tileMaxMx = (x + 1) / n;
      const tileTopMy = y / n;
      const tileBottomMy = (y + 1) / n;

      const normX = (tileMinMx - minMx) / spanMx;
      const normWidth = (tileMaxMx - tileMinMx) / spanMx;
      const normY = 1 - (tileBottomMy - topMy) / spanMy;
      const normHeight = (tileBottomMy - tileTopMy) / spanMy;

      tiles.push({ x, y, normX, normY, normWidth, normHeight });
    }
  }
  return { z, tiles };
}

/**
 * Composes a print-DPI map frame for the requested bounds, zoom, bearing, and optional tile layers.
 */
export async function composeCartographicMapFrame(
  input: ComposeMapFrameInput,
): Promise<CompositedMapFrame> {
  const { width: pixelWidth, height: pixelHeight } = computePrintPixelDimensions(
    input.frameWidthPt,
    input.frameHeightPt,
    input.dpi,
  );
  const scaleBar = computeGeodesicScaleBar(input.bounds, input.frameWidthPt);
  const center: [number, number] = [
    (input.bounds.minLng + input.bounds.maxLng) / 2,
    (input.bounds.minLat + input.bounds.maxLat) / 2,
  ];

  const backdropPng = await buildCartographicBackdropPng(pixelWidth, pixelHeight);
  const parcels = projectParcelsForBounds(input.bounds, input.bearing);

  const compositedTiles: CompositedTilePlacement[] = [];
  const unavailableLayers: UnavailableLayerInfo[] = [];

  if (Array.isArray(input.tileLayers) && input.tileLayers.length > 0) {
    const fetcher = input.tileFetcher ?? defaultTileFetcher;
    const timeoutMs = input.tileTimeoutMs ?? DEFAULT_TILE_TIMEOUT_MS;
    const retries = input.tileRetries ?? DEFAULT_TILE_RETRIES;
    const { z, tiles } = selectTilesForBounds(input.bounds, input.zoom);

    for (const layer of input.tileLayers) {
      let layerFailedReason: string | null = null;
      const results = await Promise.all(
        tiles.map(async (t) => {
          const url = layer.tileUrlTemplate
            .replace('{z}', String(z))
            .replace('{x}', String(t.x))
            .replace('{y}', String(t.y));
          const fetched = await fetchTileWithRetry(url, fetcher, timeoutMs, retries, input.signal);
          if ('reason' in fetched) {
            return { ok: false as const, reason: fetched.reason };
          }
          return {
            ok: true as const,
            placement: {
              z,
              x: t.x,
              y: t.y,
              contentType: fetched.contentType,
              bytes: fetched.bytes,
              normX: t.normX,
              normY: t.normY,
              normWidth: t.normWidth,
              normHeight: t.normHeight,
            },
          };
        }),
      );

      for (const r of results) {
        if (r.ok) {
          compositedTiles.push(r.placement);
        } else if (!layerFailedReason) {
          layerFailedReason = r.reason;
        }
      }

      if (layerFailedReason) {
        unavailableLayers.push({
          layerId: layer.layerId,
          layerName: layer.layerName,
          reason: layerFailedReason,
        });
      }
    }
  }

  return {
    pixelWidth,
    pixelHeight,
    dpi: input.dpi,
    backdropPng,
    tiles: compositedTiles,
    parcels,
    scaleBar,
    unavailableLayers,
    center,
  };
}
