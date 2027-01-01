/**
 * ============================================================
 * FILE: src/services/spatial/wcgSpatialBoundaryClient.ts
 * PURPOSE:
 *   Bounded Western Cape Government (WCG) Spatial Data Warehouse
 *   ArcGIS REST client for querying live Coastal Management Line
 *   (`SpatialDataWarehouse/CoCT_Management_Boundaries/0`) and
 *   Biodiversity Network (`SpatialDataWarehouse/Conservation/8`)
 *   geometries around a parcel coordinate.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] inputs and reject Null Island [0, 0].
 *   - Enforce per-request timeout bounds (AbortController + setTimeout) and
 *     response byte-size caps.
 *   - Maintain in-memory TTL caching keyed by snapped coordinate grid + layer.
 *   - Compute geodesic boundary distance in meters via modular `@turf/*`
 *     subpackages (`@turf/point-to-polygon-distance`, `@turf/point-to-line-distance`,
 *     `@turf/boolean-point-in-polygon`, `@turf/helpers`).
 *   - Fail closed to `UNKNOWN_COVERAGE` with explicit `unavailableReason` on
 *     timeout, HTTP errors, ArcGIS errors, parse errors, or empty upstream layers.
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial proximity client consumed by ClimateResilienceService and
 *   wildfireRiskService.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { lineString, point, polygon } from '@turf/helpers';
import type { Feature, Geometry, Position } from 'geojson';
import { WCG_SERVICES } from '@/registry/gisEndpoints';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export type WcgBoundaryLayerKey = 'coastal_management_line' | 'biodiversity_network';

export interface WcgBoundaryProximityResult {
  layer: WcgBoundaryLayerKey;
  status: 'available' | 'unavailable';
  coverageStatus: 'AVAILABLE' | 'UNKNOWN_COVERAGE';
  distanceMeters: number | null;
  intersects: boolean;
  nearestFeatureName: string | null;
  featureCount: number;
  searchRadiusMeters: number;
  queriedAt: string;
  endpoint: string;
  source: 'Western Cape Government Spatial Data Warehouse';
  unavailableReason: string | null;
  cached?: boolean;
}

export interface WcgBoundaryQueryOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  searchRadiusMeters?: number;
  nowMs?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
}

const DEFAULT_TIMEOUT_MS = 3_500;
const DEFAULT_COASTAL_RADIUS_M = 5_000;
const DEFAULT_WUI_RADIUS_M = 3_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const WCG_SOURCE_LABEL = 'Western Cape Government Spatial Data Warehouse' as const;

interface CacheEntry {
  result: WcgBoundaryProximityResult;
  expiresAtMs: number;
}

const boundaryCache = new Map<string, CacheEntry>();

/** Clears the in-memory WCG spatial boundary cache (for tests). */
export function resetWcgBoundaryCache(): void {
  boundaryCache.clear();
}

function getLayerConfig(layer: WcgBoundaryLayerKey): {
  endpoint: string;
  defaultRadiusM: number;
  nameFields: readonly string[];
} {
  if (layer === 'coastal_management_line') {
    return {
      endpoint: WCG_SERVICES.coastalManagementLine.url,
      defaultRadiusM: DEFAULT_COASTAL_RADIUS_M,
      nameFields: ['NAME', 'LABEL', 'TYPE', 'CML_TYPE', 'DESCRIPTION', 'OBJECTID'],
    };
  }
  return {
    endpoint: WCG_SERVICES.biodiversityNetwork.url,
    defaultRadiusM: DEFAULT_WUI_RADIUS_M,
    nameFields: ['CBA_CAT', 'CBA_NAME', 'NAME', 'SITE_NAME', 'VEG_TYPE', 'DESCRIPTION', 'OBJECTID'],
  };
}

function makeUnavailableResult(
  layer: WcgBoundaryLayerKey,
  endpoint: string,
  searchRadiusMeters: number,
  queriedAt: string,
  unavailableReason: string,
): WcgBoundaryProximityResult {
  return {
    layer,
    status: 'unavailable',
    coverageStatus: 'UNKNOWN_COVERAGE',
    distanceMeters: null,
    intersects: false,
    nearestFeatureName: null,
    featureCount: 0,
    searchRadiusMeters,
    queriedAt,
    endpoint,
    source: WCG_SOURCE_LABEL,
    unavailableReason,
  };
}

function buildEnvelope(lng: number, lat: number, radiusMeters: number): [number, number, number, number] {
  const dLat = radiusMeters / 111_320;
  const dLng = radiusMeters / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return [
    Math.max(-180, lng - dLng),
    Math.max(-90, lat - dLat),
    Math.min(180, lng + dLng),
    Math.min(90, lat + dLat),
  ];
}

function buildQueryUrl(endpoint: string, envelope: [number, number, number, number]): string {
  const [minLng, minLat, maxLng, maxLat] = envelope;
  const geometry = `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}`;
  const params = new URLSearchParams({
    where: '1=1',
    geometry,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '50',
    f: 'geojson',
  });
  return `${endpoint}/query?${params.toString()}`;
}

function resolveTransportUrl(upstreamUrl: string, customFetch?: typeof fetch): string {
  if (!customFetch && typeof window !== 'undefined' && typeof window.location?.origin === 'string') {
    return `/api/proxy?url=${encodeURIComponent(upstreamUrl)}`;
  }
  return upstreamUrl;
}

function extractFeatureName(
  properties: Record<string, unknown> | null | undefined,
  nameFields: readonly string[],
  fallback: string,
): string {
  if (!properties) return fallback;
  for (const field of nameFields) {
    const raw = properties[field];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return `${fallback} #${raw}`;
    }
  }
  return fallback;
}

function measurePolygonRings(
  evalPt: ReturnType<typeof point>,
  rings: Position[][],
): { distanceMeters: number; intersects: boolean } | null {
  if (!Array.isArray(rings) || rings.length === 0 || !Array.isArray(rings[0]) || rings[0].length < 4) {
    return null;
  }
  try {
    const poly = polygon(rings);
    if (booleanPointInPolygon(evalPt, poly)) {
      return { distanceMeters: 0, intersects: true };
    }
    const dist = pointToPolygonDistance(evalPt, poly, { units: 'meters' });
    if (!Number.isFinite(dist)) return null;
    const clamped = Math.max(0, dist);
    return { distanceMeters: clamped, intersects: clamped === 0 };
  } catch {
    return null;
  }
}

function measureLineCoords(
  evalPt: ReturnType<typeof point>,
  coords: Position[],
): { distanceMeters: number; intersects: boolean } | null {
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }
  try {
    const line = lineString(coords);
    const dist = pointToLineDistance(evalPt, line, { units: 'meters' });
    if (!Number.isFinite(dist)) return null;
    const clamped = Math.max(0, dist);
    return { distanceMeters: clamped, intersects: clamped === 0 };
  } catch {
    return null;
  }
}

/**
 * Computes minimum geodesic distance in meters from an EPSG:4326 [lng, lat] point
 * to a GeoJSON Polygon, MultiPolygon, LineString, or MultiLineString geometry.
 */
export function measurePointToGeometryDistanceMeters(
  coordinates: [number, number],
  geometry: Geometry | null | undefined,
): { distanceMeters: number; intersects: boolean } | null {
  if (!geometry) return null;
  const evalPt = point(coordinates);

  switch (geometry.type) {
    case 'Polygon':
      return measurePolygonRings(evalPt, geometry.coordinates);
    case 'MultiPolygon': {
      let best: { distanceMeters: number; intersects: boolean } | null = null;
      for (const polyRings of geometry.coordinates) {
        const measured = measurePolygonRings(evalPt, polyRings);
        if (!measured) continue;
        if (measured.intersects) return measured;
        if (!best || measured.distanceMeters < best.distanceMeters) {
          best = measured;
        }
      }
      return best;
    }
    case 'LineString':
      return measureLineCoords(evalPt, geometry.coordinates);
    case 'MultiLineString': {
      let best: { distanceMeters: number; intersects: boolean } | null = null;
      for (const lineCoords of geometry.coordinates) {
        const measured = measureLineCoords(evalPt, lineCoords);
        if (!measured) continue;
        if (measured.intersects) return measured;
        if (!best || measured.distanceMeters < best.distanceMeters) {
          best = measured;
        }
      }
      return best;
    }
    default:
      return null;
  }
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'AbortError' || error.name === 'TimeoutError';
  }
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = String((error as { name: unknown }).name);
    return name === 'AbortError' || name === 'TimeoutError';
  }
  return false;
}

async function readBoundedText(response: Response): Promise<string | null> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    return null;
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    return null;
  }
  return text;
}

export async function queryWcgBoundaryProximity(
  layer: WcgBoundaryLayerKey,
  coordinates: [number, number],
  options: WcgBoundaryQueryOptions = {},
): Promise<WcgBoundaryProximityResult> {
  const config = getLayerConfig(layer);
  const nowMs = options.nowMs ?? Date.now();
  const queriedAt = new Date(nowMs).toISOString();
  const searchRadiusMeters =
    typeof options.searchRadiusMeters === 'number' &&
    Number.isFinite(options.searchRadiusMeters) &&
    options.searchRadiusMeters > 0
      ? Math.round(options.searchRadiusMeters)
      : config.defaultRadiusM;

  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    return makeUnavailableResult(layer, config.endpoint, searchRadiusMeters, queriedAt, 'invalid_coordinates');
  }
  const [lng, lat] = coordinates;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return makeUnavailableResult(layer, config.endpoint, searchRadiusMeters, queriedAt, 'invalid_coordinates');
  }

  const useCache = !options.fetchImpl && !options.bypassCache;
  const cacheKey = `${layer}:${lng.toFixed(4)},${lat.toFixed(4)}:${searchRadiusMeters}`;
  if (useCache) {
    const cached = boundaryCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return { ...cached.result, cached: true };
    }
  }

  if (options.signal?.aborted) {
    return makeUnavailableResult(layer, config.endpoint, searchRadiusMeters, queriedAt, 'aborted');
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : DEFAULT_TIMEOUT_MS;

  const envelope = buildEnvelope(lng, lat, searchRadiusMeters);
  const upstreamUrl = buildQueryUrl(config.endpoint, envelope);
  const transportUrl = resolveTransportUrl(upstreamUrl, options.fetchImpl);
  const fetchImpl = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = (): void => {
    controller.abort(options.signal?.reason);
  };
  if (options.signal) {
    options.signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(transportUrl, { signal: controller.signal });
    if (!response.ok) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        `http_${response.status}`,
      );
    }

    const bodyText = await readBoundedText(response);
    if (bodyText === null) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        'response_too_large',
      );
    }

    let parsed: {
      type?: string;
      error?: { code?: number; message?: string };
      features?: Feature[];
    };
    try {
      parsed = JSON.parse(bodyText) as typeof parsed;
    } catch {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        'invalid_response',
      );
    }

    if (parsed.error) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        `arcgis_error_${parsed.error.code ?? 'unknown'}`,
      );
    }

    if (!Array.isArray(parsed.features)) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        'invalid_response',
      );
    }

    if (parsed.features.length === 0) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        'empty_upstream',
      );
    }

    const defaultFeatureLabel =
      layer === 'coastal_management_line'
        ? 'WCG Coastal Management Line'
        : 'WCG Biodiversity Network Conservation Edge';

    let nearestDistanceMeters = Infinity;
    let intersects = false;
    let nearestFeatureName: string | null = null;
    let measuredCount = 0;

    for (const feature of parsed.features) {
      const measured = measurePointToGeometryDistanceMeters([lng, lat], feature?.geometry);
      if (!measured) continue;
      measuredCount += 1;
      if (measured.distanceMeters < nearestDistanceMeters) {
        nearestDistanceMeters = measured.distanceMeters;
        intersects = measured.intersects;
        nearestFeatureName = extractFeatureName(
          feature.properties as Record<string, unknown> | null | undefined,
          config.nameFields,
          defaultFeatureLabel,
        );
      }
      if (intersects) break;
    }

    if (measuredCount === 0 || !Number.isFinite(nearestDistanceMeters)) {
      return makeUnavailableResult(
        layer,
        config.endpoint,
        searchRadiusMeters,
        queriedAt,
        'empty_upstream',
      );
    }

    const result: WcgBoundaryProximityResult = {
      layer,
      status: 'available',
      coverageStatus: 'AVAILABLE',
      distanceMeters: Math.round(nearestDistanceMeters),
      intersects,
      nearestFeatureName,
      featureCount: measuredCount,
      searchRadiusMeters,
      queriedAt,
      endpoint: config.endpoint,
      source: WCG_SOURCE_LABEL,
      unavailableReason: null,
      cached: false,
    };

    if (useCache) {
      boundaryCache.set(cacheKey, { result, expiresAtMs: nowMs + CACHE_TTL_MS });
    }
    return result;
  } catch (error) {
    const reason = options.signal?.aborted
      ? 'aborted'
      : timedOut || isAbortOrTimeoutError(error)
        ? 'timeout'
        : 'upstream_error';
    return makeUnavailableResult(layer, config.endpoint, searchRadiusMeters, queriedAt, reason);
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export function queryWcgCoastalManagementLine(
  coordinates: [number, number],
  options: WcgBoundaryQueryOptions = {},
): Promise<WcgBoundaryProximityResult> {
  return queryWcgBoundaryProximity('coastal_management_line', coordinates, options);
}

export function queryWcgBiodiversityNetwork(
  coordinates: [number, number],
  options: WcgBoundaryQueryOptions = {},
): Promise<WcgBoundaryProximityResult> {
  return queryWcgBoundaryProximity('biodiversity_network', coordinates, options);
}
