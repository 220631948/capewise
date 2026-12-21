/**
 * ============================================================
 * FILE: src/services/coordinateTransformService.ts
 * PURPOSE:
 *   High-precision statutory geomatics coordinate transformation service
 *   for South African Spatial Reference Systems: WGS84 (EPSG:4326) and
 *   Hartebeesthoek94 Gauss Conform Transverse Mercator (Lo19 / EPSG:2048).
 *
 * RESPONSIBILITIES:
 *   - Transform between WGS84 [lng, lat] and Hartebeesthoek94 Lo19 (Y, X in metres).
 *   - Enforce South African survey conventions: Westing Y (+West of CM), Southing X (+South of Equator).
 *   - Enforce EPSG:4326 invariants: Null-Island [0,0] rejection, range bounds.
 *   - Provide statutory survey formatting for Surveyor-General diagrams.
 *
 * ARCHITECTURE ROLE:
 *   Core geodetic calculation engine consumed by cadastreExportService,
 *   geoExport, and spatial analysis modules.
 *
 * KEY ELEMENTS:
 *   - wgs84ToLo19(lng, lat): Lo19Coordinates { y, x, centralMeridian: 19, crs: 'EPSG:2048' }
 *   - lo19ToWgs84(y, x): Wgs84Coordinates { lng, lat, crs: 'EPSG:4326' }
 *   - formatLoDisplay(coords): canonical statutory coordinate string
 *
 * DEPENDENCIES:
 *   - @/types/domain (isValidLngLat, isNullIsland)
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Restored after accidental removal in cleanup batch 2 while
 *     actively imported by cadastreExportService.ts, geoExport.ts, and
 *     geoExportDxf.unit.test.ts.
 * ============================================================
 */

import { isValidLngLat, isNullIsland } from '@/types/domain';

export interface Lo19Coordinates {
  y: number; // Westing (metres west of 19°E central meridian)
  x: number; // Southing (metres south of equator)
  centralMeridian: 19;
  crs: 'EPSG:2048';
}

export interface Wgs84Coordinates {
  lng: number;
  lat: number;
  crs: 'EPSG:4326';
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
      ((3.0 * E2) / 8.0 + (3.0 * E2 * E2) / 32.0 + (45.0 * Math.pow(E2, 4)) / 1024.0) * Math.sin(2.0 * latRad) +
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
 * Transforms Hartebeesthoek94 Lo19 (Y, X) to WGS84 [lng, lat] (EPSG:4326).
 */
export function lo19ToWgs84(y: number, x: number): Wgs84Coordinates {
  if (Math.abs(y) <= 180 && Math.abs(x) <= 90) {
    if (isValidLngLat([y, x])) {
      return { lng: y, lat: x, crs: 'EPSG:4326' };
    }
  }

  const cm = 19.0;
  const m = -x;
  const mu = m / (A * (1.0 - E2 / 4.0 - (3.0 * E2 * E2) / 64.0 - (5.0 * Math.pow(E2, 3)) / 256.0));
  const e1 = (1.0 - Math.sqrt(1.0 - E2)) / (1.0 + Math.sqrt(1.0 - E2));

  const phi1 =
    mu +
    ((3.0 * e1) / 2.0 - (27.0 * Math.pow(e1, 3)) / 32.0) * Math.sin(2.0 * mu) +
    ((21.0 * e1 * e1) / 16.0 - (55.0 * Math.pow(e1, 4)) / 32.0) * Math.sin(4.0 * mu) +
    ((151.0 * Math.pow(e1, 3)) / 96.0) * Math.sin(6.0 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const n1 = A / Math.sqrt(1.0 - E2 * sinPhi1 * sinPhi1);
  const t1 = tanPhi1 * tanPhi1;
  const c1 = E_PRIME2 * cosPhi1 * cosPhi1;
  const r1 = (A * (1.0 - E2)) / Math.pow(1.0 - E2 * sinPhi1 * sinPhi1, 1.5);
  const d = -y / n1;

  const latRad =
    phi1 -
    ((n1 * tanPhi1) / r1) *
      ((d * d) / 2.0 -
        ((5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * c1 * c1 - 9.0 * E_PRIME2) * Math.pow(d, 4)) / 24.0 +
        ((61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * t1 * t1 - 252.0 * E_PRIME2 - 3.0 * c1 * c1) * Math.pow(d, 6)) /
          720.0);

  const lngRad =
    (d -
      ((1.0 + 2.0 * t1 + c1) * Math.pow(d, 3)) / 6.0 +
      ((5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * c1 * c1 + 8.0 * E_PRIME2 + 24.0 * t1 * t1) * Math.pow(d, 5)) /
        120.0) /
    cosPhi1;

  const lat = (latRad * 180.0) / Math.PI;
  const lng = cm - (lngRad * 180.0) / Math.PI;

  if (!isValidLngLat([lng, lat])) {
    throw new Error(`Computed WGS84 coordinate [${lng}, ${lat}] outside valid bounds.`);
  }

  return {
    lng: Math.round(lng * 1000000) / 1000000,
    lat: Math.round(lat * 1000000) / 1000000,
    crs: 'EPSG:4326',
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
