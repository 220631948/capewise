/**
 * ============================================================
 * FILE: src/types/LayerCapabilities.ts
 * PURPOSE:
 *   Defines the contract describing runtime capabilities of a map layer.
 *   Lets UI decide which controls (filtering, editing, offline, bbox load)
 *   to render for a given layer without inspecting layer internals.
 *
 * RESPONSIBILITIES:
 *   - Shape the per-layer capability flags and type/geometry classification.
 *
 * ARCHITECTURE ROLE:
 *   Imported by src/registry/layerCapabilityRegistry.ts (which produces
 *   capability records per layer) and src/components/map/LayerPanel.tsx
 *   (which consumes them to toggle UI affordances).
 *
 * KEY ELEMENTS:
 *   - LayerCapabilities interface (layerId, supportsFiltering,
 *     supportsOffline, supportsBBoxLoading, supportsEditing,
 *     geometryType, sourceType)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     Registry assigns capability values for each registered layer.
 *   Output:
 *     LayerPanel reads flags to enable/disable filters, editing, offline
 *     and bounding-box-loading controls.
 *
 * CHANGE NOTES:
 *   - geometryType and sourceType are string unions; adding members may
 *     break exhaustive switches in the registry or panel.
 *   - Removing a flag breaks both registry entries and panel consumers.
 *
 * AI AGENT NOTES:
 *   - Keep capability defaults centralized in the registry, not here.
 *   - Do not duplicate these fields in component-local types.
 * ============================================================
 */
export interface LayerCapabilities {
  layerId: string;
  supportsFiltering: boolean;
  supportsOffline: boolean;
  supportsBBoxLoading: boolean;
  supportsEditing: boolean;
  geometryType: 'Point' | 'LineString' | 'Polygon' | 'MultiPolygon' | 'Raster' | 'Unknown';
  sourceType: 'vector' | 'raster' | 'geojson';
}
