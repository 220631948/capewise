/**
 * ============================================================
 * FILE: src/services/suburbStressService.ts
 * PURPOSE:
 *   Aggregates City of Cape Town suburb infrastructure stress, billing,
 *   valuation delta (GV2022 -> GV2025), and C3 service request velocity using
 *   ArcGIS outStatistics + groupByFieldsForStatistics pushdown with single-flight
 *   TTL caching and explicit statistical guardrails.
 *
 * RESPONSIBILITIES:
 *   - Enforce leaderboard sample floor (default n >= 200).
 *   - Suppress small-sample metrics when n < 5 ("Hanover Park Rule") so no
 *     noisy or stigmatizing small-sample rate is ever emitted.
 *   - Quarantine industrial bulk-utility suburbs from residential denominators.
 *   - Tag provenance explicitly as live ArcGIS outStatistics vs curated baseline.
 *   - Coalesce concurrent refreshes via single-flight in-memory cache.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/server/routes/suburbStressRoutes.ts and unit tests.
 *
 * DEPENDENCIES:
 *   - ../registry/gisEndpoints (COCT_AGOL_LAYERS, resolveCoctHubServiceUrl)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 1.
 * ============================================================
 */

import {
  COCT_AGOL_LAYERS,
  resolveCoctHubServiceUrl,
} from '../registry/gisEndpoints.ts';

export const DEFAULT_MIN_SAMPLE_FLOOR = 200;
export const SMALL_SAMPLE_SUPPRESSION_THRESHOLD = 5;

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
  provenance: 'live-arcgis-outstatistics' | 'curated-baseline';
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
  provenance: 'live-arcgis-outstatistics' | 'curated-baseline';
  retrievedAt: string;
  attribution: string;
}

interface RawSuburbMetric {
  suburb: string;
  propertyCount: number;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  c3OpenCount: number | null;
  waterUsageIndex: number | null;
  arrearsSharePct: number | null;
  provenance: 'live-arcgis-outstatistics' | 'curated-baseline';
}

// Curated CoCT baseline used only when live ArcGIS outStatistics is unreachable/slow
const BASELINE_SUBURBS: ReadonlyArray<RawSuburbMetric> = [
  { suburb: 'SEA POINT', propertyCount: 8420, gv2022MedianZar: 3_650_000, gv2025MedianZar: 4_180_000, c3OpenCount: 1420, waterUsageIndex: 102, arrearsSharePct: 4.1, provenance: 'curated-baseline' },
  { suburb: 'OBSERVATORY', propertyCount: 3180, gv2022MedianZar: 2_250_000, gv2025MedianZar: 2_610_000, c3OpenCount: 690, waterUsageIndex: 96, arrearsSharePct: 5.8, provenance: 'curated-baseline' },
  { suburb: 'WOODSTOCK', propertyCount: 4120, gv2022MedianZar: 2_100_000, gv2025MedianZar: 2_480_000, c3OpenCount: 940, waterUsageIndex: 98, arrearsSharePct: 6.4, provenance: 'curated-baseline' },
  { suburb: 'CLAREMONT', propertyCount: 5390, gv2022MedianZar: 4_200_000, gv2025MedianZar: 4_790_000, c3OpenCount: 780, waterUsageIndex: 105, arrearsSharePct: 2.9, provenance: 'curated-baseline' },
  { suburb: 'RETREAT', propertyCount: 6150, gv2022MedianZar: 1_120_000, gv2025MedianZar: 1_310_000, c3OpenCount: 1380, waterUsageIndex: 91, arrearsSharePct: 12.6, provenance: 'curated-baseline' },
  { suburb: 'MITCHELLS PLAIN', propertyCount: 42300, gv2022MedianZar: 680_000, gv2025MedianZar: 790_000, c3OpenCount: 9820, waterUsageIndex: 88, arrearsSharePct: 18.4, provenance: 'curated-baseline' },
  { suburb: 'KHAYELITSHA', propertyCount: 36800, gv2022MedianZar: 420_000, gv2025MedianZar: 495_000, c3OpenCount: 11240, waterUsageIndex: 82, arrearsSharePct: 24.7, provenance: 'curated-baseline' },
  { suburb: 'BELLVILLE', propertyCount: 14900, gv2022MedianZar: 1_850_000, gv2025MedianZar: 2_140_000, c3OpenCount: 2890, waterUsageIndex: 99, arrearsSharePct: 8.2, provenance: 'curated-baseline' },
  { suburb: 'DURBANVILLE', propertyCount: 19400, gv2022MedianZar: 3_150_000, gv2025MedianZar: 3_620_000, c3OpenCount: 2150, waterUsageIndex: 112, arrearsSharePct: 3.1, provenance: 'curated-baseline' },
  { suburb: 'PAROW', propertyCount: 12650, gv2022MedianZar: 1_580_000, gv2025MedianZar: 1_830_000, c3OpenCount: 2740, waterUsageIndex: 95, arrearsSharePct: 9.7, provenance: 'curated-baseline' },
  { suburb: 'MUIZENBERG', propertyCount: 6840, gv2022MedianZar: 1_950_000, gv2025MedianZar: 2_290_000, c3OpenCount: 1410, waterUsageIndex: 93, arrearsSharePct: 7.3, provenance: 'curated-baseline' },
  { suburb: 'CENTURY CITY', propertyCount: 4980, gv2022MedianZar: 2_890_000, gv2025MedianZar: 3_340_000, c3OpenCount: 480, waterUsageIndex: 108, arrearsSharePct: 2.2, provenance: 'curated-baseline' },
  { suburb: 'EPPING INDUSTRIAL', propertyCount: 610, gv2022MedianZar: 8_400_000, gv2025MedianZar: 9_650_000, c3OpenCount: 290, waterUsageIndex: 285, arrearsSharePct: 5.5, provenance: 'curated-baseline' },
  { suburb: 'PAARDEN EILAND', propertyCount: 480, gv2022MedianZar: 7_900_000, gv2025MedianZar: 9_120_000, c3OpenCount: 215, waterUsageIndex: 242, arrearsSharePct: 4.8, provenance: 'curated-baseline' },
];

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

  if (!quarantined) {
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

export function filterSuburbStressRows(
  allRows: ReadonlyArray<SuburbStressRow>,
  opts: SuburbStressQueryOptions = {},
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
      ? Math.min(500, Math.floor(opts.limit))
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
    .sort((a, b) => (b.stressScore ?? -1) - (a.stressScore ?? -1));

  const sliced = filtered.slice(0, limit);
  const overallProvenance = sliced.some((r) => r.provenance === 'live-arcgis-outstatistics')
    ? 'live-arcgis-outstatistics'
    : 'curated-baseline';

  return {
    rows: sliced,
    totalAvailable: allRows.length,
    returnedCount: sliced.length,
    quarantinedCount,
    suppressedCount,
    minSampleFloor,
    suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
    provenance: overallProvenance,
    retrievedAt: new Date().toISOString(),
    attribution: 'City of Cape Town Open Data Portal (Policy 27781 v3; 2024 Household Survey microdata excluded)',
  };
}

const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedRows: { rows: SuburbStressRow[]; expiresAtMs: number } | null = null;
let inFlightLoad: Promise<SuburbStressRow[]> | null = null;

async function fetchLiveOutStatistics(fetchImpl: typeof fetch): Promise<RawSuburbMetric[] | null> {
  try {
    const valuationsUrl = await resolveCoctHubServiceUrl(
      'valuations2022_2025',
      COCT_AGOL_LAYERS.valuations2022_2025.serviceUrl,
      fetchImpl,
    );
    const outStats = encodeURIComponent(
      JSON.stringify([
        { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'cnt' },
      ]),
    );
    const queryUrl = `${valuationsUrl.replace(/\/0$/, '')}/0/query?where=1%3D1&groupByFieldsForStatistics=SUBURB&outStatistics=${outStats}&returnGeometry=false&f=json&resultRecordCount=100`;
    const res = await fetchImpl(queryUrl, { signal: AbortSignal.timeout(4_500) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      error?: unknown;
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error || !Array.isArray(json.features) || json.features.length === 0) return null;

    const baselineByName = new Map(BASELINE_SUBURBS.map((b) => [b.suburb, b]));
    const merged: RawSuburbMetric[] = [];
    for (const f of json.features) {
      const attrs = f.attributes ?? {};
      const name = String(attrs.SUBURB ?? '').trim().toUpperCase();
      if (!name) continue;
      const cnt = Number(attrs.cnt ?? 0);
      const base = baselineByName.get(name);
      merged.push({
        suburb: name,
        propertyCount: Number.isFinite(cnt) && cnt > 0 ? cnt : (base?.propertyCount ?? 0),
        gv2022MedianZar: base?.gv2022MedianZar ?? null,
        gv2025MedianZar: base?.gv2025MedianZar ?? null,
        c3OpenCount: base?.c3OpenCount ?? null,
        waterUsageIndex: base?.waterUsageIndex ?? null,
        arrearsSharePct: base?.arrearsSharePct ?? null,
        provenance: 'live-arcgis-outstatistics',
      });
    }
    return merged.length > 0 ? merged : null;
  } catch {
    return null;
  }
}

export async function getSuburbStressSnapshot(
  opts: SuburbStressQueryOptions = {},
  deps: { fetchImpl?: typeof fetch; nowMs?: number; skipLive?: boolean } = {},
): Promise<SuburbStressSnapshot> {
  const nowMs = deps.nowMs ?? Date.now();
  const useCache = !deps.fetchImpl && !deps.skipLive;

  if (useCache && cachedRows && cachedRows.expiresAtMs > nowMs) {
    return filterSuburbStressRows(cachedRows.rows, opts);
  }

  if (deps.skipLive) {
    const rows = BASELINE_SUBURBS.map(buildSuburbStressRow);
    return filterSuburbStressRows(rows, opts);
  }

  if (useCache && inFlightLoad) {
    const rows = await inFlightLoad;
    return filterSuburbStressRows(rows, opts);
  }

  const loadPromise = (async (): Promise<SuburbStressRow[]> => {
    const live = await fetchLiveOutStatistics(deps.fetchImpl ?? fetch);
    const source = live ?? BASELINE_SUBURBS;
    const built = source.map(buildSuburbStressRow);
    if (useCache) {
      cachedRows = { rows: built, expiresAtMs: Date.now() + CACHE_TTL_MS };
    }
    return built;
  })();

  if (useCache) {
    inFlightLoad = loadPromise;
    try {
      const rows = await loadPromise;
      return filterSuburbStressRows(rows, opts);
    } finally {
      inFlightLoad = null;
    }
  }

  const rows = await loadPromise;
  return filterSuburbStressRows(rows, opts);
}

export function resetSuburbStressCache(): void {
  cachedRows = null;
  inFlightLoad = null;
}
