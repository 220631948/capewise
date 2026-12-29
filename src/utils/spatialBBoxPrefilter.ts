/**
 * ============================================================
 * FILE: src/utils/spatialBBoxPrefilter.ts
 * PURPOSE:
 *   Shared, zero-dependency EPSG:4326 bounding-box prefilter helpers for
 *   radius and spatial-relation queries across both main-thread services
 *   and Web Worker query engines.
 *
 * RESPONSIBILITIES:
 *   - Compute conservative, latitude-scaled padded radius bounding boxes
 *     with finite-input guards, antimeridian null fallback, and [-90, 90]
 *     latitude clamping
 *   - Perform O(1) separating-axis disjoint checks on [minLng, minLat, maxLng, maxLat]
 *     BBox tuples and Point geometries
 *   - Prefilter GeoJSON Features and Geometries against a query BBox using
 *     a Point coordinate fast path and computeAABB fallback (preserving
 *     feature-level bbox precedence)
 *
 * ARCHITECTURE ROLE:
 *   Worker-safe spatial prefilter utility shared by locationQueryService.ts
 *   (used inside locationQueryWorker.ts) and spatialAnalysisBus.ts. Keeps
 *   spatialFilter.ts focused on viewport clipping and computeAABB caching.
 *
 * KEY ELEMENTS:
 *   - BBox type
 *   - METERS_PER_DEG_LAT_CONSERVATIVE, RADIUS_BBOX_PAD_FACTOR, RADIUS_BBOX_PAD_EPSILON_DEG
 *   - computeRadiusBBox()
 *   - isBBoxDisjoint()
 *   - isPointGeometryDisjoint()
 *   - isGeometryDisjointFromBBox()
 *
 * DEPENDENCIES:
 *   - ./spatialFilter (computeAABB only — zero other runtime dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     EPSG:4326 center [lng, lat] + radiusMeters, or GeoJSON Feature/Geometry + BBox
 *   Output:
 *     Padded BBox tuple (or null on invalid/antimeridian input) or boolean disjoint result
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from duplicated helpers in locationQueryService.ts
 *     and spatialAnalysisBus.ts while preserving exact boundary, polar,
 *     antimeridian, Point fast-path, and feature-level bbox semantics.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of main-thread/DOM/Turf dependencies so
 *     src/workers/locationQueryWorker.ts stays isolated.
 *   - BBox tuple ordering is always [minLng, minLat, maxLng, maxLat].
 * ============================================================
 */

import { computeAABB } from './spatialFilter';

export type BBox = [number, number, number, number];

export const METERS_PER_DEG_LAT_CONSERVATIVE = 111000;
export const RADIUS_BBOX_PAD_FACTOR = 1.05;
export const RADIUS_BBOX_PAD_EPSILON_DEG = 1e-5;

/**
 * Computes a conservative, latitude-scaled EPSG:4326 bounding box
 * [minLng, minLat, maxLng, maxLat] enclosing `radiusMeters` around `center`.
 * Padded slightly (5% + 1e-5 deg) for Haversine and spherical projection safety
 * so boundary features are never falsely rejected. Returns null on non-finite
 * or non-positive inputs, or when the box crosses +/-180 deg longitude.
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
 * Returns true when two EPSG:4326 bounding boxes [minLng, minLat, maxLng, maxLat]
 * have zero overlap (strictly separated along longitude or latitude).
 */
export function isBBoxDisjoint(a: BBox, b: BBox): boolean {
  return a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
}

/**
 * Fast-path disjoint check for a GeoJSON Point against `queryBox`.
 * Returns false on non-finite or malformed coordinates so callers fall through
 * to exact predicate handling rather than silently dropping edge cases.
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
 * Returns true when a GeoJSON Feature or Geometry is provably disjoint from
 * `queryBox`. Uses an O(1) coordinate fast path for Point geometries and falls
 * back to WeakMap-cached `computeAABB` (preserving feature-level `bbox`
 * precedence when passed a Feature). Returns false if bounds cannot be determined.
 */
export function isGeometryDisjointFromBBox(
  targetOrGeom: GeoJSON.Feature | GeoJSON.Geometry | null | undefined,
  queryBox: BBox
): boolean {
  if (!targetOrGeom) return false;
  const geom = targetOrGeom.type === 'Feature' ? targetOrGeom.geometry : targetOrGeom;
  if (!geom) return false;
  if (geom.type === 'Point') {
    return isPointGeometryDisjoint(geom, queryBox);
  }
  const targetBox = computeAABB(targetOrGeom);
  if (!targetBox) return false;
  return isBBoxDisjoint(targetBox, queryBox);
}
