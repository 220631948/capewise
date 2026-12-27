/**
 * ============================================================
 * FILE: src/utils/coordinateGuards.ts
 * PURPOSE:
 *   Canonical, zero-dependency EPSG:4326 [longitude, latitude]
 *   coordinate bounds and Null-Island validation utility for CapeWise.
 *   Centralizes all coordinate guards with explicit named tolerance
 *   constants so callers cannot silently drift across thresholds.
 *
 * RESPONSIBILITIES:
 *   - Export named Null-Island tolerance constants (exact 0, 1e-4, 1e-3).
 *   - Validate finite longitude [-180, 180] and latitude [-90, 90] bounds.
 *   - Detect Null-Island coordinates at a caller-specified tolerance.
 *   - Extract and validate [lng, lat] tuples from tuple or { lng, lat } inputs.
 *   - Provide non-throwing validation/parsing helpers and a throwing assertion helper
 *     preserving caller error contracts.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility imported by src/types/, src/server/, src/services/,
 *   src/agent-core/tools/, src/workers/, src/utils/, and src/components/.
 *   Zero runtime dependencies and no Node-only APIs so Vite browser, worker,
 *   Node Express, and agent-core bundles stay clean.
 *
 * KEY ELEMENTS:
 *   - NULL_ISLAND_EPSILON_EXACT, NULL_ISLAND_EPSILON_1E4, NULL_ISLAND_EPSILON_1E3
 *   - isValidLongitude, isValidLatitude, isWithinWgs84Bounds
 *   - isNullIsland, isValidLngLat, extractValidLngLat, assertValidLngLat
 *   - validateLngLat, parseLngLatTuple
 *   - AssertValidLngLatOptions, AssertValidLngLatMessages, ValidateLngLatOptions
 *   - CoordinateValidationFailureReason, CoordinateValidationResult
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ES2022)
 *
 * DATA FLOW:
 *   Input:
 *     Raw coordinate pairs, unknown tuple/{ lng, lat } payloads, and an
 *     explicit Null-Island tolerance value.
 *   Output:
 *     Boolean validity verdicts, normalized [lng, lat] tuples (or null),
 *     typed non-throwing validation results, or thrown Error instances
 *     with caller-configured messages.
 *
 * CHANGE NOTES:
 *   - tolerance <= 0 uses exact equality (lng === 0 && lat === 0); positive
 *     tolerances use strict inequality (Math.abs(lng) < tolerance &&
 *     Math.abs(lat) < tolerance).
 *   - isWithinWgs84Bounds intentionally allows [0, 0] so callers that
 *     separate range checks from Null-Island guards preserve their contract.
 *   - Added non-throwing validateLngLat and parseLngLatTuple helpers so HTTP
 *     route handlers and services share one canonical validation module.
 *
 * AI AGENT NOTES:
 *   - Keep this file strictly free of Node-only APIs (process, fs, path)
 *     and external runtime imports.
 *   - Always pass an explicit named tolerance constant at call sites.
 * ============================================================
 */

export const NULL_ISLAND_EPSILON_EXACT = 0;
export const NULL_ISLAND_EPSILON_1E4 = 1e-4;
export const NULL_ISLAND_EPSILON_1E3 = 1e-3;

export type NullIslandTolerance = number;

export interface AssertValidLngLatMessages {
  invalidTuple?: () => string;
  nonFinite?: (lng: number, lat: number) => string;
  outOfBounds?: (lng: number, lat: number) => string;
  nullIsland?: (lng: number, lat: number) => string;
}

export interface AssertValidLngLatOptions {
  /** Explicit Null-Island tolerance (use a NULL_ISLAND_EPSILON_* constant). */
  tolerance: NullIslandTolerance;
  /**
   * Validation check order:
   * - 'finite-bounds-null' (default): finite -> WGS84 bounds -> Null Island
   * - 'null-first': Null Island -> finite -> WGS84 bounds
   */
  order?: 'finite-bounds-null' | 'null-first';
  /** When true, rejects non-array or length !== 2 inputs before destructuring. */
  requireTuple?: boolean;
  /** Custom error message formatters to preserve caller-specific contracts. */
  messages?: AssertValidLngLatMessages;
}

export type CoordinateValidationFailureReason =
  | 'invalid-tuple'
  | 'non-finite'
  | 'out-of-bounds'
  | 'null-island';

export type CoordinateValidationResult =
  | { ok: true; coords: [number, number] }
  | { ok: false; reason: CoordinateValidationFailureReason; error: string };

export interface ValidateLngLatOptions {
  /** Explicit Null-Island tolerance (use a NULL_ISLAND_EPSILON_* constant). */
  tolerance: NullIslandTolerance;
  /**
   * Validation check order:
   * - 'finite-bounds-null' (default): finite -> WGS84 bounds -> Null Island
   * - 'null-first': Null Island -> finite -> WGS84 bounds
   */
  order?: 'finite-bounds-null' | 'null-first';
  /** Custom error message formatters to preserve caller-specific contracts. */
  messages?: AssertValidLngLatMessages;
}

/** True when `lng` is a finite number in [-180, 180]. */
export function isValidLongitude(lng: unknown): lng is number {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

/** True when `lat` is a finite number in [-90, 90]. */
export function isValidLatitude(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

/** True when `[lng, lat]` are finite numbers within EPSG:4326 bounds (does not reject [0, 0]). */
export function isWithinWgs84Bounds(lng: unknown, lat: unknown): boolean {
  return isValidLongitude(lng) && isValidLatitude(lat);
}

/**
 * True when `[lng, lat]` falls on Null Island within the given tolerance.
 * - `tolerance <= 0`: exact `[0, 0]` match (`lng === 0 && lat === 0`).
 * - `tolerance > 0`: strict epsilon box (`Math.abs(lng) < tolerance && Math.abs(lat) < tolerance`).
 */
export function isNullIsland(
  lng: number,
  lat: number,
  tolerance: NullIslandTolerance,
): boolean {
  if (tolerance <= 0) {
    return lng === 0 && lat === 0;
  }
  return Math.abs(lng) < tolerance && Math.abs(lat) < tolerance;
}

/**
 * True when `[lng, lat]` are finite numbers within EPSG:4326 bounds
 * and NOT on Null Island for the specified tolerance.
 */
export function isValidLngLat(
  lng: unknown,
  lat: unknown,
  tolerance: NullIslandTolerance,
): boolean {
  if (!isWithinWgs84Bounds(lng, lat)) return false;
  return !isNullIsland(lng as number, lat as number, tolerance);
}

/**
 * Extracts a validated EPSG:4326 `[lng, lat]` tuple from either a 2+ element
 * `[lng, lat]` array or a `{ lng, lat }` object. Returns `null` when the input
 * is malformed, non-finite, out of WGS84 bounds, or on Null Island.
 */
export function extractValidLngLat(
  input: unknown,
  tolerance: NullIslandTolerance,
): [number, number] | null {
  let lng: number | null = null;
  let lat: number | null = null;

  if (Array.isArray(input) && input.length >= 2) {
    lng = Number(input[0]);
    lat = Number(input[1]);
  } else if (
    typeof input === 'object' &&
    input !== null &&
    'lng' in input &&
    'lat' in input
  ) {
    lng = Number((input as { lng: unknown; lat: unknown }).lng);
    lat = Number((input as { lng: unknown; lat: unknown }).lat);
  }

  if (lng === null || lat === null || !isValidLngLat(lng, lat, tolerance)) {
    return null;
  }
  return [lng, lat];
}

/**
 * Asserts that `coords` is a valid EPSG:4326 `[lng, lat]` tuple outside
 * Null Island for `options.tolerance`, throwing an Error formatted via
 * `options.messages` on failure.
 */
export function assertValidLngLat(
  coords: readonly [number, number],
  options: AssertValidLngLatOptions,
): asserts coords is [number, number] {
  const { tolerance, order = 'finite-bounds-null', requireTuple = false, messages } = options;

  if (requireTuple && (!Array.isArray(coords) || coords.length !== 2)) {
    throw new Error(
      messages?.invalidTuple?.() ?? 'Coordinates must be a [longitude, latitude] tuple.',
    );
  }

  const [lng, lat] = coords;

  if (order === 'null-first') {
    if (isNullIsland(lng, lat, tolerance)) {
      throw new Error(
        messages?.nullIsland?.(lng, lat) ??
          'SpatialThresholdFailure: Null-Island [0,0] rejected.',
      );
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new Error(
        messages?.nonFinite?.(lng, lat) ??
          'Coordinates must be finite numeric values.',
      );
    }
    if (!isWithinWgs84Bounds(lng, lat)) {
      throw new Error(
        messages?.outOfBounds?.(lng, lat) ??
          `Coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
      );
    }
    return;
  }

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(
      messages?.nonFinite?.(lng, lat) ??
        'Coordinates must be finite numeric values.',
    );
  }
  if (!isWithinWgs84Bounds(lng, lat)) {
    throw new Error(
      messages?.outOfBounds?.(lng, lat) ??
        `Coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
    );
  }
  if (isNullIsland(lng, lat, tolerance)) {
    throw new Error(
      messages?.nullIsland?.(lng, lat) ??
        'SpatialThresholdFailure: Null-Island [0,0] rejected.',
    );
  }
}

/**
 * Pure, non-throwing validation of a numeric `(lng, lat)` pair against finite
 * checks, EPSG:4326 WGS84 bounds, and Null-Island tolerance.
 */
export function validateLngLat(
  lng: number,
  lat: number,
  options: ValidateLngLatOptions,
): CoordinateValidationResult {
  const { tolerance, order = 'finite-bounds-null', messages } = options;

  if (order === 'null-first') {
    if (isNullIsland(lng, lat, tolerance)) {
      return {
        ok: false,
        reason: 'null-island',
        error:
          messages?.nullIsland?.(lng, lat) ??
          'SpatialThresholdFailure: Null-Island [0,0] rejected.',
      };
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return {
        ok: false,
        reason: 'non-finite',
        error:
          messages?.nonFinite?.(lng, lat) ??
          'Coordinates must be finite numeric values.',
      };
    }
    if (!isWithinWgs84Bounds(lng, lat)) {
      return {
        ok: false,
        reason: 'out-of-bounds',
        error:
          messages?.outOfBounds?.(lng, lat) ??
          `Coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
      };
    }
    return { ok: true, coords: [lng, lat] };
  }

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return {
      ok: false,
      reason: 'non-finite',
      error:
        messages?.nonFinite?.(lng, lat) ??
        'Coordinates must be finite numeric values.',
    };
  }
  if (!isWithinWgs84Bounds(lng, lat)) {
    return {
      ok: false,
      reason: 'out-of-bounds',
      error:
        messages?.outOfBounds?.(lng, lat) ??
        `Coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
    };
  }
  if (isNullIsland(lng, lat, tolerance)) {
    return {
      ok: false,
      reason: 'null-island',
      error:
        messages?.nullIsland?.(lng, lat) ??
        'SpatialThresholdFailure: Null-Island [0,0] rejected.',
    };
  }

  return { ok: true, coords: [lng, lat] };
}

/**
 * Pure, non-throwing parser for an unknown request body tuple expected to be
 * a 2-element `[longitude, latitude]` array. Coerces elements with `Number(...)`
 * and validates finite bounds and Null-Island tolerance via `validateLngLat`.
 */
export function parseLngLatTuple(
  input: unknown,
  options: ValidateLngLatOptions,
): CoordinateValidationResult {
  if (!Array.isArray(input) || input.length !== 2) {
    return {
      ok: false,
      reason: 'invalid-tuple',
      error:
        options.messages?.invalidTuple?.() ??
        'Coordinates must be a [longitude, latitude] tuple.',
    };
  }

  const lng = Number(input[0]);
  const lat = Number(input[1]);
  return validateLngLat(lng, lat, options);
}
