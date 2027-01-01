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
 *   - 2026-12-31: Consolidated onto shared coctOdpQueryClient with bounded resultOffset
 *                 pagination, exact-parcel preservation on spatial failure, failedSources
 *                 reporting, and 30s degraded TTL caching.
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
import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_ODP_SPLIT_SERVERS,
} from '../../registry/gisEndpoints';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
  queryCoctOdpLayer,
  type CoctOdpQueryResult,
} from '../coctOdpQueryClient';
import type {
  DevelopmentPipelineCase,
  DevelopmentPipelineProvenance,
  DevelopmentPipelineResult,
  DevelopmentPipelineSummary,
  PipelineCaseCategory,
} from '../../types/developmentPipeline';

export const ODP_SPLIT_11_HOSTS = [
  `${COCT_AGSEXT_FAILOVER_BASE}/ODP_SPLIT_11/FeatureServer`,
  COCT_ODP_SPLIT_SERVERS.split11,
] as const;

const BDM_LAYER_ID = 1;
const LUM_LAYER_ID = 2;
const BDM_SPATIAL_SOURCE = 'ODP_SPLIT_11/FeatureServer/1:spatial';
const LUM_SPATIAL_SOURCE = 'ODP_SPLIT_11/FeatureServer/2:spatial';
const BDM_EXACT_SOURCE = 'ODP_SPLIT_11/FeatureServer/1:exact';
const LUM_EXACT_SOURCE = 'ODP_SPLIT_11/FeatureServer/2:exact';
const OUT_FIELDS =
  'OBJECTID,SL_PSRM_CASE_KEY,CASE_CAT,CASE_TYPE,CASE_STS,UPD_DATE,SL_LAND_PRCL_SG_KEY';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const DEFAULT_SPATIAL_MAX_PAGES = 5;
const DEFAULT_EXACT_MAX_PAGES = 3;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;
const DEFAULT_RADIUS_METERS = 250;
const MIN_RADIUS_METERS = 25;
const MAX_RADIUS_METERS = 1_000;
const PARCEL_PROXIMITY_FALLBACK_M = 15;
const MAX_NEARBY_CASES = 40;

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
  maxPages?: number;
}

export interface DevelopmentPipelineQuery {
  center: [number, number] | { lng: number; lat: number } | null | undefined;
  parcelSg26?: string | null;
  parcelKey?: number | string | null;
  radiusMeters?: number | null;
}

const cache = createTwoTierTtlCache<DevelopmentPipelineResult>({
  healthyTtlMs: CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

export function clearDevelopmentPipelineCache(): void {
  cache.clear();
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

interface RawGeoJsonFeature {
  type?: string;
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

function normaliseFeature(
  raw: RawGeoJsonFeature,
  category: PipelineCaseCategory,
  center: [number, number],
  parcelKey: number | null,
  fromExactQuery = false,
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
    (fromExactQuery && parcelKey !== null && featParcelKey === null) ||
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
  const nowMs = nowDate.getTime();
  const key = cacheKeyFor(center, parcelKey, radiusMeters);
  const cached = cache.get(key, nowMs);
  if (cached) {
    return { ...cached, parcelSg26 };
  }

  const existing = cache.getInFlight(key);
  if (existing) {
    const shared = await existing;
    return { ...shared, parcelSg26 };
  }

  const resolvedDeps = {
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    hosts: deps.hosts ?? ODP_SPLIT_11_HOSTS,
    spatialMaxPages: deps.maxPages ?? DEFAULT_SPATIAL_MAX_PAGES,
    exactMaxPages: deps.maxPages ?? DEFAULT_EXACT_MAX_PAGES,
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

    const exactTasks: Array<
      Promise<{
        category: PipelineCaseCategory;
        source: string;
        res: CoctOdpQueryResult<RawGeoJsonFeature>;
      }>
    > = [];
    if (parcelKey !== null) {
      const exactParams = new URLSearchParams({
        where: `SL_LAND_PRCL_SG_KEY=${parcelKey}`,
        outFields: OUT_FIELDS,
        outSR: '4326',
        resultRecordCount: '50',
        f: 'geojson',
      });
      exactTasks.push(
        queryCoctOdpLayer<RawGeoJsonFeature>({
          hosts: resolvedDeps.hosts,
          layerId: BDM_LAYER_ID,
          params: exactParams,
          fetchImpl: resolvedDeps.fetchImpl,
          timeoutMs: resolvedDeps.timeoutMs,
          maxResponseBytes: MAX_RESPONSE_BYTES,
          maxPages: resolvedDeps.exactMaxPages,
          nowMs,
        }).then((res) => ({
          category: 'BDM',
          source: BDM_EXACT_SOURCE,
          res,
        })),
        queryCoctOdpLayer<RawGeoJsonFeature>({
          hosts: resolvedDeps.hosts,
          layerId: LUM_LAYER_ID,
          params: exactParams,
          fetchImpl: resolvedDeps.fetchImpl,
          timeoutMs: resolvedDeps.timeoutMs,
          maxResponseBytes: MAX_RESPONSE_BYTES,
          maxPages: resolvedDeps.exactMaxPages,
          nowMs,
        }).then((res) => ({
          category: 'LUM',
          source: LUM_EXACT_SOURCE,
          res,
        })),
      );
    }

    const [bdmRes, lumRes, ...exactResults] = await Promise.all([
      queryCoctOdpLayer<RawGeoJsonFeature>({
        hosts: resolvedDeps.hosts,
        layerId: BDM_LAYER_ID,
        params: spatialParams,
        fetchImpl: resolvedDeps.fetchImpl,
        timeoutMs: resolvedDeps.timeoutMs,
        maxResponseBytes: MAX_RESPONSE_BYTES,
        maxPages: resolvedDeps.spatialMaxPages,
        nowMs,
      }),
      queryCoctOdpLayer<RawGeoJsonFeature>({
        hosts: resolvedDeps.hosts,
        layerId: LUM_LAYER_ID,
        params: spatialParams,
        fetchImpl: resolvedDeps.fetchImpl,
        timeoutMs: resolvedDeps.timeoutMs,
        maxResponseBytes: MAX_RESPONSE_BYTES,
        maxPages: resolvedDeps.spatialMaxPages,
        nowMs,
      }),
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

    const failedSources: string[] = [];
    if (!bdmRes.ok) failedSources.push(BDM_SPATIAL_SOURCE);
    if (!lumRes.ok) failedSources.push(LUM_SPATIAL_SOURCE);
    for (const ex of exactResults) {
      if (!ex.res.ok) failedSources.push(ex.source);
    }

    const anyExactOk = exactResults.some((ex) => ex.res.ok);
    if (!bdmRes.ok && !lumRes.ok && !anyExactOk) {
      const firstReason =
        bdmRes.reason ??
        lumRes.reason ??
        exactResults.find((ex) => ex.res.reason)?.res.reason ??
        'upstream_error';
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
        provenance: { ...baseProvenance, failedSources },
        unavailableReason: firstReason,
      };
    }

    const dedup = new Map<string, DevelopmentPipelineCase>();
    const ingest = (
      features: RawGeoJsonFeature[],
      category: PipelineCaseCategory,
      fromExactQuery = false,
    ) => {
      for (const feat of features) {
        const parsed = normaliseFeature(feat, category, center, parcelKey, fromExactQuery);
        if (!parsed) continue;
        const id = `${parsed.category}:${parsed.caseKey}`;
        const prev = dedup.get(id);
        if (!prev || parsed.matchScope === 'PARCEL_EXACT') {
          dedup.set(id, parsed);
        }
      }
    };

    if (bdmRes.ok) ingest(bdmRes.features, 'BDM', false);
    if (lumRes.ok) ingest(lumRes.features, 'LUM', false);
    for (const ex of exactResults) {
      if (ex.res.ok) ingest(ex.res.features, ex.category, true);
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

    const truncated =
      bdmRes.truncated ||
      lumRes.truncated ||
      exactResults.some((ex) => ex.res.truncated);

    const warnings: string[] = [];
    if (!bdmRes.ok && !lumRes.ok) {
      warnings.push(
        'Nearby spatial pipeline queries (BDM and LUM) were unreachable; showing exact parcel results only.',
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
        `Exact parcel lookup (${failedExactCategories.join(' & ')}) was unreachable; on-parcel case counts may be incomplete.`,
      );
    }

    if (truncated) {
      warnings.push(
        'Upstream municipal register results exceeded the pagination limit; returned cases may be truncated.',
      );
    }

    const partialWarning = warnings.length > 0 ? warnings.join(' ') : undefined;
    const provenance: DevelopmentPipelineProvenance = {
      ...baseProvenance,
      ...(partialWarning ? { partialWarning } : {}),
      ...(truncated ? { truncated: true } : {}),
      ...(failedSources.length > 0 ? { failedSources } : {}),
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

    const degraded = Boolean(partialWarning || truncated || failedSources.length > 0);
    cache.set(key, result, nowMs, { degraded });
    return result;
  })();

  cache.setInFlight(key, task);
  try {
    return await task;
  } finally {
    cache.deleteInFlight(key);
  }
}
