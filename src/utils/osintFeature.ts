/**
 * ============================================================
 * FILE: src/utils/osintFeature.ts
 * PURPOSE:
 *   Framework-free spatial and provenance utilities for the standalone
 *   OSINT inspection drawer and location verification workflow.
 *
 * RESPONSIBILITIES:
 *   - Extract a validated EPSG:4326 [lng, lat] anchor point for any GeoJSON geometry
 *   - Resolve a stable string feature ID from properties.OBJECTID, properties.id, or feature.id
 *   - Safely parse `_osint` provenance JSON into structured metadata fields
 *   - Validate coordinate input strings using canonical coordinateGuards tolerances
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility consumed by OsintDrawer and OsintVerificationModal.
 *   Zero React, Firebase, MapLibre, or Node-only runtime dependencies so lazy
 *   chunk boundaries and Node unit tests stay clean.
 *
 * KEY ELEMENTS:
 *   - OsintProvenance, OsintCoordinateValidationResult
 *   - parseOsintProvenance, resolveOsintFeatureId
 *   - isPointGeometry, extractPointCoordinates
 *   - extractGeometryAnchor, extractFeatureAnchor
 *   - validateOsintCoordinateInputs
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards (isValidLatitude, isValidLongitude, isValidLngLat,
 *     extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON feature/geometry objects, raw `_osint` metadata, and user coordinate strings.
 *   Output:
 *     Validated [lng, lat] tuples, stable feature IDs, structured provenance, or validation errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to harden OsintDrawer and OsintVerificationModal against
 *     non-point geometries, missing feature IDs, malformed `_osint` JSON, and invalid coordinates.
 *
 * AI AGENT NOTES:
 *   - Keep all spatial tuples in EPSG:4326 [lng, lat] order and reject origin [0, 0]
 *     via NULL_ISLAND_EPSILON_1E4 from ./coordinateGuards.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
  isValidLatitude,
  isValidLngLat,
  isValidLongitude,
} from './coordinateGuards';

export interface OsintProvenance {
  sourceId?: string;
  sourceName?: string;
  sourceType?: string;
  sourceUrl?: string;
  fetchedAt?: string;
  verifiedAt?: string | null;
  recordId?: string;
  geometryType?: string;
  displayMode?: string;
  verificationStatus?: string;
  verificationNotes?: string;
}

export interface OsintCoordinateValidationResult {
  valid: boolean;
  coords: [number, number] | null;
  error: string | null;
}

type UnknownRecord = Record<string, unknown>;

function isPlainObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(record: UnknownRecord, key: string): string | undefined {
  const value = record[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Safely parses a raw `_osint` provenance JSON string or object into
 * structured provenance fields. Never throws on malformed input.
 */
export function parseOsintProvenance(raw: unknown): OsintProvenance | null {
  let candidate: unknown = raw;

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!isPlainObject(candidate)) {
    return null;
  }

  const provenance: OsintProvenance = {};

  const sourceId = readOptionalString(candidate, 'sourceId');
  const sourceName = readOptionalString(candidate, 'sourceName');
  const sourceType = readOptionalString(candidate, 'sourceType');
  const sourceUrl = readOptionalString(candidate, 'sourceUrl');
  const fetchedAt = readOptionalString(candidate, 'fetchedAt');
  const recordId = readOptionalString(candidate, 'recordId');
  const geometryType = readOptionalString(candidate, 'geometryType');
  const displayMode = readOptionalString(candidate, 'displayMode');
  const verificationStatus = readOptionalString(candidate, 'verificationStatus');
  const verificationNotes = readOptionalString(candidate, 'verificationNotes');

  if (sourceId !== undefined) provenance.sourceId = sourceId;
  if (sourceName !== undefined) provenance.sourceName = sourceName;
  if (sourceType !== undefined) provenance.sourceType = sourceType;
  if (sourceUrl !== undefined) provenance.sourceUrl = sourceUrl;
  if (fetchedAt !== undefined) provenance.fetchedAt = fetchedAt;
  if (recordId !== undefined) provenance.recordId = recordId;
  if (geometryType !== undefined) provenance.geometryType = geometryType;
  if (displayMode !== undefined) provenance.displayMode = displayMode;
  if (verificationStatus !== undefined) provenance.verificationStatus = verificationStatus;
  if (verificationNotes !== undefined) provenance.verificationNotes = verificationNotes;

  if ('verifiedAt' in candidate) {
    if (candidate.verifiedAt === null) {
      provenance.verifiedAt = null;
    } else if (typeof candidate.verifiedAt === 'string' && candidate.verifiedAt.trim().length > 0) {
      provenance.verifiedAt = candidate.verifiedAt.trim();
    }
  }

  return Object.keys(provenance).length > 0 ? provenance : null;
}

function normalizeStableId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/**
 * Resolves a stable string feature identifier from `properties.OBJECTID`,
 * `properties.id`, or top-level `feature.id` in that precedence order.
 */
export function resolveOsintFeatureId(feature: unknown): string | null {
  if (!isPlainObject(feature)) return null;
  const props = isPlainObject(feature.properties) ? feature.properties : null;

  if (props) {
    const objectId = normalizeStableId(props.OBJECTID);
    if (objectId !== null) return objectId;

    const propId = normalizeStableId(props.id);
    if (propId !== null) return propId;
  }

  return normalizeStableId(feature.id);
}

/**
 * Returns the GeoJSON geometry type name when present, or null.
 */
export function getFeatureGeometryType(feature: unknown): string | null {
  if (!isPlainObject(feature) || !isPlainObject(feature.geometry)) return null;
  return typeof feature.geometry.type === 'string' ? feature.geometry.type : null;
}

/**
 * Returns true when the feature has an explicit GeoJSON `Point` geometry.
 */
export function isPointGeometry(feature: unknown): boolean {
  return getFeatureGeometryType(feature) === 'Point';
}

/**
 * Extracts a validated EPSG:4326 `[lng, lat]` tuple only when the feature is
 * a GeoJSON `Point` with valid coordinates outside the 1e-4 origin exclusion zone.
 */
export function extractPointCoordinates(feature: unknown): [number, number] | null {
  if (!isPointGeometry(feature)) return null;
  const geometry = (feature as { geometry: UnknownRecord }).geometry;
  return extractValidLngLat(geometry.coordinates, NULL_ISLAND_EPSILON_1E4);
}

function collectValidPositions(value: unknown, out: Array<[number, number]>): void {
  if (!Array.isArray(value) || value.length === 0) return;

  if (typeof value[0] === 'number' || typeof value[0] === 'string') {
    const valid = extractValidLngLat(value, NULL_ISLAND_EPSILON_1E4);
    if (valid) {
      out.push(valid);
    }
    return;
  }

  for (let i = 0; i < value.length; i += 1) {
    collectValidPositions(value[i], out);
  }
}

function computeBoundingBoxCenter(positions: readonly [number, number][]): [number, number] | null {
  if (positions.length === 0) return null;

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (let i = 0; i < positions.length; i += 1) {
    const [lng, lat] = positions[i];
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;

  if (isValidLngLat(centerLng, centerLat, NULL_ISLAND_EPSILON_1E4)) {
    return [centerLng, centerLat];
  }

  return positions[0];
}

/**
 * Extracts a safe, validated EPSG:4326 `[lng, lat]` anchor point from any
 * GeoJSON geometry (`Point`, `MultiPoint`, `LineString`, `MultiLineString`,
 * `Polygon`, `MultiPolygon`, `GeometryCollection`). Returns `null` when the
 * geometry is missing or contains no valid WGS84 coordinates.
 */
export function extractGeometryAnchor(geometry: unknown): [number, number] | null {
  if (!isPlainObject(geometry) || typeof geometry.type !== 'string') {
    return null;
  }

  const { type } = geometry;

  if (type === 'Point') {
    return extractValidLngLat(geometry.coordinates, NULL_ISLAND_EPSILON_1E4);
  }

  if (type === 'GeometryCollection') {
    if (!Array.isArray(geometry.geometries)) return null;
    for (let i = 0; i < geometry.geometries.length; i += 1) {
      const anchor = extractGeometryAnchor(geometry.geometries[i]);
      if (anchor) return anchor;
    }
    return null;
  }

  const positions: Array<[number, number]> = [];
  collectValidPositions(geometry.coordinates, positions);
  if (positions.length === 0) return null;

  if (type === 'LineString') {
    const midpoint = positions[Math.floor(positions.length / 2)];
    return midpoint ?? positions[0];
  }

  if (
    type === 'MultiPoint' ||
    type === 'MultiLineString' ||
    type === 'Polygon' ||
    type === 'MultiPolygon'
  ) {
    return computeBoundingBoxCenter(positions);
  }

  return computeBoundingBoxCenter(positions);
}

/**
 * Extracts a safe EPSG:4326 `[lng, lat]` anchor point from a GeoJSON feature.
 */
export function extractFeatureAnchor(feature: unknown): [number, number] | null {
  if (!isPlainObject(feature)) return null;
  return extractGeometryAnchor(feature.geometry);
}

/**
 * Validates user-entered latitude and longitude strings against EPSG:4326
 * bounds and rejects coordinates within `NULL_ISLAND_EPSILON_1E4` of [0, 0].
 * Returns `[lng, lat]` in EPSG:4326 order when valid.
 */
export function validateOsintCoordinateInputs(
  latInput: string,
  lngInput: string,
): OsintCoordinateValidationResult {
  const trimmedLat = latInput.trim();
  const trimmedLng = lngInput.trim();

  if (!trimmedLat || !trimmedLng) {
    return {
      valid: false,
      coords: null,
      error: 'Latitude and longitude are required.',
    };
  }

  const parsedLat = Number(trimmedLat);
  const parsedLng = Number(trimmedLng);

  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
    return {
      valid: false,
      coords: null,
      error: 'Please enter valid numeric latitude and longitude coordinates.',
    };
  }

  if (!isValidLatitude(parsedLat)) {
    return {
      valid: false,
      coords: null,
      error: 'Latitude must be between -90 and 90 degrees.',
    };
  }

  if (!isValidLongitude(parsedLng)) {
    return {
      valid: false,
      coords: null,
      error: 'Longitude must be between -180 and 180 degrees.',
    };
  }

  if (!isValidLngLat(parsedLng, parsedLat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      valid: false,
      coords: null,
      error: 'Coordinates at or near (0, 0) are not valid for location verification.',
    };
  }

  return {
    valid: true,
    coords: [parsedLng, parsedLat],
    error: null,
  };
}
