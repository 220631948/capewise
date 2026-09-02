/**
 * ============================================================
 * FILE: src/hooks/useMunicipalityFilter.ts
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
 * FILE: src/hooks/useMunicipalityFilter.ts
 * PURPOSE:
 *   Applies a selected municipality filter to vector map layers using MapLibre
 *   layer filters, while preserving each layer's original filter expression.
 *   Re-applies filters whenever the style data changes.
 *
 * RESPONSIBILITIES:
 *   - Detect vector/cadastre/zoning layers in the current map style
 *   - Combine the original filter with a municipality equality filter
 *   - Restore original filters when no municipality is selected
 *   - Re-apply on 'styledata' events
 *
 * ARCHITECTURE ROLE:
 *   Bridge between the map filter store and live MapLibre style filters.
 *
 * KEY ELEMENTS:
 *   - useMunicipalityFilter()
 *   - returned { selectedMunicipality, availableMunicipalities, isLoading,
 *       setMunicipality, clearMunicipality, fetchMunicipalities }
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap)
 *   - ../store/mapFilterStore (mapFilterStore, useMapFilterStore)
 *   - ./useVectorLayer (VECTOR_LAYERS)
 *
 * DATA FLOW:
 *   Input:
 *     selectedMunicipality from mapFilterStore
 *   Output:
 *     MapLibre setFilter calls on affected vector layers
 *
 * CHANGE NOTES:
 *   - Layer id heuristics: 'layer-<id>', 'layer-<id>-lines/fill/line', 'wcgp-',
 *     'cadastre', 'zoning'
 *   - Original filters are cached in a module-level Map keyed by layer id
 *
 * AI AGENT NOTES:
 *   - The fallback map resolution (Object.values(mapContext)[0]) handles
 *     non-default map instances.
 * ============================================================
 */
import { useEffect } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import { mapFilterStore, useMapFilterStore } from '../store/mapFilterStore';
import { VECTOR_LAYERS } from './useVectorLayer';

const originalFilters = new Map<string, any>();

export function useMunicipalityFilter() {
  const mapContext = useMap();
  const map = mapContext.current || Object.values(mapContext)[0]; // Fallback to first available map if default 'current' is empty
  const { selectedMunicipality, availableMunicipalities, isLoading } = useMapFilterStore();

  useEffect(() => {
    if (!map) return;
    const maplibreMap = map.getMap();

    const applyFilter = () => {
      const style = maplibreMap.getStyle();
      if (!style || !style.layers) return;

      const layersToFilter = style.layers.filter(l => {
        return VECTOR_LAYERS.some(vl => 
            l.id === `layer-${vl.id}` || 
            l.id === `layer-${vl.id}-lines` || 
            l.id === `layer-${vl.id}-fill` ||
            l.id === `layer-${vl.id}-line`
        ) || l.id.includes('wcgp-') || l.id.includes('cadastre') || l.id.includes('zoning');
      });

      layersToFilter.forEach(layer => {
        const layerId = layer.id;
        
        // Save original filter if not saved
        if (!originalFilters.has(layerId)) {
          originalFilters.set(layerId, maplibreMap.getFilter(layerId));
        }

        const originalFilter = originalFilters.get(layerId);

        if (selectedMunicipality) {
          const muniFilter = ["==", ["get", "municipality"], selectedMunicipality];
          
          if (originalFilter) {
             if (Array.isArray(originalFilter) && originalFilter[0] === 'all') {
                const isAlreadyPresent = originalFilter.some((f: any) => JSON.stringify(f) === JSON.stringify(muniFilter));
                if (!isAlreadyPresent) {
                   maplibreMap.setFilter(layerId, [...originalFilter, muniFilter] as any);
                }
             } else {
                maplibreMap.setFilter(layerId, ["all", originalFilter, muniFilter] as any);
             }
          } else {
             maplibreMap.setFilter(layerId, muniFilter as any);
          }
        } else {
          // Remove filter by restoring original
          maplibreMap.setFilter(layerId, (originalFilter || null) as any);
        }
      });
    };

    applyFilter();
    
    // styledata is fired when layers are added/removed or style changes
    maplibreMap.on('styledata', applyFilter);

    return () => {
      maplibreMap.off('styledata', applyFilter);
    };
  }, [map, selectedMunicipality]);

  return {
    selectedMunicipality,
    availableMunicipalities,
    isLoading,
    setMunicipality: mapFilterStore.setMunicipality,
    clearMunicipality: mapFilterStore.clearMunicipality,
    fetchMunicipalities: mapFilterStore.fetchMunicipalities
  };
}
