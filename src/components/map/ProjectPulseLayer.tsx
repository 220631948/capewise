/**
 * ============================================================
 * FILE: src/components/map/ProjectPulseLayer.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 * FILE: src/components/map/ProjectPulseLayer.tsx
 * PURPOSE:
 *   Overlays a live heatmap of project activity on the MapLibre GL map.
 *   Converts project engagement data from useProjectHeatmap into a
 *   GeoJSON source rendered as a heatmap layer, giving a visual "pulse"
 *   of where project effort is concentrated.
 *
 * RESPONSIBILITIES:
 *   - Build a GeoJSON feature collection from useProjectHeatmap data
 *   - Mount a MapLibre Source (type geojson) with a heatmap Layer
 *   - Toggle visibility via the visible prop and return null while
 *     loading or when there is no data
 *
 * ARCHITECTURE ROLE:
 *   Map layer component consumed by MapPage.tsx alongside the parcel and
 *   buffer layers. Renders inside the react-map-gl/maplibre <Map>.
 *
 * KEY ELEMENTS:
 *   - ProjectPulseLayer (default component)
 *   - Props: projectId?, visible? (default true)
 *   - Source + Layer from 'react-map-gl/maplibre'
 *
 * DEPENDENCIES:
 *   - useProjectHeatmap(projectId) hook
 *   - Source, Layer from 'react-map-gl/maplibre'
 *
 * DATA FLOW:
 *   Input:
 *     projectId scopes the heatmap; visible gates rendering.
 *   Output:
 *     Injects a geojson Source + heatmap Layer into the map's GL style;
 *     layer is removed/disabled when visible is false.
 *
 * CHANGE NOTES:
 *   - Heatmap intensity comes from the hook's per-point magnitude values.
 *   - Points must be EPSG:4326 [lng, lat] per the spatial invariant.
 *
 * AI AGENT NOTES:
 *   - Mount raster/vector order per AGENTS.md §2: avoid beforeId churn.
 *   - Do not add data fetching; useProjectHeatmap owns the query.
 * ============================================================
 */
import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { useProjectHeatmap } from '@/hooks/useProjectHeatmap';

interface ProjectPulseLayerProps {
  projectId?: string;
  visible?: boolean;
}

export const ProjectPulseLayer: React.FC<ProjectPulseLayerProps> = ({ 
  projectId, 
  visible = true 
}) => {
  const { heatmapData, isLoading } = useProjectHeatmap(projectId);
  
  if (!visible || isLoading || heatmapData.features.length === 0) {
    return null;
  }

  return (
    <Source id="project-pulse-source" type="geojson" data={heatmapData}>
      {/* Heatmap Layer */}
      <Layer
        id="project-pulse-heat"
        type="heatmap"
        paint={{
          // Increase the heatmap weight based on frequency and property density
          'heatmap-weight': [
            'interpolate',
            ['linear'],
            ['get', 'weight'],
            0, 0,
            1, 1
          ],
          // Increase the heatmap color weight weight by zoom level
          // heatmap-intensity is a multiplier on top of heatmap-weight
          'heatmap-intensity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            0, 1,
            9, 3
          ],
          // Color ramp for heatmap.  Domain is 0 (low) to 1 (high).
          // Beginning color (0) must be transparent.
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(33,102,172,0)',
            0.2, 'rgb(103,169,207)',
            0.4, 'rgb(209,229,240)',
            0.6, 'rgb(253,219,199)',
            0.8, 'rgb(239,138,98)',
            1, 'rgb(178,24,43)'
          ],
          // Adjust the heatmap radius by zoom level
          'heatmap-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            0, 2,
            9, 20
          ],
          // Transition from heatmap to circle layer by zoom level
          'heatmap-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            7, 1,
            15, 0.5
          ],
        }}
      />

      {/* Point Layer (visible at high zooms) */}
      <Layer
        id="project-pulse-point"
        type="circle"
        paint={{
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            7, 1,
            16, 5
          ],
          'circle-color': [
            'match',
            ['get', 'type'],
            'drawing', '#f43f5e',
            'annotation', '#fbbf24',
            '#ccc'
          ],
          'circle-stroke-color': 'white',
          'circle-stroke-width': 1,
          'circle-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12, 0,
            15, 1
          ],
          'circle-stroke-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12, 0,
            15, 1
          ],
        }}
      />
    </Source>
  );
};
