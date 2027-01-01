/**
 * ============================================================
 * FILE: src/services/locationQueryCore.ts
 * PURPOSE:
 *   Lightweight select-by-location spatial engine and uniform-grid AABB
 *   index without eager static imports of heavy Turf geometry engines
 *   (`@turf/buffer`, `@turf/difference`, `@turf/intersect`).
 *
 * RESPONSIBILITIES:
 *   - Validate query geometry (EPSG:4326 [lng, lat], Null-Island rejection)
 *   - Build and reuse the uniform-grid SpatialFeatureIndex per feature snapshot
 *   - Evaluate all seven spatial relations with injectable heavy Turf engines
 *   - Provide an async indexed evaluator that dynamically loads only the heavy
 *     Turf engine(s) required by a query (`buffer`, `difference`, `intersect`)
 *
 * ARCHITECTURE ROLE:
 *   Shared pure domain core consumed directly by:
 *   - `src/workers/locationQueryWorker.ts` (lazy-loads heavy Turf chunks on demand)
 *   - `src/services/locationQueryService.ts` (binds static heavy Turf engines for
 *     synchronous main-thread / Node callers)
 *
 * KEY ELEMENTS:
 *   - SpatialRelation, LocationQueryParams, LocationQueryResult
 *   - SpatialFeatureIndex, buildSpatialFeatureIndex
 *   - SpatialOverlayEngines, SpatialOverlayEngineLoader
 *   - evaluateIndexedLocationQueryWithEngines / evaluateIndexedLocationQueryAsync
 *   - selectByLocationWithEngines / validateGeometry
 *
 * DEPENDENCIES:
 *   - Lightweight `@turf/*` predicates only (`helpers`, `boolean-intersects`,
 *     `boolean-point-in-polygon`, `distance`, `area`, `centroid`,
 *     `point-to-polygon-distance`, `point-to-line-distance`)
 *   - `@/types/domain`, `@/utils/spatialFilter`
 *
 * DATA FLOW:
 *   Input:  GeoJSON geometries + SpatialFeatureIndex + injectable heavy engines
 *   Output: Matched feature indices / GeoJSON features + explicit validation errors
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from `locationQueryService.ts` so `locationQueryWorker.ts`
 *     can compile as a lightweight ES module worker without statically bundling
 *     `jsts` (`@turf/buffer`) or `polyclip` (`@turf/difference`, `@turf/intersect`).
 * ============================================================
 */

import { feature as toFeature, featureCollection } from '@turf/helpers';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import area from '@turf/area';
import centroid from '@turf/centroid';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import { assertValidLngLat, type LngLatTuple } from '@/types/domain';
import { computeAABB } from '@/utils/spatialFilter';

export type TurfBufferFn = typeof import('@turf/buffer').default;
export type TurfIntersectFn = typeof import('@turf/intersect').default;
export type TurfDifferenceFn = typeof import('@turf/difference').default;

export interface SpatialOverlayEngines {
  buffer?: TurfBufferFn;
  intersect?: TurfIntersectFn;
  difference?: TurfDifferenceFn;
}

export interface SpatialOverlayEngineLoader {
  loadBuffer: () => Promise<TurfBufferFn>;
  loadIntersect: () => Promise<TurfIntersectFn>;
  loadDifference: () => Promise<TurfDifferenceFn>;
}

export type SpatialRelation =
  | 'within'
  | 'contains'
  | 'intersects'
  | 'touches'
  | 'overlaps'
  | 'crosses'
  | 'withinDistance';

export interface LocationQueryParams {
  geometry: GeoJSON.Geometry;
  relation: SpatialRelation;
  /** Required when relation is `withinDistance`. */
  distanceMeters?: number;
  /** Optional query-geometry buffer applied before testing. */
  bufferMeters?: number;
}

export interface LocationQueryResult {
  features: GeoJSON.Feature[];
  count: number;
  totalCount: number;
  relation: SpatialRelation;
  /** Set when the query geometry was rejected; `features` is then empty. */
  error?: string;
}

const AREA_TYPES = new Set(['Polygon', 'MultiPolygon']);
const METERS_PER_DEG_UPPER_BOUND = 111320;
/**
 * Conservative bbox area threshold (m^2) below which `within` skips AABB
 * disjoint rejection so tiny polygons (< 1 m^2) preserve the `area(remainder) < 1`
 * tolerance in `fullyWithin`.
 */
const TINY_POLYGON_BBOX_AREA_GUARD_SQM = 2;

type BBox = [number, number, number, number];

interface PreparedLocationQuery {
  query: GeoJSON.Feature;
  relation: SpatialRelation;
  distanceMeters: number;
  queryBox: BBox | null;
  queryIsArea: boolean;
  queryAreaSqm: number;
  anchor: GeoJSON.Feature<GeoJSON.Point> | null;
  radiusBox: BBox | null;
}

function isAreaGeometry(geometry: GeoJSON.Geometry | null | undefined): boolean {
  return !!geometry && AREA_TYPES.has(geometry.type);
}

function isBBoxDisjoint(a: BBox, b: BBox): boolean {
  return a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
}

function approxBBoxAreaSqm(box: BBox): number {
  const dLng = box[2] - box[0];
  const dLat = box[3] - box[1];
  if (!Number.isFinite(dLng) || !Number.isFinite(dLat) || dLng <= 0 || dLat <= 0) {
    return 0;
  }
  const minAbsLat =
    box[1] <= 0 && box[3] >= 0 ? 0 : Math.min(Math.abs(box[1]), Math.abs(box[3]));
  const cosLat = Math.cos((minAbsLat * Math.PI) / 180);
  return dLat * METERS_PER_DEG_UPPER_BOUND * dLng * METERS_PER_DEG_UPPER_BOUND * cosLat;
}

function isPointGeometryDisjoint(geom: GeoJSON.Point, queryBox: BBox): boolean {
  const coords = geom.coordinates;
  if (
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1])
  ) {
    const lng = coords[0];
    const lat = coords[1];
    return lng < queryBox[0] || lng > queryBox[2] || lat < queryBox[1] || lat > queryBox[3];
  }
  return false;
}

function isTargetDisjointFromBBox(target: GeoJSON.Feature, queryBox: BBox): boolean {
  const geom = target.geometry;
  if (!geom) return false;
  if (geom.type === 'Point') {
    return isPointGeometryDisjoint(geom, queryBox);
  }
  const targetBox = computeAABB(target);
  if (!targetBox) return false;
  return isBBoxDisjoint(targetBox, queryBox);
}

/** Recursively validate every [lng, lat] pair in a geometry. Throws on failure. */
export function validateGeometry(geometry: GeoJSON.Geometry): void {
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (
      node.length >= 2 &&
      typeof node[0] === 'number' &&
      typeof node[1] === 'number'
    ) {
      assertValidLngLat([node[0], node[1]] as LngLatTuple, 'spatial query geometry');
      return;
    }
    node.forEach(walk);
  };
  walk((geometry as unknown as { coordinates?: unknown }).coordinates);
}

function safeIntersects(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  try {
    return booleanIntersects(query, target);
  } catch {
    return false;
  }
}

/** True when `inner` lies entirely inside `outer`. */
function fullyWithin(
  inner: GeoJSON.Feature,
  outer: GeoJSON.Feature,
  engines: SpatialOverlayEngines
): boolean {
  if (!inner.geometry || !outer.geometry) return false;

  // Point inside polygon: exact.
  if (inner.geometry.type === 'Point') {
    if (!isAreaGeometry(outer.geometry)) return false;
    try {
      return booleanPointInPolygon(
        inner as GeoJSON.Feature<GeoJSON.Point>,
        outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      );
    } catch {
      return false;
    }
  }

  // Polygon inside polygon: empty difference is the exact test.
  if (isAreaGeometry(inner.geometry) && isAreaGeometry(outer.geometry)) {
    const differenceFn = engines.difference;
    if (!differenceFn) return false;
    try {
      const remainder = differenceFn(
        featureCollection([
          inner as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
          outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        ])
      );
      return remainder === null || area(remainder) < 1;
    } catch {
      return false;
    }
  }

  // Lines / multipoints: vertex containment is an honest approximation.
  try {
    const coords: number[][] = [];
    const collect = (node: unknown): void => {
      if (!Array.isArray(node)) return;
      if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
        coords.push([node[0], node[1]]);
        return;
      }
      node.forEach(collect);
    };
    collect((inner.geometry as unknown as { coordinates?: unknown }).coordinates);
    if (coords.length === 0) return false;
    return coords.every((pair) =>
      booleanPointInPolygon(
        pair as [number, number],
        outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      )
    );
  } catch {
    return false;
  }
}

/** Shared polygon area in square meters; 0 for non-areal pairs. */
function sharedArea(
  a: GeoJSON.Feature,
  b: GeoJSON.Feature,
  engines: SpatialOverlayEngines
): number {
  if (!isAreaGeometry(a.geometry) || !isAreaGeometry(b.geometry)) return 0;
  const intersectFn = engines.intersect;
  if (!intersectFn) return 0;
  try {
    const overlap = intersectFn(
      featureCollection([
        a as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        b as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
      ])
    );
    return overlap ? area(overlap) : 0;
  } catch {
    return 0;
  }
}

/** Minimum distance in meters from the precomputed query anchor point to a target feature. */
function distanceMetersTo(
  anchor: GeoJSON.Feature<GeoJSON.Point>,
  target: GeoJSON.Feature
): number {
  if (!target.geometry) return Number.POSITIVE_INFINITY;

  const targetGeometry = target.geometry;

  try {
    if (isAreaGeometry(targetGeometry)) {
      // Negative results mean the point is inside the polygon.
      return Math.max(
        0,
        pointToPolygonDistance(
          anchor,
          targetGeometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
          { units: 'meters', method: 'geodesic' }
        )
      );
    }
    if (
      targetGeometry.type === 'LineString' ||
      targetGeometry.type === 'MultiLineString'
    ) {
      if (targetGeometry.type === 'MultiLineString') {
        return Math.min(
          ...targetGeometry.coordinates.map((line) =>
            pointToLineDistance(
              anchor,
              {
                type: 'LineString',
                coordinates: line,
              },
              { units: 'meters' }
            )
          )
        );
      }
      return pointToLineDistance(anchor, targetGeometry, { units: 'meters' });
    }

    // Point / MultiPoint
    const point =
      targetGeometry.type === 'Point'
        ? (target as GeoJSON.Feature<GeoJSON.Point>)
        : centroid(target);
    return distance(anchor, point, { units: 'meters' });
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const METERS_PER_DEG_LAT_CONSERVATIVE = 111000;
const RADIUS_BBOX_PAD_FACTOR = 1.05;
const RADIUS_BBOX_PAD_EPSILON_DEG = 1e-5;

/**
 * Conservative latitude-scaled EPSG:4326 bounding box enclosing `radiusMeters`
 * around `center`. Returns null when the box crosses +/-180 deg longitude.
 * Kept local and pure so Web Worker bundles do not pull in main-thread modules.
 */
function computeRadiusBBox(
  center: [number, number],
  radiusMeters: number
): BBox | null {
  const [lng, lat] = center;
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0
  ) {
    return null;
  }
  const latDelta =
    (radiusMeters / METERS_PER_DEG_LAT_CONSERVATIVE) * RADIUS_BBOX_PAD_FACTOR +
    RADIUS_BBOX_PAD_EPSILON_DEG;
  const maxAbsLat = Math.min(89.9, Math.abs(lat) + latDelta);
  const cosLat = Math.max(0.01, Math.cos((maxAbsLat * Math.PI) / 180));
  const lngDelta =
    (radiusMeters / (METERS_PER_DEG_LAT_CONSERVATIVE * cosLat)) * RADIUS_BBOX_PAD_FACTOR +
    RADIUS_BBOX_PAD_EPSILON_DEG;

  const minLng = lng - lngDelta;
  const maxLng = lng + lngDelta;
  if (minLng < -180 || maxLng > 180) {
    return null;
  }

  return [
    minLng,
    Math.max(-90, lat - latDelta),
    maxLng,
    Math.min(90, lat + latDelta),
  ];
}

interface PreparedLocationQueryOutcome {
  ok: boolean;
  prepared?: PreparedLocationQuery;
  error?: string;
}

/**
 * Validates, optionally buffers, and hoists the query anchor + AABB once per
 * query source so target evaluation avoids repeated validation and centroid work.
 */
function prepareLocationQuery(
  params: LocationQueryParams,
  engines: SpatialOverlayEngines
): PreparedLocationQueryOutcome {
  const { geometry, relation, distanceMeters = 0, bufferMeters = 0 } = params;

  if (!geometry) {
    return { ok: false, error: 'No query geometry supplied.' };
  }

  try {
    validateGeometry(geometry);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Invalid query geometry.',
    };
  }

  let query = toFeature(geometry);

  if (bufferMeters > 0) {
    const bufferFn = engines.buffer;
    if (!bufferFn) {
      return {
        ok: false,
        error: 'Could not buffer the query geometry.',
      };
    }
    try {
      const buffered = bufferFn(query, bufferMeters / 1000, { units: 'kilometers' });
      if (buffered) query = buffered;
    } catch {
      return {
        ok: false,
        error: 'Could not buffer the query geometry.',
      };
    }
  }

  if (
    relation === 'withinDistance' &&
    (!Number.isFinite(distanceMeters) || distanceMeters <= 0)
  ) {
    return {
      ok: false,
      error: 'Enter a distance greater than zero.',
    };
  }

  const queryIsArea = isAreaGeometry(query.geometry);
  const queryBox = computeAABB(query);
  let queryAreaSqm = Number.POSITIVE_INFINITY;
  if (relation === 'contains' && queryIsArea) {
    try {
      queryAreaSqm = area(
        query as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      );
    } catch {
      queryAreaSqm = 0;
    }
  }

  let anchor: GeoJSON.Feature<GeoJSON.Point> | null = null;
  let radiusBox: BBox | null = null;

  if (relation === 'withinDistance') {
    try {
      anchor =
        query.geometry?.type === 'Point'
          ? (query as GeoJSON.Feature<GeoJSON.Point>)
          : centroid(query);
    } catch {
      anchor = null;
    }
    const coords = anchor?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      radiusBox = computeRadiusBBox([coords[0], coords[1]], distanceMeters);
    }
  }

  return {
    ok: true,
    prepared: {
      query,
      relation,
      distanceMeters,
      queryBox,
      queryIsArea,
      queryAreaSqm,
      anchor,
      radiusBox,
    },
  };
}

function matchesRelation(
  target: GeoJSON.Feature,
  prepared: PreparedLocationQuery,
  engines: SpatialOverlayEngines
): boolean {
  if (!target.geometry) return false;
  const {
    query,
    relation,
    distanceMeters,
    queryBox,
    queryIsArea,
    queryAreaSqm,
    anchor,
    radiusBox,
  } = prepared;

  switch (relation) {
    case 'intersects':
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      return safeIntersects(query, target);
    case 'within': {
      if (queryBox) {
        if (target.geometry.type === 'Point') {
          if (isPointGeometryDisjoint(target.geometry, queryBox)) return false;
        } else {
          const targetBox = computeAABB(target);
          if (targetBox && isBBoxDisjoint(targetBox, queryBox)) {
            if (
              !(
                queryIsArea &&
                isAreaGeometry(target.geometry) &&
                approxBBoxAreaSqm(targetBox) < TINY_POLYGON_BBOX_AREA_GUARD_SQM
              )
            ) {
              return false;
            }
          }
        }
      }
      return fullyWithin(target, query, engines);
    }
    case 'contains': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) {
        if (!(queryIsArea && isAreaGeometry(target.geometry) && queryAreaSqm < 1)) {
          return false;
        }
      }
      return fullyWithin(query, target, engines);
    }
    case 'overlaps': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      if (!safeIntersects(query, target)) return false;
      if (sharedArea(query, target, engines) <= 0) return false;
      return !fullyWithin(target, query, engines) && !fullyWithin(query, target, engines);
    }
    case 'touches':
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      return safeIntersects(query, target) && sharedArea(query, target, engines) <= 0;
    case 'crosses': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      if (!safeIntersects(query, target)) return false;
      // Mixed-dimension crossing: no areal target, or areal query over a line.
      const targetIsArea = isAreaGeometry(target.geometry);
      if (targetIsArea && !queryIsArea) return true;
      return !targetIsArea && !fullyWithin(target, query, engines);
    }
    case 'withinDistance': {
      if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return false;
      if (!anchor) return false;
      if (radiusBox && isTargetDisjointFromBBox(target, radiusBox)) return false;
      return distanceMetersTo(anchor, target) <= distanceMeters;
    }
    default:
      return false;
  }
}

export interface SpatialFeatureIndex {
  readonly count: number;
  readonly features: Array<GeoJSON.Feature | null>;
  /** True if at least one indexed feature has a Polygon or MultiPolygon geometry. */
  readonly hasAreaFeatures: boolean;
  /** Flat [minLng, minLat, maxLng, maxLat] per feature index (4 floats each). */
  readonly aabbs: Float64Array;
  /** 1 when aabbs[i*4..i*4+3] is populated, 0 otherwise. */
  readonly hasAabb: Uint8Array;
  readonly minLng: number;
  readonly minLat: number;
  readonly maxLng: number;
  readonly maxLat: number;
  readonly gridDim: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly cells: Array<number[] | undefined>;
  /** Features spanning many grid cells (avoid cell duplication blowup). */
  readonly largeFeatures: number[];
  /** Area features with tiny AABB (< TINY_POLYGON_BBOX_AREA_GUARD_SQM) for `within` tolerance parity. */
  readonly tinyAreaFeatures: number[];
  /** Features with a geometry whose AABB could not be computed. */
  readonly unindexed: number[];
  /** Stamp buffers reused across queries for O(1) deduplication. */
  candidateStamp: Uint32Array;
  matchedStamp: Uint32Array;
  excludedStamp: Uint32Array;
  stampCounter: number;
}

const MAX_GRID_DIM = 64;
const MAX_CELLS_PER_FEATURE = 64;

/**
 * Builds a reusable uniform-grid spatial index over numeric AABBs from
 * `computeAABB` for a feature snapshot. Designed to run once per snapshot
 * revision inside the dedicated worker (or fallback client).
 */
export function buildSpatialFeatureIndex(
  geometries: Array<GeoJSON.Geometry | null | undefined>
): SpatialFeatureIndex {
  const count = geometries.length;
  const features: Array<GeoJSON.Feature | null> = new Array(count);
  const aabbs = new Float64Array(count * 4);
  const hasAabb = new Uint8Array(count);
  const unindexed: number[] = [];
  const tinyAreaFeatures: number[] = [];

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let indexedCount = 0;
  let hasAreaFeatures = false;

  for (let i = 0; i < count; i += 1) {
    const geom = geometries[i];
    if (!geom) {
      features[i] = null;
      continue;
    }
    const isArea = isAreaGeometry(geom);
    if (isArea) hasAreaFeatures = true;

    features[i] = toFeature(geom);
    const box = computeAABB(geom);
    if (!box) {
      unindexed.push(i);
      continue;
    }
    if (isArea && approxBBoxAreaSqm(box) < TINY_POLYGON_BBOX_AREA_GUARD_SQM) {
      tinyAreaFeatures.push(i);
    }
    const base = i * 4;
    aabbs[base] = box[0];
    aabbs[base + 1] = box[1];
    aabbs[base + 2] = box[2];
    aabbs[base + 3] = box[3];
    hasAabb[i] = 1;
    indexedCount += 1;

    if (box[0] < minLng) minLng = box[0];
    if (box[1] < minLat) minLat = box[1];
    if (box[2] > maxLng) maxLng = box[2];
    if (box[3] > maxLat) maxLat = box[3];
  }

  const gridDim =
    indexedCount > 0
      ? Math.max(1, Math.min(MAX_GRID_DIM, Math.ceil(Math.sqrt(indexedCount / 8))))
      : 1;
  const spanLng = maxLng > minLng ? maxLng - minLng : 1;
  const spanLat = maxLat > minLat ? maxLat - minLat : 1;
  const cellWidth = spanLng / gridDim;
  const cellHeight = spanLat / gridDim;
  const cells: Array<number[] | undefined> = new Array(gridDim * gridDim);
  const largeFeatures: number[] = [];

  if (indexedCount > 0) {
    for (let i = 0; i < count; i += 1) {
      if (hasAabb[i] === 0) continue;
      const base = i * 4;
      const x0 = Math.max(0, Math.min(gridDim - 1, Math.floor((aabbs[base] - minLng) / cellWidth)));
      const y0 = Math.max(0, Math.min(gridDim - 1, Math.floor((aabbs[base + 1] - minLat) / cellHeight)));
      const x1 = Math.max(0, Math.min(gridDim - 1, Math.floor((aabbs[base + 2] - minLng) / cellWidth)));
      const y1 = Math.max(0, Math.min(gridDim - 1, Math.floor((aabbs[base + 3] - minLat) / cellHeight)));

      const cellSpan = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (cellSpan > MAX_CELLS_PER_FEATURE) {
        largeFeatures.push(i);
        continue;
      }

      for (let cy = y0; cy <= y1; cy += 1) {
        const rowOffset = cy * gridDim;
        for (let cx = x0; cx <= x1; cx += 1) {
          const cellIndex = rowOffset + cx;
          let bucket = cells[cellIndex];
          if (!bucket) {
            bucket = [];
            cells[cellIndex] = bucket;
          }
          bucket.push(i);
        }
      }
    }
  }

  return {
    count,
    features,
    hasAreaFeatures,
    aabbs,
    hasAabb,
    minLng,
    minLat,
    maxLng,
    maxLat,
    gridDim,
    cellWidth,
    cellHeight,
    cells,
    largeFeatures,
    tinyAreaFeatures,
    unindexed,
    candidateStamp: new Uint32Array(count),
    matchedStamp: new Uint32Array(count),
    excludedStamp: new Uint32Array(count),
    stampCounter: 0,
  };
}

export interface IndexedMultiSourceQueryParams {
  sources: GeoJSON.Geometry[];
  relation: SpatialRelation;
  distanceMeters?: number;
  bufferMeters?: number;
  /** Snapshot indices to exclude (e.g. the source features themselves). */
  excludedIndices?: number[];
}

export interface IndexedLocationQueryResult {
  matchedIndices: number[];
  totalCount: number;
  relation: SpatialRelation;
  error?: string;
}

function nextStamp(index: SpatialFeatureIndex): number {
  index.stampCounter += 1;
  if (index.stampCounter >= 0xffffffff) {
    index.candidateStamp.fill(0);
    index.matchedStamp.fill(0);
    index.excludedStamp.fill(0);
    index.stampCounter = 1;
  }
  return index.stampCounter;
}

function evaluatePreparedIndexedLocationQuery(
  index: SpatialFeatureIndex,
  preparedSources: PreparedLocationQuery[],
  relation: SpatialRelation,
  excludedIndices: number[] | undefined,
  engines: SpatialOverlayEngines
): IndexedLocationQueryResult {
  if (index.count === 0) {
    return { matchedIndices: [], totalCount: 0, relation };
  }

  const excludedMark = nextStamp(index);
  if (excludedIndices && excludedIndices.length > 0) {
    for (let i = 0; i < excludedIndices.length; i += 1) {
      const idx = excludedIndices[i];
      if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < index.count) {
        index.excludedStamp.fill(excludedMark, idx, idx + 1);
      }
    }
  }

  const matchedMark = nextStamp(index);
  const matchedIndices: number[] = [];

  const {
    aabbs,
    hasAabb,
    features,
    gridDim,
    cellWidth,
    cellHeight,
    minLng,
    minLat,
    maxLng,
    maxLat,
    cells,
    largeFeatures,
    tinyAreaFeatures,
    unindexed,
  } = index;

  for (let s = 0; s < preparedSources.length; s += 1) {
    const prepared = preparedSources[s];
    const lookupBox: BBox | null =
      prepared.relation === 'withinDistance'
        ? prepared.radiusBox
        : prepared.relation === 'contains' && prepared.queryIsArea && prepared.queryAreaSqm < 1
          ? null
          : prepared.queryBox;

    const testCandidate = (idx: number, bypassAabb = false): void => {
      if (index.excludedStamp[idx] === excludedMark) return;
      if (index.matchedStamp[idx] === matchedMark) return;

      const target = features[idx];
      if (!target) return;

      if (!bypassAabb && lookupBox && hasAabb[idx] === 1) {
        const base = idx * 4;
        if (
          aabbs[base + 2] < lookupBox[0] ||
          aabbs[base] > lookupBox[2] ||
          aabbs[base + 3] < lookupBox[1] ||
          aabbs[base + 1] > lookupBox[3]
        ) {
          return;
        }
      }

      if (matchesRelation(target, prepared, engines)) {
        index.matchedStamp[idx] = matchedMark;
        matchedIndices.push(idx);
      }
    };

    if (!lookupBox) {
      // Fallback when lookupBox cannot be bounded (e.g. antimeridian crossing or tiny `contains` query).
      for (let i = 0; i < index.count; i += 1) {
        testCandidate(i, true);
      }
      continue;
    }

    // Check unindexed features (those whose AABB could not be computed).
    for (let i = 0; i < unindexed.length; i += 1) {
      testCandidate(unindexed[i], true);
    }

    // Preserve `area(remainder) < 1` tolerance for tiny area targets under `within`.
    if (prepared.relation === 'within' && prepared.queryIsArea && tinyAreaFeatures.length > 0) {
      for (let i = 0; i < tinyAreaFeatures.length; i += 1) {
        testCandidate(tinyAreaFeatures[i], true);
      }
    }

    // If lookupBox is completely outside the snapshot's overall AABB, skip grid lookup.
    if (
      minLng === Infinity ||
      lookupBox[2] < minLng ||
      lookupBox[0] > maxLng ||
      lookupBox[3] < minLat ||
      lookupBox[1] > maxLat
    ) {
      continue;
    }

    const candMark = nextStamp(index);

    // Test large features that span many cells.
    for (let i = 0; i < largeFeatures.length; i += 1) {
      const idx = largeFeatures[i];
      if (index.candidateStamp[idx] === candMark) continue;
      index.candidateStamp[idx] = candMark;
      testCandidate(idx);
    }

    const x0 = Math.max(0, Math.min(gridDim - 1, Math.floor((lookupBox[0] - minLng) / cellWidth)));
    const y0 = Math.max(0, Math.min(gridDim - 1, Math.floor((lookupBox[1] - minLat) / cellHeight)));
    const x1 = Math.max(0, Math.min(gridDim - 1, Math.floor((lookupBox[2] - minLng) / cellWidth)));
    const y1 = Math.max(0, Math.min(gridDim - 1, Math.floor((lookupBox[3] - minLat) / cellHeight)));

    for (let cy = y0; cy <= y1; cy += 1) {
      const rowOffset = cy * gridDim;
      for (let cx = x0; cx <= x1; cx += 1) {
        const bucket = cells[rowOffset + cx];
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const idx = bucket[k];
          if (index.candidateStamp[idx] === candMark) continue;
          index.candidateStamp[idx] = candMark;
          testCandidate(idx);
        }
      }
    }
  }

  // Sort ascending so output order matches the snapshot array order deterministically.
  matchedIndices.sort((a, b) => a - b);

  return {
    matchedIndices,
    totalCount: index.count,
    relation,
  };
}

/**
 * Synchronous indexed query evaluator using caller-supplied overlay engines.
 */
export function evaluateIndexedLocationQueryWithEngines(
  index: SpatialFeatureIndex,
  params: IndexedMultiSourceQueryParams,
  engines: SpatialOverlayEngines
): IndexedLocationQueryResult {
  const { sources, relation, distanceMeters = 0, bufferMeters = 0, excludedIndices } = params;

  if (sources.length === 0) {
    return { matchedIndices: [], totalCount: index.count, relation };
  }

  // Prepare and validate all sources upfront so invalid geometries fail fast
  // with the exact same error semantics as sequential selectByLocation calls.
  const preparedSources: PreparedLocationQuery[] = [];
  for (let s = 0; s < sources.length; s += 1) {
    const outcome = prepareLocationQuery(
      {
        geometry: sources[s],
        relation,
        distanceMeters,
        bufferMeters,
      },
      engines
    );
    if (!outcome.ok || !outcome.prepared) {
      return {
        matchedIndices: [],
        totalCount: index.count,
        relation,
        error: outcome.error,
      };
    }
    preparedSources.push(outcome.prepared);
  }

  return evaluatePreparedIndexedLocationQuery(
    index,
    preparedSources,
    relation,
    excludedIndices,
    engines
  );
}

/**
 * Async indexed query evaluator for worker execution. Dynamically loads only
 * the heavy Turf overlay engines required by the query:
 *   - `@turf/buffer` only when `bufferMeters > 0`
 *   - `@turf/difference` only for polygon-vs-polygon `within`, `contains`, or `overlaps`
 *   - `@turf/intersect` only for polygon-vs-polygon `touches` or `overlaps`
 * Default `intersects` and `withinDistance` queries load zero heavy chunks.
 */
export async function evaluateIndexedLocationQueryAsync(
  index: SpatialFeatureIndex,
  params: IndexedMultiSourceQueryParams,
  loader: SpatialOverlayEngineLoader
): Promise<IndexedLocationQueryResult> {
  const { sources, relation, distanceMeters = 0, bufferMeters = 0, excludedIndices } = params;

  if (sources.length === 0) {
    return { matchedIndices: [], totalCount: index.count, relation };
  }

  // Fail fast on missing/invalid geometries before triggering any dynamic import.
  for (let s = 0; s < sources.length; s += 1) {
    const geometry = sources[s];
    if (!geometry) {
      return {
        matchedIndices: [],
        totalCount: index.count,
        relation,
        error: 'No query geometry supplied.',
      };
    }
    try {
      validateGeometry(geometry);
    } catch (error) {
      return {
        matchedIndices: [],
        totalCount: index.count,
        relation,
        error: error instanceof Error ? error.message : 'Invalid query geometry.',
      };
    }
  }

  const engines: SpatialOverlayEngines = {};

  if (bufferMeters > 0) {
    engines.buffer = await loader.loadBuffer();
  }

  const preparedSources: PreparedLocationQuery[] = [];
  let hasAreaQuery = false;

  for (let s = 0; s < sources.length; s += 1) {
    const outcome = prepareLocationQuery(
      {
        geometry: sources[s],
        relation,
        distanceMeters,
        bufferMeters,
      },
      engines
    );
    if (!outcome.ok || !outcome.prepared) {
      return {
        matchedIndices: [],
        totalCount: index.count,
        relation,
        error: outcome.error,
      };
    }
    if (outcome.prepared.queryIsArea) {
      hasAreaQuery = true;
    }
    preparedSources.push(outcome.prepared);
  }

  if (index.count === 0) {
    return { matchedIndices: [], totalCount: 0, relation };
  }

  if (hasAreaQuery && index.hasAreaFeatures) {
    const needsDifference =
      relation === 'within' || relation === 'contains' || relation === 'overlaps';
    const needsIntersect = relation === 'touches' || relation === 'overlaps';

    if (needsDifference && needsIntersect) {
      const [intersectFn, differenceFn] = await Promise.all([
        loader.loadIntersect(),
        loader.loadDifference(),
      ]);
      engines.intersect = intersectFn;
      engines.difference = differenceFn;
    } else if (needsDifference) {
      engines.difference = await loader.loadDifference();
    } else if (needsIntersect) {
      engines.intersect = await loader.loadIntersect();
    }
  }

  return evaluatePreparedIndexedLocationQuery(
    index,
    preparedSources,
    relation,
    excludedIndices,
    engines
  );
}

/**
 * Synchronous single-source select-by-location using caller-supplied engines.
 */
export function selectByLocationWithEngines(
  features: GeoJSON.Feature[],
  params: LocationQueryParams,
  engines: SpatialOverlayEngines
): LocationQueryResult {
  const outcome = prepareLocationQuery(params, engines);
  if (!outcome.ok || !outcome.prepared) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation: params.relation,
      error: outcome.error,
    };
  }

  const prepared = outcome.prepared;
  const matched = features.filter((feature) =>
    matchesRelation(feature, prepared, engines)
  );

  return {
    features: matched,
    count: matched.length,
    totalCount: features.length,
    relation: params.relation,
  };
}
