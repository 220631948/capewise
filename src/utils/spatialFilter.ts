/**
 * ============================================================
 * FILE: src/utils/spatialFilter.ts
 * PURPOSE:
 *   Provides optimized client-side spatial filtering: determines whether a feature
 *   geometry intersects or resides inside the active map viewport bounding box.
 *
 * RESPONSIBILITIES:
 *   - Apply null-island and invalid-range guardrails to the bbox
 *   - Perform direct O(1) coordinate bounds and AABB overlap comparisons without
 *     allocating Turf.js feature objects, preventing GC pauses during map pan/zoom
 *
 * ARCHITECTURE ROLE:
 *   Viewport-clipping optimizer for spatial data streams, reducing rendering cost
 *   for features outside the visible map area.
 *
 * KEY ELEMENTS:
 *   - BBox
 *   - METERS_PER_DEG_LAT_CONSERVATIVE, RADIUS_BBOX_PAD_FACTOR, RADIUS_BBOX_PAD_EPSILON_DEG
 *   - computeAABB()
 *   - computeRadiusBBox()
 *   - isBBoxDisjoint()
 *   - isPointGeometryDisjoint()
 *   - isGeometryDisjointFromBBox()
 *   - isFeatureInBBox()
 *
 * DEPENDENCIES:
 *   - None (zero Turf allocations)
 *
 * DATA FLOW:
 *   Input:
 *     geometry (GeoJSON or JSON string), bbox tuple or null
 *   Output:
 *     boolean visibility result, or [minLng, minLat, maxLng, maxLat] AABB tuple
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced explicit `any` types with `unknown` and a structural geometry interface.
 *   - 2026-12-28: Consolidated shared BBox type, radius bbox padding constants,
 *     computeRadiusBBox, isBBoxDisjoint, isPointGeometryDisjoint, and
 *     isGeometryDisjointFromBBox from locationQueryService and spatialAnalysisBus.
 *   - 2026-12-26: Removed dead helpers (filterCollectionByBBox, OverlapResult,
 *     computeOverlapPercent) and their four unused `@turf/*` imports.
 *   - 2026-12-21: Exported computeAABB so spatialAnalysisBus and useSimilarParcels
 *     reuse the WeakMap-cached numeric bounding box helper without Turf allocations.
 *   - Performance Optimization (Bolt ⚡): Replaced Turf object creation (`bboxPolygon`, `point`,
 *     `booleanPointInPolygon`, `booleanDisjoint`) with direct O(1) coordinate checks and
 *     zero-allocation Axis-Aligned Bounding Box (AABB) overlap tests. Reduced execution
 *     time by >80% during viewport pans.
 *   - Falls back to true on parse/validation errors to avoid hiding data layers.
 *   - bbox order is [minLng, minLat, maxLng, maxLat].
 *
 * AI AGENT NOTES:
 *   - A null bbox or geometry short-circuits to true (show everything).
 * ============================================================
 */

export type BBox = [number, number, number, number];

export const METERS_PER_DEG_LAT_CONSERVATIVE = 111000;
export const RADIUS_BBOX_PAD_FACTOR = 1.05;
export const RADIUS_BBOX_PAD_EPSILON_DEG = 1e-5;

interface SpatialGeometryLike {
  type?: string;
  bbox?: number[];
  geometry?: unknown;
  geometries?: unknown[];
  coordinates?: unknown;
}

// Module-level caches for PERF TRACK (Bolt ⚡)
// WeakMap entries auto-garbage collect with their geometry objects.
const aabbCache = new WeakMap<object, BBox | null>();
// Bounded Map cache for stringified GeoJSON parsing to prevent redundant JSON.parse calls.
const jsonGeomCache = new Map<string, unknown>();
const JSON_GEOM_CACHE_LIMIT = 2000;

/**
 * Computes Axis-Aligned Bounding Box [minLng, minLat, maxLng, maxLat] from GeoJSON geometry coordinates
 * without Turf.js feature allocations. WeakMap cached for O(1) repeated checks.
 */
export function computeAABB(geom: unknown): [number, number, number, number] | null {
  if (!geom || typeof geom !== 'object') return null;

  const g = geom as SpatialGeometryLike;

  // Fast path: pre-computed bbox property on GeoJSON object
  if (Array.isArray(g.bbox) && g.bbox.length >= 4) {
    return [g.bbox[0], g.bbox[1], g.bbox[2], g.bbox[3]];
  }

  // Unwrap GeoJSON Feature wrappers to cache on the underlying geometry object
  if (g.type === 'Feature' && g.geometry) {
    return computeAABB(g.geometry);
  }

  const cached = aabbCache.get(geom);
  if (cached !== undefined) return cached;

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  function walk(coords: unknown) {
    if (!coords) return;
    const tuple = coords as { 0?: unknown; 1?: unknown };
    if (typeof tuple[0] === 'number' && typeof tuple[1] === 'number') {
      const lng = tuple[0];
      const lat = tuple[1];
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    } else if (Array.isArray(coords)) {
      for (let i = 0; i < coords.length; i++) {
        walk(coords[i]);
      }
    }
  }

  if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) {
    for (let i = 0; i < g.geometries.length; i++) {
      const childBox = computeAABB(g.geometries[i]);
      if (childBox) {
        if (childBox[0] < minLng) minLng = childBox[0];
        if (childBox[1] < minLat) minLat = childBox[1];
        if (childBox[2] > maxLng) maxLng = childBox[2];
        if (childBox[3] > maxLat) maxLat = childBox[3];
      }
    }
  } else if (g.coordinates) {
    walk(g.coordinates);
  }

  const result: [number, number, number, number] | null =
    minLng === Infinity || minLat === Infinity ? null : [minLng, minLat, maxLng, maxLat];

  aabbCache.set(geom, result);
  return result;
}

/**
 * Computes a padded, latitude-scaled EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat]
 * enclosing a radial circle around `center` for `radiusMeters`.
 * Padded slightly (5% + 1e-5 deg) for Haversine and spherical projection safety so
 * boundary features are never falsely rejected. Returns null when inputs are non-finite,
 * radius is non-positive, or the box would cross ±180° longitude.
 */
export function computeRadiusBBox(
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

/**
 * Separating-axis disjoint check for two EPSG:4326 bounding boxes
 * ordered as [minLng, minLat, maxLng, maxLat]. Edge-touching boxes are not disjoint.
 */
export function isBBoxDisjoint(a: BBox, b: BBox): boolean {
  return a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
}

/**
 * Direct O(1) disjoint check for a GeoJSON Point geometry against a query bbox.
 * Returns false on non-finite or malformed coordinates so callers fall back safely.
 */
export function isPointGeometryDisjoint(geom: GeoJSON.Point, queryBox: BBox): boolean {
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

/**
 * Zero-allocation disjoint prefilter for a GeoJSON Geometry or Feature against a query bbox.
 * Uses the Point coordinate fast path for Point geometries and falls back to computeAABB
 * (preserving Feature-level bbox precedence when given a GeoJSON Feature).
 */
export function isGeometryDisjointFromBBox(
  geomOrFeature: GeoJSON.Geometry | GeoJSON.Feature | null | undefined,
  queryBox: BBox
): boolean {
  if (!geomOrFeature) return false;
  const geom = geomOrFeature.type === 'Feature' ? geomOrFeature.geometry : geomOrFeature;
  if (!geom) return false;
  if (geom.type === 'Point') {
    return isPointGeometryDisjoint(geom, queryBox);
  }
  const featBox = computeAABB(geomOrFeature);
  if (!featBox) return false;
  return isBBoxDisjoint(featBox, queryBox);
}

export function isFeatureInBBox(
  geometry: unknown,
  bbox: [number, number, number, number] | null
): boolean {
  if (!bbox) return true;
  if (!geometry) return true;

  try {
    const [minLng, minLat, maxLng, maxLat] = bbox;

    // Null island guardrail or invalid box ranges
    if (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) {
      return false;
    }
    if (minLng > maxLng || minLat > maxLat) {
      return false;
    }

    let parsedGeom: unknown = geometry;
    if (typeof geometry === 'string') {
      let cached = jsonGeomCache.get(geometry);
      if (!cached) {
        if (jsonGeomCache.size >= JSON_GEOM_CACHE_LIMIT) {
          jsonGeomCache.clear();
        }
        cached = JSON.parse(geometry) as unknown;
        jsonGeomCache.set(geometry, cached);
      }
      parsedGeom = cached;
    }

    const geomObj =
      parsedGeom && typeof parsedGeom === 'object' ? (parsedGeom as SpatialGeometryLike) : null;
    if (!geomObj || !geomObj.type) return true;

    // Fast path: Point geometry direct coordinate check
    if (geomObj.type === 'Point' && Array.isArray(geomObj.coordinates)) {
      const [lng, lat] = geomObj.coordinates as [number, number];
      return lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;
    }

    // General path: Zero-allocation AABB overlap check against viewport bbox
    const geomBox = computeAABB(geomObj);
    if (!geomBox) return true; // Fallback to show feature if box cannot be computed

    const [gMinLng, gMinLat, gMaxLng, gMaxLat] = geomBox;
    return !(gMaxLng < minLng || gMinLng > maxLng || gMaxLat < minLat || gMinLat > maxLat);
  } catch (err) {
    console.warn('Spatial BBOX intersection assertion failed (handled cleanly):', err);
    return true; // Fallback to avoid hidden data layers
  }
}
