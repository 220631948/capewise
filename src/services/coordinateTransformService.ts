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
 * CHANGE NOTES:
 *   - 2026-12-31: Fixed meridional arc e^6 exponent typo (E2^4 -> E2^3) so
 *     South-Oriented EPSG:2048 Southing matches PROJ within 0.01m.
 * ============================================================
 */

import { isValidLngLat, isNullIsland } from '@/types/domain';

export interface Lo19Coordinates {
  y: number; // Westing (metres west of 19°E central meridian)
  x: number; // Southing (metres south of equator)
  centralMeridian: 19;
  crs: 'EPSG:2048';
}

// WGS84 / Hartebeesthoek94 ellipsoid parameters
const A = 6378137.0; // semi-major axis (metres)
const F = 1.0 / 298.257223563; // flattening
const B = A * (1.0 - F); // semi-minor axis
const E2 = (A * A - B * B) / (A * A); // first eccentricity squared
const E_PRIME2 = (A * A - B * B) / (B * B); // second eccentricity squared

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

  const cm = 19.0;
  const latRad = (lat * Math.PI) / 180.0;
  // In South Africa, delta Lambda is (Central Meridian - Longitude) in radians
  const dLngRad = ((cm - lng) * Math.PI) / 180.0;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);

  const t = tanLat * tanLat;
  const c = E_PRIME2 * cosLat * cosLat;
  const nu = A / Math.sqrt(1.0 - E2 * sinLat * sinLat);

  // Meridional arc distance M (from equator to latitude)
  const m =
    A *
    ((1.0 - E2 / 4.0 - (3.0 * E2 * E2) / 64.0 - (5.0 * Math.pow(E2, 3)) / 256.0) * latRad -
      ((3.0 * E2) / 8.0 + (3.0 * E2 * E2) / 32.0 + (45.0 * Math.pow(E2, 3)) / 1024.0) * Math.sin(2.0 * latRad) +
      ((15.0 * E2 * E2) / 256.0 + (45.0 * Math.pow(E2, 3)) / 1024.0) * Math.sin(4.0 * latRad) -
      ((35.0 * Math.pow(E2, 3)) / 3072.0) * Math.sin(6.0 * latRad));

  // Westing (Y) in metres
  const y =
    nu *
    (dLngRad * cosLat +
      (Math.pow(dLngRad, 3) * Math.pow(cosLat, 3) * (1.0 - t + c)) / 6.0 +
      (Math.pow(dLngRad, 5) * Math.pow(cosLat, 5) * (5.0 - 18.0 * t + t * t + 72.0 * c - 58.0 * E_PRIME2)) / 120.0);

  // Southing (X) in metres (negative of northing)
  const x =
    -(
      m +
      nu *
        tanLat *
        ((dLngRad * dLngRad * cosLat * cosLat) / 2.0 +
          (Math.pow(dLngRad, 4) * Math.pow(cosLat, 4) * (5.0 - t + 9.0 * c + 4.0 * c * c)) / 24.0 +
          (Math.pow(dLngRad, 6) * Math.pow(cosLat, 6) * (61.0 - 58.0 * t + t * t + 600.0 * c - 330.0 * E_PRIME2)) / 720.0)
    );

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
