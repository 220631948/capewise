import * as turf from '@turf/turf';

/**
 * Highly optimized spatial checker to determine if a dynamic feature's geometry
 * intersects or resides inside the active map viewport Bounding Box (BBOX).
 *
 * This provides robust client-side stream clipping and viewport-cost optimization.
 */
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
