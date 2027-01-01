/**
 * ============================================================
 * FILE: src/services/planning/ParcelSignageScreenerService.ts
 * PURPOSE:
 *   Pure-TypeScript parcel-level outdoor advertising and signage Area of
 *   Control classifier and statutory prohibition screener under the City
 *   of Cape Town Outdoor Advertising and Signage By-law (2001, as amended).
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [longitude, latitude] validation and reject Null-Island
 *     [0, 0] coordinates via src/utils/coordinateGuards.ts.
 *   - Map CoCT DMS 2015 base zones (data/statutory/coct-dms-2015.json via
 *     DmsScheduleRepository) into Areas of Maximum, Partial, or Minimum Control.
 *   - Evaluate statutory prohibition/escalation overlays:
 *       1. Heritage Protection Overlay Zones (HPOZ) via hpozLiveAdapter.ts
 *       2. Promulgated Coastal Setback & 100m High-Water Mark polygons via
 *          coctEnvironmentalHazards.ts
 *       3. Live CoCT Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes
 *          (ODP_SPLIT_6/5) via bounded single-parcel envelope queries
 *   - Execute a single-parcel bounded spatial query against CoCT Road
 *     Centerlines (ODP_SPLIT_6/8) to report nearest road class
 *     (PROW_CLSF_CODE), speed limit (SPD_LMT), and SANRAL maintenance
 *     authority (MNT_AUTH, OWNRSHP) without bulk-proxying the full layer.
 *   - Fail closed to UNKNOWN_COVERAGE whenever zoning is missing/unrecognized
 *     or upstream GIS layers time out or fail, and never claim a parcel is
 *     cleared for signage.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by SignageEligibilityCard (ParcelDetailPage
 *   Zoning tab) and SignageEligibilityCompactCard (RightDetailDrawer Planning
 *   section on MapPage). Zero Express, Firebase, or browser DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - classifyBaseZoningControlArea()
 *   - evaluateCoastalSignageOverlay()
 *   - queryNearestRoadFrontage()
 *   - queryScenicOverlayProximity()
 *   - evaluateParcelSignageControl()
 *   - clearSignageQueryCache()
 *   - ParcelSignageScreenerService
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/point-to-line-distance, @turf/helpers
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../data/coctEnvironmentalHazards (COCT_ENVIRONMENTAL_HAZARDS)
 *   - ../permitwise/DmsScheduleRepository (getZoneRules)
 *   - ./hpozLiveAdapter (evaluateHeritageLive)
 *
 * DATA FLOW:
 *   Input:  SignageEvaluationInput { lngLat, zoningCode, erfNumber?, parcelId? }
 *   Output: SignageControlEvaluationResult with Area of Control, blockers,
 *           road frontage, overlay checks, provenance, and safe-harbor notice.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial release for parcel-level signage control area and
 *     prohibition screener.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Modular @turf subpackages only; never import @turf/turf.
 *   - All browser requests to esapqa/citymaps route through /api/proxy.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import { lineString, point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, LineString, MultiLineString, Position } from 'geojson';
import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
} from '../../registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../../data/coctEnvironmentalHazards';
import { getZoneRules, type DmsZoneCategory } from '../permitwise/DmsScheduleRepository';
import {
  evaluateHeritageLive,
  type HeritageStatusResult,
  type HpozLiveDeps,
} from './hpozLiveAdapter';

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
  id: 'hpoz' | 'coastal' | 'scenicDrives' | 'scenicRoutes' | 'roadCenterline';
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
  /** Scenic proximity threshold in meters (default: 100m). */
  scenicThresholdMeters?: number;
  /** Road centerline query radius in meters (default: 150m). */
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

export const SIGNAGE_STATUTORY_DISCLAIMER =
  'Indicative screening only under the City of Cape Town Outdoor Advertising and Signage By-law (2001, as amended). This assessment does not constitute a formal municipal signage permit, SANRAL approval, or heritage clearance. Confirm Area of Control boundaries and sign-type schedules with the City of Cape Town Environmental Management Department before committing to installation.';

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_SCENIC_THRESHOLD_METERS = 100;
const DEFAULT_ROAD_SEARCH_RADIUS_METERS = 150;
const SCENIC_QUERY_RADIUS_METERS = 120;
const MAX_BOUNDED_RESPONSE_BYTES = 512_000;
const SCENIC_RECORD_LIMIT = 15;
const ROAD_RECORD_LIMIT = 20;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

const scenicCache = new Map<string, CacheEntry<ScenicLayerQueryOutcome>>();
const roadCache = new Map<string, CacheEntry<NearestRoadFrontage>>();

export function clearSignageQueryCache(): void {
  scenicCache.clear();
  roadCache.clear();
}

function setBoundedCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  nowMs: number,
): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { value, expiresAtMs: nowMs + CACHE_TTL_MS });
}

function coordCellKey(lngLat: [number, number], suffix: string): string {
  return `${lngLat[0].toFixed(5)},${lngLat[1].toFixed(5)}:${suffix}`;
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function parseFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * In browser environments, route CoCT ArcGIS Theme_Based requests through
 * `/api/proxy?url=...` to honor CORS and proxy allowlist discipline.
 */
function createProxyAwareFetch(customFetch?: typeof fetch): typeof fetch {
  if (customFetch) {
    return customFetch;
  }
  const baseFetch = globalThis.fetch;
  if (typeof baseFetch !== 'function') {
    throw new Error('fetch is not available in this runtime');
  }
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  if (!isBrowser) {
    return baseFetch;
  }
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (
      rawUrl.startsWith(COCT_AGSEXT_THEME_BASE) ||
      rawUrl.startsWith(COCT_AGSEXT_FAILOVER_BASE)
    ) {
      return baseFetch(`/api/proxy?url=${encodeURIComponent(rawUrl)}`, init);
    }
    return baseFetch(input, init);
  };
}

function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (externalSignal.aborted || timeoutSignal.aborted) {
    controller.abort();
  } else {
    externalSignal.addEventListener('abort', abort, { once: true });
    timeoutSignal.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

/**
 * Builds a tight EPSG:4326 bounding box envelope around `[lng, lat]` for
 * single-parcel spatial queries (never bulk-fetching metro-wide layers).
 */
export function buildParcelQueryEnvelope(
  lngLat: [number, number],
  radiusMeters: number,
): { xmin: number; ymin: number; xmax: number; ymax: number; spatialReference: { wkid: 4326 } } {
  const [lng, lat] = lngLat;
  const clampedRadius = Math.max(10, Math.min(500, radiusMeters));
  const dLat = clampedRadius / 111_320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLng = clampedRadius / (111_320 * cosLat);
  return {
    xmin: Number((lng - dLng).toFixed(6)),
    ymin: Number((lat - dLat).toFixed(6)),
    xmax: Number((lng + dLng).toFixed(6)),
    ymax: Number((lat + dLat).toFixed(6)),
    spatialReference: { wkid: 4326 },
  };
}

/**
 * Maps a CoCT DMS 2015 base zone code (or descriptive zoning string) into the
 * City of Cape Town Outdoor Advertising and Signage By-law Area of Control.
 * Fails closed to UNKNOWN_COVERAGE when zoning is absent or unrecognized.
 */
export function classifyBaseZoningControlArea(
  zoningCode?: string | null,
): BaseZoningSignageClassification {
  const raw = cleanStr(zoningCode);
  if (!raw) {
    return {
      rawZoningCode: null,
      resolvedZoneCode: null,
      resolvedZoneName: null,
      resolvedCategory: null,
      controlArea: 'UNKNOWN_COVERAGE',
      rationale:
        'Base DMS zoning code is missing for this parcel; Area of Control cannot be inferred.',
      bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1',
    };
  }

  const upper = raw.toUpperCase();
  const rules = getZoneRules(raw);

  if (rules) {
    const code = rules.code;
    if (
      rules.category === 'RESIDENTIAL' ||
      rules.category === 'OPEN_SPACE' ||
      rules.category === 'COMMUNITY' ||
      rules.category === 'AGRICULTURAL'
    ) {
      return {
        rawZoningCode: raw,
        resolvedZoneCode: code,
        resolvedZoneName: rules.name,
        resolvedCategory: rules.category,
        controlArea: 'MAXIMUM',
        rationale: `${code} (${rules.name}) falls under an Area of Maximum Control where third-party billboards and illuminated commercial signs are strictly restricted.`,
        bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1 (Maximum Control)',
      };
    }

    if (
      code === 'GB5' ||
      code === 'GB6' ||
      code === 'GB7' ||
      code === 'GI1' ||
      code === 'GI2' ||
      rules.category === 'INDUSTRIAL'
    ) {
      return {
        rawZoningCode: raw,
        resolvedZoneCode: code,
        resolvedZoneName: rules.name,
        resolvedCategory: rules.category,
        controlArea: 'MINIMUM',
        rationale: `${code} (${rules.name}) maps to an Area of Minimum Control (high-intensity commercial, CBD, or industrial), subject to overlay prohibitions and municipal sign approval.`,
        bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1 (Minimum Control)',
      };
    }

    // LB1, LB2, MU1-MU3, GB1-GB4 -> Partial Control
    return {
      rawZoningCode: raw,
      resolvedZoneCode: code,
      resolvedZoneName: rules.name,
      resolvedCategory: rules.category,
      controlArea: 'PARTIAL',
      rationale: `${code} (${rules.name}) maps to an Area of Partial Control (suburban business or mixed-use corridor) with restricted sign sizes and third-party billboard limits.`,
      bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1 (Partial Control)',
    };
  }

  // Fallback pattern checks for valid CoCT DMS zones outside the 27-zone subset (e.g. AG, RU, TR1, TR2, UT)
  if (/\b(AG|RU)\b|AGRICULTURAL|RURAL|CONSERVATION/i.test(upper)) {
    return {
      rawZoningCode: raw,
      resolvedZoneCode: upper.includes('RU') ? 'RU' : 'AG',
      resolvedZoneName: raw,
      resolvedCategory: 'AGRICULTURAL',
      controlArea: 'MAXIMUM',
      rationale:
        'Agricultural, rural, and conservation zones fall under an Area of Maximum Control.',
      bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1 (Maximum Control)',
    };
  }

  return {
    rawZoningCode: raw,
    resolvedZoneCode: null,
    resolvedZoneName: null,
    resolvedCategory: null,
    controlArea: 'UNKNOWN_COVERAGE',
    rationale: `Zoning "${raw}" could not be matched to a verified CoCT DMS base zone; manual municipal verification required.`,
    bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1',
  };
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

/**
 * Evaluates a validated EPSG:4326 `[lng, lat]` point against promulgated
 * CoCT coastal setback and 100m High-Water Mark polygons.
 */
export function evaluateCoastalSignageOverlay(
  lngLat: [number, number],
): CoastalSignageOverlayResult {
  const evalPt = point(lngLat);
  const matchedHazards: CoastalSignageOverlayResult['matchedHazards'] = [];

  for (const feat of COCT_ENVIRONMENTAL_HAZARDS.features) {
    if (
      feat.properties.category !== 'COASTAL_SETBACK' &&
      feat.properties.category !== 'HIGH_WATER_MARK'
    ) {
      continue;
    }
    if (booleanPointInPolygon(evalPt, polygon(feat.geometry.coordinates))) {
      matchedHazards.push({
        hazardId: feat.properties.hazardId,
        reach: feat.properties.watercourseOrReach,
        gazetteRef: feat.properties.gazetteRef,
        regulatoryNotice: feat.properties.regulatoryNotice,
      });
    }
  }

  return {
    triggered: matchedHazards.length > 0,
    matchedHazards,
  };
}

function minDistanceToLineGeometryMeters(
  evalPt: ReturnType<typeof point>,
  geom: LineString | MultiLineString,
): number | null {
  if (geom.type === 'LineString') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length < 2) return null;
    return pointToLineDistance(evalPt, lineString(geom.coordinates as Position[]), {
      units: 'meters',
    });
  }
  if (geom.type === 'MultiLineString') {
    let min = Infinity;
    for (const seg of geom.coordinates) {
      if (!Array.isArray(seg) || seg.length < 2) continue;
      const d = pointToLineDistance(evalPt, lineString(seg as Position[]), { units: 'meters' });
      if (d < min) min = d;
    }
    return Number.isFinite(min) ? min : null;
  }
  return null;
}

function isLineGeometry(geom: unknown): geom is LineString | MultiLineString {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: string; coordinates?: unknown };
  return (
    (g.type === 'LineString' || g.type === 'MultiLineString') && Array.isArray(g.coordinates)
  );
}

async function fetchBoundedArcGisGeoJson(
  layerUrl: string,
  lngLat: [number, number],
  options: {
    radiusMeters: number;
    outFields: string;
    recordLimit: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
    signal?: AbortSignal;
  },
): Promise<Feature<LineString | MultiLineString, Record<string, unknown>>[]> {
  const envelope = buildParcelQueryEnvelope(lngLat, options.radiusMeters);
  const params = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify(envelope),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: options.outFields,
    returnGeometry: 'true',
    outSR: '4326',
    geometryPrecision: '6',
    resultRecordCount: String(options.recordLimit),
    f: 'geojson',
  });

  const res = await options.fetchImpl(`${layerUrl}/query?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: createCombinedSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    throw new Error(`ArcGIS upstream HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (rawText.length > MAX_BOUNDED_RESPONSE_BYTES) {
    throw new Error('ArcGIS bounded response exceeded size budget');
  }

  const parsed = JSON.parse(rawText) as FeatureCollection & { error?: { message?: string } };
  if (parsed && typeof parsed === 'object' && parsed.error) {
    throw new Error(parsed.error.message || 'ArcGIS layer query returned an error');
  }
  if (!parsed || !Array.isArray(parsed.features)) {
    throw new Error('ArcGIS response missing features array');
  }

  const valid: Feature<LineString | MultiLineString, Record<string, unknown>>[] = [];
  for (const feat of parsed.features) {
    if (!feat || !isLineGeometry(feat.geometry)) continue;
    valid.push({
      type: 'Feature',
      id: feat.id,
      properties: (feat.properties ?? {}) as Record<string, unknown>,
      geometry: feat.geometry,
    });
  }
  return valid;
}

interface ScenicLayerQueryOutcome {
  status: 'VERIFIED_CLEAR' | 'TRIGGERED' | 'UNKNOWN_COVERAGE';
  matches: ScenicProximityMatch[];
  errorReason: string | null;
}

async function querySingleScenicLayer(
  layer: 'scenicDrives' | 'scenicRoutes',
  layerUrl: string,
  lngLat: [number, number],
  deps: SignageEvaluationDeps,
): Promise<ScenicLayerQueryOutcome> {
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  const thresholdMeters = deps.scenicThresholdMeters ?? DEFAULT_SCENIC_THRESHOLD_METERS;
  const cacheKey = coordCellKey(lngLat, `${layer}:${thresholdMeters}`);

  if (!deps.bypassCache) {
    const cached = scenicCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.value;
    }
  }

  try {
    const fetchImpl = createProxyAwareFetch(deps.fetchImpl);
    const features = await fetchBoundedArcGisGeoJson(layerUrl, lngLat, {
      radiusMeters: Math.max(SCENIC_QUERY_RADIUS_METERS, thresholdMeters + 20),
      outFields: '*',
      recordLimit: SCENIC_RECORD_LIMIT,
      fetchImpl,
      timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal: deps.signal,
    });

    const evalPt = point(lngLat);
    const matches: ScenicProximityMatch[] = [];

    for (const feat of features) {
      const dist = minDistanceToLineGeometryMeters(evalPt, feat.geometry);
      if (dist === null || dist > thresholdMeters) continue;
      const p = feat.properties;
      const name =
        cleanStr(p.NAME) ??
        cleanStr(p.ROUTE_NAME) ??
        cleanStr(p.RD_NAME) ??
        cleanStr(p.SCENIC_DRV) ??
        cleanStr(p.DESCR) ??
        cleanStr(p.DESCRIPTION) ??
        (layer === 'scenicDrives' ? 'Designated Scenic Drive' : 'Designated Scenic Route');
      const routeClass =
        cleanStr(p.CLASS) ??
        cleanStr(p.ROUTE_CLS) ??
        cleanStr(p.TYPE) ??
        cleanStr(p.CATEGORY) ??
        null;
      matches.push({
        layer,
        name,
        routeClass,
        distanceMeters: Math.round(dist),
      });
    }

    matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
    const outcome: ScenicLayerQueryOutcome = {
      status: matches.length > 0 ? 'TRIGGERED' : 'VERIFIED_CLEAR',
      matches,
      errorReason: null,
    };

    if (!deps.bypassCache) {
      setBoundedCache(scenicCache, cacheKey, outcome, nowMs);
    }
    return outcome;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      status: 'UNKNOWN_COVERAGE',
      matches: [],
      errorReason: reason,
    };
  }
}

/**
 * Runs bounded single-parcel envelope queries against CoCT Scenic Drives
 * (`ODP_SPLIT_12/34`) and Scenic Routes (`ODP_SPLIT_6/5`).
 */
export async function queryScenicOverlayProximity(
  lngLat: [number, number],
  deps: SignageEvaluationDeps = {},
): Promise<{
  scenicDrives: ScenicLayerQueryOutcome;
  scenicRoutes: ScenicLayerQueryOutcome;
}> {
  const [scenicDrives, scenicRoutes] = await Promise.all([
    querySingleScenicLayer('scenicDrives', COCT_ODP_LAYERS.scenicDrives.url, lngLat, deps),
    querySingleScenicLayer('scenicRoutes', COCT_ODP_LAYERS.scenicRoutes.url, lngLat, deps),
  ]);
  return { scenicDrives, scenicRoutes };
}

function isSanralAuthority(mntAuth: string | null, ownership: string | null): boolean {
  const combined = `${mntAuth ?? ''} ${ownership ?? ''}`;
  return /\bsanral\b|\bnational\s+road|\bsouth\s+african\s+national\s+roads/i.test(combined);
}

function isFreewayOrNationalRoad(
  roadClassCode: string | null,
  isSanral: boolean,
): boolean {
  if (isSanral) return true;
  if (!roadClassCode) return false;
  return /^(?:1|class\s*1|c1|freeway|national|r1|n\d+)/i.test(roadClassCode.trim());
}

/**
 * Runs a single-parcel bounded point-radius envelope query against
 * `COCT_ODP_LAYERS.roadCenterline` (`ODP_SPLIT_6/FeatureServer/8`) to report
 * nearest road class (`PROW_CLSF_CODE`), speed limit (`SPD_LMT`), and SANRAL
 * maintenance authority (`MNT_AUTH`, `OWNRSHP`) without bulk-proxying the layer.
 */
export async function queryNearestRoadFrontage(
  lngLat: [number, number],
  deps: SignageEvaluationDeps = {},
): Promise<NearestRoadFrontage> {
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  const radiusMeters = deps.roadSearchRadiusMeters ?? DEFAULT_ROAD_SEARCH_RADIUS_METERS;
  const cacheKey = coordCellKey(lngLat, `road:${radiusMeters}`);

  if (!deps.bypassCache) {
    const cached = roadCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.value;
    }
  }

  const sourceUrl = COCT_ODP_LAYERS.roadCenterline.url;

  try {
    const fetchImpl = createProxyAwareFetch(deps.fetchImpl);
    const features = await fetchBoundedArcGisGeoJson(sourceUrl, lngLat, {
      radiusMeters,
      outFields: 'OBJECTID,RD_NAME,PROW_CLSF_CODE,SPD_LMT,MNT_AUTH,OWNRSHP',
      recordLimit: ROAD_RECORD_LIMIT,
      fetchImpl,
      timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal: deps.signal,
    });

    if (features.length === 0) {
      const emptyResult: NearestRoadFrontage = {
        status: 'NONE_IN_RADIUS',
        roadName: null,
        roadClassCode: null,
        speedLimitKmh: null,
        maintenanceAuthority: null,
        ownership: null,
        distanceMeters: null,
        isSanral: false,
        isFreewayOrNational: false,
        sourceUrl,
        provenanceNote: `No road centerline feature returned within ${radiusMeters}m bounded parcel envelope (CoCT ODP_SPLIT_6/8).`,
      };
      if (!deps.bypassCache) {
        setBoundedCache(roadCache, cacheKey, emptyResult, nowMs);
      }
      return emptyResult;
    }

    const evalPt = point(lngLat);
    let bestFeature = features[0];
    let bestDist = Infinity;

    for (const feat of features) {
      const d = minDistanceToLineGeometryMeters(evalPt, feat.geometry);
      if (d !== null && d < bestDist) {
        bestDist = d;
        bestFeature = feat;
      }
    }

    const p = bestFeature.properties;
    const roadName = cleanStr(p.RD_NAME);
    const roadClassCode = cleanStr(p.PROW_CLSF_CODE);
    const speedLimitKmh = parseFiniteNumber(p.SPD_LMT);
    const maintenanceAuthority = cleanStr(p.MNT_AUTH);
    const ownership = cleanStr(p.OWNRSHP);
    const sanral = isSanralAuthority(maintenanceAuthority, ownership);
    const freeway = isFreewayOrNationalRoad(roadClassCode, sanral);

    const result: NearestRoadFrontage = {
      status: 'VERIFIED',
      roadName,
      roadClassCode,
      speedLimitKmh,
      maintenanceAuthority,
      ownership,
      distanceMeters: Number.isFinite(bestDist) ? Math.round(bestDist) : null,
      isSanral: sanral,
      isFreewayOrNational: freeway,
      sourceUrl,
      provenanceNote: sanral
        ? 'Nearest road centerline is SANRAL-controlled (CoCT ODP_SPLIT_6/8). SANRAL Act advertising restrictions apply.'
        : 'Nearest road centerline retrieved via bounded single-parcel query (CoCT ODP_SPLIT_6/8).',
    };

    if (!deps.bypassCache) {
      setBoundedCache(roadCache, cacheKey, result, nowMs);
    }
    return result;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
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
      sourceUrl,
      provenanceNote: `Road centerline layer unreachable (${reason}). Road-frontage and SANRAL jurisdiction marked UNKNOWN_COVERAGE.`,
    };
  }
}

/**
 * Evaluates parcel-level outdoor advertising Area of Control, statutory
 * prohibition blockers, and road-frontage eligibility for a single Cape Town Erf.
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

  const proxyFetch = createProxyAwareFetch(deps.fetchImpl);

  // Run HPOZ, Scenic Drives/Routes, and bounded Road Centerline queries in parallel
  const [heritageResult, scenicResult, roadFrontage] = await Promise.all([
    deps.precomputedHeritage !== undefined && deps.precomputedHeritage !== null
      ? Promise.resolve(deps.precomputedHeritage)
      : evaluateHeritageLive(coords, undefined, {
          fetchImpl: proxyFetch,
          now: nowFn,
          timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          bypassCache: deps.bypassCache,
          ...deps.hpozDeps,
        }),
    queryScenicOverlayProximity(coords, { ...deps, fetchImpl: proxyFetch }),
    queryNearestRoadFrontage(coords, { ...deps, fetchImpl: proxyFetch }),
  ]);

  const coastalResult = evaluateCoastalSignageOverlay(coords);

  const blockers: SignageStatutoryBlocker[] = [];
  const overlayChecks: SignageOverlayCheck[] = [];
  let escalatedByOverlay = false;

  // 1. Base zoning Maximum Control blocker
  if (baseZoning.controlArea === 'MAXIMUM') {
    blockers.push({
      code: 'MAXIMUM_CONTROL_ZONE',
      severity: 'HARD_BLOCKER',
      title: `Maximum Control base zone (${baseZoning.resolvedZoneCode ?? baseZoning.rawZoningCode})`,
      detail: baseZoning.rationale,
      statutoryRef: baseZoning.bylawRef,
      provenance: 'CoCT DMS 2015 Schedule (coct-dms-2015.json)',
    });
  }

  // 2. HPOZ overlay evaluation
  const hpozIsStaticFallback = heritageResult.dataSource === 'cct-hpoz-static-seed';
  const hpozSourceLabel = hpozIsStaticFallback
    ? 'CoCT HPOZ Static Fallback Seed (live ODP_SPLIT_3/3 unreachable)'
    : 'CoCT ODP_SPLIT_3/3 (Live HPOZ)';

  if (heritageResult.verdict === 'INSIDE_MAPPED_HPOZ') {
    escalatedByOverlay = true;
    blockers.push({
      code: 'HPOZ_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: `Inside Heritage Protection Overlay Zone (${heritageResult.zoneName ?? 'HPOZ'})`,
      detail:
        'Heritage Protection Overlay Zones are classified as Areas of Maximum Control; third-party billboards and internally illuminated signs are generally prohibited without heritage consent.',
      statutoryRef: 'CoCT Outdoor Advertising & Signage By-law Section 12 / MPBL Item 162',
      provenance: hpozIsStaticFallback
        ? `${hpozSourceLabel}${heritageResult.liveFallbackReason ? ` — ${heritageResult.liveFallbackReason}` : ''}`
        : `${hpozSourceLabel} (${heritageResult.proclamationGazette ?? 'Promulgated HPOZ'})`,
    });
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: 'TRIGGERED',
      source: hpozSourceLabel,
      detail: `Inside ${heritageResult.zoneName ?? 'mapped HPOZ precinct'}.`,
      isStaticFallback: hpozIsStaticFallback,
    });
  } else if (heritageResult.verdict === 'WITHIN_50M_BUFFER') {
    blockers.push({
      code: 'HPOZ_BUFFER_50M',
      severity: 'ADVISORY',
      title: `Within ${heritageResult.distanceMeters}m of HPOZ (${heritageResult.zoneName ?? 'HPOZ'})`,
      detail:
        'Proximity to a Heritage Protection Overlay Zone triggers heritage visual-impact scrutiny for outdoor advertising.',
      statutoryRef: 'CoCT Outdoor Advertising & Signage By-law / NHRA §34',
      provenance: hpozSourceLabel,
    });
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: hpozIsStaticFallback ? 'STATIC_FALLBACK' : 'TRIGGERED',
      source: hpozSourceLabel,
      detail: `Within ${heritageResult.distanceMeters}m buffer of ${heritageResult.zoneName ?? 'HPOZ'}.`,
      isStaticFallback: hpozIsStaticFallback,
    });
  } else if (heritageResult.verdict === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: 'UNKNOWN_COVERAGE',
      source: hpozSourceLabel,
      detail: heritageResult.provenanceNote,
      isStaticFallback: hpozIsStaticFallback,
    });
  } else {
    overlayChecks.push({
      id: 'hpoz',
      label: 'Heritage Protection Overlay (HPOZ)',
      status: hpozIsStaticFallback ? 'STATIC_FALLBACK' : 'VERIFIED_CLEAR',
      source: hpozSourceLabel,
      detail: hpozIsStaticFallback
        ? `Outside static HPOZ seed extent; live ODP_SPLIT_3/3 unavailable (${heritageResult.liveFallbackReason ?? 'timeout'}). Verify full HPOZ coverage manually.`
        : 'Outside mapped live HPOZ polygons and 50m buffer.',
      isStaticFallback: hpozIsStaticFallback,
    });
  }

  // 3. Coastal setback & 100m HWM overlay
  if (coastalResult.triggered) {
    escalatedByOverlay = true;
    const primary = coastalResult.matchedHazards[0];
    blockers.push({
      code: 'COASTAL_SETBACK_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: `Coastal Setback / High-Water Mark Zone (${primary.reach})`,
      detail:
        'Coastal protection and setback zones are strictly controlled visual corridors where commercial outdoor advertising structures are prohibited or subject to coastal environmental authorization.',
      statutoryRef: `${primary.gazetteRef} / CoCT Signage By-law`,
      provenance: 'CoCT Promulgated Environmental Hazards Dataset',
    });
    overlayChecks.push({
      id: 'coastal',
      label: 'Coastal Setback & 100m HWM',
      status: 'TRIGGERED',
      source: primary.gazetteRef,
      detail: `Overlaps ${primary.reach}.`,
    });
  } else {
    overlayChecks.push({
      id: 'coastal',
      label: 'Coastal Setback & 100m HWM',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT Coastal Management By-Law 2020 (seed polygons)',
      detail: 'Outside mapped coastal setback and 100m High-Water Mark polygons.',
    });
  }

  // 4. Scenic Drives (ODP_SPLIT_12/34)
  if (scenicResult.scenicDrives.status === 'TRIGGERED') {
    escalatedByOverlay = true;
    const nearest = scenicResult.scenicDrives.matches[0];
    blockers.push({
      code: 'SCENIC_DRIVE_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: `Scenic Drive corridor (${nearest.name}, ${nearest.distanceMeters}m)`,
      detail:
        'Parcels fronting or within 100m of a proclaimed Scenic Drive are escalated to Maximum Control; third-party advertising signs visible from Scenic Drives are prohibited.',
      statutoryRef: 'CoCT Outdoor Advertising & Signage By-law (Scenic Drives)',
      provenance: 'CoCT Live ODP_SPLIT_12/FeatureServer/34',
    });
    overlayChecks.push({
      id: 'scenicDrives',
      label: 'Scenic Drives (ODP_SPLIT_12/34)',
      status: 'TRIGGERED',
      source: 'CoCT ODP_SPLIT_12/34',
      detail: `Within ${nearest.distanceMeters}m of ${nearest.name}.`,
    });
  } else if (scenicResult.scenicDrives.status === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'scenicDrives',
      label: 'Scenic Drives (ODP_SPLIT_12/34)',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_12/34',
      detail: `Scenic Drives layer unreachable (${scenicResult.scenicDrives.errorReason ?? 'upstream error'}).`,
    });
  } else {
    overlayChecks.push({
      id: 'scenicDrives',
      label: 'Scenic Drives (ODP_SPLIT_12/34)',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT ODP_SPLIT_12/34',
      detail: `No proclaimed Scenic Drive within ${deps.scenicThresholdMeters ?? DEFAULT_SCENIC_THRESHOLD_METERS}m.`,
    });
  }

  // 5. Scenic Routes (ODP_SPLIT_6/5)
  if (scenicResult.scenicRoutes.status === 'TRIGGERED') {
    escalatedByOverlay = true;
    const nearest = scenicResult.scenicRoutes.matches[0];
    blockers.push({
      code: 'SCENIC_ROUTE_PROHIBITION',
      severity: 'HARD_BLOCKER',
      title: `Scenic Route corridor (${nearest.name}${nearest.routeClass ? ` · ${nearest.routeClass}` : ''}, ${nearest.distanceMeters}m)`,
      detail:
        'Proximity to a designated S1/S2 Scenic Route escalates signage scrutiny to Maximum Control with strict billboard prohibitions.',
      statutoryRef: 'CoCT Outdoor Advertising & Signage By-law (Scenic Routes)',
      provenance: 'CoCT Live ODP_SPLIT_6/FeatureServer/5',
    });
    overlayChecks.push({
      id: 'scenicRoutes',
      label: 'Scenic Routes (ODP_SPLIT_6/5)',
      status: 'TRIGGERED',
      source: 'CoCT ODP_SPLIT_6/5',
      detail: `Within ${nearest.distanceMeters}m of ${nearest.name}.`,
    });
  } else if (scenicResult.scenicRoutes.status === 'UNKNOWN_COVERAGE') {
    overlayChecks.push({
      id: 'scenicRoutes',
      label: 'Scenic Routes (ODP_SPLIT_6/5)',
      status: 'UNKNOWN_COVERAGE',
      source: 'CoCT ODP_SPLIT_6/5',
      detail: `Scenic Routes layer unreachable (${scenicResult.scenicRoutes.errorReason ?? 'upstream error'}).`,
    });
  } else {
    overlayChecks.push({
      id: 'scenicRoutes',
      label: 'Scenic Routes (ODP_SPLIT_6/5)',
      status: 'VERIFIED_CLEAR',
      source: 'CoCT ODP_SPLIT_6/5',
      detail: `No designated Scenic Route within ${deps.scenicThresholdMeters ?? DEFAULT_SCENIC_THRESHOLD_METERS}m.`,
    });
  }

  // 6. Road Centerline & SANRAL authority (ODP_SPLIT_6/8)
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

  // Final Area of Control resolution (overlays can escalate to MAXIMUM)
  let controlArea: SignageControlArea = baseZoning.controlArea;
  if (escalatedByOverlay) {
    controlArea = 'MAXIMUM';
  }

  const hasUnverifiedOverlays = overlayChecks.some(
    (c) => c.status === 'UNKNOWN_COVERAGE' || c.status === 'STATIC_FALLBACK',
  );
  const hasHardBlocker = blockers.some((b) => b.severity === 'HARD_BLOCKER');

  // Fail closed: never claim cleared/conditional when overlays are unverified and no hard blocker fired
  let overallVerdict: SignageOverallVerdict;
  if (controlArea === 'UNKNOWN_COVERAGE') {
    overallVerdict = 'UNKNOWN_COVERAGE';
  } else if (hasHardBlocker) {
    overallVerdict = 'PROHIBITED_OR_RESTRICTED';
  } else if (hasUnverifiedOverlays) {
    overallVerdict = 'UNKNOWN_COVERAGE';
  } else {
    overallVerdict = 'CONDITIONAL_REVIEW';
  }

  return {
    controlArea,
    baseControlArea: baseZoning.controlArea,
    overallVerdict,
    escalatedByOverlay,
    hasUnverifiedOverlays,
    baseZoning,
    blockers,
    roadFrontage,
    scenicMatches: [
      ...scenicResult.scenicDrives.matches,
      ...scenicResult.scenicRoutes.matches,
    ],
    overlayChecks,
    hpozDataSource: heritageResult.dataSource ?? 'unavailable',
    hpozFallbackReason: heritageResult.liveFallbackReason ?? null,
    statutoryDisclaimer: SIGNAGE_STATUTORY_DISCLAIMER,
    evaluatedAt,
    coordinates: coords,
  };
}

export const ParcelSignageScreenerService = {
  classifyBaseZoningControlArea,
  evaluateCoastalSignageOverlay,
  queryScenicOverlayProximity,
  queryNearestRoadFrontage,
  evaluateParcelSignageControl,
  clearSignageQueryCache,
};
