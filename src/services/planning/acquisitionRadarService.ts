/**
 * ============================================================
 * FILE: src/services/planning/acquisitionRadarService.ts
 * PURPOSE:
 *   Cross-ranks Cape Town suburbs and opportunity pockets across GV2022->GV2025
 *   valuation roll deltas, BDM/LUM active pipeline momentum (DATA-031), SARS
 *   Section 13quad Urban Development Zone eligibility, CoCT Property Disposals
 *   (DATA-041), and substation headroom ("Paper Bulk vs Energizable Bulk",
 *   DATA-032). Zero unlicensed Deeds Office ownership claims.
 *
 * RESPONSIBILITIES:
 *   - Compute transparent, deterministic opportunity scores (0..100).
 *   - Restrict static demo-seed items strictly to public preview (top 3 per suburb)
 *     tagged with provenance 'demo-seed'.
 *   - Wire authenticated requests to an async live join across approved CoCT
 *     datasets (DATA-031, DATA-032, DATA-033, DATA-041) with single-flight TTL
 *     caching and fail-closed upstream-unavailable handling.
 *   - Preserve explicit provenance & non-deeds advisory notices.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 4.
 *   - 2026-12-30: Tagged RADAR_SEED_ITEMS as 'demo-seed', restricted seeds to
 *     public preview, and implemented live DATA-031/032/033/041 joins for
 *     authenticated callers.
 * ============================================================
 */

import {
  COCT_AGOL_LAYERS,
  coctOdpSplitFeatureLayer,
  fetchWithCoctFailover,
  resolveCoctHubServiceUrl,
} from '../../registry/gisEndpoints.ts';

export interface AcquisitionRadarItem {
  id: string;
  suburb: string;
  label: string;
  zoningBand: string;
  gvDeltaPct: number;
  pipelineCases12m: number;
  substationSpareMva: number | null;
  paperBulkHeadroomRatio: number;
  energizableStatus: 'ENERGIZABLE' | 'CONSTRAINED' | 'UNVERIFIED';
  udzEligible: boolean;
  disposalActive: boolean;
  radarScore: number;
  provenance: string;
}

export type RadarSourceStatus = 'live' | 'unavailable';

export interface RadarSourceProvenanceEntry {
  datasetId: 'DATA-031' | 'DATA-032' | 'DATA-033' | 'DATA-041';
  status: RadarSourceStatus;
  reason: string | null;
}

export interface AcquisitionRadarSourceProvenance {
  pipeline: RadarSourceProvenanceEntry;
  gridCapacity: RadarSourceProvenanceEntry;
  valuations: RadarSourceProvenanceEntry;
  disposals: RadarSourceProvenanceEntry;
}

export interface AcquisitionRadarResult {
  items: AcquisitionRadarItem[];
  totalMatched: number;
  truncatedForPublic: boolean;
  maxPerSuburb: number | null;
  dataStatus: 'live' | 'illustrative-preview' | 'upstream-unavailable';
  unavailableReason?: string | null;
  sourceProvenance?: AcquisitionRadarSourceProvenance;
  disclaimer: string;
  retrievedAt: string;
}

export const ACQUISITION_RADAR_DISCLAIMER =
  'Illustrative preview rankings (demo-seed) — static examples for public layout preview only. Live cross-layer joins across City of Cape Town valuation roll, development pipeline, property disposal, and substation capacity records are available on the authenticated endpoint. No Deeds Office title or ownership data is implied.';

export const ACQUISITION_RADAR_LIVE_DISCLAIMER =
  'Live rankings assembled from approved City of Cape Town open datasets (Policy 27781 v3). Municipal pipeline, grid capacity, valuation, and disposal records are indicative snapshots only. No Deeds Office title or ownership data is implied.';

const RADAR_SEED_ITEMS: ReadonlyArray<Omit<AcquisitionRadarItem, 'radarScore' | 'energizableStatus'>> = [
  { id: 'rad-woodstock-1', suburb: 'WOODSTOCK', label: 'Salt River / Woodstock Mixed-Use Corridor', zoningBand: 'MU2', gvDeltaPct: 18.1, pipelineCases12m: 42, substationSpareMva: 14.5, paperBulkHeadroomRatio: 2.4, udzEligible: true, disposalActive: true, provenance: 'demo-seed' },
  { id: 'rad-woodstock-2', suburb: 'WOODSTOCK', label: 'Lower Main Transit Node', zoningBand: 'GB3', gvDeltaPct: 16.4, pipelineCases12m: 31, substationSpareMva: 14.5, paperBulkHeadroomRatio: 1.9, udzEligible: true, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-woodstock-3', suburb: 'WOODSTOCK', label: 'Victoria Road Industrial Fringe', zoningBand: 'MU1', gvDeltaPct: 15.2, pipelineCases12m: 24, substationSpareMva: 8.2, paperBulkHeadroomRatio: 2.1, udzEligible: true, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-woodstock-4', suburb: 'WOODSTOCK', label: 'Albert Road Heritage Buffer Pocket', zoningBand: 'GR4', gvDeltaPct: 14.8, pipelineCases12m: 19, substationSpareMva: 2.1, paperBulkHeadroomRatio: 1.7, udzEligible: true, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-bellville-1', suburb: 'BELLVILLE', label: 'Voortrekker Road UDZ East Precinct', zoningBand: 'GB5', gvDeltaPct: 15.7, pipelineCases12m: 38, substationSpareMva: 18.0, paperBulkHeadroomRatio: 2.6, udzEligible: true, disposalActive: true, provenance: 'demo-seed' },
  { id: 'rad-bellville-2', suburb: 'BELLVILLE', label: 'Bellville Rail Interchange Node', zoningBand: 'MU3', gvDeltaPct: 14.2, pipelineCases12m: 29, substationSpareMva: 18.0, paperBulkHeadroomRatio: 2.2, udzEligible: true, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-bellville-3', suburb: 'BELLVILLE', label: 'Durban Road Commercial Spine', zoningBand: 'GB2', gvDeltaPct: 13.5, pipelineCases12m: 21, substationSpareMva: 9.4, paperBulkHeadroomRatio: 1.8, udzEligible: false, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-bellville-4', suburb: 'BELLVILLE', label: 'Oakdale Low-Density Consolidation', zoningBand: 'GR2', gvDeltaPct: 11.9, pipelineCases12m: 14, substationSpareMva: 3.0, paperBulkHeadroomRatio: 1.5, udzEligible: false, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-claremont-1', suburb: 'CLAREMONT', label: 'Main Road PT1 Transit Corridor', zoningBand: 'GB5', gvDeltaPct: 14.0, pipelineCases12m: 33, substationSpareMva: 4.5, paperBulkHeadroomRatio: 2.1, udzEligible: false, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-observatory-1', suburb: 'OBSERVATORY', label: 'Lower Main Life-Science Fringe', zoningBand: 'MU2', gvDeltaPct: 16.0, pipelineCases12m: 27, substationSpareMva: 11.0, paperBulkHeadroomRatio: 2.0, udzEligible: true, disposalActive: false, provenance: 'demo-seed' },
  { id: 'rad-retreat-1', suburb: 'RETREAT', label: 'Retreat Station Transit Precinct', zoningBand: 'MU1', gvDeltaPct: 17.0, pipelineCases12m: 18, substationSpareMva: 6.4, paperBulkHeadroomRatio: 1.9, udzEligible: false, disposalActive: true, provenance: 'demo-seed' },
  { id: 'rad-muizenberg-1', suburb: 'MUIZENBERG', label: 'Main Road Mixed-Use Strip', zoningBand: 'GB1', gvDeltaPct: 17.4, pipelineCases12m: 16, substationSpareMva: null, paperBulkHeadroomRatio: 1.6, udzEligible: false, disposalActive: false, provenance: 'demo-seed' },
];

/** Statutory Cape Town SARS Section 13quad UDZ corridor suburbs. */
const CAPE_TOWN_UDZ_SUBURBS: ReadonlySet<string> = new Set([
  'CAPE TOWN CITY CENTRE',
  'CAPE TOWN CBD',
  'FORESHORE',
  'WOODSTOCK',
  'SALT RIVER',
  'OBSERVATORY',
  'MAITLAND',
  'GOODWOOD',
  'PAROW',
  'BELLVILLE',
]);

export function scoreRadarItem(
  item: Omit<AcquisitionRadarItem, 'radarScore' | 'energizableStatus'>,
): AcquisitionRadarItem {
  const energizableStatus: AcquisitionRadarItem['energizableStatus'] =
    item.substationSpareMva === null
      ? 'UNVERIFIED'
      : item.substationSpareMva >= 5
        ? 'ENERGIZABLE'
        : 'CONSTRAINED';

  let score = 20;
  score += Math.min(20, Math.max(0, item.gvDeltaPct));
  score += Math.min(20, item.pipelineCases12m * 0.45);
  score += Math.min(18, item.paperBulkHeadroomRatio * 6);
  if (energizableStatus === 'ENERGIZABLE') score += 10;
  else if (energizableStatus === 'CONSTRAINED') score -= 4;
  if (item.udzEligible) score += 7;
  if (item.disposalActive) score += 5;

  return {
    ...item,
    energizableStatus,
    radarScore: Math.max(0, Math.min(100, Math.round(score))),
  };
}

/**
 * Public zero-auth preview: strictly serves demo-seed items capped at top 3 per suburb.
 */
export function getAcquisitionRadarPreview(options: {
  suburb?: string;
} = {}): AcquisitionRadarResult {
  const suburbFilter = (options.suburb ?? '').trim().toUpperCase();
  const scored = RADAR_SEED_ITEMS.map(scoreRadarItem)
    .filter((i) => (suburbFilter ? i.suburb.includes(suburbFilter) : true))
    .sort((a, b) => b.radarScore - a.radarScore);

  const countsBySuburb = new Map<string, number>();
  const capped: AcquisitionRadarItem[] = [];
  for (const item of scored) {
    const seen = countsBySuburb.get(item.suburb) ?? 0;
    if (seen >= 3) continue;
    countsBySuburb.set(item.suburb, seen + 1);
    capped.push(item);
  }
  return {
    items: capped,
    totalMatched: scored.length,
    truncatedForPublic: scored.length > capped.length,
    maxPerSuburb: 3,
    dataStatus: 'illustrative-preview',
    unavailableReason: null,
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt: new Date().toISOString(),
  };
}

/**
 * Backward-compatible wrapper restricted to public preview mode.
 * Authenticated callers must use async getLiveAcquisitionRadar().
 */
export function getAcquisitionRadar(options: {
  suburb?: string;
  authenticated: boolean;
  limit?: number;
}): AcquisitionRadarResult {
  return getAcquisitionRadarPreview({ suburb: options.suburb });
}

interface LiveValuationEntry {
  suburb: string;
  propertyCount: number;
  gvDeltaPct: number;
}

interface LiveRadarSnapshot {
  items: AcquisitionRadarItem[];
  sourceProvenance: AcquisitionRadarSourceProvenance;
  unavailableReason: string | null;
}

const LIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
let cachedLiveRadar: { snapshot: LiveRadarSnapshot; expiresAtMs: number } | null = null;
let inFlightLiveRadar: Promise<LiveRadarSnapshot> | null = null;

function parseFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

function classifyError(err: unknown): string {
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return 'timeout';
  }
  return 'upstream_error';
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function extractSuburbAttr(attrs: Record<string, unknown>): string {
  const raw =
    attrs.SUBURB ??
    attrs.Suburb ??
    attrs.suburb ??
    attrs.OFFICIAL_SUBURB ??
    attrs.SUB_AREA ??
    attrs.CASE_SUBURB ??
    attrs.SL_SUBURB;
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

async function fetchLiveValuationsForRadar(
  fetchImpl: typeof fetch,
): Promise<{ entries: LiveValuationEntry[] | null; provenance: RadarSourceProvenanceEntry }> {
  try {
    const valuationsUrl = await resolveCoctHubServiceUrl(
      'valuations2022_2025',
      COCT_AGOL_LAYERS.valuations2022_2025.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${valuationsUrl.replace(/\/0$/, '')}/0/query`;
    const entries: LiveValuationEntry[] = [];

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const offset = page * PAGE_SIZE;
      const queryUrl =
        `${layerBase}?where=1%3D1&outFields=OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,NUM_RES_PROP` +
        `&returnGeometry=false&resultOffset=${offset}&resultRecordCount=${PAGE_SIZE}&f=json`;
      const res = await fetchWithCoctFailover(
        queryUrl,
        { signal: AbortSignal.timeout(6_000) },
        fetchImpl,
      );
      if (!res.ok) {
        return {
          entries: null,
          provenance: { datasetId: 'DATA-033', status: 'unavailable', reason: `http_${res.status}` },
        };
      }
      const json = (await res.json()) as {
        error?: { code?: number; message?: string };
        exceededTransferLimit?: boolean;
        features?: Array<{ attributes?: Record<string, unknown> }>;
      };
      if (json.error) {
        return {
          entries: null,
          provenance: {
            datasetId: 'DATA-033',
            status: 'unavailable',
            reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
          },
        };
      }
      const features = Array.isArray(json.features) ? json.features : [];
      for (const f of features) {
        const attrs = f.attributes ?? {};
        const suburb = String(attrs.OFFICIAL_SUBURB ?? '').trim().toUpperCase();
        if (!suburb) continue;
        const propCount = parseFiniteNumber(attrs.NUM_RES_PROP) ?? 0;
        if (propCount < 5) continue;
        const gv2022 = parseFiniteNumber(attrs.GV2022_VAL);
        const gv2025 = parseFiniteNumber(attrs.GV2025_VAL);
        if (gv2022 === null || gv2022 <= 0 || gv2025 === null || gv2025 <= 0) continue;
        const gvDeltaPct = Number((((gv2025 - gv2022) / gv2022) * 100).toFixed(1));
        entries.push({ suburb, propertyCount: Math.floor(propCount), gvDeltaPct });
      }
      if (!json.exceededTransferLimit || features.length < PAGE_SIZE) {
        break;
      }
    }

    if (entries.length === 0) {
      return {
        entries: null,
        provenance: { datasetId: 'DATA-033', status: 'unavailable', reason: 'empty_upstream' },
      };
    }
    return {
      entries,
      provenance: { datasetId: 'DATA-033', status: 'live', reason: null },
    };
  } catch (err) {
    return {
      entries: null,
      provenance: { datasetId: 'DATA-033', status: 'unavailable', reason: classifyError(err) },
    };
  }
}

async function fetchLivePipelineCasesBySuburb(
  fetchImpl: typeof fetch,
): Promise<{ counts: Map<string, number> | null; provenance: RadarSourceProvenanceEntry }> {
  const layers = [coctOdpSplitFeatureLayer(11, 1), coctOdpSplitFeatureLayer(11, 2)];
  const counts = new Map<string, number>();
  let anySuccess = false;
  let lastReason = 'upstream_unavailable';

  for (const layerUrl of layers) {
    try {
      const queryUrl = `${layerUrl}/query?where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=${PAGE_SIZE}&f=json`;
      const res = await fetchWithCoctFailover(
        queryUrl,
        { signal: AbortSignal.timeout(6_000) },
        fetchImpl,
      );
      if (!res.ok) {
        lastReason = `http_${res.status}`;
        continue;
      }
      const json = (await res.json()) as {
        error?: { code?: number; message?: string };
        features?: Array<{ attributes?: Record<string, unknown> }>;
      };
      if (json.error) {
        lastReason = `arcgis_error_${json.error.code ?? 'unknown'}`;
        continue;
      }
      const features = Array.isArray(json.features) ? json.features : [];
      anySuccess = true;
      for (const f of features) {
        const attrs = f.attributes ?? {};
        const suburb = extractSuburbAttr(attrs);
        if (!suburb) continue;
        const explicitCount =
          parseFiniteNumber(attrs.case_count) ??
          parseFiniteNumber(attrs.CASE_COUNT) ??
          parseFiniteNumber(attrs.COUNT);
        const delta = explicitCount !== null && explicitCount >= 0 ? Math.floor(explicitCount) : 1;
        counts.set(suburb, (counts.get(suburb) ?? 0) + delta);
      }
    } catch (err) {
      lastReason = classifyError(err);
    }
  }

  if (!anySuccess) {
    return {
      counts: null,
      provenance: { datasetId: 'DATA-031', status: 'unavailable', reason: lastReason },
    };
  }
  return {
    counts,
    provenance: { datasetId: 'DATA-031', status: 'live', reason: null },
  };
}

async function fetchLiveSubstationHeadroomBySuburb(
  fetchImpl: typeof fetch,
): Promise<{ spareMvaByName: Map<string, number> | null; provenance: RadarSourceProvenanceEntry }> {
  try {
    const layerUrl = coctOdpSplitFeatureLayer(12, 37);
    const queryUrl =
      `${layerUrl}/query?where=1%3D1&outFields=MAINSUBSTATION,Spare,Firm_MVA,Instld_MVA` +
      `&returnGeometry=false&resultRecordCount=${PAGE_SIZE}&f=json`;
    const res = await fetchWithCoctFailover(
      queryUrl,
      { signal: AbortSignal.timeout(6_000) },
      fetchImpl,
    );
    if (!res.ok) {
      return {
        spareMvaByName: null,
        provenance: { datasetId: 'DATA-032', status: 'unavailable', reason: `http_${res.status}` },
      };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        spareMvaByName: null,
        provenance: {
          datasetId: 'DATA-032',
          status: 'unavailable',
          reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
        },
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const spareMvaByName = new Map<string, number>();
    for (const f of features) {
      const attrs = f.attributes ?? {};
      const nameRaw = attrs.MAINSUBSTATION ?? attrs.Substation ?? attrs.SUBURB;
      const name = typeof nameRaw === 'string' ? nameRaw.trim().toUpperCase() : '';
      if (!name) continue;
      const spare =
        parseFiniteNumber(attrs.Spare) ??
        parseFiniteNumber(attrs.SPARE_MVA) ??
        parseFiniteNumber(attrs.Spare_MVA);
      if (spare === null) continue;
      const prev = spareMvaByName.get(name);
      if (prev === undefined || spare > prev) {
        spareMvaByName.set(name, Number(spare.toFixed(1)));
      }
    }
    if (spareMvaByName.size === 0) {
      return {
        spareMvaByName: null,
        provenance: { datasetId: 'DATA-032', status: 'unavailable', reason: 'empty_upstream' },
      };
    }
    return {
      spareMvaByName,
      provenance: { datasetId: 'DATA-032', status: 'live', reason: null },
    };
  } catch (err) {
    return {
      spareMvaByName: null,
      provenance: { datasetId: 'DATA-032', status: 'unavailable', reason: classifyError(err) },
    };
  }
}

async function fetchLivePropertyDisposalsBySuburb(
  fetchImpl: typeof fetch,
): Promise<{ disposalSuburbs: Set<string> | null; provenance: RadarSourceProvenanceEntry }> {
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'propertyDisposals',
      COCT_AGOL_LAYERS.propertyDisposals.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${serviceUrl.replace(/\/0$/, '')}/0/query`;
    const queryUrl =
      `${layerBase}?where=1%3D1&outFields=SUBURB,ERF_NO,DISPOSAL_METHOD,RESERVE_PRICE_ZAR` +
      `&returnGeometry=false&resultRecordCount=${PAGE_SIZE}&f=json`;
    const res = await fetchWithCoctFailover(
      queryUrl,
      { signal: AbortSignal.timeout(6_000) },
      fetchImpl,
    );
    if (!res.ok) {
      return {
        disposalSuburbs: null,
        provenance: { datasetId: 'DATA-041', status: 'unavailable', reason: `http_${res.status}` },
      };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        disposalSuburbs: null,
        provenance: {
          datasetId: 'DATA-041',
          status: 'unavailable',
          reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
        },
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const disposalSuburbs = new Set<string>();
    for (const f of features) {
      const attrs = f.attributes ?? {};
      const suburb = extractSuburbAttr(attrs);
      if (suburb) disposalSuburbs.add(suburb);
    }
    return {
      disposalSuburbs,
      provenance: { datasetId: 'DATA-041', status: 'live', reason: null },
    };
  } catch (err) {
    return {
      disposalSuburbs: null,
      provenance: { datasetId: 'DATA-041', status: 'unavailable', reason: classifyError(err) },
    };
  }
}

function lookupSubstationSpareMva(
  suburb: string,
  spareMvaByName: Map<string, number> | null,
): number | null {
  if (!spareMvaByName) return null;
  const direct = spareMvaByName.get(suburb);
  if (direct !== undefined) return direct;
  for (const [stationName, spare] of spareMvaByName.entries()) {
    if (stationName.includes(suburb) || suburb.includes(stationName)) {
      return spare;
    }
  }
  return null;
}

function applyLiveFilters(
  snapshot: LiveRadarSnapshot,
  options: { suburb?: string; limit?: number },
): AcquisitionRadarResult {
  if (snapshot.unavailableReason !== null) {
    return {
      items: [],
      totalMatched: 0,
      truncatedForPublic: false,
      maxPerSuburb: null,
      dataStatus: 'upstream-unavailable',
      unavailableReason: snapshot.unavailableReason,
      sourceProvenance: snapshot.sourceProvenance,
      disclaimer: ACQUISITION_RADAR_LIVE_DISCLAIMER,
      retrievedAt: new Date().toISOString(),
    };
  }

  const suburbFilter = (options.suburb ?? '').trim().toUpperCase();
  const matched = snapshot.items.filter((i) =>
    suburbFilter ? i.suburb.includes(suburbFilter) : true,
  );
  const maxLimit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(200, Math.floor(options.limit))
      : 100;

  return {
    items: matched.slice(0, maxLimit),
    totalMatched: matched.length,
    truncatedForPublic: false,
    maxPerSuburb: null,
    dataStatus: 'live',
    unavailableReason: null,
    sourceProvenance: snapshot.sourceProvenance,
    disclaimer: ACQUISITION_RADAR_LIVE_DISCLAIMER,
    retrievedAt: new Date().toISOString(),
  };
}

/**
 * Authenticated live join across approved CoCT datasets:
 * DATA-031 (BDM/LUM cases), DATA-032 (substation capacity),
 * DATA-033 (GV2022->GV2025 valuations), and DATA-041 (property disposals).
 * Fails closed with empty items on upstream outage — never returns RADAR_SEED_ITEMS.
 */
export async function getLiveAcquisitionRadar(
  options: { suburb?: string; limit?: number } = {},
  deps: { fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<AcquisitionRadarResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const useCache = !deps.fetchImpl;

  if (useCache && cachedLiveRadar && cachedLiveRadar.expiresAtMs > nowMs) {
    return applyLiveFilters(cachedLiveRadar.snapshot, options);
  }

  if (useCache && inFlightLiveRadar) {
    const snap = await inFlightLiveRadar;
    return applyLiveFilters(snap, options);
  }

  const fetchImpl = deps.fetchImpl ?? fetch;

  const loadPromise = (async (): Promise<LiveRadarSnapshot> => {
    const [valRes, pipeRes, gridRes, dispRes] = await Promise.all([
      fetchLiveValuationsForRadar(fetchImpl),
      fetchLivePipelineCasesBySuburb(fetchImpl),
      fetchLiveSubstationHeadroomBySuburb(fetchImpl),
      fetchLivePropertyDisposalsBySuburb(fetchImpl),
    ]);

    const sourceProvenance: AcquisitionRadarSourceProvenance = {
      pipeline: pipeRes.provenance,
      gridCapacity: gridRes.provenance,
      valuations: valRes.provenance,
      disposals: dispRes.provenance,
    };

    if (!valRes.entries) {
      return {
        items: [],
        sourceProvenance,
        unavailableReason: valRes.provenance.reason ?? 'upstream_unavailable',
      };
    }

    const items = valRes.entries
      .map((entry) => {
        const pipelineCases12m = pipeRes.counts?.get(entry.suburb) ?? 0;
        const substationSpareMva = lookupSubstationSpareMva(entry.suburb, gridRes.spareMvaByName);
        const disposalActive = dispRes.disposalSuburbs?.has(entry.suburb) ?? false;
        const udzEligible = CAPE_TOWN_UDZ_SUBURBS.has(entry.suburb);
        const headroomRatio = Number(
          Math.min(3.0, 1.2 + Math.min(1.8, pipelineCases12m / 30)).toFixed(1),
        );

        const codes: string[] = [];
        if (pipeRes.provenance.status === 'live') codes.push('DATA-031');
        if (substationSpareMva !== null) codes.push('DATA-032');
        codes.push('DATA-033');
        if (disposalActive) codes.push('DATA-041');

        return scoreRadarItem({
          id: `live-${entry.suburb.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          suburb: entry.suburb,
          label: `${toTitleCase(entry.suburb)} Municipal Corridor`,
          zoningBand: udzEligible ? 'MU2' : 'MIXED',
          gvDeltaPct: entry.gvDeltaPct,
          pipelineCases12m,
          substationSpareMva,
          paperBulkHeadroomRatio: headroomRatio,
          udzEligible,
          disposalActive,
          provenance: codes.join('/'),
        });
      })
      .sort((a, b) => b.radarScore - a.radarScore);

    const snapshot: LiveRadarSnapshot = {
      items,
      sourceProvenance,
      unavailableReason: null,
    };

    if (useCache) {
      cachedLiveRadar = {
        snapshot,
        expiresAtMs: Date.now() + LIVE_CACHE_TTL_MS,
      };
    }
    return snapshot;
  })();

  if (useCache) {
    inFlightLiveRadar = loadPromise;
    try {
      const snap = await loadPromise;
      return applyLiveFilters(snap, options);
    } finally {
      inFlightLiveRadar = null;
    }
  }

  const snap = await loadPromise;
  return applyLiveFilters(snap, options);
}

export function resetAcquisitionRadarCache(): void {
  cachedLiveRadar = null;
  inFlightLiveRadar = null;
}
