/**
 * ============================================================
 * FILE: src/services/planning/ParcelSignageScreenerService.ts
 * PURPOSE:
 *   Thin view-model adapter over the unified SignageControlAreaService and
 *   signageSpatialAdapter for parcel-level outdoor advertising Area of Control
 *   screening under the City of Cape Town Outdoor Advertising and Signage
 *   By-law (2001, as amended).
 *
 * RESPONSIBILITIES:
 *   - Delegate all Schedule 1 base-zone classification, coastal setback checks,
 *     and end-to-end parcel screening to SignageControlAreaService so every
 *     UI surface and PDF dossier emits identical Area of Control verdicts and
 *     statutory blockers.
 *   - Delegate all bounded ArcGIS spatial queries and TTL caching to
 *     signageSpatialAdapter (zero duplicate ArcGIS fetch or cache code).
 *   - Enforce EPSG:4326 [longitude, latitude] validation and reject Null-Island
 *     [0, 0] before issuing any spatial query.
 *   - Project SignageScreeningResult into the SignageControlEvaluationResult
 *     view model consumed by SignageEligibilityCard and
 *     SignageEligibilityCompactCard.
 *
 * ARCHITECTURE ROLE:
 *   Thin compatibility adapter consumed by SignageEligibilityCard
 *   (ParcelDetailPage Zoning tab) and SignageEligibilityCompactCard
 *   (RightDetailDrawer Planning section on MapPage). Zero Express, Firebase,
 *   or browser DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - classifyBaseZoningControlArea() -> delegates to classifyBaseZoneControlArea()
 *   - evaluateCoastalSignageOverlay() -> delegates to evaluateCoastalOverlapDetails()
 *   - queryNearestRoadFrontage() -> delegates to queryBoundedRoadCenterlines()
 *   - queryScenicOverlayProximity() -> delegates to queryBoundedScenicOverlays()
 *   - evaluateParcelSignageControl() -> delegates to SignageControlAreaService.screenParcel()
 *   - clearSignageQueryCache() -> delegates to clearSignageSpatialCache()
 *   - ParcelSignageScreenerService
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, COCT_AGSEXT_THEME_BASE, COCT_AGSEXT_FAILOVER_BASE)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../permitwise/DmsScheduleRepository (type DmsZoneCategory)
 *   - ./hpozLiveAdapter (type HeritageStatusResult, type HpozLiveDeps)
 *   - ./signageSpatialAdapter (bounded ArcGIS queries & cache)
 *   - ./SignageControlAreaService (canonical unified screening engine)
 *
 * DATA FLOW:
 *   Input:  SignageEvaluationInput { lngLat, zoningCode, erfNumber?, parcelId? }
 *   Output: SignageControlEvaluationResult projected from SignageScreeningResult
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Refactored into a thin view-model adapter over the unified
 *     SignageControlAreaService and signageSpatialAdapter, removing duplicate
 *     zoning tables, coastal polygon checks, ArcGIS fetchers, and caches, and
 *     adding unified 15m public-park and 100m scenic-drive prohibitions.
 *   - 2026-12-31: Initial release for parcel-level signage control screener.
 *
 * AI AGENT NOTES:
 *   - Do not reintroduce duplicate zoning tables, ArcGIS fetchers, or caches here.
 *   - All screening rules live exclusively in SignageControlAreaService.ts and
 *     signageSpatialAdapter.ts.
 * ============================================================
 */

import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
} from '../../registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import type { DmsZoneCategory } from '../permitwise/DmsScheduleRepository';
import type { HeritageStatusResult, HpozLiveDeps } from './hpozLiveAdapter';
import {
  clearSignageSpatialCache,
  queryBoundedRoadCenterlines,
  queryBoundedScenicOverlays,
  type SignageSpatialDeps,
} from './signageSpatialAdapter';
import {
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
  PUBLIC_PARK_PROHIBITION_BUFFER_METERS,
  SCENIC_DRIVE_PROHIBITION_BUFFER_METERS,
  SignageControlAreaService,
  classifyBaseZoneControlArea,
  evaluateCoastalOverlapDetails,
  type SignageControlArea as UnifiedControlArea,
  type SignageScreeningResult,
} from './SignageControlAreaService';

export type SignageControlArea = 'MAXIMUM' | 'PARTIAL' | 'MINIMUM' | 'UNKNOWN_COVERAGE';

export type SignageOverallVerdict =
  | 'PROHIBITED_OR_RESTRICTED'
  | 'CONDITIONAL_REVIEW'
  | 'UNKNOWN_COVERAGE';

export type SignageOverlayCheckStatus =
  | 'VERIFIED_CLEAR'
  | 'TRIGGERED'
  | 'STATIC_FALLBACK'
  | 'UNKNOWN_COVERAGE';

export type SignageBlockerCode =
  | 'HPOZ_PROHIBITION'
  | 'HPOZ_BUFFER_50M'
  | 'COASTAL_SETBACK_PROHIBITION'
  | 'SCENIC_DRIVE_PROHIBITION'
  | 'SCENIC_ROUTE_PROHIBITION'
  | 'PARK_OPEN_SPACE_PROHIBITION'
  | 'SANRAL_ROAD_FRONTAGE'
  | 'MAXIMUM_CONTROL_ZONE';

export interface SignageStatutoryBlocker {
  code: SignageBlockerCode;
  severity: 'HARD_BLOCKER' | 'ADVISORY';
  title: string;
  detail: string;
  statutoryRef: string;
  provenance: string;
}

export interface SignageOverlayCheck {
  id: 'hpoz' | 'coastal' | 'scenicDrives' | 'scenicRoutes' | 'parks' | 'roadCenterline';
  label: string;
  status: SignageOverlayCheckStatus;
  source: string;
  detail: string;
  isStaticFallback?: boolean;
}

export interface NearestRoadFrontage {
  status: 'VERIFIED' | 'NONE_IN_RADIUS' | 'UNKNOWN_COVERAGE';
  roadName: string | null;
  roadClassCode: string | null;
  speedLimitKmh: number | null;
  maintenanceAuthority: string | null;
  ownership: string | null;
  distanceMeters: number | null;
  isSanral: boolean;
  isFreewayOrNational: boolean;
  sourceUrl: string;
  provenanceNote: string;
}

export interface ScenicProximityMatch {
  layer: 'scenicDrives' | 'scenicRoutes';
  name: string;
  routeClass: string | null;
  distanceMeters: number;
}

export interface BaseZoningSignageClassification {
  rawZoningCode: string | null;
  resolvedZoneCode: string | null;
  resolvedZoneName: string | null;
  resolvedCategory: DmsZoneCategory | null;
  controlArea: SignageControlArea;
  rationale: string;
  bylawRef: string;
}

export interface SignageEvaluationInput {
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined;
  zoningCode?: string | null;
  erfNumber?: string | null;
  parcelId?: string | null;
}

export interface SignageEvaluationDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
  /** Pre-computed HPOZ result (skips redundant HPOZ query when provided). */
  precomputedHeritage?: HeritageStatusResult | null;
  /** Optional override deps forwarded to evaluateHeritageLive. */
  hpozDeps?: HpozLiveDeps;
  /** Road centerline query radius in meters (default: 250m, unified with SignageControlAreaService). */
  roadSearchRadiusMeters?: number;
}

export interface SignageControlEvaluationResult {
  controlArea: SignageControlArea;
  baseControlArea: SignageControlArea;
  overallVerdict: SignageOverallVerdict;
  escalatedByOverlay: boolean;
  hasUnverifiedOverlays: boolean;
  baseZoning: BaseZoningSignageClassification;
  blockers: SignageStatutoryBlocker[];
  roadFrontage: NearestRoadFrontage;
  scenicMatches: ScenicProximityMatch[];
  overlayChecks: SignageOverlayCheck[];
  hpozDataSource: 'cct-odp-split3-live' | 'cct-hpoz-static-seed' | 'unavailable';
  hpozFallbackReason: string | null;
  statutoryDisclaimer: string;
  evaluatedAt: string;
  coordinates: [number, number] | null;
}

export interface CoastalSignageOverlayResult {
  triggered: boolean;
  matchedHazards: Array<{
    hazardId: string;
    reach: string;
    gazetteRef: string;
    regulatoryNotice: string;
  }>;
}

export const SIGNAGE_STATUTORY_DISCLAIMER = OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER;

const DEFAULT_ROAD_QUERY_RADIUS_METERS = 250;
const DEFAULT_SCENIC_QUERY_RADIUS_METERS = 150;

function mapUnifiedControlArea(area: UnifiedControlArea): SignageControlArea {
  switch (area) {
    case 'MAXIMUM_CONTROL':
      return 'MAXIMUM';
    case 'PARTIAL_CONTROL':
      return 'PARTIAL';
    case 'MINIMUM_CONTROL':
      return 'MINIMUM';
    default:
      return 'UNKNOWN_COVERAGE';
  }
}

function buildBrowserProxyUrlTransformer(customFetch?: typeof fetch): ((url: string) => string) | undefined {
  if (customFetch) return undefined;
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  if (!isBrowser) return undefined;
  return (targetUrl: string) => {
    if (
      targetUrl.startsWith(COCT_AGSEXT_THEME_BASE) ||
      targetUrl.startsWith(COCT_AGSEXT_FAILOVER_BASE)
    ) {
      return `/api/proxy?url=${encodeURIComponent(targetUrl)}`;
    }
    return targetUrl;
  };
}

function toSpatialDeps(deps: SignageEvaluationDeps): SignageSpatialDeps {
  return {
    fetchImpl: deps.fetchImpl,
    now: deps.now,
    timeoutMs: deps.timeoutMs,
    signal: deps.signal,
    bypassCache: deps.bypassCache,
    urlTransformer: buildBrowserProxyUrlTransformer(deps.fetchImpl),
  };
}

export function clearSignageQueryCache(): void {
  clearSignageSpatialCache();
}

/**
 * Delegates base DMS 2015 zoning classification to the canonical
 * `classifyBaseZoneControlArea()` schedule table in SignageControlAreaService.
 */
export function classifyBaseZoningControlArea(
  zoningCode?: string | null,
): BaseZoningSignageClassification {
  const raw = typeof zoningCode === 'string' && zoningCode.trim().length > 0 ? zoningCode.trim() : null;
  const unified = classifyBaseZoneControlArea(raw);
  const controlArea = mapUnifiedControlArea(unified.controlArea);
  const tierLabel =
    controlArea === 'MAXIMUM'
      ? ' (Maximum Control)'
      : controlArea === 'PARTIAL'
        ? ' (Partial Control)'
        : controlArea === 'MINIMUM'
          ? ' (Minimum Control)'
          : '';

  return {
    rawZoningCode: raw,
    resolvedZoneCode: unified.normalizedCode,
    resolvedZoneName: unified.zoneName,
    resolvedCategory: unified.zoneCategory,
    controlArea,
    rationale: unified.statutoryBasis,
    bylawRef: `CoCT Outdoor Advertising & Signage By-law Schedule 1${tierLabel}`,
  };
}

/**
 * Delegates coastal setback & 100m High-Water Mark polygon evaluation to
 * SignageControlAreaService.
 */
export function evaluateCoastalSignageOverlay(
  lngLat: [number, number],
): CoastalSignageOverlayResult {
  const details = evaluateCoastalOverlapDetails(lngLat);
  return {
    triggered: details.triggered,
    matchedHazards: details.matchedHazards,
  };
}

interface ScenicLayerQueryOutcome {
  status: 'VERIFIED_CLEAR' | 'TRIGGERED' | 'UNKNOWN_COVERAGE';
  matches: ScenicProximityMatch[];
  errorReason: string | null;
}

/**
 * Delegates bounded single-parcel Scenic Drives (`ODP_SPLIT_12/34`) and
 * Scenic Routes (`ODP_SPLIT_6/5`) queries to signageSpatialAdapter.
 */
export async function queryScenicOverlayProximity(
  lngLat: [number, number],
  deps: SignageEvaluationDeps = {},
): Promise<{
  scenicDrives: ScenicLayerQueryOutcome;
  scenicRoutes: ScenicLayerQueryOutcome;
}> {
  const res = await queryBoundedScenicOverlays(
    lngLat,
    DEFAULT_SCENIC_QUERY_RADIUS_METERS,
    toSpatialDeps(deps),
  );
  if (res.status === 'UNKNOWN_COVERAGE') {
    const failed: ScenicLayerQueryOutcome = {
      status: 'UNKNOWN_COVERAGE',
      matches: [],
      errorReason: res.failureReason,
    };
    return { scenicDrives: failed, scenicRoutes: failed };
  }

  const driveMatches: ScenicProximityMatch[] = [];
  const routeMatches: ScenicProximityMatch[] = [];
  for (const rec of res.records) {
    const item: ScenicProximityMatch = {
      layer: rec.category === 'SCENIC_DRIVE' ? 'scenicDrives' : 'scenicRoutes',
      name: rec.name,
      routeClass: rec.routeClass,
      distanceMeters: 0,
    };
    if (rec.category === 'SCENIC_DRIVE') {
      driveMatches.push(item);
    } else {
      routeMatches.push(item);
    }
  }

  return {
    scenicDrives: {
      status: driveMatches.length > 0 ? 'TRIGGERED' : 'VERIFIED_CLEAR',
      matches: driveMatches,
      errorReason: null,
    },
    scenicRoutes: {
      status: routeMatches.length > 0 ? 'TRIGGERED' : 'VERIFIED_CLEAR',
      matches: routeMatches,
      errorReason: null,
    },
  };
}

/**
 * Delegates bounded single-parcel Road Centerline (`ODP_SPLIT_6/8`) queries
 * to signageSpatialAdapter.
 */
export async function queryNearestRoadFrontage(
  lngLat: [number, number],
  deps: SignageEvaluationDeps = {},
): Promise<NearestRoadFrontage> {
  const radiusMeters = deps.roadSearchRadiusMeters ?? DEFAULT_ROAD_QUERY_RADIUS_METERS;
  const res = await queryBoundedRoadCenterlines(lngLat, radiusMeters, toSpatialDeps(deps));

  if (res.status === 'UNKNOWN_COVERAGE') {
    return {
      status: 'UNKNOWN_COVERAGE',
      roadName: null,
      roadClassCode: null,
      speedLimitKmh: null,
      maintenanceAuthority: null,
      ownership: null,
      distanceMeters: null,
      isSanral: false,
      isFreewayOrNational: false,
      sourceUrl: res.endpointUrl,
      provenanceNote: `Road centerline layer unreachable (${res.failureReason ?? 'upstream error'}). Road-frontage and SANRAL jurisdiction marked UNKNOWN_COVERAGE.`,
    };
  }

  if (res.records.length === 0) {
    return {
      status: 'NONE_IN_RADIUS',
      roadName: null,
      roadClassCode: null,
      speedLimitKmh: null,
      maintenanceAuthority: null,
      ownership: null,
      distanceMeters: null,
      isSanral: false,
      isFreewayOrNational: false,
      sourceUrl: res.endpointUrl,
      provenanceNote: `No road centerline feature returned within ${radiusMeters}m bounded parcel envelope (CoCT ODP_SPLIT_6/8).`,
    };
  }

  const sanralSeg = res.records.find((s) => s.isSanral) ?? null;
  const arterialSeg = res.records.find((s) => s.isArterialOrFreeway) ?? null;
  const active = sanralSeg ?? arterialSeg ?? res.records[0];

  return {
    status: 'VERIFIED',
    roadName: active.streetName ?? active.routeNumber,
    roadClassCode: active.prowClassCode,
    speedLimitKmh: active.speedLimitKmh,
    maintenanceAuthority: active.maintenanceAuthority,
    ownership: active.ownership,
    distanceMeters: null,
    isSanral: active.isSanral,
    isFreewayOrNational: active.isSanral || active.isArterialOrFreeway,
    sourceUrl: res.endpointUrl,
    provenanceNote: active.isSanral
      ? 'Nearest road centerline is SANRAL-controlled (CoCT ODP_SPLIT_6/8). SANRAL Act advertising restrictions apply.'
      : 'Nearest road centerline retrieved via bounded single-parcel query (CoCT ODP_SPLIT_6/8).',
  };
}

function projectScreeningResultToViewModel(
  screening: SignageScreeningResult,
  rawZoningCode?: string | null,
): SignageControlEvaluationResult {
  const baseZoning = classifyBaseZoningControlArea(rawZoningCode ?? screening.zoningCode);
  const controlArea = mapUnifiedControlArea(screening.controlArea);
  const baseControlArea = mapUnifiedControlArea(screening.baseZoneControlArea);
  const escalatedByOverlay = controlArea === 'MAXIMUM' && baseControlArea !== 'MAXIMUM';

  const blockers: SignageStatutoryBlocker[] = [];
  const overlayChecks: SignageOverlayCheck[] = [];

  // 1. Base zone blocker
  const baseGate = screening.prohibitionGates.find((g) => g.gateId === 'BASE_ZONE');
  if (baseGate && baseGate.triggered && baseGate.severity === 'HARD_PROHIBITION') {
    blockers.push({
      code: 'MAXIMUM_CONTROL_ZONE',
      severity: 'HARD_BLOCKER',
      title: baseGate.title,
      detail: baseGate.detail,
      statutoryRef: baseGate.statutoryBasis,
      provenance: baseGate.provenance,
    });
  }

  // 2. HPOZ overlay
  const hpozGate = screening.prohibitionGates.find((g) => g.gateId === 'HPOZ');
  const hpozIsStaticFallback = screening.heritageProvenance.dataSource === 'cct-hpoz-static-seed';
  const hpozSourceLabel = hpozIsStaticFallback
    ? 'CoCT HPOZ Static Fallback Seed (live ODP_SPLIT_3/3 unreachable)'
    : 'CoCT ODP_SPLIT_3/3 (Live HPOZ)';

  if (screening.heritageProvenance.verdict === 'INSIDE_MAPPED_HPOZ' && hpozGate) {
    blockers.push({
      code: 'HPOZ_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: hpozGate.title,
      detail: hpozGate.detail,
      statutoryRef: hpozGate.statutoryBasis,
      provenance: hpozSourceLabel,
    });
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: 'TRIGGERED',
      source: hpozSourceLabel,
      detail: hpozGate.detail,
      isStaticFallback: hpozIsStaticFallback,
    });
  } else if (screening.heritageProvenance.verdict === 'WITHIN_50M_BUFFER' && hpozGate) {
    blockers.push({
      code: 'HPOZ_BUFFER_50M',
      severity: 'ADVISORY',
      title: hpozGate.title,
      detail: hpozGate.detail,
      statutoryRef: hpozGate.statutoryBasis,
      provenance: hpozSourceLabel,
    });
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: hpozIsStaticFallback ? 'STATIC_FALLBACK' : 'TRIGGERED',
      source: hpozSourceLabel,
      detail: hpozGate.detail,
      isStaticFallback: hpozIsStaticFallback,
    });
  } else if (screening.heritageProvenance.verdict === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: 'UNKNOWN_COVERAGE',
      source: hpozSourceLabel,
      detail: hpozGate?.detail ?? 'HPOZ coverage unavailable.',
      isStaticFallback: hpozIsStaticFallback,
    });
  } else {
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: hpozIsStaticFallback ? 'STATIC_FALLBACK' : 'VERIFIED_CLEAR',
      source: hpozSourceLabel,
      detail: hpozIsStaticFallback
        ? `Outside static HPOZ seed extent; live ODP_SPLIT_3/3 unavailable (${screening.heritageProvenance.liveFallbackReason ?? 'timeout'}). Verify full HPOZ coverage manually.`
        : 'Outside mapped live HPOZ polygons and 50m buffer.',
      isStaticFallback: hpozIsStaticFallback,
    });
  }

  // 3. Coastal setback & 100m HWM overlay
  const coastalGate = screening.prohibitionGates.find((g) => g.gateId === 'COASTAL_SETBACK');
  if (coastalGate && coastalGate.triggered && coastalGate.severity === 'HARD_PROHIBITION') {
    blockers.push({
      code: 'COASTAL_SETBACK_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: coastalGate.title,
      detail: coastalGate.detail,
      statutoryRef: coastalGate.statutoryBasis,
      provenance: coastalGate.provenance,
    });
    overlayChecks.push({
      id: 'coastal',
      label: 'Coastal Setback & 100m HWM',
      status: 'TRIGGERED',
      source: coastalGate.statutoryBasis,
      detail: coastalGate.detail,
    });
  } else if (coastalGate && coastalGate.triggered) {
    overlayChecks.push({
      id: 'coastal',
      label: 'Coastal Setback & 100m HWM',
      status: 'TRIGGERED',
      source: coastalGate.statutoryBasis,
      detail: coastalGate.detail,
    });
  } else {
    overlayChecks.push({
      id: 'coastal',
      label: 'Coastal Setback & 100m HWM',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT Coastal Management By-Law 2020 (promulgated polygons)',
      detail: coastalGate?.detail ?? 'Outside mapped coastal setback and 100m High-Water Mark polygons.',
    });
  }

  // 4 & 5. Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5)
  const scenicUnknownGate = screening.prohibitionGates.find(
    (g) => (g.gateId === 'SCENIC_DRIVE' || g.gateId === 'SCENIC_ROUTE') && g.status === 'UNKNOWN_COVERAGE',
  );
  const scenicDriveGate = screening.prohibitionGates.find(
    (g) => g.gateId === 'SCENIC_DRIVE' && g.triggered,
  );
  const scenicRouteGate = screening.prohibitionGates.find(
    (g) => g.gateId === 'SCENIC_ROUTE' && g.triggered,
  );

  if (scenicUnknownGate) {
    overlayChecks.push({
      id: 'scenicDrives',
      label: 'Scenic Drives (ODP_SPLIT_12/34)',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_12/34',
      detail: scenicUnknownGate.detail,
    });
    overlayChecks.push({
      id: 'scenicRoutes',
      label: 'Scenic Routes (ODP_SPLIT_6/5)',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_6/5',
      detail: scenicUnknownGate.detail,
    });
  } else {
    if (scenicDriveGate) {
      blockers.push({
        code: 'SCENIC_DRIVE_PROHIBITION',
        severity: 'HARD_BLOCKER',
        title: scenicDriveGate.title,
        detail: scenicDriveGate.detail,
        statutoryRef: scenicDriveGate.statutoryBasis,
        provenance: 'CoCT Live ODP_SPLIT_12/FeatureServer/34',
      });
      overlayChecks.push({
        id: 'scenicDrives',
        label: 'Scenic Drives (ODP_SPLIT_12/34)',
        status: 'TRIGGERED',
        source: 'CoCT ODP_SPLIT_12/34',
        detail: scenicDriveGate.detail,
      });
    } else {
      overlayChecks.push({
        id: 'scenicDrives',
        label: 'Scenic Drives (ODP_SPLIT_12/34)',
        status: 'VERIFIED_CLEAR',
        source: 'CoCT ODP_SPLIT_12/34',
        detail: `No proclaimed Scenic Drive within ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m.`,
      });
    }

    if (scenicRouteGate) {
      blockers.push({
        code: 'SCENIC_ROUTE_PROHIBITION',
        severity: 'HARD_BLOCKER',
        title: scenicRouteGate.title,
        detail: scenicRouteGate.detail,
        statutoryRef: scenicRouteGate.statutoryBasis,
        provenance: 'CoCT Live ODP_SPLIT_6/FeatureServer/5',
      });
      overlayChecks.push({
        id: 'scenicRoutes',
        label: 'Scenic Routes (ODP_SPLIT_6/5)',
        status: 'TRIGGERED',
        source: 'CoCT ODP_SPLIT_6/5',
        detail: scenicRouteGate.detail,
      });
    } else {
      overlayChecks.push({
        id: 'scenicRoutes',
        label: 'Scenic Routes (ODP_SPLIT_6/5)',
        status: 'VERIFIED_CLEAR',
        source: 'CoCT ODP_SPLIT_6/5',
        detail: `No designated Scenic Route within ${SCENIC_DRIVE_PROHIBITION_BUFFER_METERS}m.`,
      });
    }
  }

  // 6. Public Parks & Open Space (ODP_SPLIT_2/3)
  const parkGate = screening.prohibitionGates.find((g) => g.gateId === 'PARK_OPEN_SPACE');
  if (parkGate?.status === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'parks',
      label: 'Public Parks & Open Space (ODP_SPLIT_2/3)',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_2/3',
      detail: parkGate.detail,
    });
  } else if (parkGate?.triggered) {
    blockers.push({
      code: 'PARK_OPEN_SPACE_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: parkGate.title,
      detail: parkGate.detail,
      statutoryRef: parkGate.statutoryBasis,
      provenance: 'CoCT Live ODP_SPLIT_2/FeatureServer/3',
    });
    overlayChecks.push({
      id: 'parks',
      label: 'Public Parks & Open Space (ODP_SPLIT_2/3)',
      status: 'TRIGGERED',
      source: 'CoCT ODP_SPLIT_2/3',
      detail: parkGate.detail,
    });
  } else {
    overlayChecks.push({
      id: 'parks',
      label: 'Public Parks & Open Space (ODP_SPLIT_2/3)',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT ODP_SPLIT_2/3',
      detail:
        parkGate?.detail ??
        `No mapped public park within ${PUBLIC_PARK_PROHIBITION_BUFFER_METERS}m buffer.`,
    });
  }

  // 7. Road Centerline & SANRAL authority (ODP_SPLIT_6/8)
  const rf = screening.roadFrontage;
  const roadFrontage: NearestRoadFrontage =
    rf.status === 'UNKNOWN_COVERAGE'
      ? {
          status: 'UNKNOWN_COVERAGE',
          roadName: null,
          roadClassCode: null,
          speedLimitKmh: null,
          maintenanceAuthority: null,
          ownership: null,
          distanceMeters: null,
          isSanral: false,
          isFreewayOrNational: false,
          sourceUrl: rf.endpointUrl,
          provenanceNote: `Road centerline layer unreachable (${rf.failureReason ?? 'upstream error'}). Road-frontage and SANRAL jurisdiction marked UNKNOWN_COVERAGE.`,
        }
      : rf.segmentsInspected === 0
        ? {
            status: 'NONE_IN_RADIUS',
            roadName: null,
            roadClassCode: null,
            speedLimitKmh: null,
            maintenanceAuthority: null,
            ownership: null,
            distanceMeters: null,
            isSanral: false,
            isFreewayOrNational: false,
            sourceUrl: rf.endpointUrl,
            provenanceNote:
              'No road centerline feature returned within bounded parcel envelope (CoCT ODP_SPLIT_6/8).',
          }
        : {
            status: 'VERIFIED',
            roadName: rf.primaryRoadName ?? rf.routeNumber,
            roadClassCode: rf.roadClassCode,
            speedLimitKmh: rf.speedLimitKmh,
            maintenanceAuthority: rf.maintenanceAuthority,
            ownership: rf.ownership,
            distanceMeters: rf.distanceToNearestRoadMeters,
            isSanral: rf.sanralJurisdiction,
            isFreewayOrNational: rf.sanralJurisdiction || rf.isArterialOrFreeway,
            sourceUrl: rf.endpointUrl,
            provenanceNote: rf.sanralJurisdiction
              ? rf.sanralNotice ??
                'Nearest road centerline is SANRAL-controlled (CoCT ODP_SPLIT_6/8). SANRAL Act advertising restrictions apply.'
              : 'Nearest road centerline retrieved via bounded single-parcel query (CoCT ODP_SPLIT_6/8).',
          };

  if (roadFrontage.status === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'roadCenterline',
      label: 'Road Frontage & SANRAL Authority',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_6/8',
      detail: roadFrontage.provenanceNote,
    });
  } else if (roadFrontage.isSanral) {
    blockers.push({
      code: 'SANRAL_ROAD_FRONTAGE',
      severity: 'HARD_BLOCKER',
      title: `SANRAL-controlled road frontage (${roadFrontage.roadName ?? roadFrontage.roadClassCode ?? 'National Road'})`,
      detail:
        rf.sanralNotice ??
        'Adjacent road frontage is under SANRAL jurisdiction. Outdoor advertising visible from a national road requires written SANRAL approval under Section 50 of the SANRAL Act (Act 7 of 1998) in addition to municipal consent.',
      statutoryRef: 'SANRAL Act 7 of 1998 Section 50 / CoCT Signage By-law',
      provenance: `CoCT ODP_SPLIT_6/8 (${roadFrontage.maintenanceAuthority ?? roadFrontage.ownership ?? 'SANRAL'})`,
    });
    overlayChecks.push({
      id: 'roadCenterline',
      label: 'Road Frontage & SANRAL Authority',
      status: 'TRIGGERED',
      source: 'CoCT ODP_SPLIT_6/8',
      detail: `Nearest road (${roadFrontage.roadName ?? 'unnamed'}, ${roadFrontage.distanceMeters ?? '—'}m) is SANRAL-maintained.`,
    });
  } else {
    overlayChecks.push({
      id: 'roadCenterline',
      label: 'Road Frontage & SANRAL Authority',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT ODP_SPLIT_6/8',
      detail:
        roadFrontage.status === 'VERIFIED'
          ? `Nearest road: ${roadFrontage.roadName ?? 'Unnamed road'} (Class ${roadFrontage.roadClassCode ?? 'N/A'}, ${roadFrontage.maintenanceAuthority ?? roadFrontage.ownership ?? 'Municipal'}).`
          : roadFrontage.provenanceNote,
    });
  }

  const scenicMatches: ScenicProximityMatch[] = screening.scenicMatches.map((m) => ({
    layer: m.category === 'SCENIC_DRIVE' ? 'scenicDrives' : 'scenicRoutes',
    name: m.name,
    routeClass: m.routeClass,
    distanceMeters: m.distanceMeters,
  }));

  const hasUnverifiedOverlays = overlayChecks.some(
    (c) => c.status === 'UNKNOWN_COVERAGE' || c.status === 'STATIC_FALLBACK',
  );
  const hasHardBlocker = blockers.some((b) => b.severity === 'HARD_BLOCKER');

  let overallVerdict: SignageOverallVerdict;
  if (controlArea === 'UNKNOWN_COVERAGE') {
    overallVerdict = 'UNKNOWN_COVERAGE';
  } else if (hasHardBlocker || screening.complianceStatus === 'PROHIBITED') {
    overallVerdict = 'PROHIBITED_OR_RESTRICTED';
  } else if (hasUnverifiedOverlays || screening.complianceStatus === 'UNKNOWN_COVERAGE') {
    overallVerdict = 'UNKNOWN_COVERAGE';
  } else {
    overallVerdict = 'CONDITIONAL_REVIEW';
  }

  return {
    controlArea,
    baseControlArea,
    overallVerdict,
    escalatedByOverlay,
    hasUnverifiedOverlays,
    baseZoning,
    blockers,
    roadFrontage,
    scenicMatches,
    overlayChecks,
    hpozDataSource: screening.heritageProvenance.dataSource ?? 'unavailable',
    hpozFallbackReason: screening.heritageProvenance.liveFallbackReason,
    statutoryDisclaimer: screening.statutoryDisclaimer,
    evaluatedAt: screening.screenedAt,
    coordinates: screening.coordinates,
  };
}

/**
 * Evaluates parcel-level outdoor advertising Area of Control, statutory
 * prohibition blockers, and road-frontage eligibility by delegating to the
 * unified SignageControlAreaService engine.
 */
export async function evaluateParcelSignageControl(
  input: SignageEvaluationInput,
  deps: SignageEvaluationDeps = {},
): Promise<SignageControlEvaluationResult> {
  const nowFn = deps.now ?? (() => new Date());
  const evaluatedAt = nowFn().toISOString();
  const baseZoning = classifyBaseZoningControlArea(input.zoningCode);
  const coords = extractValidLngLat(input.lngLat, NULL_ISLAND_EPSILON_1E4);

  if (!coords) {
    return {
      controlArea: 'UNKNOWN_COVERAGE',
      baseControlArea: baseZoning.controlArea,
      overallVerdict: 'UNKNOWN_COVERAGE',
      escalatedByOverlay: false,
      hasUnverifiedOverlays: true,
      baseZoning,
      blockers: [],
      roadFrontage: {
        status: 'UNKNOWN_COVERAGE',
        roadName: null,
        roadClassCode: null,
        speedLimitKmh: null,
        maintenanceAuthority: null,
        ownership: null,
        distanceMeters: null,
        isSanral: false,
        isFreewayOrNational: false,
        sourceUrl: COCT_ODP_LAYERS.roadCenterline.url,
        provenanceNote:
          'Coordinates invalid or Null-Island [0, 0] rejected (EPSG:4326 required). Road frontage could not be evaluated.',
      },
      scenicMatches: [],
      overlayChecks: [
        {
          id: 'hpoz',
          label: 'Heritage Protection Overlay (HPOZ)',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT ODP_SPLIT_3/3',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate HPOZ overlap.',
        },
        {
          id: 'coastal',
          label: 'Coastal Setback & 100m HWM',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT Coastal Management By-Law 2020',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate coastal setback overlap.',
        },
        {
          id: 'scenicDrives',
          label: 'Scenic Drives (ODP_SPLIT_12/34)',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT ODP_SPLIT_12/34',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate Scenic Drive proximity.',
        },
        {
          id: 'scenicRoutes',
          label: 'Scenic Routes (ODP_SPLIT_6/5)',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT ODP_SPLIT_6/5',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate Scenic Route proximity.',
        },
        {
          id: 'parks',
          label: 'Public Parks & Open Space (ODP_SPLIT_2/3)',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT ODP_SPLIT_2/3',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate Public Park proximity.',
        },
        {
          id: 'roadCenterline',
          label: 'Road Frontage & SANRAL Authority',
          status: 'UNKNOWN_COVERAGE',
          source: 'CoCT ODP_SPLIT_6/8',
          detail: 'Valid EPSG:4326 parcel coordinates required to evaluate nearest road authority.',
        },
      ],
      hpozDataSource: 'unavailable',
      hpozFallbackReason: 'Invalid or Null-Island [0, 0] coordinates rejected.',
      statutoryDisclaimer: SIGNAGE_STATUTORY_DISCLAIMER,
      evaluatedAt,
      coordinates: null,
    };
  }

  const spatialDeps = toSpatialDeps(deps);
  const hpozDeps: HpozLiveDeps = {
    fetchImpl: deps.fetchImpl,
    now: nowFn,
    timeoutMs: deps.timeoutMs,
    bypassCache: deps.bypassCache,
    ...deps.hpozDeps,
  };

  const screening = await SignageControlAreaService.screenParcel(
    {
      coordinates: coords,
      zoningCode: input.zoningCode,
      erfNumber: input.erfNumber,
      parcelId: input.parcelId,
    },
    {
      spatialDeps,
      hpozDeps,
      prefetched:
        deps.precomputedHeritage !== undefined && deps.precomputedHeritage !== null
          ? { heritage: deps.precomputedHeritage }
          : undefined,
    },
  );

  return projectScreeningResultToViewModel(screening, input.zoningCode);
}

export const ParcelSignageScreenerService = {
  classifyBaseZoningControlArea,
  evaluateCoastalSignageOverlay,
  queryScenicOverlayProximity,
  queryNearestRoadFrontage,
  evaluateParcelSignageControl,
  clearSignageQueryCache,
};
