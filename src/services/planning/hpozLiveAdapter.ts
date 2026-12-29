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
 *   - 2026-12-06: Created for Beyond Limits Cycle 2 (DATA-022 live HPOZ wiring +
 *     GeoAI heritage_lookup grounding).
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
import {
  getSpatialMirrorBackend,
  type MirrorFreshnessStatus,
  type SpatialMirrorBackend,
} from '../mirror/spatialMirrorStore';

export const RETIRED_QA_HPOZ_HOST = 'esapqa.capetown.gov.za';

export const PRODUCTION_HPOZ_FEATURESERVER_URL =
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query';

export const ODP_SPLIT_3_HPOZ_URL = PRODUCTION_HPOZ_FEATURESERVER_URL;

export const STATIC_HERITAGE_DATASET_ID = 'cct-heritage-overlay-v1';
export const STATIC_HERITAGE_DATASET_VERSION_DATE = '2025-06-30';
export const LIVE_HERITAGE_DATASET_ID = 'DATA-022';

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 2_800_000;
const DEFAULT_HPOZ_PAGE_SIZE = 100;
const MAX_HPOZ_PAGES = 500;
const CACHE_TTL_MS = 15 * 60 * 1000;

export function assertNotRetiredQaHost(endpointUrl: string): void {
  let hostname = '';
  try {
    hostname = new URL(endpointUrl).hostname.toLowerCase();
  } catch {
    return;
  }
  if (hostname === RETIRED_QA_HPOZ_HOST) {
    throw new Error(
      `Retired QA host "${RETIRED_QA_HPOZ_HOST}" is disallowed in production screening paths; use ${PRODUCTION_HPOZ_FEATURESERVER_URL}`,
    );
  }
}

export type HeritageVerdict =
  | 'INSIDE_MAPPED_HPOZ'
  | 'WITHIN_50M_BUFFER'
  | 'OUTSIDE_MAPPED_EXTENT'
  | 'UNKNOWN_COVERAGE'
  | 'REVIEW_REQUIRED';

export type HeritageDataSource =
  | 'spatial-mirror'
  | 'spatial-mirror-unavailable'
  | 'cct-odp-split3-live'
  | 'cct-hpoz-static-seed';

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
  /** Spatial mirror snapshot provenance & freshness metadata */
  snapshotId?: string | null;
  syncedAt?: string | null;
  sourceHost?: string | null;
  snapshotFreshness?: MirrorFreshnessStatus;
  isStale?: boolean;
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
  mirrorBackend?: SpatialMirrorBackend | null;
  freshnessThresholdMs?: number;
}

interface LiveCacheEntry {
  features: NormalizedHpozFeature[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

let liveCache: LiveCacheEntry | null = null;

export function clearLiveHpozCache(): void {
  liveCache = null;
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
  return COCT_HERITAGE_BOUNDARIES.features.map((f) => ({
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

function pointToFeatureDistanceMeters(
  evalPt: ReturnType<typeof point>,
  geom: Polygon | MultiPolygon
): number {
  if (geom.type === 'Polygon') {
    return pointToPolygonDistance(evalPt, polygon(geom.coordinates), { units: 'meters' });
  }
  let min = Infinity;
  for (const rings of geom.coordinates) {
    const d = pointToPolygonDistance(evalPt, polygon(rings), { units: 'meters' });
    if (d < min) min = d;
  }
  return min;
}

function pointInsideFeature(
  evalPt: ReturnType<typeof point>,
  geom: Polygon | MultiPolygon
): boolean {
  if (geom.type === 'Polygon') {
    return booleanPointInPolygon(evalPt, polygon(geom.coordinates));
  }
  return booleanPointInPolygon(evalPt, multiPolygon(geom.coordinates));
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
    const evalPt = point(coords);

    for (const feature of features) {
      if (pointInsideFeature(evalPt, feature.geometry)) {
        return buildInsideResult(feature, section34, meta);
      }
    }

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

    let minDistanceMeters = Infinity;
    let nearestFeature = features[0];

    for (const feature of features) {
      const d = pointToFeatureDistanceMeters(evalPt, feature.geometry);
      if (d <= 0) {
        return buildInsideResult(feature, section34, meta);
      }
      if (d < minDistanceMeters) {
        minDistanceMeters = d;
        nearestFeature = feature;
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

/**
 * Evaluate HPOZ status synchronously against the local spatial mirror.
 * Fails closed to UNKNOWN_COVERAGE when the mirror is missing/empty and
 * marks stale snapshots (`isStale: true`, `advisoryReview: true`) without
 * ever falling back to the retired 5-box static boundaries.
 */
export function evaluateHeritageFromMirror(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  options?: HeritageCheckOptions,
  deps: {
    mirrorBackend?: SpatialMirrorBackend | null;
    now?: () => Date;
    freshnessThresholdMs?: number;
  } = {},
): HeritageStatusResult {
  const nowDate = (deps.now ?? (() => new Date()))();
  const retrievedAt = nowDate.toISOString();
  const section34 = evaluateSection34(options, nowDate);
  const backend =
    deps.mirrorBackend !== undefined ? deps.mirrorBackend : getSpatialMirrorBackend();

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
      advisoryReview: true,
      distanceMeters: -1,
      provenanceNote:
        'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Heritage status requires manual review.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: LIVE_HERITAGE_DATASET_ID,
      datasetVersionDate: retrievedAt.slice(0, 10),
      retrievedAt,
      dataSource: 'spatial-mirror-unavailable',
      snapshotId: null,
      syncedAt: null,
      sourceHost: null,
      snapshotFreshness: 'missing',
      isStale: true,
    };
  }

  if (!backend) {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: true,
      distanceMeters: -1,
      provenanceNote:
        'Local HPOZ spatial mirror is unavailable. Heritage coverage could not be verified; manual review required.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: LIVE_HERITAGE_DATASET_ID,
      datasetVersionDate: retrievedAt.slice(0, 10),
      retrievedAt,
      dataSource: 'spatial-mirror-unavailable',
      snapshotId: null,
      syncedAt: null,
      sourceHost: null,
      snapshotFreshness: 'missing',
      isStale: true,
      liveFallbackReason: 'Spatial mirror backend not initialized',
    };
  }

  const mirrorQuery = backend.queryHpozPolygons({
    now: nowDate,
    freshnessThresholdMs: deps.freshnessThresholdMs,
    point: coords,
  });

  if (!mirrorQuery.snapshot || mirrorQuery.freshness.freshnessStatus === 'missing') {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: true,
      distanceMeters: -1,
      provenanceNote:
        'No active HPOZ snapshot in the local spatial mirror. Heritage coverage is unknown; manual review required.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: LIVE_HERITAGE_DATASET_ID,
      datasetVersionDate: retrievedAt.slice(0, 10),
      retrievedAt,
      dataSource: 'spatial-mirror-unavailable',
      snapshotId: null,
      syncedAt: null,
      sourceHost: null,
      snapshotFreshness: 'missing',
      isStale: true,
      liveFallbackReason: 'No active HPOZ mirror snapshot',
    };
  }

  const normalizedFeatures: NormalizedHpozFeature[] = mirrorQuery.polygons.map((poly) => ({
    type: 'Feature',
    id: poly.zoneId,
    properties: {
      zoneId: poly.zoneId,
      zoneName: poly.zoneName,
      grading: poly.grading,
      proclamationGazette: poly.proclamationGazette,
      protectionTier: poly.protectionTier,
      regulatoryNotice: poly.regulatoryNotice,
      managementLevel: poly.managementLevel,
      statementOfSignificance: poly.statementOfSignificance,
      specialProvisions: poly.specialProvisions,
      planNumber: poly.planNumber,
      fileNumber: poly.fileNumber,
    },
    geometry: poly.geometry,
  }));

  const syncedAt = mirrorQuery.freshness.syncedAt;
  const evaluated = evaluateHeritageAgainstFeatures(
    coords,
    normalizedFeatures,
    options,
    {
      datasetId: LIVE_HERITAGE_DATASET_ID,
      datasetVersionDate: (syncedAt ?? retrievedAt).slice(0, 10),
      retrievedAt,
      dataSource: 'spatial-mirror',
    },
    nowDate,
  );

  const isStale = mirrorQuery.freshness.isStale;
  return {
    ...evaluated,
    advisoryReview: evaluated.advisoryReview || isStale,
    provenanceNote: isStale
      ? `${evaluated.provenanceNote} Mirror HPOZ snapshot (${syncedAt ?? 'unknown'}) exceeds freshness threshold; manual review required.`
      : evaluated.provenanceNote,
    snapshotId: mirrorQuery.snapshot.id,
    syncedAt,
    sourceHost: mirrorQuery.snapshot.sourceHost,
    snapshotFreshness: mirrorQuery.freshness.freshnessStatus,
    isStale,
  };
}

export async function fetchLiveHpozFeatures(
  deps: HpozLiveDeps = {}
): Promise<{ features: NormalizedHpozFeature[]; retrievedAt: string }> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();

  if (!deps.bypassCache && !deps.endpoint && liveCache && nowMs - liveCache.fetchedAtMs < CACHE_TTL_MS) {
    return { features: liveCache.features, retrievedAt: liveCache.retrievedAtIso };
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available for live HPOZ query');
  }

  const baseUrl = deps.endpoint ?? PRODUCTION_HPOZ_FEATURESERVER_URL;
  assertNotRetiredQaHost(baseUrl);

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allFeatures: NormalizedHpozFeature[] = [];
  let offset = 0;

  for (let page = 0; page < MAX_HPOZ_PAGES; page++) {
    const params = new URLSearchParams({
      where: '1=1',
      outFields:
        'OBJECTID,CNSR_AREA,GZT_NMBR,GZT_DATE,STTS,STMT_SGNF,HPO,GRD,ML,PLAN_NMBR,FILE_NMBR,SPCL_PRVS',
      orderByFields: 'OBJECTID ASC',
      returnGeometry: 'true',
      outSR: '4326',
      geometryPrecision: '6',
      resultOffset: String(offset),
      resultRecordCount: String(DEFAULT_HPOZ_PAGE_SIZE),
      f: 'geojson',
    });

    const res = await fetchImpl(`${baseUrl}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/geo+json, application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`HPOZ live upstream HTTP ${res.status}`);
    }
    const rawText = await res.text();

    if (new TextEncoder().encode(rawText).byteLength > MAX_RESPONSE_BYTES) {
      throw new Error('HPOZ live response exceeded size budget');
    }

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const rawFeatures = Array.isArray(parsed.features) ? parsed.features : [];
    const pageFeatures = parseLiveHpozGeoJson(parsed);
    allFeatures.push(...pageFeatures);

    const exceeded =
      parsed.exceededTransferLimit === true ||
      Boolean(
        parsed.properties &&
          typeof parsed.properties === 'object' &&
          (parsed.properties as Record<string, unknown>).exceededTransferLimit === true,
      );

    if (!exceeded || rawFeatures.length === 0) {
      break;
    }
    offset += rawFeatures.length;
  }

  if (allFeatures.length === 0) {
    throw new Error('HPOZ live endpoint returned zero valid polygons');
  }

  const retrievedAt = nowDate.toISOString();
  if (!deps.endpoint) {
    liveCache = {
      features: allFeatures,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    };
  }

  return { features: allFeatures, retrievedAt };
}

export async function evaluateHeritageLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  options?: HeritageCheckOptions,
  deps: HpozLiveDeps = {}
): Promise<HeritageStatusResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();

  // Prefer the local spatial mirror when registered (unless caller explicitly
  // passed a fetchImpl without a mirrorBackend for unit-testing live pagination).
  const mirrorBackend =
    deps.mirrorBackend !== undefined
      ? deps.mirrorBackend
      : deps.fetchImpl
        ? null
        : getSpatialMirrorBackend();

  if (mirrorBackend) {
    return evaluateHeritageFromMirror(lngLat, options, {
      mirrorBackend,
      now: nowFn,
      freshnessThresholdMs: deps.freshnessThresholdMs,
    });
  }

  // If no mirror backend is active and no explicit fetchImpl was injected,
  // fail closed to UNKNOWN_COVERAGE without hitting live ArcGIS or static 5-box fallback.
  if (!deps.fetchImpl) {
    return evaluateHeritageFromMirror(lngLat, options, {
      mirrorBackend: null,
      now: nowFn,
      freshnessThresholdMs: deps.freshnessThresholdMs,
    });
  }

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
    const section34 = evaluateSection34(options, nowDate);
    const retrievedAt = nowDate.toISOString();
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      zoneName: null,
      grade: null,
      protectionTier: null,
      permitRequired: false,
      advisoryReview: true,
      distanceMeters: -1,
      provenanceNote:
        'Production HPOZ coverage unavailable and static bounding-box fallback is retired. Manual heritage verification required.',
      proclamationGazette: null,
      section34,
      isStructureAge60Plus: section34.isStructureAge60Plus,
      structureAgeYears: section34.ageYears,
      datasetId: LIVE_HERITAGE_DATASET_ID,
      datasetVersionDate: retrievedAt.slice(0, 10),
      retrievedAt,
      dataSource: 'spatial-mirror-unavailable',
      snapshotId: null,
      syncedAt: null,
      sourceHost: null,
      snapshotFreshness: 'missing',
      isStale: true,
      liveFallbackReason: reason,
    };
  }
}
