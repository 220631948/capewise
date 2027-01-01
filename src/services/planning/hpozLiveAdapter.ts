/**
 * ============================================================
 * FILE: src/services/planning/hpozLiveAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript HPOZ spatial evaluator and live City of Cape Town
 *   ODP_SPLIT_3 / FeatureServer / 3 (DATA-022) adapter with bounded TTL
 *   caching and fail-soft fallback to promulgated static boundaries.
 *
 * RESPONSIBILITIES:
 *   - Evaluate EPSG:4326 [lng, lat] against Polygon and MultiPolygon HPOZ
 *     features using tri-state verdicts (INSIDE_MAPPED_HPOZ, WITHIN_50M_BUFFER,
 *     OUTSIDE_MAPPED_EXTENT, UNKNOWN_COVERAGE).
 *   - Evaluate NHRA Section 34 60-year structure demolition protection.
 *   - Query live CoCT Formal Protections (HPOZ MPBL) FeatureServer/3 (DATA-022)
 *     and normalise official gazette, grading, significance, and file fields.
 *   - Fall back honestly to static COCT_HERITAGE_BOUNDARIES when upstream is
 *     unreachable, preserving exact dataSource provenance.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS domain module consumed by HeritageService.ts (Express & UI)
 *   and src/agent-core/tools/heritageLookup.ts (framework-free agent loop).
 *   Must remain free of Express, Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - ODP_SPLIT_3_HPOZ_URL
 *   - evaluateSection34(), evaluateHeritageAgainstFeatures()
 *   - fetchLiveHpozFeatures(), evaluateHeritageLive(), clearLiveHpozCache()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/point-to-polygon-distance, @turf/helpers
 *   - ../../data/coctHeritageBoundaries (static fallback seed)
 *
 * DATA FLOW:
 *   Input:  [lng, lat] or { lng, lat }, HeritageCheckOptions, optional HpozLiveDeps
 *   Output: HeritageStatusResult with official gazette fields & dataSource provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Route browser live HPOZ GET fetches through /api/proxy via
 *     resolveBrowserProxyUrl() unless a custom deps.endpoint is supplied, keeping
 *     server/Node direct fetches intact.
 *   - 2026-12-06: Created for Beyond Limits Cycle 2 (DATA-022 live HPOZ wiring +
 *     GeoAI heritage_lookup grounding).
 *   - 2026-12-30: Added WeakMap-cached AABB spatial index with pre-wrapped Turf
 *     geometries, conservative lower-bound distance pruning, static feature
 *     memoization, and single-flight in-flight fetch coalescing with cache
 *     generation invalidation.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Never label any parcel "heritage-clear"; Section 34 applies province-wide.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import { COCT_HERITAGE_BOUNDARIES } from '../../data/coctHeritageBoundaries';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { resolveBrowserProxyUrl } from '../../utils/apiConfig';

export const ODP_SPLIT_3_HPOZ_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query';

export const STATIC_HERITAGE_DATASET_ID = 'cct-heritage-overlay-v1';
export const STATIC_HERITAGE_DATASET_VERSION_DATE = '2025-06-30';
export const LIVE_HERITAGE_DATASET_ID = 'DATA-022';

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 3_000_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const EARTH_RADIUS_METERS = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = EARTH_RADIUS_METERS * DEG_TO_RAD;
const AABB_LOWER_BOUND_SAFETY_FACTOR = 0.99;

export type HeritageVerdict =
  | 'INSIDE_MAPPED_HPOZ'
  | 'WITHIN_50M_BUFFER'
  | 'OUTSIDE_MAPPED_EXTENT'
  | 'UNKNOWN_COVERAGE'
  | 'REVIEW_REQUIRED';

export type HeritageDataSource = 'cct-odp-split3-live' | 'cct-hpoz-static-seed';

export interface StructureAgeEvaluation {
  yearBuilt: number | null;
  ageYears: number | null;
  isStructureAge60Plus: boolean | null;
  source: 'user-entered' | 'unverified' | 'official';
  section34Triggered: boolean;
  advisoryNotice: string;
}

export interface HeritageCheckOptions {
  yearBuilt?: number | null;
  structureAgeYears?: number | null;
  source?: 'user-entered' | 'unverified' | 'official';
}

export interface HeritageStatusResult {
  /** Canonical tri-state verdict model (QDR-083) */
  verdict: HeritageVerdict;
  /** Legacy status for backwards compatibility: 'inside' | 'buffer_50m' | 'clear' | 'unknown' */
  status: 'inside' | 'buffer_50m' | 'clear' | 'unknown';
  zoneId: string | null;
  zoneName: string | null;
  grade: string | null;
  protectionTier: 'National' | 'Provincial' | 'Local' | null;
  permitRequired: boolean;
  advisoryReview: boolean;
  distanceMeters: number;
  provenanceNote: string;
  proclamationGazette: string | null;
  /** Section 34 NHRA general 60-year structure protection evaluation */
  section34: StructureAgeEvaluation;
  /** Convenience fields for downstream consumers */
  isStructureAge60Plus: boolean | null;
  structureAgeYears: number | null;
  datasetId: string;
  datasetVersionDate: string;
  retrievedAt: string;
  /** Live ODP_SPLIT_3 enrichment fields (DATA-022) */
  dataSource?: HeritageDataSource;
  managementLevel?: string | null;
  statementOfSignificance?: string | null;
  specialProvisions?: string | null;
  planNumber?: string | null;
  fileNumber?: string | null;
  liveFallbackReason?: string | null;
}

export interface NormalizedHpozProperties {
  zoneId: string;
  zoneName: string;
  grading: string;
  proclamationGazette: string;
  protectionTier: 'National' | 'Provincial' | 'Local';
  regulatoryNotice: string;
  managementLevel: string | null;
  statementOfSignificance: string | null;
  specialProvisions: string | null;
  planNumber: string | null;
  fileNumber: string | null;
}

export type NormalizedHpozFeature = Feature<Polygon | MultiPolygon, NormalizedHpozProperties>;

export interface HpozLiveDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  bypassCache?: boolean;
}

interface LiveCacheEntry {
  features: NormalizedHpozFeature[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

type AabbTuple = readonly [minLng: number, minLat: number, maxLng: number, maxLat: number];

interface IndexedPolygonPart {
  bbox: AabbTuple;
  turfPolygon: Feature<Polygon>;
}

interface IndexedHpozFeature {
  feature: NormalizedHpozFeature;
  bbox: AabbTuple;
  turfGeometry: Feature<Polygon | MultiPolygon>;
  parts: IndexedPolygonPart[];
}

export interface HpozEvalMetrics {
  totalFeatures: number;
  pointInPolygonCalls: number;
  distanceCalls: number;
  aabbPrunedPass1: number;
  aabbPrunedPass2: number;
}

let liveCache: LiveCacheEntry | null = null;
let inFlightFetch: Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> | null = null;
let cacheGeneration = 0;

let memoizedStaticFeatures: NormalizedHpozFeature[] | null = null;
const featureArrayIndexCache = new WeakMap<NormalizedHpozFeature[], IndexedHpozFeature[]>();
const singleFeatureIndexCache = new WeakMap<NormalizedHpozFeature, IndexedHpozFeature>();

let lastEvalTotalFeatures = 0;
let lastEvalPointInPolygonCalls = 0;
let lastEvalDistanceCalls = 0;
let lastEvalAabbPrunedPass1 = 0;
let lastEvalAabbPrunedPass2 = 0;

export function getLastHpozEvalMetrics(): HpozEvalMetrics {
  return {
    totalFeatures: lastEvalTotalFeatures,
    pointInPolygonCalls: lastEvalPointInPolygonCalls,
    distanceCalls: lastEvalDistanceCalls,
    aabbPrunedPass1: lastEvalAabbPrunedPass1,
    aabbPrunedPass2: lastEvalAabbPrunedPass2,
  };
}

export function clearLiveHpozCache(): void {
  liveCache = null;
  inFlightFetch = null;
  cacheGeneration += 1;
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function formatGazetteDate(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const s = cleanStr(raw);
  if (!s) return null;
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? s : new Date(parsed).toISOString().slice(0, 10);
}

function deriveProtectionTier(
  grade: string | null,
  status: string | null
): 'National' | 'Provincial' | 'Local' {
  const norm = `${grade ?? ''} ${status ?? ''}`.toLowerCase();
  if (norm.includes('grade 1') || norm.includes('national') || norm.includes('nhs')) {
    return 'National';
  }
  if (norm.includes('grade 2') || norm.includes('provincial') || norm.includes('phs')) {
    return 'Provincial';
  }
  return 'Local';
}

function isValidRing(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
    if (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4) return false;
  }
  return true;
}

function isValidGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: string; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    return g.coordinates.length > 0 && g.coordinates.every((r) => isValidRing(r as Position[]));
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    return (
      g.coordinates.length > 0 &&
      g.coordinates.every(
        (poly) =>
          Array.isArray(poly) &&
          poly.length > 0 &&
          poly.every((r) => isValidRing(r as Position[]))
      )
    );
  }
  return false;
}

export function normalizeStaticHpozFeatures(): NormalizedHpozFeature[] {
  if (memoizedStaticFeatures) {
    return memoizedStaticFeatures;
  }
  const normalized: NormalizedHpozFeature[] = COCT_HERITAGE_BOUNDARIES.features.map((f) => ({
    type: 'Feature',
    id: f.id ?? f.properties.zoneId,
    properties: {
      zoneId: f.properties.zoneId,
      zoneName: f.properties.zoneName,
      grading: f.properties.grading,
      proclamationGazette: f.properties.proclamationGazette,
      protectionTier: f.properties.protectionTier,
      regulatoryNotice: f.properties.regulatoryNotice,
      managementLevel: null,
      statementOfSignificance: null,
      specialProvisions: null,
      planNumber: null,
      fileNumber: null,
    },
    geometry: f.geometry,
  }));
  memoizedStaticFeatures = normalized;
  getOrBuildFeatureIndex(normalized);
  return normalized;
}

export function parseLiveHpozGeoJson(raw: unknown): NormalizedHpozFeature[] {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid HPOZ GeoJSON payload');
  }
  const fc = raw as FeatureCollection;
  if (!Array.isArray(fc.features)) {
    throw new Error('HPOZ GeoJSON payload missing features array');
  }

  const out: NormalizedHpozFeature[] = [];
  for (let i = 0; i < fc.features.length; i++) {
    const f = fc.features[i];
    if (!f || !isValidGeometry(f.geometry)) continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;

    const objectId = cleanStr(p.OBJECTID) ?? String(i + 1);
    const zoneName = cleanStr(p.CNSR_AREA) ?? `CoCT HPOZ #${objectId}`;
    const gztNmbr = cleanStr(p.GZT_NMBR);
    const gztDate = formatGazetteDate(p.GZT_DATE);
    const stts = cleanStr(p.STTS);
    const grade = cleanStr(p.GRD) ?? 'MPBL HPOZ';
    const managementLevel = cleanStr(p.ML);
    const statementOfSignificance = cleanStr(p.STMT_SGNF);
    const specialProvisions = cleanStr(p.SPCL_PRVS);
    const planNumber = cleanStr(p.PLAN_NMBR);
    const fileNumber = cleanStr(p.FILE_NMBR);

    const gazetteParts: string[] = [];
    if (gztNmbr) gazetteParts.push(`Gazette ${gztNmbr}`);
    if (gztDate) gazetteParts.push(gztDate);
    if (stts) gazetteParts.push(stts);
    const proclamationGazette =
      gazetteParts.length > 0 ? gazetteParts.join(' · ') : 'CoCT MPBL Formal Protections (ODP_SPLIT_3)';

    out.push({
      type: 'Feature',
      id: `odp-hpoz-${objectId}`,
      properties: {
        zoneId: `odp-hpoz-${objectId}`,
        zoneName,
        grading: grade,
        proclamationGazette,
        protectionTier: deriveProtectionTier(grade, stts),
        regulatoryNotice:
          specialProvisions ??
          statementOfSignificance ??
          'Promulgated City of Cape Town Heritage Protection Overlay Zone (ODP_SPLIT_3). NHRA Section 34 and CoCT MPBL approval procedures apply.',
        managementLevel,
        statementOfSignificance,
        specialProvisions,
        planNumber,
        fileNumber,
      },
      geometry: f.geometry,
    });
  }
  return out;
}

export function evaluateSection34(
  options?: HeritageCheckOptions,
  nowDate: Date = new Date()
): StructureAgeEvaluation {
  const currentYear = nowDate.getFullYear();
  let yearBuilt: number | null = null;
  let ageYears: number | null = null;
  let isStructureAge60Plus: boolean | null = null;
  let source: 'user-entered' | 'unverified' | 'official' = 'unverified';
  let section34Triggered = false;
  let advisoryNotice: string;

  const rawYear =
    options?.yearBuilt !== undefined && options.yearBuilt !== null && Number.isFinite(options.yearBuilt)
      ? Math.floor(Number(options.yearBuilt))
      : null;

  const rawAge =
    options?.structureAgeYears !== undefined &&
    options.structureAgeYears !== null &&
    Number.isFinite(options.structureAgeYears)
      ? Math.floor(Number(options.structureAgeYears))
      : null;

  if (rawYear !== null && rawYear > 0 && rawYear <= currentYear) {
    yearBuilt = rawYear;
    ageYears = Math.max(0, currentYear - yearBuilt);
    isStructureAge60Plus = ageYears >= 60;
    source = options?.source || 'user-entered';
    section34Triggered = isStructureAge60Plus;
    if (isStructureAge60Plus) {
      advisoryNotice = `Section 34 NHRA Review Prompt: Structure built in ${yearBuilt} (age ${ageYears} years, >= 60 years) flags potential permit requirement from Heritage Western Cape (HWC) prior to alteration or demolition, regardless of overlay membership. Review prompt only — not an official permit determination.`;
    } else {
      advisoryNotice = `Section 34 NHRA Review Prompt: Structure built in ${yearBuilt} (age ${ageYears} years, < 60 years) is below statutory 60-year threshold. General Section 34 review prompt not triggered.`;
    }
  } else if (rawAge !== null && rawAge >= 0 && rawAge <= 400) {
    ageYears = rawAge;
    yearBuilt = currentYear - ageYears;
    isStructureAge60Plus = ageYears >= 60;
    source = options?.source || 'user-entered';
    section34Triggered = isStructureAge60Plus;
    if (isStructureAge60Plus) {
      advisoryNotice = `Section 34 NHRA Review Prompt: Structure age of ${ageYears} years (>= 60 years) flags potential permit requirement from Heritage Western Cape (HWC) prior to alteration or demolition, regardless of overlay membership. Review prompt only — not an official permit determination.`;
    } else {
      advisoryNotice = `Section 34 NHRA Review Prompt: Structure age of ${ageYears} years (< 60 years) is below statutory 60-year threshold. General Section 34 review prompt not triggered.`;
    }
  } else {
    advisoryNotice =
      'Section 34 NHRA Advisory: Structure age unverified. Under Section 34(1) of the National Heritage Resources Act (Act 25 of 1999), any structure older than 60 years requires an HWC permit before alteration or demolition. Cadastral registration date must not be substituted for construction year.';
  }

  return {
    yearBuilt,
    ageYears,
    isStructureAge60Plus,
    source,
    section34Triggered,
    advisoryNotice,
  };
}

function computePolygonRingsAabb(rings: Position[][]): AabbTuple {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      const lng = pt[0];
      const lat = pt[1];
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    }
  }

  return [minLng, minLat, maxLng, maxLat];
}

function indexSingleFeature(feature: NormalizedHpozFeature): IndexedHpozFeature {
  const cached = singleFeatureIndexCache.get(feature);
  if (cached) return cached;

  const geom = feature.geometry;
  let indexed: IndexedHpozFeature;

  if (geom.type === 'Polygon') {
    const bbox = computePolygonRingsAabb(geom.coordinates);
    const turfPolygon = polygon(geom.coordinates);
    indexed = {
      feature,
      bbox,
      turfGeometry: turfPolygon,
      parts: [{ bbox, turfPolygon }],
    };
  } else {
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    const parts: IndexedPolygonPart[] = new Array(geom.coordinates.length);

    for (let i = 0; i < geom.coordinates.length; i++) {
      const rings = geom.coordinates[i];
      const partBbox = computePolygonRingsAabb(rings);
      if (partBbox[0] < minLng) minLng = partBbox[0];
      if (partBbox[1] < minLat) minLat = partBbox[1];
      if (partBbox[2] > maxLng) maxLng = partBbox[2];
      if (partBbox[3] > maxLat) maxLat = partBbox[3];
      parts[i] = {
        bbox: partBbox,
        turfPolygon: polygon(rings),
      };
    }

    indexed = {
      feature,
      bbox: [minLng, minLat, maxLng, maxLat],
      turfGeometry: multiPolygon(geom.coordinates),
      parts,
    };
  }

  singleFeatureIndexCache.set(feature, indexed);
  return indexed;
}

function getOrBuildFeatureIndex(features: NormalizedHpozFeature[]): IndexedHpozFeature[] {
  const cached = featureArrayIndexCache.get(features);
  if (cached) return cached;

  const indexed: IndexedHpozFeature[] = new Array(features.length);
  for (let i = 0; i < features.length; i++) {
    indexed[i] = indexSingleFeature(features[i]);
  }
  featureArrayIndexCache.set(features, indexed);
  return indexed;
}

function pointInAabb(lng: number, lat: number, bbox: AabbTuple): boolean {
  return lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

function computeAabbLowerBoundMeters(lng: number, lat: number, bbox: AabbTuple): number {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const dxDeg = lng < minLng ? minLng - lng : lng > maxLng ? lng - maxLng : 0;
  const dyDeg = lat < minLat ? minLat - lat : lat > maxLat ? lat - maxLat : 0;

  if (dxDeg === 0 && dyDeg === 0) {
    return 0;
  }

  const dyMeters = dyDeg * METERS_PER_DEG_LAT;
  if (dxDeg > 90) {
    return dyMeters * AABB_LOWER_BOUND_SAFETY_FACTOR;
  }

  const maxAbsLat = Math.min(90, Math.max(Math.abs(lat), Math.abs(minLat), Math.abs(maxLat)));
  const dxMeters = dxDeg * METERS_PER_DEG_LAT * Math.cos(maxAbsLat * DEG_TO_RAD);
  return Math.hypot(dxMeters, dyMeters) * AABB_LOWER_BOUND_SAFETY_FACTOR;
}

function pointInsideIndexedFeature(
  evalPt: ReturnType<typeof point>,
  lng: number,
  lat: number,
  item: IndexedHpozFeature
): boolean {
  if (!pointInAabb(lng, lat, item.bbox)) {
    return false;
  }
  if (item.parts.length > 1) {
    let inAnyPart = false;
    for (let i = 0; i < item.parts.length; i++) {
      if (pointInAabb(lng, lat, item.parts[i].bbox)) {
        inAnyPart = true;
        break;
      }
    }
    if (!inAnyPart) {
      return false;
    }
  }
  lastEvalPointInPolygonCalls += 1;
  return booleanPointInPolygon(evalPt, item.turfGeometry);
}

function pointToIndexedFeatureDistanceMeters(
  evalPt: ReturnType<typeof point>,
  lng: number,
  lat: number,
  item: IndexedHpozFeature,
  currentBestMeters: number
): number {
  const { parts } = item;
  if (parts.length === 1) {
    lastEvalDistanceCalls += 1;
    return pointToPolygonDistance(evalPt, parts[0].turfPolygon, { units: 'meters' });
  }

  const partCandidates: Array<{ part: IndexedPolygonPart; lowerBound: number }> = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    partCandidates[i] = {
      part: parts[i],
      lowerBound: computeAabbLowerBoundMeters(lng, lat, parts[i].bbox),
    };
  }
  partCandidates.sort((a, b) => a.lowerBound - b.lowerBound);

  let min = Infinity;
  let cutoff = currentBestMeters;
  for (let i = 0; i < partCandidates.length; i++) {
    const candidate = partCandidates[i];
    if (candidate.lowerBound >= cutoff) {
      break;
    }
    lastEvalDistanceCalls += 1;
    const d = pointToPolygonDistance(evalPt, candidate.part.turfPolygon, { units: 'meters' });
    if (d <= 0) {
      return d;
    }
    if (d < min) {
      min = d;
      if (d < cutoff) {
        cutoff = d;
      }
    }
  }
  return min;
}

function extractCoordinates(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined
): [number, number] | null {
  return extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
}

function buildInsideResult(
  feature: NormalizedHpozFeature,
  section34: StructureAgeEvaluation,
  meta: {
    datasetId: string;
    datasetVersionDate: string;
    retrievedAt: string;
    dataSource: HeritageDataSource;
    liveFallbackReason?: string | null;
  }
): HeritageStatusResult {
  const p = feature.properties;
  return {
    verdict: 'INSIDE_MAPPED_HPOZ',
    status: 'inside',
    zoneId: p.zoneId,
    zoneName: p.zoneName,
    grade: p.grading,
    protectionTier: p.protectionTier,
    permitRequired: true,
    advisoryReview: true,
    distanceMeters: 0,
    provenanceNote: `Promulgated HPOZ precinct (${p.proclamationGazette}). NHRA Section 34 and CoCT MPBL heritage approval procedures apply. Advisory review only — not an official permit determination.`,
    proclamationGazette: p.proclamationGazette,
    section34,
    isStructureAge60Plus: section34.isStructureAge60Plus,
    structureAgeYears: section34.ageYears,
    datasetId: meta.datasetId,
    datasetVersionDate: meta.datasetVersionDate,
    retrievedAt: meta.retrievedAt,
    dataSource: meta.dataSource,
    managementLevel: p.managementLevel,
    statementOfSignificance: p.statementOfSignificance,
    specialProvisions: p.specialProvisions,
    planNumber: p.planNumber,
    fileNumber: p.fileNumber,
    liveFallbackReason: meta.liveFallbackReason ?? null,
  };
}

export function evaluateHeritageAgainstFeatures(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  features: NormalizedHpozFeature[],
  options: HeritageCheckOptions | undefined,
  meta: {
    datasetId: string;
    datasetVersionDate: string;
    retrievedAt: string;
    dataSource: HeritageDataSource;
    liveFallbackReason?: string | null;
  },
  nowDate: Date = new Date()
): HeritageStatusResult {
  const section34 = evaluateSection34(options, nowDate);
  const coords = extractCoordinates(lngLat);

  if (!coords) {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: false,
      distanceMeters: -1,
      provenanceNote:
        'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Heritage status could not be evaluated.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: meta.datasetId,
      datasetVersionDate: meta.datasetVersionDate,
      retrievedAt: meta.retrievedAt,
      dataSource: meta.dataSource,
      liveFallbackReason: meta.liveFallbackReason ?? null,
    };
  }

  try {
    lastEvalTotalFeatures = features.length;
    lastEvalPointInPolygonCalls = 0;
    lastEvalDistanceCalls = 0;
    lastEvalAabbPrunedPass1 = 0;
    lastEvalAabbPrunedPass2 = 0;

    if (features.length === 0) {
      return {
        verdict: 'OUTSIDE_MAPPED_EXTENT',
        status: 'clear',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: -1,
        provenanceNote:
          'No promulgated HPOZ overlay polygons present in current dataset. Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.',
        proclamationGazette: null,
        section34,
        isStructureAge60Plus: section34.isStructureAge60Plus,
        structureAgeYears: section34.ageYears,
        datasetId: meta.datasetId,
        datasetVersionDate: meta.datasetVersionDate,
        retrievedAt: meta.retrievedAt,
        dataSource: meta.dataSource,
        liveFallbackReason: meta.liveFallbackReason ?? null,
      };
    }

    const evalPt = point(coords);
    const [lng, lat] = coords;
    const indexed = getOrBuildFeatureIndex(features);

    for (let i = 0; i < indexed.length; i++) {
      const callsBefore = lastEvalPointInPolygonCalls;
      if (pointInsideIndexedFeature(evalPt, lng, lat, indexed[i])) {
        return buildInsideResult(indexed[i].feature, section34, meta);
      }
      if (lastEvalPointInPolygonCalls === callsBefore) {
        lastEvalAabbPrunedPass1 += 1;
      }
    }

    const candidates: Array<{ item: IndexedHpozFeature; lowerBound: number; originalIndex: number }> =
      new Array(indexed.length);
    for (let i = 0; i < indexed.length; i++) {
      candidates[i] = {
        item: indexed[i],
        lowerBound: computeAabbLowerBoundMeters(lng, lat, indexed[i].bbox),
        originalIndex: i,
      };
    }
    candidates.sort((a, b) => a.lowerBound - b.lowerBound || a.originalIndex - b.originalIndex);

    let minDistanceMeters = Infinity;
    let nearestFeature = features[0];
    let nearestOriginalIndex = 0;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (candidate.lowerBound >= minDistanceMeters) {
        lastEvalAabbPrunedPass2 += candidates.length - i;
        break;
      }

      const d = pointToIndexedFeatureDistanceMeters(
        evalPt,
        lng,
        lat,
        candidate.item,
        minDistanceMeters
      );
      if (d <= 0) {
        return buildInsideResult(candidate.item.feature, section34, meta);
      }
      if (
        d < minDistanceMeters ||
        (d === minDistanceMeters && candidate.originalIndex < nearestOriginalIndex)
      ) {
        minDistanceMeters = d;
        nearestFeature = candidate.item.feature;
        nearestOriginalIndex = candidate.originalIndex;
      }
    }

    const roundedDistance = Math.round(minDistanceMeters);

    if (roundedDistance <= 50) {
      const p = nearestFeature.properties;
      return {
        verdict: 'WITHIN_50M_BUFFER',
        status: 'buffer_50m',
        zoneId: p.zoneId,
        zoneName: p.zoneName,
        grade: p.grading,
        protectionTier: p.protectionTier,
        permitRequired: false,
        advisoryReview: true,
        distanceMeters: Math.max(1, roundedDistance),
        provenanceNote: `Within 50m statutory buffer of ${p.zoneName} (${p.proclamationGazette}). Heritage visual impact assessment advisory review applies.`,
        proclamationGazette: p.proclamationGazette,
        section34,
        isStructureAge60Plus: section34.isStructureAge60Plus,
        structureAgeYears: section34.ageYears,
        datasetId: meta.datasetId,
        datasetVersionDate: meta.datasetVersionDate,
        retrievedAt: meta.retrievedAt,
        dataSource: meta.dataSource,
        managementLevel: p.managementLevel,
        statementOfSignificance: p.statementOfSignificance,
        specialProvisions: p.specialProvisions,
        planNumber: p.planNumber,
        fileNumber: p.fileNumber,
        liveFallbackReason: meta.liveFallbackReason ?? null,
      };
    }

    return {
      verdict: 'OUTSIDE_MAPPED_EXTENT',
      status: 'clear',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: false,
      distanceMeters: Math.max(51, roundedDistance),
      provenanceNote:
        'Property is beyond 50m buffer of any promulgated CoCT HPOZ precinct. Note: Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: meta.datasetId,
      datasetVersionDate: meta.datasetVersionDate,
      retrievedAt: meta.retrievedAt,
      dataSource: meta.dataSource,
      liveFallbackReason: meta.liveFallbackReason ?? null,
    };
  } catch {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: false,
      distanceMeters: -1,
      provenanceNote: 'Heritage spatial evaluation error degraded gracefully.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: meta.datasetId,
      datasetVersionDate: meta.datasetVersionDate,
      retrievedAt: meta.retrievedAt,
      dataSource: meta.dataSource,
      liveFallbackReason: meta.liveFallbackReason ?? null,
    };
  }
}

export async function fetchLiveHpozFeatures(
  deps: HpozLiveDeps = {}
): Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const canUseSharedCache = !deps.bypassCache && !deps.endpoint;

  if (canUseSharedCache) {
    if (liveCache && nowMs - liveCache.fetchedAtMs < CACHE_TTL_MS) {
      return { features: liveCache.features, retrievedAt: liveCache.retrievedAtIso };
    }
    if (inFlightFetch) {
      return inFlightFetch;
    }
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available for live HPOZ query');
  }

  const requestGeneration = cacheGeneration;
  const baseUrl = deps.endpoint ?? ODP_SPLIT_3_HPOZ_URL;
  const params = new URLSearchParams({
    where: '1=1',
    outFields:
      'OBJECTID,CNSR_AREA,GZT_NMBR,GZT_DATE,STTS,STMT_SGNF,HPO,GRD,ML,PLAN_NMBR,FILE_NMBR,SPCL_PRVS',
    returnGeometry: 'true',
    outSR: '4326',
    geometryPrecision: '6',
    f: 'geojson',
  });

  const upstreamUrl = `${baseUrl}?${params.toString()}`;
  const requestUrl = deps.endpoint ? upstreamUrl : resolveBrowserProxyUrl(upstreamUrl);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let fetchPromise: Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> | null = null;
  fetchPromise = (async (): Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> => {
    try {
      const res = await fetchImpl(requestUrl, {
        method: 'GET',
        headers: { Accept: 'application/geo+json, application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HPOZ live upstream HTTP ${res.status}`);
      }
      const rawText = await res.text();

      if (rawText.length > MAX_RESPONSE_BYTES) {
        throw new Error('HPOZ live response exceeded size budget');
      }

      const parsed = JSON.parse(rawText);
      const features = parseLiveHpozGeoJson(parsed);
      if (features.length === 0) {
        throw new Error('HPOZ live endpoint returned zero valid polygons');
      }

      getOrBuildFeatureIndex(features);

      const retrievedAt = nowDate.toISOString();
      if (!deps.endpoint && requestGeneration === cacheGeneration) {
        liveCache = {
          features,
          fetchedAtMs: nowMs,
          retrievedAtIso: retrievedAt,
        };
      }

      return { features, retrievedAt };
    } finally {
      if (canUseSharedCache && inFlightFetch === fetchPromise) {
        inFlightFetch = null;
      }
    }
  })();

  if (canUseSharedCache) {
    inFlightFetch = fetchPromise;
  }

  return fetchPromise;
}

export async function evaluateHeritageLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  options?: HeritageCheckOptions,
  deps: HpozLiveDeps = {}
): Promise<HeritageStatusResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();

  try {
    const { features, retrievedAt } = await fetchLiveHpozFeatures(deps);
    return evaluateHeritageAgainstFeatures(
      lngLat,
      features,
      options,
      {
        datasetId: LIVE_HERITAGE_DATASET_ID,
        datasetVersionDate: retrievedAt.slice(0, 10),
        retrievedAt,
        dataSource: 'cct-odp-split3-live',
      },
      nowDate
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return evaluateHeritageAgainstFeatures(
      lngLat,
      normalizeStaticHpozFeatures(),
      options,
      {
        datasetId: STATIC_HERITAGE_DATASET_ID,
        datasetVersionDate: STATIC_HERITAGE_DATASET_VERSION_DATE,
        retrievedAt: nowDate.toISOString(),
        dataSource: 'cct-hpoz-static-seed',
        liveFallbackReason: reason,
      },
      nowDate
    );
  }
}
