/**
 * ============================================================
 * FILE: src/components/map/mapPresets.ts
 * PURPOSE:
 *   Pure data module defining the MapPreset contract and built-in
 *   SYSTEM_PRESETS used by MapPage keyboard shortcuts (Cmd/Ctrl+1..5)
 *   and MapPresetSelector without pulling React UI or Firestore into
 *   the initial MapPage bundle.
 *
 * RESPONSIBILITIES:
 *   - Export MapPreset interface
 *   - Export SYSTEM_PRESETS constant array
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency data module imported synchronously by MapPage.tsx
 *   and re-exported by MapPresetSelector.tsx for backwards compatibility.
 *
 * KEY ELEMENTS:
 *   - MapPreset interface
 *   - SYSTEM_PRESETS array
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: None (static configuration)
 *   Output: Preset definitions for map layer toggles and shortcuts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted verbatim from MapPresetSelector.tsx so MapPage
 *     keeps Cmd/Ctrl+1..5 preset shortcuts synchronous without eagerly
 *     bundling MapPresetSelector UI and Firestore persistence code.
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
