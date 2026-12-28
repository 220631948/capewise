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
 *   - Provide a configurable assertion helper preserving caller error contracts.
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
 *   - AssertValidLngLatOptions, AssertValidLngLatMessages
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
 *     or thrown Error instances with caller-configured messages.
 *
 * CHANGE NOTES:
 *   - tolerance <= 0 uses exact equality (lng === 0 && lat === 0); positive
 *     tolerances use strict inequality (Math.abs(lng) < tolerance &&
 *     Math.abs(lat) < tolerance).
 *   - isWithinWgs84Bounds intentionally allows [0, 0] so callers that
 *     separate range checks from Null-Island guards preserve their contract.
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

export interface AssertValidWgs84BboxOptions {
  /** Explicit Null-Island tolerance (use a NULL_ISLAND_EPSILON_* constant). */
  tolerance: NullIslandTolerance;
  messages?: {
    nonFinite?: () => string;
    outOfBounds?: () => string;
    nullIsland?: () => string;
  };
}

/**
 * Validates a WGS84 bounding box `[minLng, minLat, maxLng, maxLat]`, rejecting
 * non-finite values, out-of-range bounds, inverted bounds, and Null-Island boxes.
 */
export function assertValidWgs84Bbox(
  bbox: readonly [number, number, number, number],
  options: AssertValidWgs84BboxOptions,
): asserts bbox is [number, number, number, number] {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    throw new Error(
      options.messages?.nonFinite?.() ??
        'SpatialBoundaryFailure: Bounding box coordinates must be finite numbers.',
    );
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) ||
    isNullIsland(centerLng, centerLat, options.tolerance)
  ) {
    throw new Error(
      options.messages?.nullIsland?.() ??
        'SpatialThresholdFailure: Null-Island [0,0] bounding box strictly rejected.',
    );
  }

  if (
    !isWithinWgs84Bounds(minLng, minLat) ||
    !isWithinWgs84Bounds(maxLng, maxLat) ||
    minLng > maxLng ||
    minLat > maxLat
  ) {
    throw new Error(
      options.messages?.outOfBounds?.() ??
        'SpatialBoundaryFailure: Bounding box coordinates out of valid WGS84 range.',
    );
  }
}

export interface GeoJsonFeatureLike {
  type: 'Feature';
  geometry: {
    type: string;
    coordinates?: unknown;
    geometries?: Array<{ type: string; coordinates?: unknown; geometries?: unknown[] }>;
  } | null;
  properties?: Record<string, unknown> | null;
  id?: string | number;
}

export interface GeoJsonFeatureCollectionLike<F extends GeoJsonFeatureLike = GeoJsonFeatureLike> {
  type: 'FeatureCollection';
  features: F[];
}

export interface GeoJsonGeometryValidationResult<F extends GeoJsonFeatureLike = GeoJsonFeatureLike> {
  valid: boolean;
  error?: string;
  featureCount?: number;
  rejectedNullIslandCount?: number;
  bbox?: [number, number, number, number];
  normalizedCollection?: GeoJsonFeatureCollectionLike<F>;
}

/**
 * Validates and normalizes a raw GeoJSON Feature or FeatureCollection against
 * EPSG:4326 bounds and Null-Island [0,0] guards. Any feature containing a
 * Null-Island coordinate is excluded from `normalizedCollection.features`; if
 * all features are rejected on Null Island, returns `{ valid: false }`.
 */
export function validateGeoJsonCollection<F extends GeoJsonFeatureLike = GeoJsonFeatureLike>(
  rawInput: unknown,
  tolerance: NullIslandTolerance = NULL_ISLAND_EPSILON_1E4,
): GeoJsonGeometryValidationResult<F> {
  if (!rawInput || typeof rawInput !== 'object') {
    return { valid: false, error: 'Input must be a valid JSON object' };
  }

  const obj = rawInput as Record<string, unknown>;
  let features: F[];

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    features = obj.features as F[];
  } else if (obj.type === 'Feature' && obj.geometry) {
    features = [obj as unknown as F];
  } else {
    return {
      valid: false,
      error: "JSON is not a GeoJSON FeatureCollection or Feature (type must be 'FeatureCollection')",
    };
  }

  if (features.length === 0) {
    return {
      valid: true,
      featureCount: 0,
      rejectedNullIslandCount: 0,
      normalizedCollection: {
        type: 'FeatureCollection',
        features: [],
      },
    };
  }

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let nullIslandFeatureCount = 0;
  const sanitizedFeatures: F[] = [];

  const inspectCoordinateTree = (
    coords: unknown,
    featureBounds: { minLng: number; minLat: number; maxLng: number; maxLat: number; hasNullIsland: boolean },
  ): void => {
    if (
      Array.isArray(coords) &&
      coords.length >= 2 &&
      typeof coords[0] === 'number' &&
      typeof coords[1] === 'number'
    ) {
      const lng = coords[0];
      const lat = coords[1];

      if (!Number.isFinite(lng) || !Number.isFinite(lat) || !isWithinWgs84Bounds(lng, lat)) {
        throw new Error(`Coordinates out of EPSG:4326 bounds: [${lng}, ${lat}]`);
      }

      if (isNullIsland(lng, lat, tolerance)) {
        featureBounds.hasNullIsland = true;
        return;
      }

      if (lng < featureBounds.minLng) featureBounds.minLng = lng;
      if (lat < featureBounds.minLat) featureBounds.minLat = lat;
      if (lng > featureBounds.maxLng) featureBounds.maxLng = lng;
      if (lat > featureBounds.maxLat) featureBounds.maxLat = lat;
      return;
    }

    if (Array.isArray(coords)) {
      for (const item of coords) {
        inspectCoordinateTree(item, featureBounds);
      }
    }
  };

  const inspectGeometry = (
    geometry: GeoJsonFeatureLike['geometry'],
    featureBounds: { minLng: number; minLat: number; maxLng: number; maxLat: number; hasNullIsland: boolean },
  ): void => {
    if (!geometry) return;
    if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
      for (const sub of geometry.geometries) {
        inspectGeometry(sub as GeoJsonFeatureLike['geometry'], featureBounds);
      }
      return;
    }
    inspectCoordinateTree(geometry.coordinates, featureBounds);
  };

  for (const feature of features) {
    if (!feature || !feature.geometry) continue;
    const featureBounds = {
      minLng: Infinity,
      minLat: Infinity,
      maxLng: -Infinity,
      maxLat: -Infinity,
      hasNullIsland: false,
    };

    try {
      inspectGeometry(feature.geometry, featureBounds);
    } catch (err: unknown) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : 'Invalid coordinate structure in GeoJSON',
      };
    }

    if (featureBounds.hasNullIsland) {
      nullIslandFeatureCount++;
      continue;
    }

    if (Number.isFinite(featureBounds.minLng) && Number.isFinite(featureBounds.minLat)) {
      if (featureBounds.minLng < minLng) minLng = featureBounds.minLng;
      if (featureBounds.minLat < minLat) minLat = featureBounds.minLat;
      if (featureBounds.maxLng > maxLng) maxLng = featureBounds.maxLng;
      if (featureBounds.maxLat > maxLat) maxLat = featureBounds.maxLat;
    }

    sanitizedFeatures.push(feature);
  }

  if (nullIslandFeatureCount > 0 && sanitizedFeatures.length === 0) {
    return {
      valid: false,
      rejectedNullIslandCount: nullIslandFeatureCount,
      error: 'Geospatial rejection: All features center on Null-Island [0,0]',
    };
  }

  const bbox: [number, number, number, number] =
    Number.isFinite(minLng) && Number.isFinite(minLat)
      ? [minLng, minLat, maxLng, maxLat]
      : [18.3, -34.4, 19.0, -33.5];

  return {
    valid: true,
    featureCount: sanitizedFeatures.length,
    rejectedNullIslandCount: nullIslandFeatureCount,
    bbox,
    normalizedCollection: {
      type: 'FeatureCollection',
      features: sanitizedFeatures,
    },
  };
}
