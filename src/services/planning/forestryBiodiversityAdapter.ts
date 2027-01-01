/**
 * ============================================================
 * FILE: src/services/planning/forestryBiodiversityAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript spatial adapter for live Western Cape Biodiversity Network
 *   (WCG SpatialDataWarehouse/Conservation MapServer/8) and City of Cape Town
 *   LiDAR Tree Canopies (Tree_Canopies FeatureServer/1) parcel screening.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0]
 *     via extractValidLngLat().
 *   - Query WCG_SERVICES.biodiversityNetwork and COCT_AGOL_LAYERS.treeCanopies
 *     through /api/proxy in browsers (resolveBrowserProxyUrl) and direct bounded
 *     fetch on the server, with bounded TTL caching and single-flight coalescing.
 *   - Intersect Tree_Canopies polygons with parcel geometry to compute canopy
 *     area (m²), canopy share (%), and deterministic tree-replacement counts.
 *   - Classify Western Cape BioNet polygons (CBA 1a–1c, CBA 2, ESA 1–2, ONA)
 *     and compute deterministic biodiversity offset ratios with statutory notices.
 *   - Fail closed with UNKNOWN_COVERAGE on invalid coordinates, upstream errors,
 *     timeouts, or truncated payloads; never fabricate metrics or emit "Clear".
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS domain module consumed by DatasetAdapterService,
 *   ClimateResilienceService, PlanningScreeningService, UrbanForestryBioNetCard,
 *   and src/agent-core/tools/biodiversityCanopyLookup.ts.
 *   Must remain free of Express, Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - WCG_BIONET_QUERY_URL, COCT_TREE_CANOPIES_QUERY_URL
 *   - classifyBioNetCategory(), getBioNetOffsetGuidance(), calculateTreeReplacementCount()
 *   - fetchLiveBioNetFeaturesByBbox(), fetchLiveTreeCanopyFeaturesByBbox()
 *   - evaluateForestryBiodiversityLive(), clearForestryBiodiversityCache()
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/bbox, @turf/bbox-polygon, @turf/boolean-intersects,
 *     @turf/boolean-point-in-polygon, @turf/buffer, @turf/intersect, @turf/helpers
 *   - ../../registry/gisEndpoints (WCG_SERVICES, COCT_AGOL_LAYERS)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/apiConfig (resolveBrowserProxyUrl)
 *
 * DATA FLOW:
 *   Input:  ForestryBiodiversityInput (center/parcelGeometry, parcelAreaSqm, proposedClearedCanopySqm)
 *   Output: ForestryBiodiversityResult with live BioNet class, offset ratio, canopy metrics, or UNKNOWN_COVERAGE
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to wire live WCG BioNet and CoCT LiDAR Tree Canopies
 *     across CapeWise map, climate resilience, statutory screening, and GeoAI workflows.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly EPSG:4326 [longitude, latitude].
 *   - Never label any parcel "Biodiversity-Clear" or "Clear".
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import turfBboxPolygon from '@turf/bbox-polygon';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfBooleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfBuffer from '@turf/buffer';
import turfIntersect from '@turf/intersect';
import { featureCollection, multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { COCT_AGOL_LAYERS, WCG_SERVICES } from '../../registry/gisEndpoints';
import { resolveBrowserProxyUrl } from '../../utils/apiConfig';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
  isValidLatitude,
  isValidLongitude,
} from '../../utils/coordinateGuards';

export const WCG_BIONET_QUERY_URL = `${WCG_SERVICES.biodiversityNetwork.url}/query`;
export const COCT_TREE_CANOPIES_QUERY_URL = `${COCT_AGOL_LAYERS.treeCanopies.url}/query`;

export const BIONET_DATASET_ID = 'wcg-biodiversity-network-layer8';
export const TREE_CANOPIES_DATASET_ID = 'cct-tree-canopies-layer1';

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 3_000_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 128;
const DEFAULT_PARCEL_AREA_SQM = 500;
const MATURE_CANOPY_UNIT_SQM = 25;

export const STATUTORY_ECOLOGY_DISCLAIMER =
  'Pre-screening aid only — this automated BioNet and canopy check does not constitute NEMA (Act 107 of 1998) Environmental Authorisation, Western Cape DEA&DP biodiversity offset approval, or a National Forests Act (Act 84 of 1998) Section 15 protected tree permit.';

export type BioNetCategory =
  | 'CBA 1a'
  | 'CBA 1b'
  | 'CBA 1c'
  | 'CBA 2'
  | 'ESA 1'
  | 'ESA 2'
  | 'ONA'
  | 'NONE_MAPPED';

export type ForestryBiodiversityVerdict =
  | 'BIONET_PROTECTED'
  | 'CANOPY_MEASURED_OUTSIDE_BIONET'
  | 'UNKNOWN_COVERAGE';

export type SourceFetchStatus = 'live' | 'unavailable';

export interface BioNetOffsetGuidance {
  category: BioNetCategory;
  label: string;
  offsetRatio: string | null;
  offsetMultiplier: number | null;
  treeReplacementRatio: number;
  severity: 'critical' | 'high' | 'moderate' | 'advisory';
  summary: string;
  statutoryAdvisory: string;
}

export interface NormalizedBioNetProperties {
  featureId: string;
  category: BioNetCategory;
  rawCategory: string | null;
  name: string;
  vegetationType: string | null;
  threatStatus: string | null;
  managementObjective: string | null;
}

export type NormalizedBioNetFeature = Feature<Polygon | MultiPolygon, NormalizedBioNetProperties>;

export interface NormalizedCanopyProperties {
  objectId: string;
  shapeAreaSqm: number | null;
  shapeLengthM: number | null;
}

export type NormalizedCanopyFeature = Feature<Polygon | MultiPolygon, NormalizedCanopyProperties>;

export interface BioNetIntersectionMatch {
  featureId: string;
  category: BioNetCategory;
  name: string;
  vegetationType: string | null;
}

export interface CanopyMetrics {
  canopyAreaSqm: number;
  parcelAreaSqm: number;
  canopyCoveragePct: number;
  canopyPolygonCount: number;
  proposedClearedCanopySqm: number | null;
  indicativeReplacementTrees: number | null;
  replacementRatioUsed: number;
}

export interface ForestryBiodiversityResult {
  verdict: ForestryBiodiversityVerdict;
  status: 'protected' | 'outside_mapped_bionet' | 'unknown';
  partialFailure: boolean;
  coordinates: [number, number] | null;
  bioNetCategory: BioNetCategory | null;
  bioNetSiteName: string | null;
  vegetationType: string | null;
  bioNetMatches: BioNetIntersectionMatch[];
  offsetGuidance: BioNetOffsetGuidance | null;
  canopy: CanopyMetrics | null;
  sourceStatus: {
    bioNet: SourceFetchStatus;
    treeCanopies: SourceFetchStatus;
  };
  sourceErrors: {
    bioNet: string | null;
    treeCanopies: string | null;
  };
  endpoints: {
    bioNetUrl: string;
    treeCanopiesUrl: string;
  };
  retrievedAt: string;
  statutoryNotice: string;
  provenanceNote: string;
}

export interface ForestryBiodiversityInput {
  center?: [number, number] | { lat: number; lng: number } | null;
  parcelGeometry?: Polygon | MultiPolygon | null;
  parcelAreaSqm?: number | null;
  proposedClearedCanopySqm?: number | null;
}

export interface ForestryBiodiversityDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  bioNetEndpoint?: string;
  treeCanopiesEndpoint?: string;
  bypassCache?: boolean;
  signal?: AbortSignal;
}

interface CacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

const bioNetCache = new Map<string, CacheEntry<{ features: NormalizedBioNetFeature[]; retrievedAt: string }>>();
const canopyCache = new Map<string, CacheEntry<{ features: NormalizedCanopyFeature[]; retrievedAt: string }>>();
const bioNetInFlight = new Map<string, Promise<{ features: NormalizedBioNetFeature[]; retrievedAt: string }>>();
const canopyInFlight = new Map<string, Promise<{ features: NormalizedCanopyFeature[]; retrievedAt: string }>>();
let cacheGeneration = 0;

export function clearForestryBiodiversityCache(): void {
  bioNetCache.clear();
  canopyCache.clear();
  bioNetInFlight.clear();
  canopyInFlight.clear();
  cacheGeneration += 1;
}

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, entry: CacheEntry<T>): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, entry);
}

const BIONET_PRIORITY: Readonly<Record<BioNetCategory, number>> = Object.freeze({
  'CBA 1a': 7,
  'CBA 1b': 6,
  'CBA 1c': 5,
  'CBA 2': 4,
  'ESA 1': 3,
  'ESA 2': 2,
  ONA: 1,
  NONE_MAPPED: 0,
});

const BIONET_GUIDANCE: Readonly<Record<BioNetCategory, BioNetOffsetGuidance>> = Object.freeze({
  'CBA 1a': {
    category: 'CBA 1a',
    label: 'Critical Biodiversity Area 1a (Irreplaceable)',
    offsetRatio: '30:1',
    offsetMultiplier: 30,
    treeReplacementRatio: 5,
    severity: 'critical',
    summary:
      'Irreplaceable Critical Biodiversity Area. Western Cape offset guidelines treat CBA 1a as a presumptive no-go area; exceptional residual impact requires a minimum 30:1 biodiversity offset.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  'CBA 1b': {
    category: 'CBA 1b',
    label: 'Critical Biodiversity Area 1b (Irreplaceable / Aquatic)',
    offsetRatio: '20:1',
    offsetMultiplier: 20,
    treeReplacementRatio: 5,
    severity: 'critical',
    summary:
      'High-priority Critical Biodiversity Area (irreplaceable aquatic or wetland support). Avoidance is required; residual loss triggers an indicative 20:1 offset ratio and specialist aquatic ecology review.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  'CBA 1c': {
    category: 'CBA 1c',
    label: 'Critical Biodiversity Area 1c (Optimal Remnant)',
    offsetRatio: '15:1',
    offsetMultiplier: 15,
    treeReplacementRatio: 5,
    severity: 'critical',
    summary:
      'Optimal Critical Biodiversity Area remnant required to meet provincial conservation targets. Avoidance and on-site conservation are prioritized; indicative offset ratio is 15:1.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  'CBA 2': {
    category: 'CBA 2',
    label: 'Critical Biodiversity Area 2 (Restorable)',
    offsetRatio: '10:1',
    offsetMultiplier: 10,
    treeReplacementRatio: 5,
    severity: 'high',
    summary:
      'Degraded or restorable Critical Biodiversity Area needed to meet provincial biodiversity targets. Residual footprint loss requires an indicative 10:1 offset ratio and NEMA basic assessment check.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  'ESA 1': {
    category: 'ESA 1',
    label: 'Ecological Support Area 1 (Intact Corridor)',
    offsetRatio: '5:1',
    offsetMultiplier: 5,
    treeReplacementRatio: 3,
    severity: 'moderate',
    summary:
      'Intact Ecological Support Area sustaining ecological corridors and hydrological processes. Maintain ecological connectivity; indicative 5:1 offset ratio applies to residual natural habitat loss.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  'ESA 2': {
    category: 'ESA 2',
    label: 'Ecological Support Area 2 (Restore / Rehabilitate)',
    offsetRatio: '3:1',
    offsetMultiplier: 3,
    treeReplacementRatio: 3,
    severity: 'moderate',
    summary:
      'Ecological Support Area designated for rehabilitation and landscape connectivity. Site layout should preserve permeable corridors; indicative 3:1 offset ratio applies where residual loss occurs.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  ONA: {
    category: 'ONA',
    label: 'Other Natural Area (ONA)',
    offsetRatio: '1:1',
    offsetMultiplier: 1,
    treeReplacementRatio: 2,
    severity: 'advisory',
    summary:
      'Other Natural Area outside primary CBA/ESA corridors. Standard municipal landscaping and 1:1 habitat/canopy mitigation apply where natural vegetation or protected trees are present.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
  NONE_MAPPED: {
    category: 'NONE_MAPPED',
    label: 'No Mapped BioNet Overlay (Caveat Applies)',
    offsetRatio: null,
    offsetMultiplier: null,
    treeReplacementRatio: 2,
    severity: 'advisory',
    summary:
      'Parcel does not intersect a mapped Western Cape BioNet CBA, ESA, or ONA polygon in the queried layer. Absence of a mapped polygon does not imply biodiversity clearance; site-level protected tree and threatened ecosystem checks still apply.',
    statutoryAdvisory: STATUTORY_ECOLOGY_DISCLAIMER,
  },
});

export function classifyBioNetCategory(raw: unknown): BioNetCategory {
  if (raw === null || raw === undefined) return 'NONE_MAPPED';
  const normalized = String(raw).trim().toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!normalized) return 'NONE_MAPPED';

  if (/\bCBA\s*1\s*A\b/.test(normalized) || normalized === 'CBA1A') return 'CBA 1a';
  if (/\bCBA\s*1\s*B\b/.test(normalized) || normalized === 'CBA1B') return 'CBA 1b';
  if (/\bCBA\s*1\s*C\b/.test(normalized) || normalized === 'CBA1C') return 'CBA 1c';
  if (/\bCBA\s*1\b/.test(normalized) || normalized === 'CBA1' || normalized.includes('CRITICAL BIODIVERSITY AREA 1')) {
    return 'CBA 1a';
  }
  if (/\bCBA\s*2\b/.test(normalized) || normalized === 'CBA2' || normalized.includes('CRITICAL BIODIVERSITY AREA 2')) {
    return 'CBA 2';
  }
  if (/\bESA\s*1\b/.test(normalized) || normalized === 'ESA1' || normalized.includes('ECOLOGICAL SUPPORT AREA 1')) {
    return 'ESA 1';
  }
  if (/\bESA\s*2\b/.test(normalized) || normalized === 'ESA2' || normalized.includes('ECOLOGICAL SUPPORT AREA 2')) {
    return 'ESA 2';
  }
  if (/\bESA\b/.test(normalized) || normalized.includes('ECOLOGICAL SUPPORT AREA')) {
    return 'ESA 1';
  }
  if (/\bONA\b/.test(normalized) || normalized.includes('OTHER NATURAL')) {
    return 'ONA';
  }
  if (/\bCBA\b/.test(normalized) || normalized.includes('CRITICAL BIODIVERSITY')) {
    return 'CBA 1a';
  }
  return 'NONE_MAPPED';
}

export function getBioNetOffsetGuidance(category: BioNetCategory): BioNetOffsetGuidance {
  return BIONET_GUIDANCE[category] ?? BIONET_GUIDANCE.NONE_MAPPED;
}

export function calculateTreeReplacementCount(
  proposedClearedCanopySqm: number,
  category?: BioNetCategory | null
): { replacementTrees: number; ratio: number; canopyUnitsCleared: number } {
  const guidance = getBioNetOffsetGuidance(category ?? 'NONE_MAPPED');
  const ratio = guidance.treeReplacementRatio;
  if (!Number.isFinite(proposedClearedCanopySqm) || proposedClearedCanopySqm <= 0) {
    return { replacementTrees: 0, ratio, canopyUnitsCleared: 0 };
  }
  const canopyUnitsCleared = Math.max(1, Math.ceil(proposedClearedCanopySqm / MATURE_CANOPY_UNIT_SQM));
  const replacementTrees = canopyUnitsCleared * ratio;
  return { replacementTrees, ratio, canopyUnitsCleared };
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isValidPolygonGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const outer = g.coordinates[0];
    return Array.isArray(outer) && outer.length >= 4;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const firstPoly = g.coordinates[0];
    return Array.isArray(firstPoly) && Array.isArray(firstPoly[0]) && firstPoly[0].length >= 4;
  }
  return false;
}

function normalizeEsriOrGeoJsonGeometry(rawGeom: unknown): Polygon | MultiPolygon | null {
  if (isValidPolygonGeometry(rawGeom)) {
    return rawGeom;
  }
  if (rawGeom && typeof rawGeom === 'object' && Array.isArray((rawGeom as { rings?: unknown }).rings)) {
    const rings = (rawGeom as { rings: Position[][] }).rings;
    if (rings.length > 0 && Array.isArray(rings[0]) && rings[0].length >= 4) {
      return {
        type: 'Polygon',
        coordinates: rings,
      };
    }
  }
  return null;
}

function assertArcGisPayloadNotTruncatedOrError(parsed: unknown, sourceLabel: string): void {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`${sourceLabel} returned non-object response`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.error) {
    const errObj = obj.error as { message?: unknown; code?: unknown };
    const msg = cleanStr(errObj?.message) ?? 'Upstream GIS error';
    throw new Error(`${sourceLabel} error: ${msg}`);
  }
  const props = obj.properties as Record<string, unknown> | undefined;
  if (obj.exceededTransferLimit === true || props?.exceededTransferLimit === true) {
    throw new Error(`${sourceLabel} response truncated (exceededTransferLimit)`);
  }
  if (!Array.isArray(obj.features)) {
    throw new Error(`${sourceLabel} response missing features array`);
  }
}

export function parseLiveBioNetGeoJson(parsed: unknown): NormalizedBioNetFeature[] {
  assertArcGisPayloadNotTruncatedOrError(parsed, 'WCG BioNet');
  const rawFeatures = (parsed as { features: Array<Record<string, unknown>> }).features;
  const normalized: NormalizedBioNetFeature[] = [];

  for (let i = 0; i < rawFeatures.length; i++) {
    const item = rawFeatures[i];
    const geom = normalizeEsriOrGeoJsonGeometry(item?.geometry);
    if (!geom) continue;

    const props = (item?.properties ?? item?.attributes ?? {}) as Record<string, unknown>;
    const rawCat =
      cleanStr(props.CBA_CAT) ??
      cleanStr(props.BIONET_CAT) ??
      cleanStr(props.CATEGORY) ??
      cleanStr(props.CBA) ??
      cleanStr(props.CLASS) ??
      cleanStr(props.DESC_) ??
      cleanStr(props.CBA_DESC) ??
      cleanStr(props.DESIGNATION);

    const category = classifyBioNetCategory(rawCat);
    const objectId =
      cleanStr(props.OBJECTID) ??
      cleanStr(props.FID) ??
      cleanStr(item?.id) ??
      `bionet-${i + 1}`;
    const name =
      cleanStr(props.NAME) ??
      cleanStr(props.SITE_NAME) ??
      cleanStr(props.AREA_NAME) ??
      cleanStr(props.DESC_) ??
      (category !== 'NONE_MAPPED' ? `Western Cape ${category}` : `BioNet Polygon ${objectId}`);
    const vegetationType =
      cleanStr(props.VEG_TYPE) ??
      cleanStr(props.VEGETATION) ??
      cleanStr(props.VEGETATION_TYPE) ??
      cleanStr(props.HABITAT) ??
      null;
    const threatStatus =
      cleanStr(props.THREAT_STATUS) ??
      cleanStr(props.STATUS) ??
      cleanStr(props.ECOSYSTEM_STATUS) ??
      null;
    const managementObjective =
      cleanStr(props.MGMT_OBJ) ??
      cleanStr(props.MANAGEMENT) ??
      cleanStr(props.OBJECTIVE) ??
      null;

    normalized.push({
      type: 'Feature',
      id: objectId,
      geometry: geom,
      properties: {
        featureId: objectId,
        category,
        rawCategory: rawCat,
        name,
        vegetationType,
        threatStatus,
        managementObjective,
      },
    });
  }

  return normalized;
}

export function parseLiveTreeCanopiesGeoJson(parsed: unknown): NormalizedCanopyFeature[] {
  assertArcGisPayloadNotTruncatedOrError(parsed, 'CoCT Tree Canopies');
  const rawFeatures = (parsed as { features: Array<Record<string, unknown>> }).features;
  const normalized: NormalizedCanopyFeature[] = [];

  for (let i = 0; i < rawFeatures.length; i++) {
    const item = rawFeatures[i];
    const geom = normalizeEsriOrGeoJsonGeometry(item?.geometry);
    if (!geom) continue;

    const props = (item?.properties ?? item?.attributes ?? {}) as Record<string, unknown>;
    const objectId =
      cleanStr(props.OBJECTID) ??
      cleanStr(props.FID) ??
      cleanStr(item?.id) ??
      `canopy-${i + 1}`;
    const shapeAreaSqm = toFiniteNumber(props.Shape__Area ?? props.SHAPE__Area ?? props.SHAPE_Area);
    const shapeLengthM = toFiniteNumber(props.Shape__Length ?? props.SHAPE__Length ?? props.SHAPE_Length);

    normalized.push({
      type: 'Feature',
      id: objectId,
      geometry: geom,
      properties: {
        objectId,
        shapeAreaSqm,
        shapeLengthM,
      },
    });
  }

  return normalized;
}

function buildAbortSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return externalSignal;
}

function formatBboxKey(bbox: readonly [number, number, number, number]): string {
  return bbox.map((v) => v.toFixed(5)).join(',');
}

function assertValidBboxTuple(bbox: readonly [number, number, number, number]): void {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !isValidLongitude(minLng) ||
    !isValidLongitude(maxLng) ||
    !isValidLatitude(minLat) ||
    !isValidLatitude(maxLat) ||
    minLng >= maxLng ||
    minLat >= maxLat
  ) {
    throw new Error(`Invalid EPSG:4326 query bounding box: [${bbox.join(', ')}]`);
  }
  if (
    Math.abs(minLng) < NULL_ISLAND_EPSILON_1E4 &&
    Math.abs(maxLng) < NULL_ISLAND_EPSILON_1E4 &&
    Math.abs(minLat) < NULL_ISLAND_EPSILON_1E4 &&
    Math.abs(maxLat) < NULL_ISLAND_EPSILON_1E4
  ) {
    throw new Error('Null Island [0, 0] query bounding box rejected');
  }
}

async function fetchBoundedArcGisJson(
  upstreamUrl: string,
  useDirectEndpoint: boolean,
  sourceLabel: string,
  deps: ForestryBiodiversityDeps
): Promise<unknown> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error(`fetch is not available for ${sourceLabel}`);
  }
  const requestUrl = useDirectEndpoint ? upstreamUrl : resolveBrowserProxyUrl(upstreamUrl);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = buildAbortSignal(timeoutMs, deps.signal);

  const res = await fetchImpl(requestUrl, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal,
  });

  if (!res.ok) {
    throw new Error(`${sourceLabel} upstream HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (rawText.length > MAX_RESPONSE_BYTES) {
    throw new Error(`${sourceLabel} response exceeded size budget`);
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw new Error(`${sourceLabel} returned malformed JSON`);
  }
}

export async function fetchLiveBioNetFeaturesByBbox(
  bbox: readonly [number, number, number, number],
  deps: ForestryBiodiversityDeps = {}
): Promise<{ features: NormalizedBioNetFeature[]; retrievedAt: string }> {
  assertValidBboxTuple(bbox);

  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const cacheKey = formatBboxKey(bbox);
  const canUseSharedCache = !deps.bypassCache && !deps.bioNetEndpoint && !deps.fetchImpl;

  if (canUseSharedCache) {
    const cached = bioNetCache.get(cacheKey);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return cached.value;
    }
    const existing = bioNetInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const requestGeneration = cacheGeneration;
  const baseUrl = deps.bioNetEndpoint ?? WCG_BIONET_QUERY_URL;
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  const upstreamUrl = `${baseUrl}?${params.toString()}`;

  let promise: Promise<{ features: NormalizedBioNetFeature[]; retrievedAt: string }> | null = null;
  promise = (async () => {
    try {
      const parsed = await fetchBoundedArcGisJson(
        upstreamUrl,
        Boolean(deps.bioNetEndpoint),
        'WCG BioNet',
        deps
      );
      const features = parseLiveBioNetGeoJson(parsed);
      const result = { features, retrievedAt: nowDate.toISOString() };
      if (canUseSharedCache && requestGeneration === cacheGeneration) {
        setBoundedCache(bioNetCache, cacheKey, { value: result, fetchedAtMs: nowMs });
      }
      return result;
    } finally {
      if (canUseSharedCache && bioNetInFlight.get(cacheKey) === promise) {
        bioNetInFlight.delete(cacheKey);
      }
    }
  })();

  if (canUseSharedCache) {
    bioNetInFlight.set(cacheKey, promise);
  }
  return promise;
}

export async function fetchLiveTreeCanopyFeaturesByBbox(
  bbox: readonly [number, number, number, number],
  deps: ForestryBiodiversityDeps = {}
): Promise<{ features: NormalizedCanopyFeature[]; retrievedAt: string }> {
  assertValidBboxTuple(bbox);

  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const cacheKey = formatBboxKey(bbox);
  const canUseSharedCache = !deps.bypassCache && !deps.treeCanopiesEndpoint && !deps.fetchImpl;

  if (canUseSharedCache) {
    const cached = canopyCache.get(cacheKey);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return cached.value;
    }
    const existing = canopyInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const requestGeneration = cacheGeneration;
  const baseUrl = deps.treeCanopiesEndpoint ?? COCT_TREE_CANOPIES_QUERY_URL;
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID,Shape__Area,Shape__Length',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  const upstreamUrl = `${baseUrl}?${params.toString()}`;

  let promise: Promise<{ features: NormalizedCanopyFeature[]; retrievedAt: string }> | null = null;
  promise = (async () => {
    try {
      const parsed = await fetchBoundedArcGisJson(
        upstreamUrl,
        Boolean(deps.treeCanopiesEndpoint),
        'CoCT Tree Canopies',
        deps
      );
      const features = parseLiveTreeCanopiesGeoJson(parsed);
      const result = { features, retrievedAt: nowDate.toISOString() };
      if (canUseSharedCache && requestGeneration === cacheGeneration) {
        setBoundedCache(canopyCache, cacheKey, { value: result, fetchedAtMs: nowMs });
      }
      return result;
    } finally {
      if (canUseSharedCache && canopyInFlight.get(cacheKey) === promise) {
        canopyInFlight.delete(cacheKey);
      }
    }
  })();

  if (canUseSharedCache) {
    canopyInFlight.set(cacheKey, promise);
  }
  return promise;
}

function buildParcelFootprint(
  coords: [number, number],
  parcelGeometry?: Polygon | MultiPolygon | null,
  parcelAreaSqmOverride?: number | null
): { footprint: Feature<Polygon | MultiPolygon>; bbox: [number, number, number, number]; parcelAreaSqm: number } {
  if (parcelGeometry && isValidPolygonGeometry(parcelGeometry)) {
    const geomFeature: Feature<Polygon | MultiPolygon> =
      parcelGeometry.type === 'Polygon'
        ? polygon(parcelGeometry.coordinates)
        : multiPolygon(parcelGeometry.coordinates);
    const rawBbox = turfBbox(geomFeature);
    const computedArea = turfArea(geomFeature);
    const parcelAreaSqm =
      typeof parcelAreaSqmOverride === 'number' && Number.isFinite(parcelAreaSqmOverride) && parcelAreaSqmOverride > 0
        ? parcelAreaSqmOverride
        : Math.max(1, Math.round(computedArea));
    return {
      footprint: geomFeature,
      bbox: [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]],
      parcelAreaSqm,
    };
  }

  const targetArea =
    typeof parcelAreaSqmOverride === 'number' && Number.isFinite(parcelAreaSqmOverride) && parcelAreaSqmOverride > 0
      ? parcelAreaSqmOverride
      : DEFAULT_PARCEL_AREA_SQM;
  const radiusKm = Math.max(0.008, Math.min(0.25, Math.sqrt(targetArea / Math.PI) / 1000));
  const buffered = turfBuffer(point(coords), radiusKm, { units: 'kilometers', steps: 16 });
  const footprint: Feature<Polygon | MultiPolygon> =
    buffered && isValidPolygonGeometry(buffered.geometry)
      ? (buffered as Feature<Polygon | MultiPolygon>)
      : turfBboxPolygon([coords[0] - 0.00015, coords[1] - 0.00015, coords[0] + 0.00015, coords[1] + 0.00015]);
  const rawBbox = turfBbox(footprint);
  return {
    footprint,
    bbox: [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]],
    parcelAreaSqm: Math.max(1, Math.round(targetArea)),
  };
}

function extractCenterFromInput(input: ForestryBiodiversityInput): [number, number] | null {
  const fromCenter = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
  if (fromCenter) return fromCenter;

  if (input.parcelGeometry && isValidPolygonGeometry(input.parcelGeometry)) {
    const geomFeature: Feature<Polygon | MultiPolygon> =
      input.parcelGeometry.type === 'Polygon'
        ? polygon(input.parcelGeometry.coordinates)
        : multiPolygon(input.parcelGeometry.coordinates);
    const [minLng, minLat, maxLng, maxLat] = turfBbox(geomFeature);
    return extractValidLngLat([(minLng + maxLng) / 2, (minLat + maxLat) / 2], NULL_ISLAND_EPSILON_1E4);
  }

  return null;
}

export function computeCanopyMetrics(
  parcelFootprint: Feature<Polygon | MultiPolygon>,
  canopyFeatures: NormalizedCanopyFeature[],
  parcelAreaSqm: number,
  bioNetCategory?: BioNetCategory | null,
  proposedClearedCanopySqm?: number | null
): CanopyMetrics {
  const safeParcelArea = Math.max(1, parcelAreaSqm);
  let totalCanopyArea = 0;
  let intersectingCount = 0;

  for (const canopy of canopyFeatures) {
    try {
      const canopyGeom: Feature<Polygon | MultiPolygon> =
        canopy.geometry.type === 'Polygon'
          ? polygon(canopy.geometry.coordinates)
          : multiPolygon(canopy.geometry.coordinates);

      if (!turfBooleanIntersects(parcelFootprint, canopyGeom)) {
        continue;
      }

      intersectingCount += 1;
      const clipped = turfIntersect(featureCollection([parcelFootprint, canopyGeom]));
      if (clipped && isValidPolygonGeometry(clipped.geometry)) {
        totalCanopyArea += Math.max(0, turfArea(clipped));
      } else if (
        typeof canopy.properties.shapeAreaSqm === 'number' &&
        Number.isFinite(canopy.properties.shapeAreaSqm) &&
        canopy.properties.shapeAreaSqm > 0
      ) {
        totalCanopyArea += Math.min(canopy.properties.shapeAreaSqm, safeParcelArea);
      } else {
        totalCanopyArea += Math.min(turfArea(canopyGeom), safeParcelArea);
      }
    } catch {
      // Skip malformed individual canopy polygon without fabricating area
    }
  }

  const clampedCanopyArea = Number(Math.min(safeParcelArea, totalCanopyArea).toFixed(1));
  const canopyCoveragePct = Number(Math.min(100, (clampedCanopyArea / safeParcelArea) * 100).toFixed(1));

  const validCleared =
    typeof proposedClearedCanopySqm === 'number' &&
    Number.isFinite(proposedClearedCanopySqm) &&
    proposedClearedCanopySqm >= 0
      ? Number(proposedClearedCanopySqm.toFixed(1))
      : null;

  const guidance = getBioNetOffsetGuidance(bioNetCategory ?? 'NONE_MAPPED');
  const replacement =
    validCleared !== null
      ? calculateTreeReplacementCount(validCleared, bioNetCategory)
      : null;

  return {
    canopyAreaSqm: clampedCanopyArea,
    parcelAreaSqm: Math.round(safeParcelArea),
    canopyCoveragePct,
    canopyPolygonCount: intersectingCount,
    proposedClearedCanopySqm: validCleared,
    indicativeReplacementTrees: replacement ? replacement.replacementTrees : null,
    replacementRatioUsed: guidance.treeReplacementRatio,
  };
}

function evaluateBioNetMatches(
  coords: [number, number],
  parcelFootprint: Feature<Polygon | MultiPolygon>,
  features: NormalizedBioNetFeature[]
): {
  primaryCategory: BioNetCategory;
  primarySiteName: string | null;
  primaryVegetationType: string | null;
  matches: BioNetIntersectionMatch[];
} {
  const evalPt = point(coords);
  const matches: BioNetIntersectionMatch[] = [];

  for (const feat of features) {
    try {
      const bioGeom: Feature<Polygon | MultiPolygon> =
        feat.geometry.type === 'Polygon'
          ? polygon(feat.geometry.coordinates)
          : multiPolygon(feat.geometry.coordinates);

      const hits =
        turfBooleanIntersects(parcelFootprint, bioGeom) ||
        turfBooleanPointInPolygon(evalPt, bioGeom);

      if (!hits) continue;

      matches.push({
        featureId: feat.properties.featureId,
        category: feat.properties.category,
        name: feat.properties.name,
        vegetationType: feat.properties.vegetationType,
      });
    } catch {
      // Skip malformed geometry safely
    }
  }

  if (matches.length === 0) {
    return {
      primaryCategory: 'NONE_MAPPED',
      primarySiteName: null,
      primaryVegetationType: null,
      matches: [],
    };
  }

  matches.sort((a, b) => BIONET_PRIORITY[b.category] - BIONET_PRIORITY[a.category]);
  const primary = matches[0];
  return {
    primaryCategory: primary.category,
    primarySiteName: primary.name,
    primaryVegetationType: primary.vegetationType,
    matches,
  };
}

export async function evaluateForestryBiodiversityLive(
  input: ForestryBiodiversityInput,
  deps: ForestryBiodiversityDeps = {}
): Promise<ForestryBiodiversityResult> {
  const nowFn = deps.now ?? (() => new Date());
  const retrievedAt = nowFn().toISOString();
  const bioNetUrl = deps.bioNetEndpoint ?? WCG_BIONET_QUERY_URL;
  const treeCanopiesUrl = deps.treeCanopiesEndpoint ?? COCT_TREE_CANOPIES_QUERY_URL;

  const coords = extractCenterFromInput(input);
  if (!coords) {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      partialFailure: false,
      coordinates: null,
      bioNetCategory: null,
      bioNetSiteName: null,
      vegetationType: null,
      bioNetMatches: [],
      offsetGuidance: null,
      canopy: null,
      sourceStatus: { bioNet: 'unavailable', treeCanopies: 'unavailable' },
      sourceErrors: {
        bioNet: 'Valid EPSG:4326 parcel coordinates are required (Null Island [0, 0] and out-of-range coordinates rejected).',
        treeCanopies: 'Valid EPSG:4326 parcel coordinates are required (Null Island [0, 0] and out-of-range coordinates rejected).',
      },
      endpoints: { bioNetUrl, treeCanopiesUrl },
      retrievedAt,
      statutoryNotice: STATUTORY_ECOLOGY_DISCLAIMER,
      provenanceNote:
        'Parcel coordinates are missing, invalid, or on Null Island [0, 0]. Ecological screening failed closed as UNKNOWN_COVERAGE.',
    };
  }

  const { footprint, bbox, parcelAreaSqm } = buildParcelFootprint(
    coords,
    input.parcelGeometry,
    input.parcelAreaSqm
  );

  const [bioNetSettled, canopySettled] = await Promise.allSettled([
    fetchLiveBioNetFeaturesByBbox(bbox, deps),
    fetchLiveTreeCanopyFeaturesByBbox(bbox, deps),
  ]);

  const bioNetOk = bioNetSettled.status === 'fulfilled';
  const canopyOk = canopySettled.status === 'fulfilled';

  const bioNetError =
    bioNetSettled.status === 'rejected'
      ? bioNetSettled.reason instanceof Error
        ? bioNetSettled.reason.message
        : String(bioNetSettled.reason)
      : null;
  const canopyError =
    canopySettled.status === 'rejected'
      ? canopySettled.reason instanceof Error
        ? canopySettled.reason.message
        : String(canopySettled.reason)
      : null;

  const bioNetEval = bioNetOk
    ? evaluateBioNetMatches(coords, footprint, bioNetSettled.value.features)
    : null;

  const offsetGuidance = bioNetEval ? getBioNetOffsetGuidance(bioNetEval.primaryCategory) : null;

  const canopyMetrics = canopyOk
    ? computeCanopyMetrics(
        footprint,
        canopySettled.value.features,
        parcelAreaSqm,
        bioNetEval?.primaryCategory ?? null,
        input.proposedClearedCanopySqm
      )
    : null;

  // Fail closed whenever either upstream layer fails, times out, or truncates.
  if (!bioNetOk || !canopyOk) {
    const partialFailure = bioNetOk !== canopyOk;
    const failedNames: string[] = [];
    if (!bioNetOk) failedNames.push('Western Cape BioNet');
    if (!canopyOk) failedNames.push('City of Cape Town Tree Canopies');

    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      partialFailure,
      coordinates: coords,
      bioNetCategory: bioNetEval ? bioNetEval.primaryCategory : null,
      bioNetSiteName: bioNetEval ? bioNetEval.primarySiteName : null,
      vegetationType: bioNetEval ? bioNetEval.primaryVegetationType : null,
      bioNetMatches: bioNetEval ? bioNetEval.matches : [],
      offsetGuidance,
      canopy: canopyMetrics,
      sourceStatus: {
        bioNet: bioNetOk ? 'live' : 'unavailable',
        treeCanopies: canopyOk ? 'live' : 'unavailable',
      },
      sourceErrors: {
        bioNet: bioNetError,
        treeCanopies: canopyError,
      },
      endpoints: { bioNetUrl, treeCanopiesUrl },
      retrievedAt,
      statutoryNotice: STATUTORY_ECOLOGY_DISCLAIMER,
      provenanceNote: partialFailure
        ? `Partial screening failure: ${failedNames.join(' and ')} could not be verified. Overall verdict remains UNKNOWN_COVERAGE until both layers respond.`
        : `Upstream spatial services (${failedNames.join(' and ')}) were unavailable. Screening failed closed as UNKNOWN_COVERAGE with zero fabricated metrics.`,
    };
  }

  const primaryCategory = bioNetEval!.primaryCategory;
  const isProtected =
    primaryCategory === 'CBA 1a' ||
    primaryCategory === 'CBA 1b' ||
    primaryCategory === 'CBA 1c' ||
    primaryCategory === 'CBA 2' ||
    primaryCategory === 'ESA 1' ||
    primaryCategory === 'ESA 2';

  const verdict: ForestryBiodiversityVerdict = isProtected
    ? 'BIONET_PROTECTED'
    : 'CANOPY_MEASURED_OUTSIDE_BIONET';

  return {
    verdict,
    status: isProtected ? 'protected' : 'outside_mapped_bionet',
    partialFailure: false,
    coordinates: coords,
    bioNetCategory: primaryCategory,
    bioNetSiteName: bioNetEval!.primarySiteName,
    vegetationType: bioNetEval!.primaryVegetationType,
    bioNetMatches: bioNetEval!.matches,
    offsetGuidance,
    canopy: canopyMetrics,
    sourceStatus: { bioNet: 'live', treeCanopies: 'live' },
    sourceErrors: { bioNet: null, treeCanopies: null },
    endpoints: { bioNetUrl, treeCanopiesUrl },
    retrievedAt: bioNetSettled.value.retrievedAt,
    statutoryNotice: STATUTORY_ECOLOGY_DISCLAIMER,
    provenanceNote: isProtected
      ? `Live spatial screening confirmed ${primaryCategory} intersection (${bioNetEval!.primarySiteName}) and ${canopyMetrics!.canopyAreaSqm}m² (${canopyMetrics!.canopyCoveragePct}%) measured LiDAR tree canopy.`
      : `Live spatial screening measured ${canopyMetrics!.canopyAreaSqm}m² (${canopyMetrics!.canopyCoveragePct}%) LiDAR tree canopy with no mapped CBA or ESA intersection. Statutory caveat applies — site-level protected tree and NEMA checks remain required.`,
  };
}
