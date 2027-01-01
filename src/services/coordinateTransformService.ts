/**
 * ============================================================
 * FILE: src/services/coordinateTransformService.ts
 * PURPOSE:
 *   High-precision statutory geomatics coordinate transformation service
 *   for South African Spatial Reference Systems: WGS84 (EPSG:4326) and
 *   Hartebeesthoek94 Gauss Conform Transverse Mercator (Lo19 / EPSG:2048).
 *
 * RESPONSIBILITIES:
 *   - Transform WGS84 [lng, lat] to Hartebeesthoek94 Lo19 (Y, X in metres).
 *   - Enforce South African survey conventions: Westing Y (+West of CM), Southing X (+South of Equator).
 *   - Enforce EPSG:4326 invariants: Null-Island [0,0] rejection, range bounds.
 *   - Provide statutory survey formatting for Surveyor-General diagrams.
 *
 * ARCHITECTURE ROLE:
 *   Core geodetic calculation engine consumed by geoExport (DXF projection),
 *   cadastreExportService (PDF Lo19 metadata), and spatial export tests.
 *
 * KEY ELEMENTS:
 *   - wgs84ToLo19(lng, lat): Lo19Coordinates { y, x, centralMeridian: 19, crs: 'EPSG:2048' }
 *   - formatLoDisplay(coords): canonical statutory coordinate string
 *
 * DEPENDENCIES:
 *   - @/types/domain (isValidLngLat, isNullIsland)
 *   - ./earthObservation/utmProjection (projectWgs84TransverseMercator)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Fixed meridional arc e^6 exponent typo (E2^4 -> E2^3) so
 *     South-Oriented EPSG:2048 Southing matches PROJ within 0.01m.
 *   - 2026-12-31: Delegated Lo19 Transverse Mercator series expansion to shared
 *     projectWgs84TransverseMercator helper in utmProjection.ts.
 * ============================================================
 */

import { isValidLngLat, isNullIsland } from '@/types/domain';
import { projectWgs84TransverseMercator } from './earthObservation/utmProjection';

export interface Lo19Coordinates {
  y: number; // Westing (metres west of 19°E central meridian)
  x: number; // Southing (metres south of equator)
  centralMeridian: 19;
  crs: 'EPSG:2048';
}

/**
 * Transforms WGS84 [lng, lat] to Hartebeesthoek94 Lo19 (EPSG:2048).
 * Note: South African Lo coordinates convention:
 *   Y = Westing (positive West of central meridian 19°E)
 *   X = Southing (positive South of equator, so -lat produces positive X)
 */
export function wgs84ToLo19(lng: number, lat: number): Lo19Coordinates {
  if (isNullIsland([lng, lat])) {
    throw new Error('Null Island [0,0] rejected for coordinate transformation.');
  }
  if (!isValidLngLat([lng, lat])) {
    throw new Error(`Coordinates [${lng}, ${lat}] exceed valid WGS84 bounds.`);
  }

  const [easting, northing] = projectWgs84TransverseMercator(lng, lat, {
    centralMeridianDeg: 19.0,
    scaleFactor: 1.0,
    falseEasting: 0,
    falseNorthing: 0,
  });

  // South African Gauss Conform Lo19 is South-Oriented: Y = Westing (-easting), X = Southing (-northing)
  const y = -easting;
  const x = -northing;

  return {
    y: Math.round(y * 100) / 100,
    x: Math.round(x * 100) / 100,
    centralMeridian: 19,
    crs: 'EPSG:2048',
  };
}

/**
 * Formats Lo19 coordinates in statutory SG notation: Y +12345.67 X +3745678.90
 */
export function formatLoDisplay(coords: Lo19Coordinates): string {
  const ySign = coords.y >= 0 ? '+' : '';
  const xSign = coords.x >= 0 ? '+' : '';
  return `Y ${ySign}${coords.y.toFixed(2)}m  X ${xSign}${coords.x.toFixed(2)}m (Lo19)`;
}
