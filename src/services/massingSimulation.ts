/**
 * ============================================================
 * FILE: src/services/massingSimulation.ts
 * PURPOSE:
 *   Pure domain service for interactive 3D building massing simulation,
 *   DMS 2015 bulk/setback/cap math, Cape Town SAST solar position
 *   calculations (via suncalc), and projected metric CRS (EPSG:32734)
 *   ground shadow polygon generation for MapLibre GL.
 *
 * RESPONSIBILITIES:
 *   - Compute dynamic height slider ceilings with departure headroom (GB6 45m, GB7 60m+)
 *   - Compute setback-aware effective footprint, storey count via typicalStoreyHeightMeters,
 *     and simulated GFA/FAR respecting maxFloorSpaceCapM2
 *   - Compute Cape Town SAST (UTC+2) solar altitude, azimuth, and shadow vector via suncalc
 *     using verified EPSG:4326 [lng, lat] parcel coordinates (rejecting [0, 0])
 *   - Project footprint polygons and building shadows in UTM Zone 34S (EPSG:32734) meters
 *     and inverse-project closed GeoJSON polygons back to EPSG:4326
 *   - Produce MapLibre GL directional light specs aligned to the live solar vector
 *
 * ARCHITECTURE ROLE:
 *   Shared pure service consumed by MassingSimulator.tsx, Planning3DMassingView.tsx,
 *   ZoningEnvelopeMassingService.ts, and MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MassingSimulationState, MassingSolarPosition, SimulatedMassingBulk
 *   - computeHeightSliderMax, calculateSimulatedMassingBulk
 *   - calculateCapeTownSolarPosition, projectBuildingShadowGeoJson
 *   - wgs84ToUtm34S, utm34SToWgs84, scalePolygonToCoverageArea, getMapLibreSolarLight
 *
 * DEPENDENCIES:
 *   - suncalc (getPosition)
 *   - geojson (Feature, FeatureCollection, Polygon, MultiPolygon)
 *   - ./ZoningEnvelopeMassingService (DMS params, bulk, coordinate/geometry validation)
 *
 * DATA FLOW:
 *   Input: Parcel area, DMS zoning code, slider overrides, EPSG:4326 coordinates & geometry
 *   Output: MassingSimulationState metrics, EPSG:4326 shadow GeoJSON, MapLibre light config
 * ============================================================
 */

import { getPosition as getSunPosition } from 'suncalc';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import {
  assertValidGeometry,
  calculateStatutoryBulk,
  createZoningEnvelopeFeature,
  getDmsZoningParams,
  SpatialBoundaryFailure,
  SpatialThresholdFailure,
  validateCoordinateTuple,
  type ParcelEnvelopeInput,
  type ZoningEnvelopeFeature,
} from './ZoningEnvelopeMassingService';

// Default Cape Town CBD anchor [lng, lat] in EPSG:4326 when a parcel omits centroid coordinates.
export const CAPE_TOWN_DEFAULT_COORDS: [number, number] = [18.4241, -33.9249];

// South Africa Standard Time (SAST) is UTC+2 year-round (no DST).
export const SAST_UTC_OFFSET_HOURS = 2;

export const DEFAULT_SOLAR_HOUR = 12;
export const DEFAULT_SOLAR_MONTH = 6; // June (Winter Solstice, longest shadows)
export const DEFAULT_SIMULATION_YEAR = 2026;

export interface MassingSolarPosition {
  /** Sun altitude above horizon in degrees (0 when at/below horizon for display, rawAltitudeDeg keeps signed value) */
  solarAltitudeDeg: number;
  /** Signed sun altitude in degrees from suncalc */
  rawAltitudeDeg: number;
  /** Sun compass azimuth in degrees clockwise from North (0 = N, 90 = E, 180 = S, 270 = W) */
  solarAzimuthDeg: number;
  /** Direction the shadow is cast toward, in degrees clockwise from North */
  shadowBearingDeg: number;
  /** Multiplier of building height (1 / tan(altitude)), 0 if sun is below horizon */
  shadowLengthMultiplier: number;
  /** Projected shadow length in metres for the simulated height */
  shadowLengthMeters: number;
  /** 8-point compass direction label toward which the shadow falls */
  shadowDirectionLabel: string;
  /** UTC Date instant used for the SAST solar evaluation */
  utcDateIso: string;
}

export interface SimulatedMassingBulk {
  parcelAreaM2: number;
  zoningCode: string;
  simHeight: number;
  simCoverage: number;
  streetSetback: number;
  commonSetback: number;
  typicalStoreyHeightMeters: number;
  simStoreys: number;
  coverageFootprintM2: number;
  setbackBuildableAreaM2: number;
  effectiveFootprintM2: number;
  uncappedSimGfaM2: number;
  simGfaM2: number;
  isFloorSpaceCapped: boolean;
  maxFloorSpaceCapM2: number | null;
  simFar: number;
}

export interface MassingSimulationState {
  parcelId?: string;
  zoningCode: string;
  simHeight: number;
  simCoverage: number;
  streetSetback: number;
  commonSetback: number;
  solarHour: number;
  solarMonth: number;
  simGfaM2: number;
  simFar: number;
  simStoreys: number;
  isFloorSpaceCapped: boolean;
  effectiveFootprintM2: number;
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  shadowBearingDeg: number;
  shadowLengthMultiplier: number;
  shadowLengthMeters: number;
  shadowDirectionLabel: string;
  isActive: boolean;
}

export interface MassingShadowFeatureProperties {
  heightMeters: number;
  shadowLengthMeters: number;
  shadowBearingDeg: number;
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  shadowDirectionLabel: string;
  solarHour: number;
  solarMonth: number;
}

export interface MapLibreSolarLightSpec {
  anchor: 'map';
  position: [number, number, number];
  intensity: number;
}

// ============================================================================
// DYNAMIC HEIGHT SLIDER CEILING & BULK MATH
// ============================================================================

/**
 * Computes a dynamic height slider maximum from the statutory permissible height
 * with generous departure headroom so GB6 (45m) and GB7 (60m) are never clipped at 40m.
 */
export function computeHeightSliderMax(maxPermissibleHeightMeters: number): number {
  const safeMax =
    typeof maxPermissibleHeightMeters === 'number' &&
    Number.isFinite(maxPermissibleHeightMeters) &&
    maxPermissibleHeightMeters > 0
      ? maxPermissibleHeightMeters
      : 10;
  const withHeadroom = Math.max(safeMax * 1.5, safeMax + 15);
  return Math.ceil(withHeadroom / 5) * 5;
}

/**
 * Computes setback-constrained footprint, storey count via typicalStoreyHeightMeters,
 * and simulated GFA/FAR enforcing maxFloorSpaceCapM2.
 */
export function calculateSimulatedMassingBulk(input: {
  parcelAreaM2: number;
  zoningCode: string;
  simHeight: number;
  simCoverage: number;
  streetSetback: number;
  commonSetback: number;
}): SimulatedMassingBulk {
  const safeArea =
    typeof input.parcelAreaM2 === 'number' && Number.isFinite(input.parcelAreaM2) && input.parcelAreaM2 > 0
      ? input.parcelAreaM2
      : 540;
  const safeHeight = Math.max(1, Number.isFinite(input.simHeight) ? input.simHeight : 10);
  const safeCoverage = Math.max(0, Math.min(100, Number.isFinite(input.simCoverage) ? input.simCoverage : 50));
  const safeStreetSetback = Math.max(0, Number.isFinite(input.streetSetback) ? input.streetSetback : 0);
  const safeCommonSetback = Math.max(0, Number.isFinite(input.commonSetback) ? input.commonSetback : 0);

  const params = getDmsZoningParams(input.zoningCode);
  const typicalStoreyHeightMeters =
    params.typicalStoreyHeightMeters > 0 ? params.typicalStoreyHeightMeters : 3.3;

  // Coverage-limited footprint area
  const coverageFootprintM2 = (safeArea * safeCoverage) / 100;

  // Setback-constrained buildable area on an equivalent square parcel:
  // width loses 2 * commonSetback (left + right), depth loses streetSetback + commonSetback (front + rear).
  const equivalentSideM = Math.sqrt(safeArea);
  const effectiveWidthM = Math.max(0, equivalentSideM - 2 * safeCommonSetback);
  const effectiveDepthM = Math.max(0, equivalentSideM - safeStreetSetback - safeCommonSetback);
  const setbackBuildableAreaM2 = effectiveWidthM * effectiveDepthM;

  const effectiveFootprintM2 = Math.round(Math.min(coverageFootprintM2, setbackBuildableAreaM2));
  const simStoreys = Math.max(1, Math.floor(safeHeight / typicalStoreyHeightMeters));
  const uncappedSimGfaM2 = Math.round(effectiveFootprintM2 * simStoreys);

  const maxFloorSpaceCapM2 = params.maxFloorSpaceCapM2;
  const isFloorSpaceCapped = maxFloorSpaceCapM2 !== null && uncappedSimGfaM2 > maxFloorSpaceCapM2;
  const simGfaM2 =
    isFloorSpaceCapped && maxFloorSpaceCapM2 !== null ? maxFloorSpaceCapM2 : uncappedSimGfaM2;
  const simFar = safeArea > 0 ? Math.round((simGfaM2 / safeArea) * 100) / 100 : 0;

  return {
    parcelAreaM2: safeArea,
    zoningCode: params.code,
    simHeight: safeHeight,
    simCoverage: safeCoverage,
    streetSetback: safeStreetSetback,
    commonSetback: safeCommonSetback,
    typicalStoreyHeightMeters,
    simStoreys,
    coverageFootprintM2: Math.round(coverageFootprintM2),
    setbackBuildableAreaM2: Math.round(setbackBuildableAreaM2),
    effectiveFootprintM2,
    uncappedSimGfaM2,
    simGfaM2,
    isFloorSpaceCapped,
    maxFloorSpaceCapM2,
    simFar,
  };
}

// ============================================================================
// CAPE TOWN SAST SOLAR POSITION (SUNCALC)
// ============================================================================

const COMPASS_DIRECTIONS_8 = [
  'North',
  'North-East',
  'East',
  'South-East',
  'South',
  'South-West',
  'West',
  'North-West',
] as const;

export function bearingToCompassDirection(bearingDeg: number): string {
  const normalized = ((bearingDeg % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return COMPASS_DIRECTIONS_8[index];
}

/**
 * Computes Cape Town solar altitude, compass azimuth, and shadow vector via `suncalc`
 * from EPSG:4326 `[lng, lat]` coordinates and SAST (UTC+2) local clock hour/month.
 *
 * Strictly rejects Null Island `[0, 0]` and invalid coordinates when provided.
 */
export function calculateCapeTownSolarPosition(input: {
  coordinates?: [number, number] | null;
  solarHour: number;
  solarMonth: number;
  buildingHeightMeters?: number;
  year?: number;
}): MassingSolarPosition {
  const [lng, lat] =
    input.coordinates != null
      ? validateCoordinateTuple(input.coordinates)
      : CAPE_TOWN_DEFAULT_COORDS;

  const year = input.year ?? DEFAULT_SIMULATION_YEAR;
  const clampedMonth = Math.max(1, Math.min(12, Math.round(input.solarMonth)));
  const clampedHour = Math.max(0, Math.min(23.99, input.solarHour));
  const wholeHours = Math.floor(clampedHour);
  const minutes = Math.round((clampedHour - wholeHours) * 60);

  // Convert SAST (UTC+2) local clock time on the 21st of the selected month into UTC.
  const utcDate = new Date(
    Date.UTC(year, clampedMonth - 1, 21, wholeHours - SAST_UTC_OFFSET_HOURS, minutes, 0)
  );

  // suncalc v2 returns degrees directly:
  // - altitude: apparent altitude above horizon in degrees
  // - azimuth: degrees clockwise from North (0 = N, 90 = E, 180 = S, 270 = W)
  const pos = getSunPosition(utcDate, lat, lng);
  const rawAltitudeDeg = pos.altitude;
  const solarAltitudeDeg = Math.max(0, Math.round(rawAltitudeDeg * 10) / 10);
  const solarAzimuthDeg = Math.round((((pos.azimuth % 360) + 360) % 360) * 10) / 10;
  const shadowBearingDeg = Math.round(((solarAzimuthDeg + 180) % 360) * 10) / 10;

  let shadowLengthMultiplier = 0;
  if (rawAltitudeDeg > 1) {
    const altRad = (rawAltitudeDeg * Math.PI) / 180;
    // Clamp multiplier at 12x so near-horizon rays remain legible on urban parcel maps
    shadowLengthMultiplier = Math.round(Math.min(12, 1 / Math.tan(altRad)) * 100) / 100;
  }

  const heightMeters = Math.max(0, input.buildingHeightMeters ?? 0);
  const shadowLengthMeters = Math.round(heightMeters * shadowLengthMultiplier * 10) / 10;

  return {
    solarAltitudeDeg,
    rawAltitudeDeg: Math.round(rawAltitudeDeg * 10) / 10,
    solarAzimuthDeg,
    shadowBearingDeg,
    shadowLengthMultiplier,
    shadowLengthMeters,
    shadowDirectionLabel: bearingToCompassDirection(shadowBearingDeg),
    utcDateIso: utcDate.toISOString(),
  };
}

/**
 * Builds default MassingSimulationState for a parcel's DMS 2015 zoning rights.
 */
export function createDefaultMassingSimulationState(input: {
  parcelId?: string;
  parcelAreaM2: number;
  zoningCode: string;
  coordinates?: [number, number] | null;
  isActive?: boolean;
}): MassingSimulationState {
  const params = getDmsZoningParams(input.zoningCode);
  const baseBulk = calculateStatutoryBulk({
    parcelAreaM2: input.parcelAreaM2 > 0 ? input.parcelAreaM2 : 540,
    zoningCode: input.zoningCode,
  });

  return buildMassingSimulationState({
    parcelId: input.parcelId,
    parcelAreaM2: input.parcelAreaM2,
    zoningCode: params.code,
    simHeight: baseBulk.maxPermissibleHeightMeters,
    simCoverage: baseBulk.maxCoveragePercent,
    streetSetback: params.setbacks.streetMeters,
    commonSetback: params.setbacks.commonBoundaryMeters,
    solarHour: DEFAULT_SOLAR_HOUR,
    solarMonth: DEFAULT_SOLAR_MONTH,
    coordinates: input.coordinates,
    isActive: input.isActive ?? true,
  });
}

/**
 * Assembles a complete MassingSimulationState from current slider overrides.
 */
export function buildMassingSimulationState(input: {
  parcelId?: string;
  parcelAreaM2: number;
  zoningCode: string;
  simHeight: number;
  simCoverage: number;
  streetSetback: number;
  commonSetback: number;
  solarHour: number;
  solarMonth: number;
  coordinates?: [number, number] | null;
  isActive?: boolean;
}): MassingSimulationState {
  const bulk = calculateSimulatedMassingBulk({
    parcelAreaM2: input.parcelAreaM2,
    zoningCode: input.zoningCode,
    simHeight: input.simHeight,
    simCoverage: input.simCoverage,
    streetSetback: input.streetSetback,
    commonSetback: input.commonSetback,
  });

  const solar = calculateCapeTownSolarPosition({
    coordinates: input.coordinates,
    solarHour: input.solarHour,
    solarMonth: input.solarMonth,
    buildingHeightMeters: bulk.simHeight,
  });

  return {
    parcelId: input.parcelId,
    zoningCode: bulk.zoningCode,
    simHeight: bulk.simHeight,
    simCoverage: bulk.simCoverage,
    streetSetback: bulk.streetSetback,
    commonSetback: bulk.commonSetback,
    solarHour: input.solarHour,
    solarMonth: input.solarMonth,
    simGfaM2: bulk.simGfaM2,
    simFar: bulk.simFar,
    simStoreys: bulk.simStoreys,
    isFloorSpaceCapped: bulk.isFloorSpaceCapped,
    effectiveFootprintM2: bulk.effectiveFootprintM2,
    solarAltitudeDeg: solar.solarAltitudeDeg,
    solarAzimuthDeg: solar.solarAzimuthDeg,
    shadowBearingDeg: solar.shadowBearingDeg,
    shadowLengthMultiplier: solar.shadowLengthMultiplier,
    shadowLengthMeters: solar.shadowLengthMeters,
    shadowDirectionLabel: solar.shadowDirectionLabel,
    isActive: input.isActive ?? true,
  };
}

// ============================================================================
// PROJECTED METRIC CRS: WGS84 (EPSG:4326) <-> UTM ZONE 34S (EPSG:32734)
// ============================================================================

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_E_PRIME2 = WGS84_E2 / (1 - WGS84_E2);
const UTM_K0 = 0.9996;
const UTM34S_LAMBDA0 = (21 * Math.PI) / 180; // Central meridian 21°E
const UTM_FALSE_EASTING = 500000.0;
const UTM_FALSE_NORTHING_SOUTH = 10000000.0;

/**
 * Forward projects EPSG:4326 `[lng, lat]` (degrees) to EPSG:32734 (WGS84 / UTM Zone 34S)
 * `[easting, northing]` in metres.
 */
export function wgs84ToUtm34S(coord: [number, number]): [number, number] {
  const [lon, lat] = validateCoordinateTuple(coord);

  const phi = (lat * Math.PI) / 180;
  const lambda = (lon * Math.PI) / 180;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = WGS84_E_PRIME2 * cosPhi * cosPhi;
  const A = (lambda - UTM34S_LAMBDA0) * cosPhi;

  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * WGS84_E2 * WGS84_E2) / 64 - (5 * Math.pow(WGS84_E2, 3)) / 256) * phi -
      ((3 * WGS84_E2) / 8 + (3 * WGS84_E2 * WGS84_E2) / 32 + (45 * Math.pow(WGS84_E2, 3)) / 1024) *
        Math.sin(2 * phi) +
      ((15 * WGS84_E2 * WGS84_E2) / 256 + (45 * Math.pow(WGS84_E2, 3)) / 1024) * Math.sin(4 * phi) -
      ((35 * Math.pow(WGS84_E2, 3)) / 3072) * Math.sin(6 * phi));

  const easting =
    UTM_FALSE_EASTING +
    UTM_K0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_E_PRIME2) * Math.pow(A, 5)) / 120);

  const northing =
    UTM_FALSE_NORTHING_SOUTH +
    UTM_K0 *
      (M +
        N *
          tanPhi *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_E_PRIME2) * Math.pow(A, 6)) / 720));

  return [easting, northing];
}

/**
 * Inverse projects EPSG:32734 (WGS84 / UTM Zone 34S) `[easting, northing]` (metres)
 * back to EPSG:4326 `[lng, lat]` (degrees).
 */
export function utm34SToWgs84([easting, northing]: [number, number]): [number, number] {
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    throw new SpatialBoundaryFailure(
      `SpatialBoundaryFailure: Non-finite UTM 34S coordinate [${easting}, ${northing}].`
    );
  }

  const x = easting - UTM_FALSE_EASTING;
  const y = northing - UTM_FALSE_NORTHING_SOUTH;

  const e1 = (1 - Math.sqrt(1 - WGS84_E2)) / (1 + Math.sqrt(1 - WGS84_E2));
  const M = y / UTM_K0;
  const mu =
    M /
    (WGS84_A *
      (1 - WGS84_E2 / 4 - (3 * WGS84_E2 * WGS84_E2) / 64 - (5 * Math.pow(WGS84_E2, 3)) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = WGS84_E_PRIME2 * cosPhi1 * cosPhi1;
  const R1 = (WGS84_A * (1 - WGS84_E2)) / Math.pow(1 - WGS84_E2 * sinPhi1 * sinPhi1, 1.5);
  const D = x / (N1 * UTM_K0);

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_E_PRIME2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_E_PRIME2 - 3 * C1 * C1) *
          Math.pow(D, 6)) /
          720);

  const lonRad =
    UTM34S_LAMBDA0 +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_E_PRIME2 + 24 * T1 * T1) *
        Math.pow(D, 5)) /
        120) /
      cosPhi1;

  const lng = (lonRad * 180) / Math.PI;
  const lat = (latRad * 180) / Math.PI;

  return validateCoordinateTuple([lng, lat]);
}

// ============================================================================
// PROJECTED COVERAGE SCALING & SHADOW POLYGON GENERATION
// ============================================================================

function computePlanarAreaAndCentroid(ringUtm: [number, number][]): {
  areaM2: number;
  centroid: [number, number];
} {
  let signedArea2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ringUtm.length - 1; i++) {
    const [x0, y0] = ringUtm[i];
    const [x1, y1] = ringUtm[i + 1];
    const cross = x0 * y1 - x1 * y0;
    signedArea2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  const areaM2 = Math.abs(signedArea2) / 2;
  if (Math.abs(signedArea2) < 1e-6) {
    const count = Math.max(1, ringUtm.length - 1);
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < count; i++) {
      sx += ringUtm[i][0];
      sy += ringUtm[i][1];
    }
    return { areaM2, centroid: [sx / count, sy / count] };
  }
  return {
    areaM2,
    centroid: [cx / (3 * signedArea2), cy / (3 * signedArea2)],
  };
}

/**
 * Scales a polygon's exterior ring around its planar centroid in EPSG:32734
 * when the simulated coverage area is smaller than the setback-constrained footprint.
 */
export function scalePolygonToCoverageArea(
  geometry: Polygon | MultiPolygon,
  targetAreaM2: number
): Polygon | MultiPolygon {
  const clean = assertValidGeometry(geometry);
  if (!Number.isFinite(targetAreaM2) || targetAreaM2 <= 0) {
    return clean;
  }

  const scalePolygonCoords = (rings: number[][][]): number[][][] => {
    const exterior = rings[0].map((c) => wgs84ToUtm34S([c[0], c[1]]));
    const { areaM2, centroid } = computePlanarAreaAndCentroid(exterior);
    if (areaM2 <= 0 || targetAreaM2 >= areaM2) {
      return rings;
    }
    const scale = Math.max(0.15, Math.min(1, Math.sqrt(targetAreaM2 / areaM2)));
    const scaledExterior = exterior.map(([x, y]) =>
      utm34SToWgs84([
        centroid[0] + (x - centroid[0]) * scale,
        centroid[1] + (y - centroid[1]) * scale,
      ])
    );
    // Ensure exact closure
    if (scaledExterior.length > 0) {
      scaledExterior[scaledExterior.length - 1] = [...scaledExterior[0]];
    }
    return [scaledExterior];
  };

  if (clean.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: scalePolygonCoords(clean.coordinates),
    };
  }

  return {
    type: 'MultiPolygon',
    coordinates: clean.coordinates.map(scalePolygonCoords),
  };
}

/**
 * Computes 2D convex hull of metric points using Andrew's monotone chain algorithm.
 * Returns a closed ring of `[x, y]` points.
 */
function convexHull2D(points: [number, number][]): [number, number][] {
  if (points.length < 3) return [];
  const sorted = [...points].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));

  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  upper.pop();
  lower.pop();
  const hull = lower.concat(upper);
  if (hull.length < 3) return [];
  hull.push([hull[0][0], hull[0][1]]);
  return hull;
}

/**
 * Projects a 3D building footprint polygon into a ground shadow GeoJSON FeatureCollection
 * using EPSG:32734 metric math and suncalc solar altitude/azimuth.
 */
export function projectBuildingShadowGeoJson(input: {
  footprintGeometry: Polygon | MultiPolygon;
  heightMeters: number;
  solarPosition: MassingSolarPosition;
  solarHour: number;
  solarMonth: number;
}): FeatureCollection<Polygon, MassingShadowFeatureProperties> | null {
  const clean = assertValidGeometry(input.footprintGeometry);
  const heightMeters = Number.isFinite(input.heightMeters) ? Math.max(0, input.heightMeters) : 0;

  if (heightMeters <= 0 || input.solarPosition.rawAltitudeDeg <= 1 || input.solarPosition.shadowLengthMultiplier <= 0) {
    return null;
  }

  const shadowLengthMeters = Math.min(
    600,
    Math.max(0.5, heightMeters * input.solarPosition.shadowLengthMultiplier)
  );
  const bearingRad = (input.solarPosition.shadowBearingDeg * Math.PI) / 180;
  // In UTM 34S: +X = East, +Y = North; bearing is clockwise from North
  const dx = shadowLengthMeters * Math.sin(bearingRad);
  const dy = shadowLengthMeters * Math.cos(bearingRad);

  const exteriorRings: number[][][] =
    clean.type === 'Polygon'
      ? [clean.coordinates[0]]
      : clean.coordinates.map((poly) => poly[0]);

  const features: Feature<Polygon, MassingShadowFeatureProperties>[] = [];

  for (const ring of exteriorRings) {
    if (!ring || ring.length < 4) continue;
    const baseUtm = ring.slice(0, -1).map((coord) => wgs84ToUtm34S([coord[0], coord[1]]));
    const shiftedUtm: [number, number][] = baseUtm.map(([x, y]) => [x + dx, y + dy]);
    const sweptHullUtm = convexHull2D([...baseUtm, ...shiftedUtm]);
    if (sweptHullUtm.length < 4) continue;

    const wgsRing = sweptHullUtm.map(utm34SToWgs84);
    wgsRing[wgsRing.length - 1] = [...wgsRing[0]];

    features.push({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [wgsRing],
      },
      properties: {
        heightMeters,
        shadowLengthMeters: Math.round(shadowLengthMeters * 10) / 10,
        shadowBearingDeg: input.solarPosition.shadowBearingDeg,
        solarAltitudeDeg: input.solarPosition.solarAltitudeDeg,
        solarAzimuthDeg: input.solarPosition.solarAzimuthDeg,
        shadowDirectionLabel: input.solarPosition.shadowDirectionLabel,
        solarHour: input.solarHour,
        solarMonth: input.solarMonth,
      },
    });
  }

  if (features.length === 0) return null;

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Converts a computed Cape Town solar position into a MapLibre GL directional light spec
 * anchored to geographic North (`anchor: 'map'`).
 */
export function getMapLibreSolarLight(solarPosition: Pick<MassingSolarPosition, 'solarAzimuthDeg' | 'solarAltitudeDeg'>): MapLibreSolarLightSpec {
  const azimuthal = ((solarPosition.solarAzimuthDeg % 360) + 360) % 360;
  // Polar angle in MapLibre is measured from zenith (0 = straight overhead, 90 = horizon)
  const polar = Math.max(5, Math.min(88, Math.round((90 - solarPosition.solarAltitudeDeg) * 10) / 10));
  const intensity = Math.round((0.35 + Math.min(1, solarPosition.solarAltitudeDeg / 75) * 0.25) * 100) / 100;

  return {
    anchor: 'map',
    position: [1.5, azimuthal, polar],
    intensity,
  };
}

/**
 * Safely extracts an EPSG:4326 `[lng, lat]` tuple from an ErfRecord / ParcelRecord,
 * rejecting `[0, 0]` Null Island or invalid values (returning null if unavailable).
 */
export function extractValidParcelCoordinates(feature?: {
  center?: { lng: number; lat: number } | [number, number] | null;
  geometry?: unknown;
} | null): [number, number] | null {
  if (!feature) return null;

  if (feature.center) {
    const candidate: unknown = Array.isArray(feature.center)
      ? [feature.center[0], feature.center[1]]
      : [feature.center.lng, feature.center.lat];
    try {
      return validateCoordinateTuple(candidate);
    } catch (err) {
      if (err instanceof SpatialThresholdFailure || err instanceof SpatialBoundaryFailure) {
        // Fall through to geometry centroid extraction
      }
    }
  }

  if (feature.geometry) {
    try {
      const clean = assertValidGeometry(feature.geometry);
      const ring = clean.type === 'Polygon' ? clean.coordinates[0] : clean.coordinates[0][0];
      if (ring && ring.length >= 4) {
        const count = ring.length - 1;
        let sumLng = 0;
        let sumLat = 0;
        for (let i = 0; i < count; i++) {
          sumLng += ring[i][0];
          sumLat += ring[i][1];
        }
        return validateCoordinateTuple([sumLng / count, sumLat / count]);
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Builds a live MapLibre 3D extrusion GeoJSON Feature combining statutory parcel geometry
 * with active MassingSimulator overrides (height, street/common setbacks, and site coverage).
 */
export function buildSimulatedEnvelopeFeature(
  parcel: ParcelEnvelopeInput,
  simulation: MassingSimulationState | null | undefined
): ZoningEnvelopeFeature {
  if (!simulation) {
    return createZoningEnvelopeFeature(parcel);
  }

  const baseFeature = createZoningEnvelopeFeature({
    ...parcel,
    applySetbacks: true,
    heightMetersOverride: simulation.simHeight,
    streetSetbackOverrideM: simulation.streetSetback,
    commonSetbackOverrideM: simulation.commonSetback,
  });

  const parcelAreaM2 = parcel.areaSqm && parcel.areaSqm > 0 ? parcel.areaSqm : 500;
  const targetCoverageAreaM2 = (parcelAreaM2 * Math.max(5, Math.min(100, simulation.simCoverage))) / 100;
  const scaledGeometry = scalePolygonToCoverageArea(baseFeature.geometry, targetCoverageAreaM2);

  return {
    ...baseFeature,
    geometry: scaledGeometry,
    properties: {
      ...baseFeature.properties,
      height: simulation.simHeight,
      gfaM2: simulation.simGfaM2,
      maxCoveragePercent: simulation.simCoverage,
      maxCoverageFootprintM2: simulation.effectiveFootprintM2,
      streetSetbackM: simulation.streetSetback,
      commonSetbackM: simulation.commonSetback,
      appliedSetbacks: simulation.streetSetback > 0 || simulation.commonSetback > 0,
    },
  };
}

