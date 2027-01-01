/**
 * ============================================================
 * FILE: src/services/planning/ClimateResilienceService.ts
 * PURPOSE:
 *   Multi-hazard climate resilience, CoCT Policy 21142 (MUSIP) SuDS
 *   trigger screening, preliminary detention pre-sizing, and
 *   water-resilience assessment engine for the City of Cape Town.
 *
 * RESPONSIBILITIES:
 *   - Evaluate live pluvial flood risk using CoCT AGOL flood lines,
 *     wetlands proximity, and parcel impervious-surface ratio
 *   - Evaluate live drought & water stress using CoCT suburb water
 *     billing, Sentinel-2 NDWI via /api/context/earth-observation,
 *     and aquifer proximity from riskService
 *   - Evaluate CoCT Policy 21142 (MUSIP) applicability (> 4,000 m²
 *     proposed impervious cover and greenfield-to-hardstand rules)
 *   - Compute advisory SuDS detention pre-sizing volume (m³) with
 *     explicit formula inputs and permanent PrEng statutory disclaimer
 *   - Build CoCT borehole registration checklist with Cape Flats
 *     Aquifer and shallow water-table cautions
 *   - Fail closed whenever upstream GIS or Sentinel-2 feeds error or
 *     return zero clear-sky pixels (never synthesize placeholder 30/50)
 *
 * ARCHITECTURE ROLE:
 *   Shared resilience intelligence service consumed by Express
 *   GET /api/planning/resilience/:id, EnvironmentTab drawer,
 *   ParcelPotentialService, and planning overlay loaders.
 *   Never imports server-only sentinelCogSampler.ts.
 *
 * KEY ELEMENTS:
 *   - ClimateResilienceService.assessParcelResilience(parcel, options)
 *   - evaluateMusipSuDS(params)
 *   - buildBoreholeRegistrationChecklist(suburb, elevationM, ...)
 *   - MUSIP_IMPERVIOUS_THRESHOLD_M2, MUSIP_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - @/types/planning
 *   - @/types/spatial (ErfRecord)
 *   - @/registry/gisEndpoints (COCT_AGOL_LAYERS)
 *   - @/services/riskService (evaluateFloodAndWaterTableRisk)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord with EPSG:4326 [lng, lat] coordinates and optional extent/zoning
 *   Output:
 *     ParcelClimateResilienceProfile with composite risk score, hazard factors,
 *     and enriched stormwaterWaterResilience screening payload
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced hardcoded pluvial_flood (30) and drought_water_stress (50)
 *     placeholders with live fail-closed CoCT AGOL + Sentinel-2 NDWI + aquifer
 *     scorers, MUSIP Policy 21142 SuDS trigger & detention pre-sizing, and CoCT
 *     borehole registration checklist.
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *
 * AI AGENT NOTES:
 *   - Validate all coordinates as EPSG:4326 [lng, lat] via DatasetAdapterService.validateCoordinates.
 *   - Never import sentinelCogSampler.ts here; request NDWI only via /api/context/earth-observation.
 *   - Never synthesize fallback placeholder scores when upstream feeds are unavailable.
 * ============================================================
 */

import {
  ParcelClimateResilienceProfile,
  HazardRiskFactor,
  PluvialFloodScreeningResult,
  DroughtWaterStressScreeningResult,
  MusipScreeningResult,
  MusipDetentionSizingInputs,
  BoreholeRegistrationChecklist,
  BoreholeChecklistItem,
  StormwaterWaterResilienceProfile,
} from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import { COCT_AGOL_LAYERS } from '@/registry/gisEndpoints';
import { evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import { DatasetAdapterService } from './DatasetAdapterService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { DROUGHT_WATER_STRESS_GUIDANCE } from './droughtGuidance';

export const MUSIP_IMPERVIOUS_THRESHOLD_M2 = 4000;
export const CAPE_TOWN_DESIGN_RAINFALL_DEPTH_MM = 55;
export const PRE_DEVELOPMENT_GREENFIELD_RUNOFF_C = 0.25;

export const MUSIP_STATUTORY_DISCLAIMER =
  'Advisory pre-sizing estimate only. MUSIP Policy 21142 screening flags and preliminary SuDS detention volumes do not replace a Stormwater Management Plan signed by a registered Professional Engineer (PrEng) or formal City of Cape Town approval.';

export interface ClimateResilienceAssessOptions {
  /** Proposed impervious surface ratio (0.0 to 1.0). */
  proposedImperviousRatio?: number;
  /** Existing impervious surface ratio (0.0 to 1.0) for greenfield-to-hardstand check. */
  existingImperviousRatio?: number;
  /** Cape Town design storm rainfall depth in mm (default 55 mm, 1:10yr 24h screening depth). */
  designRainfallDepthMm?: number;
  /** Optional base URL for /api/context/earth-observation (e.g., http://127.0.0.1:3000 on server). */
  earthObservationBaseUrl?: string;
  /** Optional fetch implementation for testing or custom transports. */
  fetchImpl?: typeof fetch;
  /** Optional per-request timeout in ms (default 3500ms). */
  timeoutMs?: number;
  /** Optional AbortSignal to cancel upstream queries. */
  signal?: AbortSignal;
  /** Disable live external ArcGIS / EO fetches (fail-closed offline/Tier-0 mode). */
  disableLiveExternalQueries?: boolean;
}

export interface MusipEvaluationParams {
  parcelAreaM2: number;
  proposedImperviousRatio: number;
  existingImperviousRatio?: number;
  designRainfallDepthMm?: number;
}

interface ArcGisCountOutcome {
  ok: boolean;
  count: number | null;
  error: string | null;
}

interface SuburbBillingOutcome {
  ok: boolean;
  trendDeltaPct: number | null;
  latestPeriod: string | null;
  error: string | null;
}

interface SentinelNdwiOutcome {
  ok: boolean;
  ndwi: number | null;
  clearSkyPixels: number | null;
  sceneDate: string | null;
  error: string | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function scoreToExposureRating(score: number): HazardRiskFactor['exposureRating'] {
  if (score >= 80) return 'Critical';
  if (score >= 60) return 'Severe';
  if (score >= 40) return 'Moderate';
  if (score >= 15) return 'Low';
  return 'None';
}

function extractParcelCoordinates(parcel: ErfRecord): [number, number] | null {
  const p = parcel as unknown as Record<string, unknown>;
  const center = parcel.center as unknown;

  let lng: number | undefined;
  let lat: number | undefined;

  if (Array.isArray(center) && center.length >= 2) {
    lng = Number(center[0]);
    lat = Number(center[1]);
  } else if (center && typeof center === 'object') {
    const c = center as { lng?: number; lon?: number; longitude?: number; lat?: number; latitude?: number };
    lng = c.lng ?? c.lon ?? c.longitude;
    lat = c.lat ?? c.latitude;
  }

  if (typeof lng !== 'number' || !Number.isFinite(lng)) {
    const rawLng = p.centroidLng ?? p.longitude ?? p.lng;
    if (typeof rawLng === 'number' && Number.isFinite(rawLng)) lng = rawLng;
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat)) {
    const rawLat = p.centroidLat ?? p.latitude ?? p.lat;
    if (typeof rawLat === 'number' && Number.isFinite(rawLat)) lat = rawLat;
  }

  if (typeof lng === 'number' && Number.isFinite(lng) && typeof lat === 'number' && Number.isFinite(lat)) {
    DatasetAdapterService.validateCoordinates([lng, lat]);
    return [lng, lat];
  }

  return null;
}

export function extractParcelAreaM2(parcel: ErfRecord): number {
  const p = parcel as unknown as Record<string, unknown>;
  const props = (p.properties as Record<string, unknown> | undefined) ?? {};
  const candidates = [
    parcel.areaSqm,
    p.extentM2,
    p.area_sqm,
    props['SHAPE.STArea()'],
    props.Shape__Area,
    props.SHAPE_Area,
    props.areaSqm,
    props.extentM2,
  ];
  for (const val of candidates) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

export function inferDefaultImperviousRatio(parcel: ErfRecord): {
  proposed: number;
  existing: number;
} {
  const zoning = String(parcel.zoning || parcel.zoningCategory || '').toUpperCase();
  if (/^(AG|OS|CO|RU|GR0)/.test(zoning) || zoning.includes('OPEN SPACE') || zoning.includes('AGRICULTUR')) {
    return { proposed: 0.55, existing: 0.1 };
  }
  if (/^(GI|LI|HI|MU|GB|LB)/.test(zoning) || zoning.includes('INDUSTRIAL') || zoning.includes('BUSINESS')) {
    return { proposed: 0.75, existing: 0.6 };
  }
  if (/^(GR[2-6])/.test(zoning)) {
    return { proposed: 0.65, existing: 0.45 };
  }
  return { proposed: 0.55, existing: 0.35 };
}

/**
 * Pure synchronous evaluator for CoCT Policy 21142 (MUSIP) SuDS applicability
 * and preliminary detention storage pre-sizing (m³).
 * Used both on the server/service and for instant zero-debounce slider updates in the UI.
 */
export function evaluateMusipSuDS(params: MusipEvaluationParams): MusipScreeningResult {
  const parcelAreaM2 = Number(params.parcelAreaM2);
  const proposedImperviousRatio = clamp(Number(params.proposedImperviousRatio), 0, 1);
  const existingImperviousRatio = clamp(
    params.existingImperviousRatio !== undefined ? Number(params.existingImperviousRatio) : 0.35,
    0,
    1,
  );
  const designRainfallDepthMm =
    typeof params.designRainfallDepthMm === 'number' &&
    Number.isFinite(params.designRainfallDepthMm) &&
    params.designRainfallDepthMm > 0
      ? params.designRainfallDepthMm
      : CAPE_TOWN_DESIGN_RAINFALL_DEPTH_MM;

  if (!Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    return {
      status: 'unavailable',
      musipTriggered: false,
      imperviousThresholdM2: MUSIP_IMPERVIOUS_THRESHOLD_M2,
      proposedImperviousAreaM2: null,
      isGreenfieldConversion: false,
      triggerReasons: [
        'Parcel area (m²) is unavailable; cannot evaluate MUSIP 4,000 m² threshold or detention volume.',
      ],
      detentionVolumeM3: null,
      formulaInputs: null,
      formulaSummary: 'Detention pre-sizing requires a valid positive parcel area (m²).',
      statutoryDisclaimer: MUSIP_STATUTORY_DISCLAIMER,
    };
  }

  const proposedImperviousAreaM2 = roundTo(parcelAreaM2 * proposedImperviousRatio, 1);
  const exceedsImperviousThreshold = proposedImperviousAreaM2 > MUSIP_IMPERVIOUS_THRESHOLD_M2;
  const isGreenfieldConversion =
    existingImperviousRatio <= 0.15 &&
    proposedImperviousRatio >= 0.35 &&
    parcelAreaM2 >= 1000;

  const musipTriggered = exceedsImperviousThreshold || isGreenfieldConversion;
  const triggerReasons: string[] = [];

  if (exceedsImperviousThreshold) {
    triggerReasons.push(
      `Proposed impervious area (${proposedImperviousAreaM2.toLocaleString('en-ZA')} m²) exceeds the CoCT Policy 21142 (MUSIP) 4,000 m² threshold.`,
    );
  }
  if (isGreenfieldConversion) {
    triggerReasons.push(
      `Greenfield-to-hardstand conversion detected (${Math.round(existingImperviousRatio * 100)}% to ${Math.round(proposedImperviousRatio * 100)}% imperviousness on ${Math.round(parcelAreaM2).toLocaleString('en-ZA')} m² site).`,
    );
  }
  if (!musipTriggered) {
    triggerReasons.push(
      `Proposed impervious area (${proposedImperviousAreaM2.toLocaleString('en-ZA')} m²) is within the 4,000 m² MUSIP threshold; standard CoCT Stormwater Management By-Law controls still apply.`,
    );
  }

  // CoCT Policy 21142 pre-development greenfield runoff coefficient target
  const preDevelopmentRunoffCoefficient = PRE_DEVELOPMENT_GREENFIELD_RUNOFF_C;
  const postDevelopmentRunoffCoefficient = roundTo(
    clamp(0.2 + proposedImperviousRatio * 0.7, 0.2, 0.9),
    3,
  );
  const deltaC = Math.max(0, postDevelopmentRunoffCoefficient - preDevelopmentRunoffCoefficient);
  const detentionVolumeM3 = roundTo(parcelAreaM2 * deltaC * (designRainfallDepthMm / 1000), 1);

  const formulaInputs: MusipDetentionSizingInputs = {
    parcelAreaM2: roundTo(parcelAreaM2, 1),
    existingImperviousRatio: roundTo(existingImperviousRatio, 3),
    proposedImperviousRatio: roundTo(proposedImperviousRatio, 3),
    preDevelopmentRunoffCoefficient,
    postDevelopmentRunoffCoefficient,
    designRainfallDepthMm,
  };

  const formulaSummary =
    `V = ${formulaInputs.parcelAreaM2.toLocaleString('en-ZA')} m² × (${postDevelopmentRunoffCoefficient.toFixed(2)} − ${preDevelopmentRunoffCoefficient.toFixed(2)}) × (${designRainfallDepthMm} mm / 1000) = ${detentionVolumeM3.toFixed(1)} m³`;

  return {
    status: 'available',
    musipTriggered,
    imperviousThresholdM2: MUSIP_IMPERVIOUS_THRESHOLD_M2,
    proposedImperviousAreaM2,
    isGreenfieldConversion,
    triggerReasons,
    detentionVolumeM3,
    formulaInputs,
    formulaSummary,
    statutoryDisclaimer: MUSIP_STATUTORY_DISCLAIMER,
  };
}

/**
 * Builds the structured CoCT borehole registration checklist using aquifer and
 * shallow water-table heuristics from src/services/riskService.ts.
 */
export function buildBoreholeRegistrationChecklist(
  suburb: string,
  elevationM?: number | null,
  floodHazardArea?: boolean | null,
  coords?: [number, number] | null,
): BoreholeRegistrationChecklist {
  const risk = evaluateFloodAndWaterTableRisk(suburb, elevationM ?? null, floodHazardArea ?? null, coords ?? null);
  const inCapeFlatsAquiferZone =
    /cape flats aquifer/i.test(risk.catchmentName) || risk.isLowLyingCatchment;
  const inShallowWaterTableZone =
    risk.waterTableDepthEstimate === '< 1.5m (Shallow)' ||
    (risk.waterTableDepthM !== null && risk.waterTableDepthM < 1.5);

  const waterTableCaution =
    inCapeFlatsAquiferZone || inShallowWaterTableZone
      ? `Shallow groundwater / Cape Flats Aquifer zone detected (${risk.catchmentName}, est. ${risk.waterTableDepthEstimate}). Avoid aquifer contamination, verify seasonal water-table rise before excavation or infiltration SuDS, and confirm CoCT abstraction rules before drilling.`
      : null;

  const items: BoreholeChecklistItem[] = [
    {
      id: 'municipal_registration',
      title: 'CoCT Municipal Borehole Registration',
      requirement:
        'Register any new or existing borehole or wellpoint with the City of Cape Town Water & Sanitation Directorate prior to abstraction.',
      mandatory: true,
    },
    {
      id: 'property_signage',
      title: 'Visible Street-Facing Signage',
      requirement:
        'Display a compliant non-potable borehole / wellpoint notice board clearly visible from the public street boundary.',
      mandatory: true,
    },
    {
      id: 'abstraction_metering',
      title: 'Flow Metering & Usage Logging',
      requirement:
        'Install a dedicated flow meter on the borehole abstraction line and maintain monthly abstraction logs for municipal inspection.',
      mandatory: true,
    },
    {
      id: 'dual_plumbing_separation',
      title: 'Non-Potable Dual-Plumbing Separation',
      requirement:
        'Maintain complete physical separation between borehole supply and municipal potable reticulation with approved backflow prevention.',
      mandatory: true,
    },
  ];

  return {
    inCapeFlatsAquiferZone,
    inShallowWaterTableZone,
    aquiferCatchmentName: risk.catchmentName,
    waterTableDepthEstimate: risk.waterTableDepthEstimate,
    waterTableCaution,
    items,
  };
}

function buildAbortSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return externalSignal;
}

async function queryArcGisSpatialCount(
  layerUrl: string,
  coords: [number, number],
  distanceMeters: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<ArcGisCountOutcome> {
  const [lng, lat] = coords;
  const params = new URLSearchParams({
    f: 'json',
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(distanceMeters),
    units: 'esriSRUnit_Meter',
    returnCountOnly: 'true',
  });
  const url = `${layerUrl}/query?${params.toString()}`;

  try {
    const res = await fetchImpl(url, { signal: buildAbortSignal(timeoutMs, externalSignal) });
    if (!res.ok) {
      return { ok: false, count: null, error: `HTTP ${res.status}` };
    }
    const payload = (await res.json()) as { count?: unknown; error?: { message?: string } } | null;
    if (!payload || payload.error) {
      return {
        ok: false,
        count: null,
        error: payload?.error?.message || 'ArcGIS query error',
      };
    }
    if (typeof payload.count !== 'number' || !Number.isFinite(payload.count)) {
      return { ok: false, count: null, error: 'Missing numeric count in ArcGIS response' };
    }
    return { ok: true, count: Math.max(0, Math.round(payload.count)), error: null };
  } catch (err) {
    return {
      ok: false,
      count: null,
      error: err instanceof Error ? err.message : 'ArcGIS request failed',
    };
  }
}

function extractNumericAttribute(attrs: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    for (const [attrKey, value] of Object.entries(attrs)) {
      if (attrKey.toUpperCase() === key && typeof value === 'number' && Number.isFinite(value)) {
        return value;
      }
      if (attrKey.toUpperCase() === key && typeof value === 'string') {
        const parsed = Number(value.replace(/,/g, '').trim());
        if (Number.isFinite(parsed)) return parsed;
      }
    }
  }
  return null;
}

function extractStringAttribute(attrs: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    for (const [attrKey, value] of Object.entries(attrs)) {
      if (attrKey.toUpperCase() === key && value !== null && value !== undefined) {
        const str = String(value).trim();
        if (str.length > 0) return str;
      }
    }
  }
  return null;
}

async function querySuburbWaterBilling(
  suburb: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<SuburbBillingOutcome> {
  const trimmed = suburb.trim();
  if (!trimmed) {
    return { ok: false, trendDeltaPct: null, latestPeriod: null, error: 'Suburb name missing' };
  }

  const escaped = trimmed.replace(/'/g, "''");
  const where = `UPPER(SUBURB) = UPPER('${escaped}')`;
  const params = new URLSearchParams({
    f: 'json',
    where,
    outFields: '*',
    returnGeometry: 'false',
    resultRecordCount: '120',
  });
  const url = `${COCT_AGOL_LAYERS.suburbWaterBilling.url}/query?${params.toString()}`;

  try {
    const res = await fetchImpl(url, { signal: buildAbortSignal(timeoutMs, externalSignal) });
    if (!res.ok) {
      return { ok: false, trendDeltaPct: null, latestPeriod: null, error: `HTTP ${res.status}` };
    }
    const payload = (await res.json()) as {
      features?: Array<{ attributes?: Record<string, unknown> }>;
      error?: { message?: string };
    } | null;

    if (!payload || payload.error) {
      return {
        ok: false,
        trendDeltaPct: null,
        latestPeriod: null,
        error: payload?.error?.message || 'ArcGIS water billing query error',
      };
    }

    const features = Array.isArray(payload.features) ? payload.features : [];
    if (features.length === 0) {
      return {
        ok: false,
        trendDeltaPct: null,
        latestPeriod: null,
        error: `No suburb water billing records returned for ${trimmed}`,
      };
    }

    const volumeKeys = [
      'CONSUMPTION_KL',
      'WATER_KL',
      'VOLUME_KL',
      'CONSUMPTION',
      'BILLED_KL',
      'BILLED_AMOUNT',
      'AMOUNT_ZAR',
      'AMOUNT',
      'VALUE',
    ];
    const periodKeys = ['BILLING_PERIOD', 'PERIOD', 'YEAR_MONTH', 'MONTH', 'DATE'];

    const series = features
      .map((f) => {
        const attrs = f.attributes ?? {};
        const value = extractNumericAttribute(attrs, volumeKeys);
        const period = extractStringAttribute(attrs, periodKeys);
        return value !== null ? { period, value } : null;
      })
      .filter((item): item is { period: string | null; value: number } => item !== null);

    if (series.length === 0) {
      return {
        ok: false,
        trendDeltaPct: null,
        latestPeriod: null,
        error: 'Suburb water billing records contained no numeric consumption values',
      };
    }

    series.sort((a, b) => (a.period ?? '').localeCompare(b.period ?? ''));
    const latestPeriod = series[series.length - 1]?.period ?? null;

    let trendDeltaPct = 0;
    if (series.length >= 2) {
      const splitIdx = Math.max(1, Math.floor(series.length / 2));
      const priorSlice = series.slice(0, splitIdx);
      const recentSlice = series.slice(splitIdx);
      const priorMean = priorSlice.reduce((sum, p) => sum + p.value, 0) / priorSlice.length;
      const recentMean = recentSlice.reduce((sum, p) => sum + p.value, 0) / recentSlice.length;
      if (priorMean > 0) {
        trendDeltaPct = roundTo(((recentMean - priorMean) / priorMean) * 100, 1);
      }
    }

    return {
      ok: true,
      trendDeltaPct,
      latestPeriod,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      trendDeltaPct: null,
      latestPeriod: null,
      error: err instanceof Error ? err.message : 'Suburb water billing request failed',
    };
  }
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

async function querySentinelNdwiViaApi(
  coords: [number, number],
  earthObservationBaseUrl: string | undefined,
  fetchImpl: typeof fetch,
  hasCustomFetch: boolean,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<SentinelNdwiOutcome> {
  const [lng, lat] = coords;
  const isBrowser = typeof window !== 'undefined' && typeof window.location !== 'undefined';

  if (!isBrowser && !earthObservationBaseUrl && !hasCustomFetch) {
    return {
      ok: false,
      ndwi: null,
      clearSkyPixels: null,
      sceneDate: null,
      error: 'Sentinel-2 /api/context/earth-observation endpoint is not configured for offline execution.',
    };
  }

  const normalizedBase = earthObservationBaseUrl ? stripTrailingSlashes(earthObservationBaseUrl) : '';
  const url = `${normalizedBase}/api/context/earth-observation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`;

  try {
    const res = await fetchImpl(url, { signal: buildAbortSignal(timeoutMs, externalSignal) });
    if (!res.ok) {
      return {
        ok: false,
        ndwi: null,
        clearSkyPixels: null,
        sceneDate: null,
        error: `Sentinel-2 earth-observation endpoint returned HTTP ${res.status}`,
      };
    }

    const raw = (await res.json()) as Record<string, unknown> | null;
    if (!raw || raw.status === 'unavailable' || raw.state === 'UNAVAILABLE') {
      return {
        ok: false,
        ndwi: null,
        clearSkyPixels: null,
        sceneDate: null,
        error:
          typeof raw?.message === 'string' && raw.message.trim().length > 0
            ? raw.message
            : 'Sentinel-2 Earth Observation data unavailable',
      };
    }

    const data =
      raw.data && typeof raw.data === 'object'
        ? (raw.data as Record<string, unknown>)
        : raw;

    const clearSkyRaw = data.clearSkyPixels ?? data.validPixels;
    const clearSkyPixels =
      typeof clearSkyRaw === 'number' && Number.isFinite(clearSkyRaw) ? clearSkyRaw : null;

    if (clearSkyPixels !== null && clearSkyPixels <= 0) {
      return {
        ok: false,
        ndwi: null,
        clearSkyPixels: 0,
        sceneDate: typeof data.acquisitionDate === 'string' ? data.acquisitionDate : null,
        error: 'Sentinel-2 pixels are cloud-masked (0 clear-sky pixels).',
      };
    }

    const rawNdwi = data.ndwi;
    let ndwiValue: number | null = null;
    if (typeof rawNdwi === 'number' && Number.isFinite(rawNdwi)) {
      ndwiValue = rawNdwi;
    } else if (rawNdwi && typeof rawNdwi === 'object') {
      const mean = (rawNdwi as Record<string, unknown>).mean;
      if (typeof mean === 'number' && Number.isFinite(mean)) {
        ndwiValue = mean;
      }
    }

    if (ndwiValue === null || data.indexComputed === false) {
      return {
        ok: false,
        ndwi: null,
        clearSkyPixels,
        sceneDate: typeof data.acquisitionDate === 'string' ? data.acquisitionDate : null,
        error: 'Measured Sentinel-2 NDWI pixels unavailable for this parcel.',
      };
    }

    return {
      ok: true,
      ndwi: roundTo(clamp(ndwiValue, -1, 1), 4),
      clearSkyPixels,
      sceneDate: typeof data.acquisitionDate === 'string' ? data.acquisitionDate : null,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      ndwi: null,
      clearSkyPixels: null,
      sceneDate: null,
      error: err instanceof Error ? err.message : 'Sentinel-2 NDWI request failed',
    };
  }
}

/**
 * Deterministic baseline drought & water-stress regulatory guidance re-exported
 * from `./droughtGuidance` for backward compatibility. Live parcel assessments
 * in `ClimateResilienceService.assessParcelResilience` use live CoCT suburb
 * water billing + Sentinel-2 NDWI screening and fail closed.
 */
export { DROUGHT_WATER_STRESS_GUIDANCE };

export class ClimateResilienceService {
  /**
   * Conducts a multi-hazard climate and water-resilience assessment for a specific parcel.
   */
  public static async assessParcelResilience(
    parcel: ErfRecord,
    options: ClimateResilienceAssessOptions = {},
  ): Promise<ParcelClimateResilienceProfile> {
    const coords = extractParcelCoordinates(parcel);

    const erfNumber = String(parcel.erfNumber || parcel.id);
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';
    const parcelAreaM2 = extractParcelAreaM2(parcel);
    const inferredRatios = inferDefaultImperviousRatio(parcel);
    const proposedImperviousRatio = clamp(
      options.proposedImperviousRatio ?? inferredRatios.proposed,
      0,
      1,
    );
    const existingImperviousRatio = clamp(
      options.existingImperviousRatio ?? inferredRatios.existing,
      0,
      1,
    );

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const hasCustomFetch = Boolean(options.fetchImpl);
    const timeoutMs = options.timeoutMs ?? 3500;
    const parcelAny = parcel as unknown as Record<string, unknown>;
    const elevationM = typeof parcelAny.elevationM === 'number' ? parcelAny.elevationM : null;
    const floodHazardFlag = Boolean(parcelAny.floodHazardArea);

    const missingCoordsArcGis: ArcGisCountOutcome = {
      ok: false,
      count: null,
      error: 'Parcel coordinates unavailable',
    };
    const missingCoordsSentinel: SentinelNdwiOutcome = {
      ok: false,
      ndwi: null,
      clearSkyPixels: null,
      sceneDate: null,
      error: 'Parcel coordinates unavailable',
    };

    const disableLiveExternalQueries = Boolean(options.disableLiveExternalQueries);
    const disabledArcGis: ArcGisCountOutcome = {
      ok: false,
      count: null,
      error: 'Live external ArcGIS queries disabled for offline/Tier-0 evaluation.',
    };
    const disabledBilling: SuburbBillingOutcome = {
      ok: false,
      trendDeltaPct: null,
      latestPeriod: null,
      error: 'Live external suburb water billing queries disabled for offline/Tier-0 evaluation.',
    };
    const disabledSentinel: SentinelNdwiOutcome = {
      ok: false,
      ndwi: null,
      clearSkyPixels: null,
      sceneDate: null,
      error: 'Live Sentinel-2 NDWI queries disabled for offline/Tier-0 evaluation.',
    };

    // Execute statutory EnvironmentalHazardService + live geospatial, billing, and Sentinel-2 NDWI queries concurrently (fail-closed)
    const [hazardAssessment, floodLineOutcome, wetlandOutcome, billingOutcome, sentinelNdwiOutcome] =
      await Promise.all([
        EnvironmentalHazardService.evaluateCoordinateAsync(coords),
        disableLiveExternalQueries
          ? Promise.resolve(disabledArcGis)
          : coords
            ? queryArcGisSpatialCount(
                COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url,
                coords,
                25,
                fetchImpl,
                timeoutMs,
                options.signal,
              )
            : Promise.resolve(missingCoordsArcGis),
        disableLiveExternalQueries
          ? Promise.resolve(disabledArcGis)
          : coords
            ? queryArcGisSpatialCount(
                COCT_AGOL_LAYERS.wetlands.url,
                coords,
                100,
                fetchImpl,
                timeoutMs,
                options.signal,
              )
            : Promise.resolve(missingCoordsArcGis),
        disableLiveExternalQueries
          ? Promise.resolve(disabledBilling)
          : querySuburbWaterBilling(suburb, fetchImpl, timeoutMs, options.signal),
        disableLiveExternalQueries
          ? Promise.resolve(disabledSentinel)
          : coords
            ? querySentinelNdwiViaApi(
                coords,
                options.earthObservationBaseUrl,
                fetchImpl,
                hasCustomFetch,
                timeoutMs,
                options.signal,
              )
            : Promise.resolve(missingCoordsSentinel),
      ]);

    const boreholeChecklist = buildBoreholeRegistrationChecklist(
      suburb,
      elevationM,
      floodHazardFlag || (floodLineOutcome.ok && (floodLineOutcome.count ?? 0) > 0),
      coords,
    );

    const musip = evaluateMusipSuDS({
      parcelAreaM2,
      proposedImperviousRatio,
      existingImperviousRatio,
      designRainfallDepthMm: options.designRainfallDepthMm,
    });

    // Build live Pluvial Flood screening result (fail-closed)
    const pluvialFlood = this.buildPluvialFloodScreening(
      floodLineOutcome,
      wetlandOutcome,
      proposedImperviousRatio,
    );

    // Build live Drought & Water Stress screening result (fail-closed)
    const droughtWaterStress = this.buildDroughtWaterStressScreening(
      billingOutcome,
      sentinelNdwiOutcome,
      boreholeChecklist,
    );

    const riverineHazards = hazardAssessment.allHazards.filter((h) => h.category === 'RIVERINE_FLOOD');
    const coastalHazards = hazardAssessment.allHazards.filter(
      (h) => h.category === 'COASTAL_SETBACK' || h.category === 'HIGH_WATER_MARK'
    );
    const primaryRiverine = riverineHazards[0] ?? null;
    const primaryCoastal = coastalHazards[0] ?? null;

    const hazards: HazardRiskFactor[] = [];

    // 1. Riverine Catchment Flood Hazard (1:50 / 1:100 floodlines via EnvironmentalHazardService)
    if (hazardAssessment.verdict === 'HAZARD_INTERSECTS' && primaryRiverine) {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Critical',
        vulnerabilityScore: 95,
        bufferDistanceM: 0,
        returnPeriodYears: primaryRiverine.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `${primaryRiverine.watercourseOrReach}: ${primaryRiverine.citation.statute} (${primaryRiverine.citation.section}).`,
        mitigationRequirement:
          'Mandatory registered civil engineering floodline certification, minimum 500mm finished floor freeboard, and stormwater attenuation controls required prior to plan approval.',
        dataStatus: 'available',
      });
    } else if (hazardAssessment.verdict === 'BUFFER_PROXIMITY' && primaryRiverine) {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Severe',
        vulnerabilityScore: 75,
        bufferDistanceM: primaryRiverine.distanceMeters,
        returnPeriodYears: primaryRiverine.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `Within ${primaryRiverine.distanceMeters}m metric buffer of ${primaryRiverine.watercourseOrReach} (${primaryRiverine.citation.statute}).`,
        mitigationRequirement:
          'Finished floor levels must be elevated with verified freeboard; permeable paving and stormwater attenuation required under CoCT Policy 21142.',
        dataStatus: 'available',
      });
    } else if (hazardAssessment.verdict === 'UNKNOWN') {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Moderate',
        vulnerabilityScore: 60,
        returnPeriodYears: 100,
        regulatoryConstraintNote:
          'Statutory riverine floodline screening unverified (missing coordinates or spatial database unavailable). Manual civil engineering verification required.',
        mitigationRequirement:
          'Verify parcel coordinates and obtain a registered civil engineering floodline determination before development.',
        dataStatus: 'unavailable',
      });
    } else {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Low',
        vulnerabilityScore: 25,
        bufferDistanceM:
          hazardAssessment.nearestDistanceMeters >= 0 ? hazardAssessment.nearestDistanceMeters : undefined,
        returnPeriodYears: 100,
        regulatoryConstraintNote:
          'No mapped 1:50/1:100-year riverine floodline intersection in named CoCT/DWS dataset; unmapped micro-catchments may still apply.',
        mitigationRequirement:
          'Confirm localized overland stormwater paths and maintain minimum freeboard above finished road level.',
        dataStatus: 'available',
      });
    }

    // 2. Pluvial Stormwater Inundation (Live CoCT Flood Lines + Wetlands + Impervious Ratio)
    if (pluvialFlood.status === 'unavailable' || pluvialFlood.score === null) {
      hazards.push({
        hazard: 'pluvial_flood',
        exposureRating: 'None',
        vulnerabilityScore: 0,
        returnPeriodYears: 50,
        regulatoryConstraintNote:
          'Live CoCT flood-line and wetland layers are unavailable; no synthetic pluvial flood score was substituted.',
        mitigationRequirement:
          'Retry live CoCT GIS screening or confirm 1:50 / 1:100-year stormwater floodlines with a registered PrEng.',
        dataStatus: 'unavailable',
        unavailableReason: pluvialFlood.unavailableReason,
        dataSources: pluvialFlood.sources,
      });
    } else {
      const pluvialRating = scoreToExposureRating(pluvialFlood.score);
      hazards.push({
        hazard: 'pluvial_flood',
        exposureRating: pluvialRating,
        vulnerabilityScore: pluvialFlood.score,
        returnPeriodYears: 50,
        regulatoryConstraintNote: musip.musipTriggered
          ? 'CoCT Policy 21142 (MUSIP) SuDS stormwater attenuation triggered; PrEng Stormwater Management Plan required.'
          : 'CoCT Stormwater Management By-Law (2005) and MUSIP pre-screening controls apply.',
        mitigationRequirement: pluvialFlood.nearWetland
          ? 'Wetland buffer within 100m: incorporate vegetated bioswales, permeable surfacing, and NWA watercourse setback verification.'
          : 'Incorporate on-site SuDS detention storage, permeable paving, and overland runoff routing.',
        dataStatus: pluvialFlood.status,
        unavailableReason: pluvialFlood.unavailableReason,
        dataSources: pluvialFlood.sources,
      });
    }

    // 3. Coastal Storm Surge & Setback Exposure (via EnvironmentalHazardService)
    if (hazardAssessment.verdict === 'HAZARD_INTERSECTS' && primaryCoastal) {
      const isAcute25Yr = primaryCoastal.hazardType === 'coastal_setback_25yr';
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: isAcute25Yr ? 'Critical' : 'Severe',
        vulnerabilityScore: isAcute25Yr ? 95 : 85,
        bufferDistanceM: 0,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `${primaryCoastal.watercourseOrReach}: ${primaryCoastal.citation.statute} (${primaryCoastal.citation.section}).`,
        mitigationRequirement: isAcute25Yr
          ? 'Permanent building footprint expansion seaward of the 25-year coastal risk line is prohibited under CoCT Coastal Management By-Law 2020.'
          : 'Coastal protection engineering assessment and NEM:ICMA Section 15 / NEMA environmental authorization required prior to development.',
        dataStatus: 'available',
      });
    } else if (hazardAssessment.verdict === 'BUFFER_PROXIMITY' && primaryCoastal) {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Severe',
        vulnerabilityScore: 75,
        bufferDistanceM: primaryCoastal.distanceMeters,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `Within ${primaryCoastal.distanceMeters}m metric buffer of ${primaryCoastal.watercourseOrReach} (${primaryCoastal.citation.statute}).`,
        mitigationRequirement:
          'Verify coastal setback line alignment, wave run-up freeboard, and marine corrosion structural specifications.',
        dataStatus: 'available',
      });
    } else if (hazardAssessment.verdict === 'UNKNOWN') {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Moderate',
        vulnerabilityScore: 55,
        regulatoryConstraintNote:
          'Coastal setback screening unverified (missing coordinates or spatial database unavailable). Manual CoCT coastal line verification required.',
        mitigationRequirement:
          'Verify parcel position relative to promulgated CoCT Coastal Risk Lines and High-Water Mark before design.',
        dataStatus: 'unavailable',
      });
    } else {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Low',
        vulnerabilityScore: 10,
        regulatoryConstraintNote:
          'No mapped coastal setback or 100m High-Water Mark buffer intersection in named CoCT/WCG dataset; site-specific coastal verification applies near shorelines.',
        mitigationRequirement:
          'Standard municipal coastal setback compliance; verify local storm surge exposure if near tidal waters.',
        dataStatus: 'available',
      });
    }

    // 4. Wildfire & Wildland-Urban Interface (WUI)
    const isMountainEdge = suburb.toLowerCase().includes('constantia') || suburb.toLowerCase().includes('camps bay');
    hazards.push({
      hazard: 'wildland_fire_wui',
      exposureRating: isMountainEdge ? 'Severe' : 'Low',
      vulnerabilityScore: isMountainEdge ? 80 : 20,
      bufferDistanceM: isMountainEdge ? 20 : 1200,
      regulatoryConstraintNote: isMountainEdge ? 'Located within CoCT High Fire Hazard Interface Zone.' : 'Urban low-risk vegetation envelope.',
      mitigationRequirement: isMountainEdge ? 'Maintain 10m defensible brush clearing buffer and non-combustible roofing.' : 'Standard municipal fire safety compliance.',
      dataStatus: 'available',
    });

    // 5. Urban Heat Island & Microclimate Stress
    hazards.push({
      hazard: 'urban_heat_island',
      exposureRating: 'Moderate',
      vulnerabilityScore: 45,
      regulatoryConstraintNote: 'CoCT Climate Change Strategy (2021) Urban Greening Directive.',
      mitigationRequirement: 'Mandatory minimum 1 indigenous shade tree per 150m² unbuilt site area.',
      dataStatus: 'available',
    });

    // 6. Drought & Bulk Water Stress (Live Suburb Water Billing + Sentinel-2 NDWI + Aquifer Proximity)
    if (droughtWaterStress.status === 'unavailable' || droughtWaterStress.score === null) {
      hazards.push({
        hazard: 'drought_water_stress',
        exposureRating: 'None',
        vulnerabilityScore: 0,
        regulatoryConstraintNote:
          'Live CoCT suburb water billing and Sentinel-2 NDWI feeds are unavailable; no synthetic drought score was substituted.',
        mitigationRequirement:
          'Retry live screening and follow CoCT Water By-Law borehole registration and dual-plumbing separation requirements.',
        dataStatus: 'unavailable',
        unavailableReason: droughtWaterStress.unavailableReason,
        dataSources: droughtWaterStress.sources,
      });
    } else {
      const droughtRating = scoreToExposureRating(droughtWaterStress.score);
      hazards.push({
        hazard: 'drought_water_stress',
        exposureRating: droughtRating,
        vulnerabilityScore: droughtWaterStress.score,
        regulatoryConstraintNote: boreholeChecklist.inCapeFlatsAquiferZone
          ? `CoCT Water Strategy Resilience Framework — ${boreholeChecklist.aquiferCatchmentName} groundwater sensitivity.`
          : 'CoCT Water Strategy Resilience Framework and Water By-Law demand management.',
        mitigationRequirement:
          'Install low-flow fixtures, maintain non-potable dual-plumbing separation, and complete CoCT borehole registration if abstracting groundwater.',
        dataStatus: droughtWaterStress.status,
        unavailableReason: droughtWaterStress.unavailableReason,
        dataSources: droughtWaterStress.sources,
      });
    }

    // Compute Composite Score (0-100, where 100 is critical risk).
    // Severe or Critical statutory flood/coastal intersections escalate the composite
    // score via peak-weighted blending so High Risk (55+) and Critical Exposure (75+)
    // trigger accurately rather than being diluted below 50 by non-water hazards.
    const avgScore = Math.round(hazards.reduce((acc, h) => acc + h.vulnerabilityScore, 0) / hazards.length);
    const maxHazardScore = Math.max(...hazards.map((h) => h.vulnerabilityScore));
    const hasCriticalWaterHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' || h.hazard === 'coastal_storm_surge') &&
        h.exposureRating === 'Critical'
    );
    const hasSevereWaterHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' || h.hazard === 'coastal_storm_surge') &&
        h.exposureRating === 'Severe'
    );

    let compositeScore = avgScore;
    if (hasCriticalWaterHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.35 + maxHazardScore * 0.65), 75));
    } else if (hasSevereWaterHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.45 + maxHazardScore * 0.55), 58));
    }

    let resilienceRating: 'Resilient' | 'Moderate Risk' | 'High Risk' | 'Critical Exposure' = 'Resilient';
    if (compositeScore >= 75) resilienceRating = 'Critical Exposure';
    else if (compositeScore >= 55) resilienceRating = 'High Risk';
    else if (compositeScore >= 35) resilienceRating = 'Moderate Risk';

    const emergencyEvacuationRouteAccess =
      compositeScore >= 75 ? 'Vulnerable' : compositeScore >= 55 ? 'Constrained' : 'Optimal';

    const stormwaterWaterResilience: StormwaterWaterResilienceProfile = {
      pluvialFlood,
      droughtWaterStress,
      musip,
      boreholeChecklist,
      statutoryDisclaimer: MUSIP_STATUTORY_DISCLAIMER,
    };

    return {
      id: `clim-${Date.now()}`,
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber,
      suburb,
      coordinates: coords ?? [0, 0],
      compositeClimateRiskScore: compositeScore,
      resilienceRating,
      hazards,
      emergencyEvacuationRouteAccess,
      evaluatedAt: new Date().toISOString(),
      sourceDatasetVersions: {
        flood_risk: 'CoCT-Catchment-2024.1',
        environmental_hazards:
          hazardAssessment.datasetProvenance?.datasetVersion ?? 'CoCT-EnvironmentalHazards-Seed-2024.1',
        fire_index: 'CoCT-FireRisk-2024.1',
        climate_strategy: 'CoCT-MSDF-2023.2',
        coct_flood_lines: COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url,
        coct_wetlands: COCT_AGOL_LAYERS.wetlands.url,
        coct_water_billing: COCT_AGOL_LAYERS.suburbWaterBilling.url,
        sentinel_ndwi: '/api/context/earth-observation',
      },
      stormwaterWaterResilience,
    };
  }

  private static buildPluvialFloodScreening(
    floodLineOutcome: ArcGisCountOutcome,
    wetlandOutcome: ArcGisCountOutcome,
    imperviousRatio: number,
  ): PluvialFloodScreeningResult {
    const sources: string[] = [];
    const errors: string[] = [];

    if (floodLineOutcome.ok) {
      sources.push('CoCT Flood Lines & Risk Areas');
    } else if (floodLineOutcome.error) {
      errors.push(`Flood lines unavailable (${floodLineOutcome.error})`);
    }

    if (wetlandOutcome.ok) {
      sources.push('CoCT Wetlands');
    } else if (wetlandOutcome.error) {
      errors.push(`Wetlands layer unavailable (${wetlandOutcome.error})`);
    }

    if (!floodLineOutcome.ok && !wetlandOutcome.ok) {
      return {
        status: 'unavailable',
        score: null,
        exposureRating: 'Unavailable',
        intersectsFloodLine: null,
        floodZoneCount: null,
        nearWetland: null,
        wetlandCount: null,
        imperviousRatio: roundTo(imperviousRatio, 3),
        unavailableReason: errors.join('; ') || 'Live CoCT flood-line and wetland endpoints unavailable.',
        sources: [],
      };
    }

    const floodZoneCount = floodLineOutcome.ok ? (floodLineOutcome.count ?? 0) : null;
    const wetlandCount = wetlandOutcome.ok ? (wetlandOutcome.count ?? 0) : null;
    const intersectsFloodLine = floodZoneCount !== null ? floodZoneCount > 0 : null;
    const nearWetland = wetlandCount !== null ? wetlandCount > 0 : null;

    let rawScore = Math.round(imperviousRatio * 28);
    if (floodZoneCount !== null) {
      rawScore += floodZoneCount > 0 ? Math.min(55, 42 + floodZoneCount * 5) : 6;
    }
    if (wetlandCount !== null) {
      rawScore += wetlandCount > 0 ? Math.min(28, 18 + wetlandCount * 4) : 2;
    }

    const score = clamp(Math.round(rawScore), 0, 100);
    const status = floodLineOutcome.ok && wetlandOutcome.ok ? 'available' : 'partial';

    return {
      status,
      score,
      exposureRating: scoreToExposureRating(score),
      intersectsFloodLine,
      floodZoneCount,
      nearWetland,
      wetlandCount,
      imperviousRatio: roundTo(imperviousRatio, 3),
      unavailableReason: errors.length > 0 ? errors.join('; ') : null,
      sources,
    };
  }

  private static buildDroughtWaterStressScreening(
    billingOutcome: SuburbBillingOutcome,
    sentinelOutcome: SentinelNdwiOutcome,
    boreholeChecklist: BoreholeRegistrationChecklist,
  ): DroughtWaterStressScreeningResult {
    const sources: string[] = [];
    const errors: string[] = [];

    if (billingOutcome.ok) {
      sources.push('CoCT Suburb Water Billing');
    } else if (billingOutcome.error) {
      errors.push(`Water billing unavailable (${billingOutcome.error})`);
    }

    if (sentinelOutcome.ok) {
      sources.push('Sentinel-2 NDWI');
    } else if (sentinelOutcome.error) {
      errors.push(`Sentinel-2 NDWI unavailable (${sentinelOutcome.error})`);
    }

    if (!billingOutcome.ok && !sentinelOutcome.ok) {
      return {
        status: 'unavailable',
        score: null,
        exposureRating: 'Unavailable',
        suburbWaterBillingStatus: 'unavailable',
        billingTrendDeltaPct: null,
        latestBillingPeriod: null,
        sentinelNdwi: null,
        sentinelClearSkyPixels: sentinelOutcome.clearSkyPixels,
        sentinelSceneDate: sentinelOutcome.sceneDate,
        aquiferCatchmentName: boreholeChecklist.aquiferCatchmentName,
        inCapeFlatsAquiferZone: boreholeChecklist.inCapeFlatsAquiferZone,
        waterTableDepthEstimate: boreholeChecklist.waterTableDepthEstimate,
        unavailableReason: errors.join('; ') || 'Live water billing and Sentinel-2 NDWI feeds unavailable.',
        sources: [],
      };
    }

    const aquiferComponent = boreholeChecklist.inCapeFlatsAquiferZone ? 12 : 6;
    let ndwiComponent: number | null = null;
    if (sentinelOutcome.ok && sentinelOutcome.ndwi !== null) {
      // Lower/negative NDWI indicates drier surfaces and higher moisture stress.
      ndwiComponent = clamp(Math.round((0.25 - sentinelOutcome.ndwi) * 75), 8, 62);
    }

    let billingComponent: number | null = null;
    if (billingOutcome.ok && billingOutcome.trendDeltaPct !== null) {
      // Rising suburb water consumption trend increases bulk water stress.
      billingComponent = clamp(Math.round(18 + billingOutcome.trendDeltaPct * 0.6), 4, 34);
    }

    let rawScore: number;
    if (ndwiComponent !== null && billingComponent !== null) {
      rawScore = ndwiComponent + billingComponent + aquiferComponent;
    } else if (ndwiComponent !== null) {
      rawScore = Math.round(ndwiComponent * 1.25) + aquiferComponent;
    } else {
      rawScore = Math.round((billingComponent ?? 0) * 1.9) + aquiferComponent;
    }

    const score = clamp(Math.round(rawScore), 0, 100);
    const status = billingOutcome.ok && sentinelOutcome.ok ? 'available' : 'partial';

    return {
      status,
      score,
      exposureRating: scoreToExposureRating(score),
      suburbWaterBillingStatus: billingOutcome.ok ? 'available' : 'unavailable',
      billingTrendDeltaPct: billingOutcome.trendDeltaPct,
      latestBillingPeriod: billingOutcome.latestPeriod,
      sentinelNdwi: sentinelOutcome.ndwi,
      sentinelClearSkyPixels: sentinelOutcome.clearSkyPixels,
      sentinelSceneDate: sentinelOutcome.sceneDate,
      aquiferCatchmentName: boreholeChecklist.aquiferCatchmentName,
      inCapeFlatsAquiferZone: boreholeChecklist.inCapeFlatsAquiferZone,
      waterTableDepthEstimate: boreholeChecklist.waterTableDepthEstimate,
      unavailableReason: errors.length > 0 ? errors.join('; ') : null,
      sources,
    };
  }

  /**
   * Returns statutory 1:100-year flood lines and wetland buffers as GeoJSON.
   * Leverages live CoCT spatial query with zero-downtime offline fallback to COCT_ENVIRONMENTAL_HAZARDS (DATA-007).
   */
  public static async getFloodlinesGeoJSON(): Promise<GeoJSON.FeatureCollection> {
    try {
      const rawFeatures = await DatasetAdapterService.queryFeatures('coct_flood_zones');
      if (rawFeatures && rawFeatures.length > 0) {
        const features: GeoJSON.Feature[] = rawFeatures.map(rf => ({
          type: 'Feature',
          id: rf.id,
          properties: {
            ...rf.properties,
            color: '#06b6d4',
            outlineColor: '#0284c7'
          },
          geometry: {
            type: rf.geometryType as 'Polygon',
            coordinates: rf.coordinates as GeoJSON.Position[][]
          }
        }));

        return {
          type: 'FeatureCollection',
          features
        };
      }
    } catch {
      // Degrade gracefully to promulgated offline seed
    }

    const { COCT_ENVIRONMENTAL_HAZARDS } = await import('@/data/coctEnvironmentalHazards');
    return COCT_ENVIRONMENTAL_HAZARDS as unknown as GeoJSON.FeatureCollection;
  }
}
