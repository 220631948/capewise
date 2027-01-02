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
 *   - Export canonical longitude/latitude object key lists shared across planner
 *     step contracts and MCP schema validation.
 *   - Validate GeoJSON Features and Geometries (non-null geometry, supported
 *     types, closed linear rings >= 4 positions, finite EPSG:4326 vertices,
 *     Null-Island rejection, and deterministic vertex/work budgets) while
 *     computing axis-aligned bounding boxes in a single pass.
 *
 * ARCHITECTURE ROLE:
 *   Leaf validation module intentionally free of tool-registry imports so both
 *   planner modules (dagValidator, stepContract), MCP validation, and tool
 *   modules (stacSentinelNdvi, spatialIntersection) can import shared spatial
 *   guardrails without creating a circular ESM dependency.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_LON_KEYS, CANONICAL_LAT_KEYS
 *   - SUPPORTED_GEOJSON_GEOMETRY_TYPES
 *   - MAX_GEOMETRY_VERTICES, MAX_TOTAL_SPATIAL_VERTICES, MAX_INTERSECTION_VERTEX_WORK
 *   - validateCoordinates(lng: number, lat: number): string | null
 *   - validateBbox(bbox: unknown): string | null
 *   - bboxesOverlap(a, b): boolean
 *   - validateGeoJsonGeometry(geometry, options): GeoJsonGeometryValidationResult
 *   - validateGeoJsonFeature(feature, options): GeoJsonGeometryValidationResult
 *   - checkIntersectionVertexWorkBudget(bufferVertices, parcelVertices, maxWork?): string | null
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards (zero-dependency EPSG:4326 & Null-Island guards)
 *
 * DATA FLOW:
 *   Input: Raw coordinate pair, bbox array, or GeoJSON Feature/Geometry payload.
 *   Output: Descriptive validation error string (or null), or structured
 *           GeoJsonGeometryValidationResult with vertexCount and bbox.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted from dagValidator.ts to break the circular import
 *     chain registry -> stacSentinelNdvi -> dagValidator -> registry.
 *   - 2026-12-31: Added corridor LineString and half-width validation helpers
 *     with EPSG:4326 bounds, Null-Island [0, 0] rejection, and vertex count cap.
 *   - 2027-01-01: Added canonical lon/lat key constants, shared GeoJSON Feature
 *     and Geometry validator backed by coordinateGuards, AABB overlap helper,
 *     and deterministic vertex/work budget caps.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of registry, tool, Express, and framework imports.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  isNullIsland,
  isWithinWgs84Bounds,
  type NullIslandTolerance,
} from '../../utils/coordinateGuards';

export const CANONICAL_LON_KEYS = ['lon', 'lng', 'longitude'] as const;
export const CANONICAL_LAT_KEYS = ['lat', 'latitude'] as const;

export const SUPPORTED_GEOJSON_GEOMETRY_TYPES = [
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
] as const;

export type SupportedGeoJsonGeometryType =
  (typeof SUPPORTED_GEOJSON_GEOMETRY_TYPES)[number];

const SUPPORTED_GEOJSON_GEOMETRY_TYPE_SET: ReadonlySet<string> = new Set<string>(
  SUPPORTED_GEOJSON_GEOMETRY_TYPES
);

export const MAX_CORRIDOR_VERTICES = 500;
export const MAX_CORRIDOR_HALF_WIDTH_METERS = 5_000;
export const MAX_GEOMETRY_VERTICES = 2_000;
export const MAX_TOTAL_SPATIAL_VERTICES = 25_000;
export const MAX_INTERSECTION_VERTEX_WORK = 2_000_000;

export type SpatialBbox = [number, number, number, number];

export interface GeoJsonGeometryValidationOptions {
  label?: string;
  allowedTypes?: readonly SupportedGeoJsonGeometryType[];
  maxVertices?: number;
  remainingVertexBudget?: number;
  totalVertexCap?: number;
  nullIslandTolerance?: NullIslandTolerance;
  onVertex?: (lng: number, lat: number) => void;
}

export interface GeoJsonGeometryValidationResult {
  valid: boolean;
  vertexCount: number;
  bbox: SpatialBbox | null;
  error: string | null;
}

export function isSupportedGeoJsonGeometryType(
  value: unknown
): value is SupportedGeoJsonGeometryType {
  return typeof value === 'string' && SUPPORTED_GEOJSON_GEOMETRY_TYPE_SET.has(value);
}

export function bboxesOverlap(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number]
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function checkIntersectionVertexWorkBudget(
  bufferVertices: number,
  parcelVertices: number,
  maxWork: number = MAX_INTERSECTION_VERTEX_WORK
): string | null {
  const work = bufferVertices * parcelVertices;
  if (work > maxWork) {
    return `Spatial intersection vertex work budget exceeded (${bufferVertices} buffer vertices x ${parcelVertices} parcel vertices = ${work} > ${maxWork})`;
  }
  return null;
}

export function validateGeoJsonGeometry(
  geometry: unknown,
  options: GeoJsonGeometryValidationOptions = {}
): GeoJsonGeometryValidationResult {
  const label = options.label ?? 'geometry';
  const allowedTypes = options.allowedTypes;
  const maxVertices = options.maxVertices ?? MAX_GEOMETRY_VERTICES;
  const remainingVertexBudget = options.remainingVertexBudget;
  const totalVertexCap = options.totalVertexCap ?? MAX_TOTAL_SPATIAL_VERTICES;
  const tolerance = options.nullIslandTolerance ?? NULL_ISLAND_EPSILON_1E4;
  const onVertex = options.onVertex;

  const expectedTypesText =
    allowedTypes && allowedTypes.length > 0
      ? allowedTypes.join(' or ')
      : SUPPORTED_GEOJSON_GEOMETRY_TYPES.join(', ');

  if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error: `${label} must be a non-null GeoJSON ${allowedTypes ? expectedTypesText : ''} geometry`.replace(
        /\s+/g,
        ' '
      ),
    };
  }

  const record = geometry as Record<string, unknown>;
  const rawType = record.type;

  if (!isSupportedGeoJsonGeometryType(rawType)) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error:
        allowedTypes && allowedTypes.length > 0
          ? `${label} must be a GeoJSON ${expectedTypesText} geometry (received "${String(rawType)}")`
          : `${label} has unsupported GeoJSON geometry type "${String(rawType)}"`,
    };
  }

  if (allowedTypes && allowedTypes.length > 0 && !allowedTypes.includes(rawType)) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error: `${label} must be a GeoJSON ${expectedTypesText} geometry (received "${rawType}")`,
    };
  }

  const coordinates = record.coordinates;
  if (!Array.isArray(coordinates)) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error: `${label} (${rawType}) is missing a coordinates array`,
    };
  }

  let vertexCount = 0;
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  const validatePosition = (pos: unknown, posLabel: string): string | null => {
    if (!Array.isArray(pos) || pos.length < 2 || pos.length > 3) {
      return `${posLabel} must be a [lng, lat] position tuple`;
    }
    const lng = pos[0];
    const lat = pos[1];
    if (
      typeof lng !== 'number' ||
      typeof lat !== 'number' ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    ) {
      return `${posLabel} must contain finite numeric [lng, lat] coordinates`;
    }
    if (pos.length === 3 && (typeof pos[2] !== 'number' || !Number.isFinite(pos[2]))) {
      return `${posLabel} altitude must be a finite number`;
    }
    if (!isWithinWgs84Bounds(lng, lat)) {
      return `${posLabel} [${lng}, ${lat}] exceeds EPSG:4326 range [-180..180, -90..90]`;
    }
    if (isNullIsland(lng, lat, tolerance)) {
      return `${posLabel}: Null-Island coordinates [${lng}, ${lat}] are rejected by spatial guardrail`;
    }

    vertexCount += 1;
    if (vertexCount > maxVertices) {
      return `${label} exceeds maximum of ${maxVertices} vertices per geometry`;
    }
    if (remainingVertexBudget !== undefined && vertexCount > remainingVertexBudget) {
      return `${label} exceeds total spatial vertex cap of ${totalVertexCap} vertices`;
    }

    if (onVertex) {
      onVertex(lng, lat);
    }

    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;

    return null;
  };

  const validateLinearRing = (ring: unknown, ringLabel: string): string | null => {
    if (!Array.isArray(ring) || ring.length < 4) {
      return `${ringLabel} must be a closed linear ring with at least 4 positions`;
    }
    for (let i = 0; i < ring.length; i += 1) {
      const err = validatePosition(ring[i], `${ringLabel}[${i}]`);
      if (err) return err;
    }
    const first = ring[0] as number[];
    const last = ring[ring.length - 1] as number[];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      return `${ringLabel} must be closed (first and last positions must match)`;
    }
    return null;
  };

  let err: string | null = null;
  switch (rawType) {
    case 'Point': {
      err = validatePosition(coordinates, `${label}.coordinates`);
      break;
    }
    case 'MultiPoint': {
      if (coordinates.length === 0) {
        err = `${label} (MultiPoint) must contain at least 1 position`;
        break;
      }
      for (let i = 0; i < coordinates.length; i += 1) {
        err = validatePosition(coordinates[i], `${label}.coordinates[${i}]`);
        if (err) break;
      }
      break;
    }
    case 'LineString': {
      if (coordinates.length < 2) {
        err = `${label} (LineString) must contain at least 2 positions`;
        break;
      }
      for (let i = 0; i < coordinates.length; i += 1) {
        err = validatePosition(coordinates[i], `${label}.coordinates[${i}]`);
        if (err) break;
      }
      break;
    }
    case 'MultiLineString': {
      if (coordinates.length === 0) {
        err = `${label} (MultiLineString) must contain at least 1 line`;
        break;
      }
      for (let lineIdx = 0; lineIdx < coordinates.length; lineIdx += 1) {
        const line = coordinates[lineIdx];
        if (!Array.isArray(line) || line.length < 2) {
          err = `${label}.coordinates[${lineIdx}] must contain at least 2 positions`;
          break;
        }
        for (let i = 0; i < line.length; i += 1) {
          err = validatePosition(line[i], `${label}.coordinates[${lineIdx}][${i}]`);
          if (err) break;
        }
        if (err) break;
      }
      break;
    }
    case 'Polygon': {
      if (coordinates.length === 0) {
        err =
          allowedTypes && allowedTypes.length > 0
            ? `${label} must be a GeoJSON ${expectedTypesText} geometry with at least 1 linear ring`
            : `${label} (Polygon) must contain at least 1 linear ring`;
        break;
      }
      for (let ringIdx = 0; ringIdx < coordinates.length; ringIdx += 1) {
        err = validateLinearRing(coordinates[ringIdx], `${label}.coordinates[${ringIdx}]`);
        if (err) break;
      }
      break;
    }
    case 'MultiPolygon': {
      if (coordinates.length === 0) {
        err =
          allowedTypes && allowedTypes.length > 0
            ? `${label} must be a GeoJSON ${expectedTypesText} geometry with at least 1 polygon`
            : `${label} (MultiPolygon) must contain at least 1 polygon`;
        break;
      }
      for (let polyIdx = 0; polyIdx < coordinates.length; polyIdx += 1) {
        const poly = coordinates[polyIdx];
        if (!Array.isArray(poly) || poly.length === 0) {
          err = `${label}.coordinates[${polyIdx}] must contain at least 1 linear ring`;
          break;
        }
        for (let ringIdx = 0; ringIdx < poly.length; ringIdx += 1) {
          err = validateLinearRing(
            poly[ringIdx],
            `${label}.coordinates[${polyIdx}][${ringIdx}]`
          );
          if (err) break;
        }
        if (err) break;
      }
      break;
    }
  }

  if (err) {
    return {
      valid: false,
      vertexCount,
      bbox: null,
      error: err,
    };
  }

  return {
    valid: true,
    vertexCount,
    bbox: [minLng, minLat, maxLng, maxLat],
    error: null,
  };
}

export function validateGeoJsonFeature(
  feature: unknown,
  options: GeoJsonGeometryValidationOptions = {}
): GeoJsonGeometryValidationResult {
  const label = options.label ?? 'feature';
  const expectedTypesText =
    options.allowedTypes && options.allowedTypes.length > 0
      ? `a non-null ${options.allowedTypes.join(' or ')} geometry`
      : 'a non-null geometry';

  if (!feature || typeof feature !== 'object' || Array.isArray(feature)) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error: `${label} must be a GeoJSON Feature with ${expectedTypesText}`,
    };
  }

  const record = feature as Record<string, unknown>;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'geometry') ||
    record.geometry === null ||
    record.geometry === undefined
  ) {
    return {
      valid: false,
      vertexCount: 0,
      bbox: null,
      error: `${label} must be a GeoJSON Feature with ${expectedTypesText}`,
    };
  }

  return validateGeoJsonGeometry(record.geometry, options);
}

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
