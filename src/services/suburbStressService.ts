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

export type StressTier = 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'SUPPRESSED' | 'QUARANTINED';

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
  let stressTier: StressTier = quarantined ? 'QUARANTINED' : 'LOW';

  if (!quarantined && (c3Per100Properties !== null || raw.arrearsSharePct !== null)) {
    let score = 20;
    if (c3Per100Properties !== null) score += Math.min(40, c3Per100Properties * 1.1);
    if (raw.arrearsSharePct !== null) score += Math.min(35, raw.arrearsSharePct * 1.25);
    stressScore = Math.max(0, Math.min(100, Math.round(score)));
    if (stressScore >= 70) stressTier = 'HIGH';
    else if (stressScore >= 50) stressTier = 'ELEVATED';
    else if (stressScore >= 30) stressTier = 'MODERATE';
    else stressTier = 'LOW';
  } else if (!quarantined && gvDeltaPct !== null) {
    // When C3/arrears joins are absent, rank neutrally by valuation roll movement only
    stressScore = null;
    stressTier = gvDeltaPct >= 20 ? 'ELEVATED' : gvDeltaPct >= 10 ? 'MODERATE' : 'LOW';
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

export function filterSuburbStressRows(
  allRows: ReadonlyArray<SuburbStressRow>,
  opts: SuburbStressQueryOptions = {},
  unavailableReason: string | null = null,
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

  return {
    rows: sliced,
    totalAvailable: allRows.length,
    returnedCount: sliced.length,
    quarantinedCount,
    suppressedCount,
    minSampleFloor,
    suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
    provenance: hasLive ? 'live-arcgis-valuation-roll' : 'upstream-unavailable',
    unavailableReason: hasLive ? null : (unavailableReason ?? 'upstream_unavailable'),
    retrievedAt: new Date().toISOString(),
    attribution: 'City of Cape Town Open Data Portal (Valuations_Suburbs_for_2022_and_2025, Policy 27781 v3; 2024 Household Survey microdata excluded)',
  };
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
let cachedRows: { rows: SuburbStressRow[]; expiresAtMs: number } | null = null;
let inFlightLoad: Promise<{ rows: SuburbStressRow[]; reason: string | null }> | null = null;

function parseFinitePositiveOrNull(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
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
      const res = await fetchImpl(queryUrl, { signal: AbortSignal.timeout(6_000) });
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
    const isTimeout =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      rows: null,
      reason: isTimeout ? 'timeout' : 'upstream_error',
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
    return filterSuburbStressRows(cachedRows.rows, opts);
  }

  if (useCache && inFlightLoad) {
    const res = await inFlightLoad;
    return filterSuburbStressRows(res.rows, opts, res.reason);
  }

  const loadPromise = (async (): Promise<{ rows: SuburbStressRow[]; reason: string | null }> => {
    const live = await fetchLiveValuationRollSuburbs(deps.fetchImpl ?? fetch);
    if (!live.rows) {
      return { rows: [], reason: live.reason };
    }
    const built = live.rows.map(buildSuburbStressRow);
    if (useCache) {
      cachedRows = { rows: built, expiresAtMs: Date.now() + CACHE_TTL_MS };
    }
    return { rows: built, reason: null };
  })();

  if (useCache) {
    inFlightLoad = loadPromise;
    try {
      const res = await loadPromise;
      return filterSuburbStressRows(res.rows, opts, res.reason);
    } finally {
      inFlightLoad = null;
    }
  }

  const res = await loadPromise;
  return filterSuburbStressRows(res.rows, opts, res.reason);
}

export function resetSuburbStressCache(): void {
  cachedRows = null;
  inFlightLoad = null;
}
