/**
 * ============================================================
 * FILE: src/pages/app/map/turfNamespace.ts
 * PURPOSE:
 *   Module-scope Turf.js namespace for MapPage and map helpers. Behavior-preserving
 *   extraction from MapPage.tsx to reduce page-module size without changing call sites.
 *
 * RESPONSIBILITIES:
 *   - Import required @turf/* functions used by MapPage
 *   - Export a stable `turf` namespace object with the same method names
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module consumed by MapPage.tsx and potentially other map-zone modules.
 *
 * KEY ELEMENTS:
 *   - turf namespace (bbox, centroid, area, feature, point, lineString, polygon,
 *     featureCollection, polygonToLine, length, buffer, distance, pointToLineDistance,
 *     booleanPointInPolygon, pointOnFeature, destination, difference)
 *
 * DEPENDENCIES:
 *   - @turf/bbox, @turf/centroid, @turf/area, @turf/helpers, @turf/polygon-to-line,
 *     @turf/length, @turf/buffer, @turf/distance, @turf/point-to-line-distance,
 *     @turf/boolean-point-in-polygon, @turf/point-on-feature, @turf/destination, @turf/difference
 *
 * DATA FLOW:
 *   Input: GeoJSON geometries/features passed by callers (unchanged)
 *   Output: Turf computation results (unchanged)
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from MapPage.tsx; method names and implementations unchanged.
 *   - Preserves EPSG:4326 [longitude, latitude] coordinate handling expected by callers.
 *
 * AI AGENT NOTES:
 *   - Invariant: Keep namespace keys identical to prior MapPage `turf` object to avoid call-site churn.
 * ============================================================
 */

import bbox from '@turf/bbox';
import centroid from '@turf/centroid';
import area from '@turf/area';
import { feature, point, lineString, polygon, featureCollection } from '@turf/helpers';
import polygonToLine from '@turf/polygon-to-line';
import length from '@turf/length';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointOnFeature from '@turf/point-on-feature';
import destination from '@turf/destination';
import difference from '@turf/difference';

export const turf = {
  bbox,
  centroid,
  area,
  feature,
  point,
  lineString,
  polygon,
  featureCollection,
  polygonToLine,
  length,
  buffer,
  distance,
  pointToLineDistance,
  booleanPointInPolygon,
  pointOnFeature,
  destination,
  difference,
};
