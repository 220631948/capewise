/**
 * ============================================================
 * FILE: src/store/map/mapWorkspaceStore.ts
 * PURPOSE:
 *   Intent-only Zustand store for the /app/map workspace. Holds what the
 *   user is looking at and doing (selection ids, dock state, tool mode,
 *   layer toggles) and nothing else.
 * RESPONSIBILITIES:
 *   - Own workspace intent: selection ids, dock object/section, tool mode,
 *     basemap id, active layer ids, opacity map, search/filter flags
 *   - Expose actions that keep those values consistent (additive selection,
 *     exclusive tool mode, clamped opacity/width)
 *   - Persist layout intent only (dock width, dock open object, left rail)
 * ARCHITECTURE ROLE:
 *   Runtime source of truth for workspace intent. MapLibre stays in refs,
 *   server data stays in hooks, geometry stays in the GIS layer.
 * KEY ELEMENTS:
 *   - MapWorkspaceState, DockObject, ParcelSection, MapTool, BaseMapId
 *   - useMapWorkspaceStore, resetMapWorkspaceStore, MAP_INTENT_KEYS
 * DEPENDENCIES:
 *   - zustand, zustand/middleware (persist, createJSONStorage)
 * DATA FLOW:
 *   Input: user intent from map UI
 *   Output: selectors consumed by dock, drawers, rails and map chrome
 * CHANGE NOTES:
 *   - 2026-11-08: Created per Phase 0 contract (D2 intent-only, D9 collapsed
 *     rail). Deliberately does NOT persist layers/baseMap: useMapSessionPersistence
 *     and useLayerPreferences are the durable writers until Phase 1 migration.
 * AI AGENT NOTES:
 *   - Never import maplibre-gl, React or any fetch layer into this file.
 *   - Never add geometry, GeoJSON, API payloads or derived metrics here.
 *   - selectedParcelId is an id, not an ErfRecord.
 *   - 'suitability' dock object persisted here; studio geometry stays in the GIS layer.
 * ============================================================
 */

import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';

export type DockObject = 'parcel' | 'layers' | 'analysis' | 'ai' | 'suitability';
export type ParcelSection = 'overview' | 'planning' | 'valuation' | 'environment' | 'deals';
export type MapTool = 'select' | 'draw' | 'buffer' | 'measure' | 'none';
export type BaseMapId = 'roadmap' | 'satellite' | 'hybrid' | 'streets' | 'terrain' | 'dark';

export const DOCK_MIN_WIDTH = 320;
export const DOCK_MAX_WIDTH = 480;
export const DOCK_DEFAULT_WIDTH = 360;

/** Every key the store is allowed to own. Guards against geometry creeping in. */
export const MAP_INTENT_KEYS = [
  'selectedParcelId',
  'selectedParcelIds',
  'hoveredParcelId',
  'dockOpen',
  'dockObject',
  'parcelSection',
  'dockWidth',
  'leftRailExpanded',
  'tool',
  'drawMode',
  'baseMap',
  'activeLayers',
  'layerOpacities',
  'searchQuery',
  'filtersOpen',
] as const;

export interface MapWorkspaceIntent {
  selectedParcelId: string | null;
  selectedParcelIds: string[];
  hoveredParcelId: string | null;
  dockOpen: boolean;
  dockObject: DockObject;
  parcelSection: ParcelSection;
  dockWidth: number;
  leftRailExpanded: boolean;
  tool: MapTool;
  drawMode: string | null;
  baseMap: BaseMapId;
  activeLayers: string[];
  layerOpacities: Record<string, number>;
  searchQuery: string;
  filtersOpen: boolean;
}

export interface MapWorkspaceActions {
  selectParcel: (id: string, additive?: boolean) => void;
  toggleParcelSelection: (id: string) => void;
  clearSelection: () => void;
  setHoveredParcel: (id: string | null) => void;
  openDock: (object: DockObject) => void;
  closeDock: () => void;
  setParcelSection: (section: ParcelSection) => void;
  setDockWidth: (width: number) => void;
  setLeftRailExpanded: (expanded: boolean) => void;
  setTool: (tool: MapTool) => void;
  setDrawMode: (mode: string | null) => void;
  setBaseMap: (id: BaseMapId) => void;
  toggleLayer: (id: string) => void;
  setLayerOpacity: (id: string, opacity: number) => void;
  setSearchQuery: (q: string) => void;
  setFiltersOpen: (open: boolean) => void;
}

export type MapWorkspaceState = MapWorkspaceIntent & MapWorkspaceActions;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function createInitialIntent(): MapWorkspaceIntent {
  return {
    selectedParcelId: null,
    selectedParcelIds: [],
    hoveredParcelId: null,
    dockOpen: false,
    dockObject: 'parcel',
    parcelSection: 'overview',
    dockWidth: DOCK_DEFAULT_WIDTH,
    leftRailExpanded: false,
    tool: 'none',
    drawMode: null,
    baseMap: 'hybrid',
    activeLayers: [],
    layerOpacities: {},
    searchQuery: '',
    filtersOpen: false,
  };
}

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

export const useMapWorkspaceStore = create<MapWorkspaceState>()(
  persist(
    (set) => ({
      ...createInitialIntent(),

      selectParcel: (id, additive = false) =>
        set((state) => {
          if (!additive) {
            return { selectedParcelId: id, selectedParcelIds: [id] };
          }
          const isSelected = state.selectedParcelIds.includes(id);
          const next = isSelected
            ? state.selectedParcelIds.filter((candidate) => candidate !== id)
            : [...state.selectedParcelIds, id];
          return {
            selectedParcelIds: next,
            selectedParcelId: isSelected ? (next[next.length - 1] ?? null) : id,
          };
        }),

      toggleParcelSelection: (id) => {
        useMapWorkspaceStore.getState().selectParcel(id, true);
      },

      clearSelection: () => set({ selectedParcelId: null, selectedParcelIds: [], hoveredParcelId: null }),

      setHoveredParcel: (id) =>
        set((state) => (state.hoveredParcelId === id ? state : { hoveredParcelId: id })),

      openDock: (object) => set({ dockOpen: true, dockObject: object }),
      closeDock: () => set({ dockOpen: false }),

      setParcelSection: (section) => set({ parcelSection: section }),

      setDockWidth: (width) => set({ dockWidth: clamp(width, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH) }),

      setLeftRailExpanded: (expanded) => set({ leftRailExpanded: expanded }),

      setTool: (tool) => set({ tool, drawMode: tool === 'draw' ? 'polygon' : null }),

      setDrawMode: (mode) => set({ drawMode: mode }),

      setBaseMap: (id) => set({ baseMap: id }),

      toggleLayer: (id) =>
        set((state) => ({
          activeLayers: state.activeLayers.includes(id)
            ? state.activeLayers.filter((layerId) => layerId !== id)
            : [...state.activeLayers, id],
        })),

      setLayerOpacity: (id, opacity) =>
        set((state) => ({
          layerOpacities: { ...state.layerOpacities, [id]: clamp(opacity, 0, 1) },
        })),

      setSearchQuery: (q) => set({ searchQuery: q }),
      setFiltersOpen: (open) => set({ filtersOpen: open }),
    }),
    {
      name: 'capewise:map:workspace:v1',
      version: 1,
      storage: createJSONStorage(() =>
        typeof window !== 'undefined' ? window.localStorage : noopStorage
      ),
      // Layout intent only. Layers/baseMap stay with useMapSessionPersistence.
      partialize: (state) => ({
        dockWidth: state.dockWidth,
        leftRailExpanded: state.leftRailExpanded,
        dockObject: state.dockObject,
      }),
    }
  )
);

/** Test/dev helper: restore initial intent while keeping actions intact. */
export function resetMapWorkspaceStore(): void {
  useMapWorkspaceStore.setState(createInitialIntent());
}

export const selectSelection = (state: MapWorkspaceState) => ({
  selectedParcelId: state.selectedParcelId,
  selectedParcelIds: state.selectedParcelIds,
});
