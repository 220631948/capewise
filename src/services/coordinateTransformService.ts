/**
 * ============================================================
 * FILE: src/services/coordinateTransformService.ts
 * PURPOSE:
 *   High-precision statutory geomatics coordinate transformation service
 *   for South African Spatial Reference Systems: WGS84 (EPSG:4326) and
 *   Hartebeesthoek94 Gauss Conform Transverse Mercator (Lo15–Lo33,
 *   including Lo19 / EPSG:2048).
 *
 * RESPONSIBILITIES:
 *   - Delegate WGS84 <-> Hartebeesthoek94 Lo transforms to the shared
 *     isomorphic proj4 engine (`src/shared/spatial/crsEngine.ts`).
 *   - Enforce South African survey conventions: Westing Y (+West of CM),
 *     Southing X (+South of Equator).
 *   - Enforce EPSG:4326 invariants: Null-Island [0,0] rejection, range bounds.
 *   - Provide statutory survey formatting for Surveyor-General diagrams.
 *
 * ARCHITECTURE ROLE:
 *   Core geodetic calculation façade consumed by geoExport (DXF projection),
 *   cadastreExportService (PDF Lo19 metadata), cartographicPrintService,
 *   and spatial export tests.
 *
 * KEY ELEMENTS:
 *   - wgs84ToLo19(lng, lat): Lo19Coordinates { y, x, centralMeridian: 19, crs: 'EPSG:2048' }
 *   - lo19ToWgs84(y, x): [lng, lat]
 *   - wgs84ToLo / loToWgs84 (re-exported from shared crsEngine)
 *   - formatLoDisplay(coords): canonical statutory coordinate string
 *
 * DEPENDENCIES:
 *   - ../shared/spatial/crsEngine
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced hand-rolled ellipsoid math (which contained an
 *     E2^4 meridional arc bug and omitted an inverse) with delegation to
 *     the unified proj4 crsEngine.
 * ============================================================
 */

import {
  wgs84ToLo,
  loToWgs84,
  type LoCoordinates,
  type SouthAfricanLoMeridian,
} from '../shared/spatial/crsEngine';

export { wgs84ToLo, loToWgs84, type LoCoordinates, type SouthAfricanLoMeridian };

export interface Lo19Coordinates {
  y: number; // Westing (metres west of 19°E central meridian)
  x: number; // Southing (metres south of equator)
  centralMeridian: 19;
  crs: 'EPSG:2048';
}

/**
 * Transforms WGS84 [lng, lat] to Hartebeesthoek94 Lo19 (EPSG:2048) via the
 * shared proj4 CRS engine.
 * Note: South African Lo coordinates convention:
 *   Y = Westing (positive West of central meridian 19°E)
 *   X = Southing (positive South of equator, so -lat produces positive X)
 */
export function wgs84ToLo19(lng: number, lat: number): Lo19Coordinates {
  const result = wgs84ToLo(lng, lat, 19);
  return {
    y: result.y,
    x: result.x,
    centralMeridian: 19,
    crs: 'EPSG:2048',
  };
}

/**
 * Transforms Hartebeesthoek94 Lo19 (EPSG:2048) Westing Y and Southing X
 * metres back to WGS84 [lng, lat] (EPSG:4326).
 */
export function lo19ToWgs84(y: number, x: number): [number, number] {
  return loToWgs84(y, x, 19);
}

/**
 * Formats Lo coordinates in statutory SG notation: Y +12345.67m  X +3745678.90m (Lo19)
 */
export function formatLoDisplay(coords: Pick<LoCoordinates, 'y' | 'x' | 'centralMeridian'>): string {
  const ySign = coords.y >= 0 ? '+' : '';
  const xSign = coords.x >= 0 ? '+' : '';
  return `Y ${ySign}${coords.y.toFixed(2)}m  X ${xSign}${coords.x.toFixed(2)}m (Lo${coords.centralMeridian})`;
}
