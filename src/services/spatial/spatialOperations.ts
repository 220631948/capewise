/**
 * ============================================================
 * FILE: src/services/spatial/spatialOperations.ts
 * PURPOSE:
 *   Pure server-side spatial validation and deterministic Turf.js v7
 *   computation helpers (buffer, intersect, distance) shared by synchronous
 *   spatial HTTP routes and asynchronous SpatialJobService workers.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] bounds and Null-Island [0, 0] rejection
 *   - Recursively validate every coordinate position across Point, MultiPoint,
 *     LineString, MultiLineString, Polygon, MultiPolygon, and GeometryCollection
 *   - Compute radial metric buffers via getBufferPolygon
 *   - Compute polygon intersections using @turf/intersect v7 FeatureCollection API
 *   - Compute point-to-point distances in kilometers and meters
 *   - Emit canonical spatial provenance metadata
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial domain utility consumed by src/server/routes/spatialRoutes.ts
 *   and src/services/spatial/SpatialJobService.ts.
 *
 * KEY ELEMENTS:
 *   - SpatialValidationError, SpatialProvenance
 *   - spatialProvenance()
 *   - assertSpatialCoord(), assertValidGeoJsonGeometry(), assertValidGeoJsonFeature()
 *   - computeSpatialBuffer(), computeSpatialIntersection(), computeSpatialDistance()
 *
 * DEPENDENCIES:
 *   - @turf/intersect, @turf/boolean-intersects, @turf/distance, @turf/helpers
 *   - ../spatialAnalysisBus.ts (getBufferPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     Raw request/job coordinates, radii, and GeoJSON Features in EPSG:4326.
 *   Output:
 *     Validated EPSG:4326 GeoJSON Features, distance metrics, and provenance;
 *     throws SpatialValidationError (HTTP 400/422) on invalid geometry/coords.
 *
 * CHANGE NOTES:
 *   - Uses modular @turf/* subpackages only (never the @turf/turf barrel).
 *   - Calls @turf/intersect v7 with featureCollection([feature1, feature2])
 *     without `as any` casts or empty catch blocks.
 *   - Bounds GeometryCollection recursion depth to 16 to prevent stack overflow.
 *
 * AI AGENT NOTES:
 *   - Always exchange coordinates in EPSG:4326 [lng, lat] order.
 *   - Never relax Null-Island [0, 0] or EPSG:4326 bounds rejection.
 * ============================================================
 */

import intersect from '@turf/intersect';
import booleanIntersects from '@turf/boolean-intersects';
import distance from '@turf/distance';
import { featureCollection, point as turfPoint } from '@turf/helpers';
import { getBufferPolygon } from '../spatialAnalysisBus.ts';

export class SpatialValidationError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SpatialValidationError';
    this.status = status;
    this.code = code;
  }
}

export interface SpatialProvenance {
  source: string;
  provider: string;
  retrievedAt: string;
  crs: 'EPSG:4326';
  confidence: number;
  limitation: string;
}

export function spatialProvenance(): SpatialProvenance {
  return {
    source: 'capewise-spatial-engine',
    provider: 'capewise',
    retrievedAt: new Date().toISOString(),
    crs: 'EPSG:4326',
    confidence: 1.0,
    limitation:
      'Deterministic Turf.js buffer/intersection/distance; metric buffer projects EPSG:4326 -> EPSG:3857 then reprojects (Web Mercator distance distortion at extreme latitudes). Results are advisory, not statutory.',
  };
}

const MAX_GEOMETRY_RECURSION_DEPTH = 16;

/**
 * Validate a [lng, lat] pair per EPSG:4326 contract with Null-Island rejection.
 */
export function assertSpatialCoord(coord: unknown, label: string): [number, number] {
  if (!Array.isArray(coord) || coord.length !== 2) {
    throw new SpatialValidationError(
      `${label} must be a [longitude, latitude] pair`,
      400,
      'INVALID_COORDINATES'
    );
  }
  const [lng, lat] = coord as [unknown, unknown];
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat)
  ) {
    throw new SpatialValidationError(
      `${label} must contain finite numbers`,
      400,
      'INVALID_COORDINATES'
    );
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
    throw new SpatialValidationError(
      `Null-Island [0,0] rejected for ${label}`,
      400,
      'NULL_ISLAND_REJECTED'
    );
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new SpatialValidationError(
      `${label} [${lng}, ${lat}] violates EPSG:4326 bounds`,
      400,
      'OUT_OF_BOUNDS'
    );
  }
  return [lng, lat];
}

function assertNonEmptyArray(value: unknown, label: string, minLength = 1): unknown[] {
  if (!Array.isArray(value) || value.length < minLength) {
    throw new SpatialValidationError(
      `${label} must be an array with at least ${minLength} element${minLength === 1 ? '' : 's'}`,
      400,
      'INVALID_GEOMETRY'
    );
  }
  return value;
}

/**
 * Recursively validate every coordinate position in any GeoJSON Geometry
 * (Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection).
 */
export function assertValidGeoJsonGeometry(
  geom: unknown,
  label: string,
  depth = 0
): GeoJSON.Geometry {
  if (depth > MAX_GEOMETRY_RECURSION_DEPTH) {
    throw new SpatialValidationError(
      `${label} exceeds maximum GeometryCollection nesting depth`,
      400,
      'INVALID_GEOMETRY'
    );
  }
  if (!geom || typeof geom !== 'object') {
    throw new SpatialValidationError(`${label} geometry must be an object`, 400, 'INVALID_GEOMETRY');
  }

  const record = geom as Record<string, unknown>;
  const type = record.type;

  switch (type) {
    case 'Point': {
      assertSpatialCoord(record.coordinates, `${label} Point coordinates`);
      return geom as GeoJSON.Point;
    }
    case 'MultiPoint': {
      const coords = assertNonEmptyArray(record.coordinates, `${label} MultiPoint coordinates`);
      for (let i = 0; i < coords.length; i++) {
        assertSpatialCoord(coords[i], `${label} MultiPoint coordinates[${i}]`);
      }
      return geom as GeoJSON.MultiPoint;
    }
    case 'LineString': {
      const coords = assertNonEmptyArray(record.coordinates, `${label} LineString coordinates`, 2);
      for (let i = 0; i < coords.length; i++) {
        assertSpatialCoord(coords[i], `${label} LineString coordinates[${i}]`);
      }
      return geom as GeoJSON.LineString;
    }
    case 'MultiLineString': {
      const lines = assertNonEmptyArray(record.coordinates, `${label} MultiLineString coordinates`);
      for (let i = 0; i < lines.length; i++) {
        const line = assertNonEmptyArray(lines[i], `${label} MultiLineString line[${i}]`, 2);
        for (let j = 0; j < line.length; j++) {
          assertSpatialCoord(line[j], `${label} MultiLineString line[${i}][${j}]`);
        }
      }
      return geom as GeoJSON.MultiLineString;
    }
    case 'Polygon': {
      const rings = assertNonEmptyArray(record.coordinates, `${label} Polygon rings`);
      for (let i = 0; i < rings.length; i++) {
        const ring = assertNonEmptyArray(rings[i], `${label} Polygon ring[${i}]`, 4);
        for (let j = 0; j < ring.length; j++) {
          assertSpatialCoord(ring[j], `${label} Polygon ring[${i}][${j}]`);
        }
      }
      return geom as GeoJSON.Polygon;
    }
    case 'MultiPolygon': {
      const polygons = assertNonEmptyArray(record.coordinates, `${label} MultiPolygon coordinates`);
      for (let p = 0; p < polygons.length; p++) {
        const rings = assertNonEmptyArray(polygons[p], `${label} MultiPolygon polygon[${p}]`);
        for (let r = 0; r < rings.length; r++) {
          const ring = assertNonEmptyArray(rings[r], `${label} MultiPolygon polygon[${p}] ring[${r}]`, 4);
          for (let j = 0; j < ring.length; j++) {
            assertSpatialCoord(ring[j], `${label} MultiPolygon polygon[${p}] ring[${r}][${j}]`);
          }
        }
      }
      return geom as GeoJSON.MultiPolygon;
    }
    case 'GeometryCollection': {
      const geometries = assertNonEmptyArray(record.geometries, `${label} GeometryCollection geometries`);
      for (let i = 0; i < geometries.length; i++) {
        assertValidGeoJsonGeometry(geometries[i], `${label} GeometryCollection[${i}]`, depth + 1);
      }
      return geom as GeoJSON.GeometryCollection;
    }
    default:
      throw new SpatialValidationError(
        `${label} has unsupported GeoJSON geometry type: ${String(type)}`,
        400,
        'INVALID_GEOMETRY'
      );
  }
}

export function assertValidGeoJsonFeature(feature: unknown, label: string): GeoJSON.Feature {
  if (!feature || typeof feature !== 'object') {
    throw new SpatialValidationError(
      `${label} must be a GeoJSON Feature with geometry`,
      400,
      'INVALID_FEATURES'
    );
  }
  const record = feature as Record<string, unknown>;
  if (!record.geometry || typeof record.geometry !== 'object') {
    throw new SpatialValidationError(
      `${label} must include a valid geometry`,
      400,
      'INVALID_FEATURES'
    );
  }
  assertValidGeoJsonGeometry(record.geometry, label);
  return {
    type: 'Feature',
    properties:
      record.properties && typeof record.properties === 'object'
        ? (record.properties as GeoJSON.GeoJsonProperties)
        : {},
    geometry: record.geometry as GeoJSON.Geometry,
  };
}

function isPolygonalFeature(
  feature: GeoJSON.Feature
): feature is GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  return feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon';
}

export function validateBufferParams(
  center: unknown,
  radiusMeters: unknown,
  steps?: unknown
): { center: [number, number]; radiusMeters: number; steps: number } {
  const validCenter = assertSpatialCoord(center, 'center');
  if (typeof radiusMeters !== 'number' || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new SpatialValidationError('radiusMeters must be > 0', 400, 'INVALID_RADIUS');
  }
  if (radiusMeters > 50000) {
    throw new SpatialValidationError(
      'radiusMeters must be <= 50000 (50 km)',
      400,
      'RADIUS_TOO_LARGE'
    );
  }
  const resolvedSteps = steps === undefined ? 64 : Number(steps);
  if (!Number.isInteger(resolvedSteps) || resolvedSteps < 8 || resolvedSteps > 256) {
    throw new SpatialValidationError(
      'steps must be an integer between 8 and 256',
      400,
      'INVALID_STEPS'
    );
  }
  return { center: validCenter, radiusMeters, steps: resolvedSteps };
}

export function computeSpatialBuffer(
  center: unknown,
  radiusMeters: unknown,
  steps?: unknown
): {
  feature: GeoJSON.Feature<GeoJSON.Polygon>;
  center: [number, number];
  radiusMeters: number;
} {
  const validated = validateBufferParams(center, radiusMeters, steps);
  const bufferFeature = getBufferPolygon(validated.center, validated.radiusMeters, {
    steps: validated.steps,
    units: 'meters',
  });
  if (!bufferFeature) {
    throw new SpatialValidationError('Buffer generation failed', 500, 'BUFFER_FAILED');
  }
  return {
    feature: bufferFeature,
    center: validated.center,
    radiusMeters: validated.radiusMeters,
  };
}

export function computeSpatialIntersection(
  rawFeature1: unknown,
  rawFeature2: unknown
): {
  intersects: boolean;
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
} {
  if (
    !rawFeature1 ||
    typeof rawFeature1 !== 'object' ||
    !(rawFeature1 as Record<string, unknown>).geometry ||
    !rawFeature2 ||
    typeof rawFeature2 !== 'object' ||
    !(rawFeature2 as Record<string, unknown>).geometry
  ) {
    throw new SpatialValidationError(
      'Both feature1 and feature2 with geometry are required',
      400,
      'INVALID_FEATURES'
    );
  }

  const feature1 = assertValidGeoJsonFeature(rawFeature1, 'feature1');
  const feature2 = assertValidGeoJsonFeature(rawFeature2, 'feature2');

  const intersects = booleanIntersects(feature1, feature2);
  let resultFeature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null = null;

  if (intersects && isPolygonalFeature(feature1) && isPolygonalFeature(feature2)) {
    try {
      const fc = featureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>([feature1, feature2]);
      resultFeature = intersect(fc);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new SpatialValidationError(
        `Polygon intersection computation failed: ${message}`,
        422,
        'INTERSECT_COMPUTATION_FAILED',
        { cause: err }
      );
    }
  }

  return { intersects, feature: resultFeature };
}

export function computeSpatialDistance(
  rawPoint1: unknown,
  rawPoint2: unknown
): {
  point1: [number, number];
  point2: [number, number];
  distanceMeters: number;
  distanceKilometers: number;
} {
  const point1 = assertSpatialCoord(rawPoint1, 'point1');
  const point2 = assertSpatialCoord(rawPoint2, 'point2');
  const distanceKilometers = distance(turfPoint(point1), turfPoint(point2));
  const distanceMeters = distanceKilometers * 1000;
  return {
    point1,
    point2,
    distanceMeters,
    distanceKilometers,
  };
}
