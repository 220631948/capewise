/**
 * ============================================================
 * FILE: src/components/agent/agentGeoJsonExtractor.ts
 * PURPOSE:
 *   Pure GeoJSON normalization helper for UnifiedIntelligenceRail that
 *   extracts valid RFC 7946 GeoJSON Feature objects from heterogeneous
 *   agent-core tool JSON payloads and rejects malformed or out-of-range
 *   geometries.
 *
 * RESPONSIBILITIES:
 *   - Recognize top-level FeatureCollection payloads
 *   - Recognize top-level Feature payloads
 *   - Recognize top-level data.geometry payloads
 *   - Recognize cct_parcels and cct_zoning arrays under data.features without
 *     type: 'FeatureCollection'
 *   - Recognize site_assembly_evaluate footprints under data.mergedGeometry
 *   - Normalize osm_query elements (lat/lon or center), osm_geocoder results
 *     (lat/lon), development_pipeline parcelCases/nearbyCases/cases coordinates,
 *     grid_capacity substation/zone coordinates, and cct_comparables geometry
 *     or centroid coordinates into RFC 7946 Feature objects
 *   - Reject non-finite, out-of-range (lng outside -180..180, lat outside
 *     -90..90), or Null Island [0, 0] coordinates before pushing to scratchpad
 *
 * ARCHITECTURE ROLE:
 *   Consumed by UnifiedIntelligenceRail.tsx during step_complete event
 *   processing to populate collectedFeaturesRef and agentScratchpadStore.
 *
 * KEY ELEMENTS:
 *   - isValidCoordinateTuple
 *   - isValidGeoJsonGeometry
 *   - isValidGeoJsonFeature
 *   - extractGeoJsonFeaturesFromToolData
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Geometry, Point)
 *
 * DATA FLOW:
 *   Input: unknown tool JSON payload + optional { toolName, stepId } metadata
 *   Output: Normalized array of valid GeoJSON Feature objects
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added strict EPSG:4326 coordinate bounds/Null-Island checks
 *     and spatial normalizers for osm_query, osm_geocoder, development_pipeline,
 *     grid_capacity, and cct_comparables payloads.
 *   - 2026-12-31: Initial creation supporting FeatureCollection, Feature,
 *     data.geometry, cct_parcels data.features, and site_assembly_evaluate
 *     data.mergedGeometry with strict validation.
 *
 * AI AGENT NOTES:
 *   - Pure, framework-free helper; never mutate input payloads.
 * ============================================================
 */

import type { Feature, Geometry, Point } from 'geojson';

const VALID_GEOMETRY_TYPES = new Set<Geometry['type']>([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
]);

const NULL_ISLAND_EPSILON = 1e-6;

export interface GeoJsonExtractionMeta {
  toolName?: string;
  stepId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Validates that [lng, lat] are finite EPSG:4326 coordinates within
 * [-180, 180] x [-90, 90] and not at [0, 0].
 */
export function isValidCoordinateTuple(
  lng: unknown,
  lat: unknown
): [number, number] | null {
  const numLng = toFiniteNumber(lng);
  const numLat = toFiniteNumber(lat);
  if (numLng === null || numLat === null) return null;
  if (numLng < -180 || numLng > 180 || numLat < -90 || numLat > 90) return null;
  if (Math.abs(numLng) < NULL_ISLAND_EPSILON && Math.abs(numLat) < NULL_ISLAND_EPSILON) {
    return null;
  }
  return [numLng, numLat];
}

function isValidPosition(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < 2) return false;
  return isValidCoordinateTuple(value[0], value[1]) !== null;
}

function areValidCoordinatesForType(
  type: Exclude<Geometry['type'], 'GeometryCollection'>,
  coords: unknown
): boolean {
  if (!Array.isArray(coords) || coords.length === 0) return false;

  switch (type) {
    case 'Point':
      return isValidPosition(coords);
    case 'MultiPoint':
    case 'LineString':
      return coords.every((pos) => isValidPosition(pos));
    case 'MultiLineString':
    case 'Polygon':
      return coords.every(
        (ring) => Array.isArray(ring) && ring.length > 0 && ring.every((pos) => isValidPosition(pos))
      );
    case 'MultiPolygon':
      return coords.every(
        (polygon) =>
          Array.isArray(polygon) &&
          polygon.length > 0 &&
          polygon.every(
            (ring) =>
              Array.isArray(ring) && ring.length > 0 && ring.every((pos) => isValidPosition(pos))
          )
      );
  }
}

/**
 * Validates that an unknown value is a structurally valid GeoJSON Geometry
 * with finite, in-range EPSG:4326 coordinates.
 */
export function isValidGeoJsonGeometry(value: unknown): value is Geometry {
  if (!isRecord(value)) return false;
  const type = value.type;
  if (typeof type !== 'string' || !VALID_GEOMETRY_TYPES.has(type as Geometry['type'])) {
    return false;
  }
  if (type === 'GeometryCollection') {
    if (!Array.isArray(value.geometries) || value.geometries.length === 0) return false;
    return value.geometries.every((child) => isValidGeoJsonGeometry(child));
  }
  return areValidCoordinatesForType(
    type as Exclude<Geometry['type'], 'GeometryCollection'>,
    value.coordinates
  );
}

/**
 * Validates that an unknown value is a GeoJSON Feature with a valid geometry.
 */
export function isValidGeoJsonFeature(value: unknown): value is Feature {
  if (!isRecord(value)) return false;
  if (value.type !== 'Feature') return false;
  return isValidGeoJsonGeometry(value.geometry);
}

function buildFeatureProperties(
  base: Record<string, unknown>,
  meta?: GeoJsonExtractionMeta
): Record<string, unknown> {
  const properties: Record<string, unknown> = { ...base };
  if (meta?.toolName && properties.toolName === undefined) {
    properties.toolName = meta.toolName;
  }
  if (meta?.stepId && properties.stepId === undefined) {
    properties.stepId = meta.stepId;
  }
  return properties;
}

function wrapGeometryAsFeature(
  geometry: Geometry,
  meta?: GeoJsonExtractionMeta,
  extraProperties: Record<string, unknown> = {}
): Feature {
  return {
    type: 'Feature',
    geometry,
    properties: buildFeatureProperties(extraProperties, meta),
  };
}

function makePointFeature(
  coords: [number, number],
  extraProperties: Record<string, unknown>,
  meta?: GeoJsonExtractionMeta
): Feature<Point> {
  return {
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: coords,
    },
    properties: buildFeatureProperties(extraProperties, meta),
  };
}

function parseCoordinatePair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  return isValidCoordinateTuple(value[0], value[1]);
}

function extractOsmElements(
  elements: unknown[],
  meta?: GeoJsonExtractionMeta
): Feature[] {
  const out: Feature[] = [];
  for (const raw of elements) {
    if (!isRecord(raw)) continue;
    let coords = isValidCoordinateTuple(raw.lon, raw.lat);
    if (!coords && isRecord(raw.center)) {
      coords = isValidCoordinateTuple(raw.center.lon, raw.center.lat);
    }
    if (!coords) continue;

    const props: Record<string, unknown> = {};
    if (typeof raw.type === 'string') props.osmType = raw.type;
    if (typeof raw.id === 'number' || typeof raw.id === 'string') props.osmId = raw.id;
    if (isRecord(raw.tags)) {
      if (typeof raw.tags.name === 'string') props.name = raw.tags.name;
      props.tags = raw.tags;
    }
    out.push(makePointFeature(coords, props, meta));
  }
  return out;
}

function extractOsmGeocoderResults(
  results: unknown[],
  mode: unknown,
  meta?: GeoJsonExtractionMeta
): Feature[] {
  const out: Feature[] = [];
  for (const raw of results) {
    if (!isRecord(raw)) continue;
    const coords = isValidCoordinateTuple(raw.lon ?? raw.lng, raw.lat);
    if (!coords) continue;

    const props: Record<string, unknown> = {};
    if (typeof raw.display_name === 'string') props.displayName = raw.display_name;
    if (typeof raw.osm_type === 'string') props.osmType = raw.osm_type;
    if (typeof raw.osm_id === 'number' || typeof raw.osm_id === 'string') props.osmId = raw.osm_id;
    if (typeof raw.category === 'string') props.category = raw.category;
    if (typeof raw.type === 'string') props.type = raw.type;
    if (typeof mode === 'string') props.mode = mode;

    out.push(makePointFeature(coords, props, meta));
  }
  return out;
}

function extractPipelineCases(
  cases: unknown[],
  meta?: GeoJsonExtractionMeta
): Feature[] {
  const out: Feature[] = [];
  for (const raw of cases) {
    if (!isRecord(raw)) continue;
    const coords = parseCoordinatePair(raw.coordinates);
    if (!coords) continue;

    const props: Record<string, unknown> = {};
    if (typeof raw.caseKey === 'string') props.caseKey = raw.caseKey;
    if (typeof raw.category === 'string') props.category = raw.category;
    if (typeof raw.caseType === 'string') props.caseType = raw.caseType;
    if (typeof raw.status === 'string') props.status = raw.status;
    if (typeof raw.matchScope === 'string') props.matchScope = raw.matchScope;
    if (typeof raw.distanceMeters === 'number') props.distanceMeters = raw.distanceMeters;

    out.push(makePointFeature(coords, props, meta));
  }
  return out;
}

function extractGridCapacityFeatures(
  data: Record<string, unknown>,
  meta?: GeoJsonExtractionMeta
): Feature[] {
  const out: Feature[] = [];

  if (isRecord(data.nearestSubstation)) {
    const sub = data.nearestSubstation;
    const coords = parseCoordinatePair(sub.coordinates);
    if (coords) {
      const props: Record<string, unknown> = { kind: 'substation' };
      if (typeof sub.name === 'string') props.substationName = sub.name;
      if (typeof sub.objectId === 'number') props.objectId = sub.objectId;
      if (typeof sub.voltageKv === 'number') props.voltageKv = sub.voltageKv;
      if (typeof sub.voltageLabel === 'string') props.voltageLabel = sub.voltageLabel;
      if (typeof sub.distanceMeters === 'number') props.distanceMeters = sub.distanceMeters;
      out.push(makePointFeature(coords, props, meta));
    }
  }

  const candidateLists: unknown[][] = [];
  if (Array.isArray(data.substations)) candidateLists.push(data.substations);
  if (Array.isArray(data.transmissionZones)) candidateLists.push(data.transmissionZones);
  if (Array.isArray(data.distributionZones)) candidateLists.push(data.distributionZones);

  for (const list of candidateLists) {
    for (const item of list) {
      if (!isRecord(item)) continue;
      const coords = parseCoordinatePair(item.coordinates);
      if (!coords) continue;
      const props: Record<string, unknown> = { kind: 'substation' };
      const label = item.name ?? item.mainSubstation ?? item.substation;
      if (typeof label === 'string') props.substationName = label;
      if (typeof item.voltageKv === 'number') props.voltageKv = item.voltageKv;
      if (typeof item.voltageLabel === 'string') props.voltageLabel = item.voltageLabel;
      if (typeof item.objectId === 'number') props.objectId = item.objectId;
      out.push(makePointFeature(coords, props, meta));
    }
  }

  const isGridPayload =
    Array.isArray(data.transmissionZones) ||
    Array.isArray(data.distributionZones) ||
    meta?.toolName === 'grid_capacity';
  if (out.length === 0 && isGridPayload) {
    const fallbackCoords = parseCoordinatePair(data.coordinates);
    if (fallbackCoords) {
      const props: Record<string, unknown> = { kind: 'grid_capacity_query' };
      if (typeof data.evidenceTier === 'string') props.evidenceTier = data.evidenceTier;
      if (typeof data.supplyAuthority === 'string') props.supplyAuthority = data.supplyAuthority;
      if (typeof data.parcelSg26 === 'string') props.parcelSg26 = data.parcelSg26;
      out.push(makePointFeature(fallbackCoords, props, meta));
    }
  }

  return out;
}

function extractComparableFeatures(
  comparables: unknown[],
  meta?: GeoJsonExtractionMeta
): Feature[] {
  const out: Feature[] = [];
  for (const raw of comparables) {
    if (!isRecord(raw)) continue;

    const props: Record<string, unknown> = {};
    if (typeof raw.erfNumber === 'string') props.erfNumber = raw.erfNumber;
    if (typeof raw.sg26Code === 'string') props.sg26Code = raw.sg26Code;
    if (typeof raw.zoningCode === 'string') props.zoningCode = raw.zoningCode;
    if (typeof raw.address === 'string') props.address = raw.address;
    if (typeof raw.suburb === 'string') props.suburb = raw.suburb;
    if (typeof raw.distanceMeters === 'number') props.distanceMeters = raw.distanceMeters;

    if (isValidGeoJsonFeature(raw.geometry)) {
      out.push({
        type: 'Feature',
        geometry: raw.geometry.geometry,
        properties: buildFeatureProperties(
          { ...(raw.geometry.properties ?? {}), ...props },
          meta
        ),
      });
      continue;
    }

    if (isValidGeoJsonGeometry(raw.geometry)) {
      out.push(wrapGeometryAsFeature(raw.geometry, meta, props));
      continue;
    }

    const coords = parseCoordinatePair(raw.coordinates);
    if (coords) {
      out.push(makePointFeature(coords, props, meta));
    }
  }
  return out;
}

/**
 * Extracts normalized, structurally valid GeoJSON Feature objects from an
 * agent-core JSON payload. Supports:
 *   1. Top-level FeatureCollection ({ type: 'FeatureCollection', features: [...] })
 *   2. Top-level Feature ({ type: 'Feature', geometry: {...} })
 *   3. Top-level data.geometry ({ geometry: { type: 'Polygon', ... } })
 *   4. cct_parcels / cct_zoning arrays under data.features without type: 'FeatureCollection'
 *   5. site_assembly_evaluate payload ({ mergedGeometry: Feature | Geometry })
 *   6. osm_query payload ({ elements: [{ lat, lon } | { center: { lat, lon } }] })
 *   7. osm_geocoder payload ({ results: [{ lat, lon }] })
 *   8. development_pipeline payload ({ parcelCases, nearbyCases, cases })
 *   9. grid_capacity payload ({ nearestSubstation, substations, zones, coordinates })
 *  10. cct_comparables payload ({ comparables: [{ geometry?, coordinates? }] })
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

  // 4. cct_parcels / cct_zoning arrays under data.features without type: 'FeatureCollection'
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

  // 6. osm_query elements (lat/lon or center.lat/center.lon)
  if (Array.isArray(data.elements)) {
    extracted.push(...extractOsmElements(data.elements, meta));
  }

  // 7. osm_geocoder results (lat/lon)
  if (Array.isArray(data.results)) {
    extracted.push(...extractOsmGeocoderResults(data.results, data.mode, meta));
  }

  // 8. development_pipeline parcelCases / nearbyCases / cases
  if (Array.isArray(data.parcelCases)) {
    extracted.push(...extractPipelineCases(data.parcelCases, meta));
  }
  if (Array.isArray(data.nearbyCases)) {
    extracted.push(...extractPipelineCases(data.nearbyCases, meta));
  }
  if (Array.isArray(data.cases)) {
    extracted.push(...extractPipelineCases(data.cases, meta));
  }

  // 9. grid_capacity substations / zones / coordinates
  if (
    isRecord(data.nearestSubstation) ||
    Array.isArray(data.substations) ||
    Array.isArray(data.transmissionZones) ||
    Array.isArray(data.distributionZones)
  ) {
    extracted.push(...extractGridCapacityFeatures(data, meta));
  }

  // 10. cct_comparables geometry or centroid coordinates
  if (Array.isArray(data.comparables)) {
    extracted.push(...extractComparableFeatures(data.comparables, meta));
  }

  return extracted;
}
