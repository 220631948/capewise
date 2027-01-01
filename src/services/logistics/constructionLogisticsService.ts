/**
 * ============================================================
 * FILE: src/services/logistics/constructionLogisticsService.ts
 * PURPOSE:
 *   Pure-TypeScript construction site logistics, tower crane jib oversail,
 *   sidewalk hoarding buffer, and City of Cape Town transit/utility conflict
 *   screening service. Validates EPSG:4326 [longitude, latitude] coordinates,
 *   computes circular jib sweeps and hoarding buffers via modular @turf/*
 *   packages, deduplicates oversailing neighbor parcel lookups through
 *   SpatialNeighborCoordinator, screens against 6 registered CoCT layers with
 *   bounded pagination and failover, and enforces fail-closed UNKNOWN_COVERAGE
 *   semantics on any upstream error, timeout, or truncated page.
 *
 * RESPONSIBILITIES:
 *   - Validate crane mast coordinates and optional parcel polygon rings using
 *     src/utils/coordinateGuards.ts (reject Null Island [0, 0], non-finite,
 *     and out-of-bounds EPSG:4326 coordinates).
 *   - Compute circular crane jib sweep polygon and hoarding buffer polygon
 *     with modular @turf/circle, @turf/buffer, @turf/intersect, and @turf/area.
 *   - Query COCT_AGOL_LAYERS.property via SpatialNeighborCoordinator to
 *     deduplicate radius lookups as users adjust jib length, and compute
 *     neighbor erf overlap areas in square meters.
 *   - Screen hoarding and crane footprints against COCT_ODP_LAYERS.roadCenterline,
 *     COCT_ODP_LAYERS.mycitiStops, COCT_ODP_LAYERS.taxiRoutes,
 *     COCT_ODP_LAYERS.parkingPt1, COCT_ODP_LAYERS.electricitySubstations, and
 *     COCT_AGOL_LAYERS.buildingPlans using fetchWithCoctFailover and bounded
 *     ArcGIS pagination.
 *   - Fail closed to UNKNOWN_COVERAGE on any upstream error, timeout, or
 *     transfer-limit truncation so no summary badge ever falsely reports CLEAR.
 *   - Map triggered oversail and hoarding/transit conflicts to verified
 *     StatutoryCitationKey entries in statutoryCitationRegistry.ts.
 *
 * ARCHITECTURE ROLE:
 *   Pure framework-free domain service consumed lazily by MapPage /
 *   ConstructionLogisticsPanel and unit tests.
 *
 * KEY ELEMENTS:
 *   - validateCraneMastCoordinate(coord)
 *   - computeConstructionLogisticsGeometry(input)
 *   - screenConstructionLogistics(input, deps)
 *   - CONSTRUCTION_LOGISTICS_DISCLAIMER
 *   - LOGISTICS_CONFLICT_LAYER_SPECS
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/bbox, @turf/boolean-intersects, @turf/buffer,
 *     @turf/circle, @turf/distance, @turf/helpers, @turf/intersect,
 *     @turf/point-on-feature (modular only; never @turf/turf barrel)
 *   - ../../registry/gisEndpoints (COCT_AGOL_LAYERS, COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ../../utils/coordinateGuards (assertValidLngLat, isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../../utils/apiConfig (getApiBaseUrl)
 *   - ../spatialNeighborCoordinator (querySpatialNeighbors, SpatialNeighborCoordinator)
 *   - ../permitwise/statutoryCitationRegistry (getStatutoryCitation, StatutoryCitationKey)
 *
 * DATA FLOW:
 *   Input: craneMast [lng, lat], jibRadiusMeters, optional parcelPolygon, hoardingOffsetMeters
 *   Output: ConstructionLogisticsScreeningResult with geometry, oversailing neighbor erven,
 *           per-layer conflict checks, triggered statutory citations, conflict markers,
 *           overall fail-closed status, and advisory disclaimer.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation of construction logistics and crane oversail screener.
 *
 * AI AGENT NOTES:
 *   - Never report a failed, timed-out, or truncated upstream layer as CLEAR;
 *     always emit UNKNOWN_COVERAGE and block overallStatus from returning CLEAR.
 *   - Never import @turf/turf barrel; keep all Turf imports modular.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfBuffer from '@turf/buffer';
import turfCircle from '@turf/circle';
import turfDistance from '@turf/distance';
import {
  feature as turfFeature,
  featureCollection as turfFeatureCollection,
  point as turfPoint,
} from '@turf/helpers';
import turfIntersect from '@turf/intersect';
import turfPointOnFeature from '@turf/point-on-feature';
import type {
  Feature,
  FeatureCollection,
  Geometry,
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
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
  type StatutoryCitationKey,
} from '../permitwise/statutoryCitationRegistry';
import {
  querySpatialNeighbors,
  type SpatialNeighborCoordinator,
} from '../spatialNeighborCoordinator';

export type LogisticsLngLat = readonly [number, number];

export type LogisticsConflictLayerKey =
  | 'roadCenterline'
  | 'mycitiStops'
  | 'taxiRoutes'
  | 'parkingPt1'
  | 'electricitySubstations'
  | 'buildingPlans';

export type LogisticsLayerStatus = 'CONFLICT' | 'CLEAR' | 'UNKNOWN_COVERAGE';

export type LogisticsOverallStatus = 'CLEAR' | 'CONFLICTS_FOUND' | 'UNKNOWN_COVERAGE';

export interface LogisticsConflictMarker {
  layerKey: LogisticsConflictLayerKey;
  layerLabel: string;
  label: string;
  coordinates: [number, number];
  distanceFromMastMeters: number;
}

export interface LogisticsLayerCheck {
  key: LogisticsConflictLayerKey;
  label: string;
  datasetName: string;
  datasetUrl: string;
  status: LogisticsLayerStatus;
  truncated: boolean;
  overlapCount: number;
  nearestDistanceMeters: number | null;
  markers: LogisticsConflictMarker[];
  citationKeys: StatutoryCitationKey[];
  retrievedAt: string;
  errorReason: string | null;
}

export interface OversailingNeighborParcel {
  parcelKey: string;
  erfNumber: string;
  sg26Code: string | null;
  suburb: string | null;
  streetAddress: string | null;
  overlapAreaSqm: number;
  parcelAreaSqm: number;
  overlapPct: number;
  anchorCoordinates: [number, number] | null;
  geometry: Polygon | MultiPolygon;
  consentRequired: boolean;
}

export interface NeighborOversailResult {
  status: LogisticsLayerStatus;
  truncated: boolean;
  fromCache: boolean;
  parcels: OversailingNeighborParcel[];
  totalOverlapAreaSqm: number;
  datasetUrl: string;
  retrievedAt: string;
  errorReason: string | null;
}

export interface TriggeredLogisticsPermit {
  citationKey: StatutoryCitationKey;
  citation: StatutoryCitationEntry;
  triggerReason: string;
}

export interface ConstructionLogisticsGeometry {
  craneMast: [number, number];
  jibRadiusMeters: number;
  hoardingOffsetMeters: number;
  jibSweepFeature: Feature<Polygon>;
  jibSweepAreaSqm: number;
  parcelFeature: Feature<Polygon | MultiPolygon> | null;
  hoardingFeature: Feature<Polygon | MultiPolygon>;
  hoardingAreaSqm: number;
  jibBbox: Wgs84Bbox;
  combinedBbox: Wgs84Bbox;
}

export interface ConstructionLogisticsInput {
  craneMast: LogisticsLngLat;
  jibRadiusMeters: number;
  hoardingOffsetMeters: number;
  parcelPolygon?: Feature<Polygon | MultiPolygon> | Polygon | MultiPolygon | null;
  hostErfNumber?: string | null;
  hostSg26Code?: string | null;
  siteName?: string | null;
}

export interface ConstructionLogisticsScreeningResult {
  siteName: string;
  geometry: ConstructionLogisticsGeometry;
  neighborOversail: NeighborOversailResult;
  conflicts: LogisticsLayerCheck[];
  conflictMarkers: LogisticsConflictMarker[];
  triggeredPermits: TriggeredLogisticsPermit[];
  overallStatus: LogisticsOverallStatus;
  hasAnyConflict: boolean;
  hasUnknownCoverage: boolean;
  canClaimClear: boolean;
  retrievedAt: string;
  disclaimer: string;
}

export interface ConstructionLogisticsDeps {
  fetchImpl?: typeof fetch;
  useProxy?: boolean;
  timeoutMs?: number;
  nowMs?: number;
  neighborCoordinator?: SpatialNeighborCoordinator;
  signal?: AbortSignal;
}

export const DEFAULT_JIB_RADIUS_METERS = 40;
export const MAX_JIB_RADIUS_METERS = 200;
export const DEFAULT_HOARDING_OFFSET_METERS = 2.5;
export const MAX_HOARDING_OFFSET_METERS = 50;
export const MAX_ARCGIS_PAGES_PER_LAYER = 5;
const DEFAULT_TIMEOUT_MS = 8_000;
const CIRCLE_STEPS = 64;

export const CONSTRUCTION_LOGISTICS_DISCLAIMER =
  'PRELIMINARY SITE LOGISTICS SCREENING ONLY: Advisory GIS screening against City of Cape Town open datasets. Does not replace City of Cape Town hoarding permits, temporary road closure Traffic Management Plans, adjoining owner crane oversail agreements, or a Professional Land Surveyor (PLS) certified plan.';

interface LogisticsConflictLayerSpec {
  key: LogisticsConflictLayerKey;
  label: string;
  datasetName: string;
  url: string;
  labelFields: readonly string[];
  maxRecords: number;
  citationKeys: readonly StatutoryCitationKey[];
}

export const LOGISTICS_CONFLICT_LAYER_SPECS: readonly LogisticsConflictLayerSpec[] = Object.freeze([
  {
    key: 'roadCenterline',
    label: 'Public Road Centerline',
    datasetName: 'CoCT Road Centerline (ODP_SPLIT_6/8)',
    url: COCT_ODP_LAYERS.roadCenterline.url,
    labelFields: ['STR_NAME', 'ROAD_NAME', 'NAME', 'FULL_NAME', 'CLASS', 'OBJECTID'],
    maxRecords: 200,
    citationKeys: ['COCT_SIDEWALK_HOARDING_PERMIT', 'COCT_TEMP_ROAD_CLOSURE_TMP'],
  },
  {
    key: 'mycitiStops',
    label: 'MyCiTi Bus Stops',
    datasetName: 'CoCT MyCiTi Stops (ODP_SPLIT_6/10)',
    url: COCT_ODP_LAYERS.mycitiStops.url,
    labelFields: ['STOP_NAME', 'STATION_NAME', 'NAME', 'DESC_', 'OBJECTID'],
    maxRecords: 150,
    citationKeys: ['COCT_TEMP_ROAD_CLOSURE_TMP'],
  },
  {
    key: 'taxiRoutes',
    label: 'Minibus Taxi Routes',
    datasetName: 'CoCT Taxi Routes (ODP_SPLIT_6/11)',
    url: COCT_ODP_LAYERS.taxiRoutes.url,
    labelFields: ['ROUTE_NAME', 'DESC_', 'CORRIDOR', 'NAME', 'OBJECTID'],
    maxRecords: 150,
    citationKeys: ['COCT_TEMP_ROAD_CLOSURE_TMP'],
  },
  {
    key: 'parkingPt1',
    label: 'Municipal Parking Bays',
    datasetName: 'CoCT Public Parking (ODP_SPLIT_6/6)',
    url: COCT_ODP_LAYERS.parkingPt1.url,
    labelFields: ['NAME', 'FACILITY', 'TYPE', 'STREET', 'OBJECTID'],
    maxRecords: 150,
    citationKeys: ['COCT_SIDEWALK_HOARDING_PERMIT'],
  },
  {
    key: 'electricitySubstations',
    label: 'Electricity Substations',
    datasetName: 'CoCT Electricity Substations (ODP_SPLIT_1/0)',
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    labelFields: ['SUB_NAME', 'NAME', 'SUBSTATION', 'VOLTAGE', 'OBJECTID'],
    maxRecords: 150,
    citationKeys: ['OHS_ELECTRICAL_COC'],
  },
  {
    key: 'buildingPlans',
    label: 'Active Building Plans',
    datasetName: 'CoCT Building Plans (AGOL Building_Plans/0)',
    url: COCT_AGOL_LAYERS.buildingPlans.url,
    labelFields: ['PLAN_NO', 'CASE_ID', 'ERF_NO', 'ADDRESS', 'STATUS', 'OBJECTID'],
    maxRecords: 200,
    citationKeys: ['COCT_SIDEWALK_HOARDING_PERMIT'],
  },
]);

/**
 * Validates an EPSG:4326 [longitude, latitude] crane mast coordinate.
 * Rejects Null Island [0, 0], non-finite values, and out-of-bounds coordinates.
 */
export function validateCraneMastCoordinate(coord: LogisticsLngLat): [number, number] {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new Error('Crane mast coordinate must be a [longitude, latitude] tuple.');
  }
  const tuple: [number, number] = [Number(coord[0]), Number(coord[1])];
  assertValidLngLat(tuple, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    order: 'null-first',
    requireTuple: true,
    messages: {
      invalidTuple: () => 'Crane mast coordinate must be a [longitude, latitude] tuple.',
      nullIsland: () => 'Invalid crane mast coordinate: [0, 0] is rejected.',
      nonFinite: () => 'Crane mast coordinate must contain finite numeric values.',
      outOfBounds: (lng, lat) =>
        `Crane mast coordinate [${lng}, ${lat}] is outside EPSG:4326 bounds.`,
    },
  });
  return tuple;
}

export function validateJibRadiusMeters(radiusMeters: number): number {
  if (typeof radiusMeters !== 'number' || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error('Crane jib radius must be a positive finite number in meters.');
  }
  if (radiusMeters > MAX_JIB_RADIUS_METERS) {
    throw new Error(`Crane jib radius must not exceed ${MAX_JIB_RADIUS_METERS} meters.`);
  }
  return radiusMeters;
}

export function validateHoardingOffsetMeters(offsetMeters: number): number {
  if (typeof offsetMeters !== 'number' || !Number.isFinite(offsetMeters) || offsetMeters < 0) {
    throw new Error('Hoarding offset must be a non-negative finite number in meters.');
  }
  if (offsetMeters > MAX_HOARDING_OFFSET_METERS) {
    throw new Error(`Hoarding offset must not exceed ${MAX_HOARDING_OFFSET_METERS} meters.`);
  }
  return offsetMeters;
}

function validatePolygonRings(rings: readonly (readonly Position[])[], label: string): void {
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new Error(`${label} polygon must contain at least one coordinate ring.`);
  }
  for (let rIdx = 0; rIdx < rings.length; rIdx += 1) {
    const ring = rings[rIdx];
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error(`${label} ring #${rIdx + 1} must contain at least 4 vertices.`);
    }
    for (let vIdx = 0; vIdx < ring.length; vIdx += 1) {
      const pt = ring[vIdx];
      if (!Array.isArray(pt) || pt.length < 2) {
        throw new Error(`${label} vertex #${vIdx + 1} must be a [longitude, latitude] tuple.`);
      }
      assertValidLngLat([Number(pt[0]), Number(pt[1])], {
        tolerance: NULL_ISLAND_EPSILON_1E4,
        order: 'null-first',
        requireTuple: true,
        messages: {
          invalidTuple: () => `${label} vertex #${vIdx + 1} must be a [longitude, latitude] tuple.`,
          nullIsland: () => `Invalid ${label} vertex #${vIdx + 1}: [0, 0] is rejected.`,
          nonFinite: () => `${label} vertex #${vIdx + 1} must contain finite numeric values.`,
          outOfBounds: (lng, lat) =>
            `${label} vertex #${vIdx + 1} [${lng}, ${lat}] is outside EPSG:4326 bounds.`,
        },
      });
    }
  }
}

function normalizeParcelPolygon(
  raw: Feature<Polygon | MultiPolygon> | Polygon | MultiPolygon | null | undefined,
): Feature<Polygon | MultiPolygon> | null {
  if (!raw) return null;
  const geom: Polygon | MultiPolygon =
    raw.type === 'Feature' ? raw.geometry : raw;
  if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
    throw new Error('Parcel boundary must be a Polygon or MultiPolygon geometry.');
  }
  if (geom.type === 'Polygon') {
    validatePolygonRings(geom.coordinates, 'Parcel boundary');
  } else {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new Error('Parcel MultiPolygon must contain at least one polygon.');
    }
    for (const poly of geom.coordinates) {
      validatePolygonRings(poly, 'Parcel boundary');
    }
  }
  return turfFeature(geom);
}

function mergeBboxes(a: Wgs84Bbox, b: Wgs84Bbox): Wgs84Bbox {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

/**
 * Computes pure modular Turf geometry for the crane jib sweep circle and
 * hoarding perimeter buffer polygon.
 */
export function computeConstructionLogisticsGeometry(
  input: Pick<
    ConstructionLogisticsInput,
    'craneMast' | 'jibRadiusMeters' | 'hoardingOffsetMeters' | 'parcelPolygon'
  >,
): ConstructionLogisticsGeometry {
  const craneMast = validateCraneMastCoordinate(input.craneMast);
  const jibRadiusMeters = validateJibRadiusMeters(input.jibRadiusMeters);
  const hoardingOffsetMeters = validateHoardingOffsetMeters(input.hoardingOffsetMeters);
  const parcelFeature = normalizeParcelPolygon(input.parcelPolygon);

  const jibSweepFeature = turfCircle(craneMast, jibRadiusMeters, {
    steps: CIRCLE_STEPS,
    units: 'meters',
  });
  const jibSweepAreaSqm = Number(turfArea(jibSweepFeature).toFixed(2));

  let hoardingFeature: Feature<Polygon | MultiPolygon>;
  if (parcelFeature) {
    if (hoardingOffsetMeters > 0) {
      const buffered = turfBuffer(parcelFeature, hoardingOffsetMeters, { units: 'meters' });
      if (
        !buffered ||
        (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')
      ) {
        throw new Error('Unable to compute hoarding perimeter buffer for the supplied parcel.');
      }
      hoardingFeature = buffered as Feature<Polygon | MultiPolygon>;
    } else {
      hoardingFeature = parcelFeature;
    }
  } else {
    const fallbackRadius = Math.max(hoardingOffsetMeters, 5);
    hoardingFeature = turfCircle(craneMast, fallbackRadius, {
      steps: CIRCLE_STEPS,
      units: 'meters',
    });
  }

  const hoardingAreaSqm = Number(turfArea(hoardingFeature).toFixed(2));
  const rawJibBbox = turfBbox(jibSweepFeature);
  const jibBbox: Wgs84Bbox = [rawJibBbox[0], rawJibBbox[1], rawJibBbox[2], rawJibBbox[3]];
  const rawHoardingBbox = turfBbox(hoardingFeature);
  const hoardingBbox: Wgs84Bbox = [
    rawHoardingBbox[0],
    rawHoardingBbox[1],
    rawHoardingBbox[2],
    rawHoardingBbox[3],
  ];
  const combinedBbox = mergeBboxes(jibBbox, hoardingBbox);

  return {
    craneMast,
    jibRadiusMeters,
    hoardingOffsetMeters,
    jibSweepFeature,
    jibSweepAreaSqm,
    parcelFeature,
    hoardingFeature,
    hoardingAreaSqm,
    jibBbox,
    combinedBbox,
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

type ArcGisLayerFetchResult =
  | { ok: true; features: Feature<Geometry>[]; truncated: boolean }
  | { ok: false; reason: string };

async function fetchArcGisGeoJsonLayer(
  layerUrl: string,
  bbox: Wgs84Bbox,
  maxRecords: number,
  deps: {
    fetchImpl: typeof fetch;
    useProxy: boolean;
    timeoutMs: number;
    nowMs: number;
    signal?: AbortSignal;
  },
): Promise<ArcGisLayerFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);

  const onExternalAbort = () => controller.abort(deps.signal?.reason);
  if (deps.signal) {
    if (deps.signal.aborted) {
      clearTimeout(timer);
      return { ok: false, reason: 'Request was cancelled before completion' };
    }
    deps.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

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
    if (deps.signal) {
      deps.signal.removeEventListener('abort', onExternalAbort);
    }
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
    // Ignore malformed geometry
  }
  return null;
}

function extractPropertyString(
  props: Record<string, unknown>,
  fields: readonly string[],
): string | null {
  for (const field of fields) {
    const raw = props[field];
    if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
      return String(raw).trim();
    }
  }
  return null;
}

function isSameParcelAsHost(
  props: Record<string, unknown>,
  parcelFeature: Feature<Polygon | MultiPolygon>,
  hostErfNumber: string | null,
  hostSg26Code: string | null,
  hostPolygon: Feature<Polygon | MultiPolygon> | null,
): boolean {
  const sg26 = extractPropertyString(props, ['SG26_CODE', 'SG26', 'SL_LAND_PRCL_KEY']);
  if (hostSg26Code && sg26 && sg26.toUpperCase() === hostSg26Code.trim().toUpperCase()) {
    return true;
  }
  const erfNo = extractPropertyString(props, ['PRTY_NMBR', 'ERF_NO', 'ERF_NUMBER', 'ERF']);
  if (hostErfNumber && erfNo && erfNo.toUpperCase() === hostErfNumber.trim().toUpperCase()) {
    return true;
  }
  if (hostPolygon) {
    try {
      const hostArea = turfArea(hostPolygon);
      const candidateArea = turfArea(parcelFeature);
      if (hostArea > 0 && candidateArea > 0) {
        const overlap = turfIntersect(turfFeatureCollection([hostPolygon, parcelFeature]));
        if (overlap) {
          const overlapArea = turfArea(overlap);
          const ratioHost = overlapArea / hostArea;
          const ratioCandidate = overlapArea / candidateArea;
          if (ratioHost >= 0.9 && ratioCandidate >= 0.9) {
            return true;
          }
        }
      }
    } catch {
      // Ignore topology comparison failure
    }
  }
  return false;
}

function extractFeatureLabel(
  feature: Feature<Geometry>,
  labelFields: readonly string[],
  fallbackPrefix: string,
  index: number,
): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const found = extractPropertyString(props, labelFields);
  return found ?? `${fallbackPrefix} #${index + 1}`;
}

function computeDistanceFromMastMeters(
  feature: Feature<Geometry>,
  craneMast: [number, number],
): number | null {
  const anchor = extractFeatureAnchor(feature);
  if (!anchor) return null;
  try {
    const distMeters = turfDistance(turfPoint(craneMast), turfPoint(anchor), { units: 'meters' });
    return Number.isFinite(distMeters) && distMeters >= 0 ? Math.round(distMeters) : null;
  } catch {
    return null;
  }
}

/**
 * Screens a tower crane jib sweep and hoarding buffer footprint against:
 * 1. Adjoining neighbor parcels (COCT_AGOL_LAYERS.property via SpatialNeighborCoordinator)
 * 2. Six registered CoCT transit, parking, utility, and building plan layers
 *
 * Enforces fail-closed UNKNOWN_COVERAGE whenever any upstream feed fails, times out,
 * or truncates records at the ArcGIS transfer limit.
 */
export async function screenConstructionLogistics(
  input: ConstructionLogisticsInput,
  deps: ConstructionLogisticsDeps = {},
): Promise<ConstructionLogisticsScreeningResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const geometry = computeConstructionLogisticsGeometry(input);

  const fetchImpl = deps.fetchImpl ?? fetch;
  const useProxy = deps.useProxy ?? (typeof window !== 'undefined' && !deps.fetchImpl);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const queryDeps = {
    fetchImpl,
    useProxy,
    timeoutMs,
    nowMs,
    ...(deps.signal ? { signal: deps.signal } : {}),
  };

  const runNeighborQuery = async (): Promise<NeighborOversailResult> => {
    const datasetUrl = COCT_AGOL_LAYERS.property.url;
    const queryFn = async (
      center: [number, number],
      radiusMeters: number,
      signal: AbortSignal,
    ) => {
      const searchCircle = turfCircle(center, radiusMeters, {
        steps: 32,
        units: 'meters',
      });
      const rawBbox = turfBbox(searchCircle);
      const searchBbox: Wgs84Bbox = [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]];
      const res = await fetchArcGisGeoJsonLayer(datasetUrl, searchBbox, 250, {
        ...queryDeps,
        signal,
      });
      if (!res.ok) {
        const failureMessage = 'reason' in res ? res.reason : 'Property layer request failed';
        throw new Error(failureMessage);
      }
      return {
        neighbors: res.features,
        complete: !res.truncated,
        completeUpToRadiusMeters: res.truncated ? 0 : radiusMeters,
      };
    };

    try {
      const coordQuery = deps.neighborCoordinator
        ? deps.neighborCoordinator.query<Feature<Geometry>>({
            center: geometry.craneMast,
            radiusMeters: geometry.jibRadiusMeters,
            signal: deps.signal,
            queryFn,
          })
        : querySpatialNeighbors<Feature<Geometry>>({
            center: geometry.craneMast,
            radiusMeters: geometry.jibRadiusMeters,
            signal: deps.signal,
            queryFn,
          });

      const coordResult = await coordQuery;
      const truncated = !coordResult.complete;
      const hostErfNumber = input.hostErfNumber ?? null;
      const hostSg26Code = input.hostSg26Code ?? null;

      const oversailingParcels: OversailingNeighborParcel[] = [];
      let totalOverlapAreaSqm = 0;

      for (let i = 0; i < coordResult.neighbors.length; i += 1) {
        const candidate = coordResult.neighbors[i];
        if (
          !candidate?.geometry ||
          (candidate.geometry.type !== 'Polygon' && candidate.geometry.type !== 'MultiPolygon')
        ) {
          continue;
        }
        const polyFeature = candidate as Feature<Polygon | MultiPolygon>;
        const props = (polyFeature.properties ?? {}) as Record<string, unknown>;

        if (
          isSameParcelAsHost(
            props,
            polyFeature,
            hostErfNumber,
            hostSg26Code,
            geometry.parcelFeature,
          )
        ) {
          continue;
        }

        let intersection: Feature<Polygon | MultiPolygon> | null = null;
        try {
          intersection = turfIntersect(
            turfFeatureCollection([geometry.jibSweepFeature, polyFeature]),
          );
        } catch {
          intersection = null;
        }

        if (!intersection) continue;

        const overlapAreaRaw = turfArea(intersection);
        if (!Number.isFinite(overlapAreaRaw) || overlapAreaRaw <= 0.1) {
          continue;
        }

        const overlapAreaSqm = Number(overlapAreaRaw.toFixed(1));
        const parcelAreaRaw = turfArea(polyFeature);
        const parcelAreaSqm = Number(
          (Number.isFinite(parcelAreaRaw) && parcelAreaRaw > 0 ? parcelAreaRaw : overlapAreaSqm).toFixed(1),
        );
        const overlapPct = Number(
          Math.min(100, (overlapAreaSqm / Math.max(parcelAreaSqm, 0.1)) * 100).toFixed(1),
        );

        const erfNumber =
          extractPropertyString(props, ['PRTY_NMBR', 'ERF_NO', 'ERF_NUMBER', 'ERF']) ??
          `Parcel #${i + 1}`;
        const sg26Code = extractPropertyString(props, ['SG26_CODE', 'SG26', 'SL_LAND_PRCL_KEY']);
        const suburb = extractPropertyString(props, ['OFC_SBRB_NAME', 'SUBURB', 'ALLOTMENT']);
        const streetAddress = extractPropertyString(props, ['ADR_NO_PRF', 'FULL_ADR', 'ADDRESS']);
        const parcelKey = sg26Code ?? `${erfNumber}-${suburb ?? i}`;

        totalOverlapAreaSqm += overlapAreaSqm;
        oversailingParcels.push({
          parcelKey,
          erfNumber,
          sg26Code,
          suburb,
          streetAddress,
          overlapAreaSqm,
          parcelAreaSqm,
          overlapPct,
          anchorCoordinates: extractFeatureAnchor(intersection),
          geometry: polyFeature.geometry,
          consentRequired: true,
        });
      }

      oversailingParcels.sort((a, b) => b.overlapAreaSqm - a.overlapAreaSqm);

      // Fail closed: any truncated upstream property page produces UNKNOWN_COVERAGE.
      const status: LogisticsLayerStatus = truncated
        ? 'UNKNOWN_COVERAGE'
        : oversailingParcels.length > 0
          ? 'CONFLICT'
          : 'CLEAR';

      return {
        status,
        truncated,
        fromCache: coordResult.fromCache,
        parcels: oversailingParcels,
        totalOverlapAreaSqm: Number(totalOverlapAreaSqm.toFixed(1)),
        datasetUrl,
        retrievedAt,
        errorReason: truncated
          ? 'CoCT property parcel query exceeded transfer limit; incomplete oversail coverage.'
          : null,
      };
    } catch (err) {
      return {
        status: 'UNKNOWN_COVERAGE',
        truncated: false,
        fromCache: false,
        parcels: [],
        totalOverlapAreaSqm: 0,
        datasetUrl,
        retrievedAt,
        errorReason:
          err instanceof Error ? err.message : 'CoCT property parcel layer unavailable.',
      };
    }
  };

  const [neighborOversail, ...layerResults] = await Promise.all([
    runNeighborQuery(),
    ...LOGISTICS_CONFLICT_LAYER_SPECS.map((spec) =>
      fetchArcGisGeoJsonLayer(spec.url, geometry.combinedBbox, spec.maxRecords, queryDeps),
    ),
  ]);

  const conflicts: LogisticsLayerCheck[] = [];
  const allConflictMarkers: LogisticsConflictMarker[] = [];

  for (let i = 0; i < LOGISTICS_CONFLICT_LAYER_SPECS.length; i += 1) {
    const spec = LOGISTICS_CONFLICT_LAYER_SPECS[i];
    const layerRes = layerResults[i];

    if (!layerRes.ok) {
      conflicts.push({
        key: spec.key,
        label: spec.label,
        datasetName: spec.datasetName,
        datasetUrl: spec.url,
        status: 'UNKNOWN_COVERAGE',
        truncated: false,
        overlapCount: 0,
        nearestDistanceMeters: null,
        markers: [],
        citationKeys: [...spec.citationKeys],
        retrievedAt,
        errorReason: 'reason' in layerRes ? layerRes.reason : 'Upstream layer request failed',
      });
      continue;
    }

    let overlapCount = 0;
    let nearestDistanceMeters: number | null = null;
    const layerMarkers: LogisticsConflictMarker[] = [];

    for (let fIdx = 0; fIdx < layerRes.features.length; fIdx += 1) {
      const feature = layerRes.features[fIdx];
      let intersectsFootprint = false;
      try {
        intersectsFootprint =
          turfBooleanIntersects(geometry.hoardingFeature, feature) ||
          turfBooleanIntersects(geometry.jibSweepFeature, feature);
      } catch {
        intersectsFootprint = false;
      }

      const distMeters = computeDistanceFromMastMeters(feature, geometry.craneMast);
      if (
        distMeters !== null &&
        (nearestDistanceMeters === null || distMeters < nearestDistanceMeters)
      ) {
        nearestDistanceMeters = distMeters;
      }

      if (intersectsFootprint) {
        overlapCount += 1;
        const anchor = extractFeatureAnchor(feature);
        if (anchor && layerMarkers.length < 25) {
          const marker: LogisticsConflictMarker = {
            layerKey: spec.key,
            layerLabel: spec.label,
            label: extractFeatureLabel(feature, spec.labelFields, spec.label, fIdx),
            coordinates: anchor,
            distanceFromMastMeters: distMeters ?? 0,
          };
          layerMarkers.push(marker);
          allConflictMarkers.push(marker);
        }
      }
    }

    // Fail closed: any truncated ArcGIS page marks the layer as UNKNOWN_COVERAGE.
    const layerStatus: LogisticsLayerStatus = layerRes.truncated
      ? 'UNKNOWN_COVERAGE'
      : overlapCount > 0
        ? 'CONFLICT'
        : 'CLEAR';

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
      citationKeys: [...spec.citationKeys],
      retrievedAt,
      errorReason: layerRes.truncated
        ? 'Upstream record limit reached; incomplete spatial coverage.'
        : null,
    });
  }

  // Aggregate triggered statutory permits from verified statutoryCitationRegistry.ts
  const permitMap = new Map<StatutoryCitationKey, TriggeredLogisticsPermit>();
  const registerPermit = (key: StatutoryCitationKey, reason: string) => {
    if (!permitMap.has(key)) {
      permitMap.set(key, {
        citationKey: key,
        citation: getStatutoryCitation(key),
        triggerReason: reason,
      });
    }
  };

  if (neighborOversail.parcels.length > 0) {
    registerPermit(
      'CRANE_OVERSAIL_NEIGHBOR_CONSENT',
      `Crane jib sweep encroaches over ${neighborOversail.parcels.length} adjoining parcel${neighborOversail.parcels.length === 1 ? '' : 's'} (${neighborOversail.totalOverlapAreaSqm.toLocaleString()} m² total overlap).`,
    );
  }

  if (geometry.hoardingOffsetMeters > 0) {
    registerPermit(
      'COCT_SIDEWALK_HOARDING_PERMIT',
      `Site hoarding offset (${geometry.hoardingOffsetMeters} m) extends beyond the base boundary.`,
    );
  }

  for (const layer of conflicts) {
    if (layer.overlapCount > 0) {
      for (const key of layer.citationKeys) {
        registerPermit(
          key,
          `${layer.overlapCount} ${layer.label.toLowerCase()} conflict${layer.overlapCount === 1 ? '' : 's'} within crane/hoarding footprint.`,
        );
      }
    }
  }

  const hasUnknownCoverage =
    neighborOversail.status === 'UNKNOWN_COVERAGE' ||
    neighborOversail.truncated ||
    conflicts.some((c) => c.status === 'UNKNOWN_COVERAGE' || c.truncated);

  const hasAnyConflict =
    neighborOversail.parcels.length > 0 || conflicts.some((c) => c.overlapCount > 0);

  // Fail closed: UNKNOWN_COVERAGE always prevents overallStatus from returning CLEAR.
  const overallStatus: LogisticsOverallStatus = hasUnknownCoverage
    ? 'UNKNOWN_COVERAGE'
    : hasAnyConflict
      ? 'CONFLICTS_FOUND'
      : 'CLEAR';

  return {
    siteName: input.siteName?.trim() || 'Construction Site Logistics Screen',
    geometry,
    neighborOversail,
    conflicts,
    conflictMarkers: allConflictMarkers,
    triggeredPermits: Array.from(permitMap.values()),
    overallStatus,
    hasAnyConflict,
    hasUnknownCoverage,
    canClaimClear: !hasUnknownCoverage && !hasAnyConflict,
    retrievedAt,
    disclaimer: CONSTRUCTION_LOGISTICS_DISCLAIMER,
  };
}
