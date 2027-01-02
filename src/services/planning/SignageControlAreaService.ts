/**
 * ============================================================
 * FILE: src/services/planning/SignageControlAreaService.ts
 * PURPOSE:
 *   Pure-TypeScript domain service for Cape Town Outdoor Advertising & DOOH
 *   siting feasibility and statutory pre-screening under the City of Cape Town
 *   Outdoor Advertising and Signage By-law (2001, as amended).
 *
 * RESPONSIBILITIES:
 *   - Classify any valid EPSG:4326 Cape Town parcel into an Area of Maximum,
 *     Partial, or Minimum Control (or fail-closed UNKNOWN_COVERAGE on upstream
 *     timeout/missing statutory coverage) from CoCT DMS 2015 base zones, live
 *     HPOZ polygons (with static promulgated fallback), coastal setback/100m
 *     HWM protection zones, parks, and scenic drives/routes.
 *   - Evaluate bounded road-centerline frontage (ODP_SPLIT_6/8) for SANRAL
 *     jurisdiction, road class, and speed limits.
 *   - Compute Turf.js intersection clearance and sign-to-sign spacing buffers
 *     with strict WGS84 EPSG:4326 [longitude, latitude] and Null-Island guards.
 *   - Evaluate residential DOOH LED light-trespass setbacks (distance in meters
 *     and sightline azimuth proximity to SR1/SR2 and GR1-GR6 residential zones).
 *   - Estimate maximum rooftop and facade sign area aligned with
 *     ZoningEnvelopeMassingService wall-plate and roof height envelopes, and
 *     compute indicative lease yield strictly from explicit operator rate-card
 *     inputs (returning null + warning banner when inputs are absent).
 *   - Rank corridor batch-screening candidates by compliance, permissible sign
 *     area, and indicative lease yield.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain service shared by Express routes, agent tools,
 *   OutdoorAdvertisingWorkbench, and dossierPdfService. Strictly free of
 *   browser DOM, Express, and Firebase imports.
 *
 * KEY ELEMENTS:
 *   - SignageControlAreaService (pure static/async evaluators)
 *   - classifyBaseZoneControlArea(), evaluateCoastalProhibition()
 *   - evaluateSignageSpacing(), evaluateLedLightTrespass()
 *   - estimateSignSizingAndYield(), screenSignageParcel()
 *   - screenCorridorCandidates()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/point-to-polygon-distance,
 *     @turf/point-to-line-distance, @turf/distance, @turf/buffer, @turf/helpers
 *   - ./hpozLiveAdapter (evaluateHeritageLive, HeritageStatusResult)
 *   - ./signageSpatialAdapter (bounded ArcGIS spatial queries)
 *   - ../permitwise/DmsScheduleRepository (dmsScheduleRepository)
 *   - ../permitwise/dms2015RulesMatrix (normalizeDmsZoningCode)
 *   - ../ZoningEnvelopeMassingService (findExactDmsZoningParams)
 *   - ../../data/coctEnvironmentalHazards (COCT_ENVIRONMENTAL_HAZARDS)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../dossierStatutoryConstants (OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER)
 *
 * DATA FLOW:
 *   Input:  SignageScreeningInput (coordinates, zoning, extent, optional rate card,
 *           optional sign orientation, optional existing signs/intersections)
 *   Output: SignageScreeningResult with control area, prohibition gates, SANRAL
 *           frontage, spacing buffers, LED light-trespass, sizing/yield, provenance
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Unified CoCT Outdoor Advertising & Signage By-law Schedule 1
 *     zoning table (GR4-GR6 -> Maximum Control, MU3/TR1/TR2/UT -> Partial Control,
 *     RI -> Minimum Control), standardized 100m scenic-drive/route and 15m park
 *     buffers, removed silent 60 km/h speed and 18m frontage fallbacks, and
 *     enforced strict fail-closed UNKNOWN_COVERAGE on unverified spacing or
 *     static-seed HPOZ fallback.
 *   - 2026-12-31: Initial implementation for Outdoor Advertising & DOOH workbench.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly WGS84 EPSG:4326 [longitude, latitude].
 *   - Reject Null-Island [0, 0] inputs across all spatial checks.
 *   - Fail closed on missing statutory, road, or valuation/rate-card data.
 *   - Never import window, document, Express, or Firebase here.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { lineString, multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../../data/coctEnvironmentalHazards';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
} from '../../utils/coordinateGuards';
import { OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER } from '../dossierStatutoryConstants';
import { dmsScheduleRepository, type DmsZoneCategory } from '../permitwise/DmsScheduleRepository';
import { normalizeDmsZoningCode } from '../permitwise/dms2015RulesMatrix';
import { findExactDmsZoningParams } from '../ZoningEnvelopeMassingService';
import {
  evaluateHeritageLive,
  type HeritageStatusResult,
  type HpozLiveDeps,
} from './hpozLiveAdapter';
import {
  queryBoundedNearbyResidentialZones,
  queryBoundedParksOverlay,
  queryBoundedRoadCenterlines,
  queryBoundedScenicOverlays,
  type BoundedQueryResult,
  type ParkOverlayFeature,
  type ResidentialParcelZoneFeature,
  type RoadCenterlineSegment,
  type ScenicOverlayFeature,
  type SignageSpatialDeps,
} from './signageSpatialAdapter';

export { OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER };

// ============================================================================
// UNIFIED STATUTORY OVERLAY BUFFER THRESHOLDS (COCT SIGNAGE BY-LAW)
// ============================================================================

/** Unified prohibition buffer for CoCT Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5). */
export const SCENIC_DRIVE_PROHIBITION_BUFFER_METERS = 100;
/** Unified prohibition buffer for CoCT Public Parks / Open Space (ODP_SPLIT_2/3). */
export const PUBLIC_PARK_PROHIBITION_BUFFER_METERS = 15;
/** Coastal visual-impact review buffer outside promulgated coastal setback / 100m HWM polygons. */
export const COASTAL_REVIEW_BUFFER_METERS = 100;

// ============================================================================
// TYPES & CONTRACTS
// ============================================================================

export type SignageControlArea =
  | 'MAXIMUM_CONTROL'
  | 'PARTIAL_CONTROL'
  | 'MINIMUM_CONTROL'
  | 'UNKNOWN_COVERAGE';

export type SignageComplianceStatus =
  | 'ELIGIBLE_WITH_PERMIT'
  | 'CONDITIONAL_REVIEW'
  | 'PROHIBITED'
  | 'UNKNOWN_COVERAGE';

export type SignageFormatType = 'rooftop_dooh' | 'facade_led' | 'freestanding_billboard';

export interface ProhibitionGateFinding {
  gateId: 'HPOZ' | 'COASTAL_SETBACK' | 'SCENIC_DRIVE' | 'SCENIC_ROUTE' | 'PARK_OPEN_SPACE' | 'BASE_ZONE';
  triggered: boolean;
  status: 'TRIGGERED' | 'CLEAR' | 'UNKNOWN_COVERAGE';
  severity: 'HARD_PROHIBITION' | 'REVIEW_REQUIRED' | 'INFO';
  title: string;
  detail: string;
  statutoryBasis: string;
  distanceMeters: number | null;
  provenance: string;
}

export interface RoadFrontageEvaluation {
  status: 'LIVE' | 'UNKNOWN_COVERAGE';
  sanralJurisdiction: boolean;
  sanralNotice: string | null;
  primaryRoadName: string | null;
  routeNumber: string | null;
  roadClassCode: string | null;
  maintenanceAuthority: string | null;
  ownership: string | null;
  speedLimitKmh: number | null;
  isArterialOrFreeway: boolean;
  distanceToNearestRoadMeters: number | null;
  segmentsInspected: number;
  endpointUrl: string;
  failureReason: string | null;
}

export interface SignageSpacingInput {
  coordinates: readonly [number, number];
  speedLimitKmh?: number | null;
  controlArea?: SignageControlArea;
  /** Optional known nearby intersection coordinates [lng, lat][] */
  nearbyIntersections?: ReadonlyArray<readonly [number, number]>;
  /** Optional known existing billboard/DOOH coordinates [lng, lat][] */
  existingSigns?: ReadonlyArray<readonly [number, number]>;
  /** Optional road segments used to derive intersection vertices when nearbyIntersections is omitted */
  roadSegments?: ReadonlyArray<RoadCenterlineSegment>;
}

export interface SignageSpacingEvaluation {
  intersectionRequiredClearanceMeters: number | null;
  nearestIntersectionDistanceMeters: number | null;
  intersectionViolation: boolean | null;
  intersectionBufferPolygon: Feature<Polygon | MultiPolygon> | null;
  signSpacingRequiredMeters: number | null;
  nearestExistingSignDistanceMeters: number | null;
  signSpacingViolation: boolean | null;
  signSpacingBufferPolygon: Feature<Polygon | MultiPolygon> | null;
  status: 'CLEAR' | 'VIOLATION' | 'UNKNOWN_COVERAGE';
  summary: string;
}

export interface LedLightTrespassInput {
  coordinates: readonly [number, number];
  /** Sign face azimuth in degrees clockwise from North (0-360). Optional. */
  signAzimuthDegrees?: number | null;
  /** Whether the proposed sign is illuminated / digital LED. Defaults to true. */
  isIlluminatedLed?: boolean;
  /** Nearby residential parcel polygons from bounded zoning query or caller fixtures. */
  residentialZones: ReadonlyArray<ResidentialParcelZoneFeature>;
  /** Coverage status of the residential zoning lookup. */
  residentialCoverageStatus: 'LIVE' | 'UNKNOWN_COVERAGE';
}

export interface LedLightTrespassEvaluation {
  status: 'CLEAR' | 'REVIEW_REQUIRED' | 'VIOLATION' | 'UNKNOWN_COVERAGE';
  hardSetbackMeters: number;
  sightlineReviewMeters: number;
  nearestResidentialDistanceMeters: number | null;
  nearestResidentialZoneCode: string | null;
  nearestResidentialBearingDegrees: number | null;
  withinDirectSightlineCone: boolean | null;
  affectedResidentialCount: number;
  summary: string;
}

export interface OperatorRateCardInput {
  /** Monthly rental rate per m² of display face in ZAR (explicit operator input). */
  ratePerSqmMonthlyZar?: number | null;
  /** Expected occupancy/sell-through percentage (1-100). */
  occupancyRatePct?: number | null;
  /** Landlord revenue share percentage (1-100). Defaults to 100 when omitted. */
  landlordRevenueSharePct?: number | null;
}

export interface SignSizingAndYieldInput {
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  controlArea: SignageControlArea;
  signFormat?: SignageFormatType;
  /** Optional street frontage width in meters for facade/rooftop width cap. */
  frontageWidthMeters?: number | null;
  rateCard?: OperatorRateCardInput | null;
}

export interface SignSizingAndYieldEvaluation {
  envelopeStatus: 'RESOLVED' | 'DATA_NOT_RELEASED';
  zoningCode: string | null;
  wallPlateHeightMeters: number | null;
  roofHeightMeters: number | null;
  maxRooftopSignAreaM2: number | null;
  maxFacadeSignAreaM2: number | null;
  maxFreestandingSignAreaM2: number | null;
  recommendedFormatAreaM2: number | null;
  heightEnvelopeBasis: string;
  leaseYieldStatus: 'CALCULATED' | 'DATA_NOT_RELEASED';
  estimatedMonthlyLeaseYieldZar: number | null;
  estimatedAnnualLeaseYieldZar: number | null;
  missingRateCardWarning: string | null;
}

export interface SignageScreeningInput {
  erfNumber?: string | null;
  parcelId?: string | null;
  suburb?: string | null;
  address?: string | null;
  coordinates: readonly [number, number];
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  signFormat?: SignageFormatType;
  signAzimuthDegrees?: number | null;
  isIlluminatedLed?: boolean;
  frontageWidthMeters?: number | null;
  rateCard?: OperatorRateCardInput | null;
  nearbyIntersections?: ReadonlyArray<readonly [number, number]>;
  existingSigns?: ReadonlyArray<readonly [number, number]>;
}

export interface SignageScreeningDeps {
  spatialDeps?: SignageSpatialDeps;
  hpozDeps?: HpozLiveDeps;
  /** Optional pre-fetched overrides for deterministic offline batch/unit tests. */
  prefetched?: {
    heritage?: HeritageStatusResult;
    roads?: BoundedQueryResult<RoadCenterlineSegment>;
    scenic?: BoundedQueryResult<ScenicOverlayFeature>;
    parks?: BoundedQueryResult<ParkOverlayFeature>;
    residential?: BoundedQueryResult<ResidentialParcelZoneFeature>;
  };
}

export interface SignageScenicMatch {
  category: 'SCENIC_DRIVE' | 'SCENIC_ROUTE';
  name: string;
  routeClass: string | null;
  distanceMeters: number;
  sourceUrl: string;
}

export interface SignageScreeningResult {
  erfNumber: string | null;
  parcelId: string | null;
  suburb: string | null;
  address: string | null;
  coordinates: [number, number];
  zoningCode: string | null;
  controlArea: SignageControlArea;
  baseZoneControlArea: SignageControlArea;
  complianceStatus: SignageComplianceStatus;
  prohibitionGates: ProhibitionGateFinding[];
  hasHardProhibition: boolean;
  scenicMatches: SignageScenicMatch[];
  roadFrontage: RoadFrontageEvaluation;
  spacing: SignageSpacingEvaluation;
  ledLightTrespass: LedLightTrespassEvaluation;
  sizingAndYield: SignSizingAndYieldEvaluation;
  heritageProvenance: {
    verdict: HeritageStatusResult['verdict'];
    dataSource: HeritageStatusResult['dataSource'] | 'cct-hpoz-static-seed';
    zoneName: string | null;
    liveFallbackReason: string | null;
  };
  warnings: string[];
  statutoryDisclaimer: string;
  screenedAt: string;
}

export interface CorridorFilterOptions {
  allowedControlAreas?: SignageControlArea[];
  requireArterialOrFreeway?: boolean;
  excludeSanral?: boolean;
  excludeProhibited?: boolean;
  minIntersectionClearanceMeters?: number;
}

export interface RankedCorridorSite {
  rank: number;
  result: SignageScreeningResult;
  qualifies: boolean;
  disqualificationReasons: string[];
  rankingScore: number;
}

// ============================================================================
// COORDINATE GUARDRAIL HELPER
// ============================================================================

export function assertValidSignageCoordinates(
  lngLat: readonly [number, number],
): asserts lngLat is [number, number] {
  assertValidLngLat(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    order: 'null-first',
    requireTuple: true,
    messages: {
      invalidTuple: () => 'Coordinates must be a valid WGS84 [longitude, latitude] tuple.',
      nullIsland: () => 'Null-Island guardrail: refusing outdoor advertising check at [0, 0].',
      nonFinite: () => 'Coordinates must contain finite numeric longitude and latitude.',
      outOfBounds: (lng, lat) =>
        `Coordinates [${lng}, ${lat}] fall outside WGS84 EPSG:4326 bounds.`,
    },
  });
}

// ============================================================================
// CANONICAL AREA OF CONTROL CLASSIFICATION (COCT OUTDOOR ADVERTISING BY-LAW)
// ============================================================================

const MAXIMUM_CONTROL_ZONES = new Set([
  'OS1',
  'OS2',
  'OS3',
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'AG',
  'RU',
  'CO1',
  'CO2',
]);

const PARTIAL_CONTROL_ZONES = new Set([
  'LB1',
  'LB2',
  'MU1',
  'MU2',
  'MU3',
  'GB1',
  'GB2',
  'GB3',
  'GB4',
  'TR1',
  'TR2',
  'UT',
]);

const MINIMUM_CONTROL_ZONES = new Set([
  'GI1',
  'GI2',
  'RI',
  'GB5',
  'GB6',
  'GB7',
]);

const EXTENDED_ZONE_LABELS: Record<string, { name: string; category: DmsZoneCategory }> = {
  AG: { name: 'Agricultural', category: 'AGRICULTURAL' },
  RU: { name: 'Rural', category: 'AGRICULTURAL' },
  TR1: { name: 'Transport 1: Transport Use', category: 'OTHER' },
  TR2: { name: 'Transport 2: Public Road and Public Parking', category: 'OTHER' },
  UT: { name: 'Utility', category: 'OTHER' },
};

function resolveExtendedDmsZoneAlias(rawUpper: string): string | null {
  if (/\bAG\b|\bAGRICULTUR(AL|E)\b/.test(rawUpper)) return 'AG';
  if (/\bRU\b|\bRURAL\b/.test(rawUpper)) return 'RU';
  if (/\bTR\s*-?\s*1\b|\bTRANSPORT\s+1\b/.test(rawUpper)) return 'TR1';
  if (/\bTR\s*-?\s*2\b|\bTRANSPORT\s+2\b/.test(rawUpper)) return 'TR2';
  if (/\bUT\b|\bUTILITY\b/.test(rawUpper)) return 'UT';
  return null;
}

/**
 * Maps a City of Cape Town DMS 2015 base zone code (validated against
 * data/statutory/coct-dms-2015.json via dmsScheduleRepository) to its base
 * Area of Control under the City of Cape Town Outdoor Advertising and Signage By-law
 * (Schedule 1). Fails closed to UNKNOWN_COVERAGE when zoning is missing or unrecognized.
 */
export function classifyBaseZoneControlArea(zoningRaw: string | null | undefined): {
  normalizedCode: string | null;
  zoneName: string | null;
  zoneCategory: DmsZoneCategory | null;
  controlArea: SignageControlArea;
  statutoryBasis: string;
} {
  const raw = typeof zoningRaw === 'string' ? zoningRaw.trim() : '';
  if (!raw) {
    return {
      normalizedCode: null,
      zoneName: null,
      zoneCategory: null,
      controlArea: 'UNKNOWN_COVERAGE',
      statutoryBasis: 'Base zoning missing — fail-closed to UNKNOWN_COVERAGE.',
    };
  }

  const upper = raw.toUpperCase();
  const normalized = normalizeDmsZoningCode(raw, { defaultToSr1: false });
  if (normalized === 'UNKNOWN') {
    return {
      normalizedCode: null,
      zoneName: null,
      zoneCategory: null,
      controlArea: 'UNKNOWN_COVERAGE',
      statutoryBasis: `Unrecognized base zoning "${raw}" — fail-closed to UNKNOWN_COVERAGE.`,
    };
  }

  const scheduleRules = dmsScheduleRepository.getZoneRules(normalized);
  const extendedAlias = scheduleRules ? null : resolveExtendedDmsZoneAlias(upper);
  const code = scheduleRules?.code ?? extendedAlias ?? normalized;
  const extendedMeta = EXTENDED_ZONE_LABELS[code];
  const zoneName = scheduleRules?.name ?? extendedMeta?.name ?? null;
  const zoneCategory = scheduleRules?.category ?? extendedMeta?.category ?? null;

  if (MAXIMUM_CONTROL_ZONES.has(code)) {
    return {
      normalizedCode: code,
      zoneName,
      zoneCategory,
      controlArea: 'MAXIMUM_CONTROL',
      statutoryBasis: `CoCT DMS 2015 ${code} (${zoneName ?? code}) maps to Area of Maximum Control under the CoCT Outdoor Advertising and Signage By-law (Schedule 1).`,
    };
  }
  if (MINIMUM_CONTROL_ZONES.has(code)) {
    return {
      normalizedCode: code,
      zoneName,
      zoneCategory,
      controlArea: 'MINIMUM_CONTROL',
      statutoryBasis: `CoCT DMS 2015 ${code} (${zoneName ?? code}) maps to Area of Minimum Control under the CoCT Outdoor Advertising and Signage By-law (Schedule 1).`,
    };
  }
  if (PARTIAL_CONTROL_ZONES.has(code)) {
    return {
      normalizedCode: code,
      zoneName,
      zoneCategory,
      controlArea: 'PARTIAL_CONTROL',
      statutoryBasis: `CoCT DMS 2015 ${code} (${zoneName ?? code}) maps to Area of Partial Control under the CoCT Outdoor Advertising and Signage By-law (Schedule 1).`,
    };
  }

  return {
    normalizedCode: null,
    zoneName: null,
    zoneCategory: null,
    controlArea: 'UNKNOWN_COVERAGE',
    statutoryBasis: `CoCT DMS zone "${raw}" has no explicit signage control schedule mapping — fail-closed to UNKNOWN_COVERAGE.`,
  };
}

// ============================================================================
// COASTAL SETBACK & 100M HIGH-WATER MARK PROHIBITION CHECK
// ============================================================================

export interface CoastalHazardOverlapMatch {
  hazardId: string;
  reach: string;
  gazetteRef: string;
  regulatoryNotice: string;
}

export function evaluateCoastalOverlapDetails(
  lngLat: readonly [number, number],
): {
  triggered: boolean;
  matchedHazards: CoastalHazardOverlapMatch[];
  nearestDistanceMeters: number | null;
  nearestName: string;
  nearestGazette: string;
} {
  assertValidSignageCoordinates(lngLat);
  const evalPt = point([lngLat[0], lngLat[1]]);

  const coastalFeatures = COCT_ENVIRONMENTAL_HAZARDS.features.filter(
    (f) =>
      f.properties.category === 'COASTAL_SETBACK' ||
      f.properties.category === 'HIGH_WATER_MARK',
  );

  const matchedHazards: CoastalHazardOverlapMatch[] = [];
  let minDist = Infinity;
  let nearestName = '';
  let nearestGazette = '';

  for (const f of coastalFeatures) {
    const poly = polygon(f.geometry.coordinates);
    if (booleanPointInPolygon(evalPt, poly)) {
      matchedHazards.push({
        hazardId: f.properties.hazardId,
        reach: f.properties.watercourseOrReach,
        gazetteRef: f.properties.gazetteRef,
        regulatoryNotice: f.properties.regulatoryNotice,
      });
      minDist = 0;
      if (!nearestName) {
        nearestName = f.properties.watercourseOrReach;
        nearestGazette = f.properties.gazetteRef;
      }
      continue;
    }

    const d = pointToPolygonDistance(evalPt, poly, { units: 'meters' });
    if (d < minDist) {
      minDist = d;
      nearestName = f.properties.watercourseOrReach;
      nearestGazette = f.properties.gazetteRef;
    }
  }

  return {
    triggered: matchedHazards.length > 0,
    matchedHazards,
    nearestDistanceMeters: Number.isFinite(minDist) ? Math.round(minDist) : null,
    nearestName,
    nearestGazette,
  };
}

export function evaluateCoastalProhibition(
  lngLat: readonly [number, number],
): ProhibitionGateFinding {
  const details = evaluateCoastalOverlapDetails(lngLat);

  if (details.triggered) {
    const primary = details.matchedHazards[0];
    return {
      gateId: 'COASTAL_SETBACK',
      triggered: true,
      status: 'TRIGGERED',
      severity: 'HARD_PROHIBITION',
      title: `Coastal Protection Overlap: ${primary.reach}`,
      detail: `Parcel lies inside promulgated coastal setback / 100m High-Water Mark zone (${primary.reach}). Third-party billboards and illuminated signs are prohibited in coastal Areas of Maximum Control.`,
      statutoryBasis: `${primary.gazetteRef}; CoCT Outdoor Advertising and Signage By-law`,
      distanceMeters: 0,
      provenance: 'coct-environmental-hazards-promulgated',
    };
  }

  const rounded = details.nearestDistanceMeters;
  if (rounded !== null && rounded <= COASTAL_REVIEW_BUFFER_METERS) {
    return {
      gateId: 'COASTAL_SETBACK',
      triggered: true,
      status: 'TRIGGERED',
      severity: 'REVIEW_REQUIRED',
      title: `Within ${COASTAL_REVIEW_BUFFER_METERS}m of Coastal Protection Zone (${rounded}m)`,
      detail: `Parcel is ${rounded}m from ${details.nearestName}. Coastal visual-impact and Area of Maximum Control review applies.`,
      statutoryBasis: `${details.nearestGazette}; CoCT Outdoor Advertising and Signage By-law`,
      distanceMeters: rounded,
      provenance: 'coct-environmental-hazards-promulgated',
    };
  }

  return {
    gateId: 'COASTAL_SETBACK',
    triggered: false,
    status: 'CLEAR',
    severity: 'INFO',
    title: 'Outside Mapped Coastal Setback / 100m HWM Zones',
    detail:
      rounded !== null
        ? `Nearest promulgated coastal protection reach (${details.nearestName}) is ${rounded}m away.`
        : 'Outside promulgated coastal setback reaches.',
    statutoryBasis: 'CoCT Coastal Management By-Law 2020; NEM:ICMA Act 24 of 2008',
    distanceMeters: rounded,
    provenance: 'coct-environmental-hazards-promulgated',
  };
}

// ============================================================================
// GEOMETRY DISTANCE HELPERS
// ============================================================================

function distanceToLineMeters(
  evalPt: ReturnType<typeof point>,
  geom: LineString | MultiLineString,
): number {
  if (geom.type === 'LineString') {
    if (geom.coordinates.length < 2) return Infinity;
    return pointToLineDistance(evalPt, lineString(geom.coordinates), { units: 'meters' });
  }
  let min = Infinity;
  for (const coords of geom.coordinates) {
    if (coords.length < 2) continue;
    const d = pointToLineDistance(evalPt, lineString(coords), { units: 'meters' });
    if (d < min) min = d;
  }
  return min;
}

function distanceToPolygonMeters(
  evalPt: ReturnType<typeof point>,
  geom: Polygon | MultiPolygon,
): number {
  if (geom.type === 'Polygon') {
    const poly = polygon(geom.coordinates);
    if (booleanPointInPolygon(evalPt, poly)) return 0;
    return pointToPolygonDistance(evalPt, poly, { units: 'meters' });
  }
  const mPoly = multiPolygon(geom.coordinates);
  if (booleanPointInPolygon(evalPt, mPoly)) return 0;
  let min = Infinity;
  for (const rings of geom.coordinates) {
    const d = pointToPolygonDistance(evalPt, polygon(rings), { units: 'meters' });
    if (d < min) min = d;
  }
  return min;
}

function computeBearingDegrees(
  fromLngLat: readonly [number, number],
  toLngLat: readonly [number, number],
): number {
  const lat1 = (fromLngLat[1] * Math.PI) / 180;
  const lat2 = (toLngLat[1] * Math.PI) / 180;
  const dLng = ((toLngLat[0] - fromLngLat[0]) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

function angularDifferenceDegrees(a: number, b: number): number {
  const diff = Math.abs(((a % 360) + 360) % 360 - (((b % 360) + 360) % 360));
  return diff > 180 ? 360 - diff : diff;
}

function extractPolygonRepresentativePoint(geom: Polygon | MultiPolygon): [number, number] | null {
  const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0]?.[0];
  if (!ring || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pos of ring) {
    if (Array.isArray(pos) && pos.length >= 2 && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
      sumLng += pos[0];
      sumLat += pos[1];
      count += 1;
    }
  }
  if (count === 0) return null;
  return [sumLng / count, sumLat / count];
}

// ============================================================================
// INTERSECTION CLEARANCE & SIGN-TO-SIGN SPACING BUFFERS (TURF.JS)
// ============================================================================

/**
 * Computes intersection clearance and sign-to-sign spacing buffers using Turf.js
 * with strict WGS84 EPSG:4326 and Null-Island guardrails.
 */
export function evaluateSignageSpacing(input: SignageSpacingInput): SignageSpacingEvaluation {
  assertValidSignageCoordinates(input.coordinates);
  const centerPt = point([input.coordinates[0], input.coordinates[1]]);

  // Gather candidate intersection points (explicitly passed or derived from road endpoints shared by >=2 segments)
  const candidateIntersections: Array<readonly [number, number]> = [];
  if (input.nearbyIntersections && input.nearbyIntersections.length > 0) {
    for (const pt of input.nearbyIntersections) {
      assertValidSignageCoordinates(pt);
      candidateIntersections.push(pt);
    }
  } else if (input.roadSegments && input.roadSegments.length > 1) {
    const endpointCounts = new Map<string, { coord: [number, number]; count: number }>();
    const addEndpoint = (coord: number[]) => {
      if (coord.length < 2) return;
      const key = `${coord[0].toFixed(4)},${coord[1].toFixed(4)}`;
      const existing = endpointCounts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        endpointCounts.set(key, { coord: [coord[0], coord[1]], count: 1 });
      }
    };
    for (const seg of input.roadSegments) {
      if (!seg.geometry) continue;
      const lines =
        seg.geometry.type === 'LineString'
          ? [seg.geometry.coordinates]
          : seg.geometry.coordinates;
      for (const coords of lines) {
        if (coords.length >= 2) {
          addEndpoint(coords[0]);
          addEndpoint(coords[coords.length - 1]);
        }
      }
    }
    for (const entry of endpointCounts.values()) {
      if (entry.count >= 2) {
        candidateIntersections.push(entry.coord);
      }
    }
  }

  let nearestIntersectionDistanceMeters: number | null = null;
  for (const ipt of candidateIntersections) {
    const d = Math.round(distance(centerPt, point([ipt[0], ipt[1]]), { units: 'meters' }));
    if (nearestIntersectionDistanceMeters === null || d < nearestIntersectionDistanceMeters) {
      nearestIntersectionDistanceMeters = d;
    }
  }

  let nearestExistingSignDistanceMeters: number | null = null;
  if (input.existingSigns && input.existingSigns.length > 0) {
    for (const spt of input.existingSigns) {
      assertValidSignageCoordinates(spt);
      const d = Math.round(distance(centerPt, point([spt[0], spt[1]]), { units: 'meters' }));
      if (nearestExistingSignDistanceMeters === null || d < nearestExistingSignDistanceMeters) {
        nearestExistingSignDistanceMeters = d;
      }
    }
  }

  const hasVerifiedSpeedLimit =
    typeof input.speedLimitKmh === 'number' &&
    Number.isFinite(input.speedLimitKmh) &&
    input.speedLimitKmh > 0;

  if (!hasVerifiedSpeedLimit) {
    const summaryParts = [
      'Road speed limit unavailable (UNKNOWN_COVERAGE): intersection clearance and sign-to-sign spacing thresholds cannot be verified without a verified road speed limit (no 60 km/h default assumed).',
    ];
    if (nearestIntersectionDistanceMeters !== null) {
      summaryParts.push(`Nearest intersection is ${nearestIntersectionDistanceMeters}m away.`);
    }
    if (nearestExistingSignDistanceMeters !== null) {
      summaryParts.push(`Nearest existing sign is ${nearestExistingSignDistanceMeters}m away.`);
    }

    return {
      intersectionRequiredClearanceMeters: null,
      nearestIntersectionDistanceMeters,
      intersectionViolation: null,
      intersectionBufferPolygon: null,
      signSpacingRequiredMeters: null,
      nearestExistingSignDistanceMeters,
      signSpacingViolation: null,
      signSpacingBufferPolygon: null,
      status: 'UNKNOWN_COVERAGE',
      summary: summaryParts.join(' '),
    };
  }

  const speed = input.speedLimitKmh as number;
  const intersectionRequiredClearanceMeters =
    speed >= 100 ? 120 : speed >= 80 ? 100 : 50;
  const signSpacingRequiredMeters =
    speed >= 80 || input.controlArea === 'PARTIAL_CONTROL' ? 250 : 120;

  const intersectionBufferPolygon = buffer(centerPt, intersectionRequiredClearanceMeters, {
    units: 'meters',
  });
  const signSpacingBufferPolygon = buffer(centerPt, signSpacingRequiredMeters, {
    units: 'meters',
  });

  if (!intersectionBufferPolygon || !signSpacingBufferPolygon) {
    throw new Error('Turf buffer returned null for validated signage coordinates.');
  }

  const intersectionViolation =
    nearestIntersectionDistanceMeters !== null
      ? nearestIntersectionDistanceMeters < intersectionRequiredClearanceMeters
      : null;
  const signSpacingViolation =
    nearestExistingSignDistanceMeters !== null
      ? nearestExistingSignDistanceMeters < signSpacingRequiredMeters
      : null;

  let status: 'CLEAR' | 'VIOLATION' | 'UNKNOWN_COVERAGE';
  if (intersectionViolation === true || signSpacingViolation === true) {
    status = 'VIOLATION';
  } else if (intersectionViolation === null && signSpacingViolation === null) {
    status = 'UNKNOWN_COVERAGE';
  } else {
    status = 'CLEAR';
  }

  const parts: string[] = [];
  if (nearestIntersectionDistanceMeters !== null) {
    parts.push(
      intersectionViolation
        ? `Intersection clearance violation: nearest intersection is ${nearestIntersectionDistanceMeters}m away (minimum ${intersectionRequiredClearanceMeters}m required).`
        : `Intersection clearance satisfied: nearest intersection is ${nearestIntersectionDistanceMeters}m away (minimum ${intersectionRequiredClearanceMeters}m).`,
    );
  } else {
    parts.push(
      `Intersection clearance unverified (no nearby intersection nodes resolved; minimum ${intersectionRequiredClearanceMeters}m applies).`,
    );
  }

  if (nearestExistingSignDistanceMeters !== null) {
    parts.push(
      signSpacingViolation
        ? `Sign-to-sign spacing violation: nearest existing sign is ${nearestExistingSignDistanceMeters}m away (minimum ${signSpacingRequiredMeters}m required).`
        : `Sign-to-sign spacing satisfied: nearest existing sign is ${nearestExistingSignDistanceMeters}m away (minimum ${signSpacingRequiredMeters}m).`,
    );
  }

  return {
    intersectionRequiredClearanceMeters,
    nearestIntersectionDistanceMeters,
    intersectionViolation,
    intersectionBufferPolygon,
    signSpacingRequiredMeters,
    nearestExistingSignDistanceMeters,
    signSpacingViolation,
    signSpacingBufferPolygon,
    status,
    summary: parts.join(' '),
  };
}

// ============================================================================
// RESIDENTIAL DOOH LED LIGHT-TRESPASS SETBACK EVALUATION
// ============================================================================

export const LED_HARD_SETBACK_METERS = 50;
export const LED_SIGHTLINE_REVIEW_METERS = 100;
const SIGHTLINE_HALF_ANGLE_DEGREES = 60;

/**
 * Evaluates residential DOOH LED light-trespass setbacks by checking exact
 * distance in meters and sightline azimuth proximity to nearby Single Residential
 * (SR1/SR2) and General Residential (GR1-GR6) parcels.
 */
export function evaluateLedLightTrespass(
  input: LedLightTrespassInput,
): LedLightTrespassEvaluation {
  assertValidSignageCoordinates(input.coordinates);

  if (input.residentialCoverageStatus === 'UNKNOWN_COVERAGE') {
    return {
      status: 'UNKNOWN_COVERAGE',
      hardSetbackMeters: LED_HARD_SETBACK_METERS,
      sightlineReviewMeters: LED_SIGHTLINE_REVIEW_METERS,
      nearestResidentialDistanceMeters: null,
      nearestResidentialZoneCode: null,
      nearestResidentialBearingDegrees: null,
      withinDirectSightlineCone: null,
      affectedResidentialCount: 0,
      summary:
        'Nearby residential zoning coverage unavailable (UNKNOWN_COVERAGE). Digital LED light-trespass compliance cannot be verified — fail-closed.',
    };
  }

  const isIlluminated = input.isIlluminatedLed !== false;
  const evalPt = point([input.coordinates[0], input.coordinates[1]]);
  let minDistance = Infinity;
  let nearestZone: ResidentialParcelZoneFeature | null = null;
  let nearestRepPoint: [number, number] | null = null;
  let affectedCount = 0;

  for (const rz of input.residentialZones) {
    if (!rz.geometry) continue;
    const d = distanceToPolygonMeters(evalPt, rz.geometry);
    if (!Number.isFinite(d)) continue;
    if (d <= LED_SIGHTLINE_REVIEW_METERS) {
      affectedCount += 1;
    }
    if (d < minDistance) {
      minDistance = d;
      nearestZone = rz;
      nearestRepPoint = extractPolygonRepresentativePoint(rz.geometry);
    }
  }

  if (!nearestZone || !Number.isFinite(minDistance)) {
    return {
      status: 'CLEAR',
      hardSetbackMeters: LED_HARD_SETBACK_METERS,
      sightlineReviewMeters: LED_SIGHTLINE_REVIEW_METERS,
      nearestResidentialDistanceMeters: null,
      nearestResidentialZoneCode: null,
      nearestResidentialBearingDegrees: null,
      withinDirectSightlineCone: false,
      affectedResidentialCount: 0,
      summary: `No Single Residential (SR1/SR2) or General Residential (GR1-GR6) parcels detected within the bounded ${LED_SIGHTLINE_REVIEW_METERS}m light-trespass screening radius.`,
    };
  }

  const roundedDist = Math.round(minDistance);
  const bearing = nearestRepPoint
    ? Math.round(computeBearingDegrees(input.coordinates, nearestRepPoint))
    : null;
  const withinSightline =
    bearing !== null &&
    typeof input.signAzimuthDegrees === 'number' &&
    Number.isFinite(input.signAzimuthDegrees)
      ? angularDifferenceDegrees(input.signAzimuthDegrees, bearing) <=
        SIGHTLINE_HALF_ANGLE_DEGREES
      : null;

  if (isIlluminated && roundedDist < LED_HARD_SETBACK_METERS) {
    return {
      status: 'VIOLATION',
      hardSetbackMeters: LED_HARD_SETBACK_METERS,
      sightlineReviewMeters: LED_SIGHTLINE_REVIEW_METERS,
      nearestResidentialDistanceMeters: roundedDist,
      nearestResidentialZoneCode: nearestZone.zoningCode,
      nearestResidentialBearingDegrees: bearing,
      withinDirectSightlineCone: withinSightline,
      affectedResidentialCount: affectedCount,
      summary: `DOOH LED light-trespass violation: ${nearestZone.zoningCode} residential parcel is ${roundedDist}m away (below mandatory ${LED_HARD_SETBACK_METERS}m residential LED setback).`,
    };
  }

  if (
    isIlluminated &&
    roundedDist <= LED_SIGHTLINE_REVIEW_METERS &&
    withinSightline !== false
  ) {
    return {
      status: 'REVIEW_REQUIRED',
      hardSetbackMeters: LED_HARD_SETBACK_METERS,
      sightlineReviewMeters: LED_SIGHTLINE_REVIEW_METERS,
      nearestResidentialDistanceMeters: roundedDist,
      nearestResidentialZoneCode: nearestZone.zoningCode,
      nearestResidentialBearingDegrees: bearing,
      withinDirectSightlineCone: withinSightline,
      affectedResidentialCount: affectedCount,
      summary: `LED sightline mitigation review required: ${nearestZone.zoningCode} residential parcel is ${roundedDist}m away${bearing !== null ? ` (bearing ${bearing} deg)` : ''}. Night-time luminance dimming (<= 300 cd/m²) and louvre baffling required.`,
    };
  }

  return {
    status: 'CLEAR',
    hardSetbackMeters: LED_HARD_SETBACK_METERS,
    sightlineReviewMeters: LED_SIGHTLINE_REVIEW_METERS,
    nearestResidentialDistanceMeters: roundedDist,
    nearestResidentialZoneCode: nearestZone.zoningCode,
    nearestResidentialBearingDegrees: bearing,
    withinDirectSightlineCone: withinSightline,
    affectedResidentialCount: affectedCount,
    summary: `Residential LED light-trespass check clear: nearest ${nearestZone.zoningCode} parcel is ${roundedDist}m away${withinSightline === false ? ' and outside the sign face sightline cone' : ''}.`,
  };
}

// ============================================================================
// ROOFTOP & FACADE SIGN-AREA SIZING + FAIL-CLOSED LEASE YIELD
// ============================================================================

/**
 * Estimates maximum rooftop, facade, and freestanding sign area using permissible
 * wall-plate and roof heights from ZoningEnvelopeMassingService and Area of Control
 * schedules. Computes indicative lease yield strictly from explicit operator
 * rate-card inputs (returns null + warning when rate inputs are missing).
 */
export function estimateSignSizingAndYield(
  input: SignSizingAndYieldInput,
): SignSizingAndYieldEvaluation {
  const exactParams = input.zoningCode ? findExactDmsZoningParams(input.zoningCode) : null;

  if (!exactParams) {
    return {
      envelopeStatus: 'DATA_NOT_RELEASED',
      zoningCode: input.zoningCode ? input.zoningCode.trim().toUpperCase() : null,
      wallPlateHeightMeters: null,
      roofHeightMeters: null,
      maxRooftopSignAreaM2: null,
      maxFacadeSignAreaM2: null,
      maxFreestandingSignAreaM2: null,
      recommendedFormatAreaM2: null,
      heightEnvelopeBasis:
        'DATA_NOT_RELEASED: Permissible wall-plate and roof heights could not be resolved from CoCT DMS 2015 zoning schedule.',
      leaseYieldStatus: 'DATA_NOT_RELEASED',
      estimatedMonthlyLeaseYieldZar: null,
      estimatedAnnualLeaseYieldZar: null,
      missingRateCardWarning:
        'Lease yield withheld (DATA_NOT_RELEASED): valid base zoning height envelope and explicit operator rate-card inputs are required.',
    };
  }

  const wallPlateHeightMeters = exactParams.maxPermissibleHeightMeters;
  const roofHeightMeters = exactParams.maxPermissibleHeightRoofMeters;

  // Fail closed when both explicit frontage width and verified parcel extent are absent (no 18m default)
  const hasExplicitFrontage =
    typeof input.frontageWidthMeters === 'number' &&
    Number.isFinite(input.frontageWidthMeters) &&
    input.frontageWidthMeters > 0;
  const hasParcelExtent =
    typeof input.parcelAreaM2 === 'number' &&
    Number.isFinite(input.parcelAreaM2) &&
    input.parcelAreaM2 > 0;

  if (!hasExplicitFrontage && !hasParcelExtent) {
    return {
      envelopeStatus: 'DATA_NOT_RELEASED',
      zoningCode: exactParams.code,
      wallPlateHeightMeters,
      roofHeightMeters,
      maxRooftopSignAreaM2: null,
      maxFacadeSignAreaM2: null,
      maxFreestandingSignAreaM2: null,
      recommendedFormatAreaM2: null,
      heightEnvelopeBasis: `DATA_NOT_RELEASED: CoCT DMS 2015 ${exactParams.code} height envelope resolved (wall-plate ${wallPlateHeightMeters}m, roof ${roofHeightMeters}m), but both street frontage width and parcel extent are absent. Sign-area caps and lease yields are withheld (no 18m default assumed).`,
      leaseYieldStatus: 'DATA_NOT_RELEASED',
      estimatedMonthlyLeaseYieldZar: null,
      estimatedAnnualLeaseYieldZar: null,
      missingRateCardWarning:
        'Sign-area caps and lease yield withheld (DATA_NOT_RELEASED): explicit street frontage width or verified parcel extent is required.',
    };
  }

  const frontageWidth = hasExplicitFrontage
    ? (input.frontageWidthMeters as number)
    : Math.max(8, Math.min(60, Math.sqrt(input.parcelAreaM2 as number)));

  // CoCT Outdoor Advertising By-law indicative format caps by Area of Control
  let maxRooftopSignAreaM2: number | null;
  let maxFacadeSignAreaM2: number | null;
  let maxFreestandingSignAreaM2: number | null;

  if (input.controlArea === 'UNKNOWN_COVERAGE') {
    maxRooftopSignAreaM2 = null;
    maxFacadeSignAreaM2 = null;
    maxFreestandingSignAreaM2 = null;
  } else if (input.controlArea === 'MAXIMUM_CONTROL') {
    // Third-party billboards and roof signs prohibited in Maximum Control; small locality-bound facade only
    maxRooftopSignAreaM2 = 0;
    maxFacadeSignAreaM2 = Number(Math.min(6, frontageWidth * 0.3).toFixed(1));
    maxFreestandingSignAreaM2 = 0;
  } else if (input.controlArea === 'PARTIAL_CONTROL') {
    // Rooftop capped by building height band (up to 36m² if wall plate >= 15m)
    const rooftopHeightCap = wallPlateHeightMeters >= 25 ? 36 : wallPlateHeightMeters >= 15 ? 18 : 12;
    maxRooftopSignAreaM2 = Number(
      Math.min(rooftopHeightCap, frontageWidth * Math.min(3.0, roofHeightMeters * 0.15)).toFixed(1),
    );
    // Facade sign capped at 20% of street-facing wall elevation up to 54m²
    const elevationArea = frontageWidth * wallPlateHeightMeters;
    maxFacadeSignAreaM2 = Number(Math.min(54, elevationArea * 0.2).toFixed(1));
    maxFreestandingSignAreaM2 = 18;
  } else {
    // MINIMUM_CONTROL: larger formats permitted up to statutory caps (72m² rooftop / 81m² facade / 81m² freestanding)
    const rooftopHeightCap = wallPlateHeightMeters >= 25 ? 72 : wallPlateHeightMeters >= 15 ? 54 : 36;
    maxRooftopSignAreaM2 = Number(
      Math.min(rooftopHeightCap, frontageWidth * Math.min(4.5, roofHeightMeters * 0.2)).toFixed(1),
    );
    const elevationArea = frontageWidth * wallPlateHeightMeters;
    maxFacadeSignAreaM2 = Number(Math.min(81, elevationArea * 0.25).toFixed(1));
    maxFreestandingSignAreaM2 = 81;
  }

  const format = input.signFormat ?? 'rooftop_dooh';
  const recommendedFormatAreaM2 =
    format === 'rooftop_dooh'
      ? maxRooftopSignAreaM2
      : format === 'facade_led'
        ? maxFacadeSignAreaM2
        : maxFreestandingSignAreaM2;

  const frontageBasisLabel = hasExplicitFrontage
    ? `explicit frontage ${frontageWidth.toFixed(1)}m`
    : `derived frontage ${frontageWidth.toFixed(1)}m from parcel extent`;
  const heightEnvelopeBasis = `CoCT DMS 2015 ${exactParams.code}: wall-plate ${wallPlateHeightMeters}m, roof ${roofHeightMeters}m (${frontageBasisLabel}).`;

  // Fail-closed lease yield: ONLY compute when explicit operator rate card inputs are provided
  const rate = input.rateCard?.ratePerSqmMonthlyZar;
  const occ = input.rateCard?.occupancyRatePct;
  const revShare = input.rateCard?.landlordRevenueSharePct ?? 100;

  const hasValidRate = typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
  const hasValidOcc = typeof occ === 'number' && Number.isFinite(occ) && occ > 0 && occ <= 100;
  const hasValidShare =
    typeof revShare === 'number' && Number.isFinite(revShare) && revShare > 0 && revShare <= 100;

  if (
    !hasValidRate ||
    !hasValidOcc ||
    !hasValidShare ||
    recommendedFormatAreaM2 === null
  ) {
    return {
      envelopeStatus: 'RESOLVED',
      zoningCode: exactParams.code,
      wallPlateHeightMeters,
      roofHeightMeters,
      maxRooftopSignAreaM2,
      maxFacadeSignAreaM2,
      maxFreestandingSignAreaM2,
      recommendedFormatAreaM2,
      heightEnvelopeBasis,
      leaseYieldStatus: 'DATA_NOT_RELEASED',
      estimatedMonthlyLeaseYieldZar: null,
      estimatedAnnualLeaseYieldZar: null,
      missingRateCardWarning:
        'Operator rate-card inputs (monthly ZAR/m² rate and occupancy %) are required to estimate lease yield. No synthetic yields are generated.',
    };
  }

  const monthly = Math.round(
    recommendedFormatAreaM2 * rate * (occ / 100) * (revShare / 100),
  );
  const annual = monthly * 12;

  return {
    envelopeStatus: 'RESOLVED',
    zoningCode: exactParams.code,
    wallPlateHeightMeters,
    roofHeightMeters,
    maxRooftopSignAreaM2,
    maxFacadeSignAreaM2,
    maxFreestandingSignAreaM2,
    recommendedFormatAreaM2,
    heightEnvelopeBasis,
    leaseYieldStatus: 'CALCULATED',
    estimatedMonthlyLeaseYieldZar: monthly,
    estimatedAnnualLeaseYieldZar: annual,
    missingRateCardWarning: null,
  };
}

// ============================================================================
// END-TO-END SINGLE-PARCEL SCREENING ORCHESTRATOR
// ============================================================================

export class SignageControlAreaService {
  /**
   * Screens a single Cape Town parcel for Outdoor Advertising & DOOH feasibility
   * and statutory compliance under the CoCT Outdoor Advertising and Signage By-law.
   */
  public static async screenParcel(
    input: SignageScreeningInput,
    deps: SignageScreeningDeps = {},
  ): Promise<SignageScreeningResult> {
    assertValidSignageCoordinates(input.coordinates);
    const coords: [number, number] = [input.coordinates[0], input.coordinates[1]];
    const evalPt = point(coords);
    const nowIso = (deps.spatialDeps?.now?.() ?? new Date()).toISOString();
    const warnings: string[] = [];

    // 1. Base zone Area of Control (data/statutory/coct-dms-2015.json)
    const baseZone = classifyBaseZoneControlArea(input.zoningCode);

    // 2. Parallel bounded spatial queries + live HPOZ (with static promulgated fallback)
    const [heritage, roadsRes, scenicRes, parksRes, residentialRes] = await Promise.all([
      deps.prefetched?.heritage
        ? Promise.resolve(deps.prefetched.heritage)
        : evaluateHeritageLive(coords, undefined, deps.hpozDeps),
      deps.prefetched?.roads
        ? Promise.resolve(deps.prefetched.roads)
        : queryBoundedRoadCenterlines(coords, 250, deps.spatialDeps),
      deps.prefetched?.scenic
        ? Promise.resolve(deps.prefetched.scenic)
        : queryBoundedScenicOverlays(coords, 150, deps.spatialDeps),
      deps.prefetched?.parks
        ? Promise.resolve(deps.prefetched.parks)
        : queryBoundedParksOverlay(coords, 75, deps.spatialDeps),
      deps.prefetched?.residential
        ? Promise.resolve(deps.prefetched.residential)
        : queryBoundedNearbyResidentialZones(coords, 150, deps.spatialDeps),
    ]);

    const prohibitionGates: ProhibitionGateFinding[] = [];

    // 3a. Base zone gate
    if (baseZone.controlArea === 'MAXIMUM_CONTROL') {
      prohibitionGates.push({
        gateId: 'BASE_ZONE',
        triggered: true,
        status: 'TRIGGERED',
        severity: 'HARD_PROHIBITION',
        title: `Area of Maximum Control Base Zone (${baseZone.normalizedCode})`,
        detail: `${baseZone.statutoryBasis} Third-party billboards and freestanding DOOH structures are generally prohibited.`,
        statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law, Schedule 1',
        distanceMeters: 0,
        provenance: 'coct-dms-2015',
      });
    } else if (baseZone.controlArea === 'UNKNOWN_COVERAGE') {
      prohibitionGates.push({
        gateId: 'BASE_ZONE',
        triggered: false,
        status: 'UNKNOWN_COVERAGE',
        severity: 'REVIEW_REQUIRED',
        title: 'Base Zoning Unverified (UNKNOWN_COVERAGE)',
        detail: baseZone.statutoryBasis,
        statutoryBasis: 'CoCT DMS 2015',
        distanceMeters: null,
        provenance: 'coct-dms-2015',
      });
      warnings.push(baseZone.statutoryBasis);
    }

    // 3b. HPOZ gate (live ODP_SPLIT_3/3 with static promulgated fallback provenance)
    const heritageDataSource = heritage.dataSource ?? 'cct-hpoz-static-seed';
    const heritageIsStaticFallback = heritageDataSource === 'cct-hpoz-static-seed';
    if (heritageIsStaticFallback) {
      warnings.push(
        heritage.liveFallbackReason
          ? `Live CoCT HPOZ service unavailable (${heritage.liveFallbackReason}); evaluated against static promulgated HPOZ boundaries (cct-hpoz-static-seed).`
          : 'HPOZ evaluated against static promulgated seed boundaries (cct-hpoz-static-seed); live ODP_SPLIT_3/3 verification required.',
      );
    }
    if (heritage.verdict === 'INSIDE_MAPPED_HPOZ') {
      prohibitionGates.push({
        gateId: 'HPOZ',
        triggered: true,
        status: 'TRIGGERED',
        severity: 'HARD_PROHIBITION',
        title: `Heritage Protection Overlay Zone: ${heritage.zoneName ?? 'Mapped HPOZ'}`,
        detail: `Parcel falls inside a promulgated HPOZ (${heritage.proclamationGazette ?? 'CoCT MPBL'}). Escalates site to Area of Maximum Control; third-party billboards and illuminated DOOH signs are prohibited.`,
        statutoryBasis: 'CoCT Outdoor Advertising By-law; NHRA Act 25 of 1999; CoCT MPBL',
        distanceMeters: 0,
        provenance: heritage.dataSource ?? 'cct-hpoz-static-seed',
      });
    } else if (heritage.verdict === 'WITHIN_50M_BUFFER') {
      prohibitionGates.push({
        gateId: 'HPOZ',
        triggered: true,
        status: 'TRIGGERED',
        severity: 'REVIEW_REQUIRED',
        title: `Within 50m HPOZ Buffer: ${heritage.zoneName ?? 'Mapped HPOZ'} (${heritage.distanceMeters}m)`,
        detail: `Parcel lies ${heritage.distanceMeters}m from a promulgated HPOZ boundary. Heritage visual-impact approval is required.`,
        statutoryBasis: 'CoCT Outdoor Advertising By-law; CoCT MPBL',
        distanceMeters: heritage.distanceMeters,
        provenance: heritage.dataSource ?? 'cct-hpoz-static-seed',
      });
    } else if (heritage.verdict === 'UNKNOWN_COVERAGE') {
      prohibitionGates.push({
        gateId: 'HPOZ',
        triggered: false,
        status: 'UNKNOWN_COVERAGE',
        severity: 'REVIEW_REQUIRED',
        title: 'HPOZ Coverage Unavailable (UNKNOWN_COVERAGE)',
        detail: heritage.provenanceNote,
        statutoryBasis: 'CoCT MPBL HPOZ',
        distanceMeters: null,
        provenance: heritage.dataSource ?? 'cct-hpoz-static-seed',
      });
    } else {
      prohibitionGates.push({
        gateId: 'HPOZ',
        triggered: false,
        status: 'CLEAR',
        severity: 'INFO',
        title: 'Outside Mapped HPOZ Precincts',
        detail: `Evaluated via ${heritage.dataSource ?? 'cct-hpoz-static-seed'}. General NHRA Section 34 (60-year structure) still applies.`,
        statutoryBasis: 'CoCT MPBL; NHRA Section 34',
        distanceMeters: heritage.distanceMeters >= 0 ? heritage.distanceMeters : null,
        provenance: heritage.dataSource ?? 'cct-hpoz-static-seed',
      });
    }

    // 3c. Coastal setback & 100m HWM gate
    const coastalGate = evaluateCoastalProhibition(coords);
    prohibitionGates.push(coastalGate);

    // 3d. Scenic Drives (ODP_SPLIT_12/34) & Scenic Routes (ODP_SPLIT_6/5) gate
    let scenicOverlapTriggered = false;
    const scenicMatches: SignageScenicMatch[] = [];
    if (scenicRes.status === 'UNKNOWN_COVERAGE') {
      prohibitionGates.push({
        gateId: 'SCENIC_DRIVE',
        triggered: false,
        status: 'UNKNOWN_COVERAGE',
        severity: 'REVIEW_REQUIRED',
        title: 'Scenic Drives & Routes Unavailable (UNKNOWN_COVERAGE)',
        detail: `Upstream scenic drive/route query failed (${scenicRes.failureReason ?? 'timeout'}). Cannot confirm scenic corridor clearance — fail-closed.`,
        statutoryBasis: 'CoCT Outdoor Advertising By-law (Scenic Drives)',
        distanceMeters: null,
        provenance: scenicRes.endpointUrl,
      });
      warnings.push(
        `Scenic Drives / Scenic Routes layer unavailable (${scenicRes.failureReason ?? 'upstream error'}).`,
      );
    } else {
      let nearestScenicDist = Infinity;
      let nearestScenic: ScenicOverlayFeature | null = null;
      let nearestDrive: { feature: ScenicOverlayFeature; distanceMeters: number } | null = null;
      let nearestRoute: { feature: ScenicOverlayFeature; distanceMeters: number } | null = null;

      for (const sf of scenicRes.records) {
        if (!sf.geometry) continue;
        const d =
          sf.geometry.type === 'LineString' || sf.geometry.type === 'MultiLineString'
            ? distanceToLineMeters(evalPt, sf.geometry)
            : distanceToPolygonMeters(evalPt, sf.geometry);
        if (!Number.isFinite(d)) continue;

        if (d < nearestScenicDist) {
          nearestScenicDist = d;
          nearestScenic = sf;
        }

        if (d <= SCENIC_DRIVE_PROHIBITION_BUFFER_METERS) {
          const rounded = Math.round(d);
          scenicMatches.push({
            category: sf.category,
            name: sf.name,
            routeClass: sf.routeClass,
            distanceMeters: rounded,
            sourceUrl: sf.sourceUrl,
          });
          if (
            sf.category === 'SCENIC_DRIVE' &&
            (!nearestDrive || d < nearestDrive.distanceMeters)
          ) {
            nearestDrive = { feature: sf, distanceMeters: d };
          }
          if (
            sf.category === 'SCENIC_ROUTE' &&
            (!nearestRoute || d < nearestRoute.distanceMeters)
          ) {
            nearestRoute = { feature: sf, distanceMeters: d };
          }
        }
      }

      scenicMatches.sort((a, b) => a.distanceMeters - b.distanceMeters);

      if (nearestDrive) {
        scenicOverlapTriggered = true;
        const rounded = Math.round(nearestDrive.distanceMeters);
        prohibitionGates.push({
          gateId: 'SCENIC_DRIVE',
          triggered: true,
          status: 'TRIGGERED',
          severity: 'HARD_PROHIBITION',
          title: `Scenic Drive Prohibition: ${nearestDrive.feature.name} (${rounded}m)`,
          detail: `Parcel is within ${rounded}m (<= ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m buffer) of promulgated ${nearestDrive.feature.name} (${nearestDrive.feature.routeClass ?? 'Scenic Drive'}). Escalates site to Area of Maximum Control; third-party billboards are prohibited.`,
          statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law (Scenic Drives & Routes)',
          distanceMeters: rounded,
          provenance: nearestDrive.feature.sourceUrl,
        });
      }

      if (nearestRoute) {
        scenicOverlapTriggered = true;
        const rounded = Math.round(nearestRoute.distanceMeters);
        prohibitionGates.push({
          gateId: 'SCENIC_ROUTE',
          triggered: true,
          status: 'TRIGGERED',
          severity: 'HARD_PROHIBITION',
          title: `Scenic Route Prohibition: ${nearestRoute.feature.name} (${rounded}m)`,
          detail: `Parcel is within ${rounded}m (<= ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m buffer) of designated ${nearestRoute.feature.name} (${nearestRoute.feature.routeClass ?? 'Scenic Route'}). Escalates site to Area of Maximum Control; third-party billboards are prohibited.`,
          statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law (Scenic Drives & Routes)',
          distanceMeters: rounded,
          provenance: nearestRoute.feature.sourceUrl,
        });
      }

      if (!nearestDrive && !nearestRoute) {
        prohibitionGates.push({
          gateId: 'SCENIC_DRIVE',
          triggered: false,
          status: 'CLEAR',
          severity: 'INFO',
          title: 'Outside Mapped Scenic Drives & Scenic Routes',
          detail:
            nearestScenic && Number.isFinite(nearestScenicDist)
              ? `Nearest scenic corridor (${nearestScenic.name}) is ${Math.round(nearestScenicDist)}m away (outside ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m buffer).`
              : `No Scenic Drives or S1/S2 Scenic Routes within ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m prohibition buffer.`,
          statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law',
          distanceMeters:
            nearestScenic && Number.isFinite(nearestScenicDist)
              ? Math.round(nearestScenicDist)
              : null,
          provenance: scenicRes.endpointUrl,
        });
      }
    }

    // 3e. Parks / Public Open Space gate (ODP_SPLIT_2/3)
    let parkOverlapTriggered = false;
    if (parksRes.status === 'UNKNOWN_COVERAGE') {
      prohibitionGates.push({
        gateId: 'PARK_OPEN_SPACE',
        triggered: false,
        status: 'UNKNOWN_COVERAGE',
        severity: 'REVIEW_REQUIRED',
        title: 'Public Parks Coverage Unavailable (UNKNOWN_COVERAGE)',
        detail: `Upstream parks overlay query failed (${parksRes.failureReason ?? 'timeout'}).`,
        statutoryBasis: 'CoCT Outdoor Advertising By-law (Public Open Space)',
        distanceMeters: null,
        provenance: parksRes.endpointUrl,
      });
      warnings.push(`Parks layer unavailable (${parksRes.failureReason ?? 'upstream error'}).`);
    } else {
      let nearestParkDist = Infinity;
      let nearestPark: ParkOverlayFeature | null = null;
      for (const pf of parksRes.records) {
        if (!pf.geometry) continue;
        const d = distanceToPolygonMeters(evalPt, pf.geometry);
        if (d < nearestParkDist) {
          nearestParkDist = d;
          nearestPark = pf;
        }
      }
      if (
        nearestPark &&
        Number.isFinite(nearestParkDist) &&
        nearestParkDist <= PUBLIC_PARK_PROHIBITION_BUFFER_METERS
      ) {
        parkOverlapTriggered = true;
        const rounded = Math.round(nearestParkDist);
        prohibitionGates.push({
          gateId: 'PARK_OPEN_SPACE',
          triggered: true,
          status: 'TRIGGERED',
          severity: 'HARD_PROHIBITION',
          title: `Public Park / Open Space Overlap: ${nearestPark.name}`,
          detail: `Parcel overlaps or abuts public park ${nearestPark.name} (${rounded}m, <= ${PUBLIC_PARK_PROHIBITION_BUFFER_METERS}m buffer). Escalates site to Area of Maximum Control.`,
          statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law',
          distanceMeters: rounded,
          provenance: parksRes.endpointUrl,
        });
      } else {
        prohibitionGates.push({
          gateId: 'PARK_OPEN_SPACE',
          triggered: false,
          status: 'CLEAR',
          severity: 'INFO',
          title: 'Outside Mapped Public Parks',
          detail:
            nearestPark && Number.isFinite(nearestParkDist)
              ? `Nearest mapped park (${nearestPark.name}) is ${Math.round(nearestParkDist)}m away (outside ${PUBLIC_PARK_PROHIBITION_BUFFER_METERS}m buffer).`
              : `No mapped public parks within ${PUBLIC_PARK_PROHIBITION_BUFFER_METERS}m buffer.`,
          statutoryBasis: 'CoCT Outdoor Advertising and Signage By-law',
          distanceMeters:
            nearestPark && Number.isFinite(nearestParkDist)
              ? Math.round(nearestParkDist)
              : null,
          provenance: parksRes.endpointUrl,
        });
      }
    }

    // 4. Determine effective Area of Control (fail-closed if upstream scenic/parks/baseZone unknown)
    const hasHardProhibition = prohibitionGates.some(
      (g) => g.triggered && g.severity === 'HARD_PROHIBITION',
    );
    const hasUnknownControlCoverage =
      baseZone.controlArea === 'UNKNOWN_COVERAGE' ||
      scenicRes.status === 'UNKNOWN_COVERAGE' ||
      parksRes.status === 'UNKNOWN_COVERAGE' ||
      heritage.verdict === 'UNKNOWN_COVERAGE';

    let controlArea: SignageControlArea;
    if (
      hasHardProhibition ||
      heritage.verdict === 'INSIDE_MAPPED_HPOZ' ||
      coastalGate.severity === 'HARD_PROHIBITION' ||
      scenicOverlapTriggered ||
      parkOverlapTriggered
    ) {
      controlArea = 'MAXIMUM_CONTROL';
    } else if (hasUnknownControlCoverage) {
      controlArea = 'UNKNOWN_COVERAGE';
    } else {
      controlArea = baseZone.controlArea;
    }

    // 5. Road centerline frontage & SANRAL jurisdiction (ODP_SPLIT_6/8)
    let roadFrontage: RoadFrontageEvaluation;
    if (roadsRes.status === 'UNKNOWN_COVERAGE') {
      roadFrontage = {
        status: 'UNKNOWN_COVERAGE',
        sanralJurisdiction: false,
        sanralNotice: null,
        primaryRoadName: null,
        routeNumber: null,
        roadClassCode: null,
        maintenanceAuthority: null,
        ownership: null,
        speedLimitKmh: null,
        isArterialOrFreeway: false,
        distanceToNearestRoadMeters: null,
        segmentsInspected: 0,
        endpointUrl: roadsRes.endpointUrl,
        failureReason: roadsRes.failureReason,
      };
      warnings.push(
        `Road centerline query unavailable (${roadsRes.failureReason ?? 'upstream error'}). SANRAL and arterial frontage could not be verified.`,
      );
    } else {
      let nearestSeg: RoadCenterlineSegment | null = null;
      let minRoadDist = Infinity;
      for (const seg of roadsRes.records) {
        if (!seg.geometry) {
          if (!nearestSeg) nearestSeg = seg;
          continue;
        }
        const d = distanceToLineMeters(evalPt, seg.geometry);
        if (d < minRoadDist) {
          minRoadDist = d;
          nearestSeg = seg;
        }
      }

      const sanralSeg = roadsRes.records.find((s) => s.isSanral) ?? null;
      const arterialSeg = roadsRes.records.find((s) => s.isArterialOrFreeway) ?? null;
      const activeSeg = sanralSeg ?? arterialSeg ?? nearestSeg;
      const sanralJurisdiction = Boolean(sanralSeg);

      roadFrontage = {
        status: 'LIVE',
        sanralJurisdiction,
        sanralNotice: sanralJurisdiction
          ? `SANRAL Statutory Jurisdiction Detected (${sanralSeg?.routeNumber ?? sanralSeg?.streetName ?? 'National Route'} · ${sanralSeg?.maintenanceAuthority ?? sanralSeg?.ownership ?? 'SANRAL'}). Written approval from SANRAL under Section 50 of the SANRAL Act (Act 7 of 1998) is mandatory in addition to City of Cape Town approval.`
          : null,
        primaryRoadName: activeSeg?.streetName ?? null,
        routeNumber: activeSeg?.routeNumber ?? null,
        roadClassCode: activeSeg?.prowClassCode ?? null,
        maintenanceAuthority: activeSeg?.maintenanceAuthority ?? null,
        ownership: activeSeg?.ownership ?? null,
        speedLimitKmh: activeSeg?.speedLimitKmh ?? null,
        isArterialOrFreeway: Boolean(arterialSeg || sanralSeg),
        distanceToNearestRoadMeters: Number.isFinite(minRoadDist)
          ? Math.round(minRoadDist)
          : null,
        segmentsInspected: roadsRes.records.length,
        endpointUrl: roadsRes.endpointUrl,
        failureReason: null,
      };
    }

    // 6. Intersection clearance & sign-to-sign spacing buffers
    const spacing = evaluateSignageSpacing({
      coordinates: coords,
      speedLimitKmh: roadFrontage.speedLimitKmh,
      controlArea,
      nearbyIntersections: input.nearbyIntersections,
      existingSigns: input.existingSigns,
      roadSegments: roadsRes.records,
    });
    if (spacing.status === 'UNKNOWN_COVERAGE') {
      warnings.push(spacing.summary);
    }

    // 7. Residential DOOH LED light-trespass setbacks
    const ledLightTrespass = evaluateLedLightTrespass({
      coordinates: coords,
      signAzimuthDegrees: input.signAzimuthDegrees,
      isIlluminatedLed: input.isIlluminatedLed ?? true,
      residentialZones: residentialRes.records,
      residentialCoverageStatus: residentialRes.status,
    });
    if (ledLightTrespass.status === 'UNKNOWN_COVERAGE') {
      warnings.push(ledLightTrespass.summary);
    }

    // 8. Rooftop & facade sign-area sizing + fail-closed lease yield
    const sizingAndYield = estimateSignSizingAndYield({
      zoningCode: input.zoningCode,
      parcelAreaM2: input.parcelAreaM2,
      controlArea,
      signFormat: input.signFormat,
      frontageWidthMeters: input.frontageWidthMeters,
      rateCard: input.rateCard,
    });
    if (sizingAndYield.missingRateCardWarning) {
      warnings.push(sizingAndYield.missingRateCardWarning);
    }

    // 9. Overall compliance status (strict fail-closed)
    const hasUnknownOverlayGate = prohibitionGates.some(
      (g) => g.status === 'UNKNOWN_COVERAGE',
    );
    let complianceStatus: SignageComplianceStatus;
    if (
      hasHardProhibition ||
      controlArea === 'MAXIMUM_CONTROL' ||
      ledLightTrespass.status === 'VIOLATION' ||
      spacing.status === 'VIOLATION'
    ) {
      complianceStatus = 'PROHIBITED';
    } else if (
      controlArea === 'UNKNOWN_COVERAGE' ||
      roadFrontage.status === 'UNKNOWN_COVERAGE' ||
      spacing.status === 'UNKNOWN_COVERAGE' ||
      ledLightTrespass.status === 'UNKNOWN_COVERAGE' ||
      sizingAndYield.envelopeStatus === 'DATA_NOT_RELEASED' ||
      heritageIsStaticFallback ||
      hasUnknownOverlayGate
    ) {
      complianceStatus = 'UNKNOWN_COVERAGE';
    } else if (
      roadFrontage.sanralJurisdiction ||
      ledLightTrespass.status === 'REVIEW_REQUIRED' ||
      prohibitionGates.some((g) => g.triggered && g.severity === 'REVIEW_REQUIRED')
    ) {
      complianceStatus = 'CONDITIONAL_REVIEW';
    } else {
      complianceStatus = 'ELIGIBLE_WITH_PERMIT';
    }

    return {
      erfNumber: input.erfNumber ?? null,
      parcelId: input.parcelId ?? null,
      suburb: input.suburb ?? null,
      address: input.address ?? null,
      coordinates: coords,
      zoningCode: baseZone.normalizedCode ?? (input.zoningCode?.trim().toUpperCase() || null),
      controlArea,
      baseZoneControlArea: baseZone.controlArea,
      complianceStatus,
      prohibitionGates,
      hasHardProhibition,
      scenicMatches,
      roadFrontage,
      spacing,
      ledLightTrespass,
      sizingAndYield,
      heritageProvenance: {
        verdict: heritage.verdict,
        dataSource: heritageDataSource,
        zoneName: heritage.zoneName,
        liveFallbackReason: heritage.liveFallbackReason ?? null,
      },
      warnings,
      statutoryDisclaimer: OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
      screenedAt: nowIso,
    };
  }

  /**
   * Filters and ranks corridor batch-screening results by compliance, permissible
   * sign area, and indicative lease yield (when operator rate card is supplied).
   */
  public static rankCorridorCandidates(
    results: ReadonlyArray<SignageScreeningResult>,
    filters: CorridorFilterOptions = {},
  ): RankedCorridorSite[] {
    const scored = results.map((result) => {
      const disqualificationReasons: string[] = [];

      if (
        filters.allowedControlAreas &&
        filters.allowedControlAreas.length > 0 &&
        !filters.allowedControlAreas.includes(result.controlArea)
      ) {
        disqualificationReasons.push(`Control area ${result.controlArea} excluded by filter.`);
      }

      if (filters.excludeProhibited && result.complianceStatus === 'PROHIBITED') {
        disqualificationReasons.push('Hard statutory prohibition or setback violation triggered.');
      }

      if (filters.excludeSanral && result.roadFrontage.sanralJurisdiction) {
        disqualificationReasons.push('SANRAL national road jurisdiction excluded by filter.');
      }

      if (filters.requireArterialOrFreeway && !result.roadFrontage.isArterialOrFreeway) {
        disqualificationReasons.push('Parcel lacks verified arterial or freeway frontage.');
      }

      if (
        typeof filters.minIntersectionClearanceMeters === 'number' &&
        filters.minIntersectionClearanceMeters > 0
      ) {
        const dist = result.spacing.nearestIntersectionDistanceMeters;
        if (dist !== null && dist < filters.minIntersectionClearanceMeters) {
          disqualificationReasons.push(
            `Intersection clearance ${dist}m is below minimum ${filters.minIntersectionClearanceMeters}m.`,
          );
        }
      }

      const areaScore = result.sizingAndYield.recommendedFormatAreaM2 ?? 0;
      const yieldBonus =
        result.sizingAndYield.estimatedMonthlyLeaseYieldZar !== null
          ? result.sizingAndYield.estimatedMonthlyLeaseYieldZar / 1000
          : 0;
      const statusWeight =
        result.complianceStatus === 'ELIGIBLE_WITH_PERMIT'
          ? 200
          : result.complianceStatus === 'CONDITIONAL_REVIEW'
            ? 120
            : result.complianceStatus === 'UNKNOWN_COVERAGE'
              ? 40
              : 0;

      const rankingScore = Number((statusWeight + areaScore + yieldBonus).toFixed(2));

      return {
        rank: 0,
        result,
        qualifies: disqualificationReasons.length === 0,
        disqualificationReasons,
        rankingScore,
      };
    });

    scored.sort((a, b) => {
      if (a.qualifies !== b.qualifies) return a.qualifies ? -1 : 1;
      return b.rankingScore - a.rankingScore;
    });

    return scored.map((item, idx) => ({ ...item, rank: idx + 1 }));
  }
}
