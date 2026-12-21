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

export type SpatialRelation =
  'within' | 'contains' | 'intersects' | 'touches' | 'overlaps' | 'crosses' | 'withinDistance';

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

function isAreaGeometry(geometry: GeoJSON.Geometry | null | undefined): boolean {
  return !!geometry && AREA_TYPES.has(geometry.type);
}

/** Recursively validate every [lng, lat] pair in a geometry. Throws on failure. */
function validateGeometry(geometry: GeoJSON.Geometry): void {
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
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

/** Minimum distance in meters from the query geometry to a target feature. */
function distanceMetersTo(query: GeoJSON.Feature, target: GeoJSON.Feature): number {
  if (!target.geometry) return Number.POSITIVE_INFINITY;

  // Anchor: the query point when it is a point, otherwise its centroid.
  const anchor: GeoJSON.Feature<GeoJSON.Point> =
    query.geometry?.type === 'Point' ? (query as GeoJSON.Feature<GeoJSON.Point>) : centroid(query);

  const targetGeometry = target.geometry;

  try {
    if (isAreaGeometry(targetGeometry)) {
      // Negative results mean the point is inside the polygon.
      return Math.max(
        0,
        pointToPolygonDistance(anchor, targetGeometry as GeoJSON.Polygon | GeoJSON.MultiPolygon, {
          units: 'meters',
          method: 'geodesic',
        })
      );
    }
    if (targetGeometry.type === 'LineString' || targetGeometry.type === 'MultiLineString') {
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

function matchesRelation(
  target: GeoJSON.Feature,
  query: GeoJSON.Feature,
  relation: SpatialRelation,
  distanceMeters: number
): boolean {
  if (!target.geometry) return false;

  switch (relation) {
    case 'intersects':
      return safeIntersects(query, target);
    case 'within':
      return fullyWithin(target, query);
    case 'contains':
      return fullyWithin(query, target);
    case 'overlaps': {
      if (!safeIntersects(query, target)) return false;
      if (sharedArea(query, target) <= 0) return false;
      return !fullyWithin(target, query) && !fullyWithin(query, target);
    }
    case 'touches':
      return safeIntersects(query, target) && sharedArea(query, target) <= 0;
    case 'crosses': {
      if (!safeIntersects(query, target)) return false;
      // Mixed-dimension crossing: no areal target, or areal query over a line.
      const targetIsArea = isAreaGeometry(target.geometry);
      if (targetIsArea && !isAreaGeometry(query.geometry)) return true;
      return !targetIsArea && !fullyWithin(target, query);
    }
    case 'withinDistance': {
      if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return false;
      return distanceMetersTo(query, target) <= distanceMeters;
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
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation,
      error: 'No query geometry supplied.',
    };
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

  const matched = features.filter((feature) =>
    matchesRelation(feature, query, relation, distanceMeters)
  );

  return {
    features: matched,
    count: matched.length,
    totalCount: features.length,
    relation,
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

export default { selectByLocation, selectByDistance, validateGeometry };
