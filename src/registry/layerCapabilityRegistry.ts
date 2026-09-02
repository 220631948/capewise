/**
 * ============================================================
 * FILE: src/registry/layerCapabilityRegistry.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's registry layer, contributing to overall system architecture.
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
 * FILE: src/registry/layerCapabilityRegistry.ts
 * PURPOSE:
 *   Static registry mapping layer identifiers to their capabilities. Serves
 *   as the single source of truth for which operations (view, query,
 *   buffer, download, analyze) each platform layer supports, consumed by
 *   UI components to enable/disable controls.
 *
 * RESPONSIBILITIES:
 *   - Define layerCapabilityRegistry: LayerCapabilities[] catalog
 *   - Provide getLayerCapabilities(layerId) lookup helper
 *   - Maintain capability metadata per layer (id, name, operations)
 *
 * ARCHITECTURE ROLE:
 *   Shared registry module under src/registry; pure data layer with no
 *   side effects, imported by workspace UI and analysis tools.
 *
 * KEY ELEMENTS:
 *   - layerCapabilityRegistry (exported const)
 *   - getLayerCapabilities(layerId) (exported function)
 *
 * DEPENDENCIES:
 *   - ../types/LayerCapabilities
 *
 * DATA FLOW:
 *   Input:
 *     layerId (string)
 *   Output:
 *     LayerCapabilities object (or undefined when unknown)
 *
 * CHANGE NOTES:
 *   - Keep in sync with the LayerCapabilities type definition
 *
 * AI AGENT NOTES:
 *   - New layers must be registered here before UI capabilities work
 * ============================================================
 */
import { LayerCapabilities } from '../types/LayerCapabilities';

export const layerCapabilityRegistry: LayerCapabilities[] = [
  {
    layerId: 'erf_boundaries',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: true,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'zoning_dms',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'wcgp-cadastre-vector',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: true,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'wcgp-zoning',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'schools',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Point',
    sourceType: 'vector'
  },
  {
    layerId: 'health_care',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Point',
    sourceType: 'vector'
  },
  {
    layerId: 'train_stations',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Point',
    sourceType: 'vector'
  },
  {
    layerId: 'libraries',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Point',
    sourceType: 'vector'
  },
  {
    layerId: 'ee_ndvi',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_landcover',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_water',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_flood_indicator',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_lst',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_elevation',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'ee_slope',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'google-traffic',
    supportsFiltering: false,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Raster',
    sourceType: 'raster'
  },
  {
    layerId: 'flood-risk',
    supportsFiltering: true,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'compliance-risk',
    supportsFiltering: true,
    supportsOffline: false,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'sa_deeds',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'Polygon',
    sourceType: 'vector'
  },
  {
    layerId: 'myciti_routes',
    supportsFiltering: true,
    supportsOffline: true,
    supportsBBoxLoading: true,
    supportsEditing: false,
    geometryType: 'LineString',
    sourceType: 'vector'
  }
];

export function getLayerCapabilities(layerId: string): LayerCapabilities | undefined {
  return layerCapabilityRegistry.find(c => c.layerId === layerId);
}
