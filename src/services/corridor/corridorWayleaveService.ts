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
 *     COCT_AGOL_LAYERS.wetlands, COCT_AGOL_LAYERS.floodLinesAndRiskAreas,
 *     COCT_ODP_LAYERS.heritage, and COCT_ODP_LAYERS.electricitySubstations
 *     with overlap counts, nearest boundary distances, conflict markers,
 *     bounded ArcGIS pagination, esapqa <-> citymaps failover, and fail-closed
 *     'unverified'/'truncated' status on error or transfer-limit truncation.
 *   - Evaluate deterministic statutory triggers: NHRA Section 38(1)(a) (> 300 m
 *     linear development NID), province-wide NHRA heritage applicability (never
 *     blanket heritage-clear outside mapped ODP_SPLIT_3/3 polygons), NEMA
 *     Listing Notice 1 (GN R983 Activities 12 & 19, >= 32 m watercourse/flood
 *     buffer), and NWA Section 21(c)/(i) (GN 509 of 2016, 500 m wetland
 *     regulated area).
 *   - Emit explicit unscreened coverage gap entries for underground municipal
 *     utilities and non-municipal road authorities, plus canonical fail-closed
 *     incompleteLayerCount / truncatedLayerCount / unverifiedLayerCount counts.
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
 *   - 2027-01-01: Added deterministic statutory trigger engine (NHRA Section
 *     38(1)(a) > 300 m, province-wide NHRA advisory, NEMA 32 m buffer, NWA
 *     500 m wetland proximity), COCT_AGOL_LAYERS.floodLinesAndRiskAreas,
 *     renamed Mapped Wetlands (CoCT), explicit unscreened utility/road-authority
 *     gaps, and canonical fail-closed incompleteLayerCount/truncatedLayerCount/
 *     unverifiedLayerCount summary counts.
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
  | 'floodLinesAndRiskAreas'
  | 'heritage'
  | 'electricitySubstations';

export type WayleaveLayerStatus = 'conflict' | 'clear' | 'advisory' | 'unverified' | 'truncated';

export type CorridorDensityStatus = 'verified' | 'unverified' | 'truncated';

export type StatutoryTriggerStatus = 'triggered' | 'advisory' | 'unverified';

export interface CorridorStatutoryTrigger {
  id: 'nhra-s38-1-a' | 'nhra-province-wide' | 'nema-32m-watercourse' | 'nwa-500m-wetland';
  statute: string;
  authority: string;
  status: StatutoryTriggerStatus;
  title: string;
  summary: string;
  thresholdMeters: number | null;
  measuredMeters: number | null;
}

export interface UnscreenedCoverageGap {
  key: 'undergroundMunicipalUtilities' | 'nonMunicipalRoadAuthorities';
  label: string;
  category: 'underground_utilities' | 'road_authorities';
  status: 'not_screened';
  scope: string;
  requiredAction: string;
}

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
  advisoryNote?: string | null;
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
  incompleteLayerCount: number;
  truncatedLayerCount: number;
  unverifiedLayerCount: number;
  statutoryTriggers: CorridorStatutoryTrigger[];
  unscreenedCoverage: readonly UnscreenedCoverageGap[];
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
export const NHRA_SECTION_38_LINEAR_THRESHOLD_METERS = 300;
export const NEMA_WATERCOURSE_BUFFER_METERS = 32;
export const NWA_WETLAND_REGULATED_AREA_METERS = 500;
const DEFAULT_TIMEOUT_MS = 8_000;

export const CORRIDOR_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary GIS screening against City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit, utility clearance, or Professional Land Surveyor (PLS) certified plan.';

export const WAYLEAVE_UNSCREENED_COVERAGE_GAPS: readonly UnscreenedCoverageGap[] = Object.freeze([
  {
    key: 'undergroundMunicipalUtilities',
    label: 'Underground Municipal Utilities',
    category: 'underground_utilities',
    status: 'not_screened',
    scope:
      'Water mains, sewer pipelines, stormwater culverts, MV/HV electricity cables, and third-party fibre ducts',
    requiredAction:
      'Obtain City of Cape Town Wayleave Management System (WMS) service plans, Eskom/CoCT cable records, and on-site GPR or trial-hole detection before excavation.',
  },
  {
    key: 'nonMunicipalRoadAuthorities',
    label: 'Non-Municipal Road Authorities',
    category: 'road_authorities',
    status: 'not_screened',
    scope:
      'Western Cape Provincial Roads (Department of Infrastructure) and SANRAL national road reserves',
    requiredAction:
      'Confirm road-authority proclamation status and apply separately to Western Cape Government or SANRAL where the route crosses non-municipal reserves.',
  },
]);

interface ConflictLayerSpec {
  key: WayleaveConflictLayerKey;
  label: string;
  datasetName: string;
  url: string;
  labelFields: readonly string[];
  maxRecords: number;
  minQueryBufferMeters?: number;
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
    label: 'Mapped Wetlands (CoCT)',
    datasetName: 'CoCT Wetlands (AGOL Wetlands/0)',
    url: COCT_AGOL_LAYERS.wetlands.url,
    labelFields: ['WETLAND_NAME', 'NAME', 'CBA_CAT', 'SYSTEM', 'OBJECTID'],
    maxRecords: 200,
    minQueryBufferMeters: NWA_WETLAND_REGULATED_AREA_METERS,
  },
  {
    key: 'floodLinesAndRiskAreas',
    label: 'Flood Lines & Risk Areas',
    datasetName: 'CoCT Flood Lines & Risk Areas (AGOL Flood_Lines_and_Risk_Areas/0)',
    url: COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url,
    labelFields: [
      'FLOOD_LINE',
      'FLOODLINE',
      'RISK_AREA',
      'RIVER_NAME',
      'NAME',
      'DESC_',
      'TYPE',
      'OBJECTID',
    ],
    maxRecords: 200,
    minQueryBufferMeters: NEMA_WATERCOURSE_BUFFER_METERS,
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

function computeStatutoryBuffer(
  geometry: CorridorGeometryResult,
  minMeters: number,
): { bufferFeature: Feature<Polygon | MultiPolygon>; bbox: Wgs84Bbox } {
  if (geometry.halfWidthMeters >= minMeters) {
    return { bufferFeature: geometry.bufferFeature, bbox: geometry.bbox };
  }
  const buffered = turfBuffer(geometry.lineFeature, minMeters, { units: 'meters' });
  if (
    !buffered ||
    (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')
  ) {
    return { bufferFeature: geometry.bufferFeature, bbox: geometry.bbox };
  }
  const bufferFeature = buffered as Feature<Polygon | MultiPolygon>;
  const rawBbox = turfBbox(bufferFeature);
  return {
    bufferFeature,
    bbox: [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]],
  };
}

/**
 * Screens a linear trench corridor against CoCT address points, road centerlines,
 * registered wayleave conflict layers (railway, mapped wetlands, flood lines &
 * risk areas, heritage overlay, electricity substations), and deterministic NHRA /
 * NEMA / NWA statutory triggers. Any failed or timed-out conflict layer is marked
 * 'unverified' instead of 'clear', and heritage outside mapped ODP_SPLIT_3/3
 * polygons is marked 'advisory' (never blanket 'clear').
 */
export async function screenCorridorWayleave(
  input: CorridorWayleaveScreeningInput,
  deps: CorridorScreeningDeps = {},
): Promise<CorridorWayleaveScreeningResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const geometry = computeCorridorGeometry(input.coordinates, input.halfWidthMeters);

  // Statutory environmental buffers (minimum 32 m for NEMA Listing Notice 1 and
  // 500 m for NWA Section 21(c)/(i) wetland regulated area) run regardless of
  // how narrow the user's trench corridor half-width is.
  const nemaBuffer = computeStatutoryBuffer(geometry, NEMA_WATERCOURSE_BUFFER_METERS);
  const nwaWetlandBuffer = computeStatutoryBuffer(geometry, NWA_WETLAND_REGULATED_AREA_METERS);

  const fetchImpl = deps.fetchImpl ?? fetch;
  const useProxy = deps.useProxy ?? (typeof window !== 'undefined' && !deps.fetchImpl);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const queryDeps = { fetchImpl, useProxy, timeoutMs, nowMs };

  const resolveLayerQueryBbox = (spec: ConflictLayerSpec): Wgs84Bbox => {
    if (spec.minQueryBufferMeters === NWA_WETLAND_REGULATED_AREA_METERS) {
      return nwaWetlandBuffer.bbox;
    }
    if (spec.minQueryBufferMeters === NEMA_WATERCOURSE_BUFFER_METERS) {
      return nemaBuffer.bbox;
    }
    return geometry.bbox;
  };

  const [addressRes, roadRes, ...conflictResults] = await Promise.all([
    fetchArcGisGeoJsonLayer(COCT_ODP_LAYERS.addressPoints.url, geometry.bbox, 1000, queryDeps),
    fetchArcGisGeoJsonLayer(COCT_ODP_LAYERS.roadCenterline.url, geometry.bbox, 500, queryDeps),
    ...WAYLEAVE_CONFLICT_LAYER_SPECS.map((spec) =>
      fetchArcGisGeoJsonLayer(spec.url, resolveLayerQueryBbox(spec), spec.maxRecords, queryDeps),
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

  // 3. Wayleave conflict screening across the 5 registered layers + statutory environmental buffer pass
  const conflicts: WayleaveLayerCheck[] = [];
  const allConflictMarkers: CorridorConflictMarker[] = [];

  let nema32mHitCount = 0;
  let nema32mNearestMeters: number | null = null;
  let nwa500mHitCount = 0;
  let nwa500mNearestMeters: number | null = null;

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
        advisoryNote: null,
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

      // Statutory environmental buffer pass (NEMA >= 32 m for wetlands & flood lines;
      // NWA 500 m regulated area for wetlands).
      if (spec.key === 'wetlands' || spec.key === 'floodLinesAndRiskAreas') {
        let withinNema32m = intersects;
        if (!withinNema32m) {
          try {
            withinNema32m = turfBooleanIntersects(nemaBuffer.bufferFeature, feature);
          } catch {
            withinNema32m = false;
          }
        }
        if (
          !withinNema32m &&
          distanceMeters !== null &&
          distanceMeters <= NEMA_WATERCOURSE_BUFFER_METERS
        ) {
          withinNema32m = true;
        }
        if (withinNema32m) {
          nema32mHitCount += 1;
          const d = distanceMeters ?? 0;
          if (nema32mNearestMeters === null || d < nema32mNearestMeters) {
            nema32mNearestMeters = d;
          }
        }
      }

      if (spec.key === 'wetlands') {
        let withinNwa500m = intersects;
        if (!withinNwa500m) {
          try {
            withinNwa500m = turfBooleanIntersects(nwaWetlandBuffer.bufferFeature, feature);
          } catch {
            withinNwa500m = false;
          }
        }
        if (
          !withinNwa500m &&
          distanceMeters !== null &&
          distanceMeters <= NWA_WETLAND_REGULATED_AREA_METERS
        ) {
          withinNwa500m = true;
        }
        if (withinNwa500m) {
          nwa500mHitCount += 1;
          const d = distanceMeters ?? 0;
          if (nwa500mNearestMeters === null || d < nwa500mNearestMeters) {
            nwa500mNearestMeters = d;
          }
        }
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

    // Align heritage verdicts with heritageLookup.ts:L118 — NHRA applies province-wide
    // and corridors outside mapped ODP_SPLIT_3/3 polygons are never blanket heritage-clear.
    const layerStatus: WayleaveLayerStatus =
      overlapCount > 0
        ? 'conflict'
        : layerRes.truncated
          ? 'truncated'
          : spec.key === 'heritage'
            ? 'advisory'
            : 'clear';

    const advisoryNote =
      spec.key === 'heritage' && layerStatus === 'advisory'
        ? 'No mapped HPOZ overlap; NHRA applies province-wide (never heritage-clear)'
        : null;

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
      advisoryNote,
    });
  }

  // 4. Deterministic statutory trigger evaluation
  const statutoryTriggers: CorridorStatutoryTrigger[] = [];

  // 4a. NHRA Section 38(1)(a): linear development exceeding 300 m
  if (geometry.trenchLengthMeters > NHRA_SECTION_38_LINEAR_THRESHOLD_METERS) {
    statutoryTriggers.push({
      id: 'nhra-s38-1-a',
      statute: 'NHRA Section 38(1)(a)',
      authority: 'Heritage Western Cape (HWC)',
      status: 'triggered',
      title: 'NHRA Section 38(1)(a) — Linear Development > 300 m',
      summary: `Corridor length (${Math.round(geometry.trenchLengthMeters).toLocaleString()} m) exceeds the 300 m statutory threshold for linear developments. Submit a Notice of Intent to Develop (NID) to Heritage Western Cape before construction.`,
      thresholdMeters: NHRA_SECTION_38_LINEAR_THRESHOLD_METERS,
      measuredMeters: Math.round(geometry.trenchLengthMeters),
    });
  }

  // 4b. Province-wide NHRA rule (aligned with heritageLookup.ts:L118)
  const heritageLayer = conflicts.find((c) => c.key === 'heritage');
  statutoryTriggers.push({
    id: 'nhra-province-wide',
    statute: 'NHRA (Act 25 of 1999)',
    authority: 'Heritage Western Cape (HWC)',
    status:
      heritageLayer?.status === 'conflict'
        ? 'triggered'
        : heritageLayer?.status === 'unverified' || heritageLayer?.status === 'truncated'
          ? 'unverified'
          : 'advisory',
    title: 'Province-Wide Heritage Screening (NHRA)',
    summary:
      heritageLayer?.status === 'conflict'
        ? `Route intersects ${heritageLayer.overlapCount} mapped Heritage Protection Overlay Zone feature(s). HWC and City of Cape Town Heritage Resources Management sign-off is required.`
        : heritageLayer?.status === 'unverified' || heritageLayer?.status === 'truncated'
          ? 'Mapped HPOZ overlay could not be completely verified. NHRA applies province-wide (structures >60 years, archaeological/palaeontological sites) and sites are never heritage-clear.'
          : 'No mapped HPOZ polygon overlap detected, but NHRA applies province-wide (structures >60 years, graves, archaeological sites) — corridors are never blanket heritage-clear.',
    thresholdMeters: null,
    measuredMeters: heritageLayer?.nearestDistanceMeters ?? null,
  });

  // 4c. NEMA Listing Notice 1 (GN R983 Activities 12 & 19 — 32 m watercourse / flood buffer)
  const wetlandsLayer = conflicts.find((c) => c.key === 'wetlands');
  const floodLayer = conflicts.find((c) => c.key === 'floodLinesAndRiskAreas');
  const envLayersIncomplete =
    wetlandsLayer?.status === 'unverified' ||
    wetlandsLayer?.status === 'truncated' ||
    wetlandsLayer?.truncated === true ||
    floodLayer?.status === 'unverified' ||
    floodLayer?.status === 'truncated' ||
    floodLayer?.truncated === true;

  if (nema32mHitCount > 0) {
    statutoryTriggers.push({
      id: 'nema-32m-watercourse',
      statute: 'NEMA Listing Notice 1 (GN R983 Activities 12 & 19)',
      authority: 'Western Cape DEA&DP',
      status: 'triggered',
      title: 'NEMA 32 m Watercourse & Flood-Risk Proximity',
      summary: `${nema32mHitCount} mapped wetland or flood-risk feature(s) lie within the 32 m NEMA statutory buffer (nearest ${nema32mNearestMeters ?? 0} m from centerline). Basic Assessment / environmental authorisation screening is required even where trench width is narrower than 32 m.`,
      thresholdMeters: NEMA_WATERCOURSE_BUFFER_METERS,
      measuredMeters: nema32mNearestMeters,
    });
  } else if (envLayersIncomplete) {
    statutoryTriggers.push({
      id: 'nema-32m-watercourse',
      statute: 'NEMA Listing Notice 1 (GN R983 Activities 12 & 19)',
      authority: 'Western Cape DEA&DP',
      status: 'unverified',
      title: 'NEMA 32 m Watercourse & Flood-Risk Proximity',
      summary:
        'Mapped wetlands or flood-line layers were incomplete or unavailable; 32 m NEMA watercourse proximity cannot be ruled out without manual verification.',
      thresholdMeters: NEMA_WATERCOURSE_BUFFER_METERS,
      measuredMeters: null,
    });
  }

  // 4d. NWA Section 21(c) & (i) (GN 509 of 2016 — 500 m wetland regulated area)
  const wetlandsIncomplete =
    wetlandsLayer?.status === 'unverified' ||
    wetlandsLayer?.status === 'truncated' ||
    wetlandsLayer?.truncated === true;

  if (nwa500mHitCount > 0) {
    statutoryTriggers.push({
      id: 'nwa-500m-wetland',
      statute: 'NWA Section 21(c) & (i) (GN 509 of 2016)',
      authority: 'Department of Water and Sanitation (DWS) / BOCMA',
      status: 'triggered',
      title: 'NWA 500 m Wetland Regulated Area Proximity',
      summary: `${nwa500mHitCount} mapped CoCT wetland feature(s) fall within 500 m of the corridor (nearest ${nwa500mNearestMeters ?? 0} m). Water Use Authorisation (General Authorisation or WULA) risk assessment is required under GN 509 of 2016.`,
      thresholdMeters: NWA_WETLAND_REGULATED_AREA_METERS,
      measuredMeters: nwa500mNearestMeters,
    });
  } else if (wetlandsIncomplete) {
    statutoryTriggers.push({
      id: 'nwa-500m-wetland',
      statute: 'NWA Section 21(c) & (i) (GN 509 of 2016)',
      authority: 'Department of Water and Sanitation (DWS) / BOCMA',
      status: 'unverified',
      title: 'NWA 500 m Wetland Regulated Area Proximity',
      summary:
        'Mapped CoCT wetlands layer was incomplete or unavailable; 500 m NWA wetland proximity cannot be ruled out.',
      thresholdMeters: NWA_WETLAND_REGULATED_AREA_METERS,
      measuredMeters: null,
    });
  }

  // 5. Canonical fail-closed summary counts
  const unverifiedLayerCount = conflicts.filter((c) => c.status === 'unverified').length;
  const truncatedLayerCount = conflicts.filter(
    (c) => c.status === 'truncated' || c.truncated,
  ).length;
  const incompleteLayerCount = conflicts.filter(
    (c) => c.status === 'unverified' || c.status === 'truncated' || c.truncated,
  ).length;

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
      incompleteLayerCount > 0,
    incompleteLayerCount,
    truncatedLayerCount,
    unverifiedLayerCount,
    statutoryTriggers,
    unscreenedCoverage: WAYLEAVE_UNSCREENED_COVERAGE_GAPS,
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
  const activeStatutoryTriggerCount = result.statutoryTriggers.filter(
    (t) => t.status === 'triggered',
  ).length;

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
    incompleteLayerCount: result.incompleteLayerCount,
    truncatedLayerCount: result.truncatedLayerCount,
    unverifiedLayerCount: result.unverifiedLayerCount,
    statutoryTriggerCount: activeStatutoryTriggerCount,
    statutoryTriggers: result.statutoryTriggers.map((t) => ({
      id: t.id,
      statute: t.statute,
      authority: t.authority,
      status: t.status,
      thresholdMeters: t.thresholdMeters,
      measuredMeters: t.measuredMeters,
    })),
    unscreenedCoverage: result.unscreenedCoverage.map((gap) => ({
      key: gap.key,
      label: gap.label,
      status: gap.status,
      scope: gap.scope,
    })),
    conflicts: result.conflicts.map((c) => ({
      layer: c.key,
      label: c.label,
      status: c.status,
      truncated: c.truncated,
      overlapCount: c.overlapCount,
      nearestDistanceMeters: c.nearestDistanceMeters,
      retrievedAt: c.retrievedAt,
      errorReason: c.errorReason,
      advisoryNote: c.advisoryNote ?? null,
    })),
    retrievedAt: result.retrievedAt,
    disclaimer: result.disclaimer,
    ...(extraContext ?? {}),
  };
  return geminiService.scrubParcelData(payload);
}
