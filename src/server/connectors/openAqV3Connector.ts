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
 *   - Build OpenAQ v3 `/v3/locations` and `/v3/locations/{id}/latest` URLs
 *     without legacy v2 `sort`/`order` parameters
 *   - Validate OpenAQ v3 `/v3/locations` and `/v3/locations/{id}/latest`
 *     responses against strict Zod schemas (rejecting removed v2 shapes)
 *   - Pre-filter discovered locations by distance (10 km), supported pollutant
 *     sensors, and `datetimeLast` freshness, sorted by ascending Haversine distance
 *   - Cache sorted eligible location metadata per 0.01° coordinate cell in a
 *     bounded (256-entry LRU) in-memory TTL cache (15 min) with bypass support
 *   - Probe top eligible candidates in parallel (max 3 concurrent `/latest` calls,
 *     plus one optional second batch of up to 3) under a shared timeout signal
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
 *   - buildOpenAqV3LocationsUrl(), buildOpenAqV3LatestUrl()
 *   - selectEligibleOpenAqV3Locations()
 *   - clearOpenAqLocationCache(), getOpenAqLocationCacheSize()
 *   - decodeOpenAqV3MeasuredStation()
 *   - fetchMeasuredOpenAqStation()
 *
 * DEPENDENCIES:
 *   - zod
 *   - ../../utils/haversine.ts (haversineKilometers)
 *
 * DATA FLOW:
 *   Input: (lat, lon, apiKey, optional fetch/clock/threshold/cache overrides)
 *   Output: MeasuredAirQualityStation | null (null downgrades caller to modelled data)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to fix OpenAQ v2/v3 contract mismatch where v3 `/latest`
 *     flat `sensorsId` readings were ignored and empty readings were badged `measured`.
 *   - 2026-12-30: Replaced single-station legacy v2 sort query with shared v3
 *     multi-station URL builder (`limit=25`), added pre-filtering/Haversine sort,
 *     bounded 256-cell 15-min LRU location cache, and parallel `/latest` probing
 *     (up to 3 concurrent calls, plus 1 optional second batch).
 *   - 2027-01-01: Parsed `licenses`, `provider`, and `owner` in `OpenAqV3LocationSchema`,
 *     enforced fail-closed commercial license allowlist filtering in both
 *     `selectEligibleOpenAqV3Locations` and `decodeOpenAqV3MeasuredStation`, and
 *     replaced hardcoded attribution with dynamic upstream provider/owner/license fields.
 * ============================================================
 */

import { z } from 'zod';
import { haversineKilometers } from '../../utils/haversine.ts';

export const OPENAQ_V3_BASE_URL = 'https://api.openaq.org/v3' as const;
export const OPENAQ_DEFAULT_RADIUS_METERS = 10_000;
export const OPENAQ_DEFAULT_LOCATIONS_LIMIT = 25;
export const OPENAQ_DEFAULT_MAX_DISTANCE_KM = 10;
export const OPENAQ_DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OPENAQ_DEFAULT_TIMEOUT_MS = 10_000;
export const OPENAQ_DEFAULT_PARALLEL_CANDIDATES = 3;
export const OPENAQ_MAX_PARALLEL_CANDIDATES = 3;
export const OPENAQ_MAX_PROBE_BATCHES = 2;
export const OPENAQ_DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
export const OPENAQ_LOCATION_CACHE_MAX_ENTRIES = 256;
export const OPENAQ_GRID_CELL_DEGREES = 0.01;

export const OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST = [
  'CC BY 4.0',
  'CC BY 3.0',
  'CC0 1.0',
  'ODbL 1.0',
  'ODC-By 1.0',
  'US Public Domain',
] as const;

export type ApprovedOpenAqCommercialLicense =
  (typeof OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST)[number];

const NORMALIZED_COMMERCIAL_LICENSE_MAP = new Map<string, ApprovedOpenAqCommercialLicense>([
  ['CC BY 4.0', 'CC BY 4.0'],
  ['CC BY 4.0 DEED', 'CC BY 4.0'],
  ['CREATIVE COMMONS ATTRIBUTION 4.0', 'CC BY 4.0'],
  ['CREATIVE COMMONS ATTRIBUTION 4.0 INTERNATIONAL', 'CC BY 4.0'],
  ['CC BY 3.0', 'CC BY 3.0'],
  ['CC BY 3.0 UNPORTED', 'CC BY 3.0'],
  ['CC0 1.0', 'CC0 1.0'],
  ['CC0 1.0 UNIVERSAL', 'CC0 1.0'],
  ['ODBL 1.0', 'ODbL 1.0'],
  ['ODBL', 'ODbL 1.0'],
  ['OPEN DATABASE LICENSE 1.0', 'ODbL 1.0'],
  ['ODC BY 1.0', 'ODC-By 1.0'],
  ['US PUBLIC DOMAIN', 'US Public Domain'],
  ['U.S. PUBLIC DOMAIN', 'US Public Domain'],
  ['PUBLIC DOMAIN', 'US Public Domain'],
]);

const NON_COMMERCIAL_OR_RESTRICTED_PATTERN =
  /(?:\bNC\b|\bNON\s*COMMERCIAL\b|\bRESTRICTED\b|\bPROPRIETARY\b|\bALL\s+RIGHTS\s+RESERVED\b)/i;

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

const OpenAqV3LicenseDateSchema = z.union([OpenAqV3DateTimeSchema, z.literal('')]);

export const OpenAqV3EntitySchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]).optional().nullable(),
  name: z.string().optional().nullable(),
});

export const OpenAqV3LicenseAttributionSchema = z.union([
  z.object({
    name: z.string().optional().nullable(),
    url: z.string().optional().nullable(),
  }),
  z.string(),
]);

export const OpenAqV3LicenseSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]).optional().nullable(),
  name: z.string().optional().nullable(),
  attribution: OpenAqV3LicenseAttributionSchema.optional().nullable(),
  dateFrom: OpenAqV3LicenseDateSchema.optional().nullable(),
  dateTo: OpenAqV3LicenseDateSchema.optional().nullable(),
});

export const OpenAqV3CoordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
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
  provider: OpenAqV3EntitySchema.optional().nullable(),
  owner: OpenAqV3EntitySchema.optional().nullable(),
  licenses: z.array(OpenAqV3LicenseSchema).optional().nullable(),
  sensors: z.array(OpenAqV3SensorSchema).default([]),
});

export const OpenAqV3LocationsResponseSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  results: z.array(OpenAqV3LocationSchema),
});

export const OpenAqV3LatestResultItemSchema = z.object({
  datetime: OpenAqV3DateTimeSchema,
  value: z.number().nullable().optional(),
  sensorsId: z.union([z.number().int(), z.string().min(1)]),
  locationsId: z.union([z.number().int(), z.string().min(1)]).optional(),
  coordinates: OpenAqV3CoordinatesSchema.optional().nullable(),
});

export const OpenAqV3LatestResponseSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  results: z.array(OpenAqV3LatestResultItemSchema),
});

export type OpenAqV3License = z.infer<typeof OpenAqV3LicenseSchema>;
export type OpenAqV3Location = z.infer<typeof OpenAqV3LocationSchema>;
export type OpenAqV3LocationsResponse = z.infer<typeof OpenAqV3LocationsResponseSchema>;
export type OpenAqV3LatestResponse = z.infer<typeof OpenAqV3LatestResponseSchema>;

export type MeasuredPollutantParameters = Partial<Record<SupportedOpenAqParameter, number>>;

export interface MeasuredAirQualityLicense {
  id: number | string | null;
  name: ApprovedOpenAqCommercialLicense;
  attributionName: string | null;
  attributionUrl: string | null;
}

export interface MeasuredAirQualityStation {
  stationId: number | string;
  stationName: string;
  distanceKm: number;
  coordinates: [number, number];
  measuredAt: string;
  parameters: MeasuredPollutantParameters;
  unit: string;
  provider: string | null;
  owner: string | null;
  license: MeasuredAirQualityLicense;
  attribution: string;
  role: 'measured';
}

function extractIsoTimestamp(
  dt: z.infer<typeof OpenAqV3LicenseDateSchema> | null | undefined,
): string | null {
  if (!dt) return null;
  if (typeof dt === 'string') {
    const trimmed = dt.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  const trimmed = dt.utc.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeOptionalLabel(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeLicenseIdentifier(rawName: string): string {
  return rawName
    .trim()
    .toUpperCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function isLicenseActiveAt(license: OpenAqV3License, nowMs: number): boolean {
  const rawFrom = extractIsoTimestamp(license.dateFrom);
  if (rawFrom !== null) {
    const fromMs = Date.parse(rawFrom);
    if (!Number.isFinite(fromMs) || fromMs > nowMs) {
      return false;
    }
  }

  const rawTo = extractIsoTimestamp(license.dateTo);
  if (rawTo !== null) {
    const toMs = Date.parse(rawTo);
    if (!Number.isFinite(toMs) || toMs <= nowMs) {
      return false;
    }
  }

  return true;
}

function extractLicenseAttribution(license: OpenAqV3License): {
  attributionName: string | null;
  attributionUrl: string | null;
} {
  if (!license.attribution) {
    return { attributionName: null, attributionUrl: null };
  }
  if (typeof license.attribution === 'string') {
    return {
      attributionName: normalizeOptionalLabel(license.attribution),
      attributionUrl: null,
    };
  }
  return {
    attributionName: normalizeOptionalLabel(license.attribution.name),
    attributionUrl: normalizeOptionalLabel(license.attribution.url),
  };
}

/**
 * Fail-closed commercial license resolver for OpenAQ v3 locations.
 * Returns the first active allowlisted commercial license, or `null` if
 * licenses are missing, expired, not yet active, unknown, or non-commercial/restricted.
 */
export function resolveApprovedOpenAqLicense(
  location: OpenAqV3Location,
  nowMs: number = Date.now(),
): MeasuredAirQualityLicense | null {
  const licenses = location.licenses;
  if (!Array.isArray(licenses) || licenses.length === 0) {
    return null;
  }

  const activeLicenses = licenses.filter((entry) => isLicenseActiveAt(entry, nowMs));
  if (activeLicenses.length === 0) {
    return null;
  }

  // Fail closed if any currently active license carries an NC or restricted clause.
  for (const entry of activeLicenses) {
    const rawName = normalizeOptionalLabel(entry.name);
    if (!rawName) continue;
    const normalized = normalizeLicenseIdentifier(rawName);
    if (NON_COMMERCIAL_OR_RESTRICTED_PATTERN.test(normalized)) {
      return null;
    }
  }

  for (const entry of activeLicenses) {
    const rawName = normalizeOptionalLabel(entry.name);
    if (!rawName) continue;
    const normalized = normalizeLicenseIdentifier(rawName);
    const canonical = NORMALIZED_COMMERCIAL_LICENSE_MAP.get(normalized);
    if (!canonical) continue;

    const { attributionName, attributionUrl } = extractLicenseAttribution(entry);
    return {
      id: entry.id ?? null,
      name: canonical,
      attributionName,
      attributionUrl,
    };
  }

  return null;
}

/**
 * Formats dynamic upstream attribution crediting the upstream provider/owner
 * (never OpenAQ alone) alongside the active commercial license name.
 */
export function formatOpenAqAttribution(
  location: OpenAqV3Location,
  license: MeasuredAirQualityLicense,
): string {
  const providerName = normalizeOptionalLabel(location.provider?.name);
  const ownerName = normalizeOptionalLabel(location.owner?.name);
  const sourceParts: string[] = [];

  if (providerName) {
    sourceParts.push(providerName);
  }
  if (ownerName && ownerName.toLowerCase() !== providerName?.toLowerCase()) {
    sourceParts.push(ownerName);
  }
  if (sourceParts.length === 0 && license.attributionName) {
    sourceParts.push(license.attributionName);
  }
  if (sourceParts.length === 0) {
    sourceParts.push(normalizeOptionalLabel(location.name) ?? `Station ${location.id}`);
  }

  return `${sourceParts.join(' / ')} via OpenAQ (${license.name})`;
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
 * Pure decoder that enforces fail-closed commercial license compliance,
 * resolves v3 `sensorsId` readings against `location.sensors`, checks
 * canonical Haversine distance and 24h freshness, and enforces a strict
 * non-empty finite pollutant guard before returning a `measured` payload.
 */
export function decodeOpenAqV3MeasuredStation(
  opts: DecodeOpenAqOptions,
): MeasuredAirQualityStation | null {
  const nowMs = opts.nowMs ?? Date.now();
  const maxDistanceKm = opts.maxDistanceKm ?? OPENAQ_DEFAULT_MAX_DISTANCE_KM;
  const maxAgeMs = opts.maxAgeMs ?? OPENAQ_DEFAULT_MAX_AGE_MS;
  const { location, latest, queryLat, queryLon } = opts;

  const approvedLicense = resolveApprovedOpenAqLicense(location, nowMs);
  if (!approvedLicense) {
    return null;
  }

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

  const provider = normalizeOptionalLabel(location.provider?.name);
  const owner = normalizeOptionalLabel(location.owner?.name);

  return {
    stationId: location.id,
    stationName: location.name ?? `OpenAQ Station ${location.id}`,
    distanceKm: Number(distanceKm.toFixed(2)),
    coordinates: [location.coordinates.longitude, location.coordinates.latitude],
    measuredAt: new Date(resolvedMs).toISOString(),
    parameters,
    unit: 'µg/m³',
    provider,
    owner,
    license: approvedLicense,
    attribution: formatOpenAqAttribution(location, approvedLicense),
    role: 'measured',
  };
}

export interface BuildOpenAqLocationsUrlOptions {
  lat: number;
  lon: number;
  radiusMeters?: number;
  limit?: number;
}

/**
 * Shared OpenAQ v3 `/v3/locations` URL builder sending `coordinates`, `radius`,
 * and a multi-station `limit` (default 25) without legacy v2 `sort` or `order`.
 */
export function buildOpenAqV3LocationsUrl(opts: BuildOpenAqLocationsUrlOptions): string {
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const limit = Math.max(1, Math.floor(opts.limit ?? OPENAQ_DEFAULT_LOCATIONS_LIMIT));
  return `${OPENAQ_V3_BASE_URL}/locations?coordinates=${opts.lat},${opts.lon}&radius=${radiusMeters}&limit=${limit}`;
}

/**
 * Shared OpenAQ v3 `/v3/locations/{id}/latest` URL builder.
 */
export function buildOpenAqV3LatestUrl(locationId: number | string): string {
  return `${OPENAQ_V3_BASE_URL}/locations/${encodeURIComponent(String(locationId))}/latest`;
}

export interface RankedOpenAqV3Location {
  location: OpenAqV3Location;
  distanceKm: number;
}

export interface SelectEligibleOpenAqLocationsOptions {
  queryLat: number;
  queryLon: number;
  locations: readonly OpenAqV3Location[];
  nowMs?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
}

function hasSupportedOpenAqSensor(location: OpenAqV3Location): boolean {
  return location.sensors.some((sensor) => normalizeParameterName(sensor.parameter.name) !== null);
}

function isLocationDatetimeLastFresh(
  location: OpenAqV3Location,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  const rawIso = extractIsoTimestamp(location.datetimeLast);
  if (!rawIso) return false;
  const lastMs = Date.parse(rawIso);
  return Number.isFinite(lastMs) && lastMs > 0 && nowMs - lastMs <= maxAgeMs;
}

/**
 * Pre-filters discovered OpenAQ v3 locations by commercial license allowlist
 * (fail-closed), `maxDistanceKm` (default 10 km), supported pollutant sensors
 * in `SUPPORTED_OPENAQ_PARAMETERS`, and `datetimeLast` freshness, then sorts
 * them by ascending canonical `haversineKilometers` distance.
 */
export function selectEligibleOpenAqV3Locations(
  opts: SelectEligibleOpenAqLocationsOptions,
): RankedOpenAqV3Location[] {
  const nowMs = opts.nowMs ?? Date.now();
  const maxDistanceKm = opts.maxDistanceKm ?? OPENAQ_DEFAULT_MAX_DISTANCE_KM;
  const maxAgeMs = opts.maxAgeMs ?? OPENAQ_DEFAULT_MAX_AGE_MS;

  const eligible: RankedOpenAqV3Location[] = [];
  for (const location of opts.locations) {
    if (resolveApprovedOpenAqLicense(location, nowMs) === null) {
      continue;
    }
    const distanceKm = haversineKilometers(
      opts.queryLat,
      opts.queryLon,
      location.coordinates.latitude,
      location.coordinates.longitude,
    );
    if (!Number.isFinite(distanceKm) || distanceKm > maxDistanceKm) {
      continue;
    }
    if (!hasSupportedOpenAqSensor(location)) {
      continue;
    }
    if (!isLocationDatetimeLastFresh(location, nowMs, maxAgeMs)) {
      continue;
    }
    eligible.push({ location, distanceKm });
  }

  eligible.sort((a, b) => a.distanceKm - b.distanceKm);
  return eligible;
}

/**
 * Fallback selector used by contract probes when no station satisfies strict
 * freshness/sensor eligibility: prefers the closest location with a supported
 * pollutant sensor, otherwise the closest location overall.
 */
export function selectFallbackOpenAqV3Location(
  queryLat: number,
  queryLon: number,
  locations: readonly OpenAqV3Location[],
): OpenAqV3Location | null {
  if (locations.length === 0) return null;
  const ranked = locations
    .map((location) => ({
      location,
      hasSupported: hasSupportedOpenAqSensor(location),
      distanceKm: haversineKilometers(
        queryLat,
        queryLon,
        location.coordinates.latitude,
        location.coordinates.longitude,
      ),
    }))
    .sort((a, b) => {
      if (a.hasSupported !== b.hasSupported) {
        return a.hasSupported ? -1 : 1;
      }
      return a.distanceKm - b.distanceKm;
    });
  return ranked[0]?.location ?? null;
}

interface LocationCacheEntry {
  locations: OpenAqV3Location[];
  expiresAtMs: number;
}

function roundToGridCell(coord: number): string {
  const rounded = Math.round(coord / OPENAQ_GRID_CELL_DEGREES) * OPENAQ_GRID_CELL_DEGREES;
  const normalized = rounded === 0 ? 0 : rounded;
  return normalized.toFixed(2);
}

function buildLocationCacheKey(
  lat: number,
  lon: number,
  radiusMeters: number,
  limit: number,
  maxDistanceKm: number,
): string {
  return `${roundToGridCell(lat)},${roundToGridCell(lon)}:r${radiusMeters}:l${limit}:d${maxDistanceKm}`;
}

class BoundedOpenAqLocationCache {
  private readonly entries = new Map<string, LocationCacheEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = OPENAQ_LOCATION_CACHE_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  get(key: string, nowMs: number): OpenAqV3Location[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (nowMs >= entry.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.locations;
  }

  set(key: string, locations: OpenAqV3Location[], nowMs: number, ttlMs: number): void {
    if (ttlMs <= 0) return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      locations,
      expiresAtMs: nowMs + ttlMs,
    });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

const openAqLocationCache = new BoundedOpenAqLocationCache(OPENAQ_LOCATION_CACHE_MAX_ENTRIES);

/** Clears the in-memory OpenAQ v3 location discovery cache (intended for tests). */
export function clearOpenAqLocationCache(): void {
  openAqLocationCache.clear();
}

/** Returns the current number of grid cells cached in memory (intended for tests/diagnostics). */
export function getOpenAqLocationCacheSize(): number {
  return openAqLocationCache.size;
}

export interface FetchOpenAqStationOptions {
  lat: number;
  lon: number;
  apiKey: string;
  radiusMeters?: number;
  limit?: number;
  maxDistanceKm?: number;
  maxAgeMs?: number;
  timeoutMs?: number;
  nowMs?: number;
  parallelCandidates?: number;
  cacheTtlMs?: number;
  bypassCache?: boolean;
  fetchImpl?: typeof fetch;
}

async function probeCandidateBatch(
  batch: readonly RankedOpenAqV3Location[],
  params: {
    queryLat: number;
    queryLon: number;
    headers: Record<string, string>;
    signal: AbortSignal;
    fetchFn: typeof fetch;
    nowMs: number;
    maxDistanceKm: number;
    maxAgeMs: number;
  },
): Promise<MeasuredAirQualityStation | null> {
  if (batch.length === 0 || params.signal.aborted) {
    return null;
  }

  const settled = await Promise.allSettled(
    batch.map(async ({ location }) => {
      const latestUrl = buildOpenAqV3LatestUrl(location.id);
      const latestRes = await params.fetchFn(latestUrl, {
        headers: params.headers,
        signal: params.signal,
      });
      if (!latestRes.ok) {
        return null;
      }

      const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(await latestRes.json());
      if (!parsedLatest.success) {
        return null;
      }

      return decodeOpenAqV3MeasuredStation({
        queryLat: params.queryLat,
        queryLon: params.queryLon,
        location,
        latest: parsedLatest.data,
        nowMs: params.nowMs,
        maxDistanceKm: params.maxDistanceKm,
        maxAgeMs: params.maxAgeMs,
      });
    }),
  );

  // Batch is pre-sorted by ascending distanceKm; first fulfilled non-null is the closest valid station.
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled' && outcome.value !== null) {
      return outcome.value;
    }
  }
  return null;
}

/**
 * Fetches nearby OpenAQ v3 stations (reusing the bounded per-grid-cell TTL cache
 * unless bypassed), probes the top eligible candidates in parallel under a shared
 * timeout signal (at most 3 concurrent `/latest` calls, with one optional second
 * batch of up to 3), and returns the closest verified `MeasuredAirQualityStation`
 * or `null` on schema mismatch, stale/distant stations, or empty reading sets.
 */
export async function fetchMeasuredOpenAqStation(
  opts: FetchOpenAqStationOptions,
): Promise<MeasuredAirQualityStation | null> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const radiusMeters = opts.radiusMeters ?? OPENAQ_DEFAULT_RADIUS_METERS;
  const limit = Math.max(1, Math.floor(opts.limit ?? OPENAQ_DEFAULT_LOCATIONS_LIMIT));
  const maxDistanceKm = opts.maxDistanceKm ?? OPENAQ_DEFAULT_MAX_DISTANCE_KM;
  const maxAgeMs = opts.maxAgeMs ?? OPENAQ_DEFAULT_MAX_AGE_MS;
  const timeoutMs = opts.timeoutMs ?? OPENAQ_DEFAULT_TIMEOUT_MS;
  const nowMs = opts.nowMs ?? Date.now();
  const cacheTtlMs = opts.cacheTtlMs ?? OPENAQ_DEFAULT_CACHE_TTL_MS;
  const bypassCache = opts.bypassCache ?? false;
  const batchSize = Math.min(
    OPENAQ_MAX_PARALLEL_CANDIDATES,
    Math.max(1, Math.floor(opts.parallelCandidates ?? OPENAQ_DEFAULT_PARALLEL_CANDIDATES)),
  );
  const headers = { 'X-API-Key': opts.apiKey };
  const signal = AbortSignal.timeout(timeoutMs);

  const cacheKey = buildLocationCacheKey(opts.lat, opts.lon, radiusMeters, limit, maxDistanceKm);
  let rankedCandidates: RankedOpenAqV3Location[];

  const cachedLocations = bypassCache ? undefined : openAqLocationCache.get(cacheKey, nowMs);
  if (cachedLocations !== undefined) {
    rankedCandidates = selectEligibleOpenAqV3Locations({
      queryLat: opts.lat,
      queryLon: opts.lon,
      locations: cachedLocations,
      nowMs,
      maxDistanceKm,
      maxAgeMs,
    });
  } else {
    const locationsUrl = buildOpenAqV3LocationsUrl({
      lat: opts.lat,
      lon: opts.lon,
      radiusMeters,
      limit,
    });
    const locRes = await fetchFn(locationsUrl, {
      headers,
      signal,
    });
    if (!locRes.ok) {
      return null;
    }

    const parsedLocations = OpenAqV3LocationsResponseSchema.safeParse(await locRes.json());
    if (!parsedLocations.success) {
      return null;
    }

    rankedCandidates = selectEligibleOpenAqV3Locations({
      queryLat: opts.lat,
      queryLon: opts.lon,
      locations: parsedLocations.data.results,
      nowMs,
      maxDistanceKm,
      maxAgeMs,
    });

    if (!bypassCache) {
      openAqLocationCache.set(
        cacheKey,
        rankedCandidates.map((entry) => entry.location),
        nowMs,
        cacheTtlMs,
      );
    }
  }

  if (rankedCandidates.length === 0) {
    return null;
  }

  const probeParams = {
    queryLat: opts.lat,
    queryLon: opts.lon,
    headers,
    signal,
    fetchFn,
    nowMs,
    maxDistanceKm,
    maxAgeMs,
  };

  for (let batchIndex = 0; batchIndex < OPENAQ_MAX_PROBE_BATCHES; batchIndex += 1) {
    const start = batchIndex * batchSize;
    const batch = rankedCandidates.slice(start, start + batchSize);
    if (batch.length === 0) {
      break;
    }

    const winner = await probeCandidateBatch(batch, probeParams);
    if (winner !== null) {
      return winner;
    }
  }

  return null;
}
