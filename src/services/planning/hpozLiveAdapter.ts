/**
 * ============================================================
 * FILE: src/services/planning/hpozLiveAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript HPOZ spatial evaluator and live City of Cape Town
 *   ODP_SPLIT_3 / FeatureServer / 3 (DATA-022) adapter with cell-scoped
 *   ArcGIS spatial envelope queries, bounded single-flight LRU TTL caching,
 *   precomputed AABB pruning, and fail-soft fallback to promulgated static
 *   boundaries.
 *
 * RESPONSIBILITIES:
 *   - Map valid EPSG:4326 [lng, lat] coordinates to deterministic 0.05-degree
 *     geographic grid cells buffered outward by at least 150m (>= 100m
 *     guardrail) so 50m statutory buffers never miss across cell edges.
 *   - Evaluate EPSG:4326 [lng, lat] against Polygon and MultiPolygon HPOZ
 *     features using precomputed AABBs, cached Turf polygon wrappers, and
 *     tri-state verdicts (INSIDE_MAPPED_HPOZ, WITHIN_50M_BUFFER,
 *     OUTSIDE_MAPPED_EXTENT, UNKNOWN_COVERAGE).
 *   - Evaluate NHRA Section 34 60-year structure demolition protection.
 *   - Query live CoCT Formal Protections (HPOZ MPBL) FeatureServer/3 (DATA-022)
 *     using ArcGIS spatial envelope parameters (esriGeometryEnvelope +
 *     esriSpatialRelIntersects + inSR=4326) with per-cell single-flight
 *     coalescing and bounded LRU TTL caching.
 *   - Handle zero-polygon empty cells explicitly as OUTSIDE_MAPPED_EXTENT with
 *     guaranteed minimum cell-boundary clearance distance and valid Section 34
 *     provenance.
 *   - Fall back honestly to static COCT_HERITAGE_BOUNDARIES when upstream is
 *     unreachable, preserving exact dataSource provenance.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS domain module consumed by HeritageService.ts (Express & UI)
 *   and src/agent-core/tools/heritageLookup.ts (framework-free agent loop).
 *   Must remain free of Express, Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - ODP_SPLIT_3_HPOZ_URL, HPOZ_GRID_CELL_DEGREES, HPOZ_CELL_BUFFER_METERS
 *   - resolveHpozGridCell(), HpozCellLruCache, getLiveHpozCacheStats()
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
 *   - 2026-12-30: Replaced full-layer where=1=1 fetch and global cache with
 *     0.05-degree buffered cell-scoped ArcGIS spatial envelope queries,
 *     byte/entry-bounded LRU TTL cache, per-cell single-flight coalescing,
 *     precomputed AABBs + Turf polygon wrappers, static feature memoization,
 *     evaluation pruning metrics, and explicit empty-cell handling.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Never label any parcel "heritage-clear"; Section 34 applies province-wide.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { point, polygon } from '@turf/helpers';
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

/** Coarse geographic grid cell size in degrees (~5 km in Cape Town). */
export const HPOZ_GRID_CELL_DEGREES = 0.05;
/** Outward spatial query buffer in meters (>= 100 m guardrail to cover 50 m statutory buffer across edges). */
export const HPOZ_CELL_BUFFER_METERS = 150;
export const DEFAULT_HPOZ_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_HPOZ_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const CACHE_ENTRY_OVERHEAD_BYTES = 256;
const CONSERVATIVE_METERS_PER_LAT_DEG = 110_574;
const CONSERVATIVE_METERS_PER_LNG_DEG_AT_EQUATOR = 111_132;
const DEFAULT_FALLBACK_CELL_COORDS: [number, number] = [18.4241, -33.9249];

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

export type BoundingBox4 = [number, number, number, number];

export interface HpozGridCell {
  cellId: string;
  col: number;
  row: number;
  /** Unbuffered cell bounds [minLng, minLat, maxLng, maxLat] in EPSG:4326. */
  bounds: BoundingBox4;
  /** Outward-buffered ArcGIS query envelope in EPSG:4326. */
  bufferedEnvelope: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  };
  bufferMeters: number;
}

export interface PreparedHpozPolygonPart {
  bbox: BoundingBox4;
  turfPolygon: Feature<Polygon>;
}

export interface PreparedHpozFeature {
  feature: NormalizedHpozFeature;
  bbox: BoundingBox4;
  polygonParts: PreparedHpozPolygonPart[];
}

export interface HpozCellCacheOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
  ttlMs?: number;
}

interface LiveCellCacheEntry {
  cell: HpozGridCell;
  features: NormalizedHpozFeature[];
  preparedFeatures: PreparedHpozFeature[];
  fetchedAtMs: number;
  retrievedAtIso: string;
  byteLength: number;
}

export interface LiveHpozCacheStats {
  entries: number;
  bytes: number;
  maxEntries: number;
  maxTotalBytes: number;
  inFlight: number;
}

export interface HpozLiveDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  bypassCache?: boolean;
  lngLat?: [number, number] | { lat: number; lng: number } | null;
  cell?: HpozGridCell;
  cache?: HpozCellLruCache;
}

function roundCoord6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function estimateUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

/**
 * Maps a valid EPSG:4326 [lng, lat] coordinate to a deterministic 0.05-degree
 * geographic grid cell buffered outward by at least HPOZ_CELL_BUFFER_METERS
 * (150 m >= 100 m guardrail) so adjacent cells overlap by >= 300 m.
 */
export function resolveHpozGridCell(
  coords: [number, number],
  cellDegrees: number = HPOZ_GRID_CELL_DEGREES,
  bufferMeters: number = HPOZ_CELL_BUFFER_METERS
): HpozGridCell {
  const [lng, lat] = coords;
  const col = Math.floor(lng / cellDegrees);
  const row = Math.floor(lat / cellDegrees);
  const minLng = roundCoord6(col * cellDegrees);
  const maxLng = roundCoord6((col + 1) * cellDegrees);
  const minLat = roundCoord6(row * cellDegrees);
  const maxLat = roundCoord6((row + 1) * cellDegrees);

  const effectiveBufferMeters = Math.max(100, bufferMeters);
  const latBufferDeg = effectiveBufferMeters / CONSERVATIVE_METERS_PER_LAT_DEG;
  const maxAbsLat = Math.min(89.5, Math.max(Math.abs(minLat), Math.abs(maxLat)));
  const cosLat = Math.max(0.01, Math.cos((maxAbsLat * Math.PI) / 180));
  const lngBufferDeg = effectiveBufferMeters / (CONSERVATIVE_METERS_PER_LNG_DEG_AT_EQUATOR * cosLat);

  const xmin = roundCoord6(Math.max(-180, minLng - lngBufferDeg));
  const xmax = roundCoord6(Math.min(180, maxLng + lngBufferDeg));
  const ymin = roundCoord6(Math.max(-90, minLat - latBufferDeg));
  const ymax = roundCoord6(Math.min(90, maxLat + latBufferDeg));

  return {
    cellId: `${col}:${row}`,
    col,
    row,
    bounds: [minLng, minLat, maxLng, maxLat],
    bufferedEnvelope: { xmin, ymin, xmax, ymax },
    bufferMeters: effectiveBufferMeters,
  };
}

/**
 * Computes a conservative lower bound (in meters) on the distance from a
 * coordinate inside a cell to the nearest edge of its buffered query envelope.
 * Used as the documented minimum clearance distance for empty live cells.
 */
export function distanceToBufferedEnvelopeEdgeMeters(
  coords: [number, number],
  cell: HpozGridCell
): number {
  const [lng, lat] = coords;
  const { xmin, ymin, xmax, ymax } = cell.bufferedEnvelope;
  const dNorth = Math.max(0, ymax - lat) * CONSERVATIVE_METERS_PER_LAT_DEG;
  const dSouth = Math.max(0, lat - ymin) * CONSERVATIVE_METERS_PER_LAT_DEG;
  const cosLat = Math.max(0.01, Math.cos((Math.min(89.5, Math.abs(lat)) * Math.PI) / 180));
  const dEast = Math.max(0, xmax - lng) * CONSERVATIVE_METERS_PER_LNG_DEG_AT_EQUATOR * cosLat;
  const dWest = Math.max(0, lng - xmin) * CONSERVATIVE_METERS_PER_LNG_DEG_AT_EQUATOR * cosLat;
  const minEdge = Math.min(dNorth, dSouth, dEast, dWest);
  return Math.max(cell.bufferMeters, Math.floor(minEdge));
}

export class HpozCellLruCache {
  private readonly entries = new Map<string, LiveCellCacheEntry>();
  private totalBytes = 0;
  private epoch = 0;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly ttlMs: number;

  constructor(options: HpozCellCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_HPOZ_CACHE_MAX_ENTRIES;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_HPOZ_CACHE_MAX_BYTES;
    this.ttlMs = options.ttlMs ?? CACHE_TTL_MS;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get maxEntryLimit(): number {
    return this.maxEntries;
  }

  get maxByteLimit(): number {
    return this.maxTotalBytes;
  }

  get currentEpoch(): number {
    return this.epoch;
  }

  get(cellId: string, nowMs: number): LiveCellCacheEntry | undefined {
    const entry = this.entries.get(cellId);
    if (!entry) return undefined;

    if (nowMs - entry.fetchedAtMs >= this.ttlMs) {
      this.entries.delete(cellId);
      this.totalBytes -= entry.byteLength;
      return undefined;
    }

    // Refresh LRU recency by moving key to the most-recently-used tail.
    this.entries.delete(cellId);
    this.entries.set(cellId, entry);
    return entry;
  }

  set(cellId: string, entry: LiveCellCacheEntry): boolean {
    const existing = this.entries.get(cellId);
    if (existing) {
      this.entries.delete(cellId);
      this.totalBytes -= existing.byteLength;
    }

    if (this.maxEntries <= 0 || entry.byteLength > this.maxTotalBytes) {
      return false;
    }

    while (
      this.entries.size >= this.maxEntries ||
      this.totalBytes + entry.byteLength > this.maxTotalBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.byteLength;
      }
    }

    this.entries.set(cellId, entry);
    this.totalBytes += entry.byteLength;
    return true;
  }

  clear(): void {
    this.epoch += 1;
    this.entries.clear();
    this.totalBytes = 0;
  }

  keys(): IterableIterator<string> {
    return this.entries.keys();
  }
}

interface LiveCellFetchResult {
  features: NormalizedHpozFeature[];
  preparedFeatures: PreparedHpozFeature[];
  retrievedAt: string;
  cell: HpozGridCell;
}

export interface HpozEvalMetrics {
  totalFeatures: number;
  pointInPolygonCalls: number;
  distanceCalls: number;
  aabbPrunedPass1: number;
  aabbPrunedPass2: number;
}

const defaultLiveCellCache = new HpozCellLruCache();
const inFlightByCache = new WeakMap<HpozCellLruCache, Map<string, Promise<LiveCellFetchResult>>>();

let memoizedStaticFeatures: NormalizedHpozFeature[] | null = null;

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

function getInFlightMap(cache: HpozCellLruCache): Map<string, Promise<LiveCellFetchResult>> {
  let map = inFlightByCache.get(cache);
  if (!map) {
    map = new Map();
    inFlightByCache.set(cache, map);
  }
  return map;
}

export function clearLiveHpozCache(cache: HpozCellLruCache = defaultLiveCellCache): void {
  cache.clear();
  getInFlightMap(cache).clear();
}

export function getLiveHpozCacheStats(cache: HpozCellLruCache = defaultLiveCellCache): LiveHpozCacheStats {
  return {
    entries: cache.size,
    bytes: cache.bytes,
    maxEntries: cache.maxEntryLimit,
    maxTotalBytes: cache.maxByteLimit,
    inFlight: getInFlightMap(cache).size,
  };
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
  prepareHpozFeatures(normalized);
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

const preparedFeatureCache = new WeakMap<NormalizedHpozFeature, PreparedHpozFeature>();
const preparedFeatureArrayCache = new WeakMap<NormalizedHpozFeature[], PreparedHpozFeature[]>();

function computePolygonRingsBbox(rings: Position[][]): BoundingBox4 {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const ring of rings) {
    for (const pt of ring) {
      const lng = pt[0];
      const lat = pt[1];
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  return [minLng, minLat, maxLng, maxLat];
}

export function prepareHpozFeature(feature: NormalizedHpozFeature): PreparedHpozFeature {
  const cached = preparedFeatureCache.get(feature);
  if (cached) return cached;

  const geom = feature.geometry;
  let prepared: PreparedHpozFeature;
  if (geom.type === 'Polygon') {
    const bbox = computePolygonRingsBbox(geom.coordinates);
    prepared = {
      feature,
      bbox,
      polygonParts: [{ bbox, turfPolygon: polygon(geom.coordinates) }],
    };
  } else {
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    const polygonParts: PreparedHpozPolygonPart[] = [];
    for (const rings of geom.coordinates) {
      const partBbox = computePolygonRingsBbox(rings);
      if (partBbox[0] < minLng) minLng = partBbox[0];
      if (partBbox[1] < minLat) minLat = partBbox[1];
      if (partBbox[2] > maxLng) maxLng = partBbox[2];
      if (partBbox[3] > maxLat) maxLat = partBbox[3];
      polygonParts.push({ bbox: partBbox, turfPolygon: polygon(rings) });
    }
    prepared = {
      feature,
      bbox: [minLng, minLat, maxLng, maxLat],
      polygonParts,
    };
  }

  preparedFeatureCache.set(feature, prepared);
  return prepared;
}

export function prepareHpozFeatures(features: NormalizedHpozFeature[]): PreparedHpozFeature[] {
  const cached = preparedFeatureArrayCache.get(features);
  if (cached) return cached;

  const prepared = features.map((feature) => prepareHpozFeature(feature));
  preparedFeatureArrayCache.set(features, prepared);
  return prepared;
}

function pointInBbox(lng: number, lat: number, bbox: BoundingBox4): boolean {
  return lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

/**
 * Guaranteed spherical lower bound (in meters) from [lng, lat] to any point
 * inside the axis-aligned bounding box [minLng, minLat, maxLng, maxLat].
 * Uses 0.995 safety factor so branch-and-bound pruning never produces a false
 * rejection relative to Turf's pointToPolygonDistance.
 */
function aabbMinDistanceLowerBoundMeters(lng: number, lat: number, bbox: BoundingBox4): number {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const clampedLng = lng < minLng ? minLng : lng > maxLng ? maxLng : lng;
  const clampedLat = lat < minLat ? minLat : lat > maxLat ? maxLat : lat;
  if (clampedLng === lng && clampedLat === lat) return 0;

  let dLng = Math.abs(lng - clampedLng);
  if (dLng > 180) dLng = 360 - dLng;
  const dLat = Math.abs(lat - clampedLat);

  const sinHalfLat = Math.sin((dLat * DEG_TO_RAD) / 2);
  const sinHalfLng = Math.sin((dLng * DEG_TO_RAD) / 2);
  const maxAbsLat = Math.min(89.999, Math.max(Math.abs(lat), Math.abs(minLat), Math.abs(maxLat)));
  const cosMaxLat = Math.cos(maxAbsLat * DEG_TO_RAD);
  const h = Math.min(1, sinHalfLat * sinHalfLat + cosMaxLat * cosMaxLat * sinHalfLng * sinHalfLng);
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h)) * 0.995;
}

function pointToPreparedFeatureDistanceMeters(
  evalPt: ReturnType<typeof point>,
  lng: number,
  lat: number,
  prepared: PreparedHpozFeature,
  upperBoundMeters: number
): number {
  const { polygonParts } = prepared;
  if (polygonParts.length === 1) {
    lastEvalDistanceCalls += 1;
    return pointToPolygonDistance(evalPt, polygonParts[0].turfPolygon, { units: 'meters' });
  }

  const partCandidates = polygonParts.map((part) => ({
    part,
    lowerBound: aabbMinDistanceLowerBoundMeters(lng, lat, part.bbox),
  }));
  partCandidates.sort((a, b) => a.lowerBound - b.lowerBound);

  let min = Infinity;
  let cutoff = upperBoundMeters;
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

function pointInsidePreparedFeature(
  evalPt: ReturnType<typeof point>,
  lng: number,
  lat: number,
  prepared: PreparedHpozFeature
): boolean {
  if (!pointInBbox(lng, lat, prepared.bbox)) return false;
  for (const part of prepared.polygonParts) {
    if (!pointInBbox(lng, lat, part.bbox)) continue;
    lastEvalPointInPolygonCalls += 1;
    if (booleanPointInPolygon(evalPt, part.turfPolygon)) {
      return true;
    }
  }
  return false;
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

interface EvaluationMeta {
  datasetId: string;
  datasetVersionDate: string;
  retrievedAt: string;
  dataSource: HeritageDataSource;
  liveFallbackReason?: string | null;
  /**
   * When evaluating a cell-scoped live query that returned zero intersecting
   * HPOZ polygons, records the conservative minimum clearance (in meters) from
   * the parcel to the buffered cell boundary (>= HPOZ_CELL_BUFFER_METERS).
   */
  emptyCellMinDistanceMeters?: number;
}

function evaluateHeritageAgainstPreparedFeatures(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  preparedFeatures: PreparedHpozFeature[],
  options: HeritageCheckOptions | undefined,
  meta: EvaluationMeta,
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
    lastEvalTotalFeatures = preparedFeatures.length;
    lastEvalPointInPolygonCalls = 0;
    lastEvalDistanceCalls = 0;
    lastEvalAabbPrunedPass1 = 0;
    lastEvalAabbPrunedPass2 = 0;

    if (preparedFeatures.length === 0) {
      const hasCellMargin =
        typeof meta.emptyCellMinDistanceMeters === 'number' &&
        Number.isFinite(meta.emptyCellMinDistanceMeters) &&
        meta.emptyCellMinDistanceMeters > 50;
      const emptyDistanceMeters = hasCellMargin
        ? Math.max(51, Math.round(meta.emptyCellMinDistanceMeters!))
        : -1;
      const provenanceNote = hasCellMargin
        ? `No promulgated CoCT HPOZ precinct intersects the local buffered search cell (minimum ${emptyDistanceMeters}m clearance to cell boundary). Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.`
        : 'No promulgated HPOZ overlay polygons present in current dataset. Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.';
      return {
        verdict: 'OUTSIDE_MAPPED_EXTENT',
        status: 'clear',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: emptyDistanceMeters,
        provenanceNote,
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

    const [lng, lat] = coords;
    const evalPt = point(coords);

    for (let i = 0; i < preparedFeatures.length; i++) {
      const prepared = preparedFeatures[i];
      const callsBefore = lastEvalPointInPolygonCalls;
      if (pointInsidePreparedFeature(evalPt, lng, lat, prepared)) {
        return buildInsideResult(prepared.feature, section34, meta);
      }
      if (lastEvalPointInPolygonCalls === callsBefore) {
        lastEvalAabbPrunedPass1 += 1;
      }
    }

    // Branch-and-bound distance evaluation using AABB spherical lower bounds.
    const candidates = preparedFeatures.map((prepared, originalIndex) => ({
      prepared,
      lowerBound: aabbMinDistanceLowerBoundMeters(lng, lat, prepared.bbox),
      originalIndex,
    }));
    candidates.sort((a, b) => a.lowerBound - b.lowerBound || a.originalIndex - b.originalIndex);

    let minDistanceMeters = Infinity;
    let nearestFeature = preparedFeatures[0].feature;
    let nearestOriginalIndex = 0;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (candidate.lowerBound >= minDistanceMeters) {
        lastEvalAabbPrunedPass2 += candidates.length - i;
        break;
      }

      const d = pointToPreparedFeatureDistanceMeters(
        evalPt,
        lng,
        lat,
        candidate.prepared,
        minDistanceMeters
      );
      if (d <= 0) {
        return buildInsideResult(candidate.prepared.feature, section34, meta);
      }
      if (
        d < minDistanceMeters ||
        (d === minDistanceMeters && candidate.originalIndex < nearestOriginalIndex)
      ) {
        minDistanceMeters = d;
        nearestFeature = candidate.prepared.feature;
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

export function evaluateHeritageAgainstFeatures(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  features: NormalizedHpozFeature[],
  options: HeritageCheckOptions | undefined,
  meta: EvaluationMeta,
  nowDate: Date = new Date()
): HeritageStatusResult {
  return evaluateHeritageAgainstPreparedFeatures(
    lngLat,
    prepareHpozFeatures(features),
    options,
    meta,
    nowDate
  );
}

async function fetchLiveHpozCell(
  cell: HpozGridCell,
  deps: HpozLiveDeps = {}
): Promise<LiveCellFetchResult> {
  const cache = deps.cache ?? defaultLiveCellCache;
  const inFlight = getInFlightMap(cache);
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const useCache = !deps.bypassCache && !deps.endpoint;

  if (useCache) {
    const cached = cache.get(cell.cellId, nowMs);
    if (cached) {
      return {
        features: cached.features,
        preparedFeatures: cached.preparedFeatures,
        retrievedAt: cached.retrievedAtIso,
        cell: cached.cell,
      };
    }

    const existingPromise = inFlight.get(cell.cellId);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available for live HPOZ query');
  }

  const requestEpoch = cache.currentEpoch;
  const runRequest = async (): Promise<LiveCellFetchResult> => {
    const baseUrl = deps.endpoint ?? ODP_SPLIT_3_HPOZ_URL;
    const { xmin, ymin, xmax, ymax } = cell.bufferedEnvelope;
    const params = new URLSearchParams({
      geometry: JSON.stringify({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } }),
      geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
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
    const preparedFeatures = prepareHpozFeatures(features);
    const retrievedAt = nowDate.toISOString();
    const byteLength = estimateUtf8ByteLength(rawText) + CACHE_ENTRY_OVERHEAD_BYTES;

    if (!deps.endpoint && cache.currentEpoch === requestEpoch) {
      cache.set(cell.cellId, {
        cell,
        features,
        preparedFeatures,
        fetchedAtMs: nowMs,
        retrievedAtIso: retrievedAt,
        byteLength,
      });
    }

    return { features, preparedFeatures, retrievedAt, cell };
  };

  if (!useCache) {
    return runRequest();
  }

  const requestPromise = runRequest();
  inFlight.set(cell.cellId, requestPromise);
  try {
    return await requestPromise;
  } finally {
    if (inFlight.get(cell.cellId) === requestPromise) {
      inFlight.delete(cell.cellId);
    }
  }
}

export async function fetchLiveHpozFeatures(
  deps: HpozLiveDeps = {}
): Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> {
  const coords = deps.cell ? null : extractCoordinates(deps.lngLat);
  const cell = deps.cell ?? resolveHpozGridCell(coords ?? DEFAULT_FALLBACK_CELL_COORDS);
  const result = await fetchLiveHpozCell(cell, deps);
  return { features: result.features, retrievedAt: result.retrievedAt };
}

export async function evaluateHeritageLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  options?: HeritageCheckOptions,
  deps: HpozLiveDeps = {}
): Promise<HeritageStatusResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const coords = extractCoordinates(lngLat);

  if (!coords) {
    const retrievedAt = nowDate.toISOString();
    return evaluateHeritageAgainstPreparedFeatures(
      lngLat,
      [],
      options,
      {
        datasetId: LIVE_HERITAGE_DATASET_ID,
        datasetVersionDate: retrievedAt.slice(0, 10),
        retrievedAt,
        dataSource: 'cct-odp-split3-live',
      },
      nowDate
    );
  }

  const cell = deps.cell ?? resolveHpozGridCell(coords);

  try {
    const { preparedFeatures, retrievedAt } = await fetchLiveHpozCell(cell, deps);
    return evaluateHeritageAgainstPreparedFeatures(
      coords,
      preparedFeatures,
      options,
      {
        datasetId: LIVE_HERITAGE_DATASET_ID,
        datasetVersionDate: retrievedAt.slice(0, 10),
        retrievedAt,
        dataSource: 'cct-odp-split3-live',
        emptyCellMinDistanceMeters: distanceToBufferedEnvelopeEdgeMeters(coords, cell),
      },
      nowDate
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return evaluateHeritageAgainstFeatures(
      coords,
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
