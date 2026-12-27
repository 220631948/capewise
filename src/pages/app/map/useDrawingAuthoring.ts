/**
 * ============================================================
 * FILE: src/pages/app/map/useDrawingAuthoring.ts
 * PURPOSE:
 *   Owns the drawing-authoring state cluster extracted from MapPage.tsx as
 *   modularization slice M2: live measurement, the drawing being edited and
 *   the annotation being edited, plus the self-contained live-measurement
 *   calculator. The handlers that mutate this state stay in MapPage and
 *   consume the returned setters, so behavior is unchanged.
 *
 * RESPONSIBILITIES:
 *   - Hold liveMeasurement, editingDrawing, editingNote state
 *   - calculateLiveMeasurement: compute length/area for a drawn geometry
 *
 * ARCHITECTURE ROLE:
 *   React hook for MapPage. Returns exactly the values and setters MapPage
 *   previously declared inline. No prop plumbing or JSX contract change.
 *
 * KEY ELEMENTS:
 *   - useDrawingAuthoring()
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback), @turf helpers, DrawingStyle and
 *     Annotation types
 *
 * DATA FLOW:
 *   Input: a GeoJSON feature passed to calculateLiveMeasurement.
 *   Output: measurement/drawing/note state and setters, plus the calculator.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added per-segment geodesic lengths via @turf/distance with
 *     EPSG:4326 Null-Island and duplicate-vertex guards, plus partial polygon
 *     draft handling (<4 ring vertices return line segments with area undefined).
 *   - 2026-11-17: Extracted from MapPage.tsx (M2). The calculator body is
 *     byte-identical; the local `turf` namespace mirrors MapPage's named
 *     imports so no logic changed.
 *
 * AI AGENT NOTES:
 *   - The calculator intentionally swallows polygonToLine failures (keeps
 *     length undefined). Do not turn that into a thrown error.
 * ============================================================
 */

import { useState, useCallback } from 'react';
import area from '@turf/area';
import distance from '@turf/distance';
import { feature } from '@turf/helpers';
import polygonToLine from '@turf/polygon-to-line';
import length from '@turf/length';
import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '@/utils/coordinateGuards';
import type { DrawingStyle } from '@/hooks/useDrawings';
import type { Annotation } from '@/hooks/useAnnotations';

const turf = { area, distance, feature, polygonToLine, length };

export interface LiveMeasurement {
  length?: number;
  area?: number;
  featureType: string;
  segments?: number[];
}

type LngLatPosition = [number, number];

function isSamePosition(a: LngLatPosition, b: LngLatPosition): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Filters out Null Island [0, 0], non-finite, and out-of-bounds positions and
 * collapses consecutive duplicate vertices (including duplicate trailing cursor
 * vertices emitted during MapboxDraw drafting).
 */
function sanitizeVertexSequence(rawCoords: unknown): LngLatPosition[] {
  if (!Array.isArray(rawCoords)) return [];
  const cleaned: LngLatPosition[] = [];
  for (const coord of rawCoords) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lng = coord[0];
    const lat = coord[1];
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    const pos: LngLatPosition = [lng as number, lat as number];
    const prev = cleaned[cleaned.length - 1];
    if (prev && isSamePosition(prev, pos)) continue;
    cleaned.push(pos);
  }
  return cleaned;
}

function computeSegmentLengths(coords: LngLatPosition[]): number[] {
  const segments: number[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const start = coords[i];
    const end = coords[i + 1];
    if (isSamePosition(start, end)) continue;
    const meters = turf.distance(start, end, { units: 'meters' });
    if (Number.isFinite(meters) && meters > 0) {
      segments.push(meters);
    }
  }
  return segments;
}

export interface MeasurableFeatureInput {
  type?: string;
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: {
    type: string;
    coordinates?: unknown;
  } | null;
}

export function computeLiveMeasurement(
  inputFeature: MeasurableFeatureInput | null | undefined,
): LiveMeasurement | null {
  if (!inputFeature || !inputFeature.geometry) {
    return null;
  }
  const geom = inputFeature.geometry;
  let totalLength: number | undefined;
  let totalArea: number | undefined;
  const segments: number[] = [];

  if (geom.type === 'Polygon') {
    const rawRing = Array.isArray(geom.coordinates) ? geom.coordinates[0] : [];
    const cleanedRing = sanitizeVertexSequence(rawRing);

    if (cleanedRing.length < 4) {
      // Partial polygon draft (< 4 ring vertices): treat as an open draft line
      // so users see live edge lengths while plotting without computing area.
      const openDraftVertices =
        cleanedRing.length === 3 && isSamePosition(cleanedRing[0], cleanedRing[2])
          ? cleanedRing.slice(0, 2)
          : cleanedRing;
      const draftSegments = computeSegmentLengths(openDraftVertices);
      segments.push(...draftSegments);
      totalLength = draftSegments.length > 0
        ? draftSegments.reduce((sum, seg) => sum + seg, 0)
        : undefined;
      totalArea = undefined;
    } else {
      const closedRing = isSamePosition(cleanedRing[0], cleanedRing[cleanedRing.length - 1])
        ? cleanedRing
        : [...cleanedRing, cleanedRing[0]];
      const ringSegments = computeSegmentLengths(closedRing);
      segments.push(...ringSegments);

      const cleanPolygonFeature = turf.feature({
        type: 'Polygon',
        coordinates: [closedRing],
      });
      try {
        const computedArea = turf.area(cleanPolygonFeature);
        totalArea = Number.isFinite(computedArea) ? computedArea : undefined;
      } catch {
        totalArea = undefined;
      }
      try {
        const lineStr = turf.polygonToLine(cleanPolygonFeature);
        if (lineStr) {
          const computedLength = turf.length(lineStr, { units: 'meters' });
          totalLength = Number.isFinite(computedLength) ? computedLength : undefined;
        }
      } catch {
        totalLength = undefined;
      }
    }
  } else if (geom.type === 'MultiPolygon') {
    const validPolygons: LngLatPosition[][][] = [];
    if (Array.isArray(geom.coordinates)) {
      for (const poly of geom.coordinates) {
        const rawRing = Array.isArray(poly) ? poly[0] : [];
        const cleanedRing = sanitizeVertexSequence(rawRing);
        if (cleanedRing.length >= 4) {
          const closedRing = isSamePosition(cleanedRing[0], cleanedRing[cleanedRing.length - 1])
            ? cleanedRing
            : [...cleanedRing, cleanedRing[0]];
          segments.push(...computeSegmentLengths(closedRing));
          validPolygons.push([closedRing]);
        } else if (cleanedRing.length >= 2) {
          const openDraftVertices =
            cleanedRing.length === 3 && isSamePosition(cleanedRing[0], cleanedRing[2])
              ? cleanedRing.slice(0, 2)
              : cleanedRing;
          segments.push(...computeSegmentLengths(openDraftVertices));
        }
      }
    }
    if (validPolygons.length > 0) {
      const cleanMultiPoly = turf.feature({
        type: 'MultiPolygon',
        coordinates: validPolygons,
      });
      try {
        const computedArea = turf.area(cleanMultiPoly);
        totalArea = Number.isFinite(computedArea) ? computedArea : undefined;
      } catch {
        totalArea = undefined;
      }
      try {
        const lineStr = turf.polygonToLine(cleanMultiPoly);
        if (lineStr) {
          const computedLength = turf.length(lineStr, { units: 'meters' });
          totalLength = Number.isFinite(computedLength) ? computedLength : undefined;
        }
      } catch {
        totalLength = undefined;
      }
    } else if (segments.length > 0) {
      totalLength = segments.reduce((sum, seg) => sum + seg, 0);
    }
  } else if (geom.type === 'LineString') {
    const cleanedLine = sanitizeVertexSequence(geom.coordinates);
    const lineSegments = computeSegmentLengths(cleanedLine);
    segments.push(...lineSegments);
    if (cleanedLine.length >= 2) {
      try {
        const computedLength = turf.length(
          turf.feature({ type: 'LineString', coordinates: cleanedLine }),
          { units: 'meters' },
        );
        totalLength = Number.isFinite(computedLength) ? computedLength : undefined;
      } catch {
        totalLength = lineSegments.length > 0
          ? lineSegments.reduce((sum, seg) => sum + seg, 0)
          : undefined;
      }
    }
  } else if (geom.type === 'MultiLineString') {
    const validLines: LngLatPosition[][] = [];
    if (Array.isArray(geom.coordinates)) {
      for (const line of geom.coordinates) {
        const cleanedLine = sanitizeVertexSequence(line);
        if (cleanedLine.length >= 2) {
          segments.push(...computeSegmentLengths(cleanedLine));
          validLines.push(cleanedLine);
        }
      }
    }
    if (validLines.length > 0) {
      try {
        const computedLength = turf.length(
          turf.feature({ type: 'MultiLineString', coordinates: validLines }),
          { units: 'meters' },
        );
        totalLength = Number.isFinite(computedLength) ? computedLength : undefined;
      } catch {
        totalLength = segments.length > 0
          ? segments.reduce((sum, seg) => sum + seg, 0)
          : undefined;
      }
    }
  }

  return {
    length: totalLength,
    area: totalArea,
    featureType: geom.type,
    segments,
  };
}

export function useDrawingAuthoring() {
  const [liveMeasurement, setLiveMeasurement] = useState<LiveMeasurement | null>(null);

  // Live measurement calculator for shapes and polygons
  const calculateLiveMeasurement = useCallback((inputFeature: MeasurableFeatureInput | null | undefined) => {
    setLiveMeasurement(computeLiveMeasurement(inputFeature));
  }, []);

  const [editingDrawing, setEditingDrawing] = useState<{
    title: string;
    style: DrawingStyle;
    projectId: string | null;
    imageUrl: string | null;
  } | null>(null);

  const [editingNote, setEditingNote] = useState<Annotation | null>(null);

  return {
    liveMeasurement, setLiveMeasurement,
    calculateLiveMeasurement,
    editingDrawing, setEditingDrawing,
    editingNote, setEditingNote,
  };
}
