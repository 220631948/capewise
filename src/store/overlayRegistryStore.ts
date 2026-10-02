/**
 * ============================================================
 * FILE: src/store/overlayRegistryStore.ts
 * PURPOSE:
 *   Active overlay docking coordinator and map interaction mode state
 *   machine for CapeWise. Tracks the currently open major UI components
 *   (Drawers, Modals, Agents) to automatically minimize secondary floating
 *   HUDs (Draw Toolbar, Map Legend) and prevent Z-index collisions, while
 *   also owning the semantic map interaction mode (idle/select/draw/
 *   measure/buffer) that drawing and analysis tools report into.
 *
 * RESPONSIBILITIES:
 *   - Track active major overlay (RightDetailDrawer, GisAgentPanel, etc.)
 *   - Provide global boolean `isAnyMajorOverlayActive`
 *   - Own the MapMode finite state machine with guarded transitions
 *   - Map low-level DrawToolbar tools to high-level MapMode via drawToolToMapMode
 *
 * ARCHITECTURE ROLE:
 *   Global state manager (Zustand) connecting MapPage layout state to
 *   descendant floating HUDs, and the canonical map-interaction mode store
 *   consumed by selection/buffer/workflow machinery.
 *
 * KEY ELEMENTS:
 *   - useOverlayRegistry
 *   - MajorOverlayId
 *   - MapMode ('idle' | 'select' | 'draw' | 'measure' | 'buffer')
 *   - MAP_MODE_TRANSITIONS guarded transition table
 *   - drawToolToMapMode tool->mode mapper
 *
 * DEPENDENCIES:
 *   - zustand
 *   - type-only DrawMode from @/components/map/DrawToolbar
 *
 * DATA FLOW:
 *   Input: Overlay mount/unmount triggers from MapPage; tool/mode changes
 *     from DrawToolbar and analysis panels.
 *   Output: forceMinimize broadcast to secondary HUDs; semantic mapMode
 *     consumed by selection/buffer workflows.
 *
 * CHANGE NOTES:
 *   - Designed to guarantee >= 75% visible map canvas
 *   - 2026-09-19 (CW-MAP-003): added MapMode state machine with guarded
 *     setMode/setDrawTool; work modes exit via 'select'/'idle'
 *   - 2026-09-20: registered 'market-chat' as a MajorOverlayId so Market
 *     Chat can dock as a major overlay and drive secondary HUD minimization
 *
 * AI AGENT NOTES:
 *   - HUD components should listen to `isAnyMajorOverlayActive()` and gracefully compact themselves.
 *   - Only set mode through setMode/setDrawTool so the transition table is
 *     respected; direct store mutation bypasses guards.
 *   - 'edit' is a DrawMode guard value only and maps to 'select'.
 * ============================================================
 */
import { create } from 'zustand';
import type { DrawMode } from '@/components/map/DrawToolbar';
import { resolveExclusiveGroups, resolveYields } from '@/components/map/workspace/workspaceGeometry';

export type MajorOverlayId = 
  | 'right-drawer' 
  | 'osint-drawer' 
  | 'gis-agent' 
  | 'similar-parcels' 
  | 'compare-modal' 
  | 'osint-verification'
  | 'market-chat'
  | 'none';

export type MapMode = 'idle' | 'select' | 'draw' | 'measure' | 'buffer';

export const MAP_MODE_TRANSITIONS: Readonly<Record<MapMode, readonly MapMode[]>> = {
  idle: ['select', 'draw', 'measure', 'buffer'],
  select: ['draw', 'measure', 'buffer'],
  draw: ['select', 'idle'],
  measure: ['select', 'idle'],
  buffer: ['select', 'idle'],
};

export function drawToolToMapMode(tool: DrawMode): MapMode {
  switch (tool) {
    case 'point':
    case 'line':
    case 'polygon':
    case 'square':
      return 'draw';
    case 'radius':
      return 'buffer';
    default:
      return 'select';
  }
}

interface OverlayRegistryStore {
  activeMajorOverlay: MajorOverlayId;
  setActiveMajorOverlay: (id: MajorOverlayId) => void;
  isAnyMajorOverlayActive: () => boolean;
  mapMode: MapMode;
  setMode: (mode: MapMode) => void;
  setDrawTool: (tool: DrawMode) => void;
  resetMode: () => void;

  /**
   * Ids of surfaces currently open, using the placement ids declared in
   * workspaceGeometry. MapPage reports these from its own booleans; the store
   * never owns the underlying feature state.
   */
  openSurfaces: string[];
  /** Ids that must yield because a higher-priority surface is open. */
  yielding: string[];
  /** Which surface won each exclusive band (primaryTool/search/contextual/major). */
  exclusiveOwners: Record<string, string | null>;
  setSurfaceOpen: (id: string, open: boolean) => void;
  syncSurfaces: (openIds: Iterable<string>) => void;
  isSurfaceOpen: (id: string) => boolean;
  isYielding: (id: string) => boolean;
}

/** Recompute derived coordination from the open set. Pure per call. */
function coordinate(openSurfaces: string[]) {
  const set = new Set(openSurfaces);
  return {
    openSurfaces,
    yielding: [...resolveYields(set)],
    exclusiveOwners: resolveExclusiveGroups(set) as Record<string, string | null>,
  };
}

export const useOverlayRegistry = create<OverlayRegistryStore>((set, get) => ({
  activeMajorOverlay: 'none',
  setActiveMajorOverlay: (id) => set({ activeMajorOverlay: id }),
  isAnyMajorOverlayActive: () => get().activeMajorOverlay !== 'none',
  mapMode: 'select',
  setMode: (mode) => {
    const from = get().mapMode;
    if (mode === from) return;
    if (!MAP_MODE_TRANSITIONS[from].includes(mode)) return;
    set({ mapMode: mode });
  },
  setDrawTool: (tool) => set({ mapMode: drawToolToMapMode(tool) }),
  resetMode: () => set({ mapMode: 'select' }),

  openSurfaces: [],
  yielding: [],
  exclusiveOwners: { primaryTool: null, search: null, contextualTool: null, majorOverlay: null, modal: null },
  setSurfaceOpen: (id, open) => {
    const current = get().openSurfaces;
    const has = current.includes(id);
    if (has === open) return;
    const next = open ? [...current, id] : current.filter((x) => x !== id);
    set(coordinate(next));
  },
  syncSurfaces: (openIds) => {
    const next = [...new Set(openIds)].sort();
    const current = get().openSurfaces;
    if (next.length === current.length && next.every((id, i) => id === current[i])) return;
    set(coordinate(next));
  },
  isSurfaceOpen: (id) => get().openSurfaces.includes(id),
  isYielding: (id) => get().yielding.includes(id),
}));