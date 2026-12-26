/**
 * ============================================================
 * FILE: src/services/locationQueryService.ts
 * PURPOSE:
 *   Select-by-location engine. Tests GeoJSON features against a query
 *   geometry using the spatial relations exposed in the CapeWise map
 *   workbench: within, contains, intersects, touches, overlaps, crosses,
 *   and within-distance.
 *
 * RESPONSIBILITIES:
 *   - Validate query geometry (EPSG:4326 [lng, lat], Null-Island rejection)
 *   - Optionally buffer the query geometry in meters
 *   - Evaluate a relation per feature and return matches + counts
 *   - Report invalid geometry as an explicit error instead of an empty set
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service (no React, no I/O) consumed by SelectionWorkbench's
 *   Location tab and by any programmatic select-by-location caller.
 *
 * KEY ELEMENTS:
 *   - SpatialRelation union
 *   - LocationQueryParams / LocationQueryResult
 *   - selectByLocation(features, params)
 *   - selectByLocationMultiSource(features, sources, params)
 *   - selectByDistance(features, center, meters)
 *
 * GEOMETRIC ACCURACY:
 *   `intersects` and point containment are exact turf predicates. `within` /
 *   `contains` use polygon difference (fully-inside = empty difference); for
 *   lines and points they fall back to vertex containment. `overlaps` is
 *   positive shared area without full containment. `touches` is intersection
 *   with zero shared area. `crosses` is mixed-dimension intersection without
 *   containment. These are documented approximations of DE-9IM, adequate for
 *   parcel/point selection — not a cadastral overlay engine.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added WeakMap-cached AABB pre-filtering via computeAABB and
 *     computeRadiusBBox, hoisted loop-invariant query setup (buffered geometry,
 *     query AABB, query area, anchor point, radius bbox) once per selectByLocation
 *     call, and added selectByLocationMultiSource for candidate-skipping across
 *     multi-source queries.
 *   - 2026-11-13: Created for Phase 4 Selection & Feature Inspection.
 *     Distances are always computed in meters (previous draft compared turf's
 *     default kilometres against a metres input).
 * ============================================================
 */

import { feature as toFeature, featureCollection } from '@turf/helpers';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import intersect from '@turf/intersect';
import area from '@turf/area';
import difference from '@turf/difference';
import centroid from '@turf/centroid';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import { assertValidLngLat, isValidLngLat, type LngLatTuple } from '@/types/domain';
import { computeAABB } from '@/utils/spatialFilter';
import { computeRadiusBBox } from '@/services/spatialAnalysisBus';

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

interface PreparedQuery {
  query: GeoJSON.Feature;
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
function validateGeometry(geometry: GeoJSON.Geometry): void {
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
function fullyWithin(inner: GeoJSON.Feature, outer: GeoJSON.Feature): boolean {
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
    try {
      const remainder = difference(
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
function sharedArea(a: GeoJSON.Feature, b: GeoJSON.Feature): number {
  if (!isAreaGeometry(a.geometry) || !isAreaGeometry(b.geometry)) return 0;
  try {
    const overlap = intersect(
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

/** Minimum distance in meters from a precomputed query anchor point to a target feature. */
function distanceMetersTo(anchor: GeoJSON.Feature<GeoJSON.Point>, target: GeoJSON.Feature): number {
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
            pointToLineDistance(anchor, {
              type: 'LineString',
              coordinates: line,
            }, { units: 'meters' })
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

function matchesRelation(
  target: GeoJSON.Feature,
  prepared: PreparedQuery,
  relation: SpatialRelation,
  distanceMeters: number
): boolean {
  if (!target.geometry) return false;

  const { query, queryBox, queryIsArea, queryAreaSqm, anchor, radiusBox } = prepared;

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
      return fullyWithin(target, query);
    }
    case 'contains': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) {
        if (!(queryIsArea && isAreaGeometry(target.geometry) && queryAreaSqm < 1)) {
          return false;
        }
      }
      return fullyWithin(query, target);
    }
    case 'overlaps': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      if (!safeIntersects(query, target)) return false;
      if (sharedArea(query, target) <= 0) return false;
      return !fullyWithin(target, query) && !fullyWithin(query, target);
    }
    case 'touches':
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      return safeIntersects(query, target) && sharedArea(query, target) <= 0;
    case 'crosses': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      if (!safeIntersects(query, target)) return false;
      // Mixed-dimension crossing: no areal target, or areal query over a line.
      const targetIsArea = isAreaGeometry(target.geometry);
      if (targetIsArea && !queryIsArea) return true;
      return !targetIsArea && !fullyWithin(target, query);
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

export function selectByLocation(
  features: GeoJSON.Feature[],
  params: LocationQueryParams
): LocationQueryResult {
  const { geometry, relation, distanceMeters = 0, bufferMeters = 0 } = params;

  if (!geometry) {
    return { features: [], count: 0, totalCount: features.length, relation, error: 'No query geometry supplied.' };
  }

  try {
    validateGeometry(geometry);
  } catch (error) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation,
      error: error instanceof Error ? error.message : 'Invalid query geometry.',
    };
  }

  let query = toFeature(geometry);

  if (bufferMeters > 0) {
    try {
      const buffered = buffer(query, bufferMeters / 1000, { units: 'kilometers' });
      if (buffered) query = buffered;
    } catch {
      return {
        features: [],
        count: 0,
        totalCount: features.length,
        relation,
        error: 'Could not buffer the query geometry.',
      };
    }
  }

  if (relation === 'withinDistance' && (!Number.isFinite(distanceMeters) || distanceMeters <= 0)) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation,
      error: 'Enter a distance greater than zero.',
    };
  }

  const queryIsArea = isAreaGeometry(query.geometry);
  const queryBox = computeAABB(query);
  let queryAreaSqm = Number.POSITIVE_INFINITY;
  if (relation === 'contains' && queryIsArea) {
    try {
      queryAreaSqm = area(query as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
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
    if (
      anchor &&
      Array.isArray(anchor.geometry?.coordinates) &&
      anchor.geometry.coordinates.length >= 2
    ) {
      const [lng, lat] = anchor.geometry.coordinates;
      radiusBox = computeRadiusBBox([lng, lat], distanceMeters);
    }
  }

  const prepared: PreparedQuery = {
    query,
    queryBox,
    queryIsArea,
    queryAreaSqm,
    anchor,
    radiusBox,
  };

  const matched = features.filter((feature) =>
    matchesRelation(feature, prepared, relation, distanceMeters)
  );

  return {
    features: matched,
    count: matched.length,
    totalCount: features.length,
    relation,
  };
}

/**
 * Runs a select-by-location query across multiple source geometries while
 * excluding the source features once up front and skipping already-matched
 * candidates on subsequent source iterations.
 */
export function selectByLocationMultiSource(
  features: GeoJSON.Feature[],
  sources: GeoJSON.Feature[],
  params: Omit<LocationQueryParams, 'geometry'>,
  queryFn: typeof selectByLocation = selectByLocation
): LocationQueryResult {
  const validSources = sources.filter((source) => Boolean(source?.geometry));
  if (validSources.length === 0) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation: params.relation,
      error: 'Select one or more features on the map to use as the source geometry.',
    };
  }

  const excluded = new Set(validSources);
  let remaining = features.filter((feature) => !excluded.has(feature));
  const matched = new Set<GeoJSON.Feature>();

  for (const source of validSources) {
    const result = queryFn(remaining, {
      ...params,
      geometry: source.geometry,
    });
    if (result.error) {
      return {
        features: [],
        count: 0,
        totalCount: features.length,
        relation: params.relation,
        error: result.error,
      };
    }
    if (result.features.length > 0) {
      const newlyMatched = new Set(result.features);
      result.features.forEach((feature) => matched.add(feature));
      if (remaining.length > 0) {
        remaining = remaining.filter((feature) => !newlyMatched.has(feature));
      }
    }
  }

  const matchedFeatures = Array.from(matched);
  return {
    features: matchedFeatures,
    count: matchedFeatures.length,
    totalCount: features.length,
    relation: params.relation,
  };
}

export function selectByDistance(
  features: GeoJSON.Feature[],
  center: LngLatTuple,
  radiusMeters: number
): LocationQueryResult {
  if (!isValidLngLat(center)) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation: 'withinDistance',
      error: 'Center must be a valid [longitude, latitude] coordinate.',
    };
  }

  return selectByLocation(features, {
    geometry: { type: 'Point', coordinates: center },
    relation: 'withinDistance',
    distanceMeters: radiusMeters,
  });
}

export default { selectByLocation, selectByLocationMultiSource, selectByDistance, validateGeometry };
