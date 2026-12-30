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
 *   - 2026-12-29: Preserved per-parameter `sensor.parameter.units` via `parameterUnits`
 *     and an accurate `unit` summary, and added `onWarning` diagnostics for non-OK
 *     HTTP responses and Zod schema validation failures.
 * ============================================================
 */

import { z } from 'zod';
import { haversineKilometers } from '../../utils/haversine.ts';

export const OPENAQ_V3_BASE_URL = 'https://api.openaq.org/v3' as const;
export const OPENAQ_DEFAULT_RADIUS_METERS = 10_000;
export const OPENAQ_DEFAULT_MAX_DISTANCE_KM = 10;
export const OPENAQ_DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OPENAQ_DEFAULT_TIMEOUT_MS = 10_000;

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
  parameterUnits: MeasuredPollutantUnits;
  unit: string;
  attribution: 'OpenAQ measured station';
  role: 'measured';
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

  const sensorToMeta = new Map<string, { param: SupportedOpenAqParameter; unit: string | null }>();
  for (const sensor of location.sensors) {
    const paramName = normalizeParameterName(sensor.parameter.name);
    if (paramName) {
      const rawUnit = typeof sensor.parameter.units === 'string' ? sensor.parameter.units.trim() : '';
      sensorToMeta.set(String(sensor.id), {
        param: paramName,
        unit: rawUnit.length > 0 ? rawUnit : null,
      });
    }
  }

  if (sensorToMeta.size === 0) {
    return null;
  }

  const parameters: MeasuredPollutantParameters = {};
  const parameterUnits: MeasuredPollutantUnits = {};
  let latestValidTimestampMs = 0;

  for (const reading of latest.results) {
    const meta = sensorToMeta.get(String(reading.sensorsId));
    if (!meta) continue;
    if (typeof reading.value !== 'number' || !Number.isFinite(reading.value)) continue;

    const rawIso = extractIsoTimestamp(reading.datetime);
    const readingMs = rawIso ? Date.parse(rawIso) : NaN;
    if (!Number.isFinite(readingMs) || readingMs <= 0) continue;
    if (nowMs - readingMs > maxAgeMs) continue;

    parameters[meta.param] = reading.value;
    if (meta.unit !== null) {
      parameterUnits[meta.param] = meta.unit;
    } else {
      delete parameterUnits[meta.param];
    }
    if (readingMs > latestValidTimestampMs) {
      latestValidTimestampMs = readingMs;
    }
  }

  // Non-empty finite pollutant guard: never emit `measured` provenance without at least one real reading
  const mappedParamKeys = Object.keys(parameters) as SupportedOpenAqParameter[];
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

  const reportedUnits = mappedParamKeys
    .map((key) => parameterUnits[key])
    .filter((u): u is string => typeof u === 'string' && u.length > 0);
  const distinctUnits = new Set(reportedUnits);
  let unitSummary: string;
  if (distinctUnits.size === 1 && reportedUnits.length === mappedParamKeys.length) {
    unitSummary = reportedUnits[0];
  } else if (distinctUnits.size === 0) {
    unitSummary = 'unknown';
  } else {
    unitSummary = 'mixed';
  }

  return {
    stationId: location.id,
    stationName: location.name ?? `OpenAQ Station ${location.id}`,
    distanceKm: Number(distanceKm.toFixed(2)),
    coordinates: [location.coordinates.longitude, location.coordinates.latitude],
    measuredAt: new Date(resolvedMs).toISOString(),
    parameters,
    parameterUnits,
    unit: unitSummary,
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
  onWarning?: (warning: string) => void;
}

/**
 * Fetches the nearest OpenAQ v3 station and its latest sensor readings,
 * validates both payloads with Zod, and returns a verified `MeasuredAirQualityStation`
 * or `null` on any schema mismatch, stale/distant station, or empty reading set.
 */
export async function fetchMeasuredOpenAqStation(
  opts: FetchOpenAqStationOptions,
): Promise<MeasuredAirQualityStation | null> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const timeoutMs = opts.timeoutMs ?? OPENAQ_DEFAULT_TIMEOUT_MS;
  const headers = { 'X-API-Key': opts.apiKey };

  const locationsUrl = `${OPENAQ_V3_BASE_URL}/locations?coordinates=${opts.lat},${opts.lon}&radius=${radiusMeters}&limit=1&sort=distance&order=asc`;
  const locRes = await fetchFn(locationsUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!locRes.ok) {
    opts.onWarning?.(`locations returned HTTP ${locRes.status}`);
    return null;
  }

  const parsedLocations = OpenAqV3LocationsResponseSchema.safeParse(await locRes.json());
  if (!parsedLocations.success) {
    opts.onWarning?.('locations response failed schema validation');
    return null;
  }
  if (parsedLocations.data.results.length === 0) {
    return null;
  }

  const location = parsedLocations.data.results[0];
  const latestUrl = `${OPENAQ_V3_BASE_URL}/locations/${encodeURIComponent(String(location.id))}/latest`;
  const latestRes = await fetchFn(latestUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!latestRes.ok) {
    opts.onWarning?.(`latest readings returned HTTP ${latestRes.status}`);
    return null;
  }

  const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(await latestRes.json());
  if (!parsedLatest.success) {
    opts.onWarning?.('latest readings response failed schema validation');
    return null;
  }

  return decodeOpenAqV3MeasuredStation({
    queryLat: opts.lat,
    queryLon: opts.lon,
    location,
    latest: parsedLatest.data,
    nowMs: opts.nowMs,
    maxDistanceKm: opts.maxDistanceKm,
    maxAgeMs: opts.maxAgeMs,
  });
}
