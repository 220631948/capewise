/**
 * ============================================================
 * FILE: src/utils/osintFeatureHelpers.ts
 * PURPOSE:
 *   Pure, framework-free helpers for OSINT feature inspection and verification:
 *   computing validated EPSG:4326 [lng, lat] anchor coordinates for any GeoJSON
 *   geometry, resolving stable feature identifiers, parsing `_osint` provenance
 *   JSON safely, and filtering raw feature metadata.
 *
 * RESPONSIBILITIES:
 *   - Compute valid EPSG:4326 [lng, lat] anchors for Point, LineString, Polygon,
 *     MultiPolygon, MultiPoint, MultiLineString, GeometryCollection, or null geometries
 *   - Enforce Null Island [0, 0] rejection via src/utils/coordinateGuards.ts
 *   - Resolve stable feature IDs across properties.OBJECTID, properties.id, and feature.id
 *   - Parse `_osint` provenance payloads safely without throwing on malformed JSON
 *   - Filter `_osint` and internal/empty fields out of raw metadata displays
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility consumed by OsintTab, OsintVerificationModal, and
 *   RightDetailDrawer. Contains zero React, DOM, or Firebase imports so Node
 *   unit tests execute cleanly.
 *
 * KEY ELEMENTS:
 *   - ParsedOsintProvenance (interface)
 *   - resolveOsintFeatureId
 *   - extractOsintAnchorLngLat
 *   - isVerifiablePointFeature
 *   - parseOsintProvenance
 *   - filterOsintRawMetadata
 *
 * DEPENDENCIES:
 *   - @turf/point-on-feature
 *   - @turf/centroid
 *   - ./coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: GeoJSON-like feature objects, raw properties, or `_osint` strings/objects
 *   Output: Validated [lng, lat] tuples, stable IDs, typed provenance records, or metadata entries
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created during OSINT consolidation into RightDetailDrawer.
 *
 * AI AGENT NOTES:
 *   - Keep coordinate tuples strictly in EPSG:4326 [longitude, latitude] order.
 *   - Always validate with NULL_ISLAND_EPSILON_1E4 from coordinateGuards.ts.
 * ============================================================
 */

import turfCentroid from '@turf/centroid';
import turfPointOnFeature from '@turf/point-on-feature';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from './coordinateGuards';

export interface ParsedOsintProvenance {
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
  [key: string]: unknown;
}

export interface OsintFeatureLike {
  id?: string | number | null;
  geometry?: {
    type?: string;
    coordinates?: unknown;
    geometries?: unknown[];
  } | null;
  properties?: Record<string, unknown> | null;
  center?: unknown;
}

const EXCLUDED_METADATA_KEYS = new Set([
  '_osint',
  'OBJECTID',
  'isVerified',
  'verifiedBy',
  'verifiedReason',
  'verifiedAt',
]);

function normalizeIdCandidate(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/**
 * Resolves a stable feature ID across `properties.OBJECTID`, `properties.id`,
 * and top-level `feature.id`. Returns `null` when no stable ID exists.
 */
export function resolveOsintFeatureId(feature: OsintFeatureLike | null | undefined): string | null {
  if (!feature || typeof feature !== 'object') return null;
  const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : null;

  const candidates: unknown[] = [
    props?.OBJECTID,
    props?.id,
    feature.id,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeIdCandidate(candidate);
    if (normalized !== null) {
      return normalized;
    }
  }
  return null;
}

/**
 * Recursively finds the first valid EPSG:4326 `[lng, lat]` tuple inside a
 * GeoJSON coordinates array structure.
 */
function findFirstValidCoordinate(coords: unknown): [number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;

  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return extractValidLngLat(coords, NULL_ISLAND_EPSILON_1E4);
  }

  for (let i = 0; i < coords.length; i++) {
    const found = findFirstValidCoordinate(coords[i]);
    if (found) return found;
  }

  return null;
}

/**
 * Computes a validated EPSG:4326 `[lng, lat]` anchor point for any GeoJSON
 * geometry (`Point`, `LineString`, `Polygon`, `MultiPolygon`, etc.) or falls
 * back to `fallbackLngLat` / `feature.center`. Rejects out-of-range coordinates
 * and Null Island `[0, 0]`. Never throws.
 */
export function extractOsintAnchorLngLat(
  feature: OsintFeatureLike | null | undefined,
  fallbackLngLat?: unknown,
): [number, number] | null {
  const geom = feature?.geometry;

  if (geom && typeof geom === 'object' && typeof geom.type === 'string') {
    if (geom.type === 'Point') {
      const direct = extractValidLngLat(geom.coordinates, NULL_ISLAND_EPSILON_1E4);
      if (direct) return direct;
    } else {
      const geoFeature = {
        type: 'Feature' as const,
        geometry: geom as GeoJSON.Geometry,
        properties: {},
      };

      try {
        const pt = turfPointOnFeature(geoFeature);
        const valid = extractValidLngLat(pt?.geometry?.coordinates, NULL_ISLAND_EPSILON_1E4);
        if (valid) return valid;
      } catch {
        // Fall through to centroid
      }

      try {
        const c = turfCentroid(geoFeature);
        const valid = extractValidLngLat(c?.geometry?.coordinates, NULL_ISLAND_EPSILON_1E4);
        if (valid) return valid;
      } catch {
        // Fall through to coordinate scan
      }

      if ('coordinates' in geom) {
        const scanned = findFirstValidCoordinate(geom.coordinates);
        if (scanned) return scanned;
      } else if (Array.isArray(geom.geometries)) {
        for (const sub of geom.geometries) {
          const subAnchor = extractOsintAnchorLngLat({ geometry: sub as OsintFeatureLike['geometry'] });
          if (subAnchor) return subAnchor;
        }
      }
    }
  }

  if (fallbackLngLat !== undefined && fallbackLngLat !== null) {
    const validFallback = extractValidLngLat(fallbackLngLat, NULL_ISLAND_EPSILON_1E4);
    if (validFallback) return validFallback;
  }

  if (feature && 'center' in feature && feature.center !== undefined && feature.center !== null) {
    const validCenter = extractValidLngLat(feature.center, NULL_ISLAND_EPSILON_1E4);
    if (validCenter) return validCenter;
  }

  return null;
}

/**
 * Returns true only when the feature has a `Point` geometry with valid EPSG:4326
 * coordinates outside Null Island. Coordinate overrides are only supported for
 * Point features (matching `src/lib/verifiedOverrides.ts`).
 */
export function isVerifiablePointFeature(feature: OsintFeatureLike | null | undefined): boolean {
  if (!feature?.geometry || feature.geometry.type !== 'Point') return false;
  return extractValidLngLat(feature.geometry.coordinates, NULL_ISLAND_EPSILON_1E4) !== null;
}

/**
 * Safely parses `_osint` provenance JSON (string or plain object).
 * Returns `null` for missing, empty, non-object, array, or malformed inputs.
 */
export function parseOsintProvenance(raw: unknown): ParsedOsintProvenance | null {
  if (!raw) return null;

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length === 0) return null;

  return record as ParsedOsintProvenance;
}

/**
 * Returns whether a URL string is a safe http/https link suitable for external
 * provenance display.
 */
export function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Filters raw feature properties for metadata display, stripping `_osint`,
 * `OBJECTID`, `SHAPE*`/`Shape_*` geometry columns, verification fields, and
 * null/empty values.
 */
export function filterOsintRawMetadata(
  properties: Record<string, unknown> | null | undefined,
): Array<[string, string]> {
  if (!properties || typeof properties !== 'object') return [];

  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(properties)) {
    if (EXCLUDED_METADATA_KEYS.has(key)) continue;
    if (key.toUpperCase().startsWith('SHAPE')) continue;
    if (value === null || value === undefined || value === '') continue;

    if (typeof value === 'object') {
      try {
        entries.push([key, JSON.stringify(value)]);
      } catch {
        // Skip unserializable objects
      }
    } else {
      entries.push([key, String(value)]);
    }
  }

  return entries;
}
