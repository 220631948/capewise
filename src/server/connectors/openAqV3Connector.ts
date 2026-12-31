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
 *   - buildOpenAqV3LocationsUrl(), rankEligibleOpenAqV3Locations()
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
 *   - 2026-12-30: Replaced legacy `limit=1&sort=distance&order=asc` query with shared
 *     `buildOpenAqV3LocationsUrl` (default limit 15), local eligibility filtering and
 *     Haversine ranking (`rankEligibleOpenAqV3Locations`), and bounded sequential
 *     `/latest` fallback (default 5 candidates).
 * ============================================================
 */

import { z } from 'zod';
import { haversineKilometers } from '../../utils/haversine.ts';

export const OPENAQ_V3_BASE_URL = 'https://api.openaq.org/v3' as const;
export const OPENAQ_DEFAULT_RADIUS_METERS = 10_000;
export const OPENAQ_DEFAULT_MAX_DISTANCE_KM = 10;
export const OPENAQ_DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OPENAQ_DEFAULT_TIMEOUT_MS = 10_000;
export const OPENAQ_DEFAULT_LOCATIONS_LIMIT = 15;
export const OPENAQ_DEFAULT_MAX_CANDIDATE_LOOKUPS = 5;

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

export interface MeasuredAirQualityStation {
  stationId: number | string;
  stationName: string;
  distanceKm: number;
  coordinates: [number, number];
  measuredAt: string;
  parameters: MeasuredPollutantParameters;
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

  const sensorToParam = new Map<string, SupportedOpenAqParameter>();
  for (const sensor of location.sensors) {
    const paramName = normalizeParameterName(sensor.parameter.name);
    if (paramName) {
      sensorToParam.set(String(sensor.id), paramName);
    }
  }

  if (sensorToParam.size === 0) {
    return null;
  }

  const parameters: MeasuredPollutantParameters = {};
  let latestValidTimestampMs = 0;

  for (const reading of latest.results) {
    const paramName = sensorToParam.get(String(reading.sensorsId));
    if (!paramName) continue;
    if (typeof reading.value !== 'number' || !Number.isFinite(reading.value)) continue;

    const rawIso = extractIsoTimestamp(reading.datetime);
    const readingMs = rawIso ? Date.parse(rawIso) : NaN;
    if (!Number.isFinite(readingMs) || readingMs <= 0) continue;
    if (nowMs - readingMs > maxAgeMs) continue;

    parameters[paramName] = reading.value;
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

  return {
    stationId: location.id,
    stationName: location.name ?? `OpenAQ Station ${location.id}`,
    distanceKm: Number(distanceKm.toFixed(2)),
    coordinates: [location.coordinates.longitude, location.coordinates.latitude],
    measuredAt: new Date(resolvedMs).toISOString(),
    parameters,
    unit: 'µg/m³',
    attribution: 'OpenAQ measured station',
    role: 'measured',
  };
}

export interface BuildOpenAqV3LocationsUrlOptions {
  lat: number;
  lon: number;
  radiusMeters?: number;
  limit?: number;
}

/**
 * Shared OpenAQ v3 `/v3/locations` URL builder.
 * Omits legacy v2 `sort` and `order` parameters and requests a multi-station
 * candidate list for local distance/eligibility ranking.
 */
export function buildOpenAqV3LocationsUrl(opts: BuildOpenAqV3LocationsUrlOptions): string {
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const limit = Math.max(1, Math.trunc(opts.limit ?? OPENAQ_DEFAULT_LOCATIONS_LIMIT));
  return `${OPENAQ_V3_BASE_URL}/locations?coordinates=${opts.lat},${opts.lon}&radius=${radiusMeters}&limit=${limit}`;
}

export interface RankOpenAqLocationsOptions {
  queryLat: number;
  queryLon: number;
  locations: readonly OpenAqV3Location[];
  nowMs?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
}

/**
 * Filters `/v3/locations` candidates locally before issuing `/latest` requests:
 * - Rejects stations beyond `maxDistanceKm` (canonical Haversine)
 * - Rejects stations with zero sensors in `SUPPORTED_OPENAQ_PARAMETERS`
 * - Rejects stations whose `datetimeLast` (when present) is unparseable or older than `maxAgeMs`
 * Sorts remaining candidates in ascending order by canonical Haversine distance.
 */
export function rankEligibleOpenAqV3Locations(
  opts: RankOpenAqLocationsOptions,
): OpenAqV3Location[] {
  const nowMs = opts.nowMs ?? Date.now();
  const maxDistanceKm = opts.maxDistanceKm ?? OPENAQ_DEFAULT_MAX_DISTANCE_KM;
  const maxAgeMs = opts.maxAgeMs ?? OPENAQ_DEFAULT_MAX_AGE_MS;

  const eligible: Array<{ location: OpenAqV3Location; distanceKm: number }> = [];

  for (const location of opts.locations) {
    const distanceKm = haversineKilometers(
      opts.queryLat,
      opts.queryLon,
      location.coordinates.latitude,
      location.coordinates.longitude,
    );
    if (!Number.isFinite(distanceKm) || distanceKm > maxDistanceKm) {
      continue;
    }

    const hasSupportedSensor = location.sensors.some(
      (sensor) => normalizeParameterName(sensor.parameter.name) !== null,
    );
    if (!hasSupportedSensor) {
      continue;
    }

    if (location.datetimeLast !== null && location.datetimeLast !== undefined) {
      const lastIso = extractIsoTimestamp(location.datetimeLast);
      const lastMs = lastIso ? Date.parse(lastIso) : NaN;
      if (!Number.isFinite(lastMs) || lastMs <= 0 || nowMs - lastMs > maxAgeMs) {
        continue;
      }
    }

    eligible.push({ location, distanceKm });
  }

  eligible.sort((a, b) => a.distanceKm - b.distanceKm);
  return eligible.map((entry) => entry.location);
}

export interface FetchOpenAqStationOptions {
  lat: number;
  lon: number;
  apiKey: string;
  radiusMeters?: number;
  locationsLimit?: number;
  maxCandidateLookups?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
  timeoutMs?: number;
  nowMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Fetches nearby OpenAQ v3 stations, filters and ranks eligible candidates locally
 * by canonical Haversine distance, and sequentially queries `/latest` (up to a
 * bounded candidate limit) until a verified `MeasuredAirQualityStation` is decoded.
 */
export async function fetchMeasuredOpenAqStation(
  opts: FetchOpenAqStationOptions,
): Promise<MeasuredAirQualityStation | null> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const timeoutMs = opts.timeoutMs ?? OPENAQ_DEFAULT_TIMEOUT_MS;
  const maxCandidateLookups = Math.max(
    1,
    Math.trunc(opts.maxCandidateLookups ?? OPENAQ_DEFAULT_MAX_CANDIDATE_LOOKUPS),
  );
  const headers = { 'X-API-Key': opts.apiKey };
  const deadlineMs = Date.now() + timeoutMs;

  const locationsUrl = buildOpenAqV3LocationsUrl({
    lat: opts.lat,
    lon: opts.lon,
    radiusMeters,
    limit: opts.locationsLimit,
  });
  const locRes = await fetchFn(locationsUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!locRes.ok) {
    return null;
  }

  const parsedLocations = OpenAqV3LocationsResponseSchema.safeParse(await locRes.json());
  if (!parsedLocations.success || parsedLocations.data.results.length === 0) {
    return null;
  }

  const candidates = rankEligibleOpenAqV3Locations({
    queryLat: opts.lat,
    queryLon: opts.lon,
    locations: parsedLocations.data.results,
    nowMs: opts.nowMs,
    maxDistanceKm: opts.maxDistanceKm,
    maxAgeMs: opts.maxAgeMs,
  }).slice(0, maxCandidateLookups);

  for (const location of candidates) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      break;
    }

    const latestUrl = `${OPENAQ_V3_BASE_URL}/locations/${encodeURIComponent(String(location.id))}/latest`;
    try {
      const latestRes = await fetchFn(latestUrl, {
        headers,
        signal: AbortSignal.timeout(remainingMs),
      });
      if (!latestRes.ok) {
        continue;
      }

      const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(await latestRes.json());
      if (!parsedLatest.success) {
        continue;
      }

      const decoded = decodeOpenAqV3MeasuredStation({
        queryLat: opts.lat,
        queryLon: opts.lon,
        location,
        latest: parsedLatest.data,
        nowMs: opts.nowMs,
        maxDistanceKm: opts.maxDistanceKm,
        maxAgeMs: opts.maxAgeMs,
      });
      if (decoded !== null) {
        return decoded;
      }
    } catch {
      if (deadlineMs - Date.now() <= 0) {
        break;
      }
      continue;
    }
  }

  return null;
}
