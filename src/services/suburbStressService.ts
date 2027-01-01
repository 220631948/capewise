/**
 * ============================================================
 * FILE: src/services/suburbStressService.ts
 * PURPOSE:
 *   Aggregates City of Cape Town suburb valuation deltas (GV2022 -> GV2025)
 *   and property counts from the live Valuations_Suburbs_for_2022_and_2025
 *   ArcGIS FeatureServer using full resultOffset pagination, single-flight TTL
 *   caching, and explicit statistical guardrails (zero fabricated fallback data).
 *
 * RESPONSIBILITIES:
 *   - Fetch ALL pages of OFFICIAL_SUBURB, GV2025_VAL, GV2022_VAL,
 *     MED_LAND_EXTENT_m2, NUM_RES_PROP via resultOffset pagination.
 *   - Enforce leaderboard sample floor (default n >= 200).
 *   - Suppress small-sample metrics when n < 5 ("Hanover Park Rule") so no
 *     noisy or stigmatizing small-sample rate is ever emitted.
 *   - Quarantine industrial bulk-utility suburbs from residential denominators.
 *   - Fail closed (rows: [], provenance: 'upstream-unavailable') when live
 *     ArcGIS upstream fails — never invent municipal valuation figures.
 *
 * ARCHITECTURE ROLE:
 *   Server-side service consumed by src/server/routes/suburbStressRoutes.ts
 *   and unit tests.
 *
 * KEY ELEMENTS:
 *   - buildSuburbStressRow(raw)
 *   - filterSuburbStressRows(allRows, opts)
 *   - getSuburbStressSnapshot(opts, deps)
 *   - resetSuburbStressCache()
 *
 * DEPENDENCIES:
 *   - ../registry/gisEndpoints (COCT_AGOL_LAYERS, resolveCoctHubServiceUrl)
 *
 * DATA FLOW:
 *   Input: optional SuburbStressQueryOptions (search, minSample, flags, limit)
 *   Output: SuburbStressSnapshot with real CoCT GV2022/GV2025 figures or
 *           explicit fail-closed upstream-unavailable state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 1.
 *   - 2026-12-30: Replaced unverified baseline figures and wrong field names
 *     with live paginated OFFICIAL_SUBURB / NUM_RES_PROP / GV2022_VAL /
 *     GV2025_VAL schema matching suburbRegistryService.ts; fail closed on outage.
 *   - 2026-12-30: Decoupled gvDeltaPct from stressTier (emit UNSCORED when
 *     C3 and arrears inputs are null), added dimension-level provenance, and
 *     wired live DATA-038 (serviceRequests) and DATA-034 (suburbWaterBilling)
 *     joins via Hub item resolution and failover helper.
 *   - 2026-12-31: Separated valuation growth from infrastructure stress; added
 *     UNSCORED StressTier when C3 and arrears inputs are both null.
 *   - 2026-12-31: Classify both AbortError and TimeoutError from
 *     AbortSignal.timeout() as unavailableReason 'timeout'.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce hardcoded suburb valuation numbers as fallback data.
 *   - Always check json.error because ArcGIS Server can return HTTP 200 errors.
 * ============================================================
 */

import {
  COCT_AGOL_LAYERS,
  fetchWithCoctFailover,
  resolveCoctHubServiceUrl,
} from '../registry/gisEndpoints.ts';

export const DEFAULT_MIN_SAMPLE_FLOOR = 200;
export const SMALL_SAMPLE_SUPPRESSION_THRESHOLD = 5;
export const SUBURB_STRESS_OUT_FIELDS =
  'OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,MED_LAND_EXTENT_m2,NUM_RES_PROP';

export const INDUSTRIAL_QUARANTINE_SUBURBS: ReadonlySet<string> = new Set([
  'EPPING INDUSTRIAL',
  'EPPING INDUSTRIA',
  'KILLARNEY GARDENS',
  'PAARDEN EILAND',
  'MONTAGUE GARDENS',
  'PHILIPPI INDUSTRIAL',
  'ATLANTIS INDUSTRIAL',
  'BELLVILLE SOUTH INDUSTRIAL',
  'NDOBENI',
  'BLACKHEATH INDUSTRIAL',
  'STIKLAND INDUSTRIAL',
  'SACK\'S CIRCLE INDUSTRIAL',
]);

export type StressTier =
  | 'LOW'
  | 'MODERATE'
  | 'ELEVATED'
  | 'HIGH'
  | 'UNSCORED'
  | 'SUPPRESSED'
  | 'QUARANTINED';

export type DimensionFeedStatus = 'live' | 'unavailable';

export interface DimensionFeedProvenance {
  datasetId: 'DATA-033' | 'DATA-038' | 'DATA-034' | 'DATA-037';
  status: DimensionFeedStatus;
  reason: string | null;
}

export interface SuburbStressDimensionProvenance {
  valuations: DimensionFeedProvenance;
  c3ServiceRequests: DimensionFeedProvenance;
  waterBilling: DimensionFeedProvenance;
  arrears: DimensionFeedProvenance;
}

export interface SuburbStressRow {
  suburb: string;
  propertyCount: number;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  gvDeltaPct: number | null;
  c3OpenCount: number | null;
  c3Per100Properties: number | null;
  waterUsageIndex: number | null;
  arrearsSharePct: number | null;
  stressScore: number | null;
  stressTier: StressTier;
  suppressed: boolean;
  suppressionReason: 'sample_below_5_suppressed' | null;
  industrialQuarantined: boolean;
  provenance: 'live-arcgis-valuation-roll' | 'upstream-unavailable';
}

export interface SuburbStressQueryOptions {
  search?: string;
  minSample?: number;
  includeIndustrial?: boolean;
  includeSuppressed?: boolean;
  limit?: number;
}

export interface SuburbStressSnapshot {
  rows: SuburbStressRow[];
  totalAvailable: number;
  returnedCount: number;
  quarantinedCount: number;
  suppressedCount: number;
  minSampleFloor: number;
  suppressionThreshold: number;
  provenance: 'live-arcgis-valuation-roll' | 'upstream-unavailable';
  dimensionProvenance?: SuburbStressDimensionProvenance;
  unavailableReason: string | null;
  retrievedAt: string;
  attribution: string;
}

export interface RawSuburbMetric {
  suburb: string;
  propertyCount: number;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  c3OpenCount: number | null;
  waterUsageIndex: number | null;
  arrearsSharePct: number | null;
  provenance: 'live-arcgis-valuation-roll' | 'upstream-unavailable';
}

export function isIndustrialQuarantined(suburb: string): boolean {
  return INDUSTRIAL_QUARANTINE_SUBURBS.has(suburb.trim().toUpperCase());
}

/**
 * Normalizes a raw suburb metric row under CapeWise's three statistical guardrails:
 * 1) Hanover Park Rule: n < 5 suppresses derived rates & scores.
 * 2) Industrial Bulk Quarantine: flags industrial suburbs so bulk consumption never skews residential medians.
 * 3) Explicit null propagation for missing values.
 */
export function buildSuburbStressRow(raw: RawSuburbMetric): SuburbStressRow {
  const suburb = raw.suburb.trim().toUpperCase();
  const count = Number.isFinite(raw.propertyCount) && raw.propertyCount > 0 ? Math.floor(raw.propertyCount) : 0;
  const quarantined = isIndustrialQuarantined(suburb);
  const suppressed = count < SMALL_SAMPLE_SUPPRESSION_THRESHOLD;

  if (suppressed) {
    return {
      suburb,
      propertyCount: count,
      gv2022MedianZar: null,
      gv2025MedianZar: null,
      gvDeltaPct: null,
      c3OpenCount: null,
      c3Per100Properties: null,
      waterUsageIndex: null,
      arrearsSharePct: null,
      stressScore: null,
      stressTier: 'SUPPRESSED',
      suppressed: true,
      suppressionReason: 'sample_below_5_suppressed',
      industrialQuarantined: quarantined,
      provenance: raw.provenance,
    };
  }

  const gvDeltaPct =
    raw.gv2022MedianZar !== null && raw.gv2022MedianZar > 0 && raw.gv2025MedianZar !== null
      ? Number((((raw.gv2025MedianZar - raw.gv2022MedianZar) / raw.gv2022MedianZar) * 100).toFixed(1))
      : null;

  const c3Per100Properties =
    raw.c3OpenCount !== null && count > 0
      ? Number(((raw.c3OpenCount / count) * 100).toFixed(1))
      : null;

  let stressScore: number | null = null;
  let stressTier: StressTier = quarantined ? 'QUARANTINED' : 'UNSCORED';

  if (!quarantined && (c3Per100Properties !== null || raw.arrearsSharePct !== null)) {
    let score = 20;
    if (c3Per100Properties !== null) score += Math.min(40, c3Per100Properties * 1.1);
    if (raw.arrearsSharePct !== null) score += Math.min(35, raw.arrearsSharePct * 1.25);
    stressScore = Math.max(0, Math.min(100, Math.round(score)));
    if (stressScore >= 70) stressTier = 'HIGH';
    else if (stressScore >= 50) stressTier = 'ELEVATED';
    else if (stressScore >= 30) stressTier = 'MODERATE';
    else stressTier = 'LOW';
  }

  return {
    suburb,
    propertyCount: count,
    gv2022MedianZar: raw.gv2022MedianZar,
    gv2025MedianZar: raw.gv2025MedianZar,
    gvDeltaPct,
    c3OpenCount: raw.c3OpenCount,
    c3Per100Properties,
    waterUsageIndex: raw.waterUsageIndex,
    arrearsSharePct: raw.arrearsSharePct,
    stressScore,
    stressTier,
    suppressed: false,
    suppressionReason: null,
    industrialQuarantined: quarantined,
    provenance: raw.provenance,
  };
}

function defaultDimensionProvenance(
  allRows: ReadonlyArray<SuburbStressRow>,
  hasLive: boolean,
  unavailableReason: string | null,
): SuburbStressDimensionProvenance {
  const hasC3 = allRows.some((r) => r.c3OpenCount !== null);
  const hasWater = allRows.some((r) => r.waterUsageIndex !== null);
  const hasArrears = allRows.some((r) => r.arrearsSharePct !== null);
  return {
    valuations: {
      datasetId: 'DATA-033',
      status: hasLive ? 'live' : 'unavailable',
      reason: hasLive ? null : (unavailableReason ?? 'upstream_unavailable'),
    },
    c3ServiceRequests: {
      datasetId: 'DATA-038',
      status: hasC3 ? 'live' : 'unavailable',
      reason: hasC3 ? null : (hasLive ? 'feed_unavailable' : (unavailableReason ?? 'upstream_unavailable')),
    },
    waterBilling: {
      datasetId: 'DATA-034',
      status: hasWater ? 'live' : 'unavailable',
      reason: hasWater ? null : (hasLive ? 'feed_unavailable' : (unavailableReason ?? 'upstream_unavailable')),
    },
    arrears: {
      datasetId: 'DATA-037',
      status: hasArrears ? 'live' : 'unavailable',
      reason: hasArrears ? null : 'not_joined',
    },
  };
}

export function filterSuburbStressRows(
  allRows: ReadonlyArray<SuburbStressRow>,
  opts: SuburbStressQueryOptions = {},
  unavailableReason: string | null = null,
  dimensionProvenance?: SuburbStressDimensionProvenance,
): SuburbStressSnapshot {
  const minSampleFloor =
    typeof opts.minSample === 'number' && Number.isFinite(opts.minSample) && opts.minSample >= 0
      ? Math.floor(opts.minSample)
      : DEFAULT_MIN_SAMPLE_FLOOR;
  const includeIndustrial = opts.includeIndustrial === true;
  const includeSuppressed = opts.includeSuppressed === true;
  const searchNorm = (opts.search ?? '').trim().toUpperCase();
  const limit =
    typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0
      ? Math.min(1000, Math.floor(opts.limit))
      : 100;

  let quarantinedCount = 0;
  let suppressedCount = 0;
  for (const r of allRows) {
    if (r.industrialQuarantined) quarantinedCount += 1;
    if (r.suppressed) suppressedCount += 1;
  }

  const filtered = allRows
    .filter((r) => (searchNorm ? r.suburb.includes(searchNorm) : true))
    .filter((r) => (includeSuppressed ? true : !r.suppressed))
    .filter((r) => (includeIndustrial ? true : !r.industrialQuarantined))
    .filter((r) => (searchNorm ? true : r.propertyCount >= minSampleFloor))
    .sort((a, b) => {
      const scoreDiff = (b.stressScore ?? -1) - (a.stressScore ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      return b.propertyCount - a.propertyCount;
    });

  const sliced = filtered.slice(0, limit);
  const hasLive = allRows.some((r) => r.provenance === 'live-arcgis-valuation-roll');
  const resolvedProvenance =
    dimensionProvenance ?? defaultDimensionProvenance(allRows, hasLive, unavailableReason);

  const liveDatasets: string[] = ['Valuations_Suburbs_for_2022_and_2025 (DATA-033)'];
  if (resolvedProvenance.c3ServiceRequests.status === 'live') {
    liveDatasets.push('Service_Requests (DATA-038)');
  }
  if (resolvedProvenance.waterBilling.status === 'live') {
    liveDatasets.push('Suburb_Level_Water_Billing (DATA-034)');
  }

  return {
    rows: sliced,
    totalAvailable: allRows.length,
    returnedCount: sliced.length,
    quarantinedCount,
    suppressedCount,
    minSampleFloor,
    suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
    provenance: hasLive ? 'live-arcgis-valuation-roll' : 'upstream-unavailable',
    dimensionProvenance: resolvedProvenance,
    unavailableReason: hasLive ? null : (unavailableReason ?? 'upstream_unavailable'),
    retrievedAt: new Date().toISOString(),
    attribution: `City of Cape Town Open Data Portal (${liveDatasets.join(', ')}; Policy 27781 v3; 2024 Household Survey microdata excluded)`,
  };
}

interface CachedSuburbStressPayload {
  rows: SuburbStressRow[];
  dimensionProvenance: SuburbStressDimensionProvenance;
  expiresAtMs: number;
}

interface SuburbStressLoadResult {
  rows: SuburbStressRow[];
  reason: string | null;
  dimensionProvenance: SuburbStressDimensionProvenance;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
let cachedRows: CachedSuburbStressPayload | null = null;
let inFlightLoad: Promise<SuburbStressLoadResult> | null = null;

function parseFinitePositiveOrNull(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseFiniteNonNegativeOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function classifyFetchError(err: unknown): string {
  const errName =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name?: unknown }).name)
      : '';
  return errName === 'TimeoutError' || errName === 'AbortError' ? 'timeout' : 'upstream_error';
}

function extractSuburbKey(attrs: Record<string, unknown>, includeOfficial = false): string {
  const raw =
    attrs.SUBURB ??
    attrs.Suburb ??
    attrs.suburb ??
    attrs.SUBURB_NAME ??
    (includeOfficial ? attrs.OFFICIAL_SUBURB : undefined);
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

async function fetchLiveValuationRollSuburbs(
  fetchImpl: typeof fetch,
): Promise<{ rows: RawSuburbMetric[] | null; reason: string | null }> {
  try {
    const valuationsUrl = await resolveCoctHubServiceUrl(
      'valuations2022_2025',
      COCT_AGOL_LAYERS.valuations2022_2025.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${valuationsUrl.replace(/\/0$/, '')}/0/query`;
    const all: RawSuburbMetric[] = [];

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const offset = page * PAGE_SIZE;
      const queryUrl =
        `${layerBase}?where=1%3D1&outFields=${SUBURB_STRESS_OUT_FIELDS}` +
        `&returnGeometry=false&resultOffset=${offset}&resultRecordCount=${PAGE_SIZE}&f=json`;
      const res = await fetchWithCoctFailover(
        queryUrl,
        { signal: AbortSignal.timeout(6_000) },
        fetchImpl,
      );
      if (!res.ok) {
        return { rows: null, reason: `http_${res.status}` };
      }
      const json = (await res.json()) as {
        error?: { code?: number; message?: string };
        exceededTransferLimit?: boolean;
        features?: Array<{ attributes?: Record<string, unknown> }>;
      };
      if (json.error) {
        return { rows: null, reason: `arcgis_error_${json.error.code ?? 'unknown'}` };
      }
      const features = Array.isArray(json.features) ? json.features : [];
      for (const f of features) {
        const attrs = f.attributes ?? {};
        const name = String(attrs.OFFICIAL_SUBURB ?? '').trim().toUpperCase();
        if (!name) continue;
        const propCount = parseFinitePositiveOrNull(attrs.NUM_RES_PROP) ?? 0;
        all.push({
          suburb: name,
          propertyCount: propCount,
          gv2022MedianZar: parseFinitePositiveOrNull(attrs.GV2022_VAL),
          gv2025MedianZar: parseFinitePositiveOrNull(attrs.GV2025_VAL),
          c3OpenCount: null,
          waterUsageIndex: null,
          arrearsSharePct: null,
          provenance: 'live-arcgis-valuation-roll',
        });
      }
      if (!json.exceededTransferLimit || features.length < PAGE_SIZE) {
        break;
      }
    }

    if (all.length === 0) {
      return { rows: null, reason: 'empty_upstream' };
    }
    return { rows: all, reason: null };
  } catch (err) {
    return {
      rows: null,
      reason: classifyFetchError(err),
    };
  }
}

async function fetchLiveServiceRequestsBySuburb(
  fetchImpl: typeof fetch,
): Promise<{ counts: Map<string, number> | null; provenance: DimensionFeedProvenance }> {
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'serviceRequests',
      COCT_AGOL_LAYERS.serviceRequests.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${serviceUrl.replace(/\/0$/, '')}/0/query`;
    const outStats = encodeURIComponent(
      JSON.stringify([
        {
          statisticType: 'count',
          onStatisticField: 'OBJECTID',
          outStatisticFieldName: 'c3_count',
        },
      ]),
    );
    const queryUrl =
      `${layerBase}?where=1%3D1&groupByFieldsForStatistics=SUBURB` +
      `&outStatistics=${outStats}&returnGeometry=false&resultRecordCount=${PAGE_SIZE}&f=json`;
    const res = await fetchWithCoctFailover(
      queryUrl,
      { signal: AbortSignal.timeout(6_000) },
      fetchImpl,
    );
    if (!res.ok) {
      return {
        counts: null,
        provenance: { datasetId: 'DATA-038', status: 'unavailable', reason: `http_${res.status}` },
      };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        counts: null,
        provenance: {
          datasetId: 'DATA-038',
          status: 'unavailable',
          reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
        },
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const counts = new Map<string, number>();
    for (const f of features) {
      const attrs = f.attributes ?? {};
      const suburb = extractSuburbKey(attrs, false);
      if (!suburb) continue;
      const explicitCount =
        parseFiniteNonNegativeOrNull(attrs.c3_count) ??
        parseFiniteNonNegativeOrNull(attrs.C3_COUNT) ??
        parseFiniteNonNegativeOrNull(attrs.COUNT) ??
        parseFiniteNonNegativeOrNull(attrs.count) ??
        parseFiniteNonNegativeOrNull(attrs.OPEN_COUNT);
      if (explicitCount !== null) {
        counts.set(suburb, (counts.get(suburb) ?? 0) + Math.floor(explicitCount));
      } else if (attrs.NOTIFICATION_TYPE !== undefined || attrs.STATUS !== undefined) {
        counts.set(suburb, (counts.get(suburb) ?? 0) + 1);
      }
    }
    if (counts.size === 0) {
      return {
        counts: null,
        provenance: { datasetId: 'DATA-038', status: 'unavailable', reason: 'empty_upstream' },
      };
    }
    return {
      counts,
      provenance: { datasetId: 'DATA-038', status: 'live', reason: null },
    };
  } catch (err) {
    return {
      counts: null,
      provenance: { datasetId: 'DATA-038', status: 'unavailable', reason: classifyFetchError(err) },
    };
  }
}

async function fetchLiveWaterBillingIndexBySuburb(
  fetchImpl: typeof fetch,
): Promise<{ indexBySuburb: Map<string, number> | null; provenance: DimensionFeedProvenance }> {
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'suburbWaterBilling',
      COCT_AGOL_LAYERS.suburbWaterBilling.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${serviceUrl.replace(/\/0$/, '')}/0/query`;
    const outStats = encodeURIComponent(
      JSON.stringify([
        {
          statisticType: 'avg',
          onStatisticField: 'CONSUMPTION_KL',
          outStatisticFieldName: 'avg_consumption_kl',
        },
      ]),
    );
    const queryUrl =
      `${layerBase}?where=1%3D1&groupByFieldsForStatistics=SUBURB` +
      `&outStatistics=${outStats}&returnGeometry=false&resultRecordCount=${PAGE_SIZE}&f=json`;
    const res = await fetchWithCoctFailover(
      queryUrl,
      { signal: AbortSignal.timeout(6_000) },
      fetchImpl,
    );
    if (!res.ok) {
      return {
        indexBySuburb: null,
        provenance: { datasetId: 'DATA-034', status: 'unavailable', reason: `http_${res.status}` },
      };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        indexBySuburb: null,
        provenance: {
          datasetId: 'DATA-034',
          status: 'unavailable',
          reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
        },
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const consumptionSamples = new Map<string, number[]>();
    for (const f of features) {
      const attrs = f.attributes ?? {};
      const suburb = extractSuburbKey(attrs, false);
      if (!suburb) continue;
      const val =
        parseFinitePositiveOrNull(attrs.avg_consumption_kl) ??
        parseFinitePositiveOrNull(attrs.AVG_CONSUMPTION_KL) ??
        parseFinitePositiveOrNull(attrs.CONSUMPTION_KL) ??
        parseFinitePositiveOrNull(attrs.WATER_USAGE_INDEX);
      if (val === null) continue;
      const existing = consumptionSamples.get(suburb);
      if (existing) {
        existing.push(val);
      } else {
        consumptionSamples.set(suburb, [val]);
      }
    }
    if (consumptionSamples.size === 0) {
      return {
        indexBySuburb: null,
        provenance: { datasetId: 'DATA-034', status: 'unavailable', reason: 'empty_upstream' },
      };
    }

    const suburbAverages = new Map<string, number>();
    const residentialValues: number[] = [];
    for (const [suburb, values] of consumptionSamples.entries()) {
      const avg = values.reduce((acc, v) => acc + v, 0) / values.length;
      suburbAverages.set(suburb, avg);
      if (!isIndustrialQuarantined(suburb)) {
        residentialValues.push(avg);
      }
    }

    const baselinePool = (residentialValues.length > 0 ? residentialValues : [...suburbAverages.values()]).sort(
      (a, b) => a - b,
    );
    const mid = Math.floor(baselinePool.length / 2);
    const median =
      baselinePool.length % 2 === 1
        ? baselinePool[mid]
        : (baselinePool[mid - 1] + baselinePool[mid]) / 2;

    const indexBySuburb = new Map<string, number>();
    for (const [suburb, avg] of suburbAverages.entries()) {
      indexBySuburb.set(suburb, Math.round((avg / median) * 100));
    }

    return {
      indexBySuburb,
      provenance: { datasetId: 'DATA-034', status: 'live', reason: null },
    };
  } catch (err) {
    return {
      indexBySuburb: null,
      provenance: { datasetId: 'DATA-034', status: 'unavailable', reason: classifyFetchError(err) },
    };
  }
}

export async function getSuburbStressSnapshot(
  opts: SuburbStressQueryOptions = {},
  deps: { fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<SuburbStressSnapshot> {
  const nowMs = deps.nowMs ?? Date.now();
  const useCache = !deps.fetchImpl;

  if (useCache && cachedRows && cachedRows.expiresAtMs > nowMs) {
    return filterSuburbStressRows(cachedRows.rows, opts, null, cachedRows.dimensionProvenance);
  }

  if (useCache && inFlightLoad) {
    const res = await inFlightLoad;
    return filterSuburbStressRows(res.rows, opts, res.reason, res.dimensionProvenance);
  }

  const fetchImpl = deps.fetchImpl ?? fetch;

  const loadPromise = (async (): Promise<SuburbStressLoadResult> => {
    const live = await fetchLiveValuationRollSuburbs(fetchImpl);
    if (!live.rows) {
      const reason = live.reason ?? 'upstream_unavailable';
      return {
        rows: [],
        reason,
        dimensionProvenance: {
          valuations: { datasetId: 'DATA-033', status: 'unavailable', reason },
          c3ServiceRequests: { datasetId: 'DATA-038', status: 'unavailable', reason },
          waterBilling: { datasetId: 'DATA-034', status: 'unavailable', reason },
          arrears: { datasetId: 'DATA-037', status: 'unavailable', reason: 'not_joined' },
        },
      };
    }

    const [c3Res, waterRes] = await Promise.all([
      fetchLiveServiceRequestsBySuburb(fetchImpl),
      fetchLiveWaterBillingIndexBySuburb(fetchImpl),
    ]);

    const joined = live.rows.map((raw) => ({
      ...raw,
      c3OpenCount: c3Res.counts?.get(raw.suburb) ?? null,
      waterUsageIndex: waterRes.indexBySuburb?.get(raw.suburb) ?? null,
      arrearsSharePct: null,
    }));

    const built = joined.map(buildSuburbStressRow);
    const dimensionProvenance: SuburbStressDimensionProvenance = {
      valuations: { datasetId: 'DATA-033', status: 'live', reason: null },
      c3ServiceRequests: c3Res.provenance,
      waterBilling: waterRes.provenance,
      arrears: { datasetId: 'DATA-037', status: 'unavailable', reason: 'not_joined' },
    };

    if (useCache) {
      cachedRows = {
        rows: built,
        dimensionProvenance,
        expiresAtMs: Date.now() + CACHE_TTL_MS,
      };
    }
    return { rows: built, reason: null, dimensionProvenance };
  })();

  if (useCache) {
    inFlightLoad = loadPromise;
    try {
      const res = await loadPromise;
      return filterSuburbStressRows(res.rows, opts, res.reason, res.dimensionProvenance);
    } finally {
      inFlightLoad = null;
    }
  }

  const res = await loadPromise;
  return filterSuburbStressRows(res.rows, opts, res.reason, res.dimensionProvenance);
}

export function resetSuburbStressCache(): void {
  cachedRows = null;
  inFlightLoad = null;
}
