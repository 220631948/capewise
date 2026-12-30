/**
 * ============================================================
 * FILE: src/server/connectors/openAqV3Connector.ts
 * PURPOSE:
 *   Shared OpenAQ v3 typed connector with strict Zod response schemas,
 *   `sensorsId`-to-parameter resolution from location metadata, canonical
 *   Haversine distance calculation, and a non-empty finite pollutant guard
 *   before emitting `measured` air-quality provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate OpenAQ v3 `/v3/locations` and `/v3/locations/{id}/latest`
 *     responses against strict Zod schemas (rejecting removed v2 shapes)
 *   - Map flat v3 `results[].sensorsId` readings to supported pollutant keys
 *     (`pm25`, `pm10`, `no2`, `o3`, `so2`, `co`, `bc`) via location `sensors[]`
 *   - Compute station distance via canonical `haversineKilometers`
 *   - Enforce radius (10 km), freshness (24 h), and >= 1 finite pollutant reading
 *     before returning a `MeasuredAirQualityStation` payload
 *
 * ARCHITECTURE ROLE:
 *   Shared server connector consumed by `src/server/routes/contextRoutes.ts`
 *   and `scripts/probe-connector-contracts.ts`.
 *
 * KEY ELEMENTS:
 *   - OpenAqV3LocationsResponseSchema, OpenAqV3LatestResponseSchema
 *   - decodeOpenAqV3MeasuredStation()
 *   - fetchMeasuredOpenAqStation()
 *
 * DEPENDENCIES:
 *   - zod
 *   - ../../utils/haversine.ts (haversineKilometers)
 *
 * DATA FLOW:
 *   Input: (lat, lon, apiKey, optional fetch/clock/threshold overrides)
 *   Output: MeasuredAirQualityStation | null (null downgrades caller to modelled data)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to fix OpenAQ v2/v3 contract mismatch where v3 `/latest`
 *     flat `sensorsId` readings were ignored and empty readings were badged `measured`.
 *   - 2026-12-29: Preserved sensor-reported `parameter.units` per pollutant instead
 *     of hardcoding `µg/m³`, migrated fetches to shared `fetchWithTimeout`, and
 *     added `fetchOpenAqStationResult()` to surface non-OK, schema, and transport
 *     failures as structured warnings.
 * ============================================================
 */

import { z } from 'zod';
import { haversineKilometers } from '../../utils/haversine.ts';
import { safeErrorMessage } from '../http/sendSafeError.ts';
import {
  DEFAULT_CONTEXT_FETCH_TIMEOUT_MS,
  classifyFetchError,
  fetchWithTimeout,
  type ContextFetchFailureReason,
} from '../routes/contextFetchHelper.ts';

export const OPENAQ_V3_BASE_URL = 'https://api.openaq.org/v3' as const;
export const OPENAQ_DEFAULT_RADIUS_METERS = 10_000;
export const OPENAQ_DEFAULT_MAX_DISTANCE_KM = 10;
export const OPENAQ_DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OPENAQ_DEFAULT_TIMEOUT_MS = DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;

export const SUPPORTED_OPENAQ_PARAMETERS = [
  'pm25',
  'pm10',
  'no2',
  'o3',
  'so2',
  'co',
  'bc',
] as const;

export type SupportedOpenAqParameter = (typeof SUPPORTED_OPENAQ_PARAMETERS)[number];

const SUPPORTED_PARAM_SET = new Set<string>(SUPPORTED_OPENAQ_PARAMETERS);

export const OpenAqV3DateTimeSchema = z.union([
  z.object({
    utc: z.string().min(1),
    local: z.string().optional().nullable(),
  }),
  z.string().min(1),
]);

export const OpenAqV3CoordinatesSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

export const OpenAqV3SensorParameterSchema = z.object({
  id: z.number().int().optional(),
  name: z.string().min(1),
  units: z.string().optional().nullable(),
  displayName: z.string().optional().nullable(),
});

export const OpenAqV3SensorSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  name: z.string().optional().nullable(),
  parameter: OpenAqV3SensorParameterSchema,
});

export const OpenAqV3LocationSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  name: z.string().min(1).nullable().optional(),
  coordinates: OpenAqV3CoordinatesSchema,
  datetimeLast: OpenAqV3DateTimeSchema.optional().nullable(),
  sensors: z.array(OpenAqV3SensorSchema).default([]),
});

export const OpenAqV3LocationsResponseSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  results: z.array(OpenAqV3LocationSchema),
});

export const OpenAqV3LatestResultItemSchema = z.object({
  datetime: OpenAqV3DateTimeSchema,
  value: z.number().finite().nullable().optional(),
  sensorsId: z.union([z.number().int(), z.string().min(1)]),
  locationsId: z.union([z.number().int(), z.string().min(1)]).optional(),
  coordinates: OpenAqV3CoordinatesSchema.optional().nullable(),
});

export const OpenAqV3LatestResponseSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  results: z.array(OpenAqV3LatestResultItemSchema),
});

export type OpenAqV3Location = z.infer<typeof OpenAqV3LocationSchema>;
export type OpenAqV3LocationsResponse = z.infer<typeof OpenAqV3LocationsResponseSchema>;
export type OpenAqV3LatestResponse = z.infer<typeof OpenAqV3LatestResponseSchema>;

export type MeasuredPollutantParameters = Partial<Record<SupportedOpenAqParameter, number>>;
export type MeasuredPollutantUnits = Partial<Record<SupportedOpenAqParameter, string>>;

export interface MeasuredAirQualityStation {
  stationId: number | string;
  stationName: string;
  distanceKm: number;
  coordinates: [number, number];
  measuredAt: string;
  parameters: MeasuredPollutantParameters;
  units: MeasuredPollutantUnits;
  unit: string | null;
  attribution: 'OpenAQ measured station';
  role: 'measured';
}

export interface OpenAqStationFetchResult {
  station: MeasuredAirQualityStation | null;
  warning: string | null;
  reason?: ContextFetchFailureReason;
}

function extractIsoTimestamp(
  dt: z.infer<typeof OpenAqV3DateTimeSchema> | null | undefined,
): string | null {
  if (!dt) return null;
  if (typeof dt === 'string') return dt;
  return dt.utc;
}

function normalizeParameterName(rawName: string): SupportedOpenAqParameter | null {
  const normalized = rawName.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (SUPPORTED_PARAM_SET.has(normalized)) {
    return normalized as SupportedOpenAqParameter;
  }
  return null;
}

export interface DecodeOpenAqOptions {
  queryLat: number;
  queryLon: number;
  location: OpenAqV3Location;
  latest: OpenAqV3LatestResponse;
  nowMs?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
}

/**
 * Pure decoder that resolves v3 `sensorsId` readings against `location.sensors`,
 * checks canonical Haversine distance and 24h freshness, and enforces a strict
 * non-empty finite pollutant guard before returning a `measured` payload.
 */
export function decodeOpenAqV3MeasuredStation(
  opts: DecodeOpenAqOptions,
): MeasuredAirQualityStation | null {
  const nowMs = opts.nowMs ?? Date.now();
  const maxDistanceKm = opts.maxDistanceKm ?? OPENAQ_DEFAULT_MAX_DISTANCE_KM;
  const maxAgeMs = opts.maxAgeMs ?? OPENAQ_DEFAULT_MAX_AGE_MS;
  const { location, latest, queryLat, queryLon } = opts;

  const distanceKm = haversineKilometers(
    queryLat,
    queryLon,
    location.coordinates.latitude,
    location.coordinates.longitude,
  );
  if (!Number.isFinite(distanceKm) || distanceKm > maxDistanceKm) {
    return null;
  }

  const sensorMetaById = new Map<string, { paramName: SupportedOpenAqParameter; unit: string | null }>();
  for (const sensor of location.sensors) {
    const paramName = normalizeParameterName(sensor.parameter.name);
    if (paramName) {
      const rawUnit = typeof sensor.parameter.units === 'string' ? sensor.parameter.units.trim() : '';
      sensorMetaById.set(String(sensor.id), {
        paramName,
        unit: rawUnit.length > 0 ? rawUnit : null,
      });
    }
  }

  if (sensorMetaById.size === 0) {
    return null;
  }

  const parameters: MeasuredPollutantParameters = {};
  const units: MeasuredPollutantUnits = {};
  let latestValidTimestampMs = 0;

  for (const reading of latest.results) {
    const sensorMeta = sensorMetaById.get(String(reading.sensorsId));
    if (!sensorMeta) continue;
    if (typeof reading.value !== 'number' || !Number.isFinite(reading.value)) continue;

    const rawIso = extractIsoTimestamp(reading.datetime);
    const readingMs = rawIso ? Date.parse(rawIso) : NaN;
    if (!Number.isFinite(readingMs) || readingMs <= 0) continue;
    if (nowMs - readingMs > maxAgeMs) continue;

    parameters[sensorMeta.paramName] = reading.value;
    if (sensorMeta.unit !== null) {
      units[sensorMeta.paramName] = sensorMeta.unit;
    }
    if (readingMs > latestValidTimestampMs) {
      latestValidTimestampMs = readingMs;
    }
  }

  // Non-empty finite pollutant guard: never emit `measured` provenance without at least one real reading
  const finiteValues = Object.values(parameters).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (finiteValues.length === 0) {
    return null;
  }

  const fallbackIso = extractIsoTimestamp(location.datetimeLast);
  const resolvedMs =
    latestValidTimestampMs > 0
      ? latestValidTimestampMs
      : fallbackIso
        ? Date.parse(fallbackIso)
        : 0;

  if (!Number.isFinite(resolvedMs) || resolvedMs <= 0 || nowMs - resolvedMs > maxAgeMs) {
    return null;
  }

  const uniqueUnits = Array.from(new Set(Object.values(units).filter((u): u is string => typeof u === 'string' && u.length > 0)));
  const uniformUnit = uniqueUnits.length === 1 ? uniqueUnits[0] : null;

  return {
    stationId: location.id,
    stationName: location.name ?? `OpenAQ Station ${location.id}`,
    distanceKm: Number(distanceKm.toFixed(2)),
    coordinates: [location.coordinates.longitude, location.coordinates.latitude],
    measuredAt: new Date(resolvedMs).toISOString(),
    parameters,
    units,
    unit: uniformUnit,
    attribution: 'OpenAQ measured station',
    role: 'measured',
  };
}

export interface FetchOpenAqStationOptions {
  lat: number;
  lon: number;
  apiKey: string;
  radiusMeters?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
  timeoutMs?: number;
  nowMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Fetches the nearest OpenAQ v3 station and its latest sensor readings,
 * validates both payloads with Zod, and returns both the verified station (or null)
 * and any structured failure warning/reason for non-OK responses, schema drift,
 * or transport/timeout errors.
 */
export async function fetchOpenAqStationResult(
  opts: FetchOpenAqStationOptions,
): Promise<OpenAqStationFetchResult> {
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const timeoutMs = opts.timeoutMs ?? OPENAQ_DEFAULT_TIMEOUT_MS;
  const headers = { 'X-API-Key': opts.apiKey };

  const locationsUrl = `${OPENAQ_V3_BASE_URL}/locations?coordinates=${opts.lat},${opts.lon}&radius=${radiusMeters}&limit=1&sort=distance&order=asc`;
  let locRes: globalThis.Response;
  try {
    locRes = await fetchWithTimeout(locationsUrl, {
      headers,
      timeoutMs,
      fetchImpl: opts.fetchImpl,
    });
  } catch (err: unknown) {
    const reason = classifyFetchError(err);
    const detail = safeErrorMessage(err, {
      status: 503,
      message: reason === 'timeout' ? 'request timed out' : 'upstream request failed',
    });
    return {
      station: null,
      warning: `OpenAQ: locations request failed (${detail})`,
      reason,
    };
  }

  if (!locRes.ok) {
    return {
      station: null,
      warning: `OpenAQ: locations returned HTTP ${locRes.status}`,
      reason: 'upstream_error',
    };
  }

  let locJson: unknown;
  try {
    locJson = await locRes.json();
  } catch {
    return {
      station: null,
      warning: 'OpenAQ: locations payload failed JSON parsing',
      reason: 'upstream_error',
    };
  }

  const parsedLocations = OpenAqV3LocationsResponseSchema.safeParse(locJson);
  if (!parsedLocations.success) {
    return {
      station: null,
      warning: 'OpenAQ: locations payload failed schema validation',
      reason: 'upstream_error',
    };
  }

  if (parsedLocations.data.results.length === 0) {
    return { station: null, warning: null };
  }

  const location = parsedLocations.data.results[0];
  const latestUrl = `${OPENAQ_V3_BASE_URL}/locations/${encodeURIComponent(String(location.id))}/latest`;
  let latestRes: globalThis.Response;
  try {
    latestRes = await fetchWithTimeout(latestUrl, {
      headers,
      timeoutMs,
      fetchImpl: opts.fetchImpl,
    });
  } catch (err: unknown) {
    const reason = classifyFetchError(err);
    const detail = safeErrorMessage(err, {
      status: 503,
      message: reason === 'timeout' ? 'request timed out' : 'upstream request failed',
    });
    return {
      station: null,
      warning: `OpenAQ: latest request failed (${detail})`,
      reason,
    };
  }

  if (!latestRes.ok) {
    return {
      station: null,
      warning: `OpenAQ: latest returned HTTP ${latestRes.status}`,
      reason: 'upstream_error',
    };
  }

  let latestJson: unknown;
  try {
    latestJson = await latestRes.json();
  } catch {
    return {
      station: null,
      warning: 'OpenAQ: latest payload failed JSON parsing',
      reason: 'upstream_error',
    };
  }

  const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(latestJson);
  if (!parsedLatest.success) {
    return {
      station: null,
      warning: 'OpenAQ: latest payload failed schema validation',
      reason: 'upstream_error',
    };
  }

  return {
    station: decodeOpenAqV3MeasuredStation({
      queryLat: opts.lat,
      queryLon: opts.lon,
      location,
      latest: parsedLatest.data,
      nowMs: opts.nowMs,
      maxDistanceKm: opts.maxDistanceKm,
      maxAgeMs: opts.maxAgeMs,
    }),
    warning: null,
  };
}

/**
 * Fetches the nearest OpenAQ v3 station and its latest sensor readings,
 * validates both payloads with Zod, and returns a verified `MeasuredAirQualityStation`
 * or `null` on any schema mismatch, stale/distant station, or empty reading set.
 */
export async function fetchMeasuredOpenAqStation(
  opts: FetchOpenAqStationOptions,
): Promise<MeasuredAirQualityStation | null> {
  const { station } = await fetchOpenAqStationResult(opts);
  return station;
}
