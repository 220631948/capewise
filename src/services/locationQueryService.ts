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
 *   positive shared area without full containment. `touches` requires
 *   intersection with zero interior-to-interior overlap across point, line,
 *   and polygon pairs (DE-9IM). `crosses` follows DE-9IM dimension-aware
 *   interior/exterior crossing rules (rejects point-polygon and contained
 *   lines). `withinDistance` measures from the point anchor for unbuffered
 *   Point queries and from a hoisted `@turf/buffer` boundary polygon for
 *   non-point queries.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced centroid-only `withinDistance` preparation for
 *     non-point queries with hoisted `@turf/buffer` boundary evaluation and
 *     full-extent `radiusBox`, fixed `MultiPoint` minimum distance in
 *     `distanceMetersTo`, and enforced DE-9IM boundary/crossing semantics
 *     for `touches` and `crosses`.
 *   - 2026-12-26: Added WeakMap-cached AABB pre-filtering via computeAABB and
 *     computeRadiusBBox, hoisted loop-invariant query setup (buffered geometry,
 *     query AABB, query area, anchor point, radius bbox) once per selectByLocation
 *     call, and added selectByLocationMultiSource for candidate-skipping across
 *     multi-source queries.
 *   - 2026-11-13: Created for Phase 4 Selection & Feature Inspection.
 *     Distances are always computed in meters (previous draft compared turf's
 *     default kilometres against a metres input).
 *   - 2026-12-26: Added hoisted query preparation (centroid anchor + query AABB),
 *     numeric AABB pre-filtering via computeAABB, and a reusable uniform-grid
 *     SpatialFeatureIndex + evaluateIndexedLocationQuery for off-thread worker
 *     execution and synchronous fallback.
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
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import polygonToLine from '@turf/polygon-to-line';
import { assertValidLngLat, isValidLngLat, type LngLatTuple } from '@/types/domain';
import { computeAABB } from '@/utils/spatialFilter';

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
  distanceBuffer: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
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
    if (targetGeometry.type === 'MultiLineString') {
      if (targetGeometry.coordinates.length === 0) return Number.POSITIVE_INFINITY;
      let minDist = Number.POSITIVE_INFINITY;
      for (const line of targetGeometry.coordinates) {
        if (!Array.isArray(line) || line.length < 2) continue;
        const d = pointToLineDistance(
          anchor,
          { type: 'LineString', coordinates: line },
          { units: 'meters' }
        );
        if (d < minDist) minDist = d;
      }
      return minDist;
    }
    if (targetGeometry.type === 'LineString') {
      if (targetGeometry.coordinates.length < 2) return Number.POSITIVE_INFINITY;
      return pointToLineDistance(anchor, targetGeometry, { units: 'meters' });
    }

    if (targetGeometry.type === 'Point') {
      return distance(anchor, target as GeoJSON.Feature<GeoJSON.Point>, { units: 'meters' });
    }

    if (targetGeometry.type === 'MultiPoint') {
      if (targetGeometry.coordinates.length === 0) return Number.POSITIVE_INFINITY;
      let minDist = Number.POSITIVE_INFINITY;
      for (const coord of targetGeometry.coordinates) {
        if (
          !Array.isArray(coord) ||
          coord.length < 2 ||
          !Number.isFinite(coord[0]) ||
          !Number.isFinite(coord[1])
        ) {
          continue;
        }
        const d = distance(anchor, [coord[0], coord[1]], { units: 'meters' });
        if (d < minDist) minDist = d;
      }
      return minDist;
    }

    return Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const GEOM_EPS = 1e-12;

type Coord2D = [number, number];

function geometryDimension(geometry: GeoJSON.Geometry | null | undefined): 0 | 1 | 2 | -1 {
  if (!geometry) return -1;
  switch (geometry.type) {
    case 'Point':
    case 'MultiPoint':
      return 0;
    case 'LineString':
    case 'MultiLineString':
      return 1;
    case 'Polygon':
    case 'MultiPolygon':
      return 2;
    default:
      return -1;
  }
}

function isValidCoord2D(coord: unknown): coord is Coord2D {
  return (
    Array.isArray(coord) &&
    coord.length >= 2 &&
    typeof coord[0] === 'number' &&
    typeof coord[1] === 'number' &&
    Number.isFinite(coord[0]) &&
    Number.isFinite(coord[1])
  );
}

function extractPoints(geometry: GeoJSON.Geometry): Coord2D[] {
  if (geometry.type === 'Point') {
    return isValidCoord2D(geometry.coordinates)
      ? [[geometry.coordinates[0], geometry.coordinates[1]]]
      : [];
  }
  if (geometry.type === 'MultiPoint') {
    const pts: Coord2D[] = [];
    for (const coord of geometry.coordinates) {
      if (isValidCoord2D(coord)) {
        pts.push([coord[0], coord[1]]);
      }
    }
    return pts;
  }
  return [];
}

function extractLines(geometry: GeoJSON.Geometry): Coord2D[][] {
  if (geometry.type === 'LineString') {
    const line: Coord2D[] = [];
    for (const coord of geometry.coordinates) {
      if (isValidCoord2D(coord)) line.push([coord[0], coord[1]]);
    }
    return line.length >= 2 ? [line] : [];
  }
  if (geometry.type === 'MultiLineString') {
    const lines: Coord2D[][] = [];
    for (const rawLine of geometry.coordinates) {
      if (!Array.isArray(rawLine)) continue;
      const line: Coord2D[] = [];
      for (const coord of rawLine) {
        if (isValidCoord2D(coord)) line.push([coord[0], coord[1]]);
      }
      if (line.length >= 2) lines.push(line);
    }
    return lines;
  }
  return [];
}

function extractPolygonBoundaryRings(
  polyFeature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
): Coord2D[][] {
  try {
    const boundary = polygonToLine(polyFeature);
    const rings: Coord2D[][] = [];
    const collectFeature = (feat: GeoJSON.Feature): void => {
      if (!feat.geometry) return;
      for (const line of extractLines(feat.geometry)) {
        rings.push(line);
      }
    };
    if (boundary.type === 'FeatureCollection') {
      for (const feat of boundary.features) {
        collectFeature(feat);
      }
    } else if (boundary.type === 'Feature') {
      collectFeature(boundary);
    }
    return rings;
  } catch {
    return [];
  }
}

function pointsClose(a: Coord2D, b: Coord2D): boolean {
  return Math.abs(a[0] - b[0]) <= GEOM_EPS && Math.abs(a[1] - b[1]) <= GEOM_EPS;
}

/**
 * Computes OGC mod-2 boundary endpoints for a LineString / MultiLineString:
 * endpoints of open components that occur an odd number of times.
 */
function computeLineBoundaryPoints(lines: Coord2D[][]): Coord2D[] {
  const buckets: Array<{ point: Coord2D; count: number }> = [];
  const addEndpoint = (pt: Coord2D): void => {
    for (const entry of buckets) {
      if (pointsClose(entry.point, pt)) {
        entry.count += 1;
        return;
      }
    }
    buckets.push({ point: pt, count: 1 });
  };

  for (const line of lines) {
    if (line.length < 2) continue;
    const first = line[0];
    const last = line[line.length - 1];
    if (pointsClose(first, last)) {
      // Closed ring contributes degree 2 (even) at the seam.
      continue;
    }
    addEndpoint(first);
    addEndpoint(last);
  }

  return buckets.filter((entry) => entry.count % 2 === 1).map((entry) => entry.point);
}

function isPointInList(pt: Coord2D, list: Coord2D[]): boolean {
  for (const item of list) {
    if (pointsClose(pt, item)) return true;
  }
  return false;
}

function isPointOnSegment(pt: Coord2D, a: Coord2D, b: Coord2D): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= GEOM_EPS * GEOM_EPS) {
    return pointsClose(pt, a);
  }
  const cross = (pt[0] - a[0]) * dy - (pt[1] - a[1]) * dx;
  if (Math.abs(cross) > GEOM_EPS * Math.sqrt(lenSq)) {
    return false;
  }
  const dot = (pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy;
  return dot >= -GEOM_EPS * lenSq && dot <= lenSq * (1 + GEOM_EPS);
}

function isPointOnLines(pt: Coord2D, lines: Coord2D[][]): boolean {
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      if (isPointOnSegment(pt, line[i], line[i + 1])) return true;
    }
  }
  return false;
}

function safePointInPolygon(
  pt: Coord2D,
  poly: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
  ignoreBoundary: boolean
): boolean {
  try {
    return booleanPointInPolygon(pt, poly, { ignoreBoundary });
  } catch {
    return false;
  }
}

/**
 * Collects intersection parameter values `t in [0, 1]` along segment `a -> b`
 * where it intersects segment `c -> d`.
 */
function segmentIntersectionParams(a: Coord2D, b: Coord2D, c: Coord2D, d: Coord2D): number[] {
  const rX = b[0] - a[0];
  const rY = b[1] - a[1];
  const sX = d[0] - c[0];
  const sY = d[1] - c[1];
  const denom = rX * sY - rY * sX;
  const qpX = c[0] - a[0];
  const qpY = c[1] - a[1];

  if (Math.abs(denom) > GEOM_EPS) {
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    if (t >= -GEOM_EPS && t <= 1 + GEOM_EPS && u >= -GEOM_EPS && u <= 1 + GEOM_EPS) {
      return [Math.max(0, Math.min(1, t))];
    }
    return [];
  }

  // Parallel segments: check collinearity.
  const rLenSq = rX * rX + rY * rY;
  if (rLenSq <= GEOM_EPS * GEOM_EPS) {
    return isPointOnSegment(a, c, d) ? [0] : [];
  }
  const cross = qpX * rY - qpY * rX;
  if (Math.abs(cross) > GEOM_EPS * Math.sqrt(rLenSq)) {
    return [];
  }

  const t0 = ((c[0] - a[0]) * rX + (c[1] - a[1]) * rY) / rLenSq;
  const t1 = ((d[0] - a[0]) * rX + (d[1] - a[1]) * rY) / rLenSq;
  const lo = Math.max(0, Math.min(t0, t1));
  const hi = Math.min(1, Math.max(t0, t1));
  if (lo > hi + GEOM_EPS) return [];
  if (hi - lo <= GEOM_EPS) return [Math.max(0, Math.min(1, lo))];
  return [lo, hi];
}

interface LinePolygonClassification {
  hasInterior: boolean;
  hasExterior: boolean;
}

/**
 * Classifies whether a LineString / MultiLineString enters the strict interior
 * and/or strict exterior of a Polygon / MultiPolygon by splitting each line
 * segment against the polygon's boundary edges (from `@turf/polygon-to-line`).
 */
function classifyLineAgainstPolygon(
  lineGeom: GeoJSON.LineString | GeoJSON.MultiLineString,
  polyFeature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
): LinePolygonClassification {
  const lines = extractLines(lineGeom);
  if (lines.length === 0) {
    return { hasInterior: false, hasExterior: false };
  }

  const rings = extractPolygonBoundaryRings(polyFeature);
  let hasInterior = false;
  let hasExterior = false;

  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      const a = line[i];
      const b = line[i + 1];
      const params: number[] = [0, 1];

      for (const ring of rings) {
        for (let j = 0; j < ring.length - 1; j += 1) {
          const hits = segmentIntersectionParams(a, b, ring[j], ring[j + 1]);
          for (const t of hits) {
            params.push(t);
          }
        }
      }

      params.sort((x, y) => x - y);
      const uniqueParams: number[] = [params[0]];
      for (let k = 1; k < params.length; k += 1) {
        if (params[k] - uniqueParams[uniqueParams.length - 1] > 1e-9) {
          uniqueParams.push(params[k]);
        }
      }

      for (let k = 0; k < uniqueParams.length - 1; k += 1) {
        const midT = (uniqueParams[k] + uniqueParams[k + 1]) / 2;
        const mid: Coord2D = [a[0] + (b[0] - a[0]) * midT, a[1] + (b[1] - a[1]) * midT];
        if (!hasInterior && safePointInPolygon(mid, polyFeature, true)) {
          hasInterior = true;
        }
        if (!hasExterior && !safePointInPolygon(mid, polyFeature, false)) {
          hasExterior = true;
        }
        if (hasInterior && hasExterior) {
          return { hasInterior: true, hasExterior: true };
        }
      }
    }

    // Also test vertices directly to handle degenerate zero-length segments.
    for (const vertex of line) {
      if (!hasInterior && safePointInPolygon(vertex, polyFeature, true)) {
        hasInterior = true;
      }
      if (!hasExterior && !safePointInPolygon(vertex, polyFeature, false)) {
        hasExterior = true;
      }
      if (hasInterior && hasExterior) {
        return { hasInterior: true, hasExterior: true };
      }
    }
  }

  return { hasInterior, hasExterior };
}

interface LinePairClassification {
  interiorsIntersect: boolean;
  hasZeroDimInteriorIntersection: boolean;
  hasOneDimOverlap: boolean;
}

/**
 * Classifies 1D-1D intersections between two LineString / MultiLineString
 * geometries into interior crossings (0D), collinear overlaps (1D), and
 * boundary-only touches (L/T-junctions).
 */
function classifyLinesPair(linesA: Coord2D[][], linesB: Coord2D[][]): LinePairClassification {
  const boundaryA = computeLineBoundaryPoints(linesA);
  const boundaryB = computeLineBoundaryPoints(linesB);

  let interiorsIntersect = false;
  let hasZeroDimInteriorIntersection = false;
  let hasOneDimOverlap = false;

  for (const lineA of linesA) {
    for (let i = 0; i < lineA.length - 1; i += 1) {
      const a1 = lineA[i];
      const a2 = lineA[i + 1];
      const rX = a2[0] - a1[0];
      const rY = a2[1] - a1[1];
      const rLenSq = rX * rX + rY * rY;

      for (const lineB of linesB) {
        for (let j = 0; j < lineB.length - 1; j += 1) {
          const b1 = lineB[j];
          const b2 = lineB[j + 1];
          const sX = b2[0] - b1[0];
          const sY = b2[1] - b1[1];
          const denom = rX * sY - rY * sX;
          const qpX = b1[0] - a1[0];
          const qpY = b1[1] - a1[1];

          if (Math.abs(denom) > GEOM_EPS) {
            const t = (qpX * sY - qpY * sX) / denom;
            const u = (qpX * rY - qpY * rX) / denom;
            if (t >= -GEOM_EPS && t <= 1 + GEOM_EPS && u >= -GEOM_EPS && u <= 1 + GEOM_EPS) {
              const clampedT = Math.max(0, Math.min(1, t));
              const hit: Coord2D = [a1[0] + rX * clampedT, a1[1] + rY * clampedT];
              if (!isPointInList(hit, boundaryA) && !isPointInList(hit, boundaryB)) {
                interiorsIntersect = true;
                hasZeroDimInteriorIntersection = true;
              }
            }
          } else if (rLenSq > GEOM_EPS * GEOM_EPS) {
            const cross = qpX * rY - qpY * rX;
            if (Math.abs(cross) <= GEOM_EPS * Math.sqrt(rLenSq)) {
              const t0 = ((b1[0] - a1[0]) * rX + (b1[1] - a1[1]) * rY) / rLenSq;
              const t1 = ((b2[0] - a1[0]) * rX + (b2[1] - a1[1]) * rY) / rLenSq;
              const lo = Math.max(0, Math.min(t0, t1));
              const hi = Math.min(1, Math.max(t0, t1));
              if (hi - lo > GEOM_EPS) {
                interiorsIntersect = true;
                hasOneDimOverlap = true;
              } else if (lo <= hi + GEOM_EPS) {
                const clampedT = Math.max(0, Math.min(1, lo));
                const hit: Coord2D = [a1[0] + rX * clampedT, a1[1] + rY * clampedT];
                if (!isPointInList(hit, boundaryA) && !isPointInList(hit, boundaryB)) {
                  interiorsIntersect = true;
                  hasZeroDimInteriorIntersection = true;
                }
              }
            }
          }
        }
      }
    }
  }

  return {
    interiorsIntersect,
    hasZeroDimInteriorIntersection,
    hasOneDimOverlap,
  };
}

/**
 * DE-9IM `touches`: geometries intersect and their interiors are disjoint.
 */
function matchesTouches(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  if (!query.geometry || !target.geometry) return false;
  const dimA = geometryDimension(query.geometry);
  const dimB = geometryDimension(target.geometry);
  if (dimA < 0 || dimB < 0) return false;

  // 0D-0D: points have empty boundaries, so they can never touch.
  if (dimA === 0 && dimB === 0) return false;

  if (!safeIntersects(query, target)) return false;

  // 2D-2D: polygons touch iff they intersect with zero shared area.
  if (dimA === 2 && dimB === 2) {
    return sharedArea(query, target) <= 0;
  }

  // 0D-2D (either order): at least one point on boundary, none strictly inside.
  if ((dimA === 0 && dimB === 2) || (dimA === 2 && dimB === 0)) {
    const pts = extractPoints(dimA === 0 ? query.geometry : target.geometry);
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    if (pts.length === 0) return false;
    let onPoly = false;
    for (const pt of pts) {
      if (safePointInPolygon(pt, poly, true)) return false;
      if (safePointInPolygon(pt, poly, false)) onPoly = true;
    }
    return onPoly;
  }

  // 1D-2D (either order): line intersects polygon without entering strict interior.
  if ((dimA === 1 && dimB === 2) || (dimA === 2 && dimB === 1)) {
    const lineGeom = (dimA === 1 ? query.geometry : target.geometry) as
      | GeoJSON.LineString
      | GeoJSON.MultiLineString;
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    const { hasInterior } = classifyLineAgainstPolygon(lineGeom, poly);
    return !hasInterior;
  }

  // 0D-1D (either order): at least one point on line boundary, none in line interior.
  if ((dimA === 0 && dimB === 1) || (dimA === 1 && dimB === 0)) {
    const pts = extractPoints(dimA === 0 ? query.geometry : target.geometry);
    const lines = extractLines(dimA === 1 ? query.geometry : target.geometry);
    if (pts.length === 0 || lines.length === 0) return false;
    const boundary = computeLineBoundaryPoints(lines);
    if (boundary.length === 0) return false;
    let touchesBoundary = false;
    for (const pt of pts) {
      if (isPointInList(pt, boundary)) {
        touchesBoundary = true;
      } else if (isPointOnLines(pt, lines)) {
        // Point lies in line interior -> interiors intersect.
        return false;
      }
    }
    return touchesBoundary;
  }

  // 1D-1D: lines intersect only at boundary points (L/T-junction), never interior-to-interior.
  if (dimA === 1 && dimB === 1) {
    const linesA = extractLines(query.geometry);
    const linesB = extractLines(target.geometry);
    if (linesA.length === 0 || linesB.length === 0) return false;
    return !classifyLinesPair(linesA, linesB).interiorsIntersect;
  }

  return false;
}

/**
 * DE-9IM `crosses`:
 * - 0D-0D, 2D-2D, and single Point against any geometry: always false.
 * - 0D (MultiPoint) vs 1D/2D: intersects both interior and exterior.
 * - 1D vs 2D: intersects both strict interior and strict exterior of polygon.
 * - 1D vs 1D: interiors intersect in 0D points without 1D collinear overlap.
 */
function matchesCrosses(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  if (!query.geometry || !target.geometry) return false;
  const dimA = geometryDimension(query.geometry);
  const dimB = geometryDimension(target.geometry);
  if (dimA < 0 || dimB < 0) return false;

  // Same-dimension 0D-0D or 2D-2D cannot cross in DE-9IM.
  if ((dimA === 0 && dimB === 0) || (dimA === 2 && dimB === 2)) return false;

  // A single Point can never intersect both interior and exterior.
  if (query.geometry.type === 'Point' || target.geometry.type === 'Point') return false;

  if (!safeIntersects(query, target)) return false;

  // 1D-2D (either order): line must enter both strict interior and strict exterior.
  if ((dimA === 1 && dimB === 2) || (dimA === 2 && dimB === 1)) {
    const lineGeom = (dimA === 1 ? query.geometry : target.geometry) as
      | GeoJSON.LineString
      | GeoJSON.MultiLineString;
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    const { hasInterior, hasExterior } = classifyLineAgainstPolygon(lineGeom, poly);
    return hasInterior && hasExterior;
  }

  // 1D-1D: interiors intersect at 0D point(s) with no 1D overlap.
  if (dimA === 1 && dimB === 1) {
    const linesA = extractLines(query.geometry);
    const linesB = extractLines(target.geometry);
    if (linesA.length === 0 || linesB.length === 0) return false;
    const { hasZeroDimInteriorIntersection, hasOneDimOverlap } = classifyLinesPair(linesA, linesB);
    return hasZeroDimInteriorIntersection && !hasOneDimOverlap;
  }

  // MultiPoint vs 2D (either order): at least one point strictly inside and one strictly outside.
  if ((dimA === 0 && dimB === 2) || (dimA === 2 && dimB === 0)) {
    const pts = extractPoints(dimA === 0 ? query.geometry : target.geometry);
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    let hasInterior = false;
    let hasExterior = false;
    for (const pt of pts) {
      if (safePointInPolygon(pt, poly, true)) {
        hasInterior = true;
      } else if (!safePointInPolygon(pt, poly, false)) {
        hasExterior = true;
      }
      if (hasInterior && hasExterior) return true;
    }
    return false;
  }

  // MultiPoint vs 1D (either order): at least one point in line interior and one off the line.
  if ((dimA === 0 && dimB === 1) || (dimA === 1 && dimB === 0)) {
    const pts = extractPoints(dimA === 0 ? query.geometry : target.geometry);
    const lines = extractLines(dimA === 1 ? query.geometry : target.geometry);
    if (pts.length === 0 || lines.length === 0) return false;
    const boundary = computeLineBoundaryPoints(lines);
    let hasInterior = false;
    let hasExterior = false;
    for (const pt of pts) {
      if (isPointOnLines(pt, lines)) {
        if (!isPointInList(pt, boundary)) {
          hasInterior = true;
        }
      } else {
        hasExterior = true;
      }
      if (hasInterior && hasExterior) return true;
    }
    return false;
  }

  return false;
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
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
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
function prepareLocationQuery(params: LocationQueryParams): PreparedLocationQueryOutcome {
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
    try {
      const buffered = buffer(query, bufferMeters / 1000, { units: 'kilometers' });
      if (buffered) query = buffered;
    } catch {
      return {
        ok: false,
        error: 'Could not buffer the query geometry.',
      };
    }
  }

  if (relation === 'withinDistance' && (!Number.isFinite(distanceMeters) || distanceMeters <= 0)) {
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
      queryAreaSqm = area(query as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
    } catch {
      queryAreaSqm = 0;
    }
  }

  let anchor: GeoJSON.Feature<GeoJSON.Point> | null = null;
  let distanceBuffer: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null = null;
  let radiusBox: BBox | null = null;

  if (relation === 'withinDistance') {
    if (query.geometry?.type === 'Point') {
      anchor = query as GeoJSON.Feature<GeoJSON.Point>;
      const coords = anchor.geometry.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        radiusBox = computeRadiusBBox([coords[0], coords[1]], distanceMeters);
      }
    } else {
      try {
        const buffered = buffer(query, distanceMeters / 1000, { units: 'kilometers' });
        if (buffered && buffered.geometry) {
          distanceBuffer = buffered as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
          const bufBox = computeAABB(distanceBuffer);
          if (bufBox && bufBox[0] >= -180 && bufBox[2] <= 180 && bufBox[2] - bufBox[0] <= 180) {
            radiusBox = bufBox;
          }
        }
      } catch {
        distanceBuffer = null;
        radiusBox = null;
      }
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
      distanceBuffer,
      radiusBox,
    },
  };
}

function matchesRelation(
  target: GeoJSON.Feature,
  prepared: PreparedLocationQuery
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
    distanceBuffer,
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
      return matchesTouches(query, target);
    case 'crosses': {
      if (queryBox && isTargetDisjointFromBBox(target, queryBox)) return false;
      return matchesCrosses(query, target);
    }
    case 'withinDistance': {
      if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return false;
      if (distanceBuffer) {
        if (radiusBox && isTargetDisjointFromBBox(target, radiusBox)) return false;
        return safeIntersects(distanceBuffer, target);
      }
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

  for (let i = 0; i < count; i += 1) {
    const geom = geometries[i];
    if (!geom) {
      features[i] = null;
      continue;
    }
    features[i] = toFeature(geom);
    const box = computeAABB(geom);
    if (!box) {
      unindexed.push(i);
      continue;
    }
    if (isAreaGeometry(geom) && approxBBoxAreaSqm(box) < TINY_POLYGON_BBOX_AREA_GUARD_SQM) {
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

/**
 * Evaluates a multi-source select-by-location query against a pre-built
 * SpatialFeatureIndex using AABB grid lookup, hoisted query anchors, and
 * O(1) matched-feature deduplication across sources.
 */
export function evaluateIndexedLocationQuery(
  index: SpatialFeatureIndex,
  params: IndexedMultiSourceQueryParams
): IndexedLocationQueryResult {
  const { sources, relation, distanceMeters = 0, bufferMeters = 0, excludedIndices } = params;

  if (sources.length === 0) {
    return { matchedIndices: [], totalCount: index.count, relation };
  }

  // Prepare and validate all sources upfront so invalid geometries fail fast
  // with the exact same error semantics as sequential selectByLocation calls.
  const preparedSources: PreparedLocationQuery[] = [];
  for (let s = 0; s < sources.length; s += 1) {
    const outcome = prepareLocationQuery({
      geometry: sources[s],
      relation,
      distanceMeters,
      bufferMeters,
    });
    if (!outcome.ok) {
      return {
        matchedIndices: [],
        totalCount: index.count,
        relation,
        error: outcome.error,
      };
    }
    preparedSources.push(outcome.prepared);
  }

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

  const { aabbs, hasAabb, features, gridDim, cellWidth, cellHeight, minLng, minLat, maxLng, maxLat, cells, largeFeatures, tinyAreaFeatures, unindexed } = index;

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

      if (matchesRelation(target, prepared)) {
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

export function selectByLocation(
  features: GeoJSON.Feature[],
  params: LocationQueryParams
): LocationQueryResult {
  const outcome = prepareLocationQuery(params);
  if (!outcome.ok) {
    return {
      features: [],
      count: 0,
      totalCount: features.length,
      relation: params.relation,
      error: outcome.error,
    };
  }

  const prepared = outcome.prepared;
  const matched = features.filter((feature) => matchesRelation(feature, prepared));

  return {
    features: matched,
    count: matched.length,
    totalCount: features.length,
    relation: params.relation,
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

export default {
  selectByLocation,
  selectByLocationMultiSource,
  selectByDistance,
  validateGeometry,
  buildSpatialFeatureIndex,
  evaluateIndexedLocationQuery,
};
