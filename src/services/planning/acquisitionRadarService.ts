/**
 * ============================================================
 * FILE: src/services/planning/acquisitionRadarService.ts
 * PURPOSE:
 *   Live server-side cross-layer Acquisition & Disposal Radar service joining:
 *   1) Cached CoCT GV2022->GV2025 valuation roll data (suburbStressService.ts,
 *      preserving n >= 200 sample floor, n < 5 suppression, and industrial bulk quarantine).
 *   2) CoCT Municipal Property Disposals (COCT_AGOL_LAYERS.propertyDisposals).
 *   3) CoCT Development Pipeline / Building Plan Approvals (COCT_AGOL_LAYERS.buildingPlans).
 *   4) Indicative SARS Section 13quat Urban Development Zone (UDZ) eligibility.
 *   Uses single-flight TTL caching and fails closed during upstream ArcGIS outages.
 *   Zero hardcoded seed rows and zero unlicensed Deeds Office ownership claims.
 *
 * RESPONSIBILITIES:
 *   - Join live City of Cape Town open datasets with single-flight 15-minute TTL caching.
 *   - Emit explicit dataStatus ('live' | 'partial' | 'upstream-unavailable') and per-source provenance.
 *   - Keep substationSpareMva null and energizableStatus 'UNVERIFIED' when live substation data is absent.
 *   - Compute transparent, deterministic opportunity scores (0..100).
 *   - Cap public preview results strictly at top 3 per suburb.
 *
 * ARCHITECTURE ROLE:
 *   Server-side domain service consumed by src/server/routes/acquisitionRadarRoutes.ts
 *   and unit tests. Kept free of React/browser UI imports for clean server bundling.
 *
 * KEY ELEMENTS:
 *   - AcquisitionRadarItem, AcquisitionRadarResult, AcquisitionRadarSources
 *   - scoreRadarItem()
 *   - getAcquisitionRadar()
 *   - resetAcquisitionRadarCache()
 *
 * DEPENDENCIES:
 *   - ../suburbStressService (getSuburbStressSnapshot, DEFAULT_MIN_SAMPLE_FLOOR)
 *   - ../../registry/gisEndpoints (COCT_AGOL_LAYERS, resolveCoctHubServiceUrl)
 *
 * DATA FLOW:
 *   Input: { suburb?, authenticated, limit? } + optional test dependencies
 *   Output: AcquisitionRadarResult with live/partial/upstream-unavailable status and provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added sanitized lockedCount and lockedTeasers ({ suburb, zoningBand })
 *     for unauthenticated preview responses without leaking gated signal metrics.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 4.
 *   - 2026-12-30: Replaced hardcoded seed rows with live server-side cross-layer
 *     join across cached CoCT valuation roll, municipal disposals, development pipeline
 *     counts, and indicative UDZ eligibility with single-flight TTL caching and fail-closed
 *     outage handling.
 *   - 2026-12-31: Adopted SARS Section 13quat UDZ statutory spelling from master.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce hardcoded seed arrays or fabricated municipal figures.
 *   - Always check json.error because ArcGIS Server can return HTTP 200 error payloads.
 *   - Never make Deeds Office title or ownership claims in labels or disclaimers.
 * ============================================================
 */

import {
  DEFAULT_MIN_SAMPLE_FLOOR,
  getSuburbStressSnapshot,
  type SuburbStressSnapshot,
} from '../suburbStressService.ts';
import {
  COCT_AGOL_LAYERS,
  resolveCoctHubServiceUrl,
} from '../../registry/gisEndpoints.ts';

export interface AcquisitionRadarItem {
  id: string;
  suburb: string;
  label: string;
  zoningBand: string;
  gvDeltaPct: number | null;
  pipelineCases12m: number | null;
  substationSpareMva: number | null;
  paperBulkHeadroomRatio: number | null;
  energizableStatus: 'ENERGIZABLE' | 'CONSTRAINED' | 'UNVERIFIED';
  udzEligible: boolean;
  disposalActive: boolean;
  radarScore: number;
  provenance: string;
}

export type AcquisitionRadarDataStatus = 'live' | 'partial' | 'upstream-unavailable';

export interface RadarSourceProvenance {
  status: 'live' | 'indicative' | 'unverified' | 'unavailable';
  dataset: string;
  reason?: string | null;
}

export interface AcquisitionRadarSources {
  valuationRoll: RadarSourceProvenance;
  municipalDisposals: RadarSourceProvenance;
  developmentPipeline: RadarSourceProvenance;
  udzEligibility: RadarSourceProvenance;
  substationCapacity: RadarSourceProvenance;
}

export interface AcquisitionRadarLockedTeaser {
  suburb: string;
  zoningBand: string;
}

export interface AcquisitionRadarResult {
  items: AcquisitionRadarItem[];
  totalMatched: number;
  truncatedForPublic: boolean;
  lockedCount: number;
  lockedTeasers: AcquisitionRadarLockedTeaser[];
  maxPerSuburb: number | null;
  dataStatus: AcquisitionRadarDataStatus;
  sources: AcquisitionRadarSources;
  unavailableReason?: string | null;
  disclaimer: string;
  retrievedAt: string;
}

export const ACQUISITION_RADAR_DISCLAIMER =
  'Live cross-layer screening built from City of Cape Town Open Data Portal valuation roll (GV2022-GV2025), municipal property disposals, and development pipeline records, plus indicative SARS Section 13quat UDZ zones. Substation spare capacity is marked UNVERIFIED when live feeder capacity data is absent. No Deeds Office title or ownership data is implied.';

/**
 * Indicative Cape Town suburbs intersecting the gazetted SARS Section 13quat UDZ
 * regeneration nodes (Inner City & Foreshore, Woodstock & Salt River, Voortrekker Road
 * Corridor). Advisory-only; verify against Government Gazette No. 26860.
 */
const INDICATIVE_UDZ_SUBURBS: ReadonlySet<string> = new Set([
  'CAPE TOWN CITY CENTRE',
  'CAPE TOWN CBD',
  'CAPE TOWN',
  'FORESHORE',
  'GARDENS',
  'DISTRICT SIX',
  'ZONNEBLOEM',
  'WOODSTOCK',
  'SALT RIVER',
  'OBSERVATORY',
  'MAITLAND',
  'KENSINGTON',
  'PAROW',
  'PAROW CENTRAL',
  'GOODWOOD',
  'VASCO',
  'BELLVILLE',
  'BELLVILLE CBD',
  'ELSIES RIVER',
]);

export function isIndicativeUdzSuburb(suburb: string): boolean {
  return INDICATIVE_UDZ_SUBURBS.has(suburb.trim().toUpperCase());
}

export function applyPublicPreviewCap(
  scored: readonly AcquisitionRadarItem[],
  maxPerSuburb = 3,
): {
  items: AcquisitionRadarItem[];
  lockedCount: number;
  lockedTeasers: AcquisitionRadarLockedTeaser[];
  truncatedForPublic: boolean;
} {
  const countsBySuburb = new Map<string, number>();
  const capped: AcquisitionRadarItem[] = [];
  const lockedTeasers: AcquisitionRadarLockedTeaser[] = [];

  for (const item of scored) {
    const seen = countsBySuburb.get(item.suburb) ?? 0;
    if (seen >= maxPerSuburb) {
      lockedTeasers.push({
        suburb: item.suburb,
        zoningBand: item.zoningBand,
      });
      continue;
    }
    countsBySuburb.set(item.suburb, seen + 1);
    capped.push(item);
  }

  return {
    items: capped,
    lockedCount: lockedTeasers.length,
    lockedTeasers,
    truncatedForPublic: lockedTeasers.length > 0,
  };
}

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
  if (item.gvDeltaPct !== null && Number.isFinite(item.gvDeltaPct)) {
    score += Math.min(20, Math.max(0, item.gvDeltaPct));
  }
  if (item.pipelineCases12m !== null && Number.isFinite(item.pipelineCases12m)) {
    score += Math.min(20, Math.max(0, item.pipelineCases12m) * 0.45);
  }
  if (item.paperBulkHeadroomRatio !== null && Number.isFinite(item.paperBulkHeadroomRatio)) {
    score += Math.min(18, Math.max(0, item.paperBulkHeadroomRatio) * 6);
  }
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

interface LiveDisposalSummary {
  suburb: string;
  id: string;
  method: string;
  zoningCode: string | null;
  erfNumber: string | null;
}

interface DisposalLayerOutcome {
  ok: boolean;
  bySuburb: Map<string, LiveDisposalSummary[]>;
  reason: string | null;
}

interface PipelineLayerOutcome {
  ok: boolean;
  countsBySuburb: Map<string, number>;
  reason: string | null;
}

interface CachedRadarBundle {
  scored: AcquisitionRadarItem[];
  dataStatus: AcquisitionRadarDataStatus;
  sources: AcquisitionRadarSources;
  unavailableReason: string | null;
  expiresAtMs: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const ARCGIS_TIMEOUT_MS = 6_000;
const MAX_DISPOSALS_PER_SUBURB = 6;

let cachedBundle: CachedRadarBundle | null = null;
let inFlightBundle: Promise<CachedRadarBundle> | null = null;

export function resetAcquisitionRadarCache(): void {
  cachedBundle = null;
  inFlightBundle = null;
}

function pickStringAttr(attrs: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = attrs[key];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  const lower = new Map<string, unknown>();
  for (const [k, v] of Object.entries(attrs)) {
    lower.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = lower.get(key.toLowerCase());
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return null;
}

function normalizeSuburbKey(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/\s+/g, ' ').toUpperCase();
  return normalized || null;
}

async function fetchMunicipalDisposalsBySuburb(
  fetchImpl: typeof fetch,
): Promise<DisposalLayerOutcome> {
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'propertyDisposals',
      COCT_AGOL_LAYERS.propertyDisposals.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${serviceUrl.replace(/\/0$/, '')}/0/query`;
    const queryUrl = `${layerBase}?where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=1000&f=json`;
    const res = await fetchImpl(queryUrl, { signal: AbortSignal.timeout(ARCGIS_TIMEOUT_MS) });
    if (!res.ok) {
      return { ok: false, bySuburb: new Map(), reason: `http_${res.status}` };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        ok: false,
        bySuburb: new Map(),
        reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const bySuburb = new Map<string, LiveDisposalSummary[]>();
    features.forEach((f, idx) => {
      const attrs = f.attributes ?? {};
      const suburb = normalizeSuburbKey(
        pickStringAttr(attrs, ['SUBURB', 'OFC_SBRB_NAME', 'ALLOTMENT_AREA', 'SUBURB_NAME', 'LOCALITY']),
      );
      if (!suburb) return;
      const objectId = pickStringAttr(attrs, ['OBJECTID', 'FID', 'ID', 'GLOBALID']);
      const erfNumber = pickStringAttr(attrs, ['ERF_NO', 'ERF_NUMBER', 'ERF', 'PRTY_NMBR', 'ERF_NUM']);
      const method =
        pickStringAttr(attrs, ['DISPOSAL_METHOD', 'METHOD', 'DISPOSAL_TYPE', 'TRANSACTION_TYPE', 'TYPE']) ??
        'Municipal Disposal';
      const zoningCode = pickStringAttr(attrs, ['ZONING', 'ZONING_CODE', 'DMS_ZONING']);
      const entry: LiveDisposalSummary = {
        suburb,
        id: objectId ? `disposal-${objectId}` : `disposal-${suburb.toLowerCase().replace(/\s+/g, '-')}-${idx + 1}`,
        method,
        zoningCode,
        erfNumber,
      };
      const list = bySuburb.get(suburb) ?? [];
      if (list.length < MAX_DISPOSALS_PER_SUBURB) {
        list.push(entry);
        bySuburb.set(suburb, list);
      }
    });
    return { ok: true, bySuburb, reason: null };
  } catch (err) {
    return {
      ok: false,
      bySuburb: new Map(),
      reason: err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'upstream_error',
    };
  }
}

async function fetchDevelopmentPipelineBySuburb(
  fetchImpl: typeof fetch,
): Promise<PipelineLayerOutcome> {
  try {
    const serviceUrl = await resolveCoctHubServiceUrl(
      'buildingPlans',
      COCT_AGOL_LAYERS.buildingPlans.serviceUrl,
      fetchImpl,
    );
    const layerBase = `${serviceUrl.replace(/\/0$/, '')}/0/query`;
    const queryUrl = `${layerBase}?where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=1000&f=json`;
    const res = await fetchImpl(queryUrl, { signal: AbortSignal.timeout(ARCGIS_TIMEOUT_MS) });
    if (!res.ok) {
      return { ok: false, countsBySuburb: new Map(), reason: `http_${res.status}` };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (json.error) {
      return {
        ok: false,
        countsBySuburb: new Map(),
        reason: `arcgis_error_${json.error.code ?? 'unknown'}`,
      };
    }
    const features = Array.isArray(json.features) ? json.features : [];
    const countsBySuburb = new Map<string, number>();
    for (const f of features) {
      const attrs = f.attributes ?? {};
      const suburb = normalizeSuburbKey(
        pickStringAttr(attrs, ['OFFICIAL_SUBURB', 'SUBURB', 'OFC_SBRB_NAME', 'SUBURB_NAME', 'ALLOTMENT_AREA']),
      );
      if (!suburb) continue;
      countsBySuburb.set(suburb, (countsBySuburb.get(suburb) ?? 0) + 1);
    }
    return { ok: true, countsBySuburb, reason: null };
  } catch (err) {
    return {
      ok: false,
      countsBySuburb: new Map(),
      reason: err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'upstream_error',
    };
  }
}

export interface AcquisitionRadarDependencies {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  getStressSnapshot?: () => Promise<SuburbStressSnapshot>;
}

async function loadLiveRadarBundle(
  deps: AcquisitionRadarDependencies,
): Promise<CachedRadarBundle> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();

  const [stressSnapshot, disposalsOutcome, pipelineOutcome] = await Promise.all([
    deps.getStressSnapshot
      ? deps.getStressSnapshot()
      : getSuburbStressSnapshot(
          {
            includeIndustrial: false,
            includeSuppressed: false,
            minSample: DEFAULT_MIN_SAMPLE_FLOOR,
            limit: 1000,
          },
          { fetchImpl, nowMs },
        ),
    fetchMunicipalDisposalsBySuburb(fetchImpl),
    fetchDevelopmentPipelineBySuburb(fetchImpl),
  ]);

  const valuationOk =
    stressSnapshot.provenance === 'live-arcgis-valuation-roll' && stressSnapshot.rows.length > 0;

  const sources: AcquisitionRadarSources = {
    valuationRoll: {
      status: valuationOk ? 'live' : 'unavailable',
      dataset: 'CoCT Open Data Portal — Valuations_Suburbs_for_2022_and_2025',
      reason: valuationOk ? null : (stressSnapshot.unavailableReason ?? 'upstream_unavailable'),
    },
    municipalDisposals: {
      status: disposalsOutcome.ok ? 'live' : 'unavailable',
      dataset: 'CoCT Open Data Portal — Property_Disposals_Jan_2025_to_June_2026',
      reason: disposalsOutcome.reason,
    },
    developmentPipeline: {
      status: pipelineOutcome.ok ? 'live' : 'unavailable',
      dataset: 'CoCT Open Data Portal — Building_Plan_Approvals_2014_to_2025',
      reason: pipelineOutcome.reason,
    },
    udzEligibility: {
      status: 'indicative',
      dataset: 'SARS Section 13quat UDZ Indicative Boundaries (Gazette No. 26860)',
    },
    substationCapacity: {
      status: 'unverified',
      dataset: 'CoCT Electricity Substations (Spare MVA Capacity)',
      reason: 'live_spare_mva_feed_unavailable',
    },
  };

  if (!valuationOk) {
    return {
      scored: [],
      dataStatus: 'upstream-unavailable',
      sources,
      unavailableReason: stressSnapshot.unavailableReason ?? 'valuation_roll_unavailable',
      expiresAtMs: 0,
    };
  }

  const allEnrichmentsOk = disposalsOutcome.ok && pipelineOutcome.ok;
  const dataStatus: AcquisitionRadarDataStatus = allEnrichmentsOk ? 'live' : 'partial';

  const provenanceParts = ['CoCT GV2022-GV2025'];
  if (pipelineOutcome.ok) provenanceParts.push('CoCT Building Plans');
  if (disposalsOutcome.ok) provenanceParts.push('CoCT Disposals');
  provenanceParts.push('Indicative UDZ');
  const baseProvenance = provenanceParts.join(' · ');

  const rawItems: Array<Omit<AcquisitionRadarItem, 'radarScore' | 'energizableStatus'>> = [];

  for (const row of stressSnapshot.rows) {
    // Enforce statistical guardrails defensively even if a custom snapshot was injected
    if (row.suppressed || row.industrialQuarantined || row.propertyCount < DEFAULT_MIN_SAMPLE_FLOOR) {
      continue;
    }

    const suburbKey = row.suburb.trim().toUpperCase();
    const disposals = disposalsOutcome.ok ? (disposalsOutcome.bySuburb.get(suburbKey) ?? []) : [];
    const pipelineCount = pipelineOutcome.ok ? (pipelineOutcome.countsBySuburb.get(suburbKey) ?? 0) : null;
    const udzEligible = isIndicativeUdzSuburb(suburbKey);

    if (disposals.length > 0) {
      for (const disposal of disposals) {
        const label = disposal.erfNumber
          ? `${suburbKey} — Erf ${disposal.erfNumber} (${disposal.method})`
          : `${suburbKey} — ${disposal.method} Opportunity`;
        rawItems.push({
          id: `radar-${disposal.id}`,
          suburb: suburbKey,
          label,
          zoningBand: disposal.zoningCode ?? 'Unverified',
          gvDeltaPct: row.gvDeltaPct,
          pipelineCases12m: pipelineCount,
          substationSpareMva: null,
          paperBulkHeadroomRatio: null,
          udzEligible,
          disposalActive: true,
          provenance: baseProvenance,
        });
      }
    } else {
      rawItems.push({
        id: `radar-suburb-${suburbKey.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        suburb: suburbKey,
        label: udzEligible ? `${suburbKey} UDZ Regeneration Precinct` : `${suburbKey} Valuation Growth Precinct`,
        zoningBand: 'Roll Benchmark',
        gvDeltaPct: row.gvDeltaPct,
        pipelineCases12m: pipelineCount,
        substationSpareMva: null,
        paperBulkHeadroomRatio: null,
        udzEligible,
        disposalActive: false,
        provenance: baseProvenance,
      });
    }
  }

  const scored = rawItems
    .map(scoreRadarItem)
    .sort((a, b) => {
      if (b.radarScore !== a.radarScore) return b.radarScore - a.radarScore;
      const gvDiff = (b.gvDeltaPct ?? -Infinity) - (a.gvDeltaPct ?? -Infinity);
      if (gvDiff !== 0) return gvDiff;
      return a.suburb.localeCompare(b.suburb);
    });

  return {
    scored,
    dataStatus,
    sources,
    unavailableReason: null,
    expiresAtMs: Date.now() + CACHE_TTL_MS,
  };
}

function shapeRadarResponse(
  bundle: CachedRadarBundle,
  options: { suburb?: string; authenticated: boolean; limit?: number },
): AcquisitionRadarResult {
  const suburbFilter = (options.suburb ?? '').trim().toUpperCase();
  const matched = suburbFilter
    ? bundle.scored.filter((i) => i.suburb.includes(suburbFilter))
    : bundle.scored;

  const retrievedAt = new Date().toISOString();

  if (!options.authenticated) {
    // Public zero-auth preview: strictly cap at top 3 hits per suburb and emit sanitized teasers
    const preview = applyPublicPreviewCap(matched, 3);
    return {
      items: preview.items,
      totalMatched: matched.length,
      truncatedForPublic: preview.truncatedForPublic,
      lockedCount: preview.lockedCount,
      lockedTeasers: preview.lockedTeasers,
      maxPerSuburb: 3,
      dataStatus: bundle.dataStatus,
      sources: bundle.sources,
      unavailableReason: bundle.unavailableReason,
      disclaimer: ACQUISITION_RADAR_DISCLAIMER,
      retrievedAt,
    };
  }

  const maxLimit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(200, Math.floor(options.limit))
      : 100;

  return {
    items: matched.slice(0, maxLimit),
    totalMatched: matched.length,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: null,
    dataStatus: bundle.dataStatus,
    sources: bundle.sources,
    unavailableReason: bundle.unavailableReason,
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt,
  };
}

export async function getAcquisitionRadar(
  options: {
    suburb?: string;
    authenticated: boolean;
    limit?: number;
  },
  deps: AcquisitionRadarDependencies = {},
): Promise<AcquisitionRadarResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const useCache = !deps.fetchImpl && !deps.getStressSnapshot;

  if (useCache && cachedBundle && cachedBundle.expiresAtMs > nowMs) {
    return shapeRadarResponse(cachedBundle, options);
  }

  if (useCache && inFlightBundle) {
    const shared = await inFlightBundle;
    return shapeRadarResponse(shared, options);
  }

  const task = loadLiveRadarBundle(deps).then((bundle) => {
    if (useCache && bundle.dataStatus !== 'upstream-unavailable') {
      cachedBundle = bundle;
    }
    return bundle;
  });

  if (useCache) {
    inFlightBundle = task;
    try {
      const resolved = await task;
      return shapeRadarResponse(resolved, options);
    } finally {
      inFlightBundle = null;
    }
  }

  const resolved = await task;
  return shapeRadarResponse(resolved, options);
}
