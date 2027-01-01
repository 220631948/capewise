/**
 * ============================================================
 * FILE: src/agent-core/planner/spatialValidation.ts
 * PURPOSE:
 *   Zero-dependency EPSG:4326 coordinate and bounding-box validation helpers
 *   shared across DAG validation, execution loop guards, and spatial tools.
 *
 * RESPONSIBILITIES:
 *   - Reject non-finite, out-of-range, and Null-Island [0, 0] coordinates.
 *   - Reject malformed, inverted, out-of-range, and Null-Island bounding boxes.
 *
 * ARCHITECTURE ROLE:
 *   Leaf validation module intentionally free of tool-registry imports so both
 *   planner modules (dagValidator) and tool modules (stacSentinelNdvi) can
 *   import validateBbox without creating a circular ESM dependency.
 *
 * KEY ELEMENTS:
 *   - validateCoordinates(lng: number, lat: number): string | null
 *   - validateBbox(bbox: unknown): string | null
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript runtime guards)
 *
 * DATA FLOW:
 *   Input: Raw coordinate pair or bbox array.
 *   Output: Descriptive validation error string, or null when valid.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted from dagValidator.ts to break the circular import
 *     chain registry -> stacSentinelNdvi -> dagValidator -> registry.
 *   - 2026-12-31: Added corridor LineString and half-width validation helpers
 *     with EPSG:4326 bounds, Null-Island [0, 0] rejection, and vertex count cap.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free; never import registry or tool modules.
 * ============================================================
 */

export const MAX_CORRIDOR_VERTICES = 500;
export const MAX_CORRIDOR_HALF_WIDTH_METERS = 5_000;

export function validateCoordinates(lng: number, lat: number): string | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return 'Coordinates must be finite numbers';
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return `Coordinates [${lng}, ${lat}] exceed EPSG:4326 range [-180..180, -90..90]`;
  }
  if (Math.abs(lng) < 1e-7 && Math.abs(lat) < 1e-7) {
    return 'Null-Island coordinates [0,0] are rejected by spatial guardrail';
  }
  return null;
}

export function validateBbox(bbox: unknown): string | null {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    return 'Bounding box must be a 4-element array [minLng, minLat, maxLng, maxLat]';
  }
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    typeof minLng !== 'number' ||
    typeof minLat !== 'number' ||
    typeof maxLng !== 'number' ||
    typeof maxLat !== 'number' ||
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return 'Bounding box coordinates must be finite numbers';
  }
  if (minLng < -180 || minLng > 180 || maxLng < -180 || maxLng > 180) {
    return `Bounding box longitude [${minLng}, ${maxLng}] exceeds EPSG:4326 range [-180..180]`;
  }
  if (minLat < -90 || minLat > 90 || maxLat < -90 || maxLat > 90) {
    return `Bounding box latitude [${minLat}, ${maxLat}] exceeds EPSG:4326 range [-90..90]`;
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return `Bounding box [${minLng}, ${minLat}, ${maxLng}, ${maxLat}] must satisfy minLng < maxLng and minLat < maxLat`;
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01) {
    return 'Null-Island bounding box center near [0,0] is rejected by spatial guardrail';
  }
  return null;
}

export interface ParsedCorridorInput {
  corridorCoordinates?: [number, number][];
  corridorLineString?: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  corridorHalfWidthMeters?: number;
  error?: string;
}

export function validateCorridorCoordinates(
  raw: unknown
): { coordinates?: [number, number][]; error?: string } {
  if (!Array.isArray(raw) || raw.length < 2) {
    return {
      error: 'Corridor geometry requires a WGS84 LineString with at least 2 [lng, lat] vertices',
    };
  }
  if (raw.length > MAX_CORRIDOR_VERTICES) {
    return {
      error: `Corridor geometry exceeds maximum of ${MAX_CORRIDOR_VERTICES} vertices`,
    };
  }
  const parsed: [number, number][] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const pt = raw[i];
    if (!Array.isArray(pt) || pt.length !== 2) {
      return { error: `Corridor vertex #${i + 1} must be a [lng, lat] tuple` };
    }
    const lng = pt[0];
    const lat = pt[1];
    if (typeof lng !== 'number' || typeof lat !== 'number') {
      return { error: `Corridor vertex #${i + 1} must contain numeric [lng, lat] values` };
    }
    const coordErr = validateCoordinates(lng, lat);
    if (coordErr) {
      return { error: `Corridor vertex #${i + 1}: ${coordErr}` };
    }
    parsed.push([lng, lat]);
  }
  return { coordinates: parsed };
}

export function parseCorridorInput(body: Record<string, unknown>): ParsedCorridorInput {
  const hasCoords = body.corridorCoordinates !== undefined && body.corridorCoordinates !== null;
  const hasLineString = body.corridorLineString !== undefined && body.corridorLineString !== null;
  const hasHalfWidth =
    body.corridorHalfWidthMeters !== undefined && body.corridorHalfWidthMeters !== null;

  let rawCoords: unknown;
  if (hasCoords) {
    rawCoords = body.corridorCoordinates;
  } else if (hasLineString) {
    const ls = body.corridorLineString as Record<string, unknown>;
    if (!ls || typeof ls !== 'object' || ls.type !== 'LineString' || !Array.isArray(ls.coordinates)) {
      return {
        error: 'corridorLineString must be a GeoJSON LineString with a coordinates array',
      };
    }
    rawCoords = ls.coordinates;
  }

  let validatedCoords: [number, number][] | undefined;
  if (hasCoords || hasLineString) {
    const coordResult = validateCorridorCoordinates(rawCoords);
    if (coordResult.error) {
      return { error: coordResult.error };
    }
    validatedCoords = coordResult.coordinates;
  }

  let validatedHalfWidth: number | undefined;
  if (hasHalfWidth) {
    const hw = body.corridorHalfWidthMeters;
    if (
      typeof hw !== 'number' ||
      !Number.isFinite(hw) ||
      hw <= 0 ||
      hw > MAX_CORRIDOR_HALF_WIDTH_METERS
    ) {
      return {
        error: `corridorHalfWidthMeters must be a positive finite number up to ${MAX_CORRIDOR_HALF_WIDTH_METERS}m`,
      };
    }
    validatedHalfWidth = hw;
  }

  return {
    ...(validatedCoords
      ? {
          corridorCoordinates: validatedCoords,
          corridorLineString: {
            type: 'LineString' as const,
            coordinates: validatedCoords,
          },
        }
      : {}),
    ...(validatedHalfWidth !== undefined
      ? { corridorHalfWidthMeters: validatedHalfWidth }
      : {}),
  };
}
