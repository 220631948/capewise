/**
 * ============================================================
 * FILE: src/utils/spatialFilter.ts
 * PURPOSE:
 *   Provides optimized client-side spatial filtering: determines whether a feature
 *   geometry intersects or resides inside the active map viewport bounding box, and
 *   filters feature collections accordingly.
 *
 * RESPONSIBILITIES:
 *   - Apply null-island and invalid-range guardrails to the bbox
 *   - Perform zero-allocation direct O(1) coordinate and AABB overlap comparisons
 *   - Filter a collection of geometry-bearing items by bbox
 *
 * ARCHITECTURE ROLE:
 *   Viewport-clipping optimizer for spatial data streams, reducing rendering cost
 *   for features outside the visible map area.
 *
 * KEY ELEMENTS:
 *   - isFeatureInBBox()
 *   - filterCollectionByBBox()
 *
 * DEPENDENCIES:
 *   - None (Zero Turf object allocations for maximum filtering performance)
 *
 * DATA FLOW:
 *   Input:
 *     geometry (GeoJSON, GeoJSON Feature, or JSON string), bbox tuple or null
 *   Output:
 *     boolean visibility result, or a filtered array
 *
 * CHANGE NOTES:
 *   - Optimized to use zero-allocation AABB coordinate scanning instead of Turf
 *     bboxPolygon/booleanDisjoint object allocations on every feature check.
 *   - Direct numeric coordinate checks eliminate garbage creation per frame.
 *   - Falls back to true on parse/validation errors to avoid hiding data layers.
 *   - bbox order is [minLng, minLat, maxLng, maxLat].
 *
 * AI AGENT NOTES:
 *   - A null bbox or geometry short-circuits to true (show everything).
 * ============================================================
 */

/**
 * Compute bounding box [minLng, minLat, maxLng, maxLat] of a GeoJSON geometry's coordinates
 * without Turf object allocations or recursion garbage.
 */
function getCoordinatesBBox(coords: any): [number, number, number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;

  // Handle single point [lng, lat]
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return [coords[0], coords[1], coords[0], coords[1]];
  }

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  function scanCoords(arr: any): void {
    if (!Array.isArray(arr) || arr.length === 0) return;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
      const lng = arr[0];
      const lat = arr[1];
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    for (let i = 0; i < arr.length; i++) {
      scanCoords(arr[i]);
    }
  }

  scanCoords(coords);

  if (!Number.isFinite(minLng)) return null;
  return [minLng, minLat, maxLng, maxLat];
}

export function isFeatureInBBox(
  geometry: any,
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

    let parsedGeom = geometry;
    if (typeof geometry === 'string') {
      parsedGeom = JSON.parse(geometry);
    }

    if (!parsedGeom) return true;

    // Unwrap Feature if passed
    if (parsedGeom.type === 'Feature') {
      parsedGeom = parsedGeom.geometry;
    }

    if (!parsedGeom) return true;

    // Fast-path: check if geometry carries standard GeoJSON bbox property [minLng, minLat, maxLng, maxLat]
    if (Array.isArray(parsedGeom.bbox) && parsedGeom.bbox.length >= 4) {
      const [gMinLng, gMinLat, gMaxLng, gMaxLat] = parsedGeom.bbox;
      return !(gMinLng > maxLng || gMaxLng < minLng || gMinLat > maxLat || gMaxLat < minLat);
    }

    // Fast-path: Point geometry
    if (parsedGeom.type === 'Point' && Array.isArray(parsedGeom.coordinates) && parsedGeom.coordinates.length >= 2) {
      const lng = parsedGeom.coordinates[0];
      const lat = parsedGeom.coordinates[1];
      return lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;
    }

    // GeometryCollection
    if (parsedGeom.type === 'GeometryCollection' && Array.isArray(parsedGeom.geometries)) {
      for (const geom of parsedGeom.geometries) {
        if (isFeatureInBBox(geom, bbox)) return true;
      }
      return false;
    }

    // Polygons, LineStrings, MultiPolygons, MultiLineStrings
    if (parsedGeom.coordinates) {
      const geomBBox = getCoordinatesBBox(parsedGeom.coordinates);
      if (!geomBBox) return true;
      const [gMinLng, gMinLat, gMaxLng, gMaxLat] = geomBBox;
      return !(gMinLng > maxLng || gMaxLng < minLng || gMinLat > maxLat || gMaxLat < minLat);
    }

    return true;
  } catch (err) {
    console.warn("Spatial BBOX intersection assertion failed (handled cleanly):", err);
    return true; // Fallback to avoid hidden data layers
  }
}

/**
 * Filter an array of items containing standard spatial coordinates or GeoJSON geometries.
 */
export function filterCollectionByBBox<T extends { geometry?: any }>(
  collection: T[],
  bbox: [number, number, number, number] | null
): T[] {
  if (!bbox) return collection;
  return collection.filter(item => isFeatureInBBox(item.geometry, bbox));
}
