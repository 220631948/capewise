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
 *     distances, conflict markers, and fail-closed 'unverified' status on error.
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
 *     @turf/distance, @turf/point-to-line-distance, @turf/point-on-feature,
 *     @turf/helpers (modular only; never @turf/turf barrel)
 *   - ../../registry/gisEndpoints (COCT_AGOL_LAYERS, COCT_ODP_LAYERS)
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
 *   - 2026-12-30: Initial implementation of linear corridor trenching and
 *     wayleave conflict screener.
 *
 * AI AGENT NOTES:
 *   - Never report a failed or timed-out upstream layer as 'clear'; always emit
 *     status: 'unverified' with an explicit errorReason.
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
import type { Feature, FeatureCollection, Geometry, LineString, MultiPolygon, Polygon } from 'geojson';
import { COCT_AGOL_LAYERS, COCT_ODP_LAYERS } from '../../registry/gisEndpoints';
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

export type WayleaveLayerStatus = 'conflict' | 'clear' | 'unverified';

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
  homesPassedStatus: 'verified' | 'unverified';
  homesPassedError: string | null;
  roadSegmentCount: number | null;
  roadStatus: 'verified' | 'unverified';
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
const DEFAULT_TIMEOUT_MS = 8_000;

export const CORRIDOR_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary GIS screening against City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit, utility clearance, or Professional Land Surveyor (PLS) certified plan.';

interface ConflictLayerSpec {
  key: WayleaveConflictLayerKey;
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
  {
    key: 'electricitySubstations',
    label: 'Electricity Substations',
    datasetName: 'CoCT Electricity Substations (ODP_SPLIT_1/0)',
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    labelFields: ['SUB_NAME', 'NAME', 'SUBSTATION', 'VOLTAGE', 'OBJECTID'],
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
  return `${layerUrl}/query?${params.toString()}`;
}

function resolveRequestUrl(targetUrl: string, useProxy: boolean): string {
  if (!useProxy) return targetUrl;
  const base = getApiBaseUrl();
  const encoded = encodeURIComponent(targetUrl);
  return base ? `${base}/api/proxy?url=${encoded}` : `/api/proxy?url=${encoded}`;
}

async function fetchArcGisGeoJsonLayer(
  layerUrl: string,
  bbox: Wgs84Bbox,
  maxRecords: number,
  deps: { fetchImpl: typeof fetch; useProxy: boolean; timeoutMs: number },
): Promise<{ ok: true; features: Feature<Geometry>[] } | { ok: false; reason: string }> {
  const queryUrl = buildArcGisBboxQueryUrl(layerUrl, bbox, maxRecords);
  const requestUrl = resolveRequestUrl(queryUrl, deps.useProxy);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    const response = await deps.fetchImpl(requestUrl, { signal: controller.signal });
    if (!response.ok) {
      return { ok: false, reason: `Upstream HTTP ${response.status}` };
    }
    const payload = (await response.json()) as Partial<FeatureCollection<Geometry>> & {
      error?: { code?: number; message?: string };
    };
    if (payload.error) {
      return {
        ok: false,
        reason: payload.error.message || `ArcGIS error ${payload.error.code ?? 'unknown'}`,
      };
    }
    const features = Array.isArray(payload.features)
      ? payload.features.filter((f): f is Feature<Geometry> => Boolean(f && f.geometry))
      : [];
    return { ok: true, features };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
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

function computeDistanceToCenterlineMeters(
  feature: Feature<Geometry>,
  lineFeature: Feature<LineString>,
): number | null {
  try {
    if (turfBooleanIntersects(feature, lineFeature)) {
      return 0;
    }
    const anchor = extractFeatureAnchor(feature);
    if (!anchor) return null;
    const distKm = turfPointToLineDistance(turfPoint(anchor), lineFeature, {
      units: 'kilometers',
    });
    if (Number.isFinite(distKm) && distKm >= 0) {
      return Math.round(distKm * 1000);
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
  const queryDeps = { fetchImpl, useProxy, timeoutMs };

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
  let homesPassedStatus: 'verified' | 'unverified' = 'unverified';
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
    homesPassedStatus = 'verified';
  } else {
    homesPassedError = 'reason' in addressRes ? addressRes.reason : 'Address layer request failed';
  }

  // 2. Road centerline alignment segments
  let roadSegmentCount: number | null = null;
  let roadStatus: 'verified' | 'unverified' = 'unverified';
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
    roadStatus = 'verified';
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

    conflicts.push({
      key: spec.key,
      label: spec.label,
      datasetName: spec.datasetName,
      datasetUrl: spec.url,
      status: overlapCount > 0 ? 'conflict' : 'clear',
      overlapCount,
      nearestDistanceMeters,
      markers: layerMarkers,
      retrievedAt,
      errorReason: null,
    });
  }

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
      roadStatus === 'unverified' ||
      conflicts.some((c) => c.status === 'unverified'),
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
