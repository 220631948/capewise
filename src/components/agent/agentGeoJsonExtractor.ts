/**
 * ============================================================
 * FILE: src/components/agent/agentGeoJsonExtractor.ts
 * PURPOSE:
 *   Pure GeoJSON normalization helper for UnifiedIntelligenceRail that
 *   extracts valid RFC 7946 GeoJSON Feature objects from heterogeneous
 *   agent-core tool JSON payloads and rejects malformed geometries.
 *
 * RESPONSIBILITIES:
 *   - Recognize top-level FeatureCollection payloads
 *   - Recognize top-level Feature payloads
 *   - Recognize top-level data.geometry payloads
 *   - Recognize cct_parcels arrays under data.features without type: 'FeatureCollection'
 *   - Recognize site_assembly_evaluate footprints under data.mergedGeometry
 *   - Filter out malformed objects lacking valid GeoJSON type and geometry fields
 *
 * ARCHITECTURE ROLE:
 *   Consumed by UnifiedIntelligenceRail.tsx during step_complete event
 *   processing to populate collectedFeaturesRef and agentScratchpadStore.
 *
 * KEY ELEMENTS:
 *   - isValidGeoJsonGeometry
 *   - isValidGeoJsonFeature
 *   - extractGeoJsonFeaturesFromToolData
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Geometry)
 *
 * DATA FLOW:
 *   Input: unknown tool JSON payload + optional { toolName, stepId } metadata
 *   Output: Normalized array of valid GeoJSON Feature objects
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation supporting FeatureCollection, Feature,
 *     data.geometry, cct_parcels data.features, and site_assembly_evaluate
 *     data.mergedGeometry with strict validation.
 *
 * AI AGENT NOTES:
 *   - Pure, framework-free helper; never mutate input payloads.
 * ============================================================
 */

import type { Feature, Geometry } from 'geojson';

const VALID_GEOMETRY_TYPES = new Set<Geometry['type']>([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
]);

export interface GeoJsonExtractionMeta {
  toolName?: string;
  stepId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates that an unknown value is a structurally valid GeoJSON Geometry.
 */
export function isValidGeoJsonGeometry(value: unknown): value is Geometry {
  if (!isRecord(value)) return false;
  const type = value.type;
  if (typeof type !== 'string' || !VALID_GEOMETRY_TYPES.has(type as Geometry['type'])) {
    return false;
  }
  if (type === 'GeometryCollection') {
    if (!Array.isArray(value.geometries)) return false;
    return value.geometries.every((child) => isValidGeoJsonGeometry(child));
  }
  return Array.isArray(value.coordinates) && value.coordinates.length > 0;
}

/**
 * Validates that an unknown value is a GeoJSON Feature with a valid geometry.
 */
export function isValidGeoJsonFeature(value: unknown): value is Feature {
  if (!isRecord(value)) return false;
  if (value.type !== 'Feature') return false;
  return isValidGeoJsonGeometry(value.geometry);
}

function wrapGeometryAsFeature(
  geometry: Geometry,
  meta?: GeoJsonExtractionMeta
): Feature {
  const properties: Record<string, unknown> = {};
  if (meta?.toolName) properties.toolName = meta.toolName;
  if (meta?.stepId) properties.stepId = meta.stepId;
  return {
    type: 'Feature',
    geometry,
    properties,
  };
}

/**
 * Extracts normalized, structurally valid GeoJSON Feature objects from an
 * agent-core JSON payload. Supports:
 *   1. Top-level FeatureCollection ({ type: 'FeatureCollection', features: [...] })
 *   2. Top-level Feature ({ type: 'Feature', geometry: {...} })
 *   3. Top-level data.geometry ({ geometry: { type: 'Polygon', ... } })
 *   4. cct_parcels payload ({ features: Feature[], parcels: [...] })
 *   5. site_assembly_evaluate payload ({ mergedGeometry: Feature | Geometry })
 */
export function extractGeoJsonFeaturesFromToolData(
  data: unknown,
  meta?: GeoJsonExtractionMeta
): Feature[] {
  if (!isRecord(data)) return [];

  // 1. Top-level FeatureCollection
  if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
    return data.features.filter((item): item is Feature => isValidGeoJsonFeature(item));
  }

  // 2. Top-level Feature
  if (data.type === 'Feature') {
    return isValidGeoJsonFeature(data) ? [data] : [];
  }

  const extracted: Feature[] = [];

  // 3. Top-level data.geometry (wrapped as Feature)
  if (isValidGeoJsonGeometry(data.geometry)) {
    extracted.push(wrapGeometryAsFeature(data.geometry, meta));
  }

  // 4. cct_parcels-style arrays under data.features without type: 'FeatureCollection'
  if (Array.isArray(data.features)) {
    for (const candidate of data.features) {
      if (isValidGeoJsonFeature(candidate)) {
        extracted.push(candidate);
      }
    }
  }

  // 5. site_assembly_evaluate footprint under data.mergedGeometry
  if (data.mergedGeometry !== undefined && data.mergedGeometry !== null) {
    if (isValidGeoJsonFeature(data.mergedGeometry)) {
      extracted.push(data.mergedGeometry);
    } else if (isValidGeoJsonGeometry(data.mergedGeometry)) {
      extracted.push(wrapGeometryAsFeature(data.mergedGeometry, meta));
    }
  }

  return extracted;
}
