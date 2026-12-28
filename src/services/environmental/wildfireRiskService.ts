/**
 * ============================================================
 * FILE: src/services/environmental/wildfireRiskService.ts
 * PURPOSE:
 *   Query bounded NASA FIRMS-compatible fire evidence and aggregate
 *   a deterministic wildfire exposure score for one parcel, optionally
 *   enriched with Phase 2 SANBI BGIS WUI fuel-load and Open-Meteo wind
 *   modifiers gated behind `WILDFIRE_BIOPHYSICAL_ENABLED`.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject Null Island.
 *   - Fetch live NASA FIRMS detections via the shared server firmsClient
 *     (never defaulting to a relative '/api/context/fires' URL).
 *   - Apply timeout and response-size bounds to all upstream queries.
 *   - Parse GeoJSON or CSV FIRMS responses including acq_date, acq_time,
 *     acq_datetime, and bright_ti4 without fabricating detections.
 *   - Exclude the 72-hour active window from 5-year historical counts.
 *   - Combine FIRMS proximity, non-overlapping history, SANBI WUI fuel load,
 *     and Open-Meteo wind exposure with deterministic fallback on partial outages.
 *   - Produce explicit Tier-1 provenance and fail-closed UNAVAILABLE states.
 *
 * ARCHITECTURE ROLE:
 *   Environmental domain service reused by the Express route and focused tests.
 *
 * KEY ELEMENTS:
 *   - queryWildfireRisk()
 *   - aggregateWildfireRiskScore()
 *   - validateEnvironmentalCoordinates()
 *   - BiophysicalScoreInputs
 *
 * DEPENDENCIES:
 *   - ./firmsClient (shared NASA FIRMS transport and timestamp normalizer)
 *   - ./sanbiWuiAdapter (SANBI BGIS WUI distance and fuel-load classifier)
 *   - ./openMeteoWindAdapter (Open-Meteo wind exposure and downwind check)
 *   - FirmsFireProvider attribution and haversine geodesic distance.
 *
 * DATA FLOW:
 *   Input: parcel query, optional fetch/clock/timeout/biophysical dependencies.
 *   Output: EnvironmentalRiskResult with bounded FIRMS and biophysical evidence.
 *
 * CHANGE NOTES:
 *   - Phase 1: Removed relative '/api/context/fires' default, wired shared
 *     firmsClient, added acq_time/bright_ti4 parsing, eliminated 72h active
 *     double-counting in historicalFiresWithin5Km.
 *   - Phase 2: Added server-flag gated SANBI WUI and Open-Meteo wind modifiers
 *     with deterministic scoring weights and explicit per-source availability.
 *
 * AI AGENT NOTES:
 *   - Never turn a NASA FIRMS failure or missing FIRMS_MAP_KEY into zero fires.
 *   - Never fabricate 0 m WUI distance, LOW fuel, or 0 km/h wind on outage.
 *   - Keep all distance calculations in WGS84 geodesic space.
 * ============================================================
 */

import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import { haversineKilometersLngLat } from '@/utils/haversine';
import {
  FirmsClientError,
  combineFirmsAcquisitionDateTime,
  fetchFirmsGeoJson,
} from './firmsClient';
import {
  OPEN_METEO_WIND_ATTRIBUTION,
  OPEN_METEO_WIND_SOURCE_ID,
  isWindBlowingTowardParcel,
  queryOpenMeteoWind,
  type OpenMeteoWindAssessment,
  type OpenMeteoWindDependencies,
} from './openMeteoWindAdapter';
import {
  SANBI_BGIS_ATTRIBUTION,
  SANBI_BGIS_SOURCE_ID,
  querySanbiWuiFuel,
  type SanbiWuiAssessment,
  type SanbiWuiDependencies,
} from './sanbiWuiAdapter';
import type {
  BiophysicalWildfireFactors,
  EnvironmentalRiskQuery,
  EnvironmentalRiskResult,
  FirmsHotspot,
  WildfireFuelLoadClass,
} from '@/types/environmentalRisk';

const DEFAULT_TIMEOUT_MS = 4_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const ACTIVE_WINDOW_HOURS = 72;
const HISTORICAL_WINDOW_YEARS = 5;
const PROXIMITY_RADIUS_KM = 10;
const HISTORICAL_RADIUS_KM = 5;
const FIRMS_ATTRIBUTION = new FirmsFireProvider().defaultAttribution;

/**
 * Documented scoring weights for composite wildfire risk (0–100):
 * - Base FIRMS proximity (0–50): linear decay from 50 at 0 km to 0 at 10 km.
 * - Base FIRMS active count within 10 km (0–30): 10 pts per active hotspot (max 30).
 * - Base FIRMS non-overlapping 5-year history within 5 km (0–20): 4 pts per fire (max 20).
 * - Phase 2 WUI fuel-load & boundary proximity modifier (0–30):
 *     fuel class base (VERY_HIGH: 22, HIGH: 16, MODERATE: 9, LOW: 2)
 *     + WUI boundary proximity bonus (<=100 m: +8, <=300 m: +5, <=1000 m: +2).
 * - Phase 2 Fire-weather wind modifier (0–20):
 *     sustained/gust wind score (EXTREME: 15, HIGH: 11, MODERATE: 6, mild >=10 km/h: 2)
 *     + downwind active-fire alignment bonus (+5 when wind >=20 km/h or gusts >=30 km/h
 *       blows from an active hotspot toward the parcel).
 * Final score is clamped to [0, 100]. Unavailable biophysical inputs contribute 0
 * without fabricating values.
 */
export const WILDFIRE_SCORE_WEIGHTS = {
  firmsProximityMax: 50,
  firmsActiveMax: 30,
  firmsHistoricalMax: 20,
  wuiFuelMax: 30,
  windExposureMax: 20,
  fuelBaseByClass: {
    VERY_HIGH: 22,
    HIGH: 16,
    MODERATE: 9,
    LOW: 2,
  } as Record<WildfireFuelLoadClass, number>,
} as const;

export interface BiophysicalScoreInputs {
  wuiDistanceMeters?: number | null;
  fuelLoadClass?: WildfireFuelLoadClass | null;
  windSpeedKmh?: number | null;
  windGustsKmh?: number | null;
  windBlowingTowardParcel?: boolean;
}

export interface WildfireRiskDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  firmsApiKey?: string;
  /** Explicit override for Phase 2 biophysical gate (defaults to WILDFIRE_BIOPHYSICAL_ENABLED === 'true'). */
  biophysicalEnabled?: boolean;
  sanbiFetcher?: (coords: [number, number], deps?: SanbiWuiDependencies) => Promise<SanbiWuiAssessment>;
  windFetcher?: (coords: [number, number], deps?: OpenMeteoWindDependencies) => Promise<OpenMeteoWindAssessment>;
  sanbiDeps?: SanbiWuiDependencies;
  windDeps?: OpenMeteoWindDependencies;
}

export class EnvironmentalRiskInputError extends Error {
  public readonly code = 'INVALID_COORDINATES';

  public constructor(message: string) {
    super(message);
    this.name = 'EnvironmentalRiskInputError';
  }
}

export class EnvironmentalRiskUpstreamError extends Error {
  public readonly reason: 'timeout' | 'upstream_error' | 'invalid_response';

  public constructor(reason: EnvironmentalRiskUpstreamError['reason'], message: string) {
    super(message);
    this.name = 'EnvironmentalRiskUpstreamError';
    this.reason = reason;
  }
}

export function isBiophysicalWildfireEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  const raw = (process.env.WILDFIRE_BIOPHYSICAL_ENABLED ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function validateEnvironmentalCoordinates(coordinates: unknown): asserts coordinates is [number, number] {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !Number.isFinite(coordinates[0]) ||
    !Number.isFinite(coordinates[1])
  ) {
    throw new EnvironmentalRiskInputError('Coordinates must be finite EPSG:4326 [longitude, latitude] values.');
  }

  const [longitude, latitude] = coordinates;
  if (Math.abs(longitude) < 0.001 && Math.abs(latitude) < 0.001) {
    throw new EnvironmentalRiskInputError('Null-Island coordinates [0, 0] are not valid parcel coordinates.');
  }
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new EnvironmentalRiskInputError('Coordinates are outside EPSG:4326 longitude/latitude bounds.');
  }
}

function computeWuiModifier(biophysical?: BiophysicalScoreInputs | null): number {
  if (!biophysical?.fuelLoadClass) return 0;
  const base = WILDFIRE_SCORE_WEIGHTS.fuelBaseByClass[biophysical.fuelLoadClass] ?? 0;
  const dist = biophysical.wuiDistanceMeters;
  let proximityBonus = 0;
  if (typeof dist === 'number' && Number.isFinite(dist)) {
    if (dist <= 100) proximityBonus = 8;
    else if (dist <= 300) proximityBonus = 5;
    else if (dist <= 1000) proximityBonus = 2;
  }
  return Math.min(WILDFIRE_SCORE_WEIGHTS.wuiFuelMax, base + proximityBonus);
}

function computeWindModifier(
  activeWithin10Km: number,
  biophysical?: BiophysicalScoreInputs | null,
): number {
  const speed = biophysical?.windSpeedKmh;
  if (typeof speed !== 'number' || !Number.isFinite(speed)) return 0;
  const gusts = typeof biophysical?.windGustsKmh === 'number' && Number.isFinite(biophysical.windGustsKmh)
    ? biophysical.windGustsKmh
    : speed;

  let base = 0;
  if (speed >= 50 || gusts >= 70) base = 15;
  else if (speed >= 35 || gusts >= 50) base = 11;
  else if (speed >= 20 || gusts >= 30) base = 6;
  else if (speed >= 10) base = 2;

  const downwindBonus =
    activeWithin10Km > 0 &&
    biophysical?.windBlowingTowardParcel === true &&
    (speed >= 20 || gusts >= 30)
      ? 5
      : 0;

  return Math.min(WILDFIRE_SCORE_WEIGHTS.windExposureMax, base + downwindBonus);
}

export function aggregateWildfireRiskScore(
  nearestDistanceKm: number | null,
  activeWithin10Km: number,
  historicalWithin5Km: number,
  biophysical?: BiophysicalScoreInputs | null,
): number {
  const proximityScore = nearestDistanceKm === null
    ? 0
    : Math.max(0, Math.round((1 - nearestDistanceKm / PROXIMITY_RADIUS_KM) * WILDFIRE_SCORE_WEIGHTS.firmsProximityMax));
  const activeScore = Math.min(WILDFIRE_SCORE_WEIGHTS.firmsActiveMax, activeWithin10Km * 10);
  const historicalScore = Math.min(WILDFIRE_SCORE_WEIGHTS.firmsHistoricalMax, historicalWithin5Km * 4);
  const wuiModifier = computeWuiModifier(biophysical);
  const windModifier = computeWindModifier(activeWithin10Km, biophysical);
  return Math.min(100, proximityScore + activeScore + historicalScore + wuiModifier + windModifier);
}

function riskTier(score: number): Exclude<EnvironmentalRiskResult['riskTier'], 'UNAVAILABLE'> {
  if (score >= 75) return 'EXTREME';
  if (score >= 50) return 'HIGH';
  if (score >= 25) return 'MODERATE';
  return 'LOW';
}

function parseNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeHotspot(raw: Record<string, unknown>, index: number): FirmsHotspot | null {
  const geometry = raw.geometry as { coordinates?: unknown } | undefined;
  const properties = (raw.properties as Record<string, unknown> | undefined) || raw;
  const coordinates = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [
    properties.longitude ?? properties.lon ?? properties.lng,
    properties.latitude ?? properties.lat,
  ];
  const longitude = parseNumber(coordinates[0]);
  const latitude = parseNumber(coordinates[1]);

  const rawAcqDatetime =
    typeof properties.acq_datetime === 'string' && properties.acq_datetime.trim()
      ? properties.acq_datetime.trim()
      : null;
  const combinedAcq =
    rawAcqDatetime
    ?? combineFirmsAcquisitionDateTime(properties.acq_date, properties.acq_time)
    ?? (typeof properties.acquisitionDate === 'string' && properties.acquisitionDate.trim()
      ? properties.acquisitionDate.trim()
      : null);

  if (
    longitude === undefined ||
    latitude === undefined ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90 ||
    !combinedAcq
  ) {
    return null;
  }

  return {
    id: String(raw.id ?? properties.id ?? `firms-${index}`),
    coordinates: [longitude, latitude],
    confidence: properties.confidence === undefined ? undefined : String(properties.confidence),
    brightnessKelvin: parseNumber(
      properties.bright_ti4 ?? properties.brightness ?? properties.brightness_kelvin,
    ),
    acquisitionDate: combinedAcq,
    satellite: properties.satellite === undefined ? undefined : String(properties.satellite),
  };
}

function parseCsv(text: string): FirmsHotspot[] {
  const [headerLine, ...rows] = text.trim().split(/\r?\n/);
  if (!headerLine || rows.length === 0) return [];
  const headers = headerLine.split(',').map((header) => header.trim().toLowerCase());
  return rows.map((row, index) => {
    const values = row.split(',');
    const raw = Object.fromEntries(headers.map((header, valueIndex) => [header, values[valueIndex]?.trim()]));
    return normalizeHotspot(raw, index);
  }).filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
}

async function readBoundedResponse(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response exceeded the size limit.');
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response exceeded the size limit.');
  }
  return text;
}

function parseResponse(text: string, contentType: string | null): FirmsHotspot[] {
  try {
    if (contentType?.includes('json') || text.trimStart().startsWith('{')) {
      const payload = JSON.parse(text) as { features?: unknown[] };
      if (!Array.isArray(payload.features)) {
        throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS JSON response did not contain features.');
      }
      return payload.features
        .map((feature, index) => normalizeHotspot((feature || {}) as Record<string, unknown>, index))
        .filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
    }
    return parseCsv(text);
  } catch (error) {
    if (error instanceof EnvironmentalRiskUpstreamError) throw error;
    throw new EnvironmentalRiskUpstreamError('invalid_response', 'FIRMS response could not be parsed.');
  }
}

function unavailableResult(
  query: EnvironmentalRiskQuery,
  now: Date,
  endpoint: string,
  reason: EnvironmentalRiskResult['unavailableReason'],
): EnvironmentalRiskResult {
  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt: now.toISOString(),
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint,
    },
  };
}

async function fetchHotspotsFromEndpoint(
  endpoint: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ hotspots: FirmsHotspot[]; endpoint: string }> {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(endpoint, { signal });
  } catch (error) {
    if (
      signal.aborted
      || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      throw new EnvironmentalRiskUpstreamError('timeout', 'FIRMS request timed out.');
    }
    throw new EnvironmentalRiskUpstreamError('upstream_error', 'FIRMS upstream request failed.');
  }
  if (!response.ok) {
    throw new EnvironmentalRiskUpstreamError('upstream_error', `FIRMS returned HTTP ${response.status}.`);
  }
  const text = await readBoundedResponse(response);
  return {
    hotspots: parseResponse(text, response.headers.get('content-type')),
    endpoint,
  };
}

async function fetchHotspots(
  dependencies: WildfireRiskDependencies,
  timeoutMs: number,
): Promise<{ hotspots: FirmsHotspot[]; endpoint: string }> {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const configuredEndpoint = (dependencies.endpoint ?? process.env.FIRMS_API_URL ?? '').trim();

  if (configuredEndpoint) {
    return fetchHotspotsFromEndpoint(configuredEndpoint, fetchImpl, timeoutMs);
  }

  // No FIRMS_API_URL configured: call shared server NASA FIRMS module directly using FIRMS_MAP_KEY.
  try {
    const { collection, endpoint } = await fetchFirmsGeoJson({
      apiKey: dependencies.firmsApiKey ?? process.env.FIRMS_MAP_KEY,
      fetchImpl,
      timeoutMs,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    const hotspots = collection.features
      .map((feature, index) => normalizeHotspot(feature as unknown as Record<string, unknown>, index))
      .filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
    return { hotspots, endpoint };
  } catch (error) {
    if (error instanceof FirmsClientError) {
      const reason: EnvironmentalRiskUpstreamError['reason'] =
        error.reason === 'timeout'
          ? 'timeout'
          : error.reason === 'invalid_response'
            ? 'invalid_response'
            : 'upstream_error';
      throw new EnvironmentalRiskUpstreamError(reason, error.message);
    }
    throw new EnvironmentalRiskUpstreamError('upstream_error', 'NASA FIRMS direct query failed.');
  }
}

export async function queryWildfireRisk(
  query: EnvironmentalRiskQuery,
  dependencies: WildfireRiskDependencies = {},
): Promise<EnvironmentalRiskResult> {
  validateEnvironmentalCoordinates(query.coordinates);
  if (!query.parcelSg26.trim()) {
    throw new EnvironmentalRiskInputError('parcelSg26 is required.');
  }

  const now = dependencies.now?.() ?? new Date();
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fallbackEndpointLabel = (dependencies.endpoint ?? process.env.FIRMS_API_URL ?? '').trim()
    || 'nasa-firms-direct';

  let hotspots: FirmsHotspot[];
  let resolvedEndpoint: string;
  try {
    const fetched = await fetchHotspots(dependencies, timeoutMs);
    hotspots = fetched.hotspots;
    resolvedEndpoint = fetched.endpoint;
  } catch (error) {
    if (error instanceof EnvironmentalRiskUpstreamError) {
      return unavailableResult(query, now, fallbackEndpointLabel, error.reason);
    }
    return unavailableResult(query, now, fallbackEndpointLabel, 'upstream_error');
  }

  const activeSince = now.getTime() - ACTIVE_WINDOW_HOURS * 60 * 60 * 1000;
  const historicalSince = now.getTime() - HISTORICAL_WINDOW_YEARS * 365 * 24 * 60 * 60 * 1000;

  const activeHotspots = hotspots.filter((hotspot) => {
    const acquiredAt = Date.parse(hotspot.acquisitionDate);
    const distance = haversineKilometersLngLat(query.coordinates, hotspot.coordinates);
    return Number.isFinite(acquiredAt)
      && acquiredAt <= now.getTime()
      && acquiredAt >= activeSince
      && distance <= PROXIMITY_RADIUS_KM;
  });

  // Strictly exclude the 72-hour active window from 5-year historical counts (zero double-counting).
  const historicalFiresWithin5Km = hotspots.filter((hotspot) => {
    const acquiredAt = Date.parse(hotspot.acquisitionDate);
    return Number.isFinite(acquiredAt)
      && acquiredAt < activeSince
      && acquiredAt >= historicalSince
      && haversineKilometersLngLat(query.coordinates, hotspot.coordinates) <= HISTORICAL_RADIUS_KM;
  }).length;

  let nearestDistanceKm: number | null = null;
  let nearestHotspot: FirmsHotspot | null = null;
  for (const hotspot of activeHotspots) {
    const distance = haversineKilometersLngLat(query.coordinates, hotspot.coordinates);
    if (nearestDistanceKm === null || distance < nearestDistanceKm) {
      nearestDistanceKm = distance;
      nearestHotspot = hotspot;
    }
  }

  // Phase 2: Biophysical SANBI WUI & Open-Meteo wind enrichment (server-flag gated)
  let wuiDistanceMeters: number | null = null;
  let biophysicalFactors: BiophysicalWildfireFactors | undefined;
  let biophysicalScoreInputs: BiophysicalScoreInputs | null = null;

  if (isBiophysicalWildfireEnabled(dependencies.biophysicalEnabled)) {
    const runSanbi = dependencies.sanbiFetcher ?? querySanbiWuiFuel;
    const runWind = dependencies.windFetcher ?? queryOpenMeteoWind;

    const [sanbiAssessment, windAssessment] = await Promise.all([
      runSanbi(query.coordinates, {
        now: () => now,
        ...dependencies.sanbiDeps,
      }).catch((): SanbiWuiAssessment => ({
        available: false,
        wuiDistanceMeters: null,
        fuelLoadClass: null,
        sourceId: SANBI_BGIS_SOURCE_ID,
        attribution: SANBI_BGIS_ATTRIBUTION,
        unavailableReason: 'upstream_error',
      })),
      runWind(query.coordinates, {
        now: () => now,
        ...dependencies.windDeps,
      }).catch((): OpenMeteoWindAssessment => ({
        available: false,
        windSpeedKmh: null,
        windDirectionDegrees: null,
        windGustsKmh: null,
        windExposureTier: null,
        sourceId: OPEN_METEO_WIND_SOURCE_ID,
        attribution: OPEN_METEO_WIND_ATTRIBUTION,
        unavailableReason: 'upstream_error',
      })),
    ]);

    wuiDistanceMeters = sanbiAssessment.available ? sanbiAssessment.wuiDistanceMeters : null;

    const windBlowingTowardParcel =
      windAssessment.available && nearestHotspot
        ? isWindBlowingTowardParcel(
            nearestHotspot.coordinates,
            query.coordinates,
            windAssessment.windDirectionDegrees,
          )
        : undefined;

    biophysicalFactors = {
      fuelLoadClass: sanbiAssessment.available ? sanbiAssessment.fuelLoadClass : null,
      vegetationType: sanbiAssessment.available ? sanbiAssessment.vegetationType : undefined,
      windSpeedKmh: windAssessment.available ? windAssessment.windSpeedKmh : null,
      windDirectionDegrees: windAssessment.available ? windAssessment.windDirectionDegrees : null,
      windGustsKmh: windAssessment.available ? windAssessment.windGustsKmh : null,
      windExposureTier: windAssessment.available ? windAssessment.windExposureTier : null,
      windBlowingTowardParcel,
      availability: {
        sanbiWui: {
          status: sanbiAssessment.available ? 'available' : 'unavailable',
          sourceId: sanbiAssessment.sourceId,
          attribution: sanbiAssessment.attribution,
          unavailableReason: sanbiAssessment.unavailableReason,
        },
        openMeteoWind: {
          status: windAssessment.available ? 'available' : 'unavailable',
          sourceId: windAssessment.sourceId,
          attribution: windAssessment.attribution,
          unavailableReason: windAssessment.unavailableReason,
        },
      },
    };

    biophysicalScoreInputs = {
      wuiDistanceMeters,
      fuelLoadClass: biophysicalFactors.fuelLoadClass,
      windSpeedKmh: biophysicalFactors.windSpeedKmh,
      windGustsKmh: biophysicalFactors.windGustsKmh,
      windBlowingTowardParcel,
    };
  }

  const score = aggregateWildfireRiskScore(
    nearestDistanceKm,
    activeHotspots.length,
    historicalFiresWithin5Km,
    biophysicalScoreInputs,
  );

  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: score,
    riskTier: riskTier(score),
    nearestFireDistanceMeters: nearestDistanceKm === null ? null : Math.round(nearestDistanceKm * 1000),
    activeFiresWithin10km: activeHotspots.length,
    historicalFiresWithin5km: historicalFiresWithin5Km,
    activeHotspots,
    wuiDistanceMeters,
    ...(biophysicalFactors ? { biophysicalFactors } : {}),
    dataAvailability: 'available',
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt: now.toISOString(),
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint: resolvedEndpoint,
    },
  };
}
