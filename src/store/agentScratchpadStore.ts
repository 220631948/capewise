/**
 * ============================================================
 * FILE: src/store/agentScratchpadStore.ts
 * PURPOSE:
 *   Zustand store managing the ephemeral "Agent Scratchpad" vector layer on
 *   the MapLibre canvas. Stores and synchronizes spatial features generated
 *   by agent tool runs (buffers, cadastre polygons, NDVI bounding footprints,
 *   OSM amenities) and coordinates bi-directional evidence highlighting.
 *
 * RESPONSIBILITIES:
 *   - Store ephemeral FeatureCollection produced by active agent runs.
 *   - Manage activeEvidenceId for bi-directional hover/click synchronization
 *     between the Unified Intelligence Rail and the MapLibre viewport.
 *   - Auto-clear or append features when new queries execute.
 *   - Provide toggle visibility and "Save to Workspace" bridge to permanent layers.
 *
 * ARCHITECTURE ROLE:
 *   Client-side state bridge between the Unified Intelligence Rail
 *   (UnifiedIntelligenceRail.tsx) and the map canvas layer rendering
 *   (MapCanvas.tsx / MapContainer.tsx).
 *
 * KEY ELEMENTS:
 *   - useAgentScratchpadStore
 *   - AgentScratchpadState (features, activeEvidenceId, isVisible, actions)
 *
 * DEPENDENCIES:
 *   - zustand (create)
 *   - geojson (Feature, FeatureCollection)
 *
 * DATA FLOW:
 *   Input: ToolResult GeoJSON payloads streamed via SSE.
 *   Output: Ephemeral GeoJSON source data fed to MapLibre layers.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial implementation per Decision A3 of the architectural
 *     interview for isolated, non-destructive agent spatial overlays.
 *   - 2026-12-28: Added typed AgentMapAction queue (buffer, highlight, layers)
 *     to replace legacy window gis:buffer / gis:highlight / gis:layers events.
 *
 * AI AGENT NOTES:
 *   - All coordinates in features MUST be standard EPSG:4326 [lng, lat].
 *   - Always preserve feature.properties with id, evidenceId, and toolName.
 * ============================================================
 */

import { create } from 'zustand';
import type { Feature, FeatureCollection } from 'geojson';

export type AgentMapAction =
  | {
      type: 'buffer';
      lng: number;
      lat: number;
      radiusMeters?: number;
      label?: string;
    }
  | {
      type: 'highlight';
      lng: number;
      lat: number;
      label?: string;
    }
  | {
      type: 'layers';
      layers: string[];
    };

export interface AgentScratchpadState {
  features: FeatureCollection;
  activeEvidenceId: string | null;
  isVisible: boolean;
  querySummary: string | null;
  pendingMapAction: AgentMapAction | null;

  setFeatures: (fc: FeatureCollection, querySummary?: string) => void;
  addFeature: (feature: Feature) => void;
  clearScratchpad: () => void;
  setActiveEvidenceId: (id: string | null) => void;
  setIsVisible: (visible: boolean) => void;
  toggleVisibility: () => void;
  dispatchMapAction: (action: AgentMapAction) => void;
  clearPendingMapAction: () => void;
}

const EMPTY_COLLECTION: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export const useAgentScratchpadStore = create<AgentScratchpadState>((set) => ({
  features: EMPTY_COLLECTION,
  activeEvidenceId: null,
  isVisible: true,
  querySummary: null,
  pendingMapAction: null,

  setFeatures: (fc, querySummary) =>
    set({
      features: fc,
      querySummary: querySummary ?? null,
      isVisible: true,
    }),

  addFeature: (feature) =>
    set((state) => ({
      features: {
        type: 'FeatureCollection',
        features: [...state.features.features, feature],
      },
      isVisible: true,
    })),

  clearScratchpad: () =>
    set({
      features: EMPTY_COLLECTION,
      activeEvidenceId: null,
      querySummary: null,
    }),

  setActiveEvidenceId: (id) => set({ activeEvidenceId: id }),

  setIsVisible: (visible) => set({ isVisible: visible }),

  toggleVisibility: () => set((state) => ({ isVisible: !state.isVisible })),

  dispatchMapAction: (action) => set({ pendingMapAction: action }),

  clearPendingMapAction: () => set({ pendingMapAction: null }),
}));
