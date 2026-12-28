/**
 * ============================================================
 * FILE: src/utils/lo19Projection.ts
 * PURPOSE:
 *   Pure, zero-dependency Hartebeesthoek94 Gauss Conform Transverse Mercator
 *   (Lo19–Lo33) to WGS84 (EPSG:4326) inverse projection utility.
 *
 * RESPONSIBILITIES:
 *   - Reproject South African Lo westing (Y) and southing (X) metres to
 *     validated EPSG:4326 [longitude, latitude] tuples.
 *   - Reject non-finite, Null-Island, and out-of-bounds outputs via
 *     src/utils/coordinateGuards.ts.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility imported by src/utils/coordinateParser.ts and
 *   re-exported by src/source_connectors/cctOpenDataClient.ts so browser,
 *   worker, and test bundles stay free of Node-only or heavy GIS dependencies.
 *
 * KEY ELEMENTS:
 *   - LoCentralMeridian
 *   - reprojectLoToWgs84(y, x, centralMeridian = 19)
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Lo Westing (Y, metres), Southing (X, metres), central meridian (default 19)
 *   Output: Validated EPSG:4326 [lng, lat] tuple or null
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from src/source_connectors/cctOpenDataClient.ts
 *     with identical Gauss Conform inverse series so client coordinate parsing
 *     reuses the canonical Lo19 projection with zero external runtime deps.
 *
 * AI AGENT NOTES:
 *   - Keep this file strictly free of Node-only APIs and external dependencies.
 *   - Always return [longitude, latitude] in EPSG:4326 order.
 * ============================================================
 */

import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from './coordinateGuards';

export type LoCentralMeridian = 19 | 21 | 23 | 25 | 27 | 29 | 31 | 33;

/**
 * Reprojects South African Hartebeesthoek94 Gauss Conform (Lo) coordinates
 * (Y = westing in metres, X = southing in metres) to WGS84 EPSG:4326 [lng, lat].
 *
 * Preserves pass-through behavior when given valid WGS84 [lng, lat] degrees
 * within [-180, 180] / [-90, 90].
 */
export function reprojectLoToWgs84(
  y: number,
  x: number,
  centralMeridian: LoCentralMeridian = 19,
): [number, number] | null {
  if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
  if (y === 0 && x === 0) return null;
  if (Math.abs(y) <= 180 && Math.abs(x) <= 90) {
    if (isValidLngLat(y, x, NULL_ISLAND_EPSILON_1E4)) return [y, x];
  }

  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const b = a * (1 - f);
  const e2 = (a * a - b * b) / (a * a);
  const ePrime2 = (a * a - b * b) / (b * b);

  const M = -x;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * Math.pow(e2, 3)) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ePrime2 * cosPhi1 * cosPhi1;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = -y / N1;

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ePrime2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ePrime2 - 3 * C1 * C1) * Math.pow(D, 6)) /
          720);

  const lngRad =
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ePrime2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
    cosPhi1;

  const lat = (latRad * 180) / Math.PI;
  // y is the Lo westing (positive west); the series yields east-positive
  // radians, so add to the central meridian (PROJ Lo19 fixture, 2026-10-27).
  const lng = centralMeridian + (lngRad * 180) / Math.PI;

  return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4) ? [lng, lat] : null;
}
