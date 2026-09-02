/**
 * ============================================================
 * FILE: src/sources/EnvironmentalSources.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's sources layer, contributing to overall system architecture.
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
 * FILE: src/sources/EnvironmentalSources.ts
 * PURPOSE:
 *   Source descriptor for environmental/intelligence overlay layers.
 *   Currently defines the NDVI vegetation index source, backed by a
 *   GeoJSON source that starts as an empty FeatureCollection and is
 *   populated by the environmental data pipeline (e.g. Google Earth
 *   Engine analytics) rather than by tile servers.
 *
 * RESPONSIBILITIES:
 *   - Declare EnvironmentalNdviSource as a MapSourceContract
 *   - Provide a MapLibre 'geojson' source with an empty feature
 *     collection and a green fill layer ('ee-ndvi-layer') with
 *     semi-transparent fill styling
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES). The layer is mounted by the
 *   map layer engine; features are injected at runtime by the
 *   environmental context/pipeline, so this file is only the catalog
 *   contract and default style.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalNdviSource: id 'ee_ndvi', category
 *     'open-contextual', status 'live', health 'healthy'
 *   - Layer 'ee-ndvi-layer': type 'fill', fill-color '#10b981'
 *     (emerald), fill-opacity 0.24 (0.8 * 0.3 default)
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *   - Runtime features supplied externally (Earth Engine / NDVI data),
 *     not by this module
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constant; empty GeoJSON source)
 *   Output:
 *     MapSourceContract descriptor with a GeoJSON source slot the map
 *     engine can add features to; consumed by ALL_SOURCES and the
 *     layer registry
 *
 * CHANGE NOTES:
 *   - The source data array is intentionally empty at catalog time;
 *     population happens elsewhere
 *   - fill-opacity comment records the derived default (0.8 * 0.3)
 *
 * AI AGENT NOTES:
 *   - Keep the 'geojson' source type and empty FeatureCollection shape;
 *     downstream code may assume the source is mutable
 *   - Sentinel-2 / Google Earth Engine attribution is declared here
 *     for the sources UI
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

export const EnvironmentalNdviSource: MapSourceContract = {
  id: 'ee_ndvi',
  label: 'Vegetation Index (NDVI)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'geojson',
    data: { 
      type: 'FeatureCollection', 
      features: [] 
    }
  },
  mapLibreLayers: [
    {
      id: 'ee-ndvi-layer',
      type: 'fill',
      source: 'ee_ndvi',
      paint: {
        'fill-color': '#10b981',
        'fill-opacity': 0.24 // Default (0.8 * 0.3)
      }
    }
  ],
  
  license: 'Open Data',
  attribution: 'Sentinel-2 / Google Earth Engine',
  coverage: 'South Africa',
  
  isRenderable: true,
  isQueryable: false,
  
  userMessages: []
};

// ... others could be added
