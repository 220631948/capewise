/**
 * ============================================================
 * FILE: src/services/environmental/sanbiWuiAdapter.ts
 * PURPOSE:
 *   Server-side SANBI BGIS vegetation and Wildland-Urban Interface (WUI)
 *   adapter for Phase 2 biophysical wildfire scoring.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject Null Island.
 *   - Query SANBI BGIS vegetation / Critical Biodiversity Area boundaries
 *     (catalog source `sanbi_bgis_biodiversity`) with strict timeout and byte caps.
 *   - Compute geodesic parcel distance (`wuiDistanceMeters`) to mapped fynbos
 *     or natural vegetation boundaries and derive a deterministic fuel-load class.
 *   - Cache responses on a bounded spatial grid to protect drawer latency.
 *   - Degrade explicitly on timeout/upstream errors without fabricating zero fuel.
 *
 * ARCHITECTURE ROLE:
 *   Secondary biophysical adapter invoked by wildfireRiskService when
 *   WILDFIRE_BIOPHYSICAL_ENABLED is active and NASA FIRMS succeeds.
 *
 * KEY ELEMENTS:
 *   - querySanbiWuiFuel()
 *   - classifyFuelLoadFromVegetation()
 *   - clearSanbiWuiCache()
 *   - SANBI_BGIS_SOURCE_ID
 *
 * DEPENDENCIES:
 *   - @turf/helpers, @turf/boolean-point-in-polygon, @turf/point-to-polygon-distance,
 *     @turf/point-to-line-distance
 *   - @/utils/haversine
 *   - @/types/environmentalRisk
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [longitude, latitude], optional fetch/timeout/endpoint deps.
 *   Output: SanbiWuiAssessment with wuiDistanceMeters, fuelLoadClass, and provenance.
 *
 * CHANGE NOTES:
 *   - Created for Phase 2 biophysical WUI wildfire scoring.
 *
 * AI AGENT NOTES:
 *   - Never fabricate 0 m distance or LOW fuel load on upstream failure.
 *   - Import individual @turf/* sub-packages only (never @turf/turf).
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { lineString, multiPolygon, point, polygon } from '@turf/helpers';
import { haversineKilometersLngLat } from '@/utils/haversine';
import type { WildfireFuelLoadClass } from '@/types/environmentalRisk';

export const SANBI_BGIS_SOURCE_ID = 'sanbi_bgis_biodiversity' as const;
export const SANBI_BGIS_ATTRIBUTION = 'SANBI BGIS (Western Cape Critical Biodiversity Areas) — https://bgis.sanbi.org/';

const DEFAULT_SANBI_ENDPOINT =
  'https://bgis.sanbi.org/SpatialServer/rest/services/CBA/MapServer/0/query';
const DEFAULT_SANBI_TIMEOUT_MS = 3_000;
const MAX_SANBI_RESPONSE_BYTES = 1_000_000;
const SEARCH_HALF_DEG = 0.03; // ~3.0-3.3 km search envelope around parcel
const GRID_CACHE_PRECISION_DEG = 0.005; // ~500 m spatial grid
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CACHE_ENTRIES = 256;

export interface SanbiWuiAssessment {
  available: boolean;
  wuiDistanceMeters: number | null;
  fuelLoadClass: WildfireFuelLoadClass | null;
  vegetationType?: string;
  sourceId: typeof SANBI_BGIS_SOURCE_ID;
  attribution: string;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export interface SanbiWuiDependencies {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  endpoint?: string;
  now?: () => Date;
  bypassCache?: boolean;
}

interface CacheEntry {
  value: SanbiWuiAssessment;
  expiresAt: number;
}

const spatialCache = new Map<string, CacheEntry>();

export function clearSanbiWuiCache(): void {
  spatialCache.clear();
}

function gridKey(lon: number, lat: number): string {
  const rLon = Math.round(lon / GRID_CACHE_PRECISION_DEG) * GRID_CACHE_PRECISION_DEG;
  const rLat = Math.round(lat / GRID_CACHE_PRECISION_DEG) * GRID_CACHE_PRECISION_DEG;
  return `${(Object.is(rLon, -0) ? 0 : rLon).toFixed(4)},${(Object.is(rLat, -0) ? 0 : rLat).toFixed(4)}`;
}

function getCached(key: string, nowMs: number): SanbiWuiAssessment | null {
  const entry = spatialCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    spatialCache.delete(key);
    return null;
  }
  // Refresh LRU order
  spatialCache.delete(key);
  spatialCache.set(key, entry);
  return entry.value;
}

function setCached(key: string, value: SanbiWuiAssessment, nowMs: number): void {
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

function unavailableSanbi(
  reason: NonNullable<SanbiWuiAssessment['unavailableReason']>,
): SanbiWuiAssessment {
  return {
    available: false,
    wuiDistanceMeters: null,
    fuelLoadClass: null,
    sourceId: SANBI_BGIS_SOURCE_ID,
    attribution: SANBI_BGIS_ATTRIBUTION,
    unavailableReason: reason,
  };
}

function extractVegetationLabel(props: Record<string, unknown>): string {
  const candidates = [
    props.veg_type,
    props.VEG_TYPE,
    props.biome,
    props.BIOME,
    props.cba_cat,
    props.CBA_CAT,
    props.vegetation_type,
    props.fuel_class,
    props.name,
    props.NAME,
    props.category,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return 'Natural Vegetation';
}

/**
 * Deterministically maps SANBI vegetation/CBA descriptor and WUI distance
 * into a four-level Western Cape wildfire fuel-load class.
 */
export function classifyFuelLoadFromVegetation(
  vegetationLabel: string | undefined,
  wuiDistanceMeters: number | null,
): WildfireFuelLoadClass {
  if (wuiDistanceMeters === null) {
    return 'LOW';
  }

  const label = (vegetationLabel ?? '').toLowerCase();
  const isHighFuelFynbos =
    label.includes('fynbos') ||
    label.includes('renosterveld') ||
    label.includes('strandveld') ||
    label.includes('peninsula') ||
    label.includes('mountain') ||
    label.includes('cba1') ||
    label.includes('cba 1') ||
    label.includes('protected') ||
    label.includes('very_high');

  const isUrbanOrTransformed =
    label.includes('urban') ||
    label.includes('built') ||
    label.includes('transformed') ||
    label.includes('non_fuel');

  if (isUrbanOrTransformed) {
    return 'LOW';
  }

  if (isHighFuelFynbos) {
    if (wuiDistanceMeters <= 100) return 'VERY_HIGH';
    if (wuiDistanceMeters <= 500) return 'HIGH';
    if (wuiDistanceMeters <= 1500) return 'MODERATE';
    return 'LOW';
  }

  // Generic natural shrubland / thicket / ESA / CBA2
  if (wuiDistanceMeters <= 100) return 'HIGH';
  if (wuiDistanceMeters <= 500) return 'MODERATE';
  return 'LOW';
}

function distanceMetersToFeature(
  parcelCoord: [number, number],
  rawFeature: Record<string, unknown>,
): number | null {
  const pt = point(parcelCoord);
  const geometry = rawFeature.geometry as Record<string, unknown> | undefined;
  if (!geometry) return null;

  // GeoJSON Polygon
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    try {
      const poly = polygon(geometry.coordinates as number[][][]);
      if (booleanPointInPolygon(pt, poly)) return 0;
      const km = pointToPolygonDistance(pt, poly, { units: 'kilometers' });
      return Number.isFinite(km) ? Math.max(0, Math.round(km * 1000)) : null;
    } catch {
      return null;
    }
  }

  // GeoJSON MultiPolygon
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    try {
      const mpoly = multiPolygon(geometry.coordinates as number[][][][]);
      if (booleanPointInPolygon(pt, mpoly)) return 0;
      const km = pointToPolygonDistance(pt, mpoly, { units: 'kilometers' });
      return Number.isFinite(km) ? Math.max(0, Math.round(km * 1000)) : null;
    } catch {
      return null;
    }
  }

  // ArcGIS REST Polygon (rings)
  if (Array.isArray(geometry.rings)) {
    try {
      const poly = polygon(geometry.rings as number[][][]);
      if (booleanPointInPolygon(pt, poly)) return 0;
      const km = pointToPolygonDistance(pt, poly, { units: 'kilometers' });
      return Number.isFinite(km) ? Math.max(0, Math.round(km * 1000)) : null;
    } catch {
      return null;
    }
  }

  // GeoJSON LineString
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    try {
      const line = lineString(geometry.coordinates as number[][]);
      const km = pointToLineDistance(pt, line, { units: 'kilometers' });
      return Number.isFinite(km) ? Math.max(0, Math.round(km * 1000)) : null;
    } catch {
      return null;
    }
  }

  // GeoJSON Point
  if (
    geometry.type === 'Point' &&
    Array.isArray(geometry.coordinates) &&
    geometry.coordinates.length >= 2 &&
    Number.isFinite(Number(geometry.coordinates[0])) &&
    Number.isFinite(Number(geometry.coordinates[1]))
  ) {
    const km = haversineKilometersLngLat(parcelCoord, [
      Number(geometry.coordinates[0]),
      Number(geometry.coordinates[1]),
    ]);
    return Number.isFinite(km) ? Math.max(0, Math.round(km * 1000)) : null;
  }

  return null;
}

function buildSanbiQueryUrl(baseEndpoint: string, lon: number, lat: number): string {
  const minLon = (lon - SEARCH_HALF_DEG).toFixed(5);
  const minLat = (lat - SEARCH_HALF_DEG).toFixed(5);
  const maxLon = (lon + SEARCH_HALF_DEG).toFixed(5);
  const maxLat = (lat + SEARCH_HALF_DEG).toFixed(5);
  const separator = baseEndpoint.includes('?') ? '&' : '?';
  return (
    `${baseEndpoint}${separator}where=1%3D1` +
    `&geometry=${minLon},${minLat},${maxLon},${maxLat}` +
    `&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326` +
    `&spatialRel=esriSpatialRelIntersects&outFields=*&f=geojson`
  );
}

/**
 * Queries SANBI BGIS vegetation/CBA features near the parcel coordinate,
 * resolving geodesic WUI distance and deterministic fuel-load class.
 */
export async function querySanbiWuiFuel(
  coordinates: [number, number],
  dependencies: SanbiWuiDependencies = {},
): Promise<SanbiWuiAssessment> {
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
    return unavailableSanbi('invalid_response');
  }

  const nowMs = (dependencies.now?.() ?? new Date()).getTime();
  const key = gridKey(lon, lat);
  if (!dependencies.bypassCache) {
    const cached = getCached(key, nowMs);
    if (cached) return cached;
  }

  const baseEndpoint = (
    dependencies.endpoint ??
    process.env.SANBI_BGIS_WFS_URL ??
    DEFAULT_SANBI_ENDPOINT
  ).trim();
  const url = buildSanbiQueryUrl(baseEndpoint, lon, lat);
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_SANBI_TIMEOUT_MS;
  const maxBytes = dependencies.maxBytes ?? MAX_SANBI_RESPONSE_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      return unavailableSanbi('timeout');
    }
    return unavailableSanbi('upstream_error');
  }

  if (!response.ok) {
    return unavailableSanbi('upstream_error');
  }

  let text: string;
  try {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return unavailableSanbi('invalid_response');
    }
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return unavailableSanbi('invalid_response');
    }
  } catch {
    return unavailableSanbi('invalid_response');
  }

  let parsed: { features?: unknown[] };
  try {
    parsed = JSON.parse(text) as { features?: unknown[] };
  } catch {
    return unavailableSanbi('invalid_response');
  }

  if (!parsed || !Array.isArray(parsed.features)) {
    return unavailableSanbi('invalid_response');
  }

  let nearestDistanceM: number | null = null;
  let nearestVegType: string | undefined;

  for (const item of parsed.features) {
    if (!item || typeof item !== 'object') continue;
    const feature = item as Record<string, unknown>;
    const distM = distanceMetersToFeature(coordinates, feature);
    if (distM === null) continue;
    if (nearestDistanceM === null || distM < nearestDistanceM) {
      nearestDistanceM = distM;
      const props = (
        (feature.properties as Record<string, unknown> | undefined) ??
        (feature.attributes as Record<string, unknown> | undefined) ??
        {}
      );
      nearestVegType = extractVegetationLabel(props);
    }
  }

  const fuelLoadClass = classifyFuelLoadFromVegetation(nearestVegType, nearestDistanceM);
  const result: SanbiWuiAssessment = {
    available: true,
    wuiDistanceMeters: nearestDistanceM,
    fuelLoadClass,
    vegetationType: nearestVegType,
    sourceId: SANBI_BGIS_SOURCE_ID,
    attribution: SANBI_BGIS_ATTRIBUTION,
  };

  if (!dependencies.bypassCache) {
    setCached(key, result, nowMs);
  }
  return result;
}
