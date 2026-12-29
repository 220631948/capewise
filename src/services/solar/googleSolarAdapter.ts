/**
 * ============================================================
 * FILE: src/services/solar/googleSolarAdapter.ts
 * PURPOSE:
 *   Shared Google Solar buildingInsights adapter with sequential
 *   HIGH -> MEDIUM -> LOW imagery quality fallback under a single
 *   bounded AbortSignal.timeout budget, plus pure modelled-yield
 *   normalization shared by backend routes and frontend panels.
 *
 * RESPONSIBILITIES:
 *   - Fetch Google Solar buildingInsights:findClosest with 404-only
 *     quality fallback (HIGH -> MEDIUM -> LOW) and no retry on non-404
 *   - Enforce a single bounded AbortSignal.timeout across all fallback tiers
 *   - Normalize solarPanelConfigs (max-panel entry), panelCapacityWatts,
 *     maxSunshineHoursPerYear, carbonOffsetFactorKgPerMwh, and imageryQuality
 *     without inventing values when fields are absent
 *
 * ARCHITECTURE ROLE:
 *   Shared pure + fetch-injectable service module consumed by server.ts
 *   (POST /api/maps/solar), src/server/routes/geminiRoutes.ts
 *   (POST /api/gemini areaSummary), src/components/env/SolarPotentialPanel.tsx,
 *   and src/components/ai/InsightPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_GOOGLE_SOLAR_TIMEOUT_MS
 *   - fetchGoogleSolarBuildingInsights
 *   - normalizeSolarSummary, NormalizedSolarSummary
 *
 * DEPENDENCIES:
 *   - ./solarProviderKey.ts (buildSolarInsightsUrl, SolarImageryQuality, SOLAR_QUALITY_FALLBACK_ORDER)
 *
 * DATA FLOW:
 *   Input:  coordinates + API key + timeout budget (or raw Solar API payload)
 *   Output: discriminated FetchGoogleSolarResult or NormalizedSolarSummary
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify /api/maps/solar and /api/gemini areaSummary
 *     solar fetching with HIGH -> MEDIUM -> LOW fallback and modelled yield.
 *
 * AI AGENT NOTES:
 *   - Never retry on HTTP 400, 403, 429, or 5xx — quality fallback only
 *     resolves missing imagery coverage (HTTP 404).
 *   - Never invent yield or capacity numbers when solarPanelConfigs or
 *     panelCapacityWatts are missing.
 * ============================================================
 */

import {
  buildSolarInsightsUrl,
  SOLAR_QUALITY_FALLBACK_ORDER,
  type SolarImageryQuality,
} from './solarProviderKey.ts';

/** Bounded upstream timeout matching AREA_SUMMARY_UPSTREAM_TIMEOUTS_MS.googleSolar. */
export const DEFAULT_GOOGLE_SOLAR_TIMEOUT_MS = 8_000;

export interface SolarPanelConfigRaw {
  panelsCount?: number;
  yearlyEnergyDcKwh?: number;
  roofSegmentSummaries?: unknown[];
}

export interface GoogleSolarPotentialRaw {
  maxArrayPanelsCount?: number;
  maxArrayAreaMeters2?: number;
  maxSunshineHoursPerYear?: number;
  carbonOffsetFactorKgPerMwh?: number;
  panelCapacityWatts?: number;
  solarPanelConfigs?: SolarPanelConfigRaw[];
  [key: string]: unknown;
}

export interface GoogleSolarBuildingInsightsPayload {
  name?: string;
  imageryQuality?: SolarImageryQuality | string;
  solarPotential?: GoogleSolarPotentialRaw;
  [key: string]: unknown;
}

export interface NormalizedSolarSummary {
  maxArrayPanelsCount: number | null;
  maxArrayAreaMeters2: number | null;
  maxSunshineHoursPerYear: number | null;
  carbonOffsetFactorKgPerMwh: number | null;
  panelCapacityWatts: number | null;
  maxConfigPanelsCount: number | null;
  yearlyEnergyDcKwh: number | null;
  estimatedCapacityKw: number | null;
  imageryQuality: SolarImageryQuality | null;
  hasModelledYield: boolean;
}

export interface FetchGoogleSolarOptions {
  lat: number;
  lng: number;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  qualities?: readonly SolarImageryQuality[];
}

export type FetchGoogleSolarResult =
  | {
      ok: true;
      payload: GoogleSolarBuildingInsightsPayload;
      imageryQuality: SolarImageryQuality;
      summary: NormalizedSolarSummary;
    }
  | {
      ok: false;
      reason: 'not-found' | 'timeout' | 'http-error' | 'network-error';
      status: number | null;
      message: string;
    };

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveFiniteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function parseSolarImageryQuality(value: unknown): SolarImageryQuality | null {
  if (value === 'HIGH' || value === 'MEDIUM' || value === 'LOW') {
    return value;
  }
  return null;
}

/**
 * Extracts normalized modelled solar metrics from a Google Solar
 * buildingInsights payload without inventing missing values.
 */
export function normalizeSolarSummary(
  payload: GoogleSolarBuildingInsightsPayload | null | undefined,
  fallbackQuality: SolarImageryQuality | null = null,
): NormalizedSolarSummary {
  const solar = payload?.solarPotential;
  const maxArrayPanelsCount = finiteOrNull(solar?.maxArrayPanelsCount);
  const maxArrayAreaMeters2 = finiteOrNull(solar?.maxArrayAreaMeters2);
  const maxSunshineHoursPerYear = finiteOrNull(solar?.maxSunshineHoursPerYear);
  const carbonOffsetFactorKgPerMwh = finiteOrNull(solar?.carbonOffsetFactorKgPerMwh);
  const panelCapacityWatts = positiveFiniteOrNull(solar?.panelCapacityWatts);

  const configs = Array.isArray(solar?.solarPanelConfigs) ? solar.solarPanelConfigs : [];
  let topConfig: { panelsCount: number; yearlyEnergyDcKwh: number } | null = null;
  for (const cfg of configs) {
    const panelsCount = finiteOrNull(cfg?.panelsCount);
    const yearlyEnergyDcKwh = finiteOrNull(cfg?.yearlyEnergyDcKwh);
    if (panelsCount === null || yearlyEnergyDcKwh === null) {
      continue;
    }
    if (topConfig === null || panelsCount > topConfig.panelsCount) {
      topConfig = { panelsCount, yearlyEnergyDcKwh };
    }
  }

  const maxConfigPanelsCount = topConfig ? topConfig.panelsCount : null;
  const yearlyEnergyDcKwh = topConfig ? topConfig.yearlyEnergyDcKwh : null;

  const effectivePanelsForCapacity =
    maxArrayPanelsCount !== null && maxArrayPanelsCount > 0
      ? maxArrayPanelsCount
      : maxConfigPanelsCount !== null && maxConfigPanelsCount > 0
        ? maxConfigPanelsCount
        : null;

  const estimatedCapacityKw =
    panelCapacityWatts !== null && effectivePanelsForCapacity !== null
      ? (effectivePanelsForCapacity * panelCapacityWatts) / 1000
      : null;

  const imageryQuality = parseSolarImageryQuality(payload?.imageryQuality) ?? fallbackQuality;

  return {
    maxArrayPanelsCount,
    maxArrayAreaMeters2,
    maxSunshineHoursPerYear,
    carbonOffsetFactorKgPerMwh,
    panelCapacityWatts,
    maxConfigPanelsCount,
    yearlyEnergyDcKwh,
    estimatedCapacityKw,
    imageryQuality,
    hasModelledYield: yearlyEnergyDcKwh !== null,
  };
}

function isAbortOrTimeoutError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name ?? '');
    return name === 'TimeoutError' || name === 'AbortError';
  }
  return false;
}

/**
 * Queries Google Solar buildingInsights:findClosest sequentially across
 * HIGH -> MEDIUM -> LOW imagery quality tiers on HTTP 404, bounded by a
 * single shared AbortSignal.timeout budget.
 */
export async function fetchGoogleSolarBuildingInsights(
  options: FetchGoogleSolarOptions,
): Promise<FetchGoogleSolarResult> {
  const {
    lat,
    lng,
    apiKey,
    timeoutMs = DEFAULT_GOOGLE_SOLAR_TIMEOUT_MS,
    fetchImpl = fetch,
    qualities = SOLAR_QUALITY_FALLBACK_ORDER,
  } = options;

  const signal = AbortSignal.timeout(timeoutMs);

  for (const quality of qualities) {
    if (signal.aborted) {
      return {
        ok: false,
        reason: 'timeout',
        status: null,
        message: 'Google Solar request timed out. No values are invented when provider data is unavailable.',
      };
    }

    const url = buildSolarInsightsUrl({ lat, lng, key: apiKey, quality });
    let response: Response;
    try {
      response = await fetchImpl(url, { signal });
    } catch (err: unknown) {
      if (isAbortOrTimeoutError(err, signal)) {
        return {
          ok: false,
          reason: 'timeout',
          status: null,
          message: 'Google Solar request timed out. No values are invented when provider data is unavailable.',
        };
      }
      return {
        ok: false,
        reason: 'network-error',
        status: null,
        message: 'Google Solar request failed. No values are invented when provider data is unavailable.',
      };
    }

    if (response.ok) {
      try {
        const raw = (await response.json()) as GoogleSolarBuildingInsightsPayload;
        const resolvedQuality = parseSolarImageryQuality(raw?.imageryQuality) ?? quality;
        const payload: GoogleSolarBuildingInsightsPayload = {
          ...raw,
          imageryQuality: resolvedQuality,
        };
        const summary = normalizeSolarSummary(payload, resolvedQuality);
        return {
          ok: true,
          payload,
          imageryQuality: resolvedQuality,
          summary,
        };
      } catch (err: unknown) {
        if (isAbortOrTimeoutError(err, signal)) {
          return {
            ok: false,
            reason: 'timeout',
            status: null,
            message: 'Google Solar response timed out. No values are invented when provider data is unavailable.',
          };
        }
        return {
          ok: false,
          reason: 'network-error',
          status: response.status,
          message: 'Google Solar returned an unreadable response. No values are invented when provider data is unavailable.',
        };
      }
    }

    if (response.status === 404) {
      continue;
    }

    // Do not retry on non-404 errors (400, 403, 429, 5xx)
    return {
      ok: false,
      reason: 'http-error',
      status: response.status,
      message: `Google Solar returned HTTP ${response.status}. No values are invented when provider data is unavailable.`,
    };
  }

  return {
    ok: false,
    reason: 'not-found',
    status: 404,
    message: 'Google Solar returned HTTP 404. No values are invented when provider data is unavailable.',
  };
}
