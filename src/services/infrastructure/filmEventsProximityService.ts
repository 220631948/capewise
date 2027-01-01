/**
 * ============================================================
 * FILE: src/services/infrastructure/filmEventsProximityService.ts
 * PURPOSE:
 *   Server-side spatial proximity, overlay, emergency station, and live
 *   weather screening service for the public Cape Town film and events
 *   location permit screener (/film-events-screener). Queries verified-live
 *   City of Cape Town ODP layers and Western Cape Government (WCG) layers
 *   with strict EPSG:4326 validation, Null-Island rejection, and fail-closed
 *   UNKNOWN_COVERAGE semantics per layer.
 *
 * RESPONSIBILITIES:
 *   - Validate [lng, lat] EPSG:4326 coordinates via coordinateGuards.ts and
 *     reject Null Island [0, 0] or non-finite inputs
 *   - Query COCT_ODP_LAYERS (scenicRoutes, scenicDrives, heritage, parks,
 *     sportsGrounds, parkingPt1, roadCenterline, mycitiStops, taxiRoutes,
 *     fireStations) via src/services/coctOdpQueryClient.ts and
 *     fetchWithCoctFailover()
 *   - Query WCG_SERVICES (coastalManagementLine, heritageSites,
 *     biodiversityNetwork) via fetchWithCoctFailover()
 *   - Fetch live wind speed, wind gusts, precipitation, and temperature via
 *     OpenMeteoWeatherProvider.getObservation() with mandatory attribution
 *   - Fail closed independently per layer as status: 'UNKNOWN_COVERAGE'
 *     whenever an upstream call fails, times out, returns an Esri error, or
 *     hits ArcGIS exceededTransferLimit
 *
 * ARCHITECTURE ROLE:
 *   Server-side spatial and weather screening service consumed by
 *   GET /api/commercial/film-events/screen.
 *
 * KEY ELEMENTS:
 *   - screenFilmEventsLocation()
 *   - FilmEventsLayerStatus ('AVAILABLE' | 'UNKNOWN_COVERAGE')
 *   - FilmEventsLayerSummary, FilmEventsWeatherSummary, FilmEventsScreeningResult
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, WCG_SERVICES, fetchWithCoctFailover)
 *   - ../coctOdpQueryClient (queryCoctOdpLayer)
 *   - ./nearestFireStationService (findNearestFireStation)
 *   - ../geospatialProviders/OpenMeteoWeatherProvider (OpenMeteoWeatherProvider)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/haversine (haversineMeters)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 [lng, lat] coordinates + optional radiusMeters / deps
 *   Output: FilmEventsScreeningResult with per-layer provenance, overlay flags,
 *           proximity lists, nearest fire station, and live weather observation
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for public /film-events-screener vertical.
 *
 * AI AGENT NOTES:
 *   - Never report a failed, timed-out, or truncated (exceededTransferLimit)
 *     layer as clear (count: 0). Always return status: 'UNKNOWN_COVERAGE' with
 *     an explicit unavailableReason.
 *   - Always preserve mandatory Open-Meteo attribution on weather responses.
 * ============================================================
 */

import {
  COCT_ODP_LAYERS,
  WCG_SERVICES,
  fetchWithCoctFailover,
} from '../../registry/gisEndpoints';
import { queryCoctOdpLayer } from '../coctOdpQueryClient';
import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from './nearestFireStationService';
import {
  OpenMeteoWeatherProvider,
  type OpenMeteoWeatherObservation,
} from '../geospatialProviders/OpenMeteoWeatherProvider';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';
import { haversineMeters } from '../../utils/haversine';

export const DEFAULT_FILM_EVENTS_RADIUS_METERS = 500;
export const MIN_FILM_EVENTS_RADIUS_METERS = 150;
export const MAX_FILM_EVENTS_RADIUS_METERS = 1500;
export const COCT_ODP_ATTRIBUTION = 'City of Cape Town Open Data Portal';
export const WCG_ATTRIBUTION = 'Western Cape Government Spatial Data Warehouse';
export const OPEN_METEO_ATTRIBUTION = 'Weather data by Open-Meteo.com (CC BY 4.0)';

const DEFAULT_TIMEOUT_MS = 5_000;
const METERS_PER_DEG_LAT = 111_320;
const ENVELOPE_BUFFER_FACTOR = 1.15;
const OVERLAY_INTERSECTION_RADIUS_METERS = 150;

export type FilmEventsLayerStatus = 'AVAILABLE' | 'UNKNOWN_COVERAGE';

export interface FilmEventsFeatureItem {
  name: string;
  category: string | null;
  distanceMeters: number;
  coordinates: [number, number];
}

export interface FilmEventsLayerSummary {
  key: string;
  label: string;
  status: FilmEventsLayerStatus;
  count: number | null;
  items: FilmEventsFeatureItem[];
  source: string;
  dataset: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface FilmEventsFireStationSummary {
  status: FilmEventsLayerStatus;
  name: string | null;
  distanceMeters: number | null;
  coordinates: [number, number] | null;
  source: string;
  dataset: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface FilmEventsWeatherSummary {
  status: FilmEventsLayerStatus;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  relativeHumidityPercent: number | null;
  precipitationMm: number | null;
  windSpeedKmh: number | null;
  windGustsKmh: number | null;
  windDirectionDegrees: number | null;
  conditionDescription: string | null;
  isDay: boolean | null;
  observedAt: string | null;
  attribution: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface FilmEventsOverlaySummary {
  inHeritageOverlay: boolean;
  inCoastalZone: boolean;
  inBiodiversityOrProtectedArea: boolean;
  onScenicRouteOrDrive: boolean;
  unknownCoverageCount: number;
  unknownCoverageLayers: string[];
}

export interface FilmEventsScreeningResult {
  coordinates: [number, number] | null;
  radiusMeters: number;
  layers: {
    scenicRoutes: FilmEventsLayerSummary;
    scenicDrives: FilmEventsLayerSummary;
    heritage: FilmEventsLayerSummary;
    wcgHeritageSites: FilmEventsLayerSummary;
    coastalManagementLine: FilmEventsLayerSummary;
    biodiversityNetwork: FilmEventsLayerSummary;
    parks: FilmEventsLayerSummary;
    sportsGrounds: FilmEventsLayerSummary;
    parkingPt1: FilmEventsLayerSummary;
    roadCenterline: FilmEventsLayerSummary;
    mycitiStops: FilmEventsLayerSummary;
    taxiRoutes: FilmEventsLayerSummary;
  };
  nearestFireStation: FilmEventsFireStationSummary;
  weather: FilmEventsWeatherSummary;
  overlays: FilmEventsOverlaySummary;
  attributions: string[];
  retrievedAt: string;
}

export interface FilmEventsProximityDeps {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  radiusMeters?: number;
  timeoutMs?: number;
  getWeatherObservation?: (
    lon: number,
    lat: number,
  ) => Promise<{ data: OpenMeteoWeatherObservation }>;
}

interface GeoJsonFeatureLike {
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
  properties?: Record<string, unknown>;
}

interface GeoJsonResponseLike {
  error?: { code?: number; message?: string };
  exceededTransferLimit?: unknown;
  properties?: { exceededTransferLimit?: unknown } | null;
  features?: GeoJsonFeatureLike[];
}

const sharedWeatherProvider = new OpenMeteoWeatherProvider();

function clampRadiusMeters(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_FILM_EVENTS_RADIUS_METERS;
  }
  return Math.min(
    MAX_FILM_EVENTS_RADIUS_METERS,
    Math.max(MIN_FILM_EVENTS_RADIUS_METERS, Math.round(raw)),
  );
}

function makeUnavailableLayer(
  key: string,
  label: string,
  source: string,
  dataset: string,
  retrievedAt: string,
  unavailableReason: string,
): FilmEventsLayerSummary {
  return {
    key,
    label,
    status: 'UNKNOWN_COVERAGE',
    count: null,
    items: [],
    source,
    dataset,
    retrievedAt,
    unavailableReason,
  };
}

function extractRepresentativeLngLat(
  geometry: GeoJsonFeatureLike['geometry'],
): [number, number] | null {
  if (!geometry || !geometry.type || !Array.isArray(geometry.coordinates)) {
    return null;
  }

  if (geometry.type === 'Point') {
    const c = geometry.coordinates;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      return isValidLngLat(c[0], c[1], NULL_ISLAND_EPSILON_1E4) ? [c[0], c[1]] : null;
    }
    return null;
  }

  if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') {
    const pts = geometry.coordinates as unknown[];
    let sumLon = 0;
    let sumLat = 0;
    let count = 0;
    for (const pt of pts) {
      if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
        sumLon += pt[0];
        sumLat += pt[1];
        count += 1;
      }
    }
    if (count > 0) {
      const lon = sumLon / count;
      const lat = sumLat / count;
      return isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4) ? [lon, lat] : null;
    }
    return null;
  }

  if (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') {
    const firstRing = geometry.coordinates[0];
    if (Array.isArray(firstRing)) {
      let sumLon = 0;
      let sumLat = 0;
      let count = 0;
      for (const pt of firstRing) {
        if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
          sumLon += pt[0];
          sumLat += pt[1];
          count += 1;
        }
      }
      if (count > 0) {
        const lon = sumLon / count;
        const lat = sumLat / count;
        return isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4) ? [lon, lat] : null;
      }
    }
    return null;
  }

  if (geometry.type === 'MultiPolygon') {
    const firstPoly = geometry.coordinates[0];
    if (Array.isArray(firstPoly) && Array.isArray(firstPoly[0])) {
      const ring = firstPoly[0] as unknown[];
      let sumLon = 0;
      let sumLat = 0;
      let count = 0;
      for (const pt of ring) {
        if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
          sumLon += pt[0];
          sumLat += pt[1];
          count += 1;
        }
      }
      if (count > 0) {
        const lon = sumLon / count;
        const lat = sumLat / count;
        return isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4) ? [lon, lat] : null;
      }
    }
  }

  return null;
}

function pickFirstString(
  props: Record<string, unknown> | undefined,
  keys: readonly string[],
  fallback: string | null,
): string | null {
  if (!props) return fallback;
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

function buildEnvelopeParams(
  coordinates: [number, number],
  radiusMeters: number,
  resultRecordCount = 50,
): URLSearchParams {
  const [lon, lat] = coordinates;
  const latDelta = (radiusMeters / METERS_PER_DEG_LAT) * ENVELOPE_BUFFER_FACTOR;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lonDelta = (radiusMeters / (METERS_PER_DEG_LAT * cosLat)) * ENVELOPE_BUFFER_FACTOR;

  const xmin = Math.max(-180, lon - lonDelta).toFixed(6);
  const ymin = Math.max(-90, lat - latDelta).toFixed(6);
  const xmax = Math.min(180, lon + lonDelta).toFixed(6);
  const ymax = Math.min(90, lat + latDelta).toFixed(6);

  return new URLSearchParams({
    where: '1=1',
    geometry: `${xmin},${ymin},${xmax},${ymax}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    outSR: '4326',
    f: 'geojson',
    resultRecordCount: String(resultRecordCount),
  });
}

function mapFeaturesToItems(
  features: readonly GeoJsonFeatureLike[],
  coordinates: [number, number],
  radiusMeters: number,
  nameFields: readonly string[],
  categoryFields: readonly string[],
  defaultName: string,
  includeEnvelopeMatchesWithoutCentroid: boolean,
): FilmEventsFeatureItem[] {
  const [lon, lat] = coordinates;
  const items: FilmEventsFeatureItem[] = [];

  for (const feature of features) {
    const featureCoords = extractRepresentativeLngLat(feature.geometry);
    if (!featureCoords) {
      if (!includeEnvelopeMatchesWithoutCentroid) continue;
      const name =
        pickFirstString(feature.properties, nameFields, defaultName) ?? defaultName;
      const category = pickFirstString(feature.properties, categoryFields, null);
      items.push({
        name,
        category,
        distanceMeters: 0,
        coordinates: [lon, lat],
      });
      continue;
    }

    const distanceMeters = Math.round(
      haversineMeters(lat, lon, featureCoords[1], featureCoords[0]),
    );
    if (!includeEnvelopeMatchesWithoutCentroid && distanceMeters > radiusMeters) {
      continue;
    }

    const name =
      pickFirstString(feature.properties, nameFields, defaultName) ?? defaultName;
    const category = pickFirstString(feature.properties, categoryFields, null);

    items.push({
      name,
      category,
      distanceMeters: Math.min(distanceMeters, includeEnvelopeMatchesWithoutCentroid ? distanceMeters : radiusMeters),
      coordinates: featureCoords,
    });
  }

  items.sort((a, b) => a.distanceMeters - b.distanceMeters || a.name.localeCompare(b.name));
  return items.slice(0, 15);
}

function buildCoctFailoverHosts(serviceUrl: string): string[] {
  const hosts = [serviceUrl];
  if (serviceUrl.includes('esapqa.capetown.gov.za')) {
    hosts.push(serviceUrl.replace('esapqa.capetown.gov.za', 'citymaps.capetown.gov.za'));
  } else if (serviceUrl.includes('citymaps.capetown.gov.za')) {
    hosts.push(serviceUrl.replace('citymaps.capetown.gov.za', 'esapqa.capetown.gov.za'));
  }
  return hosts;
}

async function queryCoctLayer(options: {
  key: string;
  label: string;
  serviceUrl: string;
  layerId: number;
  dataset: string;
  coordinates: [number, number];
  radiusMeters: number;
  nameFields: readonly string[];
  categoryFields: readonly string[];
  defaultName: string;
  isOverlayEnvelope?: boolean;
  fetchImpl: typeof fetch;
  nowMs: number;
  timeoutMs: number;
}): Promise<FilmEventsLayerSummary> {
  const retrievedAt = new Date(options.nowMs).toISOString();
  const params = buildEnvelopeParams(options.coordinates, options.radiusMeters);

  const result = await queryCoctOdpLayer<GeoJsonFeatureLike>({
    hosts: buildCoctFailoverHosts(options.serviceUrl),
    layerId: options.layerId,
    params,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    maxPages: 2,
    nowMs: options.nowMs,
  });

  if (!result.ok) {
    return makeUnavailableLayer(
      options.key,
      options.label,
      COCT_ODP_ATTRIBUTION,
      options.dataset,
      retrievedAt,
      result.reason ?? 'upstream_error',
    );
  }

  if (result.truncated) {
    return makeUnavailableLayer(
      options.key,
      options.label,
      COCT_ODP_ATTRIBUTION,
      options.dataset,
      retrievedAt,
      'exceeded_transfer_limit',
    );
  }

  const items = mapFeaturesToItems(
    result.features,
    options.coordinates,
    options.radiusMeters,
    options.nameFields,
    options.categoryFields,
    options.defaultName,
    Boolean(options.isOverlayEnvelope),
  );

  return {
    key: options.key,
    label: options.label,
    status: 'AVAILABLE',
    count: items.length,
    items,
    source: COCT_ODP_ATTRIBUTION,
    dataset: options.dataset,
    retrievedAt,
    unavailableReason: null,
  };
}

async function queryWcgLayer(options: {
  key: string;
  label: string;
  layerUrl: string;
  dataset: string;
  coordinates: [number, number];
  radiusMeters: number;
  nameFields: readonly string[];
  categoryFields: readonly string[];
  defaultName: string;
  isOverlayEnvelope?: boolean;
  fetchImpl: typeof fetch;
  nowMs: number;
  timeoutMs: number;
}): Promise<FilmEventsLayerSummary> {
  const retrievedAt = new Date(options.nowMs).toISOString();
  const params = buildEnvelopeParams(options.coordinates, options.radiusMeters);
  const url = `${options.layerUrl}/query?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const res = await fetchWithCoctFailover(
      url,
      { signal: controller.signal },
      options.fetchImpl,
      options.nowMs,
    );

    if (!res.ok) {
      return makeUnavailableLayer(
        options.key,
        options.label,
        WCG_ATTRIBUTION,
        options.dataset,
        retrievedAt,
        `http_${res.status}`,
      );
    }

    const json = (await res.json()) as GeoJsonResponseLike;
    if (json.error) {
      return makeUnavailableLayer(
        options.key,
        options.label,
        WCG_ATTRIBUTION,
        options.dataset,
        retrievedAt,
        `arcgis_error_${json.error.code ?? 'unknown'}`,
      );
    }

    if (
      json.exceededTransferLimit === true ||
      json.properties?.exceededTransferLimit === true
    ) {
      return makeUnavailableLayer(
        options.key,
        options.label,
        WCG_ATTRIBUTION,
        options.dataset,
        retrievedAt,
        'exceeded_transfer_limit',
      );
    }

    if (!Array.isArray(json.features)) {
      return makeUnavailableLayer(
        options.key,
        options.label,
        WCG_ATTRIBUTION,
        options.dataset,
        retrievedAt,
        'invalid_geojson',
      );
    }

    const items = mapFeaturesToItems(
      json.features,
      options.coordinates,
      options.radiusMeters,
      options.nameFields,
      options.categoryFields,
      options.defaultName,
      Boolean(options.isOverlayEnvelope),
    );

    return {
      key: options.key,
      label: options.label,
      status: 'AVAILABLE',
      count: items.length,
      items,
      source: WCG_ATTRIBUTION,
      dataset: options.dataset,
      retrievedAt,
      unavailableReason: null,
    };
  } catch (err: unknown) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return makeUnavailableLayer(
      options.key,
      options.label,
      WCG_ATTRIBUTION,
      options.dataset,
      retrievedAt,
      isAbort ? 'timeout' : 'network_error',
    );
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveWeather(
  coordinates: [number, number],
  nowMs: number,
  getWeatherObservation?: FilmEventsProximityDeps['getWeatherObservation'],
): Promise<FilmEventsWeatherSummary> {
  const retrievedAt = new Date(nowMs).toISOString();
  const [lng, lat] = coordinates;

  try {
    const response = getWeatherObservation
      ? await getWeatherObservation(lng, lat)
      : await sharedWeatherProvider.getObservation(lng, lat);

    const obs = response?.data;
    if (
      !obs ||
      !Number.isFinite(obs.temperatureC) ||
      !Number.isFinite(obs.windSpeedKmh)
    ) {
      return {
        status: 'UNKNOWN_COVERAGE',
        temperatureC: null,
        apparentTemperatureC: null,
        relativeHumidityPercent: null,
        precipitationMm: null,
        windSpeedKmh: null,
        windGustsKmh: null,
        windDirectionDegrees: null,
        conditionDescription: null,
        isDay: null,
        observedAt: null,
        attribution: OPEN_METEO_ATTRIBUTION,
        retrievedAt,
        unavailableReason: 'invalid_weather_payload',
      };
    }

    return {
      status: 'AVAILABLE',
      temperatureC: obs.temperatureC,
      apparentTemperatureC: obs.apparentTemperatureC,
      relativeHumidityPercent: obs.relativeHumidityPercent,
      precipitationMm: obs.precipitationMm,
      windSpeedKmh: obs.windSpeedKmh,
      windGustsKmh: obs.windGustsKmh,
      windDirectionDegrees: obs.windDirectionDegrees,
      conditionDescription: obs.conditionDescription,
      isDay: obs.isDay,
      observedAt: obs.timestamp,
      attribution: OPEN_METEO_ATTRIBUTION,
      retrievedAt,
      unavailableReason: null,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'weather_unavailable';
    const isTimeout =
      err instanceof Error && (err.name === 'AbortError' || /timeout/i.test(message));
    return {
      status: 'UNKNOWN_COVERAGE',
      temperatureC: null,
      apparentTemperatureC: null,
      relativeHumidityPercent: null,
      precipitationMm: null,
      windSpeedKmh: null,
      windGustsKmh: null,
      windDirectionDegrees: null,
      conditionDescription: null,
      isDay: null,
      observedAt: null,
      attribution: OPEN_METEO_ATTRIBUTION,
      retrievedAt,
      unavailableReason: isTimeout ? 'timeout' : message,
    };
  }
}

function mapFireStationSummary(raw: NearestFireStationSummary): FilmEventsFireStationSummary {
  return {
    status: raw.status === 'available' ? 'AVAILABLE' : 'UNKNOWN_COVERAGE',
    name: raw.name,
    distanceMeters: raw.distanceMeters,
    coordinates: raw.coordinates,
    source: raw.source,
    dataset: raw.dataset,
    retrievedAt: raw.retrievedAt,
    unavailableReason: raw.unavailableReason,
  };
}

/**
 * Screens a validated EPSG:4326 [lng, lat] Cape Town location across all
 * film and events municipal/provincial spatial layers, nearest fire station,
 * and live Open-Meteo weather. Fails closed per layer as UNKNOWN_COVERAGE.
 */
export async function screenFilmEventsLocation(
  coordinates: readonly [number, number] | null | undefined,
  deps: FilmEventsProximityDeps = {},
): Promise<FilmEventsScreeningResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const radiusMeters = clampRadiusMeters(deps.radiusMeters);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retrievedAt = new Date(nowMs).toISOString();

  if (
    !coordinates ||
    coordinates.length !== 2 ||
    !isValidLngLat(coordinates[0], coordinates[1], NULL_ISLAND_EPSILON_1E4)
  ) {
    const invalidReason = 'invalid_coordinates';
    const layers = {
      scenicRoutes: makeUnavailableLayer('scenicRoutes', 'Scenic Routes', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_6/5 (Scenic Routes)', retrievedAt, invalidReason),
      scenicDrives: makeUnavailableLayer('scenicDrives', 'Scenic Drives', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_12/34 (Scenic Drives)', retrievedAt, invalidReason),
      heritage: makeUnavailableLayer('heritage', 'CoCT Heritage Inventory', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_3/3 (Heritage)', retrievedAt, invalidReason),
      wcgHeritageSites: makeUnavailableLayer('wcgHeritageSites', 'WCG Heritage Sites', WCG_ATTRIBUTION, 'WCG Conservation/4 (Heritage Sites)', retrievedAt, invalidReason),
      coastalManagementLine: makeUnavailableLayer('coastalManagementLine', 'Coastal Management Line', WCG_ATTRIBUTION, 'WCG CoCT_Management_Boundaries/0 (Coastal Management Line)', retrievedAt, invalidReason),
      biodiversityNetwork: makeUnavailableLayer('biodiversityNetwork', 'Biodiversity Network', WCG_ATTRIBUTION, 'WCG Conservation/8 (Biodiversity Network)', retrievedAt, invalidReason),
      parks: makeUnavailableLayer('parks', 'Public Parks', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_2/3 (Parks)', retrievedAt, invalidReason),
      sportsGrounds: makeUnavailableLayer('sportsGrounds', 'Sports Grounds', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_2/1 (Sports Grounds)', retrievedAt, invalidReason),
      parkingPt1: makeUnavailableLayer('parkingPt1', 'Public Parking & PT1 Bays', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_6/6 (Parking PT1)', retrievedAt, invalidReason),
      roadCenterline: makeUnavailableLayer('roadCenterline', 'Road Network', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_6/8 (Road Centerline)', retrievedAt, invalidReason),
      mycitiStops: makeUnavailableLayer('mycitiStops', 'MyCiTi Bus Stops', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_6/10 (MyCiTi Stops)', retrievedAt, invalidReason),
      taxiRoutes: makeUnavailableLayer('taxiRoutes', 'Minibus Taxi Routes', COCT_ODP_ATTRIBUTION, 'ODP_SPLIT_6/11 (Taxi Routes)', retrievedAt, invalidReason),
    };
    const unknownLayerLabels = [
      ...Object.values(layers).map((l) => l.label),
      'Nearest Fire Station',
      'Live Weather',
    ];
    return {
      coordinates: null,
      radiusMeters,
      layers,
      nearestFireStation: {
        status: 'UNKNOWN_COVERAGE',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: COCT_ODP_ATTRIBUTION,
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt,
        unavailableReason: invalidReason,
      },
      weather: {
        status: 'UNKNOWN_COVERAGE',
        temperatureC: null,
        apparentTemperatureC: null,
        relativeHumidityPercent: null,
        precipitationMm: null,
        windSpeedKmh: null,
        windGustsKmh: null,
        windDirectionDegrees: null,
        conditionDescription: null,
        isDay: null,
        observedAt: null,
        attribution: OPEN_METEO_ATTRIBUTION,
        retrievedAt,
        unavailableReason: invalidReason,
      },
      overlays: {
        inHeritageOverlay: false,
        inCoastalZone: false,
        inBiodiversityOrProtectedArea: false,
        onScenicRouteOrDrive: false,
        unknownCoverageCount: unknownLayerLabels.length,
        unknownCoverageLayers: unknownLayerLabels,
      },
      attributions: [COCT_ODP_ATTRIBUTION, WCG_ATTRIBUTION, OPEN_METEO_ATTRIBUTION],
      retrievedAt,
    };
  }

  const validCoords: [number, number] = [coordinates[0], coordinates[1]];

  const [
    scenicRoutes,
    scenicDrives,
    heritage,
    wcgHeritageSites,
    coastalManagementLine,
    biodiversityNetwork,
    parks,
    sportsGrounds,
    parkingPt1,
    roadCenterline,
    mycitiStops,
    taxiRoutes,
    rawFireStation,
    weather,
  ] = await Promise.all([
    queryCoctLayer({
      key: 'scenicRoutes',
      label: 'Scenic Routes',
      serviceUrl: COCT_ODP_LAYERS.scenicRoutes.serviceUrl,
      layerId: COCT_ODP_LAYERS.scenicRoutes.layerId,
      dataset: 'ODP_SPLIT_6/5 (Scenic Routes)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['ROUTE_NAME', 'ROAD_NAME', 'NAME', 'DESCR'],
      categoryFields: ['SCENIC_CAT', 'CLASS', 'TYPE'],
      defaultName: 'Cape Town Scenic Route',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'scenicDrives',
      label: 'Scenic Drives',
      serviceUrl: COCT_ODP_LAYERS.scenicDrives.serviceUrl,
      layerId: COCT_ODP_LAYERS.scenicDrives.layerId,
      dataset: 'ODP_SPLIT_12/34 (Scenic Drives)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['DRIVE_NAME', 'NAME', 'ROAD_NAME', 'DESCR'],
      categoryFields: ['GRADE', 'TYPE', 'CLASS'],
      defaultName: 'Cape Town Scenic Drive',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'heritage',
      label: 'CoCT Heritage Inventory',
      serviceUrl: COCT_ODP_LAYERS.heritage.serviceUrl,
      layerId: COCT_ODP_LAYERS.heritage.layerId,
      dataset: 'ODP_SPLIT_3/3 (Heritage)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['SITE_NAME', 'NAME', 'HRTG_NAME', 'ADDRESS', 'DESCR'],
      categoryFields: ['GRADE', 'NHRA_STAT', 'CATEGORY', 'TYPE'],
      defaultName: 'Heritage Inventory Site',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryWcgLayer({
      key: 'wcgHeritageSites',
      label: 'WCG Heritage Sites',
      layerUrl: WCG_SERVICES.heritageSites.url,
      dataset: 'WCG Conservation/4 (Heritage Sites)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['SITE_NAME', 'NAME', 'DESCRIPTION', 'HERITAGE_SITE'],
      categoryFields: ['GRADE', 'STATUS', 'CATEGORY'],
      defaultName: 'Provincial Heritage Site',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryWcgLayer({
      key: 'coastalManagementLine',
      label: 'Coastal Management Line',
      layerUrl: WCG_SERVICES.coastalManagementLine.url,
      dataset: 'WCG CoCT_Management_Boundaries/0 (Coastal Management Line)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['NAME', 'DESCR', 'ZONE_NAME', 'LABEL'],
      categoryFields: ['TYPE', 'CATEGORY', 'STATUS'],
      defaultName: 'Coastal Management Line',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryWcgLayer({
      key: 'biodiversityNetwork',
      label: 'Biodiversity Network',
      layerUrl: WCG_SERVICES.biodiversityNetwork.url,
      dataset: 'WCG Conservation/8 (Biodiversity Network)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['CBA_NAME', 'NAME', 'VEG_TYPE', 'RESERVE_NAME', 'DESCR'],
      categoryFields: ['CBA_CAT', 'CATEGORY', 'CONS_STAT'],
      defaultName: 'Biodiversity / Conservation Area',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'parks',
      label: 'Public Parks',
      serviceUrl: COCT_ODP_LAYERS.parks.serviceUrl,
      layerId: COCT_ODP_LAYERS.parks.layerId,
      dataset: 'ODP_SPLIT_2/3 (Parks)',
      coordinates: validCoords,
      radiusMeters,
      nameFields: ['PARK_NAME', 'NAME', 'FACILITY_NAME', 'DESCR'],
      categoryFields: ['PARK_TYPE', 'CLASS', 'TYPE'],
      defaultName: 'Municipal Public Park',
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'sportsGrounds',
      label: 'Sports Grounds',
      serviceUrl: COCT_ODP_LAYERS.sportsGrounds.serviceUrl,
      layerId: COCT_ODP_LAYERS.sportsGrounds.layerId,
      dataset: 'ODP_SPLIT_2/1 (Sports Grounds)',
      coordinates: validCoords,
      radiusMeters,
      nameFields: ['FAC_NAME', 'NAME', 'COMPLEX_NAME', 'DESCR'],
      categoryFields: ['FAC_TYPE', 'TYPE', 'SPORT_TYPE'],
      defaultName: 'Municipal Sports Ground',
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'parkingPt1',
      label: 'Public Parking & PT1 Bays',
      serviceUrl: COCT_ODP_LAYERS.parkingPt1.serviceUrl,
      layerId: COCT_ODP_LAYERS.parkingPt1.layerId,
      dataset: 'ODP_SPLIT_6/6 (Parking PT1)',
      coordinates: validCoords,
      radiusMeters,
      nameFields: ['NAME', 'AREA_NAME', 'ZONE_NAME', 'DESCR'],
      categoryFields: ['PT_ZONE', 'PARKING_TYPE', 'TYPE'],
      defaultName: 'Public Parking / PT1 Zone',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'roadCenterline',
      label: 'Road Network',
      serviceUrl: COCT_ODP_LAYERS.roadCenterline.serviceUrl,
      layerId: COCT_ODP_LAYERS.roadCenterline.layerId,
      dataset: 'ODP_SPLIT_6/8 (Road Centerline)',
      coordinates: validCoords,
      radiusMeters: OVERLAY_INTERSECTION_RADIUS_METERS,
      nameFields: ['ROAD_NAME', 'STR_NAME', 'NAME', 'FULL_NAME'],
      categoryFields: ['ROAD_CLASS', 'CLASS', 'FUNC_CLASS'],
      defaultName: 'Municipal Road Segment',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'mycitiStops',
      label: 'MyCiTi Bus Stops',
      serviceUrl: COCT_ODP_LAYERS.mycitiStops.serviceUrl,
      layerId: COCT_ODP_LAYERS.mycitiStops.layerId,
      dataset: 'ODP_SPLIT_6/10 (MyCiTi Stops)',
      coordinates: validCoords,
      radiusMeters,
      nameFields: ['STOP_NAME', 'NAME', 'STATION_NAME', 'DESCR'],
      categoryFields: ['STOP_TYPE', 'ROUTE', 'TYPE'],
      defaultName: 'MyCiTi Bus Stop',
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryCoctLayer({
      key: 'taxiRoutes',
      label: 'Minibus Taxi Routes',
      serviceUrl: COCT_ODP_LAYERS.taxiRoutes.serviceUrl,
      layerId: COCT_ODP_LAYERS.taxiRoutes.layerId,
      dataset: 'ODP_SPLIT_6/11 (Taxi Routes)',
      coordinates: validCoords,
      radiusMeters,
      nameFields: ['ROUTE_NAME', 'CORRIDOR', 'NAME', 'DESCR'],
      categoryFields: ['ROUTE_TYPE', 'ASSOCIATION', 'TYPE'],
      defaultName: 'Minibus Taxi Route',
      isOverlayEnvelope: true,
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    findNearestFireStation(validCoords, {
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    fetchLiveWeather(validCoords, nowMs, deps.getWeatherObservation),
  ]);

  const nearestFireStation = mapFireStationSummary(rawFireStation);
  const layers = {
    scenicRoutes,
    scenicDrives,
    heritage,
    wcgHeritageSites,
    coastalManagementLine,
    biodiversityNetwork,
    parks,
    sportsGrounds,
    parkingPt1,
    roadCenterline,
    mycitiStops,
    taxiRoutes,
  };

  const unknownCoverageLayers: string[] = [];
  for (const layer of Object.values(layers)) {
    if (layer.status === 'UNKNOWN_COVERAGE') {
      unknownCoverageLayers.push(layer.label);
    }
  }
  if (nearestFireStation.status === 'UNKNOWN_COVERAGE') {
    unknownCoverageLayers.push('Nearest Fire Station');
  }
  if (weather.status === 'UNKNOWN_COVERAGE') {
    unknownCoverageLayers.push('Live Weather');
  }

  const inHeritageOverlay =
    (heritage.status === 'AVAILABLE' && (heritage.count ?? 0) > 0) ||
    (wcgHeritageSites.status === 'AVAILABLE' && (wcgHeritageSites.count ?? 0) > 0);
  const inCoastalZone =
    coastalManagementLine.status === 'AVAILABLE' && (coastalManagementLine.count ?? 0) > 0;
  const inBiodiversityOrProtectedArea =
    biodiversityNetwork.status === 'AVAILABLE' && (biodiversityNetwork.count ?? 0) > 0;
  const onScenicRouteOrDrive =
    (scenicRoutes.status === 'AVAILABLE' && (scenicRoutes.count ?? 0) > 0) ||
    (scenicDrives.status === 'AVAILABLE' && (scenicDrives.count ?? 0) > 0);

  return {
    coordinates: validCoords,
    radiusMeters,
    layers,
    nearestFireStation,
    weather,
    overlays: {
      inHeritageOverlay,
      inCoastalZone,
      inBiodiversityOrProtectedArea,
      onScenicRouteOrDrive,
      unknownCoverageCount: unknownCoverageLayers.length,
      unknownCoverageLayers,
    },
    attributions: [COCT_ODP_ATTRIBUTION, WCG_ATTRIBUTION, OPEN_METEO_ATTRIBUTION],
    retrievedAt,
  };
}
