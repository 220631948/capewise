/**
 * ============================================================
 * FILE: src/services/planning/signageRoadCorridorAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript, strictly bounded spatial query adapter for City of
 *   Cape Town Outdoor Advertising & DOOH siting layers:
 *     - Road Centerlines (ODP_SPLIT_6/FeatureServer/8) for SANRAL, road
 *       class, speed limit, and arterial frontage attributes
 *     - Scenic Drives (ODP_SPLIT_12/FeatureServer/34)
 *     - Scenic Routes (ODP_SPLIT_6/FeatureServer/5)
 *     - Parks & Public Open Space (ODP_SPLIT_2/FeatureServer/3)
 *
 * RESPONSIBILITIES:
 *   - Enforce strict WGS84 EPSG:4326 [lng, lat] coordinate and Null-Island
 *     guardrails on every spatial query.
 *   - Never bulk-query the 110,000-feature ODP_SPLIT_6/8 road centerline
 *     layer; require a bounded radius or envelope with strict span limits,
 *     resultRecordCount caps, byte-size budgets, timeouts, and TTL caching.
 *   - Parse and normalize MNT_AUTH, OWNRSHP, PROW_CLSF_CODE, SPD_LMT, and
 *     RTE_NR attributes for SANRAL and arterial frontage evaluation.
 *   - Return explicit coverage status (LIVE_VERIFIED | UNKNOWN_COVERAGE) so
 *     callers always fail closed on upstream outages or timeouts.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS spatial adapter consumed by SignageControlAreaService,
 *   PlanningPage Outdoor Advertising workbench, and agent/server tools.
 *   Strictly free of browser DOM, Express, and Firebase imports.
 *
 * KEY ELEMENTS:
 *   - queryBoundedRoadCenterlines(), queryBoundedScenicCorridors(),
 *     queryBoundedParks(), clearSignageCorridorCaches()
 *   - buildBoundedEnvelopeAroundPoint(), classifyRoadHierarchy(),
 *     detectSanralJurisdiction()
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - ../../utils/coordinateGuards (assertValidLngLat, validateWgs84Bbox)
 *   - @turf/helpers, @turf/point-to-line-distance, @turf/boolean-point-in-polygon,
 *     @turf/point-to-polygon-distance
 *
 * DATA FLOW:
 *   Input:  [lng, lat] center + bounded radiusMeters (<= 2500m) + optional deps
 *   Output: Normalized road segments, scenic corridors, parks, and explicit
 *           coverage status / provenance metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for end-to-end Outdoor Advertising & DOOH siting
 *     workbench with bounded ODP_SPLIT_6/8, ODP_SPLIT_12/34, ODP_SPLIT_6/5,
 *     and ODP_SPLIT_2/3 queries.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Never issue an unbounded where=1=1 query against roadCenterline.
 *   - Keep this module free of window/document/Express/Firebase imports.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { lineString, point, polygon } from '@turf/helpers';
import type { Feature, LineString, MultiLineString, MultiPolygon, Polygon, Position } from 'geojson';
import { COCT_ODP_LAYERS } from '../../registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  validateWgs84Bbox,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';

export const ODP_ROAD_CENTERLINE_QUERY_URL = `${COCT_ODP_LAYERS.roadCenterline.url}/query`;
export const ODP_SCENIC_DRIVES_QUERY_URL = `${COCT_ODP_LAYERS.scenicDrives.url}/query`;
export const ODP_SCENIC_ROUTES_QUERY_URL = `${COCT_ODP_LAYERS.scenicRoutes.url}/query`;
export const ODP_PARKS_QUERY_URL = `${COCT_ODP_LAYERS.parks.url}/query`;

export const MAX_ROAD_QUERY_RADIUS_METERS = 2_500;
export const MAX_ENVELOPE_SPAN_DEG = 0.06;
export const DEFAULT_ROAD_RECORD_CAP = 100;
export const DEFAULT_SCENIC_RECORD_CAP = 50;
export const DEFAULT_PARKS_RECORD_CAP = 50;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;

export type CorridorCoverageStatus = 'LIVE_VERIFIED' | 'UNKNOWN_COVERAGE';

export type RoadHierarchyClass =
  | 'CLASS_1_FREEWAY'
  | 'CLASS_2_PRIMARY_ARTERIAL'
  | 'CLASS_3_SECONDARY_ARTERIAL'
  | 'CLASS_4_COLLECTOR'
  | 'CLASS_5_LOCAL'
  | 'UNCLASSIFIED';

export interface RoadCenterlineSegment {
  objectId: number | null;
  roadName: string | null;
  mntAuth: string | null;
  ownrshp: string | null;
  prowClsfCode: string | null;
  roadClass: RoadHierarchyClass;
  speedLimitKmh: number | null;
  routeNumber: string | null;
  isSanralJurisdiction: boolean;
  isArterialOrHigher: boolean;
  distanceMeters: number;
  geometry: LineString | MultiLineString;
}

export interface ScenicCorridorMatch {
  objectId: number | null;
  layer: 'SCENIC_DRIVE' | 'SCENIC_ROUTE';
  name: string;
  routeClass: string | null;
  distanceMeters: number;
  geometry: LineString | MultiLineString;
}

export interface ParkProximityMatch {
  objectId: number | null;
  name: string;
  category: string | null;
  insidePark: boolean;
  distanceMeters: number;
}

export interface BoundedQueryResult<T> {
  status: CorridorCoverageStatus;
  items: T[];
  endpointUrl: string;
  envelope: Wgs84Bbox;
  retrievedAt: string;
  fromCache: boolean;
  errorReason: string | null;
}

export interface SignageCorridorAdapterDeps {
  fetchImpl?: typeof fetch;
  /** Optional transport wrapper (e.g. browser /api/proxy?url=...) */
  urlResolver?: (targetUrl: string) => string;
  now?: () => Date;
  timeoutMs?: number;
  bypassCache?: boolean;
  maxResponseBytes?: number;
  recordCap?: number;
  roadEndpoint?: string;
  scenicDrivesEndpoint?: string;
  scenicRoutesEndpoint?: string;
  parksEndpoint?: string;
}

interface CacheEntry<T> {
  items: T[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

const roadCache = new Map<string, CacheEntry<RoadCenterlineSegment>>();
const scenicCache = new Map<string, CacheEntry<ScenicCorridorMatch>>();
const parksCache = new Map<string, CacheEntry<ParkProximityMatch>>();

export function clearSignageCorridorCaches(): void {
  roadCache.clear();
  scenicCache.clear();
  parksCache.clear();
}

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: CacheEntry<T>): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function cleanNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Validates a WGS84 [lng, lat] center point (rejecting Null Island) and builds
 * a strictly bounded EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat].
 */
export function buildBoundedEnvelopeAroundPoint(
  center: [number, number],
  radiusMeters: number
): Wgs84Bbox {
  assertValidLngLat(center, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    order: 'null-first',
    requireTuple: true,
    messages: {
      nullIsland: () => 'Null-Island guardrail: refusing to query signage corridors around [0, 0]',
      nonFinite: () => 'center must contain finite WGS84 coordinates',
      outOfBounds: (lng, lat) =>
        `center out of WGS84 bounds: lng=${lng} ([-180,180]), lat=${lat} ([-90,90])`,
    },
  });

  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error('radiusMeters must be a positive finite number');
  }
  if (radiusMeters > MAX_ROAD_QUERY_RADIUS_METERS) {
    throw new Error(
      `Bounded spatial query guardrail: radiusMeters (${radiusMeters}m) exceeds maximum allowed ${MAX_ROAD_QUERY_RADIUS_METERS}m`
    );
  }

  const [lng, lat] = center;
  const latDelta = radiusMeters / 111_320;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const lngDelta = radiusMeters / (111_320 * cosLat);

  const bbox: Wgs84Bbox = [
    Number((lng - lngDelta).toFixed(6)),
    Number((lat - latDelta).toFixed(6)),
    Number((lng + lngDelta).toFixed(6)),
    Number((lat + latDelta).toFixed(6)),
  ];

  const validation = validateWgs84Bbox(bbox, NULL_ISLAND_EPSILON_1E4);
  if (!validation.valid) {
    throw new Error(`Invalid bounded envelope: ${validation.reason}`);
  }
  if (bbox[2] - bbox[0] > MAX_ENVELOPE_SPAN_DEG || bbox[3] - bbox[1] > MAX_ENVELOPE_SPAN_DEG) {
    throw new Error('Bounded spatial query guardrail: envelope span exceeds maximum allowed degrees');
  }

  return bbox;
}

/**
 * Normalizes CoCT PROW_CLSF_CODE / route / speed limit into canonical road hierarchy.
 */
export function classifyRoadHierarchy(
  prowClsfCode: string | null,
  routeNumber: string | null,
  speedLimitKmh: number | null
): RoadHierarchyClass {
  const code = (prowClsfCode ?? '').toUpperCase().trim();
  const route = (routeNumber ?? '').toUpperCase().trim();

  if (
    code === '1' ||
    code === 'C1' ||
    code === 'CLASS 1' ||
    code.includes('FREEWAY') ||
    code.includes('PRINCIPAL ARTERIAL') ||
    /^N\d+/.test(route) ||
    (speedLimitKmh !== null && speedLimitKmh >= 100)
  ) {
    return 'CLASS_1_FREEWAY';
  }
  if (
    code === '2' ||
    code === 'C2' ||
    code === 'CLASS 2' ||
    code.includes('MAJOR ARTERIAL') ||
    code.includes('PRIMARY ARTERIAL') ||
    /^M\d+/.test(route) ||
    (speedLimitKmh !== null && speedLimitKmh >= 80)
  ) {
    return 'CLASS_2_PRIMARY_ARTERIAL';
  }
  if (
    code === '3' ||
    code === 'C3' ||
    code === 'CLASS 3' ||
    code.includes('MINOR ARTERIAL') ||
    code.includes('SECONDARY ARTERIAL') ||
    /^R\d+/.test(route)
  ) {
    return 'CLASS_3_SECONDARY_ARTERIAL';
  }
  if (code === '4' || code === 'C4' || code === 'CLASS 4' || code.includes('COLLECTOR')) {
    return 'CLASS_4_COLLECTOR';
  }
  if (
    code === '5' ||
    code === 'C5' ||
    code === 'CLASS 5' ||
    code.includes('LOCAL') ||
    code.includes('ACCESS')
  ) {
    return 'CLASS_5_LOCAL';
  }
  return 'UNCLASSIFIED';
}

/**
 * Determines whether a road centerline feature falls under SANRAL national road
 * jurisdiction (South African National Roads Agency Act 7 of 1998).
 */
export function detectSanralJurisdiction(
  mntAuth: string | null,
  ownrshp: string | null,
  routeNumber: string | null
): boolean {
  const combined = `${mntAuth ?? ''} ${ownrshp ?? ''}`.toUpperCase();
  if (
    combined.includes('SANRAL') ||
    combined.includes('SOUTH AFRICAN NATIONAL ROADS') ||
    combined.includes('NATIONAL ROAD')
  ) {
    return true;
  }
  const route = (routeNumber ?? '').toUpperCase().trim();
  return /^N(1|2|7)\b/.test(route);
}

function minDistanceToLineGeometryMeters(
  center: [number, number],
  geometry: LineString | MultiLineString
): number {
  const pt = point(center);
  if (geometry.type === 'LineString') {
    if (geometry.coordinates.length < 2) return Number.POSITIVE_INFINITY;
    return Math.round(pointToLineDistance(pt, lineString(geometry.coordinates), { units: 'meters' }));
  }
  let best = Number.POSITIVE_INFINITY;
  for (const coords of geometry.coordinates) {
    if (coords.length < 2) continue;
    const d = pointToLineDistance(pt, lineString(coords), { units: 'meters' });
    if (Number.isFinite(d) && d < best) best = d;
  }
  return Number.isFinite(best) ? Math.round(best) : Number.POSITIVE_INFINITY;
}

function isValidLineGeometry(geom: unknown): geom is LineString | MultiLineString {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: string; coordinates?: unknown };
  if (g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
    return true;
  }
  if (g.type === 'MultiLineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 1) {
    return true;
  }
  return false;
}

function isValidPolygonGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: string; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length >= 1) {
    return true;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length >= 1) {
    return true;
  }
  return false;
}

function buildEnvelopeQueryUrl(
  baseQueryUrl: string,
  envelope: Wgs84Bbox,
  outFields: string,
  recordCap: number
): string {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: envelope.join(','),
    geometryType: 'esriGeometryEnvelope',
    spatialRel: 'esriSpatialRelIntersects',
    inSR: '4326',
    outSR: '4326',
    outFields,
    returnGeometry: 'true',
    geometryPrecision: '6',
    resultRecordCount: String(recordCap),
    f: 'geojson',
  });
  return `${baseQueryUrl}?${params.toString()}`;
}

async function fetchBoundedGeoJson(
  targetUrl: string,
  deps: SignageCorridorAdapterDeps
): Promise<Feature[]> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available for bounded spatial query');
  }
  const resolvedUrl = deps.urlResolver ? deps.urlResolver(targetUrl) : targetUrl;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = deps.maxResponseBytes ?? MAX_RESPONSE_BYTES;

  const res = await fetchImpl(resolvedUrl, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Spatial upstream HTTP ${res.status}`);
  }
  const rawText = await res.text();
  if (rawText.length > maxBytes) {
    throw new Error(`Spatial upstream response exceeded ${maxBytes} byte budget`);
  }
  const parsed = JSON.parse(rawText) as { features?: unknown; error?: { message?: string } };
  if (parsed.error) {
    throw new Error(parsed.error.message || 'ArcGIS upstream returned an error payload');
  }
  return Array.isArray(parsed.features) ? (parsed.features as Feature[]) : [];
}

/**
 * Executes a strictly bounded spatial envelope query against CoCT Road
 * Centerlines (ODP_SPLIT_6/FeatureServer/8), returning normalized SANRAL,
 * road hierarchy, speed limit, and route number attributes.
 */
export async function queryBoundedRoadCenterlines(
  center: [number, number],
  radiusMeters: number = 250,
  deps: SignageCorridorAdapterDeps = {}
): Promise<BoundedQueryResult<RoadCenterlineSegment>> {
  const envelope = buildBoundedEnvelopeAroundPoint(center, radiusMeters);
  const endpointUrl = deps.roadEndpoint ?? ODP_ROAD_CENTERLINE_QUERY_URL;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const cacheKey = `${endpointUrl}|${envelope.join(',')}`;

  if (!deps.bypassCache) {
    const cached = roadCache.get(cacheKey);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return {
        status: 'LIVE_VERIFIED',
        items: cached.items,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        errorReason: null,
      };
    }
  }

  const targetUrl = buildEnvelopeQueryUrl(
    endpointUrl,
    envelope,
    'OBJECTID,STR_NAME,MNT_AUTH,OWNRSHP,PROW_CLSF_CODE,SPD_LMT,RTE_NR',
    deps.recordCap ?? DEFAULT_ROAD_RECORD_CAP
  );

  try {
    const features = await fetchBoundedGeoJson(targetUrl, deps);
    const segments: RoadCenterlineSegment[] = [];

    for (const f of features) {
      if (!isValidLineGeometry(f.geometry)) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const mntAuth = cleanStr(p.MNT_AUTH ?? p.mnt_auth);
      const ownrshp = cleanStr(p.OWNRSHP ?? p.ownrshp);
      const prowClsfCode = cleanStr(p.PROW_CLSF_CODE ?? p.prow_clsf_code);
      const speedLimitKmh = cleanNum(p.SPD_LMT ?? p.spd_lmt);
      const routeNumber = cleanStr(p.RTE_NR ?? p.rte_nr);
      const roadClass = classifyRoadHierarchy(prowClsfCode, routeNumber, speedLimitKmh);
      const isSanralJurisdiction = detectSanralJurisdiction(mntAuth, ownrshp, routeNumber);
      const isArterialOrHigher =
        roadClass === 'CLASS_1_FREEWAY' ||
        roadClass === 'CLASS_2_PRIMARY_ARTERIAL' ||
        roadClass === 'CLASS_3_SECONDARY_ARTERIAL';

      const distanceMeters = minDistanceToLineGeometryMeters(center, f.geometry);
      if (!Number.isFinite(distanceMeters)) continue;

      segments.push({
        objectId: cleanNum(p.OBJECTID ?? p.objectid),
        roadName: cleanStr(p.STR_NAME ?? p.str_name ?? p.ROAD_NAME),
        mntAuth,
        ownrshp,
        prowClsfCode,
        roadClass,
        speedLimitKmh,
        routeNumber,
        isSanralJurisdiction,
        isArterialOrHigher,
        distanceMeters,
        geometry: f.geometry,
      });
    }

    segments.sort((a, b) => a.distanceMeters - b.distanceMeters);
    const retrievedAt = nowDate.toISOString();
    if (!deps.bypassCache) {
      setBoundedCache(roadCache, cacheKey, {
        items: segments,
        fetchedAtMs: nowMs,
        retrievedAtIso: retrievedAt,
      });
    }

    return {
      status: 'LIVE_VERIFIED',
      items: segments,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      errorReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      items: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      errorReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Executes strictly bounded spatial queries against CoCT Scenic Drives
 * (ODP_SPLIT_12/FeatureServer/34) and Scenic Routes (ODP_SPLIT_6/FeatureServer/5).
 */
export async function queryBoundedScenicCorridors(
  center: [number, number],
  radiusMeters: number = 250,
  deps: SignageCorridorAdapterDeps = {}
): Promise<BoundedQueryResult<ScenicCorridorMatch>> {
  const envelope = buildBoundedEnvelopeAroundPoint(center, radiusMeters);
  const drivesUrl = deps.scenicDrivesEndpoint ?? ODP_SCENIC_DRIVES_QUERY_URL;
  const routesUrl = deps.scenicRoutesEndpoint ?? ODP_SCENIC_ROUTES_QUERY_URL;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const cacheKey = `${drivesUrl}|${routesUrl}|${envelope.join(',')}`;

  if (!deps.bypassCache) {
    const cached = scenicCache.get(cacheKey);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return {
        status: 'LIVE_VERIFIED',
        items: cached.items,
        endpointUrl: `${drivesUrl} + ${routesUrl}`,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        errorReason: null,
      };
    }
  }

  const cap = deps.recordCap ?? DEFAULT_SCENIC_RECORD_CAP;
  const drivesQuery = buildEnvelopeQueryUrl(drivesUrl, envelope, '*', cap);
  const routesQuery = buildEnvelopeQueryUrl(routesUrl, envelope, '*', cap);

  try {
    const [driveFeatures, routeFeatures] = await Promise.all([
      fetchBoundedGeoJson(drivesQuery, deps),
      fetchBoundedGeoJson(routesQuery, deps),
    ]);

    const matches: ScenicCorridorMatch[] = [];

    for (const f of driveFeatures) {
      if (!isValidLineGeometry(f.geometry)) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const distanceMeters = minDistanceToLineGeometryMeters(center, f.geometry);
      if (!Number.isFinite(distanceMeters)) continue;
      matches.push({
        objectId: cleanNum(p.OBJECTID ?? p.objectid),
        layer: 'SCENIC_DRIVE',
        name:
          cleanStr(p.NAME ?? p.STR_NAME ?? p.ROUTE_NAME ?? p.SCENIC_DRV ?? p.DESCRIPTION) ??
          'Promulgated Scenic Drive',
        routeClass: cleanStr(p.CLASS ?? p.SCENIC_CLS ?? p.TYPE ?? 'Scenic Drive'),
        distanceMeters,
        geometry: f.geometry,
      });
    }

    for (const f of routeFeatures) {
      if (!isValidLineGeometry(f.geometry)) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const distanceMeters = minDistanceToLineGeometryMeters(center, f.geometry);
      if (!Number.isFinite(distanceMeters)) continue;
      matches.push({
        objectId: cleanNum(p.OBJECTID ?? p.objectid),
        layer: 'SCENIC_ROUTE',
        name:
          cleanStr(p.NAME ?? p.STR_NAME ?? p.ROUTE_NAME ?? p.SCENIC_RT ?? p.DESCRIPTION) ??
          'Promulgated Scenic Route',
        routeClass: cleanStr(p.CLASS ?? p.SCENIC_CLS ?? p.CATEGORY ?? 'S1/S2 Scenic Route'),
        distanceMeters,
        geometry: f.geometry,
      });
    }

    matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
    const retrievedAt = nowDate.toISOString();
    if (!deps.bypassCache) {
      setBoundedCache(scenicCache, cacheKey, {
        items: matches,
        fetchedAtMs: nowMs,
        retrievedAtIso: retrievedAt,
      });
    }

    return {
      status: 'LIVE_VERIFIED',
      items: matches,
      endpointUrl: `${drivesUrl} + ${routesUrl}`,
      envelope,
      retrievedAt,
      fromCache: false,
      errorReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      items: [],
      endpointUrl: `${drivesUrl} + ${routesUrl}`,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      errorReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Executes a strictly bounded spatial query against CoCT Parks & Public Open
 * Space (ODP_SPLIT_2/FeatureServer/3) to evaluate open-space signage controls.
 */
export async function queryBoundedParks(
  center: [number, number],
  radiusMeters: number = 150,
  deps: SignageCorridorAdapterDeps = {}
): Promise<BoundedQueryResult<ParkProximityMatch>> {
  const envelope = buildBoundedEnvelopeAroundPoint(center, radiusMeters);
  const endpointUrl = deps.parksEndpoint ?? ODP_PARKS_QUERY_URL;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const cacheKey = `${endpointUrl}|${envelope.join(',')}`;

  if (!deps.bypassCache) {
    const cached = parksCache.get(cacheKey);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return {
        status: 'LIVE_VERIFIED',
        items: cached.items,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        errorReason: null,
      };
    }
  }

  const targetUrl = buildEnvelopeQueryUrl(
    endpointUrl,
    envelope,
    '*',
    deps.recordCap ?? DEFAULT_PARKS_RECORD_CAP
  );

  try {
    const features = await fetchBoundedGeoJson(targetUrl, deps);
    const pt = point(center);
    const matches: ParkProximityMatch[] = [];

    for (const f of features) {
      if (!isValidPolygonGeometry(f.geometry)) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      let insidePark = false;
      let distanceMeters = 0;
      if (f.geometry.type === 'Polygon') {
        const polyFeature = polygon(f.geometry.coordinates as Position[][]);
        insidePark = booleanPointInPolygon(pt, polyFeature);
        if (!insidePark) {
          distanceMeters = Math.max(
            0,
            Math.round(pointToPolygonDistance(pt, polyFeature, { units: 'meters' }))
          );
        }
      } else {
        let best = Number.POSITIVE_INFINITY;
        for (const polyRings of f.geometry.coordinates as Position[][][]) {
          const polyFeature = polygon(polyRings);
          if (booleanPointInPolygon(pt, polyFeature)) {
            insidePark = true;
            distanceMeters = 0;
            break;
          }
          const d = pointToPolygonDistance(pt, polyFeature, { units: 'meters' });
          if (Number.isFinite(d) && d < best) best = d;
        }
        if (!insidePark) {
          distanceMeters = Number.isFinite(best) ? Math.max(0, Math.round(best)) : 0;
        }
      }

      matches.push({
        objectId: cleanNum(p.OBJECTID ?? p.objectid),
        name: cleanStr(p.PARK_NAME ?? p.NAME ?? p.FACILITY_NAME ?? p.SUBURB) ?? 'Public Open Space / Park',
        category: cleanStr(p.PARK_TYPE ?? p.TYPE ?? p.CATEGORY),
        insidePark,
        distanceMeters,
      });
    }

    matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
    const retrievedAt = nowDate.toISOString();
    if (!deps.bypassCache) {
      setBoundedCache(parksCache, cacheKey, {
        items: matches,
        fetchedAtMs: nowMs,
        retrievedAtIso: retrievedAt,
      });
    }

    return {
      status: 'LIVE_VERIFIED',
      items: matches,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      errorReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      items: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      errorReason: err instanceof Error ? err.message : String(err),
    };
  }
}
