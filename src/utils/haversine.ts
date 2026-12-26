/**
 * ============================================================
 * FILE: src/utils/haversine.ts
 * PURPOSE:
 *   Canonical, zero-dependency Haversine great-circle distance utility
 *   for CapeWise. Standardizes on the mean Earth radius (6,371,008.8 m)
 *   matching @turf/distance and clamps the intermediate haversine term
 *   to [0, 1] so antipodal inputs never return NaN.
 *
 * RESPONSIBILITIES:
 *   - Export EARTH_RADIUS_METERS (6371008.8) matching @turf/distance.
 *   - Compute unrounded great-circle distance in meters via haversineMeters.
 *   - Compute unrounded great-circle distance in kilometers via haversineKilometers.
 *   - Compute great-circle distance in kilometers for [lng, lat] tuples via
 *     haversineKilometersLngLat so EPSG:4326 tuple order stays explicit.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility imported by src/utils/, src/hooks/, src/server/,
 *   src/agent-core/tools/, and src/services/. Zero runtime dependencies
 *   and no Node-only APIs so browser, worker, Express, and agent-core
 *   bundles stay clean.
 *
 * KEY ELEMENTS:
 *   - EARTH_RADIUS_METERS
 *   - haversineMeters
 *   - haversineKilometers
 *   - haversineKilometersLngLat
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ES2022)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 coordinates as (lat1, lon1, lat2, lon2) numeric arguments or
 *     EPSG:4326 [lng, lat] coordinate tuples.
 *   Output:
 *     Unrounded great-circle distance in meters or kilometers.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to consolidate ten duplicated Haversine
 *     implementations across nine production modules.
 *
 * AI AGENT NOTES:
 *   - Keep this file strictly free of Node-only APIs and runtime imports.
 *   - Always return unrounded values; callers that require integer meters
 *     apply Math.round at their boundary.
 * ============================================================
 */

/** Mean Earth radius in meters, matching `@turf/distance` (IUGG / WGS84 mean radius). */
export const EARTH_RADIUS_METERS = 6371008.8;

const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes the unrounded great-circle Haversine distance in meters between
 * two WGS84 points given in `(lat1, lon1, lat2, lon2)` order.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const lat1Rad = lat1 * DEG_TO_RAD;
  const lat2Rad = lat2 * DEG_TO_RAD;

  const sinHalfDLat = Math.sin(dLat / 2);
  const sinHalfDLon = Math.sin(dLon / 2);
  const h =
    sinHalfDLat * sinHalfDLat +
    Math.cos(lat1Rad) * Math.cos(lat2Rad) * sinHalfDLon * sinHalfDLon;
  const clampedH = Math.min(1, Math.max(0, h));

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(clampedH), Math.sqrt(1 - clampedH));
}

/**
 * Computes the unrounded great-circle Haversine distance in kilometers between
 * two WGS84 points given in `(lat1, lon1, lat2, lon2)` order.
 */
export function haversineKilometers(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  return haversineMeters(lat1, lon1, lat2, lon2) / 1000;
}

/**
 * Computes the unrounded great-circle Haversine distance in kilometers between
 * two EPSG:4326 `[lng, lat]` coordinate tuples.
 */
export function haversineKilometersLngLat(
  from: readonly [number, number],
  to: readonly [number, number],
): number {
  return haversineKilometers(from[1], from[0], to[1], to[0]);
}
