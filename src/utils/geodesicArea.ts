/**
 * ============================================================
 * FILE: src/utils/geodesicArea.ts
 * PURPOSE:
 *   Canonical WGS84 (EPSG:4326) geodesic polygon area utility for CapeWise.
 *   Computes true ellipsoidal/spherical-excess square meters from fetched
 *   GeoJSON or ArcGIS EsriJSON polygon geometries using `@turf/area`,
 *   eliminating the +45.2% to +46.0% Web Mercator (`EPSG:3857`) inflation
 *   present in City of Cape Town ArcGIS FeatureServer `Shape__Area` values.
 *
 * RESPONSIBILITIES:
 *   - Accept GeoJSON `Polygon`, `MultiPolygon`, `Feature<Polygon | MultiPolygon>`,
 *     or ArcGIS EsriJSON `{ rings }` payloads in EPSG:4326 `[lng, lat]` order
 *   - Reject non-finite, out-of-WGS84-bounds (including projected EPSG:3857),
 *     Null-Island, zero-area, negative, or non-polygon geometries by returning
 *     `undefined` (never falling back to Web Mercator `Shape__Area`)
 *   - Auto-close unclosed rings with >= 3 valid vertices before area computation
 *   - Handle multi-ring EsriJSON polygons (exterior rings vs. holes)
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial leaf utility imported by PermitWise parcel evidence adapters,
 *   SpatialEvidenceLedger, and all City of Cape Town cadastre connectors.
 *   Browser- and Node-safe (zero Node-only imports).
 *
 * KEY ELEMENTS:
 *   - EsriPolygonGeometry
 *   - GeodesicAreaInput
 *   - computeGeodesicAreaSqm()
 *
 * DEPENDENCIES:
 *   - @turf/area (direct subpackage import; never @turf/turf barrel)
 *   - geojson (Feature, MultiPolygon, Polygon, Position)
 *   - ./coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:  Unknown GeoJSON Polygon/MultiPolygon/Feature or EsriJSON `{ rings }`
 *   Output: Positive finite geodesic area in square meters (number), or `undefined`
 *
 * CHANGE NOTES:
 *   - Created to replace raw Web Mercator `Shape__Area` ingestion across all
 *     CoCT adapters, ledger self-healing, and cadastre connectors.
 *
 * AI AGENT NOTES:
 *   - Always import `@turf/area` directly (guarded by turfImportDiscipline.test.ts).
 *   - Never fall back to `Shape__Area` when geometry is missing or invalid.
 * ============================================================
 */

import turfArea from '@turf/area';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { NULL_ISLAND_EPSILON_1E4, isValidLngLat } from './coordinateGuards';

export interface EsriPolygonGeometry {
  rings: unknown;
  spatialReference?: {
    wkid?: unknown;
    latestWkid?: unknown;
  };
}

export type GeodesicAreaInput =
  | Polygon
  | MultiPolygon
  | Feature<Polygon | MultiPolygon>
  | EsriPolygonGeometry
  | null
  | undefined;

/**
 * Validates and normalizes a single linear ring of `[lng, lat]` WGS84 vertices.
 * Returns `null` if any vertex is non-finite, out of EPSG:4326 bounds, or on
 * Null Island, or if fewer than 3 positions are present.
 */
function normalizeWgs84Ring(rawRing: unknown): Position[] | null {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    return null;
  }

  const normalized: Position[] = [];
  for (let i = 0; i < rawRing.length; i++) {
    const pt = rawRing[i];
    if (!Array.isArray(pt) || pt.length < 2) {
      return null;
    }
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return null;
    }
    normalized.push([lng, lat]);
  }

  // Ensure the ring is explicitly closed for GeoJSON conformance.
  const first = normalized[0];
  const last = normalized[normalized.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    normalized.push([first[0], first[1]]);
  }

  // A closed polygon ring must have at least 4 positions (3 distinct + closing).
  if (normalized.length < 4) {
    return null;
  }

  return normalized;
}

/**
 * Computes signed planar shoelace sum for a closed ring in `[lng, lat]` order.
 * Positive sum indicates clockwise winding (EsriJSON exterior ring convention);
 * negative sum indicates counter-clockwise winding (EsriJSON hole convention).
 */
function signedRingWinding(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum;
}

function normalizeGeoJsonPolygon(rawCoordinates: unknown): Polygon | null {
  if (!Array.isArray(rawCoordinates) || rawCoordinates.length === 0) {
    return null;
  }
  const rings: Position[][] = [];
  for (let i = 0; i < rawCoordinates.length; i++) {
    const ring = normalizeWgs84Ring(rawCoordinates[i]);
    if (!ring) return null;
    rings.push(ring);
  }
  return {
    type: 'Polygon',
    coordinates: rings,
  };
}

function normalizeGeoJsonMultiPolygon(rawCoordinates: unknown): MultiPolygon | null {
  if (!Array.isArray(rawCoordinates) || rawCoordinates.length === 0) {
    return null;
  }
  const polygons: Position[][][] = [];
  for (let i = 0; i < rawCoordinates.length; i++) {
    const poly = normalizeGeoJsonPolygon(rawCoordinates[i]);
    if (!poly) return null;
    polygons.push(poly.coordinates);
  }
  return {
    type: 'MultiPolygon',
    coordinates: polygons,
  };
}

function normalizeEsriRings(
  rawRings: unknown,
  spatialReference?: { wkid?: unknown; latestWkid?: unknown }
): Polygon | MultiPolygon | null {
  if (spatialReference && typeof spatialReference === 'object') {
    const wkid = spatialReference.latestWkid ?? spatialReference.wkid;
    if (wkid !== undefined && wkid !== null && Number(wkid) !== 4326) {
      return null;
    }
  }

  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    return null;
  }

  const rings: Position[][] = [];
  for (let i = 0; i < rawRings.length; i++) {
    const ring = normalizeWgs84Ring(rawRings[i]);
    if (!ring) return null;
    rings.push(ring);
  }

  if (rings.length === 1) {
    return {
      type: 'Polygon',
      coordinates: rings,
    };
  }

  // Group EsriJSON rings into exterior rings (CW, signedRingWinding > 0) and holes (CCW).
  const polygons: Position[][][] = [];
  for (const ring of rings) {
    const winding = signedRingWinding(ring);
    if (polygons.length === 0 || winding >= 0) {
      polygons.push([ring]);
    } else {
      polygons[polygons.length - 1].push(ring);
    }
  }

  if (polygons.length === 1) {
    return {
      type: 'Polygon',
      coordinates: polygons[0],
    };
  }

  return {
    type: 'MultiPolygon',
    coordinates: polygons,
  };
}

function extractNormalizedGeometry(input: unknown): Polygon | MultiPolygon | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const obj = input as Record<string, unknown>;

  if (obj.type === 'Feature') {
    return extractNormalizedGeometry(obj.geometry);
  }

  if (obj.type === 'Polygon') {
    return normalizeGeoJsonPolygon(obj.coordinates);
  }

  if (obj.type === 'MultiPolygon') {
    return normalizeGeoJsonMultiPolygon(obj.coordinates);
  }

  if ('rings' in obj && Array.isArray(obj.rings)) {
    return normalizeEsriRings(
      obj.rings,
      obj.spatialReference as { wkid?: unknown; latestWkid?: unknown } | undefined
    );
  }

  return null;
}

/**
 * Computes true WGS84 geodesic area in square meters from a GeoJSON `Polygon`,
 * `MultiPolygon`, `Feature<Polygon | MultiPolygon>`, or ArcGIS EsriJSON `{ rings }`
 * geometry in EPSG:4326 `[lng, lat]` coordinates.
 *
 * Returns `undefined` for missing, malformed, non-polygon, out-of-WGS84-bounds,
 * Null-Island, zero-area, negative, or non-finite geometries.
 */
export function computeGeodesicAreaSqm(input: unknown): number | undefined {
  const geometry = extractNormalizedGeometry(input);
  if (!geometry) {
    return undefined;
  }

  try {
    const area = turfArea(geometry);
    if (!Number.isFinite(area) || area <= 0) {
      return undefined;
    }
    return area;
  } catch {
    return undefined;
  }
}
