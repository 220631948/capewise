/**
 * ============================================================
 * FILE: src/services/planning/developmentPipelineService.ts
 * PURPOSE:
 *   Pure-TypeScript domain service querying live City of Cape Town Submitted
 *   BDM Cases (ODP_SPLIT_11/FeatureServer/1) and Submitted Land Use Cases
 *   (ODP_SPLIT_11/FeatureServer/2) with strict parcel-vs-nearby separation,
 *   host failover, HTTP-200 Esri error detection, and bounded TTL caching.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0].
 *   - Query citymaps.capetown.gov.za primary with sequential fallback to
 *     esapqa.capetown.gov.za using inSR=4326&outSR=4326&f=geojson.
 *   - Detect HTTP-200 Esri `{ error: ... }` payloads as upstream failures.
 *   - Bind exact SL_LAND_PRCL_SG_KEY matches (or <=15m fallback when parcelKey
 *     is omitted) to parcelCases; keep surrounding cases strictly in nearbyCases.
 *   - Coalesce concurrent requests and cache results in a pure-TS 10-min TTL Map.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain service shared by Express route handlers and
 *   src/agent-core/tools/developmentPipeline.ts.
 *
 * KEY ELEMENTS:
 *   - queryDevelopmentPipeline()
 *   - clearDevelopmentPipelineCache()
 *   - DevelopmentPipelineInputError
 *
 * DEPENDENCIES:
 *   - @turf/distance, @turf/helpers
 *   - ../../utils/coordinateGuards
 *   - ../../types/developmentPipeline
 *
 * DATA FLOW:
 *   Input: { center: [lng, lat], parcelSg26?, parcelKey?, radiusMeters? }
 *   Output: DevelopmentPipelineResult with explicit evidence tier & provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-031).
 *   - 2026-12-31: Added bounded resultOffset pagination with truncation disclosure,
 *                 exact-parcel preservation on spatial failure, aggregated warnings,
 *                 and degraded/truncated cache bypass.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports.
 *   - Never widen neighbor cases into parcelCases.
 * ============================================================
 */

import turfDistance from '@turf/distance';
import { point } from '@turf/helpers';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import type {
  DevelopmentPipelineCase,
  DevelopmentPipelineProvenance,
  DevelopmentPipelineResult,
  DevelopmentPipelineSummary,
  PipelineCaseCategory,
} from '../../types/developmentPipeline';

export const ODP_SPLIT_11_HOSTS = [
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_11/FeatureServer',
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_11/FeatureServer',
] as const;

const BDM_LAYER_ID = 1;
const LUM_LAYER_ID = 2;
const OUT_FIELDS =
  'OBJECTID,SL_PSRM_CASE_KEY,CASE_CAT,CASE_TYPE,CASE_STS,UPD_DATE,SL_LAND_PRCL_SG_KEY';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;
const DEFAULT_RADIUS_METERS = 250;
const MIN_RADIUS_METERS = 25;
const MAX_RADIUS_METERS = 1_000;
const PARCEL_PROXIMITY_FALLBACK_M = 15;
const MAX_NEARBY_CASES = 40;
const MAX_SPATIAL_PAGES = 3;
const MAX_EXACT_PAGES = 2;

export const DEVELOPMENT_PIPELINE_STATUTORY_NOTICE =
  'Municipal case statuses are published open-data snapshots of submitted applications. ' +
  'An active or absent case record does not constitute formal approval, consent, refusal, or permission to build. ' +
  'Confirm all application details directly with the City of Cape Town Development Management department.';

export class DevelopmentPipelineInputError extends Error {
  public readonly code = 'INVALID_PIPELINE_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'DevelopmentPipelineInputError';
  }
}

export interface DevelopmentPipelineDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  hosts?: readonly string[];
}

export interface DevelopmentPipelineQuery {
  center: [number, number] | { lng: number; lat: number } | null | undefined;
  parcelSg26?: string | null;
  parcelKey?: number | string | null;
  radiusMeters?: number | null;
}

interface CacheEntry {
  expiresAt: number;
  value: DevelopmentPipelineResult;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<DevelopmentPipelineResult>>();

export function clearDevelopmentPipelineCache(): void {
  cache.clear();
  inFlight.clear();
}

function parsePositiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) return null;
  return num;
}

function parseMunicipalDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  let date: Date;
  if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{10,15}$/.test(trimmed)) {
      const numeric = Number(trimmed);
      date = new Date(trimmed.length === 10 ? numeric * 1000 : numeric);
    } else {
      date = new Date(trimmed);
    }
  } else {
    return null;
  }
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function clampRadius(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_RADIUS_METERS;
  }
  return Math.min(MAX_RADIUS_METERS, Math.max(MIN_RADIUS_METERS, Math.round(raw)));
}

function buildEnvelope(center: [number, number], radiusMeters: number): string {
  const [lng, lat] = center;
  const dLat = radiusMeters / 111_320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusMeters / (111_320 * cosLat);
  const minLng = Math.max(-180, lng - dLng);
  const maxLng = Math.min(180, lng + dLng);
  const minLat = Math.max(-90, lat - dLat);
  const maxLat = Math.min(90, lat + dLat);
  return `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}`;
}

function cacheKeyFor(center: [number, number], parcelKey: number | null, radiusMeters: number): string {
  const rLng = center[0].toFixed(4);
  const rLat = center[1].toFixed(4);
  return `${parcelKey ?? 'nokey'}|${rLng},${rLat}|${radiusMeters}`;
}

function evictCacheIfFull(): void {
  if (cache.size < CACHE_MAX_ENTRIES) return;
  const oldestKey = cache.keys().next().value;
  if (oldestKey !== undefined) cache.delete(oldestKey);
}

interface RawGeoJsonFeature {
  type?: string;
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

interface LayerFetchOutcome {
  ok: boolean;
  features: RawGeoJsonFeature[];
  truncated: boolean;
  reason?: 'timeout' | 'upstream_error' | 'invalid_response';
  errorMessage?: string;
}

interface PageFetchOutcome {
  ok: boolean;
  features: RawGeoJsonFeature[];
  exceededTransferLimit: boolean;
  reason?: 'timeout' | 'upstream_error' | 'invalid_response';
  errorMessage?: string;
}

function hasExceededTransferLimit(payload: {
  exceededTransferLimit?: unknown;
  properties?: unknown;
}): boolean {
  if (payload.exceededTransferLimit === true) return true;
  if (
    payload.properties &&
    typeof payload.properties === 'object' &&
    (payload.properties as { exceededTransferLimit?: unknown }).exceededTransferLimit === true
  ) {
    return true;
  }
  return false;
}

async function fetchPageWithFailover(
  layerId: number,
  params: URLSearchParams,
  deps: Required<Pick<DevelopmentPipelineDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
): Promise<PageFetchOutcome> {
  let lastReason: 'timeout' | 'upstream_error' | 'invalid_response' = 'upstream_error';
  let lastMessage = 'All City of Cape Town hosts failed.';

  for (const host of deps.hosts) {
    const url = `${host}/${layerId}/query?${params.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
    try {
      const res = await deps.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        lastReason = 'upstream_error';
        lastMessage = `HTTP ${res.status} from ${new URL(host).hostname}`;
        continue;
      }
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        lastReason = 'invalid_response';
        lastMessage = 'Response exceeded maximum byte limit.';
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastReason = 'invalid_response';
        lastMessage = 'Malformed JSON response from upstream register.';
        continue;
      }
      if (!json || typeof json !== 'object') {
        lastReason = 'invalid_response';
        lastMessage = 'Unexpected response shape from upstream register.';
        continue;
      }
      const payload = json as {
        error?: { code?: number; message?: string };
        features?: unknown;
        exceededTransferLimit?: unknown;
        properties?: unknown;
      };
      // Esri ArcGIS frequently signals errors inside HTTP 200 JSON bodies.
      if (payload.error) {
        lastReason = 'upstream_error';
        lastMessage = payload.error.message ?? `Esri error ${payload.error.code ?? 'unknown'}`;
        continue;
      }
      if (!Array.isArray(payload.features)) {
        lastReason = 'invalid_response';
        lastMessage = 'Missing features array in upstream response.';
        continue;
      }
      return {
        ok: true,
        features: payload.features as RawGeoJsonFeature[],
        exceededTransferLimit: hasExceededTransferLimit(payload),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastReason = isAbort ? 'timeout' : 'upstream_error';
      lastMessage = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    features: [],
    exceededTransferLimit: false,
    reason: lastReason,
    errorMessage: lastMessage,
  };
}

async function fetchLayerWithFailover(
  layerId: number,
  baseParams: URLSearchParams,
  deps: Required<Pick<DevelopmentPipelineDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
  maxPages: number,
): Promise<LayerFetchOutcome> {
  const allFeatures: RawGeoJsonFeature[] = [];
  let offset = 0;
  let truncated = false;

  for (let page = 0; page < maxPages; page += 1) {
    const pageParams = new URLSearchParams(baseParams);
    if (offset > 0) {
      pageParams.set('resultOffset', String(offset));
    }

    const pageOutcome = await fetchPageWithFailover(layerId, pageParams, deps);
    if (!pageOutcome.ok) {
      if (page === 0) {
        return {
          ok: false,
          features: [],
          truncated: false,
          reason: pageOutcome.reason,
          errorMessage: pageOutcome.errorMessage,
        };
      }
      return {
        ok: true,
        features: allFeatures,
        truncated: true,
        reason: pageOutcome.reason,
        errorMessage: pageOutcome.errorMessage,
      };
    }

    allFeatures.push(...pageOutcome.features);
    offset += pageOutcome.features.length;

    if (!pageOutcome.exceededTransferLimit || pageOutcome.features.length === 0) {
      truncated = false;
      break;
    }

    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return { ok: true, features: allFeatures, truncated };
}

function normaliseFeature(
  raw: RawGeoJsonFeature,
  category: PipelineCaseCategory,
  center: [number, number],
  parcelKey: number | null,
): DevelopmentPipelineCase | null {
  const props = raw.properties ?? {};
  const caseKeyRaw = props.SL_PSRM_CASE_KEY ?? props.OBJECTID;
  if (caseKeyRaw === null || caseKeyRaw === undefined || String(caseKeyRaw).trim() === '') {
    return null;
  }

  const coords = extractValidLngLat(raw.geometry?.coordinates, NULL_ISLAND_EPSILON_1E4);
  const featParcelKey = parsePositiveInt(props.SL_LAND_PRCL_SG_KEY);
  const distanceMeters = coords
    ? Math.round(turfDistance(point(center), point(coords), { units: 'meters' }))
    : null;

  const isExactParcel =
    (parcelKey !== null && featParcelKey !== null && featParcelKey === parcelKey) ||
    (parcelKey === null && distanceMeters !== null && distanceMeters <= PARCEL_PROXIMITY_FALLBACK_M);

  const rawType = typeof props.CASE_TYPE === 'string' && props.CASE_TYPE.trim() !== '' ? props.CASE_TYPE.trim() : null;
  const rawStatus = typeof props.CASE_STS === 'string' && props.CASE_STS.trim() !== '' ? props.CASE_STS.trim() : null;

  return {
    caseKey: String(caseKeyRaw).trim(),
    category,
    caseType: rawType,
    status: rawStatus,
    updatedAt: parseMunicipalDate(props.UPD_DATE),
    parcelKey: featParcelKey,
    matchScope: isExactParcel ? 'PARCEL_EXACT' : 'NEARBY_CONTEXT',
    distanceMeters,
    coordinates: coords,
  };
}

function summariseCases(
  parcelCases: DevelopmentPipelineCase[],
  nearbyCases: DevelopmentPipelineCase[],
): DevelopmentPipelineSummary {
  const all = [...parcelCases, ...nearbyCases];
  const statusBreakdown: Record<string, number> = {};
  let inCirculationCount = 0;
  let latestUpdateDate: string | null = null;

  for (const item of all) {
    const key = item.status ?? 'Status not recorded';
    statusBreakdown[key] = (statusBreakdown[key] ?? 0) + 1;
    if (/circulation/i.test(key)) inCirculationCount++;
    if (item.updatedAt && (!latestUpdateDate || item.updatedAt > latestUpdateDate)) {
      latestUpdateDate = item.updatedAt;
    }
  }

  return {
    parcelBdmCount: parcelCases.filter((c) => c.category === 'BDM').length,
    parcelLumCount: parcelCases.filter((c) => c.category === 'LUM').length,
    nearbyBdmCount: nearbyCases.filter((c) => c.category === 'BDM').length,
    nearbyLumCount: nearbyCases.filter((c) => c.category === 'LUM').length,
    inCirculationCount,
    latestUpdateDate,
    statusBreakdown,
  };
}

export async function queryDevelopmentPipeline(
  query: DevelopmentPipelineQuery,
  deps: DevelopmentPipelineDependencies = {},
): Promise<DevelopmentPipelineResult> {
  const center = extractValidLngLat(query.center, NULL_ISLAND_EPSILON_1E4);
  if (!center) {
    throw new DevelopmentPipelineInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    );
  }

  const parcelKey = parsePositiveInt(query.parcelKey);
  const radiusMeters = clampRadius(query.radiusMeters);
  const parcelSg26 =
    typeof query.parcelSg26 === 'string' && query.parcelSg26.trim() !== ''
      ? query.parcelSg26.trim()
      : null;

  const nowDate = (deps.now ?? (() => new Date()))();
  const key = cacheKeyFor(center, parcelKey, radiusMeters);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > nowDate.getTime()) {
    return { ...cached.value, parcelSg26 };
  }

  const existing = inFlight.get(key);
  if (existing) {
    const shared = await existing;
    return { ...shared, parcelSg26 };
  }

  const resolvedDeps = {
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    hosts: deps.hosts ?? ODP_SPLIT_11_HOSTS,
  };

  const task = (async (): Promise<DevelopmentPipelineResult> => {
    const envelope = buildEnvelope(center, radiusMeters);
    const spatialParams = new URLSearchParams({
      where: '1=1',
      geometry: envelope,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: OUT_FIELDS,
      outSR: '4326',
      resultRecordCount: '100',
      f: 'geojson',
    });

    const exactTasks: Array<Promise<{ category: PipelineCaseCategory; res: LayerFetchOutcome }>> = [];
    if (parcelKey !== null) {
      const exactParams = new URLSearchParams({
        where: `SL_LAND_PRCL_SG_KEY=${parcelKey}`,
        outFields: OUT_FIELDS,
        outSR: '4326',
        resultRecordCount: '50',
        f: 'geojson',
      });
      exactTasks.push(
        fetchLayerWithFailover(BDM_LAYER_ID, exactParams, resolvedDeps, MAX_EXACT_PAGES).then((res) => ({
          category: 'BDM',
          res,
        })),
        fetchLayerWithFailover(LUM_LAYER_ID, exactParams, resolvedDeps, MAX_EXACT_PAGES).then((res) => ({
          category: 'LUM',
          res,
        })),
      );
    }

    const [bdmRes, lumRes, ...exactResults] = await Promise.all([
      fetchLayerWithFailover(BDM_LAYER_ID, spatialParams, resolvedDeps, MAX_SPATIAL_PAGES),
      fetchLayerWithFailover(LUM_LAYER_ID, spatialParams, resolvedDeps, MAX_SPATIAL_PAGES),
      ...exactTasks,
    ]);

    const retrievedAt = nowDate.toISOString();
    const baseProvenance = {
      dataset: 'Submitted BDM & Land Use Cases',
      datasetId: 'DATA-031' as const,
      attribution: 'City of Cape Town Open Data Portal (Development Management)',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt,
      sourcesQueried: ['ODP_SPLIT_11/FeatureServer/1', 'ODP_SPLIT_11/FeatureServer/2'],
    };

    const allOutcomes: LayerFetchOutcome[] = [
      bdmRes,
      lumRes,
      ...exactResults.map((ex) => ex.res),
    ];
    if (!allOutcomes.some((o) => o.ok)) {
      return {
        evidenceTier: 'UPSTREAM_UNAVAILABLE',
        parcelSg26,
        parcelKey,
        center,
        radiusMeters,
        parcelCases: [],
        nearbyCases: [],
        summary: summariseCases([], []),
        statutoryNotice: DEVELOPMENT_PIPELINE_STATUTORY_NOTICE,
        provenance: baseProvenance,
        unavailableReason:
          bdmRes.reason ??
          lumRes.reason ??
          exactResults.find((ex) => ex.res.reason)?.res.reason ??
          'upstream_error',
      };
    }

    const dedup = new Map<string, DevelopmentPipelineCase>();
    const ingest = (features: RawGeoJsonFeature[], category: PipelineCaseCategory) => {
      for (const feat of features) {
        const parsed = normaliseFeature(feat, category, center, parcelKey);
        if (!parsed) continue;
        const id = `${parsed.category}:${parsed.caseKey}`;
        const prev = dedup.get(id);
        if (!prev || parsed.matchScope === 'PARCEL_EXACT') {
          dedup.set(id, parsed);
        }
      }
    };

    if (bdmRes.ok) ingest(bdmRes.features, 'BDM');
    if (lumRes.ok) ingest(lumRes.features, 'LUM');
    for (const ex of exactResults) {
      if (ex.res.ok) ingest(ex.res.features, ex.category);
    }

    const parcelCases: DevelopmentPipelineCase[] = [];
    const nearbyCases: DevelopmentPipelineCase[] = [];
    for (const item of dedup.values()) {
      if (item.matchScope === 'PARCEL_EXACT') {
        parcelCases.push(item);
      } else if (item.distanceMeters === null || item.distanceMeters <= radiusMeters) {
        nearbyCases.push(item);
      }
    }

    nearbyCases.sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));
    const boundedNearby = nearbyCases.slice(0, MAX_NEARBY_CASES);

    const warnings: string[] = [];
    if (!bdmRes.ok && !lumRes.ok) {
      warnings.push(
        'Nearby spatial context was unavailable because both BDM and Land Use spatial queries failed; showing exact parcel matches only.',
      );
    } else if (!bdmRes.ok) {
      warnings.push('Submitted BDM Cases layer was unreachable; showing LUM cases only.');
    } else if (!lumRes.ok) {
      warnings.push('Submitted Land Use Cases layer was unreachable; showing BDM cases only.');
    }

    const failedExactCategories = exactResults
      .filter((ex) => !ex.res.ok)
      .map((ex) => ex.category);
    if (failedExactCategories.length > 0) {
      warnings.push(
        `Exact parcel lookup failed for ${failedExactCategories.join(' and ')} cases; on-parcel case coverage may be incomplete.`,
      );
    }

    const truncated = allOutcomes.some((o) => o.ok && o.truncated);
    if (truncated) {
      warnings.push(
        'Results were truncated after reaching the query page limit; additional submitted cases may exist in the municipal register.',
      );
    }

    const partialWarning = warnings.length > 0 ? warnings.join(' ') : undefined;
    const provenance: DevelopmentPipelineProvenance = {
      ...baseProvenance,
      ...(partialWarning ? { partialWarning } : {}),
      ...(truncated ? { truncated: true } : {}),
    };

    const totalFound = parcelCases.length + boundedNearby.length;
    const result: DevelopmentPipelineResult = {
      evidenceTier: totalFound > 0 ? 'TIER_1_OFFICIAL_REGISTER' : 'NO_ACTIVE_CASES_RECORDED',
      parcelSg26,
      parcelKey,
      center,
      radiusMeters,
      parcelCases,
      nearbyCases: boundedNearby,
      summary: summariseCases(parcelCases, boundedNearby),
      statutoryNotice: DEVELOPMENT_PIPELINE_STATUTORY_NOTICE,
      provenance,
    };

    if (!partialWarning && !truncated) {
      evictCacheIfFull();
      cache.set(key, { expiresAt: nowDate.getTime() + CACHE_TTL_MS, value: result });
    }
    return result;
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}
