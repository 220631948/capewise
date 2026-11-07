/**
 * ============================================================
 * FILE: src/pages/app/map/drawingAnnotationMarkers.ts
 * PURPOSE:
 *   Derives geographic anchor points for image-bearing drawings/annotations
 *   on the map canvas. Ensures markers sit on the parcel geometry (via pointOnFeature
 *   and centroid fallback) rather than bounding box corners, adhering to EPSG:4326.
 *
 * RESPONSIBILITIES:
 *   - buildDrawingAnnotationMarkers: pure GeoJSON Point collection builder
 *   - Enforce on-parcel anchor placement (concave/L-shaped/MultiPolygon parcels)
 *   - Enforce Null-Island [0,0] rejection with structured logging
 *   - Enforce assertValidLngLat bounds verification
 *
 * ARCHITECTURE ROLE:
 *   Extracted from MapPage.tsx to provide a pure, standalone, unit-testable
 *   geometry anchor module with zero DOM / React dependencies.
 *
 * KEY ELEMENTS:
 *   - buildDrawingAnnotationMarkers()
 *   - DrawingAnnotationInput
 *   - DrawingAnnotationMarker
 *   - DrawingAnnotationMarkerCollection
 *   - EMPTY_ANNOTATION_MARKERS
 *
 * DEPENDENCIES:
 *   - @turf/point-on-feature, @turf/boolean-point-in-polygon, @turf/centroid
 *   - @/types/domain (assertValidLngLat, isNullIsland)
 *
 * DATA FLOW:
 *   Input: DrawingAnnotationInput[] with drawing id, geometry, and optional imageUrl/title
 *   Output: DrawingAnnotationMarkerCollection GeoJSON FeatureCollection
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from MapPage.tsx.
 *   - Preserves exact centroid/point-on-feature parcel-boundary logic verified by MapPageEagerImports tests.
 *   - Coordinates remain EPSG:4326 [longitude, latitude].
 *
 * AI AGENT NOTES:
 *   - Invariant: Anchors must lie ON the parcel, not off-lot envelope corners.
 *   - Invariant: Reject Null-Island [0,0] coordinates with structured logging.
 * ============================================================
 */

import centroid from '@turf/centroid';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointOnFeature from '@turf/point-on-feature';
import {assertValidLngLat, isNullIsland} from '@/types/domain';

/**
 * Structural slice of `Drawing` that the annotation-marker anchor needs. Kept structural
 * so the pure helper is callable (and testable) without the Firestore hook.
 */
export interface DrawingAnnotationInput {
  id: string;
  geometry: unknown;
  imageUrl?: string | null;
  title?: string | null;
}

/** One image-bearing annotation anchor: a WGS84 [lng, lat] Point + its payload. */
export interface DrawingAnnotationMarker {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: { id: string; imageUrl: string | null | undefined; title: string | null | undefined };
}

/** GeoJSON FeatureCollection consumed by the `drawing-annotations` <Source>. */
export interface DrawingAnnotationMarkerCollection {
  type: "FeatureCollection";
  features: DrawingAnnotationMarker[];
}

/**
 * Empty marker collection with a stable identity, so the deferred path can reset to it
 * without churning the <Source data> prop on every idle callback.
 */
export const EMPTY_ANNOTATION_MARKERS: DrawingAnnotationMarkerCollection = {
  type: "FeatureCollection",
  features: [],
};

/**
 * Anchor point for one image-bearing drawing/annotation.
 *
 * The anchor is the GEOGRAPHIC CENTROID (`turf.centroid`), never a bounding-box corner
 * center. A bbox center is not a centroid: for a concave or L-shaped parcel it lands in
 * the carved-out quadrant, i.e. on the neighbouring erf, which puts a user-visible
 * annotation marker on ground it does not belong to. `Drawing.geometryType` also admits
 * Point / LineString / MultiPolygon, which a Polygon-only bbox shortcut silently drops.
 *
 * Pure function (no DOM, no state) keeps the contract unit-testable; caller keeps it off
 * the mount path via idle-budgeted effects. Coordinates stay EPSG:4326 [longitude, latitude].
 */
export function buildDrawingAnnotationMarkers(
  visibleDrawings: DrawingAnnotationInput[],
): DrawingAnnotationMarkerCollection {
  if (!visibleDrawings.length) return EMPTY_ANNOTATION_MARKERS;

  const features: DrawingAnnotationMarker[] = [];

  for (const d of visibleDrawings) {
    if (!d.imageUrl) continue;
    try {
      const geom = typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry;
      if (!geom || typeof geom !== 'object' || !geom.type) {
        throw new Error(`geometry is unusable (got ${geom === null ? 'null' : typeof geom})`);
      }
      const feature = { type: 'Feature', properties: {}, geometry: geom } as any;
      let anchor = pointOnFeature(feature);
      const polygonal = geom.type === 'Polygon' || geom.type === 'MultiPolygon';
      if (
        polygonal &&
        !booleanPointInPolygon(anchor as any, feature, { ignoreBoundary: false })
      ) {
        console.warn(
          'Annotation marker anchor fell outside its own parcel; used the geometric centre instead.',
          { code: 'MARKER_ANCHOR_OFF_LOT', drawingId: d.id },
        );
        anchor = centroid(feature);
      }
      const coords = anchor.geometry.coordinates as [number, number];

      if (isNullIsland(coords)) {
        console.error(
          'Skipped an annotation marker: the drawing geometry resolves to [0, 0], which is not a valid location.',
          { code: 'NULL_ISLAND_REJECTED', drawingId: d.id },
        );
        continue;
      }
      assertValidLngLat(coords, `annotation marker for drawing ${d.id}`);

      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: coords },
        properties: { id: d.id, imageUrl: d.imageUrl, title: d.title },
      });
    } catch (err) {
      console.error(
        'Skipped an annotation marker: the drawing geometry could not be resolved to a point on its own parcel.',
        {
          code: 'MARKER_GEOMETRY_UNUSABLE',
          drawingId: d.id,
          detail: err instanceof Error ? err.message : String(err),
        },
      );
    }
  }

  return { type: "FeatureCollection", features };
}
