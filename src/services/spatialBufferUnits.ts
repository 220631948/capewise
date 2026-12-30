/**
 * ============================================================
 * FILE: src/services/spatialBufferUnits.ts
 * PURPOSE:
 *   Lightweight, zero-Turf synchronous unit conversion and EPSG:4326
 *   coordinate/radius validation helpers extracted from spatialAnalysisBus.ts.
 *   Allows hooks like useParametricBuffer to validate inputs synchronously
 *   without pulling Turf geometry/query code into the eager MapPage bundle.
 *
 * RESPONSIBILITIES:
 *   - Define BufferUnit union and BUFFER_UNIT_TO_METERS lookup table
 *   - Convert distances via toMeters and fromMeters
 *   - Validate buffer radii via isValidBufferRadiusMeters (>0 && <50000m)
 *   - Validate EPSG:4326 coordinates via validateLngLat (Null-Island + WGS84 bounds)
 *
 * ARCHITECTURE ROLE:
 *   Pure synchronous helper module shared by useParametricBuffer and
 *   spatialAnalysisBus (which re-exports all symbols for backward compatibility).
 *
 * KEY ELEMENTS:
 *   - BufferUnit, BUFFER_UNIT_TO_METERS
 *   - toMeters, fromMeters
 *   - isValidBufferRadiusMeters, validateLngLat
 *
 * DEPENDENCIES:
 *   - @/types/domain (LngLatTuple type only)
 *   - @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: Distance numbers, BufferUnit strings, EPSG:4326 [lng, lat] tuples
 *   Output: Converted numeric values or { valid, reason? } validation results
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted verbatim from src/services/spatialAnalysisBus.ts
 *     so synchronous form validation stays free of Turf dependencies.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* or SpatialComputationService here.
 *   - Coordinates are always EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import type { LngLatTuple } from '@/types/domain';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
  isWithinWgs84Bounds,
  isValidLngLat as isValidLngLatGuard,
} from '@/utils/coordinateGuards';

export type BufferUnit = 'meters' | 'kilometers' | 'feet' | 'miles';

export const BUFFER_UNIT_TO_METERS: Record<BufferUnit, number> = {
  meters: 1,
  kilometers: 1000,
  feet: 0.3048,
  miles: 1609.344,
};

export function toMeters(value: number, unit: BufferUnit): number {
  return value * BUFFER_UNIT_TO_METERS[unit];
}

export function fromMeters(meters: number, unit: BufferUnit): number {
  return meters / BUFFER_UNIT_TO_METERS[unit];
}

export function isValidBufferRadiusMeters(radiusMeters: number): { valid: boolean; reason?: string } {
  if (!Number.isFinite(radiusMeters)) return { valid: false, reason: 'Radius must be a finite number.' };
  if (radiusMeters <= 0) return { valid: false, reason: 'Radius must be greater than 0.' };
  if (radiusMeters >= 50000) return { valid: false, reason: 'Radius must be less than 50,000 m (50 km).' };
  return { valid: true };
}

export function validateLngLat(coords: LngLatTuple): { valid: boolean; reason?: string } {
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number' || Number.isNaN(lng) || Number.isNaN(lat)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] contains NaN.` };
  }
  if (isNullIslandGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return { valid: false, reason: 'Null Island [0, 0] rejected: not a valid coordinate.' };
  }
  if (!isWithinWgs84Bounds(lng, lat)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] violates lng[-180,180] lat[-90,90].` };
  }
  if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] failed domain validation.` };
  }
  return { valid: true };
}
