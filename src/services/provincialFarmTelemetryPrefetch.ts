/**
 * ============================================================
 * FILE: src/services/provincialFarmTelemetryPrefetch.ts
 * PURPOSE:
 *   Client-side parallel Earth Observation (Sentinel-2 NDVI) and NASA FIRMS
 *   wildfire telemetry prefetch helper for Western Cape provincial farm
 *   dossier exports.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/context/earth-observation and wildfire context in parallel
 *     via Promise.allSettled without failing the overall export if either fails
 *   - Map GovernedResponse<PropertyEarthObservationSummary> to
 *     ProvincialFarmNdviSnapshot
 *   - Map EnvironmentalRiskResult (from POST /api/environmental/risk or public
 *     /api/context/fires aggregation) to ProvincialFarmWildfireSnapshot
 *   - Reject Null-Island [0, 0] and out-of-bounds coordinates before network calls
 *
 * ARCHITECTURE ROLE:
 *   Client service invoked by ParcelDetailPage before dispatching certified
 *   provincial farm exports to POST /api/planning/dossier/generate or generating
 *   unverified draft PDFs client-side. Keeps the server sealing endpoint free of
 *   external HTTP dependencies.
 *
 * KEY ELEMENTS:
 *   - PrefetchedProvincialFarmTelemetry
 *   - mapEarthObservationToNdviSnapshot
 *   - mapEnvironmentalRiskToWildfireSnapshot
 *   - prefetchProvincialFarmTelemetry
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E3)
 *   - @/services/environmental/wildfireRiskService (queryWildfireRisk)
 *   - @/services/dossierPdfService (type-only: ProvincialFarmNdviSnapshot, ProvincialFarmWildfireSnapshot)
 *
 * DATA FLOW:
 *   Input:
 *     EPSG:4326 [longitude, latitude], parcelKey, and authentication flag
 *   Output:
 *     { ndvi: ProvincialFarmNdviSnapshot | null, wildfire: ProvincialFarmWildfireSnapshot | null }
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to prefetch Sentinel-2 NDVI and NASA FIRMS wildfire
 *     telemetry in parallel on the client for sealed and draft rural exports.
 *
 * AI AGENT NOTES:
 *   - Keep dossierPdfService imports type-only so ParcelDetailPage never pulls
 *     pdf-lib into its initial bundle.
 *   - Never fabricate telemetry values when an upstream endpoint is unavailable.
 * ============================================================
 */

import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E3,
} from '@/utils/coordinateGuards';
import { queryWildfireRisk } from '@/services/environmental/wildfireRiskService';
import type {
  ProvincialFarmNdviSnapshot,
  ProvincialFarmWildfireSnapshot,
} from '@/services/dossierPdfService';

export interface PrefetchedProvincialFarmTelemetry {
  ndvi: ProvincialFarmNdviSnapshot | null;
  wildfire: ProvincialFarmWildfireSnapshot | null;
}

export interface PrefetchProvincialFarmTelemetryOptions {
  /** EPSG:4326 [longitude, latitude] */
  coordinates: [number, number];
  /** Parcel SG21/SG26 or parcel identifier for wildfire risk requests */
  parcelKey: string;
  /** Whether the user is authenticated (enables POST /api/environmental/risk) */
  isAuthenticated: boolean;
  /** Optional timeout per telemetry request in milliseconds (default 8000) */
  timeoutMs?: number;
  /** Optional custom fetch implementation for public endpoints (testing) */
  fetchImpl?: typeof fetch;
  /** Optional custom authenticated fetch implementation (testing) */
  authFetchImpl?: typeof fetch;
}

const DEFAULT_PREFETCH_TIMEOUT_MS = 8_000;

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  return null;
}

/**
 * Maps a raw /api/context/earth-observation JSON payload (either a
 * GovernedResponse<PropertyEarthObservationSummary> or a direct summary object)
 * to a ProvincialFarmNdviSnapshot, returning null when unavailable.
 */
export function mapEarthObservationToNdviSnapshot(
  payload: unknown
): ProvincialFarmNdviSnapshot | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (record.status === 'unavailable' || record.state === 'UNAVAILABLE') {
    return null;
  }

  let obs: Record<string, unknown> = record;
  if ('data' in record) {
    if (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)) {
      return null;
    }
    obs = record.data as Record<string, unknown>;
  }

  const acquisitionDate = asTrimmedString(obs.acquisitionDate);
  const sceneId = asTrimmedString(obs.sceneId);
  if (!acquisitionDate && !sceneId) {
    return null;
  }

  const originalScene =
    obs.originalScene && typeof obs.originalScene === 'object' && !Array.isArray(obs.originalScene)
      ? (obs.originalScene as Record<string, unknown>)
      : null;

  const cloudCoverPercent = asFiniteNumber(obs.cloudCoverPercent);
  const ndviScore = asFiniteNumber(obs.ndvi ?? obs.ndviScore);
  const sceneCount = asFiniteNumber(obs.sceneCount);
  const previousAcquisitionDate = asTrimmedString(
    obs.previousAcquisitionDate ?? originalScene?.acquisitionDate
  );
  const retrievedAt = normalizeTimestamp(obs.retrievedAt ?? record.retrievedAt);

  return {
    sceneId,
    acquisitionDate,
    cloudCoverPercent,
    ndviScore,
    sceneCount,
    previousAcquisitionDate,
    retrievedAt,
  };
}

/**
 * Maps a raw /api/environmental/risk JSON payload (either { data: EnvironmentalRiskResult }
 * or a direct EnvironmentalRiskResult) to a ProvincialFarmWildfireSnapshot,
 * returning null when unavailable.
 */
export function mapEnvironmentalRiskToWildfireSnapshot(
  payload: unknown
): ProvincialFarmWildfireSnapshot | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const data =
    record.data && typeof record.data === 'object' && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : record;

  if (data.dataAvailability === 'unavailable') {
    return null;
  }

  const riskTier = asTrimmedString(data.riskTier)?.toUpperCase() ?? null;
  if (!riskTier || riskTier === 'UNAVAILABLE') {
    return null;
  }

  const provenance =
    data.provenance && typeof data.provenance === 'object' && !Array.isArray(data.provenance)
      ? (data.provenance as Record<string, unknown>)
      : null;

  return {
    riskTier,
    activeFiresWithin10km: asFiniteNumber(data.activeFiresWithin10km),
    historicalFiresWithin5km: asFiniteNumber(data.historicalFiresWithin5km),
    nearestFireDistanceMeters: asFiniteNumber(data.nearestFireDistanceMeters),
    wuiDistanceMeters: asFiniteNumber(data.wuiDistanceMeters),
    queriedAt: normalizeTimestamp(provenance?.queriedAt ?? data.queriedAt),
  };
}

function createTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

/**
 * Fetches Sentinel-2 NDVI earth-observation context and NASA FIRMS wildfire
 * risk telemetry in parallel using Promise.allSettled. If either source fails
 * or is unavailable, only that snapshot resolves to null.
 */
export async function prefetchProvincialFarmTelemetry(
  options: PrefetchProvincialFarmTelemetryOptions
): Promise<PrefetchedProvincialFarmTelemetry> {
  const {
    coordinates,
    parcelKey,
    isAuthenticated,
    timeoutMs = DEFAULT_PREFETCH_TIMEOUT_MS,
    fetchImpl = fetch,
    authFetchImpl = fetchWithAuthRetry,
  } = options;

  const [lng, lat] = coordinates;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E3)) {
    return { ndvi: null, wildfire: null };
  }

  const fetchNdvi = async (): Promise<ProvincialFarmNdviSnapshot | null> => {
    const url = `/api/context/earth-observation?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`;
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: createTimeoutSignal(timeoutMs),
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    return mapEarthObservationToNdviSnapshot(payload);
  };

  const fetchWildfire = async (): Promise<ProvincialFarmWildfireSnapshot | null> => {
    const safeParcelKey = parcelKey.trim() || 'provincial-farm';

    if (isAuthenticated) {
      const response = await authFetchImpl('/api/environmental/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: safeParcelKey,
          coordinates: [lng, lat],
        }),
        signal: createTimeoutSignal(timeoutMs),
      });

      if (response.ok) {
        const payload: unknown = await response.json();
        return mapEnvironmentalRiskToWildfireSnapshot(payload);
      }

      if (response.status !== 401) {
        return null;
      }
    }

    // Guest or unauthenticated fallback: query public NASA FIRMS context feed
    // and aggregate locally via the canonical wildfireRiskService helper.
    const riskResult = await queryWildfireRisk(
      {
        parcelSg26: safeParcelKey,
        coordinates: [lng, lat],
      },
      {
        fetchImpl,
        timeoutMs,
        endpoint: '/api/context/fires',
      }
    );
    return mapEnvironmentalRiskToWildfireSnapshot(riskResult);
  };

  const [ndviSettled, wildfireSettled] = await Promise.allSettled([
    fetchNdvi(),
    fetchWildfire(),
  ]);

  return {
    ndvi: ndviSettled.status === 'fulfilled' ? ndviSettled.value : null,
    wildfire: wildfireSettled.status === 'fulfilled' ? wildfireSettled.value : null,
  };
}
