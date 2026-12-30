/**
 * ============================================================
 * FILE: src/services/locationQueryService.ts
 * PURPOSE:
 *   Synchronous select-by-location engine. Tests GeoJSON features against a
 *   query geometry using the spatial relations exposed in the CapeWise map
 *   workbench: within, contains, intersects, touches, overlaps, crosses,
 *   and within-distance.
 *
 * RESPONSIBILITIES:
 *   - Bind static `@turf/buffer`, `@turf/intersect`, and `@turf/difference`
 *     engines to `locationQueryCore.ts` for synchronous callers and non-Worker
 *     fallbacks
 *   - Expose `selectByLocation`, `selectByLocationMultiSource`,
 *     `selectByDistance`, `buildSpatialFeatureIndex`, and
 *     `evaluateIndexedLocationQuery`
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service (no React, no I/O) consumed by programmatic
 *   select-by-location callers and lazily imported by
 *   `LocationQueryWorkerClient` when Web Workers are unavailable.
 *   Web Worker execution imports `locationQueryCore.ts` directly so heavy
 *   Turf engines stay out of the eager worker bundle.
 *
 * KEY ELEMENTS:
 *   - SpatialRelation union
 *   - LocationQueryParams / LocationQueryResult
 *   - selectByLocation(features, params)
 *   - selectByLocationMultiSource(features, sources, params)
 *   - selectByDistance(features, center, meters)
 *   - buildSpatialFeatureIndex / evaluateIndexedLocationQuery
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
 *   - 2026-12-30: Extracted lightweight spatial core and async lazy-engine
 *     evaluator into `src/services/locationQueryCore.ts` while preserving all
 *     synchronous exports here for existing callers and non-Worker fallbacks.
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

import buffer from '@turf/buffer';
import intersect from '@turf/intersect';
import difference from '@turf/difference';
import { isValidLngLat, type LngLatTuple } from '@/types/domain';
import {
  buildSpatialFeatureIndex,
  evaluateIndexedLocationQueryWithEngines,
  selectByLocationWithEngines,
  validateGeometry,
  type IndexedLocationQueryResult,
  type IndexedMultiSourceQueryParams,
  type LocationQueryParams,
  type LocationQueryResult,
  type SpatialFeatureIndex,
  type SpatialOverlayEngines,
  type SpatialRelation,
} from './locationQueryCore';

export type {
  SpatialRelation,
  LocationQueryParams,
  LocationQueryResult,
  SpatialFeatureIndex,
  IndexedMultiSourceQueryParams,
  IndexedLocationQueryResult,
};

export { buildSpatialFeatureIndex };

const SYNC_OVERLAY_ENGINES: SpatialOverlayEngines = {
  buffer,
  intersect,
  difference,
};

/**
 * Evaluates a multi-source select-by-location query against a pre-built
 * SpatialFeatureIndex using AABB grid lookup, hoisted query anchors, and
 * O(1) matched-feature deduplication across sources.
 */
export function evaluateIndexedLocationQuery(
  index: SpatialFeatureIndex,
  params: IndexedMultiSourceQueryParams
): IndexedLocationQueryResult {
  return evaluateIndexedLocationQueryWithEngines(index, params, SYNC_OVERLAY_ENGINES);
}

export function selectByLocation(
  features: GeoJSON.Feature[],
  params: LocationQueryParams
): LocationQueryResult {
  return selectByLocationWithEngines(features, params, SYNC_OVERLAY_ENGINES);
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
