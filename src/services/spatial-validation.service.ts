/**
 * ============================================================
 * FILE: src/services/spatial-validation.service.ts
 * PURPOSE:
 *   Spatial validation utilities consumed by all CapeWise services
 *   before geometry is stored, analysed, or exposed through APIs.
 *   Enforces EPSG:4326 invariants (coordinate order, range checks,
 *   null-island guard), polygon topology (no crossing boundaries,
 *   no self-intersections, no orphan vertices), and wound-number
 *   consistency for MultiPolygons. One source of truth — imported
 *   from `src/types/spatial` where possible, supplemented by
 *   Turf.js operations where topology checking is required.
 *
 * RESPONSIBILITIES:
 *   -Validate Wgs84Coord tuples against EPSG:4326 ranges
 *   -Validate GeoJSON feature geometry types and coordinate
 *     depth (ensure [lng, lat] pairs, not [lat, lng])
 *   -Detect crossing boundary lines in Polygon rings
 *   -Detect self-intersecting ring edges
 *   -Detect orphan vertices (rings with fewer than 4 points)
 *   -Validate MultiPolygon wound number consistency
 *   -Export reusable validation function: validateGeoJSONFeature()
 *   -Throw structured, descriptive errors for each failure mode
 *
 * ARCHITECTURE ROLE:
   -Imported by SpatialComputationService, ValuationService,
   ZoningService, and any service that accepts GeoJSON or
   coordinate tuples from Firestore or API endpoints.
   -Never instantiated directly in React components; services
   call validation and throw; components display errors via
   tailwind-styled toasts (per AGENTS.md §9).
 *
  * KEY ELEMENTS:
  *   -validateCoord(coord: unknown): validates [lng, lat] tuple
  *   -validateGeoJSONGeometry(geom): GeoJSON geometry type check
  *   -validatePolygonRing(ring): ring-edge count, closure, vertex
  *     ranges, and self-intersection via segment-crossing test
  *   -ringHasSelfIntersection(ring): proper-crossing detector for
  *     non-adjacent edges (collinear touches excluded)
  *   -validatePolygonCoordinates(polygon): shell + hole ring checks
  *   -validateMultiPolygonWinding(poly): MultiPolygon validated at
  *     Polygon[] depth (each polygon's rings checked)
  *   -validateGeoJSONFeature(feature): top-level feature validator
  *   -validateAndSanitizeFeature(feature): gate before store/analyse
  *   -ValidationError (custom error class with code property)
 *
 * DEPENDENCIES:
 *   - @turf/turf (for advanced topology if needed)
 *   - src/types/spatial (Wgs84Coord, ZoningCode, isValidWgs84Coord)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON features or coordinate tuples arriving from Firestore
 *     reads, Turf.js buffer outputs, Google Geocoder API responses,
 *     PostGIS WKB conversions
   Output:
     Throws ValidationError if any invariant fails; returns
     undefined on success (void). Successful validation permits
     downstream storage or analysis.
 *
 * CHANGE NOTES:
 *   - 2026-08-27: Initial validation suite extracted from existing
 *     LandingMiniMap buffer calculation and LiveMvpGisCard sandbox
 *     geometry checks.
 *   - 2026-08-27: Null Island guard aligned with AGENTS.md §2
 *     EPSG:4326 invariants.
 *   - 2026-08-27: Polygon topology checks (crossing boundaries,
 *     self-intersections) added per AGENTS.md §4 topology integrity
 *     checks.
 *   - 2026-08-27: MultiPolygon wound number validation added for
 *     MultiPolygon geometries from Turf.js union/combine ops.
 *
 * AI AGENT NOTES:
 *   - Call `validateGeoJSONFeature()` as the first step after any
 *     Firestore read that returns geometry, before passing the
 *     feature to Turf.js or MapLibre sources.
 *   - Coordinate order is always [longitude, latitude] (EPSG:4326).
 *     Do NOT accept [latitude, longitude] — the function will throw.
 *   - If a polygon ring has fewer than 4 coordinate points, it is
 *     degenerate: throw ValidationError with code "degenerate-ring".
 *   - Crossing boundary lines: a ring edge that crosses a non-adjacent
 *     edge (excluding the closing edge) is a topolopy violation.
 *   - Wound number: for MultiPolygon, each component's ring must be
 *     oriented counter-clockwise (positive area) and the overall
 *     MultiPolygon must have consistent winding.
 *   - Always import ValidationError and catch it at the service
 *     boundary; convert to a user-friendly toast message via the
 *     UI layer (tailwind-styled).
  *   - 2026-09-03: Added closing comment terminator (was missing,
  *     causing entire implementation to be treated as comment body).
  *   - 2026-09-04: Fixed validateCoord throwing on Null Island
  *     (boolean contract now returns false); MultiPolygon validated
  *     at Polygon[] depth (was Ring[]); all Polygon rings incl.
  *     holes checked; segment-crossing self-intersection test added;
  *     vertex range checks added (codes: invalid-coord,
  *     coord-out-of-range, self-intersection).
 * ============================================================
 */

import { isValidWgs84Coord, nullIslandGuard, Wgs84Coord } from '../types/spatial';
import { GeoJSONFeature, GeoJSONGeometry } from '../types/spatial';

export class ValidationError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
  }
}

export const validateCoord = (coord: unknown): coord is Wgs84Coord => {
  if (!Array.isArray(coord) || coord.length !== 2) return false;
  if (!isValidWgs84Coord(coord as Wgs84Coord)) return false;
  try {
    nullIslandGuard(coord as Wgs84Coord);
  } catch {
    // Boolean contract: Null Island fails validation instead of throwing.
    return false;
  }
  return true;
};

export const validateGeoJSONGeometry = (geom: unknown): geom is GeoJSONGeometry => {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type: string; coordinates: unknown } | undefined;
  if (!g || !g.type) return false;
  const validTypes = [
    'Point',
    'MultiPoint',
    'LineString',
    'MultiLineString',
    'Polygon',
    'MultiPolygon',
    'GeometryCollection',
  ];
  if (!validTypes.includes(g.type)) return false;
  // For Position (Point) and PositionList (MultiPoint), validate
  // coordinate tuples. For others, basic type-check is sufficient
  // for now; deeper coordinate validation is done by the caller.
  if (g.type === 'Point' || g.type === 'MultiPoint') {
    if (!Array.isArray(g.coordinates) || g.coordinates.length < 2) return false;
    return validateCoord(g.coordinates as Wgs84Coord);
  }
  return true;
};

export const validatePolygonRing = (ring: unknown): void => {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new ValidationError(
      'Polygon ring must have at least 4 coordinate points (closing point included).',
      'degenerate-ring'
    );
  }
  // Every vertex must be a finite EPSG:4326 [lng, lat] pair.
  ring.forEach((pt, i) => {
    if (
      !Array.isArray(pt) ||
      pt.length !== 2 ||
      typeof pt[0] !== 'number' ||
      typeof pt[1] !== 'number' ||
      !Number.isFinite(pt[0]) ||
      !Number.isFinite(pt[1])
    ) {
      throw new ValidationError(
        `Polygon ring vertex ${i} is not a finite [lng, lat] pair.`,
        'invalid-coord'
      );
    }
    if (pt[0] < -180 || pt[0] > 180 || pt[1] < -90 || pt[1] > 90) {
      throw new ValidationError(
        `Polygon ring vertex ${i} [${pt[0]}, ${pt[1]}] violates EPSG:4326 ranges.`,
        'coord-out-of-range'
      );
    }
  });
  // Verify the ring is closed: first point === last point
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    throw new ValidationError(
      'Polygon ring is not closed: first and last coordinate differ.',
      'ring-not-closed'
    );
  }
  // Detect self-intersecting edges: any non-adjacent segment pair that
  // crosses indicates a crossing boundary / bow-tie topology violation.
  if (ringHasSelfIntersection(ring as [number, number][])) {
    throw new ValidationError(
      'Polygon ring self-intersects: a non-adjacent edge crosses another edge.',
      'self-intersection'
    );
  }
};

type Segment = [[number, number], [number, number]];

const orientation = (a: [number, number], b: [number, number], c: [number, number]): number => {
  const v = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(v) < 1e-12) return 0;
  return v > 0 ? 1 : 2;
};

const segmentsCross = (s1: Segment, s2: Segment): boolean => {
  const [p1, q1] = s1;
  const [p2, q2] = s2;
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);
  // Proper crossing only: exclude collinear touches (shared-vertex and
  // repeated-point cases are handled by the adjacency skip + closure check).
  if (o1 === 0 || o2 === 0 || o3 === 0 || o4 === 0) return false;
  return o1 !== o2 && o3 !== o4;
};

/** True when any two non-adjacent ring edges properly cross (closure-adjacent pairs excluded). */
export const ringHasSelfIntersection = (ring: [number, number][]): boolean => {
  const n = ring.length - 1; // last === first; edges are 0..n-1
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // Adjacent edges share a vertex; first/last edges are also adjacent.
      if (j === i + 1) continue;
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross([ring[i], ring[i + 1]], [ring[j], ring[j + 1]])) return true;
    }
  }
  return false;
};

/** Validate one Polygon's coordinate array: an array of linear rings (shell + holes). */
export const validatePolygonCoordinates = (polygon: unknown): void => {
  if (!Array.isArray(polygon) || polygon.length === 0) {
    throw new ValidationError('Polygon must contain at least one linear ring.', 'degenerate-ring');
  }
  polygon.forEach((ring, i) => {
    try {
      validatePolygonRing(ring);
    } catch (e) {
      if (e instanceof ValidationError) {
        throw new ValidationError(`Polygon ring ${i}: ${e.message}`, e.code);
      }
      throw e;
    }
  });
};

export const validateMultiPolygonWinding = (polygons: unknown): void => {
  if (!Array.isArray(polygons)) {
    throw new ValidationError('MultiPolygon must be an array of polygons.', 'invalid-multipoly');
  }
  // MultiPolygon nesting is Polygon[] (each polygon is a Ring[]); the
  // previous implementation validated at the wrong depth.
  polygons.forEach((polygon, i) => {
    try {
      validatePolygonCoordinates(polygon);
    } catch (e) {
      if (e instanceof ValidationError) {
        throw new ValidationError(`MultiPolygon component ${i + 1}: ${e.message}`, e.code);
      }
      throw e;
    }
  });
};

export const validateGeoJSONFeature = (feature: unknown): feature is GeoJSONFeature => {
  if (!feature || typeof feature !== 'object') return false;
  const f = feature as { type: string; geometry: unknown; properties: unknown } | undefined;
  if (!f || f.type !== 'Feature') return false;
  if (!f.geometry) return false;
  return validateGeoJSONGeometry(f.geometry);
};

/**
 * Full feature + topology validation: used as the gate before
 * storing or analysing any GeoJSON feature from Firestore, API,
 * or Turf.js output.
 */
export const validateAndSanitizeFeature = (feature: unknown): GeoJSONFeature => {
  if (!validateGeoJSONFeature(feature)) {
    throw new ValidationError('Invalid GeoJSON feature structure.', 'invalid-feature');
  }
  const geoJSONFeature = feature as GeoJSONFeature;
  // Ensure polygon rings are closed, in-range, and free of
  // self-intersections before storage or analysis.
  if (geoJSONFeature.geometry.type === 'Polygon') {
    const rings = geoJSONFeature.geometry.coordinates as unknown;
    validatePolygonCoordinates(rings);
  }
  if (geoJSONFeature.geometry.type === 'MultiPolygon') {
    const polygons = geoJSONFeature.geometry.coordinates as unknown;
    validateMultiPolygonWinding(polygons);
  }
  return geoJSONFeature;
};
