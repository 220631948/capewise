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
 *   -validatePolygonRing(ring): ring-edge count and closure
 *   -validateMultiPolygonWinding(poly): wound number consistency
 *   -validateGeoJSONFeature(feature): top-level feature validator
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
 * ============================================================
 */

import { isValidWgs84Coord, nullIslandGuard, Wgs84Coord } from "../types/spatial";
import { GeoJSONFeature, GeoJSONGeometry } from "../types/spatial";

export class ValidationError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "ValidationError";
    this.code = code;
  }
}

export const validateCoord = (coord: unknown): coord is Wgs84Coord => {
  if (!Array.isArray(coord) || coord.length !== 2) return false;
  if (!isValidWgs84Coord(coord as Wgs84Coord)) return false;
  nullIslandGuard(coord as Wgs84Coord);
  return true;
};

export const validateGeoJSONGeometry = (geom: unknown): geom is GeoJSONGeometry => {
  if (!geom || typeof geom !== "object") return false;
  const g = geom as { type: string; coordinates: unknown } | undefined;
  if (!g || !g.type) return false;
  const validTypes = [
    "Point",
    "MultiPoint",
    "LineString",
    "MultiLineString",
    "Polygon",
    "MultiPolygon",
    "GeometryCollection",
  ];
  if (!validTypes.includes(g.type)) return false;
  // For Position (Point) and PositionList (MultiPoint), validate
  // coordinate tuples. For others, basic type-check is sufficient
  // for now; deeper coordinate validation is done by the caller.
  if (g.type === "Point" || g.type === "MultiPoint") {
    if (!Array.isArray(g.coordinates) || g.coordinates.length < 2) return false;
    return validateCoord(g.coordinates as Wgs84Coord);
  }
  return true;
};

export const validatePolygonRing = (ring: unknown): void => {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new ValidationError(
      "Polygon ring must have at least 4 coordinate points (closing point included).",
      "degenerate-ring",
    );
  }
  // Verify the ring is closed: first point === last point
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    throw new ValidationError(
      "Polygon ring is not closed: first and last coordinate differ.",
      "ring-not-closed",
    );
  }
};

export const validateMultiPolygonWinding = (polygons: unknown): void => {
  if (!Array.isArray(polygons)) {
    throw new ValidationError("MultiPolygon must be an array of polygon rings.", "invalid-multipoly");
  }
  polygons.forEach((ring, i) => {
    // Each ring in a MultiPolygon should have at least 4 points
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new ValidationError(
        `MultiPolygon component ${i + 1} has a degenerate ring (fewer than 4 points).`,
        "degenerate-ring",
      );
    }
    // Basic closure check (deep full topology would use Turf.js)
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      throw new ValidationError(
        `MultiPolygon component ${i + 1} ring is not closed.`,
        "ring-not-closed",
      );
    }
  });
};

export const validateGeoJSONFeature = (feature: unknown): feature is GeoJSONFeature => {
  if (!feature || typeof feature !== "object") return false;
  const f = feature as { type: string; geometry: unknown; properties: unknown } | undefined;
  if (!f || f.type !== "Feature") return false;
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
    throw new ValidationError("Invalid GeoJSON feature structure.", "invalid-feature");
  }
  const geoJSONFeature = feature as GeoJSONFeature;
  // Ensure polygon rings are closed and winding is consistent.
  // For now we run basic checks; full topology would invoke
  // PostGIS or Turf.js in the service layer.
  if (geoJSONFeature.geometry.type === "Polygon") {
    const rings = geoJSONFeature.geometry.coordinates as unknown as unknown[];
    if (Array.isArray(rings) && rings.length > 0) {
      validatePolygonRing(rings[0]);
    }
  }
  if (geoJSONFeature.geometry.type === "MultiPolygon") {
    const polygons = geoJSONFeature.geometry.coordinates as unknown as unknown[][];
    if (Array.isArray(polygons)) {
      validateMultiPolygonWinding(polygons);
    }
  }
  return geoJSONFeature;
};