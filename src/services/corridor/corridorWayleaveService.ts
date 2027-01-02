/**
 * ============================================================
 * FILE: src/services/corridor/corridorWayleaveService.ts
 * PURPOSE:
 *   Pure-TypeScript linear corridor trenching geometry, homes-passed density,
 *   and City of Cape Town wayleave conflict screening service. Validates
 *   EPSG:4326 [longitude, latitude] LineStrings, computes geodesic length and
 *   buffered reserve polygons via modular @turf/* packages, screens against
 *   registered CoCT ODP/AGOL layers, and enforces fail-closed unverified
 *   semantics on upstream errors or timeouts.
 *
 * RESPONSIBILITIES:
 *   - Validate LineString vertices with src/utils/coordinateGuards.ts
 *     (reject Null Island [0, 0], non-finite, out-of-bounds, and < 2 vertices).
 *   - Compute geodesic trench length (m and km), corridor buffer polygon, and
 *     WGS84 bounding box using modular @turf/* packages.
 *   - Query COCT_ODP_LAYERS.addressPoints and COCT_ODP_LAYERS.roadCenterline
 *     within the corridor bbox to compute homes passed and homes passed per km.
 *   - Intersect corridor buffer against COCT_ODP_LAYERS.railway,
 *     COCT_AGOL_LAYERS.wetlands, COCT_ODP_LAYERS.heritage, and
 *     COCT_ODP_LAYERS.electricitySubstations with overlap counts, nearest
 *     boundary distances, conflict markers, bounded ArcGIS pagination,
 *     esapqa <-> citymaps failover, and fail-closed 'unverified'/'truncated'
 *     status on error or transfer-limit truncation.
 *   - Scrub corridor payloads via scrubParcelData before any LLM summarization.
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial screening service consumed by MapPage / CorridorWayleavePanel
 *   and unit tests. Zero framework-specific dependencies.
 *
 * KEY ELEMENTS:
 *   - validateCorridorLineString(coordinates)
 *   - computeCorridorGeometry(coordinates, halfWidthMeters)
 *   - screenCorridorWayleave(input, deps)
 *   - scrubCorridorSummaryForLlm(summary)
 *   - CORRIDOR_WAYLEAVE_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - @turf/length, @turf/buffer, @turf/boolean-intersects, @turf/bbox,
 *     @turf/distance, @turf/point-to-line-distance, @turf/point-to-polygon-distance,
 *     @turf/polygon-to-line, @turf/point-on-feature, @turf/helpers
 *     (modular only; never @turf/turf barrel)
 *   - ../../registry/gisEndpoints (COCT_AGOL_LAYERS, COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ../../utils/coordinateGuards (assertValidLngLat, isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/apiConfig (getApiBaseUrl)
 *   - ../geminiService (scrubParcelData)
 *
 * DATA FLOW:
 *   Input: WGS84 LineString coordinates + corridor halfWidthMeters
 *   Output: CorridorWayleaveScreeningResult with geometry, density, per-layer
 *           conflict checks, conflict markers, timestamps, and disclaimer
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added bounded ArcGIS resultOffset pagination, CoCT failover via
 *     fetchWithCoctFailover, fail-closed 'truncated' statuses, and true polygon
 *     boundary distance calculation.
 *   - 2026-12-30: Initial implementation of linear corridor trenching and
 *     wayleave conflict screener.
 *
 * AI AGENT NOTES:
 *   - Never report a failed, timed-out, or truncated upstream layer as 'clear'
 *     or 'verified'; always emit status: 'unverified' or 'truncated' (or
 *     'conflict' with truncated: true).
 *   - Never import @turf/turf barrel; keep all Turf imports modular.
 * ============================================================
 */

import turfBbox from '@turf/bbox';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfBuffer from '@turf/buffer';
import turfDistance from '@turf/distance';
import { lineString as turfLineString, point as turfPoint } from '@turf/helpers';
import turfLength from '@turf/length';
import turfPointOnFeature from '@turf/point-on-feature';
import turfPointToLineDistance from '@turf/point-to-line-distance';
import turfPointToPolygonDistance from '@turf/point-to-polygon-distance';
import turfPolygonToLine from '@turf/polygon-to-line';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import {
  COCT_AGOL_LAYERS,
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
} from '../../registry/gisEndpoints';
import { getApiBaseUrl } from '../../utils/apiConfig';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  isValidLngLat,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';
import { geminiService } from '../geminiService';

export type CorridorLngLat = readonly [number, number];

export type WayleaveConflictLayerKey =
  | 'railway'
  | 'wetlands'
  | 'heritage'
  | 'electricitySubstations';

export type WayleaveLayerStatus = 'conflict' | 'clear' | 'unverified' | 'truncated' | 'advisory';

export type CorridorDensityStatus = 'verified' | 'unverified' | 'truncated';

export interface CorridorConflictMarker {
  layerKey: WayleaveConflictLayerKey;
  layerLabel: string;
  label: string;
  coordinates: [number, number];
  distanceMeters: number;
}

export interface WayleaveLayerCheck {
  key: WayleaveConflictLayerKey;
  label: string;
  datasetName: string;
  datasetUrl: string;
  status: WayleaveLayerStatus;
  truncated: boolean;
  overlapCount: number;
  nearestDistanceMeters: number | null;
  markers: CorridorConflictMarker[];
  retrievedAt: string;
  errorReason: string | null;
}

export interface CorridorGeometryResult {
  coordinates: [number, number][];
  halfWidthMeters: number;
  trenchLengthMeters: number;
  trenchLengthKm: number;
  lineFeature: Feature<LineString>;
  bufferFeature: Feature<Polygon | MultiPolygon>;
  bbox: Wgs84Bbox;
}

export interface CorridorWayleaveScreeningInput {
  coordinates: readonly CorridorLngLat[];
  halfWidthMeters: number;
  corridorName?: string;
}

export interface CorridorWayleaveScreeningResult {
  corridorName: string;
  geometry: CorridorGeometryResult;
  homesPassedCount: number | null;
  homesPassedPerKm: number | null;
  homesPassedStatus: CorridorDensityStatus;
  homesPassedError: string | null;
  roadSegmentCount: number | null;
  roadStatus: CorridorDensityStatus;
  roadError: string | null;
  conflicts: WayleaveLayerCheck[];
  conflictMarkers: CorridorConflictMarker[];
  hasAnyConflict: boolean;
  hasUnverifiedLayers: boolean;
  retrievedAt: string;
  disclaimer: string;
}

export interface CorridorScreeningDeps {
  fetchImpl?: typeof fetch;
  useProxy?: boolean;
  timeoutMs?: number;
  nowMs?: number;
}

export const DEFAULT_CORRIDOR_HALF_WIDTH_METERS = 15;
export const MAX_CORRIDOR_HALF_WIDTH_METERS = 5_000;
export const MAX_ARCGIS_PAGES_PER_LAYER = 5;
const DEFAULT_TIMEOUT_MS = 8_000;

export const CORRIDOR_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary GIS screening against City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit, utility clearance, or Professional Land Surveyor (PLS) certified plan.';

export const CORRIDOR_SUBSTATION_POINT_ADVISORY =
  'No public City of Cape Town substation point layer exists; formal municipal wayleave confirmation is required before excavation.';

interface ConflictLayerSpec {
  key: Exclude<WayleaveConflictLayerKey, 'electricitySubstations'>;
  label: string;
  datasetName: string;
  url: string;
  labelFields: readonly string[];
  maxRecords: number;
}

export const WAYLEAVE_CONFLICT_LAYER_SPECS: readonly ConflictLayerSpec[] = Object.freeze([
  {
    key: 'railway',
    label: 'Railway Reserve',
    datasetName: 'CoCT Railway Network (ODP_SPLIT_12/5)',
    url: COCT_ODP_LAYERS.railway.url,
    labelFields: ['LINE_NAME', 'NAME', 'RAIL_TYPE', 'DESC_', 'OBJECTID'],
    maxRecords: 200,
  },
  {
    key: 'wetlands',
    label: 'Wetlands & Watercourses',
    datasetName: 'CoCT Wetlands (AGOL Wetlands/0)',
    url: COCT_AGOL_LAYERS.wetlands.url,
    labelFields: ['WETLAND_NAME', 'NAME', 'CBA_CAT', 'SYSTEM', 'OBJECTID'],
    maxRecords: 200,
  },
  {
    key: 'heritage',
    label: 'Heritage Protection',
    datasetName: 'CoCT Heritage Overlay (ODP_SPLIT_3/3)',
    url: COCT_ODP_LAYERS.heritage.url,
    labelFields: ['HERITAGE_NAME', 'SITE_NAME', 'NAME', 'GRADE', 'HPOZ_NAME', 'OBJECTID'],
    maxRecords: 200,
  },
]);

/**
 * Validates an EPSG:4326 LineString coordinate sequence.
 * Rejects < 2 vertices, non-finite values, out-of-bounds WGS84 coordinates,
 * and Null-Island [0, 0] vertices before any projection or buffering runs.
 */
export function validateCorridorLineString(
  rawCoordinates: readonly CorridorLngLat[],
): [number, number][] {
  if (!Array.isArray(rawCoordinates) || rawCoordinates.length < 2) {
    throw new Error('Corridor trench alignment must contain at least 2 [longitude, latitude] vertices.');
  }

  const normalized: [number, number][] = [];
  for (let i = 0; i < rawCoordinates.length; i += 1) {
    const pt = rawCoordinates[i];
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new Error(`Corridor vertex #${i + 1} must be a [longitude, latitude] tuple.`);
    }
    const tuple: [number, number] = [Number(pt[0]), Number(pt[1])];
    assertValidLngLat(tuple, {
      tolerance: NULL_ISLAND_EPSILON_1E4,
      order: 'null-first',
      requireTuple: true,
      messages: {
        invalidTuple: () => `Corridor vertex #${i + 1} must be a [longitude, latitude] tuple.`,
        nullIsland: () =>
          `Null-Island guardrail: corridor vertex #${i + 1} at [0, 0] is rejected.`,
        nonFinite: () =>
          `Corridor vertex #${i + 1} must contain finite numeric coordinates.`,
        outOfBounds: (lng, lat) =>
          `Corridor vertex #${i + 1} [${lng}, ${lat}] is outside EPSG:4326 bounds.`,
      },
    });
    normalized.push(tuple);
  }

  return normalized;
}

export function validateCorridorHalfWidth(halfWidthMeters: number): number {
  if (typeof halfWidthMeters !== 'number' || !Number.isFinite(halfWidthMeters) || halfWidthMeters <= 0) {
    throw new Error('Corridor half-width must be a positive finite number in meters.');
  }
  if (halfWidthMeters > MAX_CORRIDOR_HALF_WIDTH_METERS) {
    throw new Error(
      `Corridor half-width must not exceed ${MAX_CORRIDOR_HALF_WIDTH_METERS} meters.`,
    );
  }
  return halfWidthMeters;
}

/**
 * Pure geometry computation for a linear trench corridor:
 * geodesic length (m & km), buffered corridor polygon, and WGS84 bbox.
 */
export function computeCorridorGeometry(
  rawCoordinates: readonly CorridorLngLat[],
  halfWidthMeters: number,
): CorridorGeometryResult {
  const coordinates = validateCorridorLineString(rawCoordinates);
  const widthM = validateCorridorHalfWidth(halfWidthMeters);

  const lineFeature = turfLineString(coordinates);
  const lengthKmRaw = turfLength(lineFeature, { units: 'kilometers' });
  const trenchLengthMeters = Number((lengthKmRaw * 1000).toFixed(2));
  const trenchLengthKm = Number(lengthKmRaw.toFixed(4));

  if (!Number.isFinite(trenchLengthMeters) || trenchLengthMeters <= 0) {
    throw new Error('Corridor trench alignment must have a positive geodesic length.');
  }

  const buffered = turfBuffer(lineFeature, widthM, { units: 'meters' });
  if (
    !buffered ||
    (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')
  ) {
    throw new Error('Unable to compute corridor buffer polygon for the supplied polyline.');
  }

  const bufferFeature = buffered as Feature<Polygon | MultiPolygon>;
  const rawBbox = turfBbox(bufferFeature);
  const bbox: Wgs84Bbox = [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]];

  return {
    coordinates,
    halfWidthMeters: widthM,
    trenchLengthMeters,
    trenchLengthKm,
    lineFeature,
    bufferFeature,
    bbox,
  };
}

function buildArcGisBboxQueryUrl(
  layerUrl: string,
  bbox: Wgs84Bbox,
  resultRecordCount: number,
  resultOffset = 0,
): string {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${minLng},${minLat},${maxLng},${maxLat}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outSR: '4326',
    outFields: '*',
    returnGeometry: 'true',
    resultRecordCount: String(resultRecordCount),
    f: 'geojson',
  });
  if (resultOffset > 0) {
    params.set('resultOffset', String(resultOffset));
  }
  return `${layerUrl}/query?${params.toString()}`;
}

function resolveRequestUrl(targetUrl: string, useProxy: boolean): string {
  if (!useProxy) return targetUrl;
  const base = getApiBaseUrl();
  const encoded = encodeURIComponent(targetUrl);
  return base ? `${base}/api/proxy?url=${encoded}` : `/api/proxy?url=${encoded}`;
}

type ArcGisGeoJsonLayerResult =
  | { ok: true; features: Feature<Geometry>[]; truncated: boolean }
  | { ok: false; reason: string };

async function fetchArcGisGeoJsonLayer(
  layerUrl: string,
  bbox: Wgs84Bbox,
  maxRecords: number,
  deps: { fetchImpl: typeof fetch; useProxy: boolean; timeoutMs: number; nowMs: number },
): Promise<ArcGisGeoJsonLayerResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);

  const proxyAwareFetch: typeof fetch = (input, init) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return deps.fetchImpl(resolveRequestUrl(rawUrl, deps.useProxy), init);
  };

  try {
    const allFeatures: Feature<Geometry>[] = [];
    let offset = 0;
    let truncated = false;

    for (let page = 0; page < MAX_ARCGIS_PAGES_PER_LAYER; page += 1) {
      const queryUrl = buildArcGisBboxQueryUrl(layerUrl, bbox, maxRecords, offset);
      const response = await fetchWithCoctFailover(queryUrl, {
        callerSignal: controller.signal,
        fetchImpl: proxyAwareFetch,
        nowMs: deps.nowMs,
      });
      if (!response.ok) {
        return { ok: false, reason: `Upstream HTTP ${response.status}` };
      }
      const payload = (await response.json()) as Partial<FeatureCollection<Geometry>> & {
        error?: { code?: number; message?: string };
        exceededTransferLimit?: boolean;
        properties?: { exceededTransferLimit?: boolean };
      };
      if (payload.error) {
        return {
          ok: false,
          reason: payload.error.message || `ArcGIS error ${payload.error.code ?? 'unknown'}`,
        };
      }

      const rawFeatures = Array.isArray(payload.features) ? payload.features : [];
      const validFeatures = rawFeatures.filter((f): f is Feature<Geometry> =>
        Boolean(f && f.geometry),
      );
      allFeatures.push(...validFeatures);

      const exceededTransferLimit =
        payload.exceededTransferLimit === true ||
        payload.properties?.exceededTransferLimit === true;

      if (!exceededTransferLimit) {
        truncated = false;
        break;
      }

      // Stop immediately if upstream returns 0 features despite exceededTransferLimit
      // to prevent infinite pagination loops and fail closed as truncated.
      if (rawFeatures.length === 0 || page === MAX_ARCGIS_PAGES_PER_LAYER - 1) {
        truncated = true;
        break;
      }

      offset += rawFeatures.length;
    }

    return { ok: true, features: allFeatures, truncated };
  } catch (err) {
    if (
      controller.signal.aborted ||
      (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
    ) {
      return { ok: false, reason: `Upstream request timed out after ${deps.timeoutMs}ms` };
    }
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Upstream layer request failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractFeatureAnchor(feature: Feature<Geometry>): [number, number] | null {
  try {
    const anchor = turfPointOnFeature(feature);
    const coords = anchor.geometry.coordinates;
    if (isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
      return [coords[0], coords[1]];
    }
  } catch {
    // Fallback below
  }
  return null;
}

function collectLinePositions(
  converted:
    | Feature<LineString | MultiLineString>
    | FeatureCollection<LineString | MultiLineString>,
): Position[] {
  const positions: Position[] = [];
  const pushGeometry = (geom: LineString | MultiLineString | null | undefined) => {
    if (!geom) return;
    if (geom.type === 'LineString') {
      for (const coord of geom.coordinates) positions.push(coord);
    } else if (geom.type === 'MultiLineString') {
      for (const segment of geom.coordinates) {
        for (const coord of segment) positions.push(coord);
      }
    }
  };
  if (converted.type === 'FeatureCollection') {
    for (const item of converted.features) {
      pushGeometry(item.geometry);
    }
  } else {
    pushGeometry(converted.geometry);
  }
  return positions;
}

function computeLineToLineDistanceMeters(
  coords: readonly Position[],
  lineFeature: Feature<LineString>,
): number | null {
  let minMeters = Infinity;
  for (const coord of coords) {
    const d = turfPointToLineDistance(turfPoint(coord), lineFeature, { units: 'meters' });
    if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
  }
  if (coords.length >= 2) {
    const otherLine = turfLineString(coords as Position[]);
    for (const vertex of lineFeature.geometry.coordinates) {
      const d = turfPointToLineDistance(turfPoint(vertex), otherLine, { units: 'meters' });
      if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
    }
  }
  return Number.isFinite(minMeters) ? minMeters : null;
}

function computeGeometryDistanceMeters(
  geometry: Geometry,
  lineFeature: Feature<LineString>,
): number | null {
  switch (geometry.type) {
    case 'Point': {
      const d = turfPointToLineDistance(turfPoint(geometry.coordinates), lineFeature, {
        units: 'meters',
      });
      return Number.isFinite(d) && d >= 0 ? d : null;
    }
    case 'MultiPoint': {
      let minMeters = Infinity;
      for (const coord of geometry.coordinates) {
        const d = turfPointToLineDistance(turfPoint(coord), lineFeature, { units: 'meters' });
        if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'LineString':
      return computeLineToLineDistanceMeters(geometry.coordinates, lineFeature);
    case 'MultiLineString': {
      let minMeters = Infinity;
      for (const segment of geometry.coordinates) {
        const d = computeLineToLineDistanceMeters(segment, lineFeature);
        if (d !== null && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'Polygon':
    case 'MultiPolygon': {
      let minMeters = Infinity;
      const boundary = turfPolygonToLine(geometry);
      for (const pos of collectLinePositions(boundary)) {
        const d = turfPointToLineDistance(turfPoint(pos), lineFeature, { units: 'meters' });
        if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
      }
      for (const vertex of lineFeature.geometry.coordinates) {
        const d = turfPointToPolygonDistance(turfPoint(vertex), geometry, { units: 'meters' });
        if (Number.isFinite(d)) {
          const clamped = Math.max(0, d);
          if (clamped < minMeters) minMeters = clamped;
        }
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'GeometryCollection': {
      let minMeters = Infinity;
      for (const child of geometry.geometries) {
        const d = computeGeometryDistanceMeters(child, lineFeature);
        if (d !== null && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    default:
      return null;
  }
}

function computeDistanceToCenterlineMeters(
  feature: Feature<Geometry>,
  lineFeature: Feature<LineString>,
): number | null {
  try {
    if (turfBooleanIntersects(feature, lineFeature)) {
      return 0;
    }
    const exactMeters = computeGeometryDistanceMeters(feature.geometry, lineFeature);
    if (exactMeters !== null && Number.isFinite(exactMeters) && exactMeters >= 0) {
      return Math.round(exactMeters);
    }
    const anchor = extractFeatureAnchor(feature);
    if (!anchor) return null;
    const distMeters = turfPointToLineDistance(turfPoint(anchor), lineFeature, {
      units: 'meters',
    });
    if (Number.isFinite(distMeters) && distMeters >= 0) {
      return Math.round(distMeters);
    }
    // Fallback to nearest vertex distance
    let minKm = Infinity;
    for (const vertex of lineFeature.geometry.coordinates) {
      const d = turfDistance(turfPoint(anchor), turfPoint(vertex), { units: 'kilometers' });
      if (d < minKm) minKm = d;
    }
    return Number.isFinite(minKm) ? Math.round(minKm * 1000) : null;
  } catch {
    return null;
  }
}

function extractFeatureLabel(
  feature: Feature<Geometry>,
  labelFields: readonly string[],
  fallbackPrefix: string,
  index: number,
): string {
  const props = feature.properties ?? {};
  for (const field of labelFields) {
    const raw = (props as Record<string, unknown>)[field];
    if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
      return String(raw).trim();
    }
  }
  return `${fallbackPrefix} #${index + 1}`;
}

/**
 * Screens a linear trench corridor against CoCT address points, road centerlines,
 * and registered wayleave conflict layers (railway, wetlands, heritage,
 * electricity substations). Any failed or timed-out conflict layer is marked
 * 'unverified' instead of 'clear'.
 */
export async function screenCorridorWayleave(
  input: CorridorWayleaveScreeningInput,
  deps: CorridorScreeningDeps = {},
): Promise<CorridorWayleaveScreeningResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const geometry = computeCorridorGeometry(input.coordinates, input.halfWidthMeters);

  const fetchImpl = deps.fetchImpl ?? fetch;
  const useProxy = deps.useProxy ?? (typeof window !== 'undefined' && !deps.fetchImpl);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const queryDeps = { fetchImpl, useProxy, timeoutMs, nowMs };

  const [addressRes, roadRes, ...conflictResults] = await Promise.all([
    fetchArcGisGeoJsonLayer(COCT_ODP_LAYERS.addressPoints.url, geometry.bbox, 1000, queryDeps),
    fetchArcGisGeoJsonLayer(COCT_ODP_LAYERS.roadCenterline.url, geometry.bbox, 500, queryDeps),
    ...WAYLEAVE_CONFLICT_LAYER_SPECS.map((spec) =>
      fetchArcGisGeoJsonLayer(spec.url, geometry.bbox, spec.maxRecords, queryDeps),
    ),
  ]);

  // 1. Homes passed & density per km
  let homesPassedCount: number | null = null;
  let homesPassedPerKm: number | null = null;
  let homesPassedStatus: CorridorDensityStatus = 'unverified';
  let homesPassedError: string | null = null;

  if (addressRes.ok) {
    let intersectingAddresses = 0;
    for (const feature of addressRes.features) {
      try {
        if (turfBooleanIntersects(geometry.bufferFeature, feature)) {
          intersectingAddresses += 1;
        }
      } catch {
        // Ignore malformed geometry
      }
    }
    homesPassedCount = intersectingAddresses;
    homesPassedPerKm =
      geometry.trenchLengthKm > 0
        ? Number((intersectingAddresses / geometry.trenchLengthKm).toFixed(1))
        : 0;
    homesPassedStatus = addressRes.truncated ? 'truncated' : 'verified';
    homesPassedError = addressRes.truncated
      ? 'Address query exceeded transfer limit; minimum count shown'
      : null;
  } else {
    homesPassedError = 'reason' in addressRes ? addressRes.reason : 'Address layer request failed';
  }

  // 2. Road centerline alignment segments
  let roadSegmentCount: number | null = null;
  let roadStatus: CorridorDensityStatus = 'unverified';
  let roadError: string | null = null;

  if (roadRes.ok) {
    let intersectingRoads = 0;
    for (const feature of roadRes.features) {
      try {
        if (turfBooleanIntersects(geometry.bufferFeature, feature)) {
          intersectingRoads += 1;
        }
      } catch {
        // Ignore malformed geometry
      }
    }
    roadSegmentCount = intersectingRoads;
    roadStatus = roadRes.truncated ? 'truncated' : 'verified';
    roadError = roadRes.truncated
      ? 'Road centerline query exceeded transfer limit; partial count shown'
      : null;
  } else {
    roadError = 'reason' in roadRes ? roadRes.reason : 'Road centerline layer request failed';
  }

  // 3. Wayleave conflict screening across the 4 registered layers
  const conflicts: WayleaveLayerCheck[] = [];
  const allConflictMarkers: CorridorConflictMarker[] = [];

  for (let i = 0; i < WAYLEAVE_CONFLICT_LAYER_SPECS.length; i += 1) {
    const spec = WAYLEAVE_CONFLICT_LAYER_SPECS[i];
    const layerRes = conflictResults[i];

    if (!layerRes.ok) {
      conflicts.push({
        key: spec.key,
        label: spec.label,
        datasetName: spec.datasetName,
        datasetUrl: spec.url,
        status: 'unverified',
        truncated: false,
        overlapCount: 0,
        nearestDistanceMeters: null,
        markers: [],
        retrievedAt,
        errorReason: 'reason' in layerRes ? layerRes.reason : 'Upstream layer request failed',
      });
      continue;
    }

    let overlapCount = 0;
    let nearestDistanceMeters: number | null = null;
    const layerMarkers: CorridorConflictMarker[] = [];

    for (let fIdx = 0; fIdx < layerRes.features.length; fIdx += 1) {
      const feature = layerRes.features[fIdx];
      let intersects = false;
      try {
        intersects = turfBooleanIntersects(geometry.bufferFeature, feature);
      } catch {
        intersects = false;
      }

      const distanceMeters = computeDistanceToCenterlineMeters(feature, geometry.lineFeature);
      if (
        distanceMeters !== null &&
        (nearestDistanceMeters === null || distanceMeters < nearestDistanceMeters)
      ) {
        nearestDistanceMeters = distanceMeters;
      }

      if (intersects) {
        overlapCount += 1;
        const anchor = extractFeatureAnchor(feature);
        if (anchor && layerMarkers.length < 25) {
          const marker: CorridorConflictMarker = {
            layerKey: spec.key,
            layerLabel: spec.label,
            label: extractFeatureLabel(feature, spec.labelFields, spec.label, fIdx),
            coordinates: anchor,
            distanceMeters: distanceMeters ?? 0,
          };
          layerMarkers.push(marker);
          allConflictMarkers.push(marker);
        }
      }
    }

    const layerStatus: WayleaveLayerStatus =
      overlapCount > 0 ? 'conflict' : layerRes.truncated ? 'truncated' : 'clear';

    conflicts.push({
      key: spec.key,
      label: spec.label,
      datasetName: spec.datasetName,
      datasetUrl: spec.url,
      status: layerStatus,
      truncated: layerRes.truncated,
      overlapCount,
      nearestDistanceMeters,
      markers: layerMarkers,
      retrievedAt,
      errorReason: layerRes.truncated
        ? 'Upstream record limit reached; partial coverage'
        : null,
    });
  }

  // CoCT publishes no public substation point layer (ODP_SPLIT_1/0 serves
  // citywide distribution district polygons). Report explicit advisory status
  // instead of generating false 0m district-polygon conflicts.
  conflicts.push({
    key: 'electricitySubstations',
    label: 'Electricity Substations',
    datasetName: 'No public CoCT substation point layer',
    datasetUrl: '',
    status: 'advisory',
    truncated: false,
    overlapCount: 0,
    nearestDistanceMeters: null,
    markers: [],
    retrievedAt,
    errorReason: CORRIDOR_SUBSTATION_POINT_ADVISORY,
  });

  return {
    corridorName: input.corridorName?.trim() || 'Proposed Trench Corridor',
    geometry,
    homesPassedCount,
    homesPassedPerKm,
    homesPassedStatus,
    homesPassedError,
    roadSegmentCount,
    roadStatus,
    roadError,
    conflicts,
    conflictMarkers: allConflictMarkers,
    hasAnyConflict: conflicts.some((c) => c.status === 'conflict'),
    hasUnverifiedLayers:
      homesPassedStatus === 'unverified' ||
      homesPassedStatus === 'truncated' ||
      roadStatus === 'unverified' ||
      roadStatus === 'truncated' ||
      conflicts.some(
        (c) => c.status === 'unverified' || c.status === 'truncated' || c.truncated,
      ),
    retrievedAt,
    disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
  };
}

/**
 * Produces a PII-scrubbed corridor screening summary safe to send to an LLM
 * summarization endpoint via scrubParcelData.
 */
export function scrubCorridorSummaryForLlm(
  result: CorridorWayleaveScreeningResult,
  extraContext?: Record<string, unknown>,
): Record<string, unknown> {
  const payload = {
    corridorName: result.corridorName,
    trenchLengthMeters: result.geometry.trenchLengthMeters,
    trenchLengthKm: result.geometry.trenchLengthKm,
    halfWidthMeters: result.geometry.halfWidthMeters,
    homesPassedCount: result.homesPassedCount,
    homesPassedPerKm: result.homesPassedPerKm,
    homesPassedStatus: result.homesPassedStatus,
    roadSegmentCount: result.roadSegmentCount,
    roadStatus: result.roadStatus,
    conflicts: result.conflicts.map((c) => ({
      layer: c.key,
      label: c.label,
      status: c.status,
      truncated: c.truncated,
      overlapCount: c.overlapCount,
      nearestDistanceMeters: c.nearestDistanceMeters,
      retrievedAt: c.retrievedAt,
      errorReason: c.errorReason,
    })),
    retrievedAt: result.retrievedAt,
    disclaimer: result.disclaimer,
    ...(extraContext ?? {}),
  };
  return geminiService.scrubParcelData(payload);
}
