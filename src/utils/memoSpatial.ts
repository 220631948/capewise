/**
 * ============================================================
 * FILE: src/utils/memoSpatial.ts
 * PURPOSE:
 *   Ownership-safe memoized spatial parse helpers for the PERF TRACK.
 *   Centralizes the JSON.parse + centroid pattern used by MapPage
 *   viewport filtering and heatmap hooks so repeated renders reuse
 *   cached geometry objects and centroids instead of recomputing.
 *
 * RESPONSIBILITIES:
 *   - Safe-parse drawing/annotation geometries (string | object)
 *   - Fail-open bbox visibility filtering (unparseable => visible)
 *   - WeakMap-cached centroid extraction keyed by geometry identity
 *   - Stable bbox key helper for useMemo dependency arrays
 *
 * ARCHITECTURE ROLE:
 *   Pure utility layer under src/utils (no React, no Firestore).
 *   Consumed additively by map viewport memos (visibleDrawings,
 *   drawingAnnotationMarkers) and heatmap selectors. Reuses
 *   isFeatureInBBox from ./spatialFilter; does not duplicate it.
 *
 * KEY ELEMENTS:
 *   - parseGeometrySafe
 *   - bboxKey
 *   - getCentroidCached
 *   - filterVisibleByBBox
 *
 * DEPENDENCIES:
 *   - ./spatialFilter (isFeatureInBBox)
 *   - @turf/centroid (single default-module import, tree-shaken)
 *
 * DATA FLOW:
 *   Input:
 *     Drawing/annotation geometry (stringified GeoJSON or object),
 *     viewport bbox tuple [minLng, minLat, maxLng, maxLat] | null
 *   Output:
 *     Parsed geometry, centroid [lng, lat] | null, filtered lists.
 *     Null geometry means "unknown", callers keep the item visible
 *     (fail-open preserves current MapPage filter semantics).
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): `centroid` switched from the `@turf/turf` barrel to
 *     the `@turf/centroid` subpackage; the `Parameters<typeof centroid>` guard on
 *     the call site still resolves because the subpackage default IS the function.
 *   - Caches are module-level WeakMaps: entries die with their geometry
 *     objects, so no manual eviction or unbounded growth is possible.
 *   - String geometries are parsed on every call (no string cache);
 *     callers must memoize at the list level with useMemo keyed by
 *     bboxKey(bbox) + data version, as MapPage already does.
 *   - Null-Island [0,0] centroids are rejected per AGENTS.md Sec.2.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lng, lat] throughout; validate ranges before math.
 *   - Keep this module React-free so it stays unit-testable.
 *   - Do not change fail-open semantics without a MapPage owner review.
 * ============================================================
 */
import centroid from '@turf/centroid';
import { isFeatureInBBox } from './spatialFilter';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
} from './coordinateGuards';

export type ViewportBBox = [number, number, number, number];

/** Stable string key for a bbox tuple; safe to use in useMemo deps. */
export function bboxKey(bbox: ViewportBBox | null): string {
  if (!bbox) return 'null';
  return `${bbox[0].toFixed(6)},${bbox[1].toFixed(6)},${bbox[2].toFixed(6)},${bbox[3].toFixed(6)}`;
}

/**
 * Parse a drawing/annotation geometry that may be a JSON string or an
 * already-parsed object. Returns null when missing or unparseable.
 */
export function parseGeometrySafe(
  geometry: unknown
): GeoJSON.Geometry | GeoJSON.Feature | null {
  if (!geometry) return null;
  try {
    if (typeof geometry === 'string') {
      return JSON.parse(geometry) as GeoJSON.Geometry | GeoJSON.Feature;
    }
    return geometry as GeoJSON.Geometry | GeoJSON.Feature;
  } catch {
    return null;
  }
}

const centroidCache = new WeakMap<object, [number, number] | null>();

/**
 * Centroid of a parsed geometry, cached by object identity so repeated
 * renders over the same drawings list do not rerun turf.centroid.
 * Returns null for Point-less/degenerate input or Null-Island results.
 */
export function getCentroidCached(
  geom: GeoJSON.Geometry | GeoJSON.Feature | null
): [number, number] | null {
  if (!geom) return null;
  const cached = centroidCache.get(geom as object);
  if (cached !== undefined) return cached;
  let out: [number, number] | null = null;
  try {
    const c = centroid(geom as unknown as Parameters<typeof centroid>[0]);
    const coords = c.geometry.coordinates as [number, number];
    if (
      Array.isArray(coords) &&
      Number.isFinite(coords[0]) &&
      Number.isFinite(coords[1]) &&
      !isNullIslandGuard(coords[0], coords[1], NULL_ISLAND_EPSILON_EXACT)
    ) {
      out = [coords[0], coords[1]];
    }
  } catch {
    out = null;
  }
  centroidCache.set(geom as object, out);
  return out;
}

/**
 * Fail-open bbox filter: items whose geometry cannot be parsed stay
 * visible (matches current MapPage visibleDrawings/visibleAnnotations
 * semantics). Pure; caller memoizes with useMemo on [items, bboxKey].
 */
export function filterVisibleByBBox<T>(
  items: T[],
  getGeometry: (item: T) => unknown,
  bbox: ViewportBBox | null
): T[] {
  if (!bbox) return items;
  return items.filter((item) => {
    try {
      const geom = parseGeometrySafe(getGeometry(item));
      if (!geom) return true;
      return isFeatureInBBox(geom, bbox);
    } catch {
      return true;
    }
  });
}
