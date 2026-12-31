/**
 * ============================================================
 * FILE: src/services/planning/SignageControlAreaService.ts
 * PURPOSE:
 *   Pure-TypeScript domain engine for City of Cape Town Outdoor Advertising
 *   and DOOH (Digital Out-of-Home) site feasibility and permit pre-screening
 *   under the City of Cape Town Outdoor Advertising and Signage By-law
 *   (2001, as amended 2013/2014).
 *
 * RESPONSIBILITIES:
 *   - Classify Cape Town parcels into Areas of Maximum, Partial, or Minimum
 *     Control using CoCT DMS 2015 base zones, live HPOZ polygons (with static
 *     fallback), promulgated coastal setback zones, parks, and scenic drives.
 *   - Evaluate SANRAL and arterial frontage via bounded ODP_SPLIT_6/8 queries.
 *   - Compute Turf.js intersection clearance and sign-to-sign spacing buffers
 *     with strict WGS84 EPSG:4326 and Null-Island [0, 0] guardrails.
 *   - Evaluate residential DOOH LED light-trespass setbacks against nearby
 *     Single Residential (SR1/SR2) and General Residential (GR1-GR6) parcels.
 *   - Estimate maximum rooftop and facade sign areas aligned with
 *     ZoningEnvelopeMassingService height envelopes and compute indicative
 *     lease yields strictly from explicit operator rate-card inputs
 *     (fail-closed null when inputs or upstream data are unavailable).
 *   - Batch-screen and rank corridor candidate sites by permissible sign area
 *     and indicative lease yield.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain service shared by PlanningPage Outdoor Advertising
 *   workbench, ParcelDetailPage handoffs, dossierPdfService sealed exports,
 *   and server/agent tools. Strictly free of browser DOM, Express, and
 *   Firebase imports.
 *
 * KEY ELEMENTS:
 *   - evaluateSignageControlArea(), screenParcelForOutdoorAdvertising()
 *   - evaluateIntersectionAndSignSpacing(), evaluateResidentialLedLightTrespass()
 *   - calculateSignAreaAndLeaseYield(), rankCorridorScreeningCandidates()
 *   - OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/buffer, @turf/distance,
 *     @turf/point-to-polygon-distance, @turf/helpers
 *   - ../../utils/coordinateGuards
 *   - ../../data/coctEnvironmentalHazards
 *   - ../ZoningEnvelopeMassingService
 *   - ../permitwise/DmsScheduleRepository
 *   - ./hpozLiveAdapter
 *   - ./signageRoadCorridorAdapter
 *
 * DATA FLOW:
 *   Input:  ParcelScreeningInput (erf, coordinates, zoningCode, extentM2,
 *           optional intersections, existingSigns, nearbyResidentialParcels,
 *           operatorRateCard) + optional SignageScreeningDeps
 *   Output: SignagePreScreenReport with deterministic Area of Control,
 *           prohibition gates, spacing/light-trespass verdicts, sign-area
 *           envelope, fail-closed lease yield, and statutory provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation of CapeWise Outdoor Advertising &
 *     DOOH siting engine.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Reject Null-Island [0, 0] inputs across all spatial checks.
 *   - Fail closed on missing statutory, road, or rate-card data; never label
 *     an unverified parcel as signage-clear and never fabricate lease yields.
 *   - Keep this file free of browser DOM, Express, and Firebase imports.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { point, polygon } from '@turf/helpers';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../../data/coctEnvironmentalHazards';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';
import {
  findExactDmsZoningParams,
  type DmsBaseZoneParams,
} from '../ZoningEnvelopeMassingService';
import { dmsScheduleRepository } from '../permitwise/DmsScheduleRepository';
import {
  evaluateHeritageLive,
  type HeritageStatusResult,
  type HpozLiveDeps,
} from './hpozLiveAdapter';
import {
  queryBoundedParks,
  queryBoundedRoadCenterlines,
  queryBoundedScenicCorridors,
  type BoundedQueryResult,
  type ParkProximityMatch,
  type RoadCenterlineSegment,
  type RoadHierarchyClass,
  type ScenicCorridorMatch,
  type SignageCorridorAdapterDeps,
} from './signageRoadCorridorAdapter';

export const OUTDOOR_ADVERTISING_BYLAW_CITATION =
  'City of Cape Town Outdoor Advertising and Signage By-law (2001, as amended 2013/2014)';

export const OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER =
  'Statutory safe-harbor notice: Results are indicative pre-screening intelligence under the City of Cape Town Outdoor Advertising and Signage By-law and do not replace formal municipal permit approval or South African National Roads Agency (SANRAL) written authorization.';

export type SignageControlArea =
  | 'MAXIMUM_CONTROL'
  | 'PARTIAL_CONTROL'
  | 'MINIMUM_CONTROL'
  | 'UNKNOWN_COVERAGE';

export type SignageScreeningStatus =
  | 'QUALIFYING_PRE_SCREEN'
  | 'CONDITIONAL_REVIEW_REQUIRED'
  | 'PROHIBITED_SITE'
  | 'UNKNOWN_COVERAGE'
  | 'DATA_NOT_RELEASED';

export type SignageGateCode =
  | 'HPOZ_PROHIBITION'
  | 'COASTAL_SETBACK_PROHIBITION'
  | 'SCENIC_DRIVE_PROHIBITION'
  | 'OPEN_SPACE_PARK_PROHIBITION'
  | 'SANRAL_NATIONAL_ROAD_NOTICE'
  | 'INTERSECTION_CLEARANCE_CONFLICT'
  | 'SIGN_SPACING_CONFLICT'
  | 'RESIDENTIAL_LED_LIGHT_TRESPASS'
  | 'UPSTREAM_COVERAGE_UNAVAILABLE'
  | 'ZONING_DATA_UNAVAILABLE';

export type SignageGateSeverity = 'PROHIBITION' | 'WARNING' | 'NOTICE';

export interface SignageProhibitionGate {
  code: SignageGateCode;
  severity: SignageGateSeverity;
  title: string;
  detail: string;
  statutoryReference: string;
  distanceMeters?: number | null;
}

export interface SignageCoordinatePoint {
  id: string;
  label?: string;
  coordinates: [number, number];
}

export interface NearbyResidentialParcel {
  id: string;
  erfNumber?: string;
  zoningCode: string;
  coordinates: [number, number];
  /** True when the proposed LED sign face has direct line-of-sight to this residential parcel. */
  directSightline?: boolean;
}

export interface OperatorRateCardInput {
  /** Explicit operator monthly rate in ZAR per m² of permissible sign face. */
  monthlyRatePerSqmZar?: number | null;
  /** Expected annualised occupancy percentage (1..100). Defaults to 80 only when rate is explicitly provided. */
  occupancyRatePct?: number | null;
  /** Optional operating/maintenance expense ratio percentage (0..80). Defaults to 20 when rate is provided. */
  operatingExpensePct?: number | null;
}

export interface SpacingBufferEvaluation {
  status: 'PASS' | 'VIOLATION' | 'UNKNOWN_COVERAGE';
  requiredIntersectionClearanceMeters: number;
  nearestIntersectionDistanceMeters: number | null;
  nearestIntersectionLabel: string | null;
  intersectionViolation: boolean;
  intersectionBufferFeature: Feature<Polygon | MultiPolygon>;
  requiredSignSpacingMeters: number;
  nearestExistingSignDistanceMeters: number | null;
  nearestExistingSignLabel: string | null;
  signSpacingViolation: boolean;
  signSpacingBufferFeature: Feature<Polygon | MultiPolygon>;
  advisoryNote: string;
}

export interface ResidentialLightTrespassEvaluation {
  status: 'PASS' | 'VIOLATION' | 'UNKNOWN_COVERAGE';
  directSightlineThresholdMeters: number;
  obliqueThresholdMeters: number;
  nearestResidentialDistanceMeters: number | null;
  nearestResidentialParcelId: string | null;
  nearestResidentialZoning: string | null;
  directSightlineConflict: boolean;
  violatingParcelsCount: number;
  advisoryNote: string;
}

export interface SignAreaEnvelopeResult {
  status: 'COMPUTED' | 'PROHIBITED' | 'DATA_NOT_RELEASED';
  zoningCode: string | null;
  wallPlateHeightMeters: number | null;
  roofHeightMeters: number | null;
  estimatedFrontageMeters: number | null;
  rooftopSignPermitted: boolean;
  rooftopMaxAreaM2: number | null;
  facadeMaxAreaM2: number | null;
  maxCombinedPermissibleAreaM2: number | null;
  rationale: string;
}

export interface IndicativeLeaseYieldResult {
  available: boolean;
  monthlyGrossZar: number | null;
  monthlyNetIndicativeZar: number | null;
  annualNetIndicativeZar: number | null;
  effectiveSignAreaM2: number | null;
  appliedRatePerSqmZar: number | null;
  appliedOccupancyPct: number | null;
  appliedOpexPct: number | null;
  warningBanner: string | null;
}

export interface CoastalSetbackEvaluation {
  insideCoastalZone: boolean;
  within100mBuffer: boolean;
  nearestDistanceMeters: number | null;
  hazardName: string | null;
  gazetteRef: string | null;
}

export interface SignageProvenanceSummary {
  zoningSource: string;
  hpozDataSource: string;
  hpozLiveFallbackReason: string | null;
  roadCenterlineStatus: 'LIVE_VERIFIED' | 'UNKNOWN_COVERAGE';
  scenicCorridorStatus: 'LIVE_VERIFIED' | 'UNKNOWN_COVERAGE';
  parksStatus: 'LIVE_VERIFIED' | 'UNKNOWN_COVERAGE';
  coastalSource: string;
  evaluatedAt: string;
  hasDegradedUpstream: boolean;
  degradedWarnings: string[];
}

export interface ParcelSignageScreeningInput {
  erfNumber: string;
  suburb?: string | null;
  coordinates: [number, number];
  zoningCode?: string | null;
  extentM2?: number | null;
  frontageMeters?: number | null;
  signFormat?: 'ROOFTOP_DOOH' | 'FREESTANDING_BILLBOARD' | 'FACADE_LED';
  /** Optional known intersection coordinates within the corridor. */
  intersections?: SignageCoordinatePoint[] | null;
  /** Optional known existing billboard/DOOH sign locations. */
  existingSigns?: SignageCoordinatePoint[] | null;
  /** Optional nearby residential parcels for LED light-trespass checks. */
  nearbyResidentialParcels?: NearbyResidentialParcel[] | null;
  /** Explicit operator rate-card inputs for indicative lease yield. */
  operatorRateCard?: OperatorRateCardInput | null;
}

export interface SignagePreScreenReport {
  erfNumber: string;
  suburb: string;
  coordinates: [number, number];
  signFormat: 'ROOFTOP_DOOH' | 'FREESTANDING_BILLBOARD' | 'FACADE_LED';
  controlArea: SignageControlArea;
  baseZoneControlArea: SignageControlArea;
  controlAreaRationale: string;
  overallStatus: SignageScreeningStatus;
  gates: SignageProhibitionGate[];
  hpoz: HeritageStatusResult;
  coastal: CoastalSetbackEvaluation;
  nearestRoad: RoadCenterlineSegment | null;
  roadSegments: RoadCenterlineSegment[];
  sanralJurisdiction: boolean;
  scenicMatches: ScenicCorridorMatch[];
  parkMatches: ParkProximityMatch[];
  spacing: SpacingBufferEvaluation;
  lightTrespass: ResidentialLightTrespassEvaluation;
  signAreaEnvelope: SignAreaEnvelopeResult;
  indicativeLeaseYield: IndicativeLeaseYieldResult;
  provenance: SignageProvenanceSummary;
  statutoryDisclaimer: string;
}

export interface SignageScreeningDeps {
  hpozDeps?: HpozLiveDeps;
  corridorDeps?: SignageCorridorAdapterDeps;
  now?: () => Date;
  roadSearchRadiusMeters?: number;
  scenicSearchRadiusMeters?: number;
  parksSearchRadiusMeters?: number;
}

export interface CorridorScreeningFilter {
  controlAreas?: SignageControlArea[];
  roadClasses?: RoadHierarchyClass[];
  minIntersectionClearanceMeters?: number | null;
  excludeProhibited?: boolean;
  excludeSanral?: boolean;
}

export interface RankedCorridorSite {
  rank: number;
  report: SignagePreScreenReport;
  qualifying: boolean;
  permissibleAreaM2: number;
  indicativeAnnualYieldZar: number | null;
}

// ============================================================================
// COORDINATE GUARDRAIL HELPERS (MATCHING spatialBuffer.ts)
// ============================================================================

function assertValidWgs84Point(coords: [number, number], label: string): void {
  assertValidLngLat(coords, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    requireTuple: true,
    messages: {
      invalidTuple: () => `${label} must be a [longitude, latitude] tuple`,
      nullIsland: () => `Null-Island guardrail: refusing to evaluate ${label} at [0, 0]`,
      nonFinite: () => `${label} must contain finite WGS84 coordinates`,
      outOfBounds: (lng, lat) =>
        `${label} out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

// ============================================================================
// BASE ZONE -> AREA OF CONTROL MAPPING (CoCT DMS 2015 + Signage By-law)
// ============================================================================

const MAXIMUM_CONTROL_ZONES = new Set([
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'OS1',
  'OS2',
  'OS3',
  'AG',
  'RU',
  'CO1',
  'CO2',
  'TR1',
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
  'TR2',
  'UT',
]);

const MINIMUM_CONTROL_ZONES = new Set(['GB5', 'GB6', 'GB7', 'GI1', 'GI2', 'RI']);

export function normalizeBaseZoneCode(zoningRaw: string | null | undefined): string | null {
  if (!zoningRaw) return null;
  const cleaned = zoningRaw.trim().toUpperCase();
  if (!cleaned) return null;

  const exact = dmsScheduleRepository.getZoneRules(cleaned);
  if (exact) return exact.code;

  const exactParams = findExactDmsZoningParams(cleaned);
  if (exactParams) return exactParams.code;

  const token = cleaned.split(/[\s:/-]+/)[0] ?? '';
  if (
    MAXIMUM_CONTROL_ZONES.has(token) ||
    PARTIAL_CONTROL_ZONES.has(token) ||
    MINIMUM_CONTROL_ZONES.has(token)
  ) {
    return token;
  }
  return null;
}

export function mapBaseZoneToControlArea(zoningRaw: string | null | undefined): {
  controlArea: SignageControlArea;
  resolvedZoneCode: string | null;
  bylawBasis: string;
} {
  const code = normalizeBaseZoneCode(zoningRaw);
  if (!code) {
    return {
      controlArea: 'UNKNOWN_COVERAGE',
      resolvedZoneCode: null,
      bylawBasis:
        'Base zoning code is missing or unmapped in CoCT DMS 2015; fail-closed UNKNOWN_COVERAGE.',
    };
  }

  if (MAXIMUM_CONTROL_ZONES.has(code)) {
    return {
      controlArea: 'MAXIMUM_CONTROL',
      resolvedZoneCode: code,
      bylawBasis: `CoCT DMS 2015 zone ${code} maps to an Area of Maximum Control under the ${OUTDOOR_ADVERTISING_BYLAW_CITATION} (residential, open space, agricultural, or community conservation context).`,
    };
  }

  if (PARTIAL_CONTROL_ZONES.has(code)) {
    return {
      controlArea: 'PARTIAL_CONTROL',
      resolvedZoneCode: code,
      bylawBasis: `CoCT DMS 2015 zone ${code} maps to an Area of Partial Control under the ${OUTDOOR_ADVERTISING_BYLAW_CITATION} (local business, mixed-use, or mid-intensity general business context).`,
    };
  }

  if (MINIMUM_CONTROL_ZONES.has(code)) {
    return {
      controlArea: 'MINIMUM_CONTROL',
      resolvedZoneCode: code,
      bylawBasis: `CoCT DMS 2015 zone ${code} maps to an Area of Minimum Control under the ${OUTDOOR_ADVERTISING_BYLAW_CITATION} (high-intensity CBD commercial or industrial context).`,
    };
  }

  return {
    controlArea: 'UNKNOWN_COVERAGE',
    resolvedZoneCode: code,
    bylawBasis: `CoCT DMS 2015 zone ${code} is not mapped to an Outdoor Advertising control tier; fail-closed UNKNOWN_COVERAGE.`,
  };
}

// ============================================================================
// COASTAL SETBACK / HWM EVALUATION (coctEnvironmentalHazards.ts)
// ============================================================================

export function evaluateCoastalSetbackProximity(
  coordinates: [number, number]
): CoastalSetbackEvaluation {
  assertValidWgs84Point(coordinates, 'parcel coordinates');
  const pt = point(coordinates);

  const coastalFeatures = COCT_ENVIRONMENTAL_HAZARDS.features.filter(
    (f) =>
      f.properties.category === 'COASTAL_SETBACK' ||
      f.properties.hazardType.toLowerCase().includes('coastal') ||
      f.properties.hazardType.toLowerCase().includes('hwm')
  );

  let nearestDist = Number.POSITIVE_INFINITY;
  let nearestName: string | null = null;
  let nearestGazette: string | null = null;

  for (const feat of coastalFeatures) {
    const poly = polygon(feat.geometry.coordinates as Position[][]);
    if (booleanPointInPolygon(pt, poly)) {
      return {
        insideCoastalZone: true,
        within100mBuffer: true,
        nearestDistanceMeters: 0,
        hazardName: feat.properties.watercourseOrReach,
        gazetteRef: feat.properties.gazetteRef,
      };
    }
    const distM = Math.max(0, Math.round(pointToPolygonDistance(pt, poly, { units: 'meters' })));
    if (distM < nearestDist) {
      nearestDist = distM;
      nearestName = feat.properties.watercourseOrReach;
      nearestGazette = feat.properties.gazetteRef;
    }
  }

  if (!Number.isFinite(nearestDist)) {
    return {
      insideCoastalZone: false,
      within100mBuffer: false,
      nearestDistanceMeters: null,
      hazardName: null,
      gazetteRef: null,
    };
  }

  return {
    insideCoastalZone: false,
    within100mBuffer: nearestDist <= 100,
    nearestDistanceMeters: nearestDist,
    hazardName: nearestName,
    gazetteRef: nearestGazette,
  };
}

// ============================================================================
// INTERSECTION CLEARANCE & SIGN-TO-SIGN SPACING BUFFERS (Turf.js)
// ============================================================================

export function resolveRequiredSpacingThresholds(
  roadClass: RoadHierarchyClass,
  speedLimitKmh: number | null,
  controlArea: SignageControlArea
): { intersectionClearanceMeters: number; signSpacingMeters: number } {
  const highSpeed = (speedLimitKmh ?? 0) >= 80;
  if (roadClass === 'CLASS_1_FREEWAY' || highSpeed) {
    return {
      intersectionClearanceMeters: 100,
      signSpacingMeters: controlArea === 'MINIMUM_CONTROL' ? 200 : 250,
    };
  }
  if (roadClass === 'CLASS_2_PRIMARY_ARTERIAL' || roadClass === 'CLASS_3_SECONDARY_ARTERIAL') {
    return {
      intersectionClearanceMeters: 50,
      signSpacingMeters: controlArea === 'MINIMUM_CONTROL' ? 120 : 150,
    };
  }
  return {
    intersectionClearanceMeters: 30,
    signSpacingMeters: 120,
  };
}

export function evaluateIntersectionAndSignSpacing(params: {
  center: [number, number];
  roadClass: RoadHierarchyClass;
  speedLimitKmh: number | null;
  controlArea: SignageControlArea;
  intersections?: SignageCoordinatePoint[] | null;
  existingSigns?: SignageCoordinatePoint[] | null;
}): SpacingBufferEvaluation {
  assertValidWgs84Point(params.center, 'candidate parcel center');

  const { intersectionClearanceMeters, signSpacingMeters } = resolveRequiredSpacingThresholds(
    params.roadClass,
    params.speedLimitKmh,
    params.controlArea
  );

  const centerPt = point(params.center);
  const intersectionBufferFeature = buffer(centerPt, intersectionClearanceMeters, {
    units: 'meters',
  });
  const signSpacingBufferFeature = buffer(centerPt, signSpacingMeters, {
    units: 'meters',
  });

  if (!intersectionBufferFeature || !signSpacingBufferFeature) {
    throw new Error('Turf.js buffer computation returned null for valid WGS84 coordinate');
  }

  let nearestIntersectionDistanceMeters: number | null = null;
  let nearestIntersectionLabel: string | null = null;

  if (Array.isArray(params.intersections)) {
    for (const item of params.intersections) {
      assertValidWgs84Point(item.coordinates, `intersection ${item.id}`);
      const d = Math.round(distance(centerPt, point(item.coordinates), { units: 'meters' }));
      if (nearestIntersectionDistanceMeters === null || d < nearestIntersectionDistanceMeters) {
        nearestIntersectionDistanceMeters = d;
        nearestIntersectionLabel = item.label ?? item.id;
      }
    }
  }

  let nearestExistingSignDistanceMeters: number | null = null;
  let nearestExistingSignLabel: string | null = null;

  if (Array.isArray(params.existingSigns)) {
    for (const sign of params.existingSigns) {
      assertValidWgs84Point(sign.coordinates, `existing sign ${sign.id}`);
      const d = Math.round(distance(centerPt, point(sign.coordinates), { units: 'meters' }));
      if (nearestExistingSignDistanceMeters === null || d < nearestExistingSignDistanceMeters) {
        nearestExistingSignDistanceMeters = d;
        nearestExistingSignLabel = sign.label ?? sign.id;
      }
    }
  }

  const intersectionViolation =
    nearestIntersectionDistanceMeters !== null &&
    nearestIntersectionDistanceMeters < intersectionClearanceMeters;

  const signSpacingViolation =
    nearestExistingSignDistanceMeters !== null &&
    nearestExistingSignDistanceMeters < signSpacingMeters;

  const hasIntersectionInput = Array.isArray(params.intersections);
  const hasSignInput = Array.isArray(params.existingSigns);

  let status: 'PASS' | 'VIOLATION' | 'UNKNOWN_COVERAGE' = 'PASS';
  if (intersectionViolation || signSpacingViolation) {
    status = 'VIOLATION';
  } else if (!hasIntersectionInput && !hasSignInput) {
    status = 'UNKNOWN_COVERAGE';
  }

  const notes: string[] = [];
  if (intersectionViolation && nearestIntersectionDistanceMeters !== null) {
    notes.push(
      `Intersection clearance violation: nearest junction (${nearestIntersectionLabel}) is ${nearestIntersectionDistanceMeters}m away (minimum ${intersectionClearanceMeters}m required).`
    );
  }
  if (signSpacingViolation && nearestExistingSignDistanceMeters !== null) {
    notes.push(
      `Sign-to-sign spacing violation: nearest sign (${nearestExistingSignLabel}) is ${nearestExistingSignDistanceMeters}m away (minimum ${signSpacingMeters}m required).`
    );
  }
  if (status === 'UNKNOWN_COVERAGE') {
    notes.push(
      'Intersection and existing-sign registry coordinates were not supplied; clearance buffers were computed but field verification is required.'
    );
  } else if (status === 'PASS') {
    notes.push(
      `Clearance buffers passed (${intersectionClearanceMeters}m intersection / ${signSpacingMeters}m sign-to-sign).`
    );
  }

  return {
    status,
    requiredIntersectionClearanceMeters: intersectionClearanceMeters,
    nearestIntersectionDistanceMeters,
    nearestIntersectionLabel,
    intersectionViolation,
    intersectionBufferFeature,
    requiredSignSpacingMeters: signSpacingMeters,
    nearestExistingSignDistanceMeters,
    nearestExistingSignLabel,
    signSpacingViolation,
    signSpacingBufferFeature,
    advisoryNote: notes.join(' '),
  };
}

// ============================================================================
// RESIDENTIAL DOOH LED LIGHT-TRESPASS SETBACKS
// ============================================================================

export const DIRECT_SIGHTLINE_LED_SETBACK_METERS = 100;
export const OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS = 50;

function isResidentialZoneCode(zoningRaw: string | null | undefined): boolean {
  const code = normalizeBaseZoneCode(zoningRaw);
  if (!code) return false;
  return /^SR[12]$/.test(code) || /^GR[1-6]$/.test(code);
}

export function evaluateResidentialLedLightTrespass(
  center: [number, number],
  nearbyParcels: NearbyResidentialParcel[] | null | undefined
): ResidentialLightTrespassEvaluation {
  assertValidWgs84Point(center, 'candidate DOOH parcel center');

  if (!Array.isArray(nearbyParcels)) {
    return {
      status: 'UNKNOWN_COVERAGE',
      directSightlineThresholdMeters: DIRECT_SIGHTLINE_LED_SETBACK_METERS,
      obliqueThresholdMeters: OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS,
      nearestResidentialDistanceMeters: null,
      nearestResidentialParcelId: null,
      nearestResidentialZoning: null,
      directSightlineConflict: false,
      violatingParcelsCount: 0,
      advisoryNote:
        'Nearby Single Residential (SR) and General Residential (GR) parcel dataset was not supplied; LED light-trespass clearance is UNKNOWN_COVERAGE.',
    };
  }

  const centerPt = point(center);
  let nearestDistance: number | null = null;
  let nearestId: string | null = null;
  let nearestZoning: string | null = null;
  let directSightlineConflict = false;
  let violatingCount = 0;

  for (const parcel of nearbyParcels) {
    assertValidWgs84Point(parcel.coordinates, `nearby parcel ${parcel.id}`);
    if (!isResidentialZoneCode(parcel.zoningCode)) continue;

    const distM = Math.round(distance(centerPt, point(parcel.coordinates), { units: 'meters' }));
    const isDirect = parcel.directSightline !== false;
    const threshold = isDirect
      ? DIRECT_SIGHTLINE_LED_SETBACK_METERS
      : OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS;

    if (nearestDistance === null || distM < nearestDistance) {
      nearestDistance = distM;
      nearestId = parcel.erfNumber ? `Erf ${parcel.erfNumber}` : parcel.id;
      nearestZoning = normalizeBaseZoneCode(parcel.zoningCode) ?? parcel.zoningCode;
    }

    if (distM < threshold) {
      violatingCount += 1;
      if (isDirect) {
        directSightlineConflict = true;
      }
    }
  }

  if (violatingCount > 0) {
    return {
      status: 'VIOLATION',
      directSightlineThresholdMeters: DIRECT_SIGHTLINE_LED_SETBACK_METERS,
      obliqueThresholdMeters: OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS,
      nearestResidentialDistanceMeters: nearestDistance,
      nearestResidentialParcelId: nearestId,
      nearestResidentialZoning: nearestZoning,
      directSightlineConflict,
      violatingParcelsCount: violatingCount,
      advisoryNote: `LED light-trespass violation: ${violatingCount} residential parcel(s) within setback (nearest ${nearestId} [${nearestZoning}] at ${nearestDistance}m; threshold ${directSightlineConflict ? DIRECT_SIGHTLINE_LED_SETBACK_METERS : OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS}m).`,
    };
  }

  return {
    status: 'PASS',
    directSightlineThresholdMeters: DIRECT_SIGHTLINE_LED_SETBACK_METERS,
    obliqueThresholdMeters: OBLIQUE_RESIDENTIAL_LED_SETBACK_METERS,
    nearestResidentialDistanceMeters: nearestDistance,
    nearestResidentialParcelId: nearestId,
    nearestResidentialZoning: nearestZoning,
    directSightlineConflict: false,
    violatingParcelsCount: 0,
    advisoryNote:
      nearestDistance !== null
        ? `No residential LED light-trespass conflict detected (nearest residential parcel ${nearestId} [${nearestZoning}] is ${nearestDistance}m away).`
        : 'No Single Residential or General Residential parcels within the evaluated sightline set.',
  };
}

// ============================================================================
// ROOFTOP / FACADE SIGN AREA & FAIL-CLOSED LEASE YIELD
// ============================================================================

export function calculateSignAreaAndLeaseYield(params: {
  zoningCode: string | null | undefined;
  controlArea: SignageControlArea;
  extentM2?: number | null;
  frontageMeters?: number | null;
  isProhibited: boolean;
  operatorRateCard?: OperatorRateCardInput | null;
}): {
  signAreaEnvelope: SignAreaEnvelopeResult;
  indicativeLeaseYield: IndicativeLeaseYieldResult;
} {
  const resolvedCode = normalizeBaseZoneCode(params.zoningCode);
  const dmsParams: DmsBaseZoneParams | null = resolvedCode
    ? findExactDmsZoningParams(resolvedCode)
    : null;

  if (!resolvedCode || !dmsParams || params.controlArea === 'UNKNOWN_COVERAGE') {
    return {
      signAreaEnvelope: {
        status: 'DATA_NOT_RELEASED',
        zoningCode: resolvedCode,
        wallPlateHeightMeters: null,
        roofHeightMeters: null,
        estimatedFrontageMeters: null,
        rooftopSignPermitted: false,
        rooftopMaxAreaM2: null,
        facadeMaxAreaM2: null,
        maxCombinedPermissibleAreaM2: null,
        rationale:
          'Permissible wall-plate and roof height parameters are unavailable for this zoning code; sign-area envelope is fail-closed (DATA_NOT_RELEASED).',
      },
      indicativeLeaseYield: {
        available: false,
        monthlyGrossZar: null,
        monthlyNetIndicativeZar: null,
        annualNetIndicativeZar: null,
        effectiveSignAreaM2: null,
        appliedRatePerSqmZar: null,
        appliedOccupancyPct: null,
        appliedOpexPct: null,
        warningBanner:
          'Lease yield suppressed: statutory zoning height envelope or control-area classification is unavailable.',
      },
    };
  }

  const wallPlateHeightM = dmsParams.maxPermissibleHeightMeters;
  const roofHeightM = dmsParams.maxPermissibleHeightRoofMeters;
  const validExtent =
    typeof params.extentM2 === 'number' && Number.isFinite(params.extentM2) && params.extentM2 > 0
      ? params.extentM2
      : null;
  const estimatedFrontageMeters =
    typeof params.frontageMeters === 'number' &&
    Number.isFinite(params.frontageMeters) &&
    params.frontageMeters > 0
      ? Math.round(params.frontageMeters * 10) / 10
      : validExtent !== null
        ? Math.round(Math.sqrt(validExtent) * 10) / 10
        : null;

  let rooftopSignPermitted = false;
  let rooftopMaxAreaM2 = 0;
  let facadeMaxAreaM2 = 0;
  let rationale = '';

  if (params.isProhibited || params.controlArea === 'MAXIMUM_CONTROL') {
    rooftopSignPermitted = false;
    rooftopMaxAreaM2 = 0;
    facadeMaxAreaM2 =
      !params.isProhibited && estimatedFrontageMeters !== null
        ? Math.min(6, Math.round(estimatedFrontageMeters * wallPlateHeightM * 0.05 * 10) / 10)
        : 0;
    rationale = params.isProhibited
      ? 'Third-party billboards and rooftop DOOH signs are prohibited due to active statutory prohibition gates.'
      : `Area of Maximum Control (${resolvedCode}): rooftop and third-party billboards are prohibited; only limited on-premise locality facade signage up to ${facadeMaxAreaM2} m² may be considered.`;
  } else if (params.controlArea === 'PARTIAL_CONTROL') {
    rooftopSignPermitted = roofHeightM >= 9;
    rooftopMaxAreaM2 = rooftopSignPermitted ? Math.min(36, Math.floor(roofHeightM * 1.5)) : 0;
    facadeMaxAreaM2 =
      estimatedFrontageMeters !== null
        ? Math.min(36, Math.round(estimatedFrontageMeters * wallPlateHeightM * 0.15 * 10) / 10)
        : Math.min(24, Math.floor(wallPlateHeightM * 1.5));
    rationale = `Area of Partial Control (${resolvedCode}, wall-plate ${wallPlateHeightM}m / roof ${roofHeightM}m): rooftop signs up to ${rooftopMaxAreaM2} m² and facade signs up to ${facadeMaxAreaM2} m².`;
  } else {
    // MINIMUM_CONTROL
    rooftopSignPermitted = roofHeightM >= 6;
    rooftopMaxAreaM2 = rooftopSignPermitted ? Math.min(81, Math.floor(roofHeightM * 2.5)) : 0;
    facadeMaxAreaM2 =
      estimatedFrontageMeters !== null
        ? Math.min(72, Math.round(estimatedFrontageMeters * wallPlateHeightM * 0.2 * 10) / 10)
        : Math.min(54, Math.floor(wallPlateHeightM * 2.2));
    rationale = `Area of Minimum Control (${resolvedCode}, wall-plate ${wallPlateHeightM}m / roof ${roofHeightM}m): high-impact rooftop DOOH up to ${rooftopMaxAreaM2} m² and facade signage up to ${facadeMaxAreaM2} m².`;
  }

  const maxCombinedPermissibleAreaM2 = Math.max(rooftopMaxAreaM2, facadeMaxAreaM2);
  const signAreaEnvelope: SignAreaEnvelopeResult = {
    status: params.isProhibited ? 'PROHIBITED' : 'COMPUTED',
    zoningCode: resolvedCode,
    wallPlateHeightMeters: wallPlateHeightM,
    roofHeightMeters: roofHeightM,
    estimatedFrontageMeters,
    rooftopSignPermitted,
    rooftopMaxAreaM2,
    facadeMaxAreaM2,
    maxCombinedPermissibleAreaM2,
    rationale,
  };

  // Fail-closed lease yield calculation: NEVER synthesize rate-card assumptions.
  const rate = params.operatorRateCard?.monthlyRatePerSqmZar;
  if (params.isProhibited || maxCombinedPermissibleAreaM2 <= 0) {
    return {
      signAreaEnvelope,
      indicativeLeaseYield: {
        available: false,
        monthlyGrossZar: null,
        monthlyNetIndicativeZar: null,
        annualNetIndicativeZar: null,
        effectiveSignAreaM2: 0,
        appliedRatePerSqmZar: null,
        appliedOccupancyPct: null,
        appliedOpexPct: null,
        warningBanner:
          'Lease yield not applicable: site has zero permissible third-party sign area or active prohibition gates.',
      },
    };
  }

  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    return {
      signAreaEnvelope,
      indicativeLeaseYield: {
        available: false,
        monthlyGrossZar: null,
        monthlyNetIndicativeZar: null,
        annualNetIndicativeZar: null,
        effectiveSignAreaM2: maxCombinedPermissibleAreaM2,
        appliedRatePerSqmZar: null,
        appliedOccupancyPct: null,
        appliedOpexPct: null,
        warningBanner:
          'Operator rate-card input required: enter a verified monthly ZAR/m² rate to compute indicative lease yield. CapeWise never generates synthetic lease yields.',
      },
    };
  }

  const rawOccupancy = params.operatorRateCard?.occupancyRatePct;
  const occupancyPct =
    typeof rawOccupancy === 'number' && Number.isFinite(rawOccupancy) && rawOccupancy > 0 && rawOccupancy <= 100
      ? rawOccupancy
      : 80;
  const rawOpex = params.operatorRateCard?.operatingExpensePct;
  const opexPct =
    typeof rawOpex === 'number' && Number.isFinite(rawOpex) && rawOpex >= 0 && rawOpex <= 80
      ? rawOpex
      : 20;

  const monthlyGrossZar = Math.round(maxCombinedPermissibleAreaM2 * rate * (occupancyPct / 100));
  const monthlyNetIndicativeZar = Math.round(monthlyGrossZar * (1 - opexPct / 100));
  const annualNetIndicativeZar = monthlyNetIndicativeZar * 12;

  return {
    signAreaEnvelope,
    indicativeLeaseYield: {
      available: true,
      monthlyGrossZar,
      monthlyNetIndicativeZar,
      annualNetIndicativeZar,
      effectiveSignAreaM2: maxCombinedPermissibleAreaM2,
      appliedRatePerSqmZar: rate,
      appliedOccupancyPct: occupancyPct,
      appliedOpexPct: opexPct,
      warningBanner: null,
    },
  };
}

// ============================================================================
// END-TO-END PARCEL PRE-SCREENING ORCHESTRATOR
// ============================================================================

export async function screenParcelForOutdoorAdvertising(
  input: ParcelSignageScreeningInput,
  deps: SignageScreeningDeps = {}
): Promise<SignagePreScreenReport> {
  assertValidWgs84Point(input.coordinates, 'parcel coordinates');

  const nowFn = deps.now ?? (() => new Date());
  const evaluatedAt = nowFn().toISOString();
  const signFormat = input.signFormat ?? 'ROOFTOP_DOOH';
  const suburb = (input.suburb ?? '').trim() || 'Cape Town Metro';

  const baseMapping = mapBaseZoneToControlArea(input.zoningCode);
  const coastal = evaluateCoastalSetbackProximity(input.coordinates);

  const [hpoz, roadResult, scenicResult, parksResult]: [
    HeritageStatusResult,
    BoundedQueryResult<RoadCenterlineSegment>,
    BoundedQueryResult<ScenicCorridorMatch>,
    BoundedQueryResult<ParkProximityMatch>,
  ] = await Promise.all([
    evaluateHeritageLive(input.coordinates, undefined, deps.hpozDeps),
    queryBoundedRoadCenterlines(
      input.coordinates,
      deps.roadSearchRadiusMeters ?? 250,
      deps.corridorDeps
    ),
    queryBoundedScenicCorridors(
      input.coordinates,
      deps.scenicSearchRadiusMeters ?? 250,
      deps.corridorDeps
    ),
    queryBoundedParks(
      input.coordinates,
      deps.parksSearchRadiusMeters ?? 150,
      deps.corridorDeps
    ),
  ]);

  const gates: SignageProhibitionGate[] = [];
  const degradedWarnings: string[] = [];

  if (baseMapping.controlArea === 'UNKNOWN_COVERAGE') {
    gates.push({
      code: 'ZONING_DATA_UNAVAILABLE',
      severity: 'WARNING',
      title: 'Base Zoning Unavailable',
      detail: baseMapping.bylawBasis,
      statutoryReference: 'City of Cape Town DMS 2015',
    });
    degradedWarnings.push('Base zoning code is missing or unmapped in CoCT DMS 2015.');
  }

  // 1. HPOZ gate
  const hpozTriggered =
    hpoz.verdict === 'INSIDE_MAPPED_HPOZ' || hpoz.verdict === 'WITHIN_50M_BUFFER';
  if (hpozTriggered) {
    gates.push({
      code: 'HPOZ_PROHIBITION',
      severity: 'PROHIBITION',
      title:
        hpoz.verdict === 'INSIDE_MAPPED_HPOZ'
          ? `Inside Heritage Protection Overlay Zone (${hpoz.zoneName ?? 'HPOZ'})`
          : `Within 50m of Heritage Protection Overlay Zone (${hpoz.zoneName ?? 'HPOZ'})`,
      detail:
        'Third-party billboards and illuminated rooftop DOOH structures are prohibited in Heritage Protection Overlay Zones without exceptional heritage & municipal consent.',
      statutoryReference: `${OUTDOOR_ADVERTISING_BYLAW_CITATION} & NHRA Section 34`,
      distanceMeters: hpoz.distanceMeters,
    });
  } else if (hpoz.verdict === 'UNKNOWN_COVERAGE') {
    degradedWarnings.push('HPOZ spatial coverage returned UNKNOWN_COVERAGE.');
  }

  if (hpoz.dataSource === 'cct-hpoz-static-seed' && hpoz.liveFallbackReason) {
    degradedWarnings.push(
      `Live HPOZ upstream unavailable (${hpoz.liveFallbackReason}); evaluated against static promulgated HPOZ boundaries.`
    );
  }

  // 2. Coastal setback / 100m HWM gate
  const coastalTriggered = coastal.insideCoastalZone || coastal.within100mBuffer;
  if (coastalTriggered) {
    gates.push({
      code: 'COASTAL_SETBACK_PROHIBITION',
      severity: 'PROHIBITION',
      title: coastal.insideCoastalZone
        ? `Inside Promulgated Coastal Setback Zone (${coastal.hazardName ?? 'Coastal Zone'})`
        : `Within 100m of Coastal Protection Zone (${coastal.hazardName ?? 'Coastal Zone'})`,
      detail:
        'Coastal protection and High-Water Mark setback reaches fall under Maximum Control; third-party billboards and illuminated DOOH displays are prohibited.',
      statutoryReference: coastal.gazetteRef ?? 'CoCT Coastal Management By-Law 2020 & NEM:ICMA Section 15',
      distanceMeters: coastal.nearestDistanceMeters,
    });
  }

  // 3. Scenic Drives & Scenic Routes gate
  let scenicTriggered = false;
  if (scenicResult.status === 'UNKNOWN_COVERAGE') {
    gates.push({
      code: 'UPSTREAM_COVERAGE_UNAVAILABLE',
      severity: 'WARNING',
      title: 'Scenic Drives & Routes Layer Unavailable (UNKNOWN_COVERAGE)',
      detail: `Bounded query to CoCT Scenic Drives / Scenic Routes failed (${scenicResult.errorReason ?? 'timeout'}). Parcel cannot be marked scenic-clear.`,
      statutoryReference: OUTDOOR_ADVERTISING_BYLAW_CITATION,
    });
    degradedWarnings.push(
      `Scenic Drives/Routes upstream unavailable: ${scenicResult.errorReason ?? 'timeout'}.`
    );
  } else {
    const nearestScenic = scenicResult.items[0];
    if (
      nearestScenic &&
      ((nearestScenic.layer === 'SCENIC_DRIVE' && nearestScenic.distanceMeters <= 100) ||
        (nearestScenic.layer === 'SCENIC_ROUTE' && nearestScenic.distanceMeters <= 50))
    ) {
      scenicTriggered = true;
      gates.push({
        code: 'SCENIC_DRIVE_PROHIBITION',
        severity: 'PROHIBITION',
        title: `Scenic Corridor Prohibition (${nearestScenic.name})`,
        detail: `Parcel is ${nearestScenic.distanceMeters}m from ${nearestScenic.layer === 'SCENIC_DRIVE' ? 'Scenic Drive' : 'Scenic Route'} "${nearestScenic.name}". Third-party billboards and electronic signs are prohibited along designated scenic corridors.`,
        statutoryReference: OUTDOOR_ADVERTISING_BYLAW_CITATION,
        distanceMeters: nearestScenic.distanceMeters,
      });
    }
  }

  // 4. Parks / Public Open Space gate
  let parkTriggered = false;
  if (parksResult.status === 'UNKNOWN_COVERAGE') {
    degradedWarnings.push(
      `Parks / Public Open Space upstream unavailable: ${parksResult.errorReason ?? 'timeout'}.`
    );
  } else {
    const nearestPark = parksResult.items[0];
    if (nearestPark && (nearestPark.insidePark || nearestPark.distanceMeters <= 50)) {
      parkTriggered = true;
      gates.push({
        code: 'OPEN_SPACE_PARK_PROHIBITION',
        severity: 'PROHIBITION',
        title: nearestPark.insidePark
          ? `Inside Public Open Space / Park (${nearestPark.name})`
          : `Within 50m of Public Park (${nearestPark.name})`,
        detail:
          'Public parks and open spaces are designated Areas of Maximum Control where third-party billboards are prohibited.',
        statutoryReference: OUTDOOR_ADVERTISING_BYLAW_CITATION,
        distanceMeters: nearestPark.distanceMeters,
      });
    }
  }

  // 5. Road Centerline & SANRAL jurisdiction
  const nearestRoad = roadResult.items[0] ?? null;
  const sanralJurisdiction = roadResult.items.some(
    (seg) => seg.isSanralJurisdiction && seg.distanceMeters <= 150
  );
  if (roadResult.status === 'UNKNOWN_COVERAGE') {
    gates.push({
      code: 'UPSTREAM_COVERAGE_UNAVAILABLE',
      severity: 'WARNING',
      title: 'Road Centerline & SANRAL Layer Unavailable (UNKNOWN_COVERAGE)',
      detail: `Bounded query to CoCT Road Centerlines failed (${roadResult.errorReason ?? 'timeout'}). SANRAL and arterial frontage could not be verified.`,
      statutoryReference: 'SANRAL Act 7 of 1998 & CoCT Outdoor Advertising By-law',
    });
    degradedWarnings.push(
      `Road Centerlines upstream unavailable: ${roadResult.errorReason ?? 'timeout'}.`
    );
  } else if (sanralJurisdiction) {
    const sanralSeg = roadResult.items.find(
      (seg) => seg.isSanralJurisdiction && seg.distanceMeters <= 150
    );
    gates.push({
      code: 'SANRAL_NATIONAL_ROAD_NOTICE',
      severity: 'NOTICE',
      title: `SANRAL National Road Jurisdiction (${sanralSeg?.routeNumber ?? sanralSeg?.roadName ?? 'National Road'})`,
      detail: `Parcel fronts or lies within 150m of a SANRAL-managed road (${sanralSeg?.mntAuth ?? sanralSeg?.ownrshp ?? 'SANRAL'}). Dual permit authorization from both SANRAL (Act 7 of 1998) and the City of Cape Town is mandatory.`,
      statutoryReference: 'South African National Roads Agency Limited and National Roads Act 7 of 1998',
      distanceMeters: sanralSeg?.distanceMeters ?? null,
    });
  }

  // Resolve final Area of Control
  let controlArea: SignageControlArea = baseMapping.controlArea;
  const elevationReasons: string[] = [];

  if (hpozTriggered) elevationReasons.push('HPOZ overlap');
  if (coastalTriggered) elevationReasons.push('Coastal setback/HWM overlap');
  if (scenicTriggered) elevationReasons.push('Scenic Drive/Route overlap');
  if (parkTriggered) elevationReasons.push('Public Open Space / Park overlap');

  const hasUpstreamCoverageGap =
    scenicResult.status === 'UNKNOWN_COVERAGE' || roadResult.status === 'UNKNOWN_COVERAGE';

  if (elevationReasons.length > 0) {
    controlArea = 'MAXIMUM_CONTROL';
  } else if (hasUpstreamCoverageGap && baseMapping.controlArea !== 'MAXIMUM_CONTROL') {
    controlArea = 'UNKNOWN_COVERAGE';
  }

  const controlAreaRationale =
    elevationReasons.length > 0
      ? `Elevated to Area of Maximum Control due to: ${elevationReasons.join(', ')}. ${baseMapping.bylawBasis}`
      : hasUpstreamCoverageGap && controlArea === 'UNKNOWN_COVERAGE'
        ? `Base zone suggests ${baseMapping.controlArea}, but upstream spatial layers timed out; fail-closed to UNKNOWN_COVERAGE.`
        : baseMapping.bylawBasis;

  // 6. Intersection clearance & sign-to-sign spacing buffers
  const spacing = evaluateIntersectionAndSignSpacing({
    center: input.coordinates,
    roadClass: nearestRoad?.roadClass ?? 'UNCLASSIFIED',
    speedLimitKmh: nearestRoad?.speedLimitKmh ?? null,
    controlArea,
    intersections: input.intersections,
    existingSigns: input.existingSigns,
  });

  if (spacing.intersectionViolation) {
    gates.push({
      code: 'INTERSECTION_CLEARANCE_CONFLICT',
      severity: 'PROHIBITION',
      title: 'Intersection Clearance Setback Violation',
      detail: spacing.advisoryNote,
      statutoryReference: OUTDOOR_ADVERTISING_BYLAW_CITATION,
      distanceMeters: spacing.nearestIntersectionDistanceMeters,
    });
  }
  if (spacing.signSpacingViolation) {
    gates.push({
      code: 'SIGN_SPACING_CONFLICT',
      severity: 'PROHIBITION',
      title: 'Sign-to-Sign Spacing Conflict',
      detail: spacing.advisoryNote,
      statutoryReference: OUTDOOR_ADVERTISING_BYLAW_CITATION,
      distanceMeters: spacing.nearestExistingSignDistanceMeters,
    });
  }

  // 7. Residential DOOH LED light-trespass setback
  const lightTrespass = evaluateResidentialLedLightTrespass(
    input.coordinates,
    input.nearbyResidentialParcels
  );

  if (lightTrespass.status === 'VIOLATION') {
    gates.push({
      code: 'RESIDENTIAL_LED_LIGHT_TRESPASS',
      severity: 'PROHIBITION',
      title: 'Residential DOOH LED Light-Trespass Blocker',
      detail: lightTrespass.advisoryNote,
      statutoryReference: `${OUTDOOR_ADVERTISING_BYLAW_CITATION} (Illuminated Electronic Signs)`,
      distanceMeters: lightTrespass.nearestResidentialDistanceMeters,
    });
  }

  const hasProhibition = gates.some((g) => g.severity === 'PROHIBITION');

  // 8. Sign area envelope & fail-closed lease yield
  const { signAreaEnvelope, indicativeLeaseYield } = calculateSignAreaAndLeaseYield({
    zoningCode: input.zoningCode,
    controlArea,
    extentM2: input.extentM2,
    frontageMeters: input.frontageMeters,
    isProhibited: hasProhibition,
    operatorRateCard: input.operatorRateCard,
  });

  let overallStatus: SignageScreeningStatus;
  if (hasProhibition) {
    overallStatus = 'PROHIBITED_SITE';
  } else if (controlArea === 'UNKNOWN_COVERAGE' || hasUpstreamCoverageGap) {
    overallStatus = 'UNKNOWN_COVERAGE';
  } else if (signAreaEnvelope.status === 'DATA_NOT_RELEASED') {
    overallStatus = 'DATA_NOT_RELEASED';
  } else if (
    controlArea === 'MAXIMUM_CONTROL' ||
    sanralJurisdiction ||
    spacing.status === 'UNKNOWN_COVERAGE' ||
    lightTrespass.status === 'UNKNOWN_COVERAGE'
  ) {
    overallStatus = 'CONDITIONAL_REVIEW_REQUIRED';
  } else {
    overallStatus = 'QUALIFYING_PRE_SCREEN';
  }

  return {
    erfNumber: input.erfNumber,
    suburb,
    coordinates: input.coordinates,
    signFormat,
    controlArea,
    baseZoneControlArea: baseMapping.controlArea,
    controlAreaRationale,
    overallStatus,
    gates,
    hpoz,
    coastal,
    nearestRoad,
    roadSegments: roadResult.items,
    sanralJurisdiction,
    scenicMatches: scenicResult.items,
    parkMatches: parksResult.items,
    spacing,
    lightTrespass,
    signAreaEnvelope,
    indicativeLeaseYield,
    provenance: {
      zoningSource: `CoCT DMS 2015 (${dmsScheduleRepository.version})`,
      hpozDataSource: hpoz.dataSource ?? 'cct-hpoz-static-seed',
      hpozLiveFallbackReason: hpoz.liveFallbackReason ?? null,
      roadCenterlineStatus: roadResult.status,
      scenicCorridorStatus: scenicResult.status,
      parksStatus: parksResult.status,
      coastalSource: 'CoCT Coastal Management By-Law 2020 / NEM:ICMA 100m HWM',
      evaluatedAt,
      hasDegradedUpstream: degradedWarnings.length > 0,
      degradedWarnings,
    },
    statutoryDisclaimer: OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER,
  };
}

// ============================================================================
// CORRIDOR BATCH FILTERING & RANKING
// ============================================================================

export function rankCorridorScreeningCandidates(
  reports: SignagePreScreenReport[],
  filter: CorridorScreeningFilter = {}
): RankedCorridorSite[] {
  const filtered = reports.filter((r) => {
    if (filter.controlAreas && filter.controlAreas.length > 0) {
      if (!filter.controlAreas.includes(r.controlArea)) return false;
    }
    if (filter.roadClasses && filter.roadClasses.length > 0) {
      const cls = r.nearestRoad?.roadClass ?? 'UNCLASSIFIED';
      if (!filter.roadClasses.includes(cls)) return false;
    }
    if (
      typeof filter.minIntersectionClearanceMeters === 'number' &&
      Number.isFinite(filter.minIntersectionClearanceMeters) &&
      filter.minIntersectionClearanceMeters > 0
    ) {
      const dist = r.spacing.nearestIntersectionDistanceMeters;
      if (dist !== null && dist < filter.minIntersectionClearanceMeters) return false;
    }
    if (filter.excludeProhibited && r.overallStatus === 'PROHIBITED_SITE') {
      return false;
    }
    if (filter.excludeSanral && r.sanralJurisdiction) {
      return false;
    }
    return true;
  });

  const scored = filtered.map((report) => {
    const qualifying =
      report.overallStatus === 'QUALIFYING_PRE_SCREEN' ||
      report.overallStatus === 'CONDITIONAL_REVIEW_REQUIRED';
    const permissibleAreaM2 = report.signAreaEnvelope.maxCombinedPermissibleAreaM2 ?? 0;
    const indicativeAnnualYieldZar = report.indicativeLeaseYield.annualNetIndicativeZar;
    return {
      rank: 0,
      report,
      qualifying,
      permissibleAreaM2,
      indicativeAnnualYieldZar,
    };
  });

  scored.sort((a, b) => {
    if (a.qualifying !== b.qualifying) return a.qualifying ? -1 : 1;
    const yieldA = a.indicativeAnnualYieldZar ?? -1;
    const yieldB = b.indicativeAnnualYieldZar ?? -1;
    if (yieldA !== yieldB) return yieldB - yieldA;
    if (a.permissibleAreaM2 !== b.permissibleAreaM2) {
      return b.permissibleAreaM2 - a.permissibleAreaM2;
    }
    return a.report.erfNumber.localeCompare(b.report.erfNumber);
  });

  return scored.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}
