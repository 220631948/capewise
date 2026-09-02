/**
 * ============================================================
 * FILE: src/hooks/useEnvironmentalLayers.ts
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
 * FILE: src/hooks/useEnvironmentalLayers.ts
 * PURPOSE:
 *   Manages the set of active environmental (Earth Engine) layers shown on the
 *   map, including per-layer opacity and a time range for analysis.
 *   Exposes a static catalog of layer configs alongside toggle/opacity state.
 *
 * RESPONSIBILITIES:
 *   - Provide the EE layer catalog (NDVI, land cover, water, LST, elevation...)
 *   - Track active layer ids, opacities, and the selected time range
 *   - Toggle layers and update opacity
 *
 * ARCHITECTURE ROLE:
 *   State container for environmental layer visibility, consumed by map layer
 *   controls and legend components.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalLayerConfig interface
 *   - EE_LAYERS_CATALOG constant
 *   - useEnvironmentalLayers(), toggleLayer, updateOpacity
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *
 * DATA FLOW:
 *   Input:
 *     layerId / opacity / timeRange from UI controls
 *   Output:
 *     catalog, activeLayers, opacities, timeRange + setters
 *
 * CHANGE NOTES:
 *   - Pure client-side state; no persistence in this hook.
 *
 * AI AGENT NOTES:
 *   - Layer ids follow the 'ee_<name>' convention used by map source wiring.
 * ============================================================
 */
import { useState, useCallback } from 'react';

export interface EnvironmentalLayerConfig {
  id: string;
  name: string;
  type: 'raster' | 'vector';
  category: 'Vegetation & Land Cover' | 'Water & Flood Context' | 'Heat & Urban Climate' | 'Terrain';
  opacity: number;
}

export const EE_LAYERS_CATALOG: EnvironmentalLayerConfig[] = [
  { id: 'ee_ndvi', name: 'Vegetation (NDVI)', type: 'raster', category: 'Vegetation & Land Cover', opacity: 0.8 },
  { id: 'ee_landcover', name: 'Land Cover Classification', type: 'raster', category: 'Vegetation & Land Cover', opacity: 0.8 },
  { id: 'ee_water', name: 'Surface Water Occurrence', type: 'raster', category: 'Water & Flood Context', opacity: 0.8 },
  { id: 'ee_flood_indicator', name: 'Flood-Prone Indicators', type: 'raster', category: 'Water & Flood Context', opacity: 0.8 },
  { id: 'ee_lst', name: 'Heat Exposure (LST)', type: 'raster', category: 'Heat & Urban Climate', opacity: 0.8 },
  { id: 'ee_elevation', name: 'Elevation (SRTM)', type: 'raster', category: 'Terrain', opacity: 0.8 },
  { id: 'ee_slope', name: 'Slope', type: 'raster', category: 'Terrain', opacity: 0.8 },
];

export function useEnvironmentalLayers() {
  const [activeLayers, setActiveLayers] = useState<string[]>([]);
  const [opacities, setOpacities] = useState<Record<string, number>>({});
  const [timeRange, setTimeRange] = useState<[number, number]>([2020, new Date().getFullYear()]);

  const toggleLayer = useCallback((layerId: string) => {
    setActiveLayers(prev => 
      prev.includes(layerId) ? prev.filter(id => id !== layerId) : [...prev, layerId]
    );
  }, []);

  const updateOpacity = useCallback((layerId: string, opacity: number) => {
    setOpacities(prev => ({ ...prev, [layerId]: opacity }));
  }, []);

  return {
    catalog: EE_LAYERS_CATALOG,
    activeLayers,
    toggleLayer,
    opacities,
    updateOpacity,
    timeRange,
    setTimeRange
  };
}
