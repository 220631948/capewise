/**
 * ============================================================
 * FILE: src/services/environmental/openMeteoWindAdapter.ts
 * PURPOSE:
 *   Server-side Open-Meteo fire-weather wind adapter reusing the
 *   `wind_speed_10m`, `wind_direction_10m`, and `wind_gusts_10m` parameters
 *   from `/api/context/weather` for Phase 2 wildfire scoring.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject Null Island.
 *   - Fetch Open-Meteo current wind speed, direction, and gusts with strict
 *     timeout and response-size limits.
 *   - Cache wind responses on a bounded spatial grid (5 min TTL) to protect latency.
 *   - Classify fire-weather wind exposure tier and compute downwind alignment
 *     between an active hotspot and a target parcel.
 *   - Degrade explicitly on timeout/upstream errors without fabricating zero wind.
 *
 * ARCHITECTURE ROLE:
 *   Secondary biophysical adapter invoked by wildfireRiskService when
 *   WILDFIRE_BIOPHYSICAL_ENABLED is active and NASA FIRMS succeeds.
 *
 * KEY ELEMENTS:
 *   - queryOpenMeteoWind()
 *   - classifyWindExposureTier()
 *   - isWindBlowingTowardParcel()
 *   - clearOpenMeteoWindCache()
 *
 * DEPENDENCIES:
 *   - Standard Fetch API and AbortSignal.timeout.
 *   - @/types/environmentalRisk
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [longitude, latitude], optional fetch/timeout/endpoint deps.
 *   Output: OpenMeteoWindAssessment with wind metrics, exposure tier, and provenance.
 *
 * CHANGE NOTES:
 *   - Created for Phase 2 biophysical wind exposure scoring.
 *
 * AI AGENT NOTES:
 *   - Open-Meteo `wind_direction_10m` is meteorological (direction wind blows FROM).
 *   - Never fabricate 0 km/h wind on upstream failure.
 * ============================================================
 */

import type { WildfireWindExposureTier } from '@/types/environmentalRisk';

export const OPEN_METEO_WIND_SOURCE_ID = 'open_meteo_flood_risk' as const;
export const OPEN_METEO_WIND_ATTRIBUTION = 'Open-Meteo Weather API (CC BY 4.0) — https://open-meteo.com/';

const DEFAULT_OPEN_METEO_TIMEOUT_MS = 3_000;
const MAX_OPEN_METEO_RESPONSE_BYTES = 256_000;
const GRID_CACHE_PRECISION_DEG = 0.02; // ~2 km weather grid
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (matches /api/context/weather)
const MAX_CACHE_ENTRIES = 256;

export interface OpenMeteoWindAssessment {
  available: boolean;
  windSpeedKmh: number | null;
  windDirectionDegrees: number | null;
  windGustsKmh: number | null;
  windExposureTier: WildfireWindExposureTier | null;
  sourceId: typeof OPEN_METEO_WIND_SOURCE_ID;
  attribution: string;
  observedAt?: string;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export interface OpenMeteoWindDependencies {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  endpoint?: string;
  now?: () => Date;
  bypassCache?: boolean;
}

interface CacheEntry {
  value: OpenMeteoWindAssessment;
  expiresAt: number;
}

const spatialCache = new Map<string, CacheEntry>();

export function clearOpenMeteoWindCache(): void {
  spatialCache.clear();
}

function gridKey(lon: number, lat: number): string {
  const rLon = Math.round(lon / GRID_CACHE_PRECISION_DEG) * GRID_CACHE_PRECISION_DEG;
  const rLat = Math.round(lat / GRID_CACHE_PRECISION_DEG) * GRID_CACHE_PRECISION_DEG;
  return `${(Object.is(rLon, -0) ? 0 : rLon).toFixed(4)},${(Object.is(rLat, -0) ? 0 : rLat).toFixed(4)}`;
}

function getCached(key: string, nowMs: number): OpenMeteoWindAssessment | null {
  const entry = spatialCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    spatialCache.delete(key);
    return null;
  }
  spatialCache.delete(key);
  spatialCache.set(key, entry);
  return entry.value;
}

function setCached(key: string, value: OpenMeteoWindAssessment, nowMs: number): void {
  if (spatialCache.has(key)) {
    spatialCache.delete(key);
  } else if (spatialCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = spatialCache.keys().next().value;
    if (oldestKey !== undefined) {
      spatialCache.delete(oldestKey);
    }
  }
  spatialCache.set(key, { value, expiresAt: nowMs + CACHE_TTL_MS });
}

function unavailableWind(
  reason: NonNullable<OpenMeteoWindAssessment['unavailableReason']>,
): OpenMeteoWindAssessment {
  return {
    available: false,
    windSpeedKmh: null,
    windDirectionDegrees: null,
    windGustsKmh: null,
    windExposureTier: null,
    sourceId: OPEN_METEO_WIND_SOURCE_ID,
    attribution: OPEN_METEO_WIND_ATTRIBUTION,
    unavailableReason: reason,
  };
}

/**
 * Classifies sustained wind speed and gust speed (km/h) into a fire-weather
 * exposure tier calibrated for Western Cape southeaster fire regimes.
 */
export function classifyWindExposureTier(
  windSpeedKmh: number,
  windGustsKmh: number | null,
): WildfireWindExposureTier {
  const gusts = windGustsKmh ?? windSpeedKmh;
  if (windSpeedKmh >= 50 || gusts >= 70) return 'EXTREME';
  if (windSpeedKmh >= 35 || gusts >= 50) return 'HIGH';
  if (windSpeedKmh >= 20 || gusts >= 30) return 'MODERATE';
  return 'LOW';
}

/**
 * Computes initial geodesic bearing (degrees clockwise from North, 0..360)
 * from origin [lon, lat] to destination [lon, lat].
 */
function initialBearingDegrees(
  from: [number, number],
  to: [number, number],
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from[1]);
  const lat2 = toRad(to[1]);
  const dLon = toRad(to[0] - from[0]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Returns true if meteorological wind (blowing FROM `windDirectionDegrees`)
 * is pushing air from `hotspotCoords` toward `parcelCoords` within ±45 degrees.
 */
export function isWindBlowingTowardParcel(
  hotspotCoords: [number, number],
  parcelCoords: [number, number],
  windDirectionDegrees: number | null,
): boolean {
  if (windDirectionDegrees === null || !Number.isFinite(windDirectionDegrees)) {
    return false;
  }
  // If hotspot is colocated with parcel, any non-calm wind affects the parcel
  if (
    Math.abs(hotspotCoords[0] - parcelCoords[0]) < 1e-6 &&
    Math.abs(hotspotCoords[1] - parcelCoords[1]) < 1e-6
  ) {
    return true;
  }
  const bearingParcelToHotspot = initialBearingDegrees(parcelCoords, hotspotCoords);
  const normalizedWind = ((windDirectionDegrees % 360) + 360) % 360;
  const diff = Math.abs(normalizedWind - bearingParcelToHotspot);
  const angularDelta = diff > 180 ? 360 - diff : diff;
  return angularDelta <= 45;
}

export function buildOpenMeteoWindUrl(lon: number, lat: number): string {
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&timezone=Africa%2FJohannesburg`;
}

/**
 * Queries Open-Meteo for current 10 m wind speed, direction, and gusts.
 */
export async function queryOpenMeteoWind(
  coordinates: [number, number],
  dependencies: OpenMeteoWindDependencies = {},
): Promise<OpenMeteoWindAssessment> {
  const [lon, lat] = coordinates;
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return unavailableWind('invalid_response');
  }

  const nowMs = (dependencies.now?.() ?? new Date()).getTime();
  const key = gridKey(lon, lat);
  if (!dependencies.bypassCache) {
    const cached = getCached(key, nowMs);
    if (cached) return cached;
  }

  const url = dependencies.endpoint ?? buildOpenMeteoWindUrl(lon, lat);
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_OPEN_METEO_TIMEOUT_MS;
  const maxBytes = dependencies.maxBytes ?? MAX_OPEN_METEO_RESPONSE_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return unavailableWind('timeout');
    }
    return unavailableWind('upstream_error');
  }

  if (!response.ok) {
    return unavailableWind('upstream_error');
  }

  let text: string;
  try {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return unavailableWind('invalid_response');
    }
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return unavailableWind('invalid_response');
    }
  } catch {
    return unavailableWind('invalid_response');
  }

  let payload: { current?: Record<string, unknown> };
  try {
    payload = JSON.parse(text) as { current?: Record<string, unknown> };
  } catch {
    return unavailableWind('invalid_response');
  }

  const current = payload?.current;
  if (!current || typeof current !== 'object') {
    return unavailableWind('invalid_response');
  }

  const speed = Number(current.wind_speed_10m);
  const direction = Number(current.wind_direction_10m);
  const rawGusts = current.wind_gusts_10m;
  const gusts = rawGusts === undefined || rawGusts === null ? null : Number(rawGusts);

  if (!Number.isFinite(speed) || !Number.isFinite(direction)) {
    return unavailableWind('invalid_response');
  }

  const normalizedDirection = ((direction % 360) + 360) % 360;
  const validGusts = gusts !== null && Number.isFinite(gusts) ? gusts : null;

  const result: OpenMeteoWindAssessment = {
    available: true,
    windSpeedKmh: Math.round(speed * 10) / 10,
    windDirectionDegrees: Math.round(normalizedDirection),
    windGustsKmh: validGusts !== null ? Math.round(validGusts * 10) / 10 : null,
    windExposureTier: classifyWindExposureTier(speed, validGusts),
    sourceId: OPEN_METEO_WIND_SOURCE_ID,
    attribution: OPEN_METEO_WIND_ATTRIBUTION,
    observedAt: typeof current.time === 'string' ? current.time : undefined,
  };

  if (!dependencies.bypassCache) {
    setCached(key, result, nowMs);
  }
  return result;
}
