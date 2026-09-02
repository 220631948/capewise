/**
 * ============================================================
 * FILE: src/services/spatialAnalysisBus.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/services/spatialAnalysisBus.ts
 * PURPOSE:
 *   Lightweight spatial-query helpers for CapeWise map analysis. It
 *   buckets loaded map features into categories based on proximity to a
 *   center point or containment in a custom polygon, and exposes a buffer
 *   geometry builder — all backed by Turf.js.
 *
 * RESPONSIBILITIES:
 *   - Query features within a radial distance of a center coordinate,
 *     grouped by category (property.category or layer.id).
 *   - Query features whose centroid falls inside a given polygon.
 *   - Generate a GeoJSON buffer circle around a center point.
 *   - Tolerate invalid geometries by skipping them silently per feature.
 *
 * ARCHITECTURE ROLE:
 *   Spatial query bus between the rendered map's feature set and the
 *   analysis UI (e.g., "what's around this point" and polygon-selection
 *   tools). Coordinates are handled in GeoJSON [longitude, latitude]
 *   order, matching the EPSG:4326 platform boundary. Stateless.
 *
 * KEY ELEMENTS:
 *   - SpatialQueryResult: { category, count, features } grouping contract.
 *   - queryNearbyFeatures(center, radiusInMeters, allFeatures):
 *     category-bucketed nearby features.
 *   - queryFeaturesInPolygon(polygon, allFeatures): contained features.
 *   - getBufferPolygon(center, radiusInMeters): turf.buffer circle.
 *
 * DEPENDENCIES:
 *   - @turf/turf (point, centroid, distance, booleanPointInPolygon, buffer)
 *
 * DATA FLOW:
 *   Input:
 *     A center [lng, lat] or polygon GeoJSON plus the full in-memory
 *     allFeatures array from the map store.
 *   Output:
 *     SpatialQueryResult[] grouped by category with per-feature payloads,
 *     or a buffered GeoJSON Polygon Feature.
 *
 * CHANGE NOTES:
 *   - Distance queries use turf.distance in kilometers (radiusInMeters is
 *     divided by 1000 internally).
 *   - Polygon queries test feature centroids, not full geometry
 *     intersection.
 *   - Non-Point geometries are reduced to their centroid before both
 *     distance and containment checks.
 *   - A feature is dropped (not thrown) when its geometry is malformed.
 *
 * AI AGENT NOTES:
 *   - Callers must pass coordinates as [lng, lat]; swapping order silently
 *     produces wrong distance/containment results.
 *   - The `category` bucket derives from feature.properties.category or
 *     feature.layer.id, falling back to 'General'.
 * ============================================================
 */

import * as turf from '@turf/turf';

export interface SpatialQueryResult {
  category: string;
  count: number;
  features: any[];
}

/**
 * Queries local map features within a radius
 */
export function queryNearbyFeatures(
  center: [number, number],
  radiusInMeters: number,
  allFeatures: any[]
): SpatialQueryResult[] {
  const centerPoint = turf.point(center);
  const radiusInKm = radiusInMeters / 1000;
  
  const categories: Record<string, any[]> = {};

  allFeatures.forEach(feature => {
    try {
      let featurePoint;
      if (feature.geometry.type === 'Point') {
        featurePoint = feature;
      } else {
        featurePoint = turf.centroid(feature);
      }

      const distance = turf.distance(centerPoint, featurePoint);
      
      if (distance <= radiusInKm) {
        const cat = feature.properties?.category || feature.layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(feature);
      }
    } catch (e) {
      // Skip invalid geometries
    }
  });

  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features
  }));
}

/**
 * Queries local map features within a custom polygon
 */
export function queryFeaturesInPolygon(
  polygon: any,
  allFeatures: any[]
): SpatialQueryResult[] {
  const categories: Record<string, any[]> = {};

  allFeatures.forEach(feature => {
    try {
      let featurePoint;
      if (feature.geometry.type === 'Point') {
        featurePoint = feature;
      } else {
        featurePoint = turf.centroid(feature);
      }

      if (turf.booleanPointInPolygon(featurePoint, polygon)) {
        const cat = feature.properties?.category || feature.layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(feature);
      }
    } catch (e) {
      // Skip invalid geometries
    }
  });

  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features
  }));
}

/**
 * Generates a GeoJSON buffer circle
 */
export function getBufferPolygon(center: [number, number], radiusInMeters: number) {
  return turf.buffer(turf.point(center), radiusInMeters, { units: 'meters' });
}
