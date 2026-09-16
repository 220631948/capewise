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
 *   - Test point-in-bbox and bbox-disjoint conditions via turf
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
 *   - @turf/turf (bbox)
 *
 * DATA FLOW:
 *   Input:
 *     geometry (GeoJSON or JSON string), bbox tuple or null
 *   Output:
 *     boolean visibility result, or a filtered array
 *
 * CHANGE NOTES:
 *   - Falls back to true on parse/validation errors to avoid hiding data layers.
 *   - bbox order is [minLng, minLat, maxLng, maxLat].
 *
 * AI AGENT NOTES:
 *   - A null bbox or geometry short-circuits to true (show everything).
 * ============================================================
 */
import * as turf from '@turf/turf';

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
    if (parsedGeom && parsedGeom.type === 'Feature') {
      parsedGeom = parsedGeom.geometry;
    }
    if (!parsedGeom) return true;

    // Bolt optimization: direct O(1) numerical range check for Point geometries
    // avoids allocating GeoJSON Feature/Point/Polygon objects or running point-in-polygon ray-casting.
    if (parsedGeom.type === 'Point' && Array.isArray(parsedGeom.coordinates)) {
      const [lng, lat] = parsedGeom.coordinates;
      return lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;
    }
    
    // Bolt optimization: compute feature's bbox and perform direct numerical range overlap check
    // instead of creating bboxPolygon features and calling turf.booleanDisjoint.
    const [gMinLng, gMinLat, gMaxLng, gMaxLat] = turf.bbox(parsedGeom);
    return !(gMaxLng < minLng || gMinLng > maxLng || gMaxLat < minLat || gMinLat > maxLat);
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
