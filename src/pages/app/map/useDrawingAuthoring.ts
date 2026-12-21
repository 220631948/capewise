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
import { feature } from '@turf/helpers';
import polygonToLine from '@turf/polygon-to-line';
import length from '@turf/length';
import type { DrawingStyle } from '@/hooks/useDrawings';
import type { Annotation } from '@/hooks/useAnnotations';

const turf = { area, feature, polygonToLine, length };

export function useDrawingAuthoring() {
  const [liveMeasurement, setLiveMeasurement] = useState<{
    length?: number;
    area?: number;
    featureType: string;
  } | null>(null);

  // Live measurement calculator for shapes and polygons
  const calculateLiveMeasurement = useCallback((feature: any) => {
    if (!feature || !feature.geometry) {
      setLiveMeasurement(null);
      return;
    }
    const geom = feature.geometry;
    let length: number | undefined;
    let area: number | undefined;
    const featureGeom = turf.feature(geom);

    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
      area = turf.area(featureGeom);
      try {
        const lineStr = turf.polygonToLine(featureGeom);
        if (lineStr) {
          length = turf.length(lineStr, { units: 'meters' });
        }
      } catch {
        length = undefined;
      }
    } else if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
      length = turf.length(featureGeom, { units: 'meters' });
    }

    setLiveMeasurement({
      length,
      area,
      featureType: geom.type,
    });
  }, []);

  const [editingDrawing, setEditingDrawing] = useState<{
    title: string;
    style: DrawingStyle;
    projectId: string | null;
    imageUrl: string | null;
  } | null>(null);

  const [editingNote, setEditingNote] = useState<Annotation | null>(null);

  return {
    liveMeasurement,
    setLiveMeasurement,
    calculateLiveMeasurement,
    editingDrawing,
    setEditingDrawing,
    editingNote,
    setEditingNote,
  };
}
