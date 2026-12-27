/**
 * ============================================================
 * FILE: src/server/http/parseContextCoordinates.ts
 * PURPOSE:
 *   Shared Express HTTP coordinate parsing and validation helpers for
 *   the /api/context/* route family and /api/context/property-dossier.
 *   Centralizes query-string and JSON-tuple coordinate coercion while
 *   delegating WGS84 bounds and Null-Island checks to coordinateGuards.ts.
 *
 * RESPONSIBILITIES:
 *   - parseQueryLngLat(): parse GET query lat/lon via parseFloat, enforce
 *     EPSG:4326 bounds and NULL_ISLAND_EPSILON_1E3 with caller messages.
 *   - parseBodyCoordinateTuple(): validate POST [lon, lat] JSON tuples via
 *     Number(...) coercion, finite check, Null-Island check, and WGS84 bounds.
 *
 * ARCHITECTURE ROLE:
 *   Server-side HTTP adapter sitting between Express handlers
 *   (src/server/routes/contextRoutes.ts, server.ts) and the zero-dependency
 *   shared utility src/utils/coordinateGuards.ts.
 *
 * KEY ELEMENTS:
 *   - ParsedCoordinatesResult
 *   - ParseQueryLngLatMessages, parseQueryLngLat
 *   - ParseBodyCoordinateTupleMessages, parseBodyCoordinateTuple
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards.ts (isWithinWgs84Bounds, isNullIsland, NULL_ISLAND_EPSILON_1E3)
 *
 * DATA FLOW:
 *   Input: Raw Express req.query object or req.body.coordinates payload.
 *   Output: Discriminated union { ok: true, lon, lat } | { ok: false, error }.
 *
 * CHANGE NOTES:
 *   - Preserves parseFloat coercion for GET query params and Number(...)
 *     coercion for POST tuple bodies so edge inputs like empty strings
 *     maintain exact historical HTTP 400 behavior.
 *   - Keeps exact SpatialBoundaryFailure and SpatialThresholdFailure strings.
 *
 * AI AGENT NOTES:
 *   - Never duplicate numeric bounds (-180/180, -90/90) or 0.001 threshold
 *     literals here; always delegate to src/utils/coordinateGuards.ts.
 * ============================================================
 */

import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_1E3,
} from '../../utils/coordinateGuards.ts';

export type ParsedCoordinatesResult =
  | { ok: true; lon: number; lat: number }
  | { ok: false; error: string };

export interface ParseQueryLngLatMessages {
  invalidBounds: string;
  nullIsland: string;
}

export interface ParseBodyCoordinateTupleMessages {
  invalidTuple?: string;
  nonFinite?: string;
  nullIsland?: string;
  outOfBounds?: (lon: number, lat: number) => string;
}

const DEFAULT_BODY_COORDINATE_MESSAGES: Required<ParseBodyCoordinateTupleMessages> = {
  invalidTuple: 'Invalid coordinates. Expected [longitude, latitude] array in EPSG:4326 format.',
  nonFinite: 'SpatialBoundaryFailure: Coordinates must be valid finite numbers.',
  nullIsland: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
  outOfBounds: (lon, lat) =>
    `SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] exceed valid geographic bounds.`,
};

/**
 * Parses `lat` and `lon` from an Express query object using `parseFloat`,
 * validates EPSG:4326 WGS84 bounds and Null-Island tolerance (`1e-3`), and
 * returns a discriminated result with caller-configured error strings.
 */
export function parseQueryLngLat(
  query: { lat?: unknown; lon?: unknown } | undefined | null,
  messages: ParseQueryLngLatMessages,
): ParsedCoordinatesResult {
  const lat = parseFloat(query?.lat as string);
  const lon = parseFloat(query?.lon as string);

  if (!isWithinWgs84Bounds(lon, lat)) {
    return { ok: false, error: messages.invalidBounds };
  }

  if (isNullIsland(lon, lat, NULL_ISLAND_EPSILON_1E3)) {
    return { ok: false, error: messages.nullIsland };
  }

  return { ok: true, lon, lat };
}

/**
 * Validates a two-element `[longitude, latitude]` JSON body tuple using
 * `Number(...)` coercion, finite checks, Null-Island (`1e-3`) rejection,
 * and EPSG:4326 WGS84 bounds checks.
 */
export function parseBodyCoordinateTuple(
  coordinates: unknown,
  messages?: ParseBodyCoordinateTupleMessages,
): ParsedCoordinatesResult {
  const invalidTuple = messages?.invalidTuple ?? DEFAULT_BODY_COORDINATE_MESSAGES.invalidTuple;
  const nonFinite = messages?.nonFinite ?? DEFAULT_BODY_COORDINATE_MESSAGES.nonFinite;
  const nullIsland = messages?.nullIsland ?? DEFAULT_BODY_COORDINATE_MESSAGES.nullIsland;
  const outOfBounds = messages?.outOfBounds ?? DEFAULT_BODY_COORDINATE_MESSAGES.outOfBounds;

  if (!coordinates || !Array.isArray(coordinates) || coordinates.length !== 2) {
    return { ok: false, error: invalidTuple };
  }

  const numLon = Number(coordinates[0]);
  const numLat = Number(coordinates[1]);

  if (!Number.isFinite(numLon) || !Number.isFinite(numLat)) {
    return { ok: false, error: nonFinite };
  }

  if (isNullIsland(numLon, numLat, NULL_ISLAND_EPSILON_1E3)) {
    return { ok: false, error: nullIsland };
  }

  if (!isWithinWgs84Bounds(numLon, numLat)) {
    return { ok: false, error: outOfBounds(numLon, numLat) };
  }

  return { ok: true, lon: numLon, lat: numLat };
}
