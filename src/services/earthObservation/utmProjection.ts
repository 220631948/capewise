/**
 * ============================================================
 * FILE: src/services/earthObservation/utmProjection.ts
 * PURPOSE:
 *   Pure-TypeScript WGS84 (EPSG:4326) -> UTM (EPSG:32601..32660 / 32701..32760)
 *   forward projection and pixel-window alignment helper for Sentinel-2 COG
 *   sampling without native PROJ/GDAL binaries.
 *
 * RESPONSIBILITIES:
 *   - Parse UTM EPSG codes from STAC proj:epsg / proj:code metadata.
 *   - Project EPSG:4326 [lng, lat] to UTM [easting, northing] using WGS84
 *     ellipsoid Transverse Mercator series expansion (sub-meter accuracy).
 *   - Convert UTM bounding boxes to clamped, evenly aligned pixel windows
 *     bounded by maxWindowDim (default 64px) to cap HTTP Range downloads.
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf spatial utility consumed by sentinelCogSampler.ts,
 *   coordinateTransformService.ts, and dxfEnvelopeExporter.ts. Zero Node or
 *   external dependencies.
 *
 * KEY ELEMENTS:
 *   - parseUtmEpsg()
 *   - projectWgs84TransverseMercator()
 *   - wgs84ToUtm()
 *   - bbox4326ToUtm()
 *   - utmBboxToPixelWindow()
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards
 *   - ../../types/earthObservation (Bbox)
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [lng, lat] / Bbox, UTM EPSG code, raster origin/resolution
 *   Output: UTM [easting, northing] or [col0, row0, col1, row1] pixel window
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (Sentinel-2 COG engine).
 *   - 2026-12-31: Extracted shared projectWgs84TransverseMercator helper.
 *
 * AI AGENT NOTES:
 *   - Coordinate order at the WGS84 boundary is strictly [longitude, latitude].
 *   - Never allow [0, 0] or non-UTM EPSG codes.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import type { Bbox } from '../../types/earthObservation';

// WGS84 ellipsoid constants
const WGS84_A = 6_378_137.0;
const WGS84_F = 1 / 298.257_223_563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
const UTM_K0 = 0.9996;
const UTM_FALSE_EASTING = 500_000.0;
const UTM_FALSE_NORTHING_SOUTH = 10_000_000.0;

/** Extracts a valid UTM EPSG code from STAC v1.0 proj:epsg or v1.1 proj:code. */
export function parseUtmEpsg(props: Record<string, unknown> | undefined | null): number | null {
  if (!props) return null;
  const rawEpsg = props['proj:epsg'];
  if (typeof rawEpsg === 'number' && isUtmEpsg(rawEpsg)) return rawEpsg;
  const rawCode = props['proj:code'];
  if (typeof rawCode === 'string') {
    const match = rawCode.trim().match(/^EPSG:(\d+)$/i);
    if (match) {
      const code = Number(match[1]);
      if (isUtmEpsg(code)) return code;
    }
  }
  return null;
}

export function isUtmEpsg(epsg: number): boolean {
  return (
    Number.isInteger(epsg) &&
    ((epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760))
  );
}

export interface TransverseMercatorParams {
  centralMeridianDeg: number;
  scaleFactor: number;
  falseEasting: number;
  falseNorthing: number;
}

/**
 * Forward 6th-order Snyder Transverse Mercator projection (USGS Bulletin 1532)
 * on the WGS84 ellipsoid from [lng, lat] degrees to [easting, northing] metres.
 */
export function projectWgs84TransverseMercator(
  lng: number,
  lat: number,
  params: TransverseMercatorParams,
): [number, number] {
  const phi = (lat * Math.PI) / 180;
  const lam = ((lng - params.centralMeridianDeg) * Math.PI) / 180;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = WGS84_EP2 * cosPhi * cosPhi;
  const A = cosPhi * lam;

  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * WGS84_E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi));

  const A2 = A * A;
  const A3 = A2 * A;
  const A4 = A3 * A;
  const A5 = A4 * A;
  const A6 = A5 * A;

  const easting =
    params.falseEasting +
    params.scaleFactor *
      N *
      (A +
        ((1 - T + C) * A3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * A5) / 120);

  let northing =
    params.scaleFactor *
    (M +
      N *
        tanPhi *
        (A2 / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * A6) / 720));

  if (params.falseNorthing !== 0) {
    northing += params.falseNorthing;
  }

  return [easting, northing];
}

/**
 * Forward Transverse Mercator projection (Snyder / USGS Bulletin 1532) from
 * WGS84 [lng, lat] degrees to UTM [easting, northing] metres.
 */
export function wgs84ToUtm(lng: number, lat: number, targetEpsg: number): [number, number] {
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new Error(`Invalid WGS84 coordinates [${lng}, ${lat}] for UTM projection.`);
  }
  if (!isUtmEpsg(targetEpsg)) {
    throw new Error(`Unsupported UTM EPSG code: ${targetEpsg}.`);
  }
  if (lat < -80 || lat > 84) {
    throw new Error(`Latitude ${lat} outside UTM domain [-80, 84].`);
  }

  const isSouth = targetEpsg >= 32700;
  const zone = isSouth ? targetEpsg - 32700 : targetEpsg - 32600;
  const lon0Deg = (zone - 1) * 6 - 180 + 3;

  return projectWgs84TransverseMercator(lng, lat, {
    centralMeridianDeg: lon0Deg,
    scaleFactor: UTM_K0,
    falseEasting: UTM_FALSE_EASTING,
    falseNorthing: isSouth ? UTM_FALSE_NORTHING_SOUTH : 0,
  });
}

/** Projects all four corners of an EPSG:4326 bbox to a bounding UTM rectangle. */
export function bbox4326ToUtm(
  bbox: Bbox,
  targetEpsg: number,
): [number, number, number, number] {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const corners: Array<[number, number]> = [
    wgs84ToUtm(minLng, minLat, targetEpsg),
    wgs84ToUtm(maxLng, minLat, targetEpsg),
    wgs84ToUtm(minLng, maxLat, targetEpsg),
    wgs84ToUtm(maxLng, maxLat, targetEpsg),
  ];
  const eastings = corners.map((c) => c[0]);
  const northings = corners.map((c) => c[1]);
  return [
    Math.min(...eastings),
    Math.min(...northings),
    Math.max(...eastings),
    Math.max(...northings),
  ];
}

export interface PixelWindowOptions {
  /** Snap col0/row0 down and col1/row1 up to a multiple (use 2 for 10m->20m alignment). */
  alignTo?: number;
  /** Maximum width or height in pixels; larger extents center-clamp to this cap. */
  maxWindowDim?: number;
}

/**
 * Converts a UTM bounding box into a clamped GeoTIFF pixel window
 * `[col0, row0, col1, row1]`, returning `null` if the bbox does not overlap
 * the raster extent. Handles negative Y resolution (north-up imagery).
 */
export function utmBboxToPixelWindow(
  utmBbox: [number, number, number, number],
  origin: [number, number],
  resolution: [number, number],
  imageWidth: number,
  imageHeight: number,
  options: PixelWindowOptions = {},
): [number, number, number, number] | null {
  const [minE, minN, maxE, maxN] = utmBbox;
  const [originX, originY] = origin;
  const [resX, resY] = resolution;

  if (resX === 0 || resY === 0 || imageWidth <= 0 || imageHeight <= 0) {
    return null;
  }

  const align = Math.max(1, options.alignTo ?? 1);
  const maxDim = Math.max(align, options.maxWindowDim ?? 64);
  const cappedDim = Math.floor(maxDim / align) * align;

  const px0 = (minE - originX) / resX;
  const px1 = (maxE - originX) / resX;
  const py0 = (minN - originY) / resY;
  const py1 = (maxN - originY) / resY;

  let col0 = Math.floor(Math.min(px0, px1));
  let col1 = Math.ceil(Math.max(px0, px1));
  let row0 = Math.floor(Math.min(py0, py1));
  let row1 = Math.ceil(Math.max(py0, py1));

  // No overlap with raster extent.
  if (col1 <= 0 || row1 <= 0 || col0 >= imageWidth || row0 >= imageHeight) {
    return null;
  }

  // Align window to grid multiple so 10m & 20m bands stay locked.
  col0 = Math.floor(col0 / align) * align;
  row0 = Math.floor(row0 / align) * align;
  col1 = Math.ceil(col1 / align) * align;
  row1 = Math.ceil(row1 / align) * align;

  // Center-clamp when exceeding cappedDim.
  if (col1 - col0 > cappedDim) {
    const mid = Math.floor((col0 + col1) / 2 / align) * align;
    const half = Math.floor(cappedDim / 2 / align) * align;
    col0 = mid - half;
    col1 = col0 + cappedDim;
  }
  if (row1 - row0 > cappedDim) {
    const mid = Math.floor((row0 + row1) / 2 / align) * align;
    const half = Math.floor(cappedDim / 2 / align) * align;
    row0 = mid - half;
    row1 = row0 + cappedDim;
  }

  // Clamp cleanly into valid image bounds (preserving alignment if possible).
  col0 = Math.max(0, Math.min(col0, imageWidth - align));
  row0 = Math.max(0, Math.min(row0, imageHeight - align));
  col1 = Math.max(col0 + align, Math.min(col1, imageWidth));
  row1 = Math.max(row0 + align, Math.min(row1, imageHeight));

  if (col1 <= col0 || row1 <= row0) {
    return null;
  }

  return [col0, row0, col1, row1];
}
