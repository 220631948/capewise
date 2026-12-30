/**
 * ============================================================
 * FILE: src/components/map/mapPresets.ts
 * PURPOSE:
 *   Pure data module exporting the MapPreset interface and built-in
 *   SYSTEM_PRESETS array for CapeWise /app/map. Extracted from
 *   MapPresetSelector.tsx so MapPage keyboard shortcuts (Cmd/Ctrl+1..5)
 *   can read preset layer definitions synchronously without bundling
 *   MapPresetSelector UI or Firestore persistence into the eager MapPage chunk.
 *
 * RESPONSIBILITIES:
 *   - Define the MapPreset interface
 *   - Export SYSTEM_PRESETS (built-in map layer presets)
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency pure data module shared by MapPage (synchronous
 *   keyboard shortcuts) and MapPresetSelector (re-exported for backward
 *   compatibility).
 *
 * KEY ELEMENTS:
 *   - MapPreset interface
 *   - SYSTEM_PRESETS array
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data)
 *
 * DATA FLOW:
 *   Input: none
 *   Output: Static preset definitions consumed by MapPage and MapPresetSelector
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted verbatim from src/components/map/MapPresetSelector.tsx
 *     to decouple synchronous Cmd/Ctrl+1..5 preset shortcuts from lazy UI chrome.
 *
 * AI AGENT NOTES:
 *   - Keep this file free of React, DOM, Firebase, or service imports.
 * ============================================================
 */

export interface MapPreset {
  id: string;
  name: string;
  description: string;
  layers: string[];
  viewport?: {
    latitude: number;
    longitude: number;
    zoom: number;
  };
}

// 5 System Presets corresponding to Cmd+1 to Cmd+5
export const SYSTEM_PRESETS: MapPreset[] = [
  {
    id: 'preset_traffic_mobility',
    name: 'Traffic & Urban Mobility',
    description: 'Real-time Google Maps traffic overlay & cadastre',
    layers: ['wcgp-cadastre-vector', 'google-traffic'],
  },
  {
    id: 'preset_zoning_cadastre',
    name: 'Zoning & Cadastre Overlay',
    description: 'Statutory zoning scheme and erf boundaries',
    layers: ['wcgp-cadastre-vector', 'wcgp-zoning', 'zonation_overlay'],
  },
  {
    id: 'preset_infrastructure_development',
    name: 'Infrastructure & Projects',
    description: 'Active municipal networks and public utilities',
    layers: ['wcgp-cadastre-vector', 'infrastructure_overlay', 'development_applications'],
  },
  {
    id: 'preset_botanical_conservation',
    name: 'Fynbos Conservation Zone',
    description: 'Ecological botanical and contour overlays',
    layers: ['wcgp-cadastre-vector', 'contours', 'solar_potential'],
  },
  {
    id: 'preset_civil_security',
    name: 'Crime & Security Index',
    description: 'Civil safety incident report heatmaps',
    layers: ['wcgp-cadastre-vector', 'crime_heatmap'],
  },
  {
    id: 'preset_default_clear',
    name: 'Base Cadastre Map Only',
    description: 'Minimal base property parcels boundaries',
    layers: ['wcgp-cadastre-vector'],
  },
];
