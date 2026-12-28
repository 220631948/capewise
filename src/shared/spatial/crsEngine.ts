/**
 * ============================================================
 * FILE: src/shared/spatial/crsEngine.ts
 * PURPOSE:
 *   Single authoritative, isomorphic proj4-backed Coordinate Reference
 *   System (CRS) engine shared across CapeWise client and server code.
 *   Registers canonical definitions for WGS84 (EPSG:4326), WGS84 UTM
 *   South zones (EPSG:32733–32736, including EPSG:32734), Web Mercator
 *   (EPSG:3857), and all South African Hartebeesthoek94 Lo zones
 *   (EPSG:2046–2055, Lo15 through Lo33).
 *
 * RESPONSIBILITIES:
 *   - Register canonical proj4 CRS definitions once for browser & Node.
 *   - Provide bidirectional wgs84ToLo / loToWgs84 with explicit South
 *     African Westing (+Y west) and Southing (+X south) axis mapping.
 *   - Provide bidirectional EPSG:32734 (WGS84 UTM 34S) metric transforms.
 *   - Provide unified WKT (.prj) CRS and axis-order resolution that fails
 *     closed on ambiguous or unsupported projections (no heuristic flipping).
 *   - Enforce Null Island [0,0] and range guardrails before every forward
 *     or inverse transform, and preserve optional Z and M dimensions.
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial foundation consumed by coordinateTransformService.ts,
 *   SpatialComputationService.ts, gisImportNormalizer.ts, and
 *   src/server/services/gisUploadService.ts.
 *
 * KEY ELEMENTS:
 *   - CrsError, SouthAfricanLoMeridian, SouthAfricanLoEpsg, LoCoordinates
 *   - SOUTH_AFRICAN_LO_MERIDIANS, SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN
 *   - wgs84ToLo, loToWgs84, wgs84ToUtm34S, utm34SToWgs84
 *   - resolveWktCrs, createWktToWgs84Transformer, reprojectPositionToWgs84
 *
 * DEPENDENCIES:
 *   - proj4 (pure JS, isomorphic)
 *   - ../../utils/coordinateGuards (zero-dependency WGS84 & Null Island guards)
 *
 * DATA FLOW:
 *   Input:  WGS84 [lng, lat], projected [x, y, z?, m?], or ESRI WKT .prj text
 *   Output: Validated EPSG:4326 [lng, lat, z?, m?], LoCoordinates, or UTM XY
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unified proj4 CRS engine replacing four
 *     disconnected client/server implementations.
 *
 * AI AGENT NOTES:
 *   - Keep strictly free of Node-only APIs (fs, path, Buffer, process)
 *     so Vite browser bundles, workers, and Node Express share one module.
 *   - proj4 ignores +axis=wsu on +proj=tmerc; always apply explicit
 *     axis-orientation mapping via axisOrder metadata, never coordinate sign heuristics.
 * ============================================================
 */

import proj4 from 'proj4';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland,
  isWithinWgs84Bounds,
} from '../../utils/coordinateGuards';

export type SouthAfricanLoMeridian = 15 | 17 | 19 | 21 | 23 | 25 | 27 | 29 | 31 | 33;

export type SouthAfricanLoEpsg =
  | 'EPSG:2046'
  | 'EPSG:2047'
  | 'EPSG:2048'
  | 'EPSG:2049'
  | 'EPSG:2050'
  | 'EPSG:2051'
  | 'EPSG:2052'
  | 'EPSG:2053'
  | 'EPSG:2054'
  | 'EPSG:2055';

export type SouthAfricanUtmZone = 33 | 34 | 35 | 36;
export type SouthAfricanUtmEpsg = 'EPSG:32733' | 'EPSG:32734' | 'EPSG:32735' | 'EPSG:32736';

export type CrsAxisOrder = 'wsu' | 'enu';

export type CrsErrorCode =
  | 'NULL_ISLAND'
  | 'OUT_OF_RANGE'
  | 'INVALID_COORDINATE'
  | 'UNSUPPORTED_CRS'
  | 'AMBIGUOUS_CRS';

export class CrsError extends Error {
  readonly code: CrsErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: CrsErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CrsError';
    this.code = code;
    this.details = details;
  }
}

export interface LoCoordinates<CM extends SouthAfricanLoMeridian = SouthAfricanLoMeridian> {
  /** Westing in metres (positive West of the central meridian). */
  y: number;
  /** Southing in metres (positive South of the Equator). */
  x: number;
  centralMeridian: CM;
  crs: SouthAfricanLoEpsg;
}

export interface ResolvedWktCrs {
  kind: 'wgs84' | 'hartebeesthoek94-lo' | 'utm-south' | 'web-mercator';
  name: string;
  label: string;
  epsg: string | null;
  reprojected: boolean;
  southOriented: boolean;
  axisOrder: CrsAxisOrder;
  centralMeridian?: number;
  latitudeOfOrigin?: number;
  scaleFactor?: number;
  falseEasting?: number;
  falseNorthing?: number;
  utmZone?: SouthAfricanUtmZone;
  proj4Def: string;
}

export interface WktToWgs84Transformer {
  crs: ResolvedWktCrs;
  transform: (coord: readonly number[]) => number[];
}

export const SOUTH_AFRICAN_LO_MERIDIANS: readonly SouthAfricanLoMeridian[] = [
  15, 17, 19, 21, 23, 25, 27, 29, 31, 33,
] as const;

export const SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN: Readonly<
  Record<SouthAfricanLoMeridian, SouthAfricanLoEpsg>
> = {
  15: 'EPSG:2046',
  17: 'EPSG:2047',
  19: 'EPSG:2048',
  21: 'EPSG:2049',
  23: 'EPSG:2050',
  25: 'EPSG:2051',
  27: 'EPSG:2052',
  29: 'EPSG:2053',
  31: 'EPSG:2054',
  33: 'EPSG:2055',
} as const;

export const SOUTH_AFRICAN_LO_MERIDIAN_BY_EPSG: Readonly<
  Record<SouthAfricanLoEpsg, SouthAfricanLoMeridian>
> = {
  'EPSG:2046': 15,
  'EPSG:2047': 17,
  'EPSG:2048': 19,
  'EPSG:2049': 21,
  'EPSG:2050': 23,
  'EPSG:2051': 25,
  'EPSG:2052': 27,
  'EPSG:2053': 29,
  'EPSG:2054': 31,
  'EPSG:2055': 33,
} as const;

const WEB_MERCATOR_MAX_LAT = 85.0511;
const MAX_LO_ABS_METERS = 10_000_000;
const MAX_WEB_MERCATOR_METERS = 20_037_508.35;

/**
 * Canonical proj4 CRS definitions registered for both browser and Node runtimes.
 */
export const CANONICAL_PROJ4_DEFS: Readonly<Record<string, string>> = {
  'EPSG:4326': '+proj=longlat +datum=WGS84 +no_defs +type=crs',
  'EPSG:4148': '+proj=longlat +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +no_defs +type=crs',
  'EPSG:3857':
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs',
  'EPSG:32733': '+proj=utm +zone=33 +south +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32734': '+proj=utm +zone=34 +south +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32735': '+proj=utm +zone=35 +south +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32736': '+proj=utm +zone=36 +south +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:2046':
    '+proj=tmerc +lat_0=0 +lon_0=15 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2047':
    '+proj=tmerc +lat_0=0 +lon_0=17 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2048':
    '+proj=tmerc +lat_0=0 +lon_0=19 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2049':
    '+proj=tmerc +lat_0=0 +lon_0=21 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2050':
    '+proj=tmerc +lat_0=0 +lon_0=23 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2051':
    '+proj=tmerc +lat_0=0 +lon_0=25 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2052':
    '+proj=tmerc +lat_0=0 +lon_0=27 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2053':
    '+proj=tmerc +lat_0=0 +lon_0=29 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2054':
    '+proj=tmerc +lat_0=0 +lon_0=31 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2055':
    '+proj=tmerc +lat_0=0 +lon_0=33 +k=1 +x_0=0 +y_0=0 +axis=wsu +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
} as const;

let defsRegistered = false;

/**
 * Idempotently registers all canonical CapeWise CRS definitions in proj4.
 */
export function ensureCrsDefinitionsRegistered(): void {
  if (defsRegistered) return;
  for (const [code, def] of Object.entries(CANONICAL_PROJ4_DEFS)) {
    proj4.defs(code, def);
  }
  defsRegistered = true;
}

ensureCrsDefinitionsRegistered();

export function isSupportedLoMeridian(cm: number): cm is SouthAfricanLoMeridian {
  return (
    Number.isInteger(cm) &&
    cm >= 15 &&
    cm <= 33 &&
    cm % 2 === 1
  );
}

export function getLoEpsgCode(centralMeridian: SouthAfricanLoMeridian): SouthAfricanLoEpsg {
  if (!isSupportedLoMeridian(centralMeridian)) {
    throw new CrsError(
      'UNSUPPORTED_CRS',
      `Unsupported South African Lo central meridian "${String(centralMeridian)}". Expected an odd meridian between 15 and 33.`,
      { centralMeridian },
    );
  }
  return SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN[centralMeridian];
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function preserveExtraDimensions(coord: readonly number[], lng: number, lat: number): number[] {
  if (coord.length <= 2) {
    return [lng, lat];
  }
  const extra: number[] = [];
  for (let i = 2; i < coord.length; i += 1) {
    const v = coord[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      extra.push(v);
    }
  }
  return extra.length > 0 ? [lng, lat, ...extra] : [lng, lat];
}

/**
 * Validates an EPSG:4326 [lng, lat] input, rejecting non-finite numbers,
 * Null Island [0, 0], and out-of-range coordinates before transformation.
 */
export function assertValidWgs84Coordinate(lng: number, lat: number): void {
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new CrsError(
      'INVALID_COORDINATE',
      `Coordinates [${String(lng)}, ${String(lat)}] must be finite numeric values.`,
      { lng, lat },
    );
  }
  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    throw new CrsError(
      'NULL_ISLAND',
      'Null Island [0,0] rejected for coordinate transformation.',
      { lng, lat },
    );
  }
  if (!isWithinWgs84Bounds(lng, lat)) {
    throw new CrsError(
      'OUT_OF_RANGE',
      `Coordinates [${lng}, ${lat}] exceed valid WGS84 bounds.`,
      { lng, lat },
    );
  }
}

function assertValidProjectedCoordinate(
  x: number,
  y: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  crsLabel: string,
): void {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new CrsError(
      'INVALID_COORDINATE',
      `Projected ${crsLabel} coordinates [${String(x)}, ${String(y)}] must be finite numeric values.`,
      { x, y, crsLabel },
    );
  }
  if (x === 0 && y === 0) {
    throw new CrsError(
      'NULL_ISLAND',
      `Null Island / zero origin [0, 0] rejected for ${crsLabel} inverse transformation.`,
      { x, y, crsLabel },
    );
  }
  if (x < minX || x > maxX || y < minY || y > maxY) {
    throw new CrsError(
      'OUT_OF_RANGE',
      `Projected ${crsLabel} coordinates [${x}, ${y}] exceed valid projection bounds.`,
      { x, y, crsLabel },
    );
  }
}

/**
 * Transforms WGS84 [lng, lat] (EPSG:4326) to South African Hartebeesthoek94
 * Lo coordinates (EPSG:2046–2055) with explicit Westing (+Y west of CM) and
 * Southing (+X south of Equator) axis mapping.
 */
export function wgs84ToLo<CM extends SouthAfricanLoMeridian>(
  lng: number,
  lat: number,
  centralMeridian: CM,
): LoCoordinates<CM> {
  assertValidWgs84Coordinate(lng, lat);
  const epsg = getLoEpsgCode(centralMeridian);
  ensureCrsDefinitionsRegistered();

  // proj4 ignores +axis=wsu on +proj=tmerc and outputs ENU [easting, northing].
  // Explicitly negate into South African Westing (+Y west) and Southing (+X south).
  const [easting, northing] = proj4('EPSG:4326', epsg, [lng, lat]);
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    throw new CrsError(
      'INVALID_COORDINATE',
      `Forward projection to ${epsg} produced non-finite coordinates.`,
      { lng, lat, epsg },
    );
  }

  return {
    y: normalizeZero(-easting),
    x: normalizeZero(-northing),
    centralMeridian,
    crs: epsg,
  };
}

/**
 * Transforms South African Hartebeesthoek94 Lo coordinates (Westing Y, Southing X)
 * back to WGS84 [lng, lat] (EPSG:4326).
 */
export function loToWgs84(
  y: number,
  x: number,
  centralMeridian: SouthAfricanLoMeridian,
): [number, number] {
  const epsg = getLoEpsgCode(centralMeridian);
  assertValidProjectedCoordinate(
    y,
    x,
    -MAX_LO_ABS_METERS,
    MAX_LO_ABS_METERS,
    -MAX_LO_ABS_METERS,
    MAX_LO_ABS_METERS,
    `Hartebeesthoek94 Lo${centralMeridian} (${epsg})`,
  );
  ensureCrsDefinitionsRegistered();

  // Explicit inverse of South-Oriented Westing/Southing to ENU Easting/Northing.
  const easting = normalizeZero(-y);
  const northing = normalizeZero(-x);
  const [lng, lat] = proj4(epsg, 'EPSG:4326', [easting, northing]);
  assertValidWgs84Coordinate(lng, lat);
  return [lng, lat];
}

/**
 * Transforms WGS84 [lng, lat] (EPSG:4326) to WGS84 UTM Zone 34S (EPSG:32734)
 * conformal metric coordinates [easting, northing] in metres.
 */
export function wgs84ToUtm34S(lng: number, lat: number): [number, number] {
  assertValidWgs84Coordinate(lng, lat);
  ensureCrsDefinitionsRegistered();
  const [easting, northing] = proj4('EPSG:4326', 'EPSG:32734', [lng, lat]);
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    throw new CrsError(
      'INVALID_COORDINATE',
      'Forward projection to EPSG:32734 produced non-finite coordinates.',
      { lng, lat },
    );
  }
  return [easting, northing];
}

/**
 * Transforms WGS84 UTM Zone 34S (EPSG:32734) [easting, northing] metres
 * back to WGS84 [lng, lat] (EPSG:4326).
 */
export function utm34SToWgs84(easting: number, northing: number): [number, number] {
  assertValidProjectedCoordinate(
    easting,
    northing,
    -2_000_000,
    3_000_000,
    0,
    10_000_000,
    'WGS84 UTM Zone 34S (EPSG:32734)',
  );
  ensureCrsDefinitionsRegistered();
  const [lng, lat] = proj4('EPSG:32734', 'EPSG:4326', [easting, northing]);
  assertValidWgs84Coordinate(lng, lat);
  return [lng, lat];
}

/**
 * Transforms WGS84 [lng, lat] to Spherical Mercator (EPSG:3857) for map-tile
 * and viewport math only. Rejects Null Island [0, 0] and latitudes beyond ±85.0511.
 */
export function wgs84ToWebMercator(lng: number, lat: number): [number, number] {
  assertValidWgs84Coordinate(lng, lat);
  if (lat < -WEB_MERCATOR_MAX_LAT || lat > WEB_MERCATOR_MAX_LAT) {
    throw new CrsError(
      'OUT_OF_RANGE',
      `Coordinates [Lng: ${lng}, Lat: ${lat}] fall outside valid projection boundaries.`,
      { lng, lat },
    );
  }
  const x = (lng * 20037508.34) / 180;
  let y = Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180);
  y = (y * 20037508.34) / 180;
  return [x, y];
}

/**
 * Transforms Spherical Mercator (EPSG:3857) metres back to WGS84 [lng, lat]
 * for map-tile and viewport math only.
 */
export function webMercatorToWgs84(x: number, y: number): [number, number] {
  assertValidProjectedCoordinate(
    x,
    y,
    -MAX_WEB_MERCATOR_METERS,
    MAX_WEB_MERCATOR_METERS,
    -MAX_WEB_MERCATOR_METERS,
    MAX_WEB_MERCATOR_METERS,
    'Web Mercator (EPSG:3857)',
  );
  const lng = (x * 180) / 20037508.34;
  let lat = (y * 180) / 20037508.34;
  lat = (360 / Math.PI) * Math.atan(Math.exp((lat * Math.PI) / 180)) - 90;
  assertValidWgs84Coordinate(lng, lat);
  return [lng, lat];
}

// ============================================================================
// Unified WKT (.prj) CRS & Axis-Order Resolution (Client + Server)
// ============================================================================

function extractWktParam(wkt: string, paramName: string): number | null {
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`PARAMETER\\s*\\[\\s*["']${escaped}["']\\s*,\\s*([+-]?\\d+(?:\\.\\d+)?)`, 'i');
  const match = wkt.match(re);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

function extractWktName(wkt: string): string {
  const projMatch = wkt.match(/PROJCS\s*\[\s*["']([^"']+)["']/i);
  if (projMatch) return projMatch[1].trim();
  const gcsMatch = wkt.match(/GEOGCS\s*\[\s*["']([^"']+)["']/i);
  if (gcsMatch) return gcsMatch[1].trim();
  return 'Unknown CRS';
}

function extractWktEpsg(wkt: string): string | null {
  const matches = [...wkt.matchAll(/AUTHORITY\s*\[\s*["']EPSG["']\s*,\s*["'](\d+)["']\s*\]/gi)];
  if (matches.length === 0) return null;
  const code = matches[matches.length - 1][1];
  return code ? `EPSG:${code}` : null;
}

function inferLoMeridianFromWkt(wkt: string, crsName: string, epsg: string | null): number | null {
  const fromParam = extractWktParam(wkt, 'central_meridian');
  if (fromParam !== null) return fromParam;

  const upperName = crsName.toUpperCase();
  const nameMatch = upperName.match(/LO\s*[_-]?\s*(15|17|19|21|23|25|27|29|31|33)\b/);
  if (nameMatch) return Number(nameMatch[1]);

  const upperWkt = wkt.toUpperCase();
  const wktMatch = upperWkt.match(/LO\s*[_-]?\s*(15|17|19|21|23|25|27|29|31|33)\b/);
  if (wktMatch) return Number(wktMatch[1]);

  if (epsg && epsg in SOUTH_AFRICAN_LO_MERIDIAN_BY_EPSG) {
    return SOUTH_AFRICAN_LO_MERIDIAN_BY_EPSG[epsg as SouthAfricanLoEpsg];
  }
  return null;
}

/**
 * Resolves an ESRI WKT `.prj` string into an explicit, validated CRS
 * definition with deterministic axis-order metadata. Fails closed with
 * `CrsError` on ambiguous or unsupported projections.
 */
export function resolveWktCrs(prjText: string | null | undefined): ResolvedWktCrs {
  if (!prjText || !prjText.trim()) {
    return {
      kind: 'wgs84',
      name: 'WGS 84 (assumed EPSG:4326)',
      label: 'WGS84 (EPSG:4326)',
      epsg: 'EPSG:4326',
      reprojected: false,
      southOriented: false,
      axisOrder: 'enu',
      proj4Def: 'EPSG:4326',
    };
  }

  const wkt = prjText.trim();
  const upper = wkt.toUpperCase();
  const crsName = extractWktName(wkt);
  const epsg = extractWktEpsg(wkt);
  const isProjected = /\bPROJCS\s*\[/i.test(wkt);

  // 1. Geographic CRS (unprojected)
  if (!isProjected) {
    if (/\bGEOGCS\s*\[/i.test(wkt)) {
      if (
        upper.includes('WGS_1984') ||
        upper.includes('WGS 84') ||
        upper.includes('WGS84') ||
        epsg === 'EPSG:4326'
      ) {
        return {
          kind: 'wgs84',
          name: crsName || 'WGS 84',
          label: 'WGS84 (EPSG:4326)',
          epsg: 'EPSG:4326',
          reprojected: false,
          southOriented: false,
          axisOrder: 'enu',
          proj4Def: 'EPSG:4326',
        };
      }
      if (upper.includes('HARTEBEESTHOEK') || epsg === 'EPSG:4148') {
        return {
          kind: 'wgs84',
          name: crsName || 'Hartebeesthoek94',
          label: 'Hartebeesthoek94 Geographic (EPSG:4148 / WGS84-compatible)',
          epsg: 'EPSG:4148',
          reprojected: false,
          southOriented: false,
          axisOrder: 'enu',
          proj4Def: 'EPSG:4148',
        };
      }
    }
    throw new CrsError(
      'UNSUPPORTED_CRS',
      `Unsupported coordinate system "${crsName}". Export in WGS84 (EPSG:4326), WGS84 UTM 34S (EPSG:32734), or Hartebeesthoek94 Lo19 (EPSG:2048) and retry.`,
      { crsName, epsg },
    );
  }

  // 2. Web Mercator (EPSG:3857 / 900913)
  if (
    epsg === 'EPSG:3857' ||
    epsg === 'EPSG:900913' ||
    upper.includes('WEB_MERCATOR') ||
    upper.includes('PSEUDO_MERCATOR') ||
    upper.includes('MERCATOR_AUXILIARY_SPHERE')
  ) {
    return {
      kind: 'web-mercator',
      name: crsName,
      label: 'Web Mercator (EPSG:3857)',
      epsg: 'EPSG:3857',
      reprojected: true,
      southOriented: false,
      axisOrder: 'enu',
      proj4Def: 'EPSG:3857',
    };
  }

  // 3. South African Hartebeesthoek94 Lo zones (EPSG:2046–2055, Lo15–Lo33)
  const isSouthOrientedProjection =
    /PROJECTION\s*\[\s*["']Transverse_Mercator_South_Orientat?ed["']\s*\]/i.test(wkt);
  const isLoEpsg = epsg !== null && /^EPSG:20(4[6-9]|5[0-5])$/.test(epsg);
  const isHartebeesthoek =
    upper.includes('HARTEBEESTHOEK') ||
    /LO\s*[_-]?\s*(15|17|19|21|23|25|27|29|31|33)\b/.test(upper) ||
    isLoEpsg ||
    isSouthOrientedProjection;

  if (isHartebeesthoek && (upper.includes('TRANSVERSE_MERCATOR') || isLoEpsg)) {
    const centralMeridian = inferLoMeridianFromWkt(wkt, crsName, epsg);
    if (centralMeridian === null || !isSupportedLoMeridian(centralMeridian)) {
      throw new CrsError(
        'AMBIGUOUS_CRS',
        `Ambiguous Hartebeesthoek94 Lo projection "${crsName}": missing or unsupported central meridian (${String(centralMeridian)}).`,
        { crsName, epsg, centralMeridian },
      );
    }

    const hasWestAxis = /AXIS\s*\[\s*["'][^"']*["']\s*,\s*WEST\s*\]/i.test(wkt);
    const hasSouthAxis = /AXIS\s*\[\s*["'][^"']*["']\s*,\s*SOUTH\s*\]/i.test(wkt);
    const hasEastAxis = /AXIS\s*\[\s*["'][^"']*["']\s*,\s*EAST\s*\]/i.test(wkt);
    const hasNorthAxis = /AXIS\s*\[\s*["'][^"']*["']\s*,\s*NORTH\s*\]/i.test(wkt);

    // Fail closed on contradictory axis declarations
    const hasMixedAxes =
      (hasWestAxis && hasNorthAxis) ||
      (hasEastAxis && hasSouthAxis) ||
      (hasWestAxis && hasEastAxis) ||
      (hasSouthAxis && hasNorthAxis) ||
      (isSouthOrientedProjection && (hasEastAxis || hasNorthAxis));

    if (hasMixedAxes) {
      throw new CrsError(
        'AMBIGUOUS_CRS',
        `Ambiguous axis orientation in WKT "${crsName}": conflicting West/South and East/North declarations cannot be resolved safely.`,
        { crsName, epsg, centralMeridian },
      );
    }

    const hasExplicitEnuAxes = hasEastAxis && hasNorthAxis;
    const hasExplicitWsuAxes = hasWestAxis || hasSouthAxis;
    const southOriented =
      isSouthOrientedProjection ||
      hasExplicitWsuAxes ||
      (isLoEpsg && !hasExplicitEnuAxes);

    const latitudeOfOrigin = extractWktParam(wkt, 'latitude_of_origin') ?? 0;
    const scaleFactor = extractWktParam(wkt, 'scale_factor') ?? 1.0;
    const falseEasting = extractWktParam(wkt, 'false_easting') ?? 0;
    const falseNorthing = extractWktParam(wkt, 'false_northing') ?? 0;
    const canonicalEpsg = SOUTH_AFRICAN_LO_EPSG_BY_MERIDIAN[centralMeridian];
    const isCanonicalParams =
      latitudeOfOrigin === 0 &&
      scaleFactor === 1.0 &&
      falseEasting === 0 &&
      falseNorthing === 0;

    const proj4Def = isCanonicalParams
      ? canonicalEpsg
      : `+proj=tmerc +lat_0=${latitudeOfOrigin} +lon_0=${centralMeridian} +k=${scaleFactor} +x_0=${falseEasting} +y_0=${falseNorthing} +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs`;

    return {
      kind: 'hartebeesthoek94-lo',
      name: crsName,
      label: `Hartebeesthoek94 Lo${centralMeridian}${southOriented ? ' (South-Orientated)' : ''}`,
      epsg: southOriented ? (epsg ?? canonicalEpsg) : epsg,
      reprojected: true,
      southOriented,
      axisOrder: southOriented ? 'wsu' : 'enu',
      centralMeridian,
      latitudeOfOrigin,
      scaleFactor,
      falseEasting,
      falseNorthing,
      proj4Def,
    };
  }

  // 4. WGS84 UTM South zones covering South Africa (33S–36S; Cape Town = 34S / EPSG:32734)
  const utmMatch = upper.match(/UTM[\s_]*ZONE[\s_]*(3[3-6])S/);
  const utmEpsgMatch = epsg?.match(/^EPSG:327(3[3-6])$/);
  const hasWgs84Datum =
    upper.includes('WGS_1984') || upper.includes('WGS 84') || upper.includes('WGS84');

  if ((utmMatch && hasWgs84Datum) || utmEpsgMatch) {
    const zone = Number(utmMatch?.[1] ?? utmEpsgMatch?.[1]) as SouthAfricanUtmZone;
    const utmEpsg = `EPSG:327${zone}` as SouthAfricanUtmEpsg;
    const centralMeridian = extractWktParam(wkt, 'central_meridian') ?? (zone - 1) * 6 - 180 + 3;
    const latitudeOfOrigin = extractWktParam(wkt, 'latitude_of_origin') ?? 0;
    const scaleFactor = extractWktParam(wkt, 'scale_factor') ?? 0.9996;
    const falseEasting = extractWktParam(wkt, 'false_easting') ?? 500000;
    const falseNorthing = extractWktParam(wkt, 'false_northing') ?? 10000000;

    return {
      kind: 'utm-south',
      name: crsName,
      label: `WGS84 UTM Zone ${zone}S (${utmEpsg})`,
      epsg: utmEpsg,
      reprojected: true,
      southOriented: false,
      axisOrder: 'enu',
      centralMeridian,
      latitudeOfOrigin,
      scaleFactor,
      falseEasting,
      falseNorthing,
      utmZone: zone,
      proj4Def: utmEpsg,
    };
  }

  // 5. Fail closed on unrecognized / unsupported CRS definitions
  throw new CrsError(
    'UNSUPPORTED_CRS',
    `Unsupported projection "${crsName}". Export in WGS84 (EPSG:4326), WGS84 UTM 34S (EPSG:32734), or Hartebeesthoek94 Lo19 (EPSG:2048) and retry.`,
    { crsName, epsg },
  );
}

/**
 * Reprojects a single coordinate tuple `[x, y, z?, m?]` from a resolved WKT CRS
 * to EPSG:4326 `[lng, lat, z?, m?]`, preserving optional Z and M dimensions.
 * Uses explicit axis-order metadata without heuristic sign flipping.
 */
export function reprojectPositionToWgs84(
  coord: readonly number[],
  crs: ResolvedWktCrs,
): number[] {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new CrsError(
      'INVALID_COORDINATE',
      'Coordinate tuple must contain at least [x, y] numeric components.',
    );
  }

  const rawX = coord[0];
  const rawY = coord[1];
  if (typeof rawX !== 'number' || typeof rawY !== 'number' || !Number.isFinite(rawX) || !Number.isFinite(rawY)) {
    throw new CrsError(
      'INVALID_COORDINATE',
      `Non-finite coordinate [${String(rawX)}, ${String(rawY)}] rejected.`,
    );
  }

  if (crs.kind === 'wgs84') {
    return preserveExtraDimensions(coord, rawX, rawY);
  }

  ensureCrsDefinitionsRegistered();

  if (crs.kind === 'web-mercator') {
    const [lng, lat] = webMercatorToWgs84(rawX, rawY);
    return preserveExtraDimensions(coord, lng, lat);
  }

  if (crs.kind === 'hartebeesthoek94-lo') {
    assertValidProjectedCoordinate(
      rawX,
      rawY,
      -MAX_LO_ABS_METERS,
      MAX_LO_ABS_METERS,
      -MAX_LO_ABS_METERS,
      MAX_LO_ABS_METERS,
      crs.label,
    );
    const fe = crs.falseEasting ?? 0;
    const fn = crs.falseNorthing ?? 0;
    // Deterministic axis mapping from explicit CRS metadata (no heuristic rawY > 0 check).
    const enuX = crs.axisOrder === 'wsu' ? normalizeZero(2 * fe - rawX) : rawX;
    const enuY = crs.axisOrder === 'wsu' ? normalizeZero(2 * fn - rawY) : rawY;
    const [lng, lat] = proj4(crs.proj4Def, 'EPSG:4326', [enuX, enuY]);
    assertValidWgs84Coordinate(lng, lat);
    return preserveExtraDimensions(coord, lng, lat);
  }

  if (crs.kind === 'utm-south') {
    assertValidProjectedCoordinate(
      rawX,
      rawY,
      -2_000_000,
      3_000_000,
      0,
      10_000_000,
      crs.label,
    );
    const [lng, lat] = proj4(crs.proj4Def, 'EPSG:4326', [rawX, rawY]);
    assertValidWgs84Coordinate(lng, lat);
    return preserveExtraDimensions(coord, lng, lat);
  }

  throw new CrsError(
    'UNSUPPORTED_CRS',
    `Unsupported projection "${crs.label}".`,
  );
}

/**
 * Builds a reusable WKT-to-EPSG:4326 coordinate transformer with explicit
 * axis-order metadata and Z/M coordinate preservation. Fails closed on
 * ambiguous or unsupported WKT definitions.
 */
export function createWktToWgs84Transformer(
  prjText: string | null | undefined,
): WktToWgs84Transformer {
  const crs = resolveWktCrs(prjText);
  if (!crs.reprojected) {
    return {
      crs,
      transform: (coord) => preserveExtraDimensions(coord, coord[0], coord[1]),
    };
  }

  ensureCrsDefinitionsRegistered();
  const converter = proj4(crs.proj4Def, 'EPSG:4326');

  if (crs.kind === 'web-mercator') {
    return {
      crs,
      transform: (coord) => {
        const [lng, lat] = webMercatorToWgs84(coord[0], coord[1]);
        return preserveExtraDimensions(coord, lng, lat);
      },
    };
  }

  if (crs.kind === 'hartebeesthoek94-lo') {
    const fe = crs.falseEasting ?? 0;
    const fn = crs.falseNorthing ?? 0;
    const isWsu = crs.axisOrder === 'wsu';
    return {
      crs,
      transform: (coord) => {
        const rawX = coord[0];
        const rawY = coord[1];
        assertValidProjectedCoordinate(
          rawX,
          rawY,
          -MAX_LO_ABS_METERS,
          MAX_LO_ABS_METERS,
          -MAX_LO_ABS_METERS,
          MAX_LO_ABS_METERS,
          crs.label,
        );
        const enuX = isWsu ? normalizeZero(2 * fe - rawX) : rawX;
        const enuY = isWsu ? normalizeZero(2 * fn - rawY) : rawY;
        const [lng, lat] = converter.forward([enuX, enuY]);
        assertValidWgs84Coordinate(lng, lat);
        return preserveExtraDimensions(coord, lng, lat);
      },
    };
  }

  // utm-south
  return {
    crs,
    transform: (coord) => {
      const rawX = coord[0];
      const rawY = coord[1];
      assertValidProjectedCoordinate(
        rawX,
        rawY,
        -2_000_000,
        3_000_000,
        0,
        10_000_000,
        crs.label,
      );
      const [lng, lat] = converter.forward([rawX, rawY]);
      assertValidWgs84Coordinate(lng, lat);
      return preserveExtraDimensions(coord, lng, lat);
    },
  };
}
