/**
 * ============================================================
 * FILE: src/hooks/useProjectHeatmap.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/hooks/useProjectHeatmap.ts
 * PURPOSE:
 *   Builds a weighted point heatmap GeoJSON from project activity (drawings and
 *   annotations) using turf centroid calculations.
 *   Produces an overlay-ready FeatureCollection for heatmap rendering.
 *
 * RESPONSIBILITIES:
 *   - Combine drawings and annotations for a project
 *   - Compute weighted centroid points (drawings weight 1, annotations 0.5)
 *   - Link drawing-targeted annotations to their drawing centroids
 *
 * ARCHITECTURE ROLE:
 *   Derives analytical map overlay data from existing project data hooks.
 *
 * KEY ELEMENTS:
 *   - useProjectHeatmap(projectId?)
 *   - returned { heatmapData, isLoading }
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ./useAnnotations, ./useDrawings
 *   - @turf/turf (point, centroid, featureCollection)
 *   - geojson types
 *
 * DATA FLOW:
 *   Input:
 *     projectId
 *   Output:
 *     heatmapData: FeatureCollection of weighted Point features
 *
 * CHANGE NOTES:
 *   - Parcel annotations are skipped until parcel centroids are loaded
 *   - Centroid failures are logged and skipped per feature
 *
 * AI AGENT NOTES:
 *   - Point geometries use their coordinates directly; lines/polygons use centroids.
 * ============================================================
 */
import { useMemo } from 'react';
import { useAnnotations } from './useAnnotations';
import { useDrawings } from './useDrawings';
import * as turf from '@turf/turf';
import { FeatureCollection, Point, Feature } from 'geojson';

/**
 * Hook to generate a heatmap GeoJSON from project activity (drawings and annotations).
 */
export function useProjectHeatmap(projectId?: string) {
  const { annotations, isLoading: loadingAnnotations } = useAnnotations(projectId);
  const { drawings, isLoading: loadingDrawings } = useDrawings(projectId);

  const heatmapData = useMemo(() => {
    const points: Feature<Point>[] = [];

    // 1. Process Drawings
    drawings.forEach(drawing => {
      if (!drawing.geometry) return;
      
      try {
        let centroid: Feature<Point>;
        
        if (drawing.geometryType === 'Point') {
          centroid = turf.point(drawing.geometry.coordinates);
        } else {
          // Use turf to find centroid of lines or polygons
          centroid = turf.centroid(drawing.geometry);
        }

        if (centroid && centroid.geometry) {
          // Weight the point based on if it's a drawing or has annotations
          points.push(turf.point(centroid.geometry.coordinates, {
            id: drawing.id,
            type: 'drawing',
            weight: 1
          }));
        }
      } catch (e) {
        console.warn('Failed to calculate centroid for drawing heatmap', drawing.id, e);
      }
    });

    // 2. Process Annotations
    // For annotations, we link them to their target's location
    annotations.forEach(annotation => {
      if (annotation.targetType === 'drawing') {
        const linkedDrawing = drawings.find(d => d.id === annotation.targetId);
        if (linkedDrawing && linkedDrawing.geometry) {
          try {
            const centroid = linkedDrawing.geometryType === 'Point' 
              ? turf.point(linkedDrawing.geometry.coordinates)
              : turf.centroid(linkedDrawing.geometry);
            
            points.push(turf.point(centroid.geometry.coordinates, {
              id: annotation.id,
              type: 'annotation',
              weight: 0.5 // Annotations add weight to the 'pulse'
            }));
          } catch(e) {
            console.debug('Heatmap point calculation failed', e);
          }
        }
      }
      // Note: Parcel annotations are skipped for now unless we have parcel centroids loaded
    });

    return turf.featureCollection(points) as FeatureCollection<Point>;
  }, [annotations, drawings]);

  return {
    heatmapData,
    isLoading: loadingAnnotations || loadingDrawings
  };
}
