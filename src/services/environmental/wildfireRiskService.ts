/**
 * ============================================================
 * FILE: src/services/environmental/wildfireRiskService.ts
 * PURPOSE:
 *   Query bounded NASA FIRMS-compatible fire evidence and aggregate
 *   a deterministic wildfire proximity score for one parcel.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject Null Island.
 *   - Apply timeout and response-size bounds to the FIRMS query.
 *   - Parse GeoJSON or CSV FIRMS responses without fabricating detections.
 *   - Produce explicit Tier-1 provenance and unavailable states.
 *
 * ARCHITECTURE ROLE:
 *   Environmental domain service reused by the Express route and focused tests.
 *
 * KEY ELEMENTS:
 *   - queryWildfireRisk()
 *   - aggregateWildfireRiskScore()
 *   - validateEnvironmentalCoordinates()
 *
 * DEPENDENCIES:
 *   - FirmsFireProvider attribution and existing geospatial provider patterns.
 *   - Fetch-compatible upstream transport.
 *
 * DATA FLOW:
 *   Input: parcel query, optional fetch/clock/timeout dependencies.
 *   Output: EnvironmentalRiskResult with bounded FIRMS evidence.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Uses shared server-side in-process FIRMS loader by default
 *     (eliminating relative loopback URLs), combines acq_date/acq_time and reads
 *     bright_ti4, and excludes active 72h hotspots from historicalFiresWithin5Km.
 *   - Missing or unavailable upstream data yields null score and UNAVAILABLE tier.
 *
 * AI AGENT NOTES:
 *   - Never turn an upstream failure into zero fires.
 *   - Keep all distance calculations in WGS84 geodesic space.
 * ============================================================
 */

import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import {
  OpenMeteoWeatherProvider,
  type OpenMeteoWeatherObservation,
} from '@/services/geospatialProviders/OpenMeteoWeatherProvider';
import {
  FirmsLoaderError,
  IN_PROCESS_FIRMS_PROVENANCE_ENDPOINT,
  buildFirmsIsoDatetime,
  loadFirmsRecords,
  type FirmsNormalizedRecord,
} from '@/server/services/firmsLoader';
import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from '@/services/infrastructure/nearestFireStationService';
import { NdviStacService } from '@/services/earthObservation/ndviService';
import {
  queryWcgBiodiversityNetwork,
  type WcgBoundaryProximityResult,
} from '@/services/spatial/wcgSpatialBoundaryClient';
import { evaluateNvffaFirebreakObligations } from '@/services/environmental/nvffaFirebreakEvaluator';
import { haversineKilometersLngLat } from '@/utils/haversine';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import type { NormalizedStacScene } from '@/types/earthObservation';
import type {
  EnvironmentalRiskQuery,
  EnvironmentalRiskResult,
  FirmsHotspot,
  WildfireFactorProvenance,
  WildfireFireStationTelemetry,
  WildfireVegetationTelemetry,
  WildfireWeatherTelemetry,
} from '@/types/environmentalRisk';

const DEFAULT_TIMEOUT_MS = 4_000;
const ENRICHMENT_TIMEOUT_MS = 3_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const ACTIVE_WINDOW_HOURS = 72;
const HISTORICAL_WINDOW_YEARS = 5;
const PROXIMITY_RADIUS_KM = 10;
const HISTORICAL_RADIUS_KM = 5;
const FIRMS_ATTRIBUTION = new FirmsFireProvider().defaultAttribution;
const OPEN_METEO_ATTRIBUTION = new OpenMeteoWeatherProvider().defaultAttribution;
const SENTINEL_NDVI_ATTRIBUTION = 'Copernicus Sentinel-2 (ESA) via Element84 STAC';
const WCG_BIODIVERSITY_ATTRIBUTION =
  'Western Cape Government Spatial Data Warehouse (Conservation/8 Biodiversity Network)';
const COCT_FIRE_STATION_ATTRIBUTION =
  'City of Cape Town Open Data Portal (ODP_SPLIT_5/7 Fire Stations)';

export interface WildfireCompositeFactors {
  wuiDistanceMeters?: number | null;
  fireStationDistanceMeters?: number | null;
  windSpeedKmh?: number | null;
  relativeHumidityPercent?: number | null;
  temperatureC?: number | null;
  hasRecentVegetationScene?: boolean;
}

export interface WildfireRiskDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  enrichmentTimeoutMs?: number;
  endpoint?: string;
  wuiEvaluator?: (coordinates: [number, number]) => Promise<WcgBoundaryProximityResult>;
  fireStationLookup?: (coordinates: [number, number]) => Promise<NearestFireStationSummary>;
  weatherLookup?: (coordinates: [number, number]) => Promise<OpenMeteoWeatherObservation>;
  ndviLookup?: (coordinates: [number, number]) => Promise<NormalizedStacScene[]>;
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
    throw new EnvironmentalRiskInputError('Coordinates [0, 0] are not valid parcel coordinates.');
  }
  if (!isValidLngLat(longitude, latitude, NULL_ISLAND_EPSILON_1E4)) {
    throw new EnvironmentalRiskInputError('Coordinates are outside EPSG:4326 longitude/latitude bounds.');
  }
}

export function classifyFireWeatherSeverity(
  weather: {
    temperatureC: number | null;
    relativeHumidityPercent: number | null;
    windSpeedKmh: number | null;
    windGustsKmh?: number | null;
  } | null,
): WildfireWeatherTelemetry['fireWeatherSeverity'] {
  if (
    !weather ||
    weather.temperatureC === null ||
    weather.relativeHumidityPercent === null ||
    weather.windSpeedKmh === null
  ) {
    return 'UNKNOWN_COVERAGE';
  }
  const effectiveWind = Math.max(weather.windSpeedKmh, weather.windGustsKmh ?? 0);
  if (effectiveWind >= 40 && weather.relativeHumidityPercent <= 25 && weather.temperatureC >= 30) {
    return 'EXTREME';
  }
  if (effectiveWind >= 25 && weather.relativeHumidityPercent <= 35 && weather.temperatureC >= 25) {
    return 'HIGH';
  }
  if (effectiveWind >= 15 || weather.relativeHumidityPercent <= 45 || weather.temperatureC >= 28) {
    return 'MODERATE';
  }
  return 'LOW';
}

export function aggregateWildfireRiskScore(
  nearestDistanceKm: number | null,
  activeWithin10Km: number,
  historicalWithin5Km: number,
  factors?: WildfireCompositeFactors,
): number {
  const proximityScore = nearestDistanceKm === null
    ? 0
    : Math.max(0, Math.round((1 - nearestDistanceKm / PROXIMITY_RADIUS_KM) * 50));
  const activeScore = Math.min(30, activeWithin10Km * 10);
  const historicalScore = Math.min(20, historicalWithin5Km * 4);
  const baseScore = Math.min(100, proximityScore + activeScore + historicalScore);

  if (!factors) {
    return baseScore;
  }

  let wuiAdjustment = 0;
  if (typeof factors.wuiDistanceMeters === 'number' && Number.isFinite(factors.wuiDistanceMeters)) {
    if (factors.wuiDistanceMeters <= 100) wuiAdjustment = 25;
    else if (factors.wuiDistanceMeters <= 300) wuiAdjustment = 18;
    else if (factors.wuiDistanceMeters <= 750) wuiAdjustment = 10;
    else if (factors.wuiDistanceMeters <= 1_500) wuiAdjustment = 4;
  }

  let responseAdjustment = 0;
  if (
    typeof factors.fireStationDistanceMeters === 'number' &&
    Number.isFinite(factors.fireStationDistanceMeters)
  ) {
    if (factors.fireStationDistanceMeters >= 10_000) responseAdjustment = 10;
    else if (factors.fireStationDistanceMeters >= 5_000) responseAdjustment = 6;
    else if (factors.fireStationDistanceMeters >= 2_500) responseAdjustment = 3;
  }

  let weatherAdjustment = 0;
  const severity = classifyFireWeatherSeverity({
    temperatureC: factors.temperatureC ?? null,
    relativeHumidityPercent: factors.relativeHumidityPercent ?? null,
    windSpeedKmh: factors.windSpeedKmh ?? null,
  });
  if (severity === 'EXTREME') weatherAdjustment = 15;
  else if (severity === 'HIGH') weatherAdjustment = 10;
  else if (severity === 'MODERATE') weatherAdjustment = 5;

  const vegetationAdjustment = factors.hasRecentVegetationScene && wuiAdjustment > 0 ? 3 : 0;

  return Math.min(100, baseScore + wuiAdjustment + responseAdjustment + weatherAdjustment + vegetationAdjustment);
}

function riskTier(score: number): Exclude<EnvironmentalRiskResult['riskTier'], 'UNAVAILABLE'> {
  if (score >= 75) return 'EXTREME';
  if (score >= 50) return 'HIGH';
  if (score >= 25) return 'MODERATE';
  return 'LOW';
}

function parseNumber(value: unknown): number | undefined {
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
  const explicitDatetime =
    typeof properties.acq_datetime === 'string' && properties.acq_datetime.trim()
      ? properties.acq_datetime.trim()
      : typeof properties.acquisitionDate === 'string' && properties.acquisitionDate.trim()
        ? properties.acquisitionDate.trim()
        : null;
  const acquisitionDate =
    explicitDatetime ?? buildFirmsIsoDatetime(properties.acq_date, properties.acq_time) ?? '';
  if (
    longitude === undefined ||
    latitude === undefined ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90 ||
    !acquisitionDate
  ) {
    return null;
  }

  return {
    id: String(raw.id ?? properties.id ?? `firms-${index}`),
    coordinates: [longitude, latitude],
    confidence: properties.confidence === undefined ? undefined : String(properties.confidence),
    brightnessKelvin: parseNumber(
      properties.brightness ?? properties.bright_ti4 ?? properties.brightness_kelvin,
    ),
    acquisitionDate,
    satellite: properties.satellite === undefined ? undefined : String(properties.satellite),
  };
}

function recordToHotspot(record: FirmsNormalizedRecord, index: number): FirmsHotspot | null {
  if (!record.acq_datetime) return null;
  return {
    id: `firms-${index}`,
    coordinates: [record.longitude, record.latitude],
    confidence: record.confidence,
    brightnessKelvin: record.bright_ti4 ?? record.brightness,
    acquisitionDate: record.acq_datetime,
    satellite: record.satellite,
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

function withTimeout<T>(task: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new DOMException(`${label} timed out after ${timeoutMs}ms`, 'TimeoutError'));
    }, timeoutMs);
    task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function classifyProviderErrorReason(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError' || /timed out/i.test(error.message)) {
      return 'timeout';
    }
  }
  return 'upstream_error';
}

function unavailableResult(
  query: EnvironmentalRiskQuery,
  now: Date,
  endpoint: string,
  reason: EnvironmentalRiskResult['unavailableReason'],
): EnvironmentalRiskResult {
  const queriedAt = now.toISOString();
  const nvffa = evaluateNvffaFirebreakObligations({
    wuiDistanceMeters: null,
    wuiBoundaryStatus: 'unavailable',
  });
  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    wuiBoundaryStatus: 'unavailable',
    wuiCoverageStatus: 'UNKNOWN_COVERAGE',
    wuiUnavailableReason: reason ?? 'upstream_error',
    nvffaObligations: nvffa,
    factorProvenance: [
      {
        factor: 'firms_hotspots',
        status: 'unavailable',
        coverageStatus: 'UNKNOWN_COVERAGE',
        source: 'NASA FIRMS',
        attribution: FIRMS_ATTRIBUTION,
        queriedAt,
        unavailableReason: reason ?? 'upstream_error',
      },
    ],
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt,
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint,
    },
  };
}

function buildNdviDateWindow(now: Date): string {
  const end = now.toISOString().slice(0, 10);
  const startDate = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const start = startDate.toISOString().slice(0, 10);
  return `${start}/${end}`;
}

function buildSmallBbox(coordinates: [number, number]): [number, number, number, number] {
  const [lng, lat] = coordinates;
  const delta = 0.002;
  return [
    Math.max(-180, lng - delta),
    Math.max(-90, lat - delta),
    Math.min(180, lng + delta),
    Math.min(90, lat + delta),
  ];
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
  const queriedAt = now.toISOString();
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const enrichmentTimeoutMs = dependencies.enrichmentTimeoutMs ?? Math.min(timeoutMs, ENRICHMENT_TIMEOUT_MS);
  const configuredEndpoint =
    dependencies.endpoint?.trim() || process.env.FIRMS_API_URL?.trim() || undefined;
  const useHttpOverride = Boolean(configuredEndpoint || dependencies.fetchImpl);
  const endpoint = configuredEndpoint ?? IN_PROCESS_FIRMS_PROVENANCE_ENDPOINT;

  let hotspots: FirmsHotspot[];
  if (useHttpOverride) {
    const fetchImpl = dependencies.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
    }, timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(endpoint, { signal: controller.signal });
    } catch (error) {
      if (
        controller.signal.aborted
        || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
      ) {
        return unavailableResult(query, now, endpoint, 'timeout');
      }
      return unavailableResult(query, now, endpoint, 'upstream_error');
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return unavailableResult(query, now, endpoint, 'upstream_error');

    try {
      hotspots = parseResponse(await readBoundedResponse(response), response.headers.get('content-type'));
    } catch (error) {
      if (error instanceof EnvironmentalRiskUpstreamError) {
        return unavailableResult(query, now, endpoint, error.reason);
      }
      return unavailableResult(query, now, endpoint, 'invalid_response');
    }
  } else {
    try {
      const records = await loadFirmsRecords({
        timeoutMs,
        maxBytes: MAX_RESPONSE_BYTES,
      });
      hotspots = records
        .map((record, index) => recordToHotspot(record, index))
        .filter((hotspot): hotspot is FirmsHotspot => hotspot !== null);
    } catch (error) {
      if (error instanceof FirmsLoaderError) {
        const reason: EnvironmentalRiskResult['unavailableReason'] =
          error.reason === 'timeout'
            ? 'timeout'
            : error.reason === 'invalid_response'
              ? 'invalid_response'
              : 'upstream_error';
        return unavailableResult(query, now, endpoint, reason);
      }
      return unavailableResult(query, now, endpoint, 'upstream_error');
    }
  }

  // Independent parallel telemetry enrichment with per-provider timeout isolation
  const [lng, lat] = query.coordinates;
  const wuiTask: Promise<WcgBoundaryProximityResult> = dependencies.wuiEvaluator
    ? withTimeout(dependencies.wuiEvaluator(query.coordinates), enrichmentTimeoutMs, 'WCG Biodiversity Network')
    : queryWcgBiodiversityNetwork(query.coordinates, {
        fetchImpl: dependencies.fetchImpl,
        timeoutMs: enrichmentTimeoutMs,
        nowMs: now.getTime(),
      });

  const fireStationTask: Promise<NearestFireStationSummary> = dependencies.fireStationLookup
    ? withTimeout(dependencies.fireStationLookup(query.coordinates), enrichmentTimeoutMs, 'CoCT Fire Stations')
    : findNearestFireStation(query.coordinates, {
        fetchImpl: dependencies.fetchImpl,
        timeoutMs: enrichmentTimeoutMs,
        nowMs: now.getTime(),
      });

  const weatherTask: Promise<OpenMeteoWeatherObservation | null> = dependencies.weatherLookup
    ? withTimeout(dependencies.weatherLookup(query.coordinates), enrichmentTimeoutMs, 'Open-Meteo Weather')
    : dependencies.fetchImpl
      ? Promise.resolve(null)
      : withTimeout(
          new OpenMeteoWeatherProvider().getObservation(lng, lat).then((res) => res.data),
          enrichmentTimeoutMs,
          'Open-Meteo Weather',
        );

  const ndviTask: Promise<NormalizedStacScene[] | null> = dependencies.ndviLookup
    ? withTimeout(dependencies.ndviLookup(query.coordinates), enrichmentTimeoutMs, 'Sentinel-2 STAC NDVI')
    : dependencies.fetchImpl
      ? Promise.resolve(null)
      : new NdviStacService({ timeoutMs: enrichmentTimeoutMs }).searchScenes({
          bbox: buildSmallBbox(query.coordinates),
          date: buildNdviDateWindow(now),
          maxCloudCover: 25,
          expression: '(B08-B04)/(B08+B04)',
        });

  const [wuiSettled, fireStationSettled, weatherSettled, ndviSettled] = await Promise.allSettled([
    wuiTask,
    fireStationTask,
    weatherTask,
    ndviTask,
  ]);

  // 1. WUI boundary result
  let wuiDistanceMeters: number | null = null;
  let wuiBoundaryStatus: 'available' | 'unavailable' = 'unavailable';
  let wuiCoverageStatus: 'AVAILABLE' | 'UNKNOWN_COVERAGE' = 'UNKNOWN_COVERAGE';
  let wuiUnavailableReason: string | null = 'upstream_error';
  let wuiQueriedAt = queriedAt;

  if (wuiSettled.status === 'fulfilled' && wuiSettled.value.status === 'available' && wuiSettled.value.distanceMeters !== null) {
    wuiDistanceMeters = wuiSettled.value.distanceMeters;
    wuiBoundaryStatus = 'available';
    wuiCoverageStatus = 'AVAILABLE';
    wuiUnavailableReason = null;
    wuiQueriedAt = wuiSettled.value.queriedAt;
  } else if (wuiSettled.status === 'fulfilled') {
    wuiUnavailableReason = wuiSettled.value.unavailableReason ?? 'upstream_error';
    wuiQueriedAt = wuiSettled.value.queriedAt;
  } else {
    wuiUnavailableReason = classifyProviderErrorReason(wuiSettled.reason);
  }

  // 2. Nearest fire station result
  let nearestFireStation: WildfireFireStationTelemetry;
  if (
    fireStationSettled.status === 'fulfilled' &&
    fireStationSettled.value.status === 'available' &&
    fireStationSettled.value.distanceMeters !== null
  ) {
    nearestFireStation = {
      status: 'available',
      coverageStatus: 'AVAILABLE',
      name: fireStationSettled.value.name,
      distanceMeters: fireStationSettled.value.distanceMeters,
      source: fireStationSettled.value.source,
      retrievedAt: fireStationSettled.value.retrievedAt,
      unavailableReason: null,
    };
  } else {
    const reason =
      fireStationSettled.status === 'fulfilled'
        ? fireStationSettled.value.unavailableReason ?? 'upstream_error'
        : classifyProviderErrorReason(fireStationSettled.reason);
    nearestFireStation = {
      status: 'unavailable',
      coverageStatus: 'UNKNOWN_COVERAGE',
      name: null,
      distanceMeters: null,
      source: 'City of Cape Town Open Data Portal',
      retrievedAt: queriedAt,
      unavailableReason: reason,
    };
  }

  // 3. Open-Meteo fire weather result
  let fireWeather: WildfireWeatherTelemetry;
  if (weatherSettled.status === 'fulfilled' && weatherSettled.value !== null) {
    const obs = weatherSettled.value;
    const severity = classifyFireWeatherSeverity(obs);
    fireWeather = {
      status: 'available',
      coverageStatus: 'AVAILABLE',
      temperatureC: obs.temperatureC,
      relativeHumidityPercent: obs.relativeHumidityPercent,
      windSpeedKmh: obs.windSpeedKmh,
      windGustsKmh: obs.windGustsKmh,
      conditionDescription: obs.conditionDescription,
      fireWeatherSeverity: severity,
      attribution: OPEN_METEO_ATTRIBUTION,
      observedAt: obs.timestamp,
      unavailableReason: null,
    };
  } else {
    const reason =
      weatherSettled.status === 'rejected'
        ? classifyProviderErrorReason(weatherSettled.reason)
        : 'upstream_unconfigured';
    fireWeather = {
      status: 'unavailable',
      coverageStatus: 'UNKNOWN_COVERAGE',
      temperatureC: null,
      relativeHumidityPercent: null,
      windSpeedKmh: null,
      windGustsKmh: null,
      conditionDescription: null,
      fireWeatherSeverity: 'UNKNOWN_COVERAGE',
      attribution: OPEN_METEO_ATTRIBUTION,
      observedAt: null,
      unavailableReason: reason,
    };
  }

  // 4. Sentinel-2 NDVI STAC metadata result
  let vegetationFuel: WildfireVegetationTelemetry;
  if (ndviSettled.status === 'fulfilled' && Array.isArray(ndviSettled.value) && ndviSettled.value.length > 0) {
    const latestScene = [...ndviSettled.value].sort(
      (a, b) => Date.parse(b.acquisitionDate) - Date.parse(a.acquisitionDate),
    )[0];
    vegetationFuel = {
      status: 'available',
      coverageStatus: 'AVAILABLE',
      sceneId: latestScene.id,
      acquisitionDate: latestScene.acquisitionDate,
      cloudCoverPercent: latestScene.cloudCoverPercent,
      attribution: latestScene.provenance.attribution || SENTINEL_NDVI_ATTRIBUTION,
      retrievedAt: latestScene.provenance.retrievedAt || queriedAt,
      unavailableReason: null,
    };
  } else {
    const reason =
      ndviSettled.status === 'rejected'
        ? classifyProviderErrorReason(ndviSettled.reason)
        : ndviSettled.value === null
          ? 'upstream_unconfigured'
          : 'empty_upstream';
    vegetationFuel = {
      status: 'unavailable',
      coverageStatus: 'UNKNOWN_COVERAGE',
      sceneId: null,
      acquisitionDate: null,
      cloudCoverPercent: null,
      attribution: SENTINEL_NDVI_ATTRIBUTION,
      retrievedAt: queriedAt,
      unavailableReason: reason,
    };
  }

  // 5. NVFFA (Act 101 of 1998) firebreak rules
  const nvffaObligations = evaluateNvffaFirebreakObligations({
    wuiDistanceMeters,
    wuiBoundaryStatus,
    fireWeatherElevated:
      fireWeather.fireWeatherSeverity === 'HIGH' || fireWeather.fireWeatherSeverity === 'EXTREME',
  });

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
  const historicalFiresWithin5Km = hotspots.filter((hotspot) => {
    const acquiredAt = Date.parse(hotspot.acquisitionDate);
    return Number.isFinite(acquiredAt)
      && acquiredAt < activeSince
      && acquiredAt >= historicalSince
      && haversineKilometersLngLat(query.coordinates, hotspot.coordinates) <= HISTORICAL_RADIUS_KM;
  }).length;
  const nearestDistanceKm = activeHotspots.reduce<number | null>((nearest, hotspot) => {
    const distance = haversineKilometersLngLat(query.coordinates, hotspot.coordinates);
    return nearest === null || distance < nearest ? distance : nearest;
  }, null);

  const hasCompositeFactors =
    wuiDistanceMeters !== null ||
    nearestFireStation.distanceMeters !== null ||
    fireWeather.status === 'available' ||
    vegetationFuel.status === 'available';

  const score = aggregateWildfireRiskScore(
    nearestDistanceKm,
    activeHotspots.length,
    historicalFiresWithin5Km,
    hasCompositeFactors
      ? {
          wuiDistanceMeters,
          fireStationDistanceMeters: nearestFireStation.distanceMeters,
          windSpeedKmh: fireWeather.windSpeedKmh,
          relativeHumidityPercent: fireWeather.relativeHumidityPercent,
          temperatureC: fireWeather.temperatureC,
          hasRecentVegetationScene: vegetationFuel.status === 'available',
        }
      : undefined,
  );

  const factorProvenance: WildfireFactorProvenance[] = [
    {
      factor: 'firms_hotspots',
      status: 'available',
      coverageStatus: 'AVAILABLE',
      source: 'NASA FIRMS',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt,
      unavailableReason: null,
    },
    {
      factor: 'wui_boundary',
      status: wuiBoundaryStatus,
      coverageStatus: wuiCoverageStatus,
      source: 'Western Cape Government Spatial Data Warehouse',
      attribution: WCG_BIODIVERSITY_ATTRIBUTION,
      queriedAt: wuiQueriedAt,
      unavailableReason: wuiUnavailableReason,
    },
    {
      factor: 'nearest_fire_station',
      status: nearestFireStation.status,
      coverageStatus: nearestFireStation.coverageStatus,
      source: nearestFireStation.source,
      attribution: COCT_FIRE_STATION_ATTRIBUTION,
      queriedAt: nearestFireStation.retrievedAt,
      unavailableReason: nearestFireStation.unavailableReason,
    },
    {
      factor: 'fire_weather',
      status: fireWeather.status,
      coverageStatus: fireWeather.coverageStatus,
      source: 'Open-Meteo',
      attribution: fireWeather.attribution,
      queriedAt: fireWeather.observedAt ?? queriedAt,
      unavailableReason: fireWeather.unavailableReason,
    },
    {
      factor: 'vegetation_ndvi',
      status: vegetationFuel.status,
      coverageStatus: vegetationFuel.coverageStatus,
      source: 'Element84 Earth Search STAC',
      attribution: vegetationFuel.attribution,
      queriedAt: vegetationFuel.retrievedAt,
      unavailableReason: vegetationFuel.unavailableReason,
    },
  ];

  return {
    parcelSg26: query.parcelSg26,
    wildfireRiskScore: score,
    riskTier: riskTier(score),
    nearestFireDistanceMeters: nearestDistanceKm === null ? null : Math.round(nearestDistanceKm * 1000),
    activeFiresWithin10km: activeHotspots.length,
    historicalFiresWithin5km: historicalFiresWithin5Km,
    activeHotspots,
    wuiDistanceMeters,
    wuiBoundaryStatus,
    wuiCoverageStatus,
    wuiUnavailableReason,
    nearestFireStation,
    fireWeather,
    vegetationFuel,
    nvffaObligations,
    factorProvenance,
    dataAvailability: 'available',
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: FIRMS_ATTRIBUTION,
      queriedAt,
      queryWindowHours: ACTIVE_WINDOW_HOURS,
      endpoint,
    },
  };
}
