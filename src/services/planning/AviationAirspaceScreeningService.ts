/**
 * ============================================================
 * FILE: src/services/planning/AviationAirspaceScreeningService.ts
 * PURPOSE:
 *   Deterministic SACAA Part 139 Obstacle Limitation Surface (OLS),
 *   registered helipad obstacle cone, and SACAA Part 101 RPAS flight-zone
 *   pre-screening service for Cape Town parcels in EPSG:4326.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel centroid and optional Polygon/MultiPolygon geometry
 *     against EPSG:4326 bounds, origin [0, 0] rejection, and modeled Cape Town
 *     coverage bounds
 *   - Compute ICAO Annex 14 / SACAA Part 139 OLS ceilings in meters AMSL
 *     (inner horizontal, conical, approach, transitional) for FACT, FAYP,
 *     FAWN, and FASH
 *   - Compute registered hospital and commercial helipad obstacle cone
 *     ceilings in meters AMSL
 *   - Compare parcel ground elevation AMSL plus proposed building or tower
 *     crane height against the governing OLS and helipad ceilings
 *   - Classify SACAA Part 101 RPAS flight restrictions (10 km aerodrome
 *     exclusion buffers, helipad buffers, restricted zones, 120 m AGL ceiling)
 *   - Fail closed to UNKNOWN_COVERAGE whenever ground elevation AMSL is
 *     missing, coordinates are invalid, or a site lies outside modeled coverage
 *
 * ARCHITECTURE ROLE:
 *   Core planning domain service consumed by PlanningScreeningService,
 *   ZoningEnvelopeMassingService, aviationAirspaceRoutes.ts, and
 *   AviationAirspaceCard.tsx.
 *
 * KEY ELEMENTS:
 *   - SACAA_ADVISORY_DISCLAIMER, STANDARD_RPAS_MAX_AGL_M
 *   - AviationAirspaceScreeningInput, AviationAirspaceScreeningResult
 *   - OlsSurfaceMatch, HelipadConeScreeningResult, RpasScreeningResult
 *   - AviationAirspaceScreeningService.screenParcel()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-intersects, @turf/boolean-point-in-polygon, @turf/circle,
 *     @turf/distance, @turf/helpers (individual Turf packages)
 *   - ../../data/capeTownAviationCatalog
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:
 *     Parcel coordinates ([lng, lat]), optional polygon geometry, optional
 *     groundElevationAmslM, proposedHeightM, proposedCraneHeightM, zoningCode
 *   Output:
 *     Deterministic AviationAirspaceScreeningResult with OLS AMSL ceilings,
 *     effective AGL cap, helipad cone verdict, RPAS zone verdict, pinned
 *     catalog version metadata, and statutory advisory disclaimer
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created deterministic SACAA Part 139 OLS & Part 101 RPAS screener.
 *
 * AI AGENT NOTES:
 *   - Never return 'WITHIN_LIMITS' or 'clear' when groundElevationAmslM is missing
 *     or coordinates are outside modeled coverage; always fail closed to
 *     UNKNOWN_COVERAGE.
 *   - Keep user-facing text free of internal engineering jargon or governance markers.
 * ============================================================
 */

import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import circle from '@turf/circle';
import distance from '@turf/distance';
import { feature, point, polygon as turfPolygon } from '@turf/helpers';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  CAPE_TOWN_AERODROMES,
  CAPE_TOWN_AVIATION_CATALOG_METADATA,
  CAPE_TOWN_AVIATION_CATALOG_VERSION,
  CAPE_TOWN_AVIATION_COVERAGE_BBOX,
  CAPE_TOWN_HELIPADS,
  CAPE_TOWN_RPAS_RESTRICTED_ZONES,
  type AerodromeCatalogEntry,
  type HelipadCatalogEntry,
  type RunwayDefinition,
  type RunwayEndDefinition,
} from '../../data/capeTownAviationCatalog';
import {
  extractValidLngLat,
  isPointInWgs84Bbox,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';

export const STANDARD_RPAS_MAX_AGL_M = 120;
export const OLS_APPROACH_REVIEW_MARGIN_M = 10;

export const SACAA_ADVISORY_DISCLAIMER =
  'STATUTORY ADVISORY NOTICE: Aviation obstacle limitation surface (OLS), helipad cone, and RPAS zone outputs are deterministic pre-screening aids based on a versioned Cape Town catalog. They do not constitute formal South African Civil Aviation Authority (SACAA), Air Traffic and Navigation Services (ATNS), or municipal airspace approval. Obtain a formal SACAA Part 139 obstacle assessment or Part 101 operational authorization before construction, crane erection, or RPAS flight.';

export const HELIPAD_CONSENT_ZONES: ReadonlySet<string> = new Set([
  'GB5',
  'GB6',
  'GB7',
  'MU3',
  'CO2',
]);

export type OlsSurfaceType =
  | 'runway_strip'
  | 'approach'
  | 'transitional'
  | 'inner_horizontal'
  | 'conical';

export type OlsScreeningVerdict =
  | 'OLS_BREACH'
  | 'OLS_APPROACH_REVIEW'
  | 'WITHIN_OLS_LIMITS'
  | 'UNKNOWN_COVERAGE';

export type HelipadScreeningVerdict =
  | 'HELIPAD_CONE_BREACH'
  | 'HELIPAD_PROXIMITY_REVIEW'
  | 'OUTSIDE_HELIPAD_CONES'
  | 'UNKNOWN_COVERAGE';

export type RpasZoneClass =
  | 'AERODROME_EXCLUSION_10KM'
  | 'HELIPAD_BUFFER_RESTRICTED'
  | 'RESTRICTED_AIRSPACE'
  | 'STANDARD_PART_101_120M_AGL'
  | 'UNKNOWN_COVERAGE';

export type AviationOverallVerdict =
  | 'CONSTRAINT_IDENTIFIED'
  | 'REVIEW_REQUIRED'
  | 'WITHIN_LIMITS'
  | 'UNKNOWN_COVERAGE';

export interface AviationAirspaceScreeningInput {
  /** Parcel centroid or reference coordinate in EPSG:4326 [lng, lat] */
  coordinates?: readonly [number, number] | { lng: number; lat: number } | null;
  /** Optional parcel polygon geometry in EPSG:4326 for worst-case vertex and polygon RPAS screening */
  geometry?: Polygon | MultiPolygon | null;
  /** Verified parcel ground elevation in meters above mean sea level (AMSL) */
  groundElevationAmslM?: number | null;
  /** Proposed building height above ground level (AGL) in meters */
  proposedHeightM?: number | null;
  /** Optional temporary tower crane or mast height above ground level (AGL) in meters */
  proposedCraneHeightM?: number | null;
  /** Optional municipal DMS zoning code (e.g. GB5, GB6, GB7, MU3, CO2) */
  zoningCode?: string | null;
}

export interface OlsSurfaceMatch {
  aerodromeCode: AerodromeCatalogEntry['code'];
  aerodromeName: string;
  surfaceType: OlsSurfaceType;
  surfaceLabel: string;
  ceilingAmslM: number;
  distanceToArpM: number;
}

export interface NearestFacilitySummary {
  code: string;
  name: string;
  distanceM: number;
  elevationAmslM: number;
}

export interface OlsScreeningResult {
  verdict: OlsScreeningVerdict;
  governingSurface: OlsSurfaceMatch | null;
  allMatchedSurfaces: OlsSurfaceMatch[];
  governingOlsCeilingAmslM: number | null;
  effectiveAglCapM: number | null;
  proposedTopAmslM: number | null;
  clearanceMarginM: number | null;
  requiresSacaaAtnsNotice: boolean;
  reason: string;
  recommendedFollowUp: string;
}

export interface HelipadConeScreeningResult {
  verdict: HelipadScreeningVerdict;
  nearestHelipad: NearestFacilitySummary | null;
  governingHelipad: {
    code: string;
    name: string;
    facilityType: 'hospital' | 'commercial';
    distanceM: number;
    coneCeilingAmslM: number;
    clearanceMarginM: number | null;
  } | null;
  zoningAllowsHelipadConsent: boolean;
  reason: string;
  recommendedFollowUp: string;
}

export interface RpasScreeningResult {
  zoneClass: RpasZoneClass;
  maxOperationalAglM: number | null;
  inside10kmAerodromeBuffer: boolean;
  insideHelipadBuffer: boolean;
  insideRestrictedZone: boolean;
  matchedZoneNames: string[];
  nearestAerodrome: NearestFacilitySummary | null;
  nearestHelipad: NearestFacilitySummary | null;
  reason: string;
  recommendedFollowUp: string;
}

export interface AviationAirspaceScreeningResult {
  overallVerdict: AviationOverallVerdict;
  unknownCoverageReason: string | null;
  coordinates: [number, number] | null;
  groundElevationAmslM: number | null;
  proposedBuildingHeightM: number;
  proposedCraneHeightM: number;
  governingProposedHeightM: number;
  ols: OlsScreeningResult;
  helipad: HelipadConeScreeningResult;
  rpas: RpasScreeningResult;
  nearestAerodrome: NearestFacilitySummary | null;
  nearestHelipad: NearestFacilitySummary | null;
  catalogVersion: string;
  catalogMetadata: typeof CAPE_TOWN_AVIATION_CATALOG_METADATA;
  evaluatedAt: string;
  advisoryDisclaimer: string;
}

const METERS_PER_DEG_LAT = 111320;

function toLocalMeters(
  origin: readonly [number, number],
  target: readonly [number, number],
): { dx: number; dy: number } {
  const meanLatRad = (((origin[1] + target[1]) / 2) * Math.PI) / 180;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos(meanLatRad);
  return {
    dx: (target[0] - origin[0]) * metersPerDegLng,
    dy: (target[1] - origin[1]) * METERS_PER_DEG_LAT,
  };
}

function geodesicDistanceM(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  return distance(point([a[0], a[1]]), point([b[0], b[1]]), { units: 'meters' });
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function extractGeometrySamplePoints(
  centroid: [number, number],
  geometry?: Polygon | MultiPolygon | null,
): [number, number][] {
  const pts: [number, number][] = [centroid];
  if (!geometry) return pts;

  const rings: number[][][] =
    geometry.type === 'Polygon'
      ? geometry.coordinates
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates.flat()
        : [];

  for (const ring of rings) {
    for (const coord of ring) {
      if (Array.isArray(coord) && coord.length >= 2) {
        const valid = extractValidLngLat(coord, NULL_ISLAND_EPSILON_1E4);
        if (valid) {
          pts.push(valid);
        }
      }
    }
  }
  return pts;
}

function evaluateApproachSurfaceForEnd(
  pt: readonly [number, number],
  aerodrome: AerodromeCatalogEntry,
  runway: RunwayDefinition,
  end: RunwayEndDefinition,
  distanceToArpM: number,
): OlsSurfaceMatch | null {
  const { dx, dy } = toLocalMeters(end.thresholdCoord, pt);
  const bearingRad = (end.approachOutboundBearingDeg * Math.PI) / 180;
  const ux = Math.sin(bearingRad);
  const uy = Math.cos(bearingRad);

  const alongTrackM = dx * ux + dy * uy;
  if (alongTrackM <= 0 || alongTrackM > aerodrome.ols.approachLengthM) {
    return null;
  }

  const crossTrackM = Math.abs(dx * uy - dy * ux);
  const allowedHalfWidthM =
    aerodrome.ols.approachInnerHalfWidthM + alongTrackM * aerodrome.ols.approachDivergence;
  if (crossTrackM > allowedHalfWidthM) {
    return null;
  }

  const primaryDist = Math.min(alongTrackM, aerodrome.ols.approachPrimaryLengthM);
  const secondaryDist = Math.max(0, alongTrackM - aerodrome.ols.approachPrimaryLengthM);
  const riseM =
    primaryDist * aerodrome.ols.approachSlopePrimary +
    secondaryDist * aerodrome.ols.approachSlopeSecondary;

  return {
    aerodromeCode: aerodrome.code,
    aerodromeName: aerodrome.name,
    surfaceType: 'approach',
    surfaceLabel: `${aerodrome.code} RWY ${runway.id} (End ${end.designator}) Approach Surface`,
    ceilingAmslM: round2(end.thresholdElevationAmslM + riseM),
    distanceToArpM: Math.round(distanceToArpM),
  };
}

function evaluateTransitionalAndStripForRunway(
  pt: readonly [number, number],
  aerodrome: AerodromeCatalogEntry,
  runway: RunwayDefinition,
  distanceToArpM: number,
): OlsSurfaceMatch | null {
  const { dx: rwyDx, dy: rwyDy } = toLocalMeters(
    runway.endA.thresholdCoord,
    runway.endB.thresholdCoord,
  );
  const rwyLen = Math.hypot(rwyDx, rwyDy);
  if (rwyLen <= 0) return null;

  const ux = rwyDx / rwyLen;
  const uy = rwyDy / rwyLen;

  const { dx, dy } = toLocalMeters(runway.endA.thresholdCoord, pt);
  const alongRunwayM = dx * ux + dy * uy;
  if (alongRunwayM < -60 || alongRunwayM > rwyLen + 60) {
    return null;
  }

  const crossTrackM = Math.abs(dx * uy - dy * ux);
  if (crossTrackM <= runway.stripHalfWidthM) {
    return {
      aerodromeCode: aerodrome.code,
      aerodromeName: aerodrome.name,
      surfaceType: 'runway_strip',
      surfaceLabel: `${aerodrome.code} RWY ${runway.id} Protected Runway Strip`,
      ceilingAmslM: round2(aerodrome.elevationAmslM),
      distanceToArpM: Math.round(distanceToArpM),
    };
  }

  const lateralBeyondStripM = crossTrackM - runway.stripHalfWidthM;
  const riseM = lateralBeyondStripM * aerodrome.ols.transitionalSlope;
  if (riseM <= aerodrome.ols.ihsHeightAboveAerodromeM) {
    return {
      aerodromeCode: aerodrome.code,
      aerodromeName: aerodrome.name,
      surfaceType: 'transitional',
      surfaceLabel: `${aerodrome.code} RWY ${runway.id} Transitional Surface`,
      ceilingAmslM: round2(aerodrome.elevationAmslM + riseM),
      distanceToArpM: Math.round(distanceToArpM),
    };
  }

  return null;
}

function evaluateAerodromeOlsAtPoint(
  pt: readonly [number, number],
  aerodrome: AerodromeCatalogEntry,
): OlsSurfaceMatch[] {
  const matches: OlsSurfaceMatch[] = [];
  const distToArpM = geodesicDistanceM(pt, aerodrome.arp);
  const ihsCeiling = aerodrome.elevationAmslM + aerodrome.ols.ihsHeightAboveAerodromeM;

  if (distToArpM <= aerodrome.ols.ihsRadiusM) {
    matches.push({
      aerodromeCode: aerodrome.code,
      aerodromeName: aerodrome.name,
      surfaceType: 'inner_horizontal',
      surfaceLabel: `${aerodrome.code} Inner Horizontal Surface`,
      ceilingAmslM: round2(ihsCeiling),
      distanceToArpM: Math.round(distToArpM),
    });
  } else if (distToArpM <= aerodrome.ols.conicalOuterRadiusM) {
    const conicalCeiling =
      ihsCeiling + (distToArpM - aerodrome.ols.ihsRadiusM) * aerodrome.ols.conicalSlope;
    matches.push({
      aerodromeCode: aerodrome.code,
      aerodromeName: aerodrome.name,
      surfaceType: 'conical',
      surfaceLabel: `${aerodrome.code} Conical Surface`,
      ceilingAmslM: round2(conicalCeiling),
      distanceToArpM: Math.round(distToArpM),
    });
  }

  for (const runway of aerodrome.runways) {
    const stripOrTrans = evaluateTransitionalAndStripForRunway(pt, aerodrome, runway, distToArpM);
    if (stripOrTrans) matches.push(stripOrTrans);

    const approachA = evaluateApproachSurfaceForEnd(pt, aerodrome, runway, runway.endA, distToArpM);
    if (approachA) matches.push(approachA);

    const approachB = evaluateApproachSurfaceForEnd(pt, aerodrome, runway, runway.endB, distToArpM);
    if (approachB) matches.push(approachB);
  }

  return matches;
}

function findNearestAerodrome(pt: readonly [number, number]): NearestFacilitySummary {
  let nearest: NearestFacilitySummary | null = null;
  for (const aerodrome of CAPE_TOWN_AERODROMES) {
    const dist = Math.round(geodesicDistanceM(pt, aerodrome.arp));
    if (!nearest || dist < nearest.distanceM) {
      nearest = {
        code: aerodrome.code,
        name: aerodrome.name,
        distanceM: dist,
        elevationAmslM: aerodrome.elevationAmslM,
      };
    }
  }
  return nearest!;
}

function findNearestHelipad(pt: readonly [number, number]): {
  summary: NearestFacilitySummary;
  entry: HelipadCatalogEntry;
} {
  let nearestEntry = CAPE_TOWN_HELIPADS[0];
  let nearestDist = Math.round(geodesicDistanceM(pt, nearestEntry.coord));

  for (let i = 1; i < CAPE_TOWN_HELIPADS.length; i += 1) {
    const candidate = CAPE_TOWN_HELIPADS[i];
    const dist = Math.round(geodesicDistanceM(pt, candidate.coord));
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestEntry = candidate;
    }
  }

  return {
    entry: nearestEntry,
    summary: {
      code: nearestEntry.code,
      name: nearestEntry.name,
      distanceM: nearestDist,
      elevationAmslM: nearestEntry.elevationAmslM,
    },
  };
}

function evaluateRpasForParcel(
  centroid: [number, number],
  samplePoints: readonly [number, number][],
  geometry: Polygon | MultiPolygon | null | undefined,
  nearestAerodrome: NearestFacilitySummary,
  nearestHelipad: NearestFacilitySummary,
): RpasScreeningResult {
  const matchedZoneNames: string[] = [];
  let inside10kmAerodromeBuffer = false;
  let insideHelipadBuffer = false;
  let insideRestrictedZone = false;

  const parcelGeomFeature = geometry ? feature(geometry) : null;

  // 1. Check 10 km aerodrome exclusion buffers across all sample points
  for (const aerodrome of CAPE_TOWN_AERODROMES) {
    const minDist = Math.min(...samplePoints.map((pt) => geodesicDistanceM(pt, aerodrome.arp)));
    if (minDist <= aerodrome.rpasExclusionRadiusM) {
      inside10kmAerodromeBuffer = true;
      matchedZoneNames.push(`${aerodrome.code} 10 km Aerodrome Exclusion Buffer`);
    }
  }

  // 2. Check registered helipad RPAS buffers
  for (const helipad of CAPE_TOWN_HELIPADS) {
    const minDist = Math.min(...samplePoints.map((pt) => geodesicDistanceM(pt, helipad.coord)));
    if (minDist <= helipad.rpasBufferRadiusM) {
      insideHelipadBuffer = true;
      matchedZoneNames.push(`${helipad.name} RPAS Buffer`);
    }
  }

  // 3. Check SACAA Part 101 restricted zones (national parks, national key points)
  for (const zone of CAPE_TOWN_RPAS_RESTRICTED_ZONES) {
    if (zone.geometryType === 'polygon' && zone.ring) {
      const zonePoly = turfPolygon([zone.ring.map(([lng, lat]) => [lng, lat])]);
      const ptInside = samplePoints.some((pt) => booleanPointInPolygon(point(pt), zonePoly));
      const polyIntersects = parcelGeomFeature
        ? booleanIntersects(parcelGeomFeature, zonePoly)
        : false;
      if (ptInside || polyIntersects) {
        insideRestrictedZone = true;
        matchedZoneNames.push(zone.name);
      }
    } else if (zone.geometryType === 'circle' && zone.center && zone.radiusM) {
      const minDist = Math.min(...samplePoints.map((pt) => geodesicDistanceM(pt, zone.center!)));
      let intersectsCircle = minDist <= zone.radiusM;
      if (!intersectsCircle && parcelGeomFeature) {
        const zoneCircle = circle([zone.center[0], zone.center[1]], zone.radiusM / 1000, {
          steps: 32,
          units: 'kilometers',
        });
        intersectsCircle = booleanIntersects(parcelGeomFeature, zoneCircle);
      }
      if (intersectsCircle) {
        insideRestrictedZone = true;
        matchedZoneNames.push(zone.name);
      }
    }
  }

  if (insideRestrictedZone) {
    return {
      zoneClass: 'RESTRICTED_AIRSPACE',
      maxOperationalAglM: 0,
      inside10kmAerodromeBuffer,
      insideHelipadBuffer,
      insideRestrictedZone,
      matchedZoneNames,
      nearestAerodrome,
      nearestHelipad,
      reason: `Parcel intersects restricted RPAS airspace (${matchedZoneNames.join('; ')}). Unauthorized drone flights are prohibited under SACAR Part 101.`,
      recommendedFollowUp:
        'Obtain formal written authorization from SACAA, ATNS, and the relevant conservation or security authority before any RPAS operation.',
    };
  }

  if (inside10kmAerodromeBuffer) {
    return {
      zoneClass: 'AERODROME_EXCLUSION_10KM',
      maxOperationalAglM: 0,
      inside10kmAerodromeBuffer,
      insideHelipadBuffer,
      insideRestrictedZone,
      matchedZoneNames,
      nearestAerodrome,
      nearestHelipad,
      reason: `Parcel lies within the 10 km SACAA Part 101 exclusion buffer of ${nearestAerodrome.name} (${nearestAerodrome.code}, ${(nearestAerodrome.distanceM / 1000).toFixed(2)} km away).`,
      recommendedFollowUp:
        'Commercial RPAS operations require a valid SACAA ROC, ATC clearance from ATNS, and aerodrome operator coordination prior to flight.',
    };
  }

  if (insideHelipadBuffer) {
    return {
      zoneClass: 'HELIPAD_BUFFER_RESTRICTED',
      maxOperationalAglM: 0,
      inside10kmAerodromeBuffer,
      insideHelipadBuffer,
      insideRestrictedZone,
      matchedZoneNames,
      nearestAerodrome,
      nearestHelipad,
      reason: `Parcel lies within the protected RPAS buffer of ${nearestHelipad.name} (${nearestHelipad.distanceM} m away).`,
      recommendedFollowUp:
        'Coordinate with the helipad operator and obtain SACAA Part 101 operational clearance before conducting drone surveys.',
    };
  }

  return {
    zoneClass: 'STANDARD_PART_101_120M_AGL',
    maxOperationalAglM: STANDARD_RPAS_MAX_AGL_M,
    inside10kmAerodromeBuffer: false,
    insideHelipadBuffer: false,
    insideRestrictedZone: false,
    matchedZoneNames: [],
    nearestAerodrome,
    nearestHelipad,
    reason: `Outside modeled 10 km aerodrome exclusion buffers, registered helipad buffers, and restricted zones. Standard SACAA Part 101 operational ceiling of ${STANDARD_RPAS_MAX_AGL_M} m (400 ft) AGL applies (VLOS and 50 m lateral separation from people, roads, and buildings).`,
    recommendedFollowUp:
      'Verify active NOTAMs, temporary restricted areas, and landowner permission before flight.',
  };
}

export class AviationAirspaceScreeningService {
  /**
   * Deterministically screens a Cape Town parcel against SACAA Part 139 OLS
   * surfaces, registered helipad obstacle cones, and SACAA Part 101 RPAS zones.
   *
   * Fails closed to UNKNOWN_COVERAGE whenever coordinates are invalid, outside
   * modeled Cape Town coverage, or ground elevation AMSL is missing.
   */
  public static screenParcel(
    input: AviationAirspaceScreeningInput,
  ): AviationAirspaceScreeningResult {
    const evaluatedAt = new Date().toISOString();
    const proposedBuildingHeightM =
      typeof input.proposedHeightM === 'number' &&
      Number.isFinite(input.proposedHeightM) &&
      input.proposedHeightM >= 0
        ? round2(input.proposedHeightM)
        : 0;
    const proposedCraneHeightM =
      typeof input.proposedCraneHeightM === 'number' &&
      Number.isFinite(input.proposedCraneHeightM) &&
      input.proposedCraneHeightM >= 0
        ? round2(input.proposedCraneHeightM)
        : 0;
    const governingProposedHeightM = Math.max(proposedBuildingHeightM, proposedCraneHeightM);

    const normalizedZone =
      typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
    const zoningAllowsHelipadConsent = HELIPAD_CONSENT_ZONES.has(normalizedZone);

    const validCoords = extractValidLngLat(input.coordinates, NULL_ISLAND_EPSILON_1E4);
    if (!validCoords) {
      const reason =
        'Parcel coordinates are missing or invalid in EPSG:4326 [longitude, latitude] format — fail-closed to UNKNOWN_COVERAGE.';
      return {
        overallVerdict: 'UNKNOWN_COVERAGE',
        unknownCoverageReason: reason,
        coordinates: null,
        groundElevationAmslM: null,
        proposedBuildingHeightM,
        proposedCraneHeightM,
        governingProposedHeightM,
        ols: {
          verdict: 'UNKNOWN_COVERAGE',
          governingSurface: null,
          allMatchedSurfaces: [],
          governingOlsCeilingAmslM: null,
          effectiveAglCapM: null,
          proposedTopAmslM: null,
          clearanceMarginM: null,
          requiresSacaaAtnsNotice: true,
          reason,
          recommendedFollowUp:
            'Provide verified EPSG:4326 parcel coordinates and ground elevation AMSL, or obtain a formal SACAA / ATNS obstacle assessment.',
        },
        helipad: {
          verdict: 'UNKNOWN_COVERAGE',
          nearestHelipad: null,
          governingHelipad: null,
          zoningAllowsHelipadConsent,
          reason,
          recommendedFollowUp:
            'Provide verified parcel coordinates and ground elevation AMSL to evaluate proximity to registered Cape Town helipads.',
        },
        rpas: {
          zoneClass: 'UNKNOWN_COVERAGE',
          maxOperationalAglM: null,
          inside10kmAerodromeBuffer: false,
          insideHelipadBuffer: false,
          insideRestrictedZone: false,
          matchedZoneNames: [],
          nearestAerodrome: null,
          nearestHelipad: null,
          reason,
          recommendedFollowUp:
            'Provide verified EPSG:4326 parcel coordinates before evaluating SACAA Part 101 RPAS flight restrictions.',
        },
        nearestAerodrome: null,
        nearestHelipad: null,
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
        catalogMetadata: CAPE_TOWN_AVIATION_CATALOG_METADATA,
        evaluatedAt,
        advisoryDisclaimer: SACAA_ADVISORY_DISCLAIMER,
      };
    }

    if (!isPointInWgs84Bbox(validCoords, CAPE_TOWN_AVIATION_COVERAGE_BBOX)) {
      const reason = `Parcel coordinates [${validCoords[0].toFixed(4)}, ${validCoords[1].toFixed(4)}] lie outside the modeled Cape Town metropolitan aviation catalog coverage — fail-closed to UNKNOWN_COVERAGE.`;
      return {
        overallVerdict: 'UNKNOWN_COVERAGE',
        unknownCoverageReason: reason,
        coordinates: validCoords,
        groundElevationAmslM:
          typeof input.groundElevationAmslM === 'number' &&
          Number.isFinite(input.groundElevationAmslM)
            ? round1(input.groundElevationAmslM)
            : null,
        proposedBuildingHeightM,
        proposedCraneHeightM,
        governingProposedHeightM,
        ols: {
          verdict: 'UNKNOWN_COVERAGE',
          governingSurface: null,
          allMatchedSurfaces: [],
          governingOlsCeilingAmslM: null,
          effectiveAglCapM: null,
          proposedTopAmslM: null,
          clearanceMarginM: null,
          requiresSacaaAtnsNotice: true,
          reason,
          recommendedFollowUp:
            'Obtain a formal SACAA Part 139 / ATNS obstacle assessment for sites outside the modeled Cape Town aerodrome catalog.',
        },
        helipad: {
          verdict: 'UNKNOWN_COVERAGE',
          nearestHelipad: null,
          governingHelipad: null,
          zoningAllowsHelipadConsent,
          reason,
          recommendedFollowUp:
            'Verify nearby registered heliports and hospital helipads with SACAA for sites outside modeled coverage.',
        },
        rpas: {
          zoneClass: 'UNKNOWN_COVERAGE',
          maxOperationalAglM: null,
          inside10kmAerodromeBuffer: false,
          insideHelipadBuffer: false,
          insideRestrictedZone: false,
          matchedZoneNames: [],
          nearestAerodrome: null,
          nearestHelipad: null,
          reason,
          recommendedFollowUp:
            'Consult AIP South Africa and SACAA Part 101 airspace charts for sites outside modeled Cape Town coverage.',
        },
        nearestAerodrome: null,
        nearestHelipad: null,
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
        catalogMetadata: CAPE_TOWN_AVIATION_CATALOG_METADATA,
        evaluatedAt,
        advisoryDisclaimer: SACAA_ADVISORY_DISCLAIMER,
      };
    }

    const samplePoints = extractGeometrySamplePoints(validCoords, input.geometry);
    const nearestAerodrome = findNearestAerodrome(validCoords);
    const nearestHelipadResult = findNearestHelipad(validCoords);
    const nearestHelipad = nearestHelipadResult.summary;
    const rpas = evaluateRpasForParcel(
      validCoords,
      samplePoints,
      input.geometry,
      nearestAerodrome,
      nearestHelipad,
    );

    // Evaluate all matching OLS surfaces across centroid + polygon vertices
    const allMatchesMap = new Map<string, OlsSurfaceMatch>();
    for (const pt of samplePoints) {
      for (const aerodrome of CAPE_TOWN_AERODROMES) {
        const matches = evaluateAerodromeOlsAtPoint(pt, aerodrome);
        for (const match of matches) {
          const key = `${match.aerodromeCode}:${match.surfaceType}:${match.surfaceLabel}`;
          const existing = allMatchesMap.get(key);
          if (!existing || match.ceilingAmslM < existing.ceilingAmslM) {
            allMatchesMap.set(key, match);
          }
        }
      }
    }
    const allMatchedSurfaces = Array.from(allMatchesMap.values()).sort(
      (a, b) => a.ceilingAmslM - b.ceilingAmslM,
    );
    const governingSurface = allMatchedSurfaces.length > 0 ? allMatchedSurfaces[0] : null;
    const governingOlsCeilingAmslM = governingSurface ? governingSurface.ceilingAmslM : null;

    // Evaluate registered helipad obstacle cones across sample points
    let governingHelipadMatch: {
      entry: HelipadCatalogEntry;
      distanceM: number;
      coneCeilingAmslM: number;
    } | null = null;
    for (const helipad of CAPE_TOWN_HELIPADS) {
      const minDist = Math.min(...samplePoints.map((pt) => geodesicDistanceM(pt, helipad.coord)));
      if (minDist <= helipad.obstacleConeRadiusM) {
        const effectiveDistFromFatoEdge = Math.max(0, minDist - helipad.fatoDiameterM / 2);
        const coneCeilingAmslM = round2(
          helipad.elevationAmslM + effectiveDistFromFatoEdge * helipad.obstacleConeSlope,
        );
        if (!governingHelipadMatch || coneCeilingAmslM < governingHelipadMatch.coneCeilingAmslM) {
          governingHelipadMatch = {
            entry: helipad,
            distanceM: Math.round(minDist),
            coneCeilingAmslM,
          };
        }
      }
    }

    const hasGroundElevation =
      typeof input.groundElevationAmslM === 'number' &&
      Number.isFinite(input.groundElevationAmslM);

    // Fail closed to UNKNOWN_COVERAGE when ground elevation AMSL is missing
    if (!hasGroundElevation) {
      const missingElevReason =
        'Verified parcel ground elevation (meters AMSL) is missing — cannot compute vertical OLS or helipad clearance; fail-closed to UNKNOWN_COVERAGE.';
      return {
        overallVerdict: 'UNKNOWN_COVERAGE',
        unknownCoverageReason: missingElevReason,
        coordinates: validCoords,
        groundElevationAmslM: null,
        proposedBuildingHeightM,
        proposedCraneHeightM,
        governingProposedHeightM,
        ols: {
          verdict: 'UNKNOWN_COVERAGE',
          governingSurface,
          allMatchedSurfaces,
          governingOlsCeilingAmslM,
          effectiveAglCapM: null,
          proposedTopAmslM: null,
          clearanceMarginM: null,
          requiresSacaaAtnsNotice: true,
          reason: missingElevReason,
          recommendedFollowUp:
            'Supply verified ground elevation in meters AMSL (from DEM or land surveyor) or obtain a formal SACAA / ATNS obstacle assessment.',
        },
        helipad: {
          verdict: 'UNKNOWN_COVERAGE',
          nearestHelipad,
          governingHelipad: governingHelipadMatch
            ? {
                code: governingHelipadMatch.entry.code,
                name: governingHelipadMatch.entry.name,
                facilityType: governingHelipadMatch.entry.facilityType,
                distanceM: governingHelipadMatch.distanceM,
                coneCeilingAmslM: governingHelipadMatch.coneCeilingAmslM,
                clearanceMarginM: null,
              }
            : null,
          zoningAllowsHelipadConsent,
          reason: missingElevReason,
          recommendedFollowUp:
            'Supply verified ground elevation in meters AMSL before assessing helipad obstacle cone clearance.',
        },
        rpas,
        nearestAerodrome,
        nearestHelipad,
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
        catalogMetadata: CAPE_TOWN_AVIATION_CATALOG_METADATA,
        evaluatedAt,
        advisoryDisclaimer: SACAA_ADVISORY_DISCLAIMER,
      };
    }

    const groundElevationAmslM = round1(input.groundElevationAmslM!);
    const proposedTopAmslM = round2(groundElevationAmslM + governingProposedHeightM);

    // OLS vertical comparison
    let olsResult: OlsScreeningResult;
    if (governingSurface && governingOlsCeilingAmslM !== null) {
      const effectiveAglCapM = Math.max(0, round2(governingOlsCeilingAmslM - groundElevationAmslM));
      const clearanceMarginM = round2(governingOlsCeilingAmslM - proposedTopAmslM);

      if (proposedTopAmslM > governingOlsCeilingAmslM) {
        olsResult = {
          verdict: 'OLS_BREACH',
          governingSurface,
          allMatchedSurfaces,
          governingOlsCeilingAmslM,
          effectiveAglCapM,
          proposedTopAmslM,
          clearanceMarginM,
          requiresSacaaAtnsNotice: true,
          reason: `Proposed top elevation (${proposedTopAmslM}m AMSL = ${groundElevationAmslM}m ground + ${governingProposedHeightM}m structure/crane) breaches ${governingSurface.surfaceLabel} ceiling of ${governingOlsCeilingAmslM}m AMSL by ${Math.abs(clearanceMarginM).toFixed(1)}m.`,
          recommendedFollowUp:
            'Mandatory SACAA Part 139 Obstacle Evaluation and ATNS Aeronautical Study required; reduce structure/crane height below effective AGL cap or apply for formal aeronautical clearance.',
        };
      } else if (
        clearanceMarginM <= OLS_APPROACH_REVIEW_MARGIN_M ||
        governingSurface.surfaceType === 'approach' ||
        governingSurface.surfaceType === 'transitional' ||
        governingSurface.surfaceType === 'runway_strip'
      ) {
        olsResult = {
          verdict: 'OLS_APPROACH_REVIEW',
          governingSurface,
          allMatchedSurfaces,
          governingOlsCeilingAmslM,
          effectiveAglCapM,
          proposedTopAmslM,
          clearanceMarginM,
          requiresSacaaAtnsNotice: true,
          reason: `Parcel lies beneath ${governingSurface.surfaceLabel} (ceiling ${governingOlsCeilingAmslM}m AMSL; effective AGL cap ${effectiveAglCapM}m). Proposed top (${proposedTopAmslM}m AMSL) has ${clearanceMarginM.toFixed(1)}m vertical margin and requires SACAA/ATNS obstacle notice.`,
          recommendedFollowUp:
            'Submit obstacle coordinates and maximum structure/crane AMSL elevation to SACAA and ATNS for formal confirmation prior to building plan or crane approval.',
        };
      } else {
        olsResult = {
          verdict: 'WITHIN_OLS_LIMITS',
          governingSurface,
          allMatchedSurfaces,
          governingOlsCeilingAmslM,
          effectiveAglCapM,
          proposedTopAmslM,
          clearanceMarginM,
          requiresSacaaAtnsNotice: false,
          reason: `Proposed top elevation (${proposedTopAmslM}m AMSL) sits ${clearanceMarginM.toFixed(1)}m below ${governingSurface.surfaceLabel} ceiling (${governingOlsCeilingAmslM}m AMSL; effective AGL cap ${effectiveAglCapM}m).`,
          recommendedFollowUp:
            'Confirm final roof plant, lightning mast, and temporary tower crane elevations against SACAA Part 139 prior to construction.',
        };
      }
    } else {
      olsResult = {
        verdict: 'WITHIN_OLS_LIMITS',
        governingSurface: null,
        allMatchedSurfaces: [],
        governingOlsCeilingAmslM: null,
        effectiveAglCapM: null,
        proposedTopAmslM,
        clearanceMarginM: null,
        requiresSacaaAtnsNotice: false,
        reason: `Parcel lies outside modeled SACAA Part 139 OLS surfaces for FACT, FAYP, FAWN, and FASH (nearest aerodrome: ${nearestAerodrome.code} at ${(nearestAerodrome.distanceM / 1000).toFixed(2)} km).`,
        recommendedFollowUp:
          'Structures exceeding 45m AGL or located on elevated ridges still require SACAA obstacle notification under SACAR Part 139.',
      };
    }

    // Helipad cone vertical comparison
    let helipadResult: HelipadConeScreeningResult;
    if (governingHelipadMatch) {
      const marginM = round2(governingHelipadMatch.coneCeilingAmslM - proposedTopAmslM);
      if (proposedTopAmslM > governingHelipadMatch.coneCeilingAmslM) {
        helipadResult = {
          verdict: 'HELIPAD_CONE_BREACH',
          nearestHelipad,
          governingHelipad: {
            code: governingHelipadMatch.entry.code,
            name: governingHelipadMatch.entry.name,
            facilityType: governingHelipadMatch.entry.facilityType,
            distanceM: governingHelipadMatch.distanceM,
            coneCeilingAmslM: governingHelipadMatch.coneCeilingAmslM,
            clearanceMarginM: marginM,
          },
          zoningAllowsHelipadConsent,
          reason: `Proposed top elevation (${proposedTopAmslM}m AMSL) penetrates the ${governingHelipadMatch.entry.name} approach/obstacle cone (${governingHelipadMatch.coneCeilingAmslM}m AMSL at ${governingHelipadMatch.distanceM}m distance) by ${Math.abs(marginM).toFixed(1)}m.`,
          recommendedFollowUp:
            'Obtain formal SACAA Part 139 Subpart 3 heliport obstacle clearance and coordinate with the helipad operator before plan submission or crane erection.',
        };
      } else {
        helipadResult = {
          verdict: 'HELIPAD_PROXIMITY_REVIEW',
          nearestHelipad,
          governingHelipad: {
            code: governingHelipadMatch.entry.code,
            name: governingHelipadMatch.entry.name,
            facilityType: governingHelipadMatch.entry.facilityType,
            distanceM: governingHelipadMatch.distanceM,
            coneCeilingAmslM: governingHelipadMatch.coneCeilingAmslM,
            clearanceMarginM: marginM,
          },
          zoningAllowsHelipadConsent,
          reason: `Parcel lies within the ${governingHelipadMatch.entry.obstacleConeRadiusM}m protected obstacle cone of ${governingHelipadMatch.entry.name} (${governingHelipadMatch.distanceM}m away; cone ceiling ${governingHelipadMatch.coneCeilingAmslM}m AMSL; vertical margin ${marginM.toFixed(1)}m).`,
          recommendedFollowUp:
            'Notify the helipad operator and confirm obstacle lighting and crane jib swing clearances with SACAA.',
        };
      }
    } else {
      helipadResult = {
        verdict: 'OUTSIDE_HELIPAD_CONES',
        nearestHelipad,
        governingHelipad: null,
        zoningAllowsHelipadConsent,
        reason: `Outside modeled obstacle cones of registered Cape Town hospital and commercial helipads (nearest: ${nearestHelipad.name} at ${(nearestHelipad.distanceM / 1000).toFixed(2)} km).`,
        recommendedFollowUp: zoningAllowsHelipadConsent
          ? `Base zone ${normalizedZone} permits Helipad/Helistop as a municipal consent use; any new rooftop helipad requires both CoCT MPBL consent and SACAA Part 139 Subpart 3 licensing.`
          : 'No registered helipad obstacle cone triggered in modeled catalog.',
      };
    }

    // Aggregate overall verdict
    let overallVerdict: AviationOverallVerdict = 'WITHIN_LIMITS';
    if (
      olsResult.verdict === 'OLS_BREACH' ||
      helipadResult.verdict === 'HELIPAD_CONE_BREACH'
    ) {
      overallVerdict = 'CONSTRAINT_IDENTIFIED';
    } else if (
      olsResult.verdict === 'OLS_APPROACH_REVIEW' ||
      helipadResult.verdict === 'HELIPAD_PROXIMITY_REVIEW' ||
      rpas.zoneClass === 'AERODROME_EXCLUSION_10KM' ||
      rpas.zoneClass === 'HELIPAD_BUFFER_RESTRICTED' ||
      rpas.zoneClass === 'RESTRICTED_AIRSPACE'
    ) {
      overallVerdict = 'REVIEW_REQUIRED';
    }

    return {
      overallVerdict,
      unknownCoverageReason: null,
      coordinates: validCoords,
      groundElevationAmslM,
      proposedBuildingHeightM,
      proposedCraneHeightM,
      governingProposedHeightM,
      ols: olsResult,
      helipad: helipadResult,
      rpas,
      nearestAerodrome,
      nearestHelipad,
      catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      catalogMetadata: CAPE_TOWN_AVIATION_CATALOG_METADATA,
      evaluatedAt,
      advisoryDisclaimer: SACAA_ADVISORY_DISCLAIMER,
    };
  }
}
