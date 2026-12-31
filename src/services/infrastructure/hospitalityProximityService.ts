/**
 * ============================================================
 * FILE: src/services/infrastructure/hospitalityProximityService.ts
 * PURPOSE:
 *   Server-side 500m sensitive-use proximity and nearest fire-station
 *   screener for Cape Town commercial and hospitality sites. Queries
 *   verified-live City of Cape Town Open Data Portal layers for schools
 *   (COCT_ODP_LAYERS.schools) and health facilities (ODP_HEALTH_FEATURE_URL)
 *   with esapqa <-> citymaps failover, EPSG:4326 coordinate validation,
 *   Null-Island rejection, and fail-closed provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate [lng, lat] EPSG:4326 bounds and reject Null Island [0, 0].
 *   - Query CoCT schools and health layers via fetchWithCoctFailover()
 *     using EPSG:4326 bounding-box envelopes and exact Haversine filtering.
 *   - Reuse findNearestFireStation() for nearest CoCT fire station distance.
 *   - Fail closed independently per upstream layer with explicit unavailableReason.
 *
 * ARCHITECTURE ROLE:
 *   Server-side spatial service consumed by GET /api/commercial/hospitality/proximity.
 *
 * KEY ELEMENTS:
 *   - screenHospitalityProximity()
 *   - ProximityFeatureItem, ProximityLayerSummary, HospitalityProximityResult
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ../../sources/OdpAmenitySources (ODP_HEALTH_FEATURE_URL)
 *   - ./nearestFireStationService (findNearestFireStation)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/haversine (haversineMeters)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for public /hospitality-screener route.
 *
 * AI AGENT NOTES:
 *   - All coordinates are strictly EPSG:4326 [lng, lat].
 *   - Never synthesize fallback features on upstream outage; fail closed with
 *     status: 'unavailable' and an explicit unavailableReason.
 *   - Only query verified-live layers registered in COCT_ODP_LAYERS.
 * ============================================================
 */

import {
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
} from '../../registry/gisEndpoints.ts';
import { ODP_HEALTH_FEATURE_URL } from '../../sources/OdpAmenitySources.ts';
import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from './nearestFireStationService.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';
import { haversineMeters } from '../../utils/haversine.ts';

export const DEFAULT_PROXIMITY_RADIUS_METERS = 500;
export const MIN_PROXIMITY_RADIUS_METERS = 100;
export const MAX_PROXIMITY_RADIUS_METERS = 1000;
export const COCT_ODP_ATTRIBUTION = 'City of Cape Town Open Data Portal';

const DEFAULT_TIMEOUT_MS = 5_000;
const METERS_PER_DEG_LAT = 111_320;
const ENVELOPE_BUFFER_FACTOR = 1.15;

export interface ProximityFeatureItem {
  name: string;
  category: string | null;
  distanceMeters: number;
  coordinates: [number, number];
}

export interface ProximityLayerSummary {
  status: 'available' | 'unavailable';
  count: number | null;
  items: ProximityFeatureItem[];
  source: string;
  dataset: string;
  retrievedAt: string;
  unavailableReason: string | null;
}

export interface HospitalityProximityResult {
  coordinates: [number, number] | null;
  radiusMeters: number;
  schools: ProximityLayerSummary;
  healthFacilities: ProximityLayerSummary;
  nearestFireStation: NearestFireStationSummary;
  attribution: string;
  retrievedAt: string;
}

export interface HospitalityProximityDeps {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  radiusMeters?: number;
  timeoutMs?: number;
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
  features?: GeoJsonFeatureLike[];
}

function clampRadiusMeters(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PROXIMITY_RADIUS_METERS;
  }
  return Math.min(
    MAX_PROXIMITY_RADIUS_METERS,
    Math.max(MIN_PROXIMITY_RADIUS_METERS, Math.round(raw)),
  );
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

  if (geometry.type === 'MultiPoint' && Array.isArray(geometry.coordinates[0])) {
    const c = geometry.coordinates[0] as unknown[];
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      return isValidLngLat(c[0], c[1], NULL_ISLAND_EPSILON_1E4) ? [c[0], c[1]] : null;
    }
    return null;
  }

  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates[0])) {
    const ring = geometry.coordinates[0] as unknown[];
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

function buildEnvelopeQueryUrl(
  layerUrl: string,
  coordinates: [number, number],
  radiusMeters: number,
): string {
  const [lon, lat] = coordinates;
  const latDelta = (radiusMeters / METERS_PER_DEG_LAT) * ENVELOPE_BUFFER_FACTOR;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lonDelta = (radiusMeters / (METERS_PER_DEG_LAT * cosLat)) * ENVELOPE_BUFFER_FACTOR;

  const xmin = Math.max(-180, lon - lonDelta).toFixed(6);
  const ymin = Math.max(-90, lat - latDelta).toFixed(6);
  const xmax = Math.min(180, lon + lonDelta).toFixed(6);
  const ymax = Math.min(90, lat + latDelta).toFixed(6);

  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${xmin},${ymin},${xmax},${ymax}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    outSR: '4326',
    f: 'geojson',
    resultRecordCount: '100',
  });

  return `${layerUrl}/query?${params.toString()}`;
}

async function queryProximityLayer(options: {
  layerUrl: string;
  dataset: string;
  coordinates: [number, number];
  radiusMeters: number;
  nameFields: readonly string[];
  categoryFields: readonly string[];
  defaultName: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  timeoutMs: number;
}): Promise<ProximityLayerSummary> {
  const retrievedAt = new Date(options.nowMs).toISOString();
  const [lon, lat] = options.coordinates;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const url = buildEnvelopeQueryUrl(options.layerUrl, options.coordinates, options.radiusMeters);
    const res = await fetchWithCoctFailover(
      url,
      { signal: controller.signal },
      options.fetchImpl,
      options.nowMs,
    );

    if (!res.ok) {
      return {
        status: 'unavailable',
        count: null,
        items: [],
        source: COCT_ODP_ATTRIBUTION,
        dataset: options.dataset,
        retrievedAt,
        unavailableReason: `http_${res.status}`,
      };
    }

    const json = (await res.json()) as GeoJsonResponseLike;
    if (json.error) {
      return {
        status: 'unavailable',
        count: null,
        items: [],
        source: COCT_ODP_ATTRIBUTION,
        dataset: options.dataset,
        retrievedAt,
        unavailableReason: `arcgis_error_${json.error.code ?? 'unknown'}`,
      };
    }

    if (!Array.isArray(json.features)) {
      return {
        status: 'unavailable',
        count: null,
        items: [],
        source: COCT_ODP_ATTRIBUTION,
        dataset: options.dataset,
        retrievedAt,
        unavailableReason: 'invalid_geojson',
      };
    }

    const items: ProximityFeatureItem[] = [];
    for (const feature of json.features) {
      const featureCoords = extractRepresentativeLngLat(feature.geometry);
      if (!featureCoords) continue;

      const distanceMeters = Math.round(
        haversineMeters(lat, lon, featureCoords[1], featureCoords[0]),
      );
      if (distanceMeters > options.radiusMeters) continue;

      const name =
        pickFirstString(feature.properties, options.nameFields, options.defaultName) ??
        options.defaultName;
      const category = pickFirstString(feature.properties, options.categoryFields, null);

      items.push({
        name,
        category,
        distanceMeters,
        coordinates: featureCoords,
      });
    }

    items.sort((a, b) => a.distanceMeters - b.distanceMeters);

    return {
      status: 'available',
      count: items.length,
      items,
      source: COCT_ODP_ATTRIBUTION,
      dataset: options.dataset,
      retrievedAt,
      unavailableReason: null,
    };
  } catch (err) {
    return {
      status: 'unavailable',
      count: null,
      items: [],
      source: COCT_ODP_ATTRIBUTION,
      dataset: options.dataset,
      retrievedAt,
      unavailableReason:
        err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'upstream_error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Screens 500m sensitive-use proximity (schools + health facilities) and
 * nearest City of Cape Town fire station for an EPSG:4326 coordinate.
 * Fails closed on invalid/Null-Island coordinates or upstream ODP outages.
 */
export async function screenHospitalityProximity(
  coordinates: [number, number],
  deps: HospitalityProximityDeps = {},
): Promise<HospitalityProximityResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const radiusMeters = clampRadiusMeters(deps.radiusMeters);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const [lon, lat] = coordinates;

  if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      coordinates: null,
      radiusMeters,
      schools: {
        status: 'unavailable',
        count: null,
        items: [],
        source: COCT_ODP_ATTRIBUTION,
        dataset: 'Community_Services/6 (Schools)',
        retrievedAt,
        unavailableReason: 'invalid_coordinates',
      },
      healthFacilities: {
        status: 'unavailable',
        count: null,
        items: [],
        source: COCT_ODP_ATTRIBUTION,
        dataset: 'ODP_SPLIT_2/13 (Health Care Facilities)',
        retrievedAt,
        unavailableReason: 'invalid_coordinates',
      },
      nearestFireStation: {
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: COCT_ODP_ATTRIBUTION,
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt,
        unavailableReason: 'invalid_coordinates',
      },
      attribution: COCT_ODP_ATTRIBUTION,
      retrievedAt,
    };
  }

  const [schools, healthFacilities, nearestFireStation] = await Promise.all([
    queryProximityLayer({
      layerUrl: COCT_ODP_LAYERS.schools.url,
      dataset: 'Community_Services/6 (Schools)',
      coordinates: [lon, lat],
      radiusMeters,
      nameFields: ['SCHL_NAME', 'SCHOOL_NAME', 'INST_NAME', 'NAME', 'FACILITY_NAME'],
      categoryFields: ['PHASE', 'SCHL_TYPE', 'TYPE', 'CLASS', 'CATEGORY'],
      defaultName: 'School',
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    queryProximityLayer({
      layerUrl: ODP_HEALTH_FEATURE_URL,
      dataset: 'ODP_SPLIT_2/13 (Health Care Facilities)',
      coordinates: [lon, lat],
      radiusMeters,
      nameFields: ['NAME', 'FACILITY_NAME', 'HLTH_NAME', 'CLINIC_NAME', 'HOSP_NAME'],
      categoryFields: ['CLASS', 'TYPE', 'CATEGORY', 'OWNERSHIP'],
      defaultName: 'Health Care Facility',
      fetchImpl,
      nowMs,
      timeoutMs,
    }),
    findNearestFireStation([lon, lat], { fetchImpl, nowMs }),
  ]);

  return {
    coordinates: [lon, lat],
    radiusMeters,
    schools,
    healthFacilities,
    nearestFireStation,
    attribution: COCT_ODP_ATTRIBUTION,
    retrievedAt,
  };
}
