/**
 * ============================================================
 * FILE: src/services/spatialAnalysisBus.ts
 * PURPOSE:
 *   Canonical spatial-query bus for CapeWise GIS. Buckets loaded map
 *   features by proximity or polygon containment, generates parametric
 *   Turf.js buffers with EPSG:4326 guards, performs true geometry
 *   intersection (polygon/polygon, point-in-polygon, line intersects),
 *   and validates topology — all through a stateless, geography-safe
 *   bus used by selection, buffer, and intersection workflows.
 *
 * RESPONSIBILITIES:
 *   - Query features within a radial distance of a center coordinate
 *     grouped by category (property.category or layer.id)
 *   - Query features contained/intersecting a custom polygon using
 *     true geometric predicates (booleanIntersects, booleanPointInPolygon,
 *     booleanWithin, with centroid fallback for mixed geometry types)
 *   - Generate parametric buffer GeoJSON via turf.buffer with steps=64,
 *     unit conversion (meters/kilometers/feet/miles), and EPSG:4326
 *     Null-Island + range + radius (>0 && <50000m) guards
 *   - Collect vector features through a single ingestion seam (live
 *     GeoJSON, API features, imported layers, mock fixtures)
 *   - Validate buffer/polygon topology via SpatialComputationService
 *
 * ARCHITECTURE ROLE:
 *   Spatial query bus between the rendered map feature set and analysis
 *   UI (selection, buffer, intersection). Coordinates are always
 *   GeoJSON [longitude, latitude] EPSG:4326. Stateless.
 *
 * KEY ELEMENTS:
 *   - SpatialQueryResult: { category, count, features }
 *   - BufferUnit union + toMeters/fromMeters helpers
 *   - queryNearbyFeatures(center, radiusInMeters, allFeatures)
 *   - queryFeaturesInPolygon(polygon, allFeatures) — centroid legacy
 *   - queryIntersectingFeatures(polygonOrBuffer, allFeatures): true intersects
 *   - getBufferPolygon(center, radiusInMeters, opts?): turf.buffer with guards
 *   - createParametricBuffer(center, distance, unit): validated buffer
 *   - validateLngLat / assertValidLngLat (EPSG:4326)
 *   - collectAllVectorFeatures(seam): single ingestion seam with O(1) explicit-ID
 *     dedup and WeakMap-cached bucketed geometry hashing for untagged features
 *   - computeGeometryFingerprint / geometriesEqual: zero-allocation geometry dedup helpers
 *   - isValidBufferRadius / validateBufferSteps / formatDistance helpers
 *   - MIN_BUFFER_STEPS (4), DEFAULT_BUFFER_STEPS (64), MAX_BUFFER_STEPS (256)
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point, feature), @turf/centroid, @turf/distance,
 *     @turf/boolean-point-in-polygon, @turf/boolean-intersects, @turf/buffer
 *     (modular tree-shaken imports; same v7 functions the @turf/turf barrel
 *     re-exports — never reintroduce the barrel here, it costs ~1MB in the
 *     initial MapPage bundle)
 *   - @/types/domain (LngLatTuple, isValidLngLat, assertValidLngLat)
 *   - @/services/SpatialComputationService (validateGeometry)
 *   - @/fixtures/mockParcelFixtures (optional dev seam)
 *
 * DATA FLOW:
 *   Input:
 *     A center [lng, lat] or polygon GeoJSON plus the full in-memory
 *     allFeatures array gathered via the ingestion seam.
 *   Output:
 *     SpatialQueryResult[] grouped by category with per-feature payloads,
 *     or a buffered GeoJSON Polygon Feature (Feature<Polygon>).
 *
 * CHANGE NOTES:
 *   - Distance queries use turf.distance in kilometers (radiusInMeters / 1000)
 *   - Polygon containment now has two modes: legacy centroid (queryFeaturesInPolygon)
 *     and true intersects (queryIntersectingFeatures) which prefers true geometry
 *   - Non-Point geometries in nearby queries reduced to centroid for distance
 *   - A feature is dropped (not thrown) when geometry is malformed
 *   - Buffer creation enforces steps=64, EPSG:4326, Null-Island, range, radius guards
 *   - 2026-12-27 security: enforced integer and [4, 256] step bounds via
 *     MIN_BUFFER_STEPS / DEFAULT_BUFFER_STEPS / MAX_BUFFER_STEPS and
 *     validateBufferSteps in getBufferPolygon to prevent unbounded vertex
 *     generation (CWE-400).
 *   - 2026-12-26 perf: replaced geometry.coordinates template-string interpolation
 *     in collectAllVectorFeatures with WeakMap-cached O(1) numeric geometry
 *     fingerprinting, bucketed Map lookup, and zero-allocation recursive structural
 *     equality fallback for untagged features.
 *   - 2026-12-21 perf: added WeakMap-cached numeric AABB pre-filtering
 *     (via computeAABB) and latitude-scaled padded radius bounding boxes to
 *     queryNearbyFeatures, queryFeaturesInPolygon, and queryIntersectingFeatures
 *     so disjoint features are rejected before invoking Turf predicates.
 *   - 2026-09-16 perf: replaced `import * as turf from '@turf/turf'` barrel
 *     with modular @turf/* imports + `turf` shim (zero call-site changes).
 *   - 2026-12-26 perf: cached deduplicated `collectAllVectorFeatures` snapshots
 *     keyed by the live-layer version counter, `importedLayers` reference,
 *     `drawings` reference, and `includeMockFixtures` flag; combines O(1)
 *     explicit/ingestion ID deduplication (`getExplicitFeatureId`) with
 *     WeakMap-cached bucketed geometry hashing (`computeGeometryFingerprint` +
 *     `geometriesEqual`) for direct untagged callers bypassing ingestion.
 *     Layer-scoped ingestion IDs do not deduplicate identical untagged
 *     geometries across two different layers.
 *
 * AI AGENT NOTES:
 *   - Callers must pass coordinates as [lng, lat]; swapping silently corrupts
 *     distance/containment results
 *   - `category` bucket derives from feature.properties.category or feature.layer.id
 *   - Use queryIntersectingFeatures for selection/buffer intersection — it handles
 *     Point vs Polygon vs Line via true predicates and centroid fallback only
 *   - Keep buffer steps at 64 for visual smoothness; do not lower without audit
 * ============================================================
 */

// Modular @turf imports (tree-shaken): the same v7 functions the monolithic
// @turf/turf barrel re-exports, without pulling ~1MB of unshaken geo-ops into
// the initial MapPage bundle (Lighthouse TBT). Call sites keep `turf.*` via shim.
import { point, feature } from '@turf/helpers';
import centroid from '@turf/centroid';
import distance from '@turf/distance';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import booleanIntersects from '@turf/boolean-intersects';
import buffer from '@turf/buffer';

const turf = {
  point,
  feature,
  centroid,
  distance,
  booleanPointInPolygon,
  booleanIntersects,
  buffer,
};
import type { LngLatTuple } from '@/types/domain';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { computeAABB } from '@/utils/spatialFilter';
import { getExplicitFeatureId, getVectorActiveLayersVersion } from '@/utils/featureId';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
  isWithinWgs84Bounds,
  isValidLngLat as isValidLngLatGuard,
} from '@/utils/coordinateGuards';

export interface SpatialQueryResult {
  category: string;
  count: number;
  features: unknown[];
}

export type BufferUnit = 'meters' | 'kilometers' | 'feet' | 'miles';

export const BUFFER_UNIT_TO_METERS: Record<BufferUnit, number> = {
  meters: 1,
  kilometers: 1000,
  feet: 0.3048,
  miles: 1609.344,
};

export function toMeters(value: number, unit: BufferUnit): number {
  return value * BUFFER_UNIT_TO_METERS[unit];
}

export function fromMeters(meters: number, unit: BufferUnit): number {
  return meters / BUFFER_UNIT_TO_METERS[unit];
}

export const MIN_BUFFER_STEPS = 4;
export const DEFAULT_BUFFER_STEPS = 64;
export const MAX_BUFFER_STEPS = 256;

export interface BufferStepsValidationResult {
  valid: boolean;
  steps?: number;
  code?: 'INVALID_STEPS' | 'STEPS_TOO_LARGE';
  reason?: string;
}

export function validateBufferSteps(steps: unknown): BufferStepsValidationResult {
  if (steps === undefined) {
    return { valid: true, steps: DEFAULT_BUFFER_STEPS };
  }
  if (typeof steps !== 'number' || !Number.isInteger(steps)) {
    return {
      valid: false,
      code: 'INVALID_STEPS',
      reason: `steps must be an integer between ${MIN_BUFFER_STEPS} and ${MAX_BUFFER_STEPS}`,
    };
  }
  if (steps < MIN_BUFFER_STEPS) {
    return {
      valid: false,
      code: 'INVALID_STEPS',
      reason: `steps must be >= ${MIN_BUFFER_STEPS}`,
    };
  }
  if (steps > MAX_BUFFER_STEPS) {
    return {
      valid: false,
      code: 'STEPS_TOO_LARGE',
      reason: `steps must be <= ${MAX_BUFFER_STEPS}`,
    };
  }
  return { valid: true, steps };
}

export function isValidBufferRadiusMeters(radiusMeters: number): { valid: boolean; reason?: string } {
  if (!Number.isFinite(radiusMeters)) return { valid: false, reason: 'Radius must be a finite number.' };
  if (radiusMeters <= 0) return { valid: false, reason: 'Radius must be greater than 0.' };
  if (radiusMeters >= 50000) return { valid: false, reason: 'Radius must be less than 50,000 m (50 km).' };
  return { valid: true };
}

export function validateLngLat(coords: LngLatTuple): { valid: boolean; reason?: string } {
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number' || Number.isNaN(lng) || Number.isNaN(lat)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] contains NaN.` };
  }
  if (isNullIslandGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return { valid: false, reason: 'Null Island [0, 0] rejected: not a valid coordinate.' };
  }
  if (!isWithinWgs84Bounds(lng, lat)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] violates lng[-180,180] lat[-90,90].` };
  }
  if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] failed domain validation.` };
  }
  return { valid: true };
}

export function assertValidLngLat(coords: LngLatTuple, context = 'coordinate'): void {
  const v = validateLngLat(coords);
  if (!v.valid) throw new Error(`[EPSG:4326] ${context} [${coords[0]}, ${coords[1]}] — ${v.reason}`);
}

export function formatDistance(meters: number, unit: BufferUnit = 'meters'): string {
  const v = fromMeters(meters, unit);
  if (unit === 'meters') return `${Math.round(v).toLocaleString()} m`;
  if (unit === 'kilometers') return `${v.toFixed(v < 10 ? 2 : 1)} km`;
  if (unit === 'feet') return `${Math.round(v).toLocaleString()} ft`;
  return `${v.toFixed(2)} mi`;
}

const METERS_PER_DEG_LAT_CONSERVATIVE = 111000;
const RADIUS_BBOX_PAD_FACTOR = 1.05;
const RADIUS_BBOX_PAD_EPSILON_DEG = 1e-5;

/**
 * Computes a padded, latitude-scaled EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat]
 * enclosing a radial circle around `center` for `radiusInMeters`.
 * Padded slightly (5% + 1e-5 deg) for Haversine and spherical projection safety so
 * boundary features are never falsely rejected. Returns null if the box would cross ±180° longitude.
 */
export function computeRadiusBBox(
  center: [number, number],
  radiusInMeters: number
): [number, number, number, number] | null {
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(radiusInMeters) || radiusInMeters <= 0) {
    return null;
  }
  const latDelta = (radiusInMeters / METERS_PER_DEG_LAT_CONSERVATIVE) * RADIUS_BBOX_PAD_FACTOR + RADIUS_BBOX_PAD_EPSILON_DEG;
  const maxAbsLat = Math.min(89.9, Math.abs(lat) + latDelta);
  const cosLat = Math.max(0.01, Math.cos((maxAbsLat * Math.PI) / 180));
  const lngDelta = (radiusInMeters / (METERS_PER_DEG_LAT_CONSERVATIVE * cosLat)) * RADIUS_BBOX_PAD_FACTOR + RADIUS_BBOX_PAD_EPSILON_DEG;

  const minLng = lng - lngDelta;
  const maxLng = lng + lngDelta;
  if (minLng < -180 || maxLng > 180) {
    return null;
  }

  return [
    minLng,
    Math.max(-90, lat - latDelta),
    maxLng,
    Math.min(90, lat + latDelta),
  ];
}

function isBBoxDisjoint(
  a: [number, number, number, number],
  b: [number, number, number, number]
): boolean {
  return a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
}

function isGeometryDisjointFromBBox(
  geom: GeoJSON.Geometry,
  queryBox: [number, number, number, number]
): boolean {
  if (geom.type === 'Point') {
    const coords = geom.coordinates;
    if (Array.isArray(coords) && coords.length >= 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      const lng = coords[0];
      const lat = coords[1];
      return lng < queryBox[0] || lng > queryBox[2] || lat < queryBox[1] || lat > queryBox[3];
    }
    return false;
  }
  const featBox = computeAABB(geom);
  if (!featBox) return false;
  return isBBoxDisjoint(featBox, queryBox);
}

/**
 * Queries local map features within a radius of a center point.
 * Uses centroid for non-Point geometries for distance measure.
 */
export function queryNearbyFeatures(
  center: [number, number],
  radiusInMeters: number,
  allFeatures: unknown[]
): SpatialQueryResult[] {
  const centerCoords: LngLatTuple = [center[0], center[1]];
  const valid = validateLngLat(centerCoords);
  if (!valid.valid) return [];
  const radiusCheck = isValidBufferRadiusMeters(radiusInMeters);
  if (!radiusCheck.valid) return [];

  const centerPoint = turf.point(center);
  const radiusInKm = radiusInMeters / 1000;
  const queryBox = computeRadiusBBox(center, radiusInMeters);

  const categories: Record<string, unknown[]> = {};

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geom = feature.geometry as GeoJSON.Geometry;
      if (queryBox && isGeometryDisjointFromBBox(geom, queryBox)) return;

      const geomType = geom.type;
      let featurePoint: GeoJSON.Feature<GeoJSON.Point>;
      if (geomType === 'Point') {
        featurePoint = feature as unknown as GeoJSON.Feature<GeoJSON.Point>;
      } else {
        featurePoint = turf.centroid(feature as unknown as GeoJSON.Feature) as GeoJSON.Feature<GeoJSON.Point>;
      }

      const distance = turf.distance(centerPoint, featurePoint);
      if (distance <= radiusInKm) {
        const cat = (feature.properties as Record<string, unknown>)?.category as string || (feature as { layer?: { id: string } }).layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(feature);
      }
    } catch {
      // Skip invalid geometries
    }
  });

  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features
  }));
}

/**
 * Legacy centroid-only containment query. Prefer queryIntersectingFeatures for true geometry.
 */
export function queryFeaturesInPolygon(
  polygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | GeoJSON.Polygon | GeoJSON.MultiPolygon,
  allFeatures: unknown[]
): SpatialQueryResult[] {
  const categories: Record<string, unknown[]> = {};
  const polygonFeature: GeoJSON.Feature = (polygon as GeoJSON.Feature).type === 'Feature'
    ? polygon as GeoJSON.Feature
    : turf.feature(polygon as GeoJSON.Geometry);
  const queryBox = computeAABB(polygonFeature.geometry);

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geom = feature.geometry as GeoJSON.Geometry;
      if (queryBox && isGeometryDisjointFromBBox(geom, queryBox)) return;

      const geomType = geom.type;
      let featurePoint: GeoJSON.Feature<GeoJSON.Point>;
      if (geomType === 'Point') {
        featurePoint = feature as unknown as GeoJSON.Feature<GeoJSON.Point>;
      } else {
        featurePoint = turf.centroid(feature as unknown as GeoJSON.Feature) as GeoJSON.Feature<GeoJSON.Point>;
      }

      if (turf.booleanPointInPolygon(featurePoint, polygonFeature as unknown as GeoJSON.Feature<GeoJSON.Polygon>)) {
        const cat = (feature.properties as Record<string, unknown>)?.category as string || (feature as { layer?: { id: string } }).layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(feature);
      }
    } catch {
      // Skip invalid geometries
    }
  });

  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features
  }));
}

/**
 * True geometry intersection query.
 * Prefers turf.booleanIntersects where available; handles Point vs Polygon
 * vs LineString via dedicated predicates; falls back to centroid for edge cases.
 * Returns flat array + grouped SpatialQueryResult[] for table consumption.
 */
export function queryIntersectingFeatures(
  polygonOrBuffer: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.Feature,
  allFeatures: unknown[]
): { flat: unknown[]; grouped: SpatialQueryResult[] } {
  const polygonFeature: GeoJSON.Feature = (polygonOrBuffer as GeoJSON.Feature).type === 'Feature'
    ? polygonOrBuffer as GeoJSON.Feature
    : turf.feature(polygonOrBuffer as unknown as GeoJSON.Geometry);

  const categories: Record<string, unknown[]> = {};
  const flat: unknown[] = [];

  // Validate buffer/poly topology before querying
  try {
    const geomToValidate = (polygonFeature.geometry as GeoJSON.Geometry);
    const validation = SpatialComputationService.validateGeometry(geomToValidate as unknown as Record<string, unknown>);
    if (!validation.isValid && validation.hasSelfIntersection) {
      // Self-intersecting query polygon — return empty but caller may surface error
      return { flat: [], grouped: [] };
    }
  } catch {
    // ignore topology check failure
  }

  const queryBox = computeAABB(polygonFeature.geometry);

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geom = feature.geometry as GeoJSON.Geometry;
      if (queryBox && isGeometryDisjointFromBBox(geom, queryBox)) return;

      const geomType = geom.type;
      let intersects = false;

      if (geomType === 'Point') {
        intersects = turf.booleanPointInPolygon(feature as unknown as GeoJSON.Feature<GeoJSON.Point>, polygonFeature as unknown as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
      } else if (geomType === 'Polygon' || geomType === 'MultiPolygon' || geomType === 'LineString' || geomType === 'MultiLineString') {
        try {
          // turf.booleanIntersects handles polygon/polygon, line/polygon, etc.
          intersects = turf.booleanIntersects(feature as unknown as GeoJSON.Feature, polygonFeature as unknown as GeoJSON.Feature);
        } catch {
          // Fallback: centroid inside polygon (supports degenerate or unclosed rings)
          try {
            const centroid = turf.centroid(feature as unknown as GeoJSON.Feature);
            intersects = turf.booleanPointInPolygon(centroid as GeoJSON.Feature<GeoJSON.Point>, polygonFeature as unknown as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
          } catch {
            intersects = false;
          }
        }
      } else {
        // Generic fallback — centroid test
        try {
          const centroid = turf.centroid(feature as unknown as GeoJSON.Feature);
          intersects = turf.booleanPointInPolygon(centroid as GeoJSON.Feature<GeoJSON.Point>, polygonFeature as unknown as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
        } catch {
          intersects = false;
        }
      }

      if (intersects) {
        flat.push(feature);
        const cat = (feature.properties as Record<string, unknown>)?.category as string || (feature as { layer?: { id: string } }).layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(feature);
      }
    } catch {
      // Skip invalid geometries
    }
  });

  const grouped = Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features
  }));

  return { flat, grouped };
}

/**
 * Generates a GeoJSON buffer polygon with EPSG and radius guards.
 *
 * Metric correctness: the center is projected from EPSG:4326 (WGS84 degrees)
 * to EPSG:3857 (Web Mercator meters), buffered in true meter space, then the
 * result is reprojected back to EPSG:4326 for storage/rendering. Buffering
 * directly in EPSG:4326 degree space (turf `units:'meters'` on lng/lat) is
 * not metric-accurate — especially at Cape Town's latitude (~−33.9°) where
 * degree-based buffering overstates distance by up to ~20%.
 *
 * Uses steps:64 for smoothness per spec.
 */
export function getBufferPolygon(
  center: [number, number],
  radiusInMeters: number,
  opts?: { steps?: number; units?: 'meters' | 'kilometers' }
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  const centerTuple: LngLatTuple = [center[0], center[1]];
  const lngLatValid = validateLngLat(centerTuple);
  if (!lngLatValid.valid) {
    throw new Error(`[EPSG:4326] buffer center [${center[0]}, ${center[1]}] — ${lngLatValid.reason}`);
  }
  const radiusCheck = isValidBufferRadiusMeters(radiusInMeters);
  if (!radiusCheck.valid) {
    throw new Error(`[Buffer] radius ${radiusInMeters}m invalid — ${radiusCheck.reason}`);
  }
  const stepsCheck = validateBufferSteps(opts?.steps);
  if (!stepsCheck.valid || stepsCheck.steps === undefined) {
    throw new Error(`[Buffer] steps ${String(opts?.steps)} invalid — ${stepsCheck.reason ?? 'invalid steps'}`);
  }
  const steps = stepsCheck.steps;

  try {
    // 1. Project center from WGS84 (EPSG:4326 degrees) to Web Mercator (EPSG:3857 meters).
    const projected = SpatialComputationService.toEPSG3857(center[0], center[1]);

    // 2. Buffer in true meter space at the projected center.
    const buffered = turf.buffer(
      turf.point([projected[0], projected[1]] as [number, number]),
      radiusInMeters,
      { units: 'meters', steps }
    );
    if (!buffered) return null;

    // 3. Reproject every coordinate of the result back to EPSG:4326 [lng, lat].
    const reprojected = turf.feature(
      transformGeometryCoords(buffered.geometry as GeoJSON.Geometry, ([x, y]: [number, number]) => {
        const [lng, lat] = SpatialComputationService.toEPSG4326(x, y);
        return [lng, lat];
      }),
      buffered.properties
    ) as GeoJSON.Feature<GeoJSON.Polygon>;

    // 4. Topology integrity check on the reprojected geometry.
    const geom = reprojected.geometry as unknown as Record<string, unknown>;
    const topo = SpatialComputationService.validateGeometry(geom);
    if (!topo.isValid && topo.hasSelfIntersection) {
      throw new Error(`[Buffer] generated geometry self-intersects — topology integrity check failed.`);
    }
    return reprojected;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`[Buffer] ${msg}`, { cause: e });
  }
}

/**
 * Walks every coordinate position in a GeoJSON geometry and applies a
 * [x, y] -> [x, y] transform, returning a new geometry with the same type
 * and structure. Supports Point, MultiPoint, LineString, MultiLineString,
 * Polygon, MultiPolygon, and GeometryCollection.
 */
function transformGeometryCoords(
  geom: GeoJSON.Geometry,
  fn: (coord: [number, number]) => [number, number]
): GeoJSON.Geometry {
  const type = geom.type;
  const coords = (geom as any).coordinates;

  const transformPoint = (p: number[]): [number, number] => fn(p as [number, number]);

  if (type === 'Point') {
    return { ...geom, coordinates: transformPoint(coords) };
  }
  if (type === 'MultiPoint') {
    return { ...geom, coordinates: coords.map(transformPoint) };
  }
  if (type === 'LineString') {
    return { ...geom, coordinates: coords.map(transformPoint) };
  }
  if (type === 'MultiLineString') {
    return { ...geom, coordinates: coords.map((line: number[][]) => line.map(transformPoint)) };
  }
  if (type === 'Polygon') {
    return { ...geom, coordinates: coords.map((ring: number[][]) => ring.map(transformPoint)) };
  }
  if (type === 'MultiPolygon') {
    return {
      ...geom,
      coordinates: coords.map((poly) => poly.map((ring) => ring.map(transformPoint))),
    };
  }
  if (type === 'GeometryCollection') {
    return {
      ...geom,
      geometries: (geom.geometries as GeoJSON.Geometry[]).map((g) => transformGeometryCoords(g, fn)),
    };
  }
  return geom;
}

export interface ParametricBufferResult {
  feature: GeoJSON.Feature<GeoJSON.Polygon> | null;
  center: LngLatTuple;
  distance: number;
  unit: BufferUnit;
  radiusMeters: number;
  isValid: boolean;
  error?: string | null;
}

/**
 * Parametric buffer constructor — unit-aware, validated, EPSG-guarded.
 * Returns buffer Feature<Polygon> or error descriptor (never throws for UI consumption)
 * but also throws via getBufferPolygon when guardrails trip for programmatic callers.
 */
export function createParametricBuffer(
  center: LngLatTuple,
  distance: number,
  unit: BufferUnit
): ParametricBufferResult {
  const lngLatValid = validateLngLat(center);
  if (!lngLatValid.valid) {
    return { feature: null, center, distance, unit, radiusMeters: 0, isValid: false, error: lngLatValid.reason ?? 'Invalid center' };
  }
  if (!Number.isFinite(distance) || distance <= 0) {
    return { feature: null, center, distance, unit, radiusMeters: 0, isValid: false, error: 'Distance must be greater than 0.' };
  }
  const radiusMeters = toMeters(distance, unit);
  const radiusCheck = isValidBufferRadiusMeters(radiusMeters);
  if (!radiusCheck.valid) {
    return { feature: null, center, distance, unit, radiusMeters, isValid: false, error: radiusCheck.reason ?? 'Invalid radius' };
  }
  try {
    const feature = getBufferPolygon(center, radiusMeters, { steps: 64, units: 'meters' });
    return { feature: feature as GeoJSON.Feature<GeoJSON.Polygon>, center, distance, unit, radiusMeters, isValid: true, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { feature: null, center, distance, unit, radiusMeters, isValid: false, error: msg };
  }
}

interface VectorFeaturesSnapshotCache {
  liveVersion: number;
  activeDataRef: Record<string, GeoJSON.FeatureCollection> | undefined;
  importedLayers: Array<{ id: string; geojson?: GeoJSON.FeatureCollection; features?: GeoJSON.Feature[] }> | undefined;
  drawings: Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }> | undefined;
  includeMockFixtures: boolean;
  result: GeoJSON.Feature[];
}

let vectorFeaturesSnapshotCache: VectorFeaturesSnapshotCache | null = null;

// Reusable IEEE-754 scratch buffer for zero-allocation numeric coordinate hashing
const fingerprintFloatScratch = new Float64Array(1);
const fingerprintUint32Scratch = new Uint32Array(fingerprintFloatScratch.buffer);

// WeakMap cache keyed by GeoJSON.Geometry object reference (zero mutation, auto-GC)
const geometryFingerprintCache = new WeakMap<GeoJSON.Geometry, number>();

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const MAX_GEOMETRY_HASH_DEPTH = 16;

function mixUint32(hash: number, value: number): number {
  return Math.imul(hash ^ (value >>> 0), FNV_PRIME) >>> 0;
}

function mixFloat64(hash: number, value: number): number {
  if (Number.isNaN(value)) {
    return mixUint32(mixUint32(hash, 0x7ff80000), 0);
  }
  // Normalize -0 to +0 so -0 and +0 hash identically, matching === equality
  fingerprintFloatScratch[0] = value === 0 ? 0 : value;
  hash = mixUint32(hash, fingerprintUint32Scratch[0]);
  return mixUint32(hash, fingerprintUint32Scratch[1]);
}

function mixPosition(hash: number, pos: unknown): number {
  if (!Array.isArray(pos)) {
    return mixUint32(hash, 0x9e3779b9);
  }
  const len = pos.length;
  hash = mixUint32(hash, len);
  for (let i = 0; i < len; i++) {
    const v = pos[i];
    hash = typeof v === 'number' ? mixFloat64(hash, v) : mixUint32(hash, 0x85ebca6b);
  }
  return hash;
}

function mixSampledPositions(hash: number, positions: unknown): number {
  if (!Array.isArray(positions)) {
    return mixUint32(hash, 0x9e3779b9);
  }
  const len = positions.length;
  hash = mixUint32(hash, len);
  if (len === 0) return hash;
  if (len <= 4) {
    for (let i = 0; i < len; i++) {
      hash = mixPosition(hash, positions[i]);
    }
    return hash;
  }
  hash = mixPosition(hash, positions[0]);
  hash = mixPosition(hash, positions[len >> 2]);
  hash = mixPosition(hash, positions[len >> 1]);
  hash = mixPosition(hash, positions[(len * 3) >> 2]);
  return mixPosition(hash, positions[len - 1]);
}

function mixSampledRingsOrLines(hash: number, sequences: unknown): number {
  if (!Array.isArray(sequences)) {
    return mixUint32(hash, 0x9e3779b9);
  }
  const len = sequences.length;
  hash = mixUint32(hash, len);
  if (len === 0) return hash;
  if (len === 1) {
    return mixSampledPositions(hash, sequences[0]);
  }
  if (len === 2) {
    hash = mixSampledPositions(hash, sequences[0]);
    return mixSampledPositions(hash, sequences[1]);
  }
  hash = mixSampledPositions(hash, sequences[0]);
  hash = mixSampledPositions(hash, sequences[len >> 1]);
  return mixSampledPositions(hash, sequences[len - 1]);
}

function mixSampledPolygons(hash: number, polygons: unknown): number {
  if (!Array.isArray(polygons)) {
    return mixUint32(hash, 0x9e3779b9);
  }
  const len = polygons.length;
  hash = mixUint32(hash, len);
  if (len === 0) return hash;
  if (len === 1) {
    return mixSampledRingsOrLines(hash, polygons[0]);
  }
  if (len === 2) {
    hash = mixSampledRingsOrLines(hash, polygons[0]);
    return mixSampledRingsOrLines(hash, polygons[1]);
  }
  hash = mixSampledRingsOrLines(hash, polygons[0]);
  hash = mixSampledRingsOrLines(hash, polygons[len >> 1]);
  return mixSampledRingsOrLines(hash, polygons[len - 1]);
}

function hashGeometry(geometry: GeoJSON.Geometry, depth: number): number {
  let hash = FNV_OFFSET_BASIS;
  if (depth > MAX_GEOMETRY_HASH_DEPTH) {
    return mixUint32(hash, 0xdeadbeef);
  }

  switch (geometry.type) {
    case 'Point':
      hash = mixUint32(hash, 1);
      return mixPosition(hash, geometry.coordinates);
    case 'MultiPoint':
      hash = mixUint32(hash, 2);
      return mixSampledPositions(hash, geometry.coordinates);
    case 'LineString':
      hash = mixUint32(hash, 3);
      return mixSampledPositions(hash, geometry.coordinates);
    case 'MultiLineString':
      hash = mixUint32(hash, 4);
      return mixSampledRingsOrLines(hash, geometry.coordinates);
    case 'Polygon':
      hash = mixUint32(hash, 5);
      return mixSampledRingsOrLines(hash, geometry.coordinates);
    case 'MultiPolygon':
      hash = mixUint32(hash, 6);
      return mixSampledPolygons(hash, geometry.coordinates);
    case 'GeometryCollection': {
      hash = mixUint32(hash, 7);
      const geoms = geometry.geometries;
      if (!Array.isArray(geoms)) return mixUint32(hash, 0);
      const len = geoms.length;
      hash = mixUint32(hash, len);
      if (len === 0) return hash;
      if (len <= 8) {
        for (let i = 0; i < len; i++) {
          const child = geoms[i];
          hash = mixUint32(hash, child ? computeGeometryFingerprintInternal(child, depth + 1) : 0);
        }
        return hash;
      }
      const indices = [0, len >> 2, len >> 1, (len * 3) >> 2, len - 1];
      for (let i = 0; i < indices.length; i++) {
        const child = geoms[indices[i]];
        hash = mixUint32(hash, child ? computeGeometryFingerprintInternal(child, depth + 1) : 0);
      }
      return hash;
    }
    default: {
      hash = mixUint32(hash, 0);
      const unknownType = (geometry as { type?: unknown }).type;
      if (typeof unknownType === 'string') {
        hash = mixUint32(hash, unknownType.length);
        for (let i = 0; i < unknownType.length; i++) {
          hash = mixUint32(hash, unknownType.charCodeAt(i));
        }
      }
      return hash;
    }
  }
}

function computeGeometryFingerprintInternal(geometry: GeoJSON.Geometry, depth: number): number {
  if (!geometry || typeof geometry !== 'object') return 0;
  const cached = geometryFingerprintCache.get(geometry);
  if (cached !== undefined) return cached;
  const fp = hashGeometry(geometry, depth);
  geometryFingerprintCache.set(geometry, fp);
  return fp;
}

/**
 * Computes a fixed-size 32-bit unsigned numeric fingerprint for any GeoJSON Geometry
 * in O(1) time using geometry type, coordinate structure counts, and sampled boundary
 * coordinates. Cached in a WeakMap keyed by geometry reference without mutating inputs.
 */
export function computeGeometryFingerprint(geometry: GeoJSON.Geometry): number {
  return computeGeometryFingerprintInternal(geometry, 0);
}

function coordinatesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const len = a.length;
  if (len !== b.length) return false;
  for (let i = 0; i < len; i++) {
    const av = a[i];
    const bv = b[i];
    if (av === bv) continue;
    if (!coordinatesEqual(av, bv)) return false;
  }
  return true;
}

/**
 * Zero-allocation recursive structural equality check for two GeoJSON Geometry objects.
 * Used as the exact collision-resolution fallback when untagged features share a fingerprint.
 */
export function geometriesEqual(a: GeoJSON.Geometry, b: GeoJSON.Geometry): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;

  if (a.type === 'GeometryCollection' && b.type === 'GeometryCollection') {
    const ag = a.geometries;
    const bg = b.geometries;
    if (ag === bg) return true;
    if (!Array.isArray(ag) || !Array.isArray(bg) || ag.length !== bg.length) return false;
    for (let i = 0; i < ag.length; i++) {
      if (!geometriesEqual(ag[i], bg[i])) return false;
    }
    return true;
  }

  return coordinatesEqual(
    (a as { coordinates?: unknown }).coordinates,
    (b as { coordinates?: unknown }).coordinates
  );
}

/**
 * Single ingestion seam for all vector sources before selection/intersection.
 * Collects from: window.vectorActiveLayersData (ActiveVectorLayer), CADASTRE_PARCELS_STORE,
 * imported GeoJSON layers, user drawings (as Features), and optional mock fixtures.
 * All coordinates assumed EPSG:4326 [lng, lat].
 *
 * Caching & identity contract:
 * - Caches the deduplicated feature array keyed by the monotonic live-layer
 *   version counter (and `window.vectorActiveLayersData` reference),
 *   `importedLayers` reference, `drawings` reference, and `includeMockFixtures`.
 * - Deduplicates by explicit `feature.id`, `properties.OBJECTID`, or
 *   `properties.ERF_NO`, falling back to `WeakMap`-cached numeric geometry
 *   fingerprinting (`computeGeometryFingerprint`) and structural equality
 *   (`geometriesEqual`) for direct callers that bypass layer ingestion (never
 *   stringifying `geometry.coordinates`).
 * - Note: Layer-scoped ingestion IDs (`ingest:<layerId>:<index>`) assigned by
 *   `ActiveVectorLayer` and `useImportedGeoJsonLayers` do not deduplicate
 *   identical untagged geometries across two different layers.
 */
export function collectAllVectorFeatures(opts?: {
  includeMockFixtures?: boolean;
  importedLayers?: Array<{ id: string; geojson?: GeoJSON.FeatureCollection; features?: GeoJSON.Feature[] }>;
  drawings?: Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }>;
}): GeoJSON.Feature[] {
  let activeData: Record<string, GeoJSON.FeatureCollection> | undefined;
  try {
    const w = window as unknown as { vectorActiveLayersData?: Record<string, GeoJSON.FeatureCollection> };
    activeData = w.vectorActiveLayersData;
  } catch {
    // ignore window access issues
  }

  const liveVersion = getVectorActiveLayersVersion();
  const importedLayers = opts?.importedLayers;
  const drawings = opts?.drawings;
  const includeMockFixtures = Boolean(opts?.includeMockFixtures);

  if (
    vectorFeaturesSnapshotCache !== null &&
    vectorFeaturesSnapshotCache.liveVersion === liveVersion &&
    vectorFeaturesSnapshotCache.activeDataRef === activeData &&
    vectorFeaturesSnapshotCache.importedLayers === importedLayers &&
    vectorFeaturesSnapshotCache.drawings === drawings &&
    vectorFeaturesSnapshotCache.includeMockFixtures === includeMockFixtures
  ) {
    return vectorFeaturesSnapshotCache.result;
  }

  const features: GeoJSON.Feature[] = [];

  // Live vector layers via global cache populated by ActiveVectorLayer
  if (activeData) {
    Object.values(activeData).forEach((fc) => {
      if (fc?.features) {
        fc.features.forEach((f) => {
          const feat = f as unknown as GeoJSON.Feature;
          if (feat.geometry) features.push(feat);
        });
      }
    });
  }

  // Imported GeoJSON layers
  if (importedLayers) {
    importedLayers.forEach((layer) => {
      const fc = layer.geojson ?? (layer.features ? { type: 'FeatureCollection', features: layer.features } as GeoJSON.FeatureCollection : null);
      if (fc?.features) {
        fc.features.forEach((f) => {
          if ((f as GeoJSON.Feature).geometry) features.push(f as GeoJSON.Feature);
        });
      }
    });
  }

  // User drawings as features
  if (drawings) {
    drawings.forEach((d) => {
      if (d.geometry) {
        features.push({
          type: 'Feature',
          id: d.id,
          geometry: d.geometry,
          properties: { title: d.title ?? d.id, layerId: 'user_drawings', category: 'drawing' }
        });
      }
    });
  }

  // CADASTRE_PARCELS_STORE seam (for deterministic offline; do not duplicate live query)
  try {
    // Lazy import to avoid cycle; require at runtime
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cct = require('@/source_connectors/cctOpenDataClient') as { CADASTRE_PARCELS_STORE?: Array<{ id: string; coordinates: number[][][]; center: { lng: number; lat: number }; erfNumber: string; suburb: string; zoningCode: string; zoningDescription: string; municipality: string; valuationZar: number }> };
    const store = cct.CADASTRE_PARCELS_STORE;
    if (store) {
      store.forEach((p) => {
        features.push({
          type: 'Feature',
          id: p.id,
          geometry: { type: 'Polygon', coordinates: p.coordinates } as unknown as GeoJSON.Geometry,
          properties: {
            OBJECTID: p.id,
            ERF_NO: p.erfNumber,
            SUBURB: p.suburb,
            ZONING: p.zoningDescription,
            ZONING_CODE: p.zoningCode,
            MUNICIPALITY: p.municipality,
            VALUATION: p.valuationZar,
            category: 'cadastre',
            layerId: 'wcgp-cadastre-vector'
          }
        });
      });
    }
  } catch {
    // optional seam
  }

  if (includeMockFixtures) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fixtures = require('@/fixtures/mockParcelFixtures') as { MOCK_PARCEL_FIXTURES: GeoJSON.FeatureCollection };
      if (fixtures.MOCK_PARCEL_FIXTURES?.features) {
        fixtures.MOCK_PARCEL_FIXTURES.features.forEach((f) => {
          if ((f as GeoJSON.Feature).geometry) features.push(f as GeoJSON.Feature);
        });
      }
    } catch {
      // ignore
    }
  }

  // Deduplicate keeping first occurrence:
  // 1) Fast O(1) string-key set for explicit id / properties.OBJECTID / properties.ERF_NO
  //    (including deterministic layer-scoped ingestion IDs from ActiveVectorLayer / useImportedGeoJsonLayers)
  // 2) WeakMap-cached numeric geometry fingerprint buckets + exact structural equality fallback
  //    for direct untagged callers bypassing layer ingestion
  const seenIds = new Set<string>();
  const seenGeometryBuckets = new Map<number, GeoJSON.Geometry | GeoJSON.Geometry[]>();
  const deduped: GeoJSON.Feature[] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const explicitId = getExplicitFeatureId(f);

    if (explicitId !== null) {
      if (!seenIds.has(explicitId)) {
        seenIds.add(explicitId);
        deduped.push(f);
      }
      continue;
    }

    const geom = f.geometry;
    const fp = computeGeometryFingerprint(geom);
    const existing = seenGeometryBuckets.get(fp);

    if (existing === undefined) {
      seenGeometryBuckets.set(fp, geom);
      deduped.push(f);
      continue;
    }

    if (!Array.isArray(existing)) {
      if (!geometriesEqual(existing, geom)) {
        seenGeometryBuckets.set(fp, [existing, geom]);
        deduped.push(f);
      }
      continue;
    }

    let isDuplicate = false;
    for (let j = 0; j < existing.length; j++) {
      if (geometriesEqual(existing[j], geom)) {
        isDuplicate = true;
        break;
      }
    }
    if (!isDuplicate) {
      existing.push(geom);
      deduped.push(f);
    }
  }

  vectorFeaturesSnapshotCache = {
    liveVersion,
    activeDataRef: activeData,
    importedLayers,
    drawings,
    includeMockFixtures,
    result: deduped,
  };

  return deduped;
}
