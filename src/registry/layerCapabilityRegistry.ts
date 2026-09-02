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
