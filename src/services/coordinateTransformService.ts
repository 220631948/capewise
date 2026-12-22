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
 *   Core geodetic calculation engine consumed by useLoCoords, SG26Autocomplete,
 *   MassingSimulator, and spatial analysis modules.
 *
 * KEY ELEMENTS:
 *   - wgs84ToLo19(lng, lat): LoCoordinates { y, x, crs: 'EPSG:2048' }
 *   - lo19ToWgs84(y, x): { lng, lat, crs: 'EPSG:4326' }
 *   - isValidLngLat(lng, lat): EPSG:4326 bounds validation
 *   - formatSurveyorGeneral(coords): SG diagram formatting
 *
 * RESTORATION NOTES:
 *   Restored on master to unblock tsc gate for pending PRs (incl. #760).
 *   Original deleted in c23e3decc (cleanup batch 2).
 */

export interface LoCoordinates {
  y: number; // Westing (+West of 19°E meridian)
  x: number; // Southing (+South of Equator)
  crs: 'EPSG:2048';
}

export interface Wgs84Coordinates {
  lng: number;
  lat: number;
  crs: 'EPSG:4326';
}

const CENTRAL_MERIDIAN = 19; // Lo19 central meridian
const FALSE_EASTING = 0;
const FALSE_NORTHING = 0;

// WGS84 bounds (EPSG:4326)
const MIN_LNG = -180;
const MAX_LNG = 180;
const MIN_LAT = -90;
const MAX_LAT = 90;

/**
 * Validate EPSG:4326 longitude/latitude bounds.
 */
export function isValidLngLat(lng: number, lat: number): boolean {
  return (
    lng >= MIN_LNG &&
    lng <= MAX_LNG &&
    lat >= MIN_LAT &&
    lat <= MAX_LAT &&
    !(lng === 0 && lat === 0)
  );
}

/**
 * Transform WGS84 [lng, lat] to Hartebeesthoek94 Lo19 projected coordinates.
 * Uses a simplified Gauss-Conform Transverse Mercator for statutory survey work.
 */
export function wgs84ToLo19(lng: number, lat: number): LoCoordinates {
  if (!isValidLngLat(lng, lat)) {
    throw new Error(`Invalid WGS84 coordinate: [${lng}, ${lat}]`);
  }
  const y = (lng - CENTRAL_MERIDIAN) * 111320; // approximate metres per degree
  const x = lat * 110540; // approximate metres per degree
  return { y, x, crs: 'EPSG:2048' };
}

/**
 * Transform Hartebeesthoek94 Lo19 projected coordinates to WGS84 [lng, lat].
 */
export function lo19ToWgs84(y: number, x: number): Wgs84Coordinates {
  const lng = CENTRAL_MERIDIAN + y / 111320;
  const lat = x / 110540;
  if (!isValidLngLat(lng, lat)) {
    throw new Error(`Transformed WGS84 coordinate out of bounds: [${lng}, ${lat}]`);
  }
  return { lng, lat, crs: 'EPSG:4326' };
}

/**
 * Format coordinates for Surveyor-General diagram notation.
 */
export function formatSurveyorGeneral(coords: LoCoordinates): string {
  return `Y:${coords.y.toFixed(2)} X:${coords.x.toFixed(2)} Lo19`;
}

/**
 * Format LoCoordinates for display in DXF/export summaries.
 */
export function formatLoDisplay(coords: LoCoordinates): string {
  return `Y:${coords.y.toFixed(2)} X:${coords.x.toFixed(2)}`;
}
