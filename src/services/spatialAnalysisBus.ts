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
 *   - collectAllVectorFeatures(seam): single ingestion seam
 *   - isValidBufferRadius / formatDistance helpers
 *
 * DEPENDENCIES:
 *   - @turf/turf (point, centroid, distance, booleanPointInPolygon,
 *     booleanIntersects, booleanWithin, buffer, bbox, kinks)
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

import * as turf from '@turf/turf';
import { isValidLngLat as domainIsValidLngLat, isNullIsland } from '@/types/domain';
import type { LngLatTuple } from '@/types/domain';
import { SpatialComputationService } from '@/services/SpatialComputationService';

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
  if (isNullIsland(coords)) {
    return { valid: false, reason: 'Null Island [0, 0] rejected per AGENTS.md §2.' };
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return { valid: false, reason: `Coordinate [${lng}, ${lat}] violates lng[-180,180] lat[-90,90].` };
  }
  if (!domainIsValidLngLat(coords)) {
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

/**
 * Calculates Vincenty geodesic distance on the WGS84 ellipsoid between two [lng, lat] points in meters.
 * Provides sub-meter accuracy across Cape Town (lat ~ -33.9° S, UTM Zone 34S).
 */
export function calculateGeodesicDistanceMeters(from: LngLatTuple, to: LngLatTuple): number {
  assertValidLngLat(from, 'geodesic distance from');
  assertValidLngLat(to, 'geodesic distance to');

  const [lon1, lat1] = from;
  const [lon2, lat2] = to;

  if (lon1 === lon2 && lat1 === lat2) return 0;

  // WGS84 ellipsoid parameters
  const a = 6378137.0; // semi-major axis in meters
  const f = 1 / 298.257223563; // flattening
  const b = (1 - f) * a;

  const L = (lon2 - lon1) * (Math.PI / 180);
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * (Math.PI / 180)));
  const U2 = Math.atan((1 - f) * Math.tan(lat2 * (Math.PI / 180)));

  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);

  let lambda = L;
  let lambdaP = 2 * Math.PI;
  let iterLimit = 100;
  let cosSqAlpha = 0, sinSigma = 0, cos2SigmaM = 0, cosSigma = 0, sigma = 0;

  while (Math.abs(lambda - lambdaP) > 1e-12 && --iterLimit > 0) {
    const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda);
    sinSigma = Math.sqrt(
      (cosU2 * sinLambda) * (cosU2 * sinLambda) +
      (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda) * (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda)
    );
    if (sinSigma === 0) return 0; // coincident points

    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;

    const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
    lambdaP = lambda;
    lambda = L + (1 - C) * f * sinAlpha * (
      sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM))
    );
  }

  if (iterLimit === 0) {
    return turf.distance(turf.point(from), turf.point(to), { units: 'meters' });
  }

  const uSq = cosSqAlpha * ((a * a - b * b) / (b * b));
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma = B * sinSigma * (
    cos2SigmaM + (B / 4) * (
      cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
      (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)
    )
  );

  return b * A * (sigma - deltaSigma);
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

  const categories: Record<string, unknown[]> = {};

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geomType = (feature.geometry as GeoJSON.Geometry).type;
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

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geomType = (feature.geometry as GeoJSON.Geometry).type;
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

  (allFeatures as Array<GeoJSON.Feature & { layer?: { id: string }; properties?: Record<string, unknown> }>).forEach((feature) => {
    try {
      if (!feature.geometry) return;
      const geom = feature.geometry as GeoJSON.Geometry;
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
  const steps = opts?.steps ?? 64;
  const units = (opts?.units as 'meters' | 'kilometers') ?? 'meters';
  // Turf buffer validates geometry internally; we guard self-intersection via validateGeometry
  const buffered = turf.buffer(turf.point(center), radiusInMeters, { units, steps });
  if (!buffered) return null;
  const geom = buffered.geometry as unknown as Record<string, unknown>;
  const topo = SpatialComputationService.validateGeometry(geom);
  if (!topo.isValid && topo.hasSelfIntersection) {
    throw new Error(`[Buffer] generated geometry self-intersects — topology integrity check failed.`);
  }
  return buffered as GeoJSON.Feature<GeoJSON.Polygon>;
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

/**
 * Single ingestion seam for all vector sources before selection/intersection.
 * Collects from: window.vectorActiveLayersData (ActiveVectorLayer), CADASTRE_PARCELS_STORE,
 * imported GeoJSON layers, user drawings (as Features), and optional mock fixtures.
 * All coordinates assumed EPSG:4326 [lng, lat].
 */
export function collectAllVectorFeatures(opts?: {
  includeMockFixtures?: boolean;
  importedLayers?: Array<{ id: string; geojson?: GeoJSON.FeatureCollection; features?: GeoJSON.Feature[] }>;
  drawings?: Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }>;
}): GeoJSON.Feature[] {
  const features: GeoJSON.Feature[] = [];

  // Live vector layers via global cache populated by ActiveVectorLayer
  try {
    const w = window as unknown as { vectorActiveLayersData?: Record<string, GeoJSON.FeatureCollection> };
    const activeData = w.vectorActiveLayersData;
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
  } catch {
    // ignore window access issues
  }

  // Imported GeoJSON layers
  if (opts?.importedLayers) {
    opts.importedLayers.forEach((layer) => {
      const fc = layer.geojson ?? (layer.features ? { type: 'FeatureCollection', features: layer.features } as GeoJSON.FeatureCollection : null);
      if (fc?.features) {
        fc.features.forEach((f) => {
          if ((f as GeoJSON.Feature).geometry) features.push(f as GeoJSON.Feature);
        });
      }
    });
  }

  // User drawings as features
  if (opts?.drawings) {
    opts.drawings.forEach((d) => {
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

  if (opts?.includeMockFixtures) {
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

  // Deduplicate by id/properties.OBJECTID keeping first occurrence
  const seen = new Set<string>();
  const deduped: GeoJSON.Feature[] = [];
  features.forEach((f) => {
    const id = String((f.id as string) ?? (f.properties as Record<string, unknown>)?.OBJECTID ?? (f.properties as Record<string, unknown>)?.ERF_NO ?? `${(f.geometry as GeoJSON.Geometry).type}-${(f.geometry as unknown as { coordinates: unknown }).coordinates}`);
    if (!seen.has(id)) {
      seen.add(id);
      deduped.push(f);
    }
  });

  return deduped;
}
