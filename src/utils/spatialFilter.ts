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
 *   - @turf/helpers (point), @turf/bbox, @turf/bbox-polygon,
 *     @turf/boolean-point-in-polygon, @turf/boolean-disjoint (modular; never the barrel)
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
 *   - 2026-09-16 perf: modular @turf/* imports replace the @turf/turf barrel
 *     (zero call-site changes via `turf` shim).
 *
 * AI AGENT NOTES:
 *   - A null bbox or geometry short-circuits to true (show everything).
 * ============================================================
 */
// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import { point } from '@turf/helpers';
import bbox from '@turf/bbox';
import bboxPolygon from '@turf/bbox-polygon';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import booleanDisjoint from '@turf/boolean-disjoint';

const turf = { point, bbox, bboxPolygon, booleanPointInPolygon, booleanDisjoint };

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

    const bboxPolygon = turf.bboxPolygon(bbox);
    
    let parsedGeom = geometry;
    if (typeof geometry === 'string') {
      parsedGeom = JSON.parse(geometry);
    }
    
    if (parsedGeom.type === 'Point' && Array.isArray(parsedGeom.coordinates)) {
      const point = turf.point(parsedGeom.coordinates);
      return turf.booleanPointInPolygon(point, bboxPolygon);
    }
    
    // For lines or polygons, compute the feature's bbox and check if disjoint
    const geomBBox = turf.bbox(parsedGeom);
    const geomPolygon = turf.bboxPolygon(geomBBox);
    
    return !turf.booleanDisjoint(geomPolygon, bboxPolygon);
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
