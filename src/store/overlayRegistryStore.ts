/**
 * ============================================================
 * FILE: src/store/overlayRegistryStore.ts
 * PURPOSE:
 *   Canonical workspace composition coordinator and active overlay state machine
 *   for the CapeWise GIS workstation (/app/map). Enforces spatial zoning,
 *   overlay priority hierarchy, and mutual exclusivity invariants (INV-01..INV-09)
 *   to eliminate visual collisions between docks, floating HUDs, search, toolbars,
 *   legends, and major analytical studios.
 *
 * RESPONSIBILITIES:
 *   - Track active major overlay (RightDetailDrawer, SuitabilityStudio, ValuationAppeal, GisAgent)
 *   - Enforce single primary map tool invariant: select XOR draw XOR measure XOR buffer XOR drag (INV-01)
 *   - Enforce single contextual tool invariant (INV-02)
 *   - Enforce search surface exclusivity: OmniSearch XOR SpatialQuery XOR AI builder (INV-05)
 *   - Own tool-surface booleans (showBuffer, isBufferPanelOpen, showSpatialBuilder) — Slice 2
 *     inversion: Zustand is canonical, MapPage locals deleted, components read the store
 *   - Coordinate utility surfaces: MapLegend, OverviewMiniMap, MapStatusHUD
 *   - Provide global queries: isAnyMajorOverlayActive, isModalLocked
 *   - Enforce deterministic state transitions and transient overlay yield policies
 *
 * ARCHITECTURE ROLE:
 *   Global Zustand state manager connecting MapPage workspace layout state to
 *   all floating HUDs and contextual docks.
 *
 * KEY ELEMENTS:
 *   - useOverlayRegistry (exported Zustand hook)
 *   - MajorOverlayId, PrimaryToolId, ContextualToolId, SearchSurfaceId, OverlayZone
 *   - Exclusive setters enforcing state transitions and auto-yield rules
 *
 * DEPENDENCIES:
 *   - zustand
 *
 * DATA FLOW:
 *   Input: Tool activations, search triggers, drawer opens, and modal events
 *   Output: Synchronized state broadcasts to HUDs, toolbars, and layout docks
 *
 * CHANGE NOTES:
 *   - 2026-10-03: Remediated layout composition per GIS Workstation Blueprint;
 *     extended MajorOverlayId to support suitability-studio, valuation-appeal,
 *     geoprocessing, and market-chat; added PrimaryToolId, ContextualToolId,
 *     SearchSurfaceId, and modalLock state with automatic yield cascades.
 *   - 2026-10-04 (Slice 2 — store inversion): showBuffer / isBufferPanelOpen /
 *     showSpatialBuilder promoted into the store with INV-01/02/05-coherent
 *     transitions; Escape hierarchy now closes builder (search layer) and
 *     paired buffer/measure/draw tool layers deterministically.
 *   - 2026-12-28: Registered basemap-flyout and viewpoints-3d-flyout in
 *     HudExclusiveExpandSource and added activeControlFlyout coordination so
 *     competing bottom HUD chrome yields cleanly until control flyouts close.
 *   - 2026-12-26: Centralized map HUD exclusivity state (HudExclusiveExpandSource,
 *     lastExclusiveExpand, requestHudExclusiveExpand, forwardHudExclusiveExpandWindowEvent,
 *     and useHudExclusiveExpandSubscription) so components subscribe to the store
 *     instead of registering duplicated window event listeners.
 *
 * AI AGENT NOTES:
 *   - Never bypass invariants by writing raw z-index hacks.
 *   - When adding a new map surface, classify it under a canonical category and zone.
 * ============================================================
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';

export const HUD_EXCLUSIVE_EXPAND_EVENT = 'capewise:hud:exclusive-expand' as const;

export type HudExclusiveExpandSource =
  | 'time-series'
  | 'map-legend'
  | 'diagnostics-overlay'
  | 'draw-toolbar'
  | 'suitability-studio'
  | 'gis-agent'
  | 'market-chat'
  | 'map-controller'
  | 'fab-menu'
  | 'basemap-flyout'
  | 'viewpoints-3d-flyout'
  | 'camera-pad-flyout';

export type ControlFlyoutId =
  | 'none'
  | 'basemap-flyout'
  | 'viewpoints-3d-flyout'
  | 'camera-pad-flyout';

export interface HudExclusiveExpandRecord {
  source: string;
  seq: number;
}

export type MajorOverlayId =
  | 'right-drawer'
  | 'osint-drawer'
  | 'gis-agent'
  | 'similar-parcels'
  | 'compare-modal'
  | 'osint-verification'
  | 'suitability-studio'
  | 'valuation-appeal'
  | 'geoprocessing'
  | 'market-chat'
  | 'collaboration-panel'
  | 'none';

export type PrimaryToolId =
  | 'none'
  | 'select'
  | 'draw'
  | 'measure'
  | 'buffer'
  | 'drag';

export type ContextualToolId =
  | 'none'
  | 'buffer'
  | 'measurement'
  | 'drawing'
  | 'geoprocessing';

export type SearchSurfaceId =
  | 'closed'
  | 'omni'
  | 'spatial-query';

export type OverlayZone =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'left-dock'
  | 'right-dock';

interface OverlayRegistryStore {
  // Major overlays (INV-03)
  activeMajorOverlay: MajorOverlayId;
  setActiveMajorOverlay: (id: MajorOverlayId) => void;
  isAnyMajorOverlayActive: () => boolean;

  // Primary map tools (INV-01)
  activePrimaryTool: PrimaryToolId;
  setActivePrimaryTool: (tool: PrimaryToolId) => void;

  // Contextual tools (INV-02)
  activeContextualTool: ContextualToolId;
  setActiveContextualTool: (tool: ContextualToolId) => void;

  // Search surfaces (INV-05)
  activeSearch: SearchSurfaceId;
  setActiveSearch: (search: SearchSurfaceId) => void;

  // Slice 2 — store-backed tool surfaces (Zustand canonical; MapPage locals deleted).
  // showBuffer = parametric buffer layer/tool active (primary tool 'buffer').
  // isBufferPanelOpen = buffer parameter panel expanded (contextual 'buffer').
  // showSpatialBuilder = AI Spatial Query builder expanded (search surface).
  showBuffer: boolean;
  setShowBuffer: (open: boolean | ((prev: boolean) => boolean)) => void;
  isBufferPanelOpen: boolean;
  setBufferPanelOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  showSpatialBuilder: boolean;
  setSpatialBuilderOpen: (open: boolean) => void;

  // Utility surfaces
  isLegendExpanded: boolean;
  setLegendExpanded: (expanded: boolean | ((prev: boolean) => boolean)) => void;
  isMiniMapOpen: boolean;
  setMiniMapOpen: (open: boolean | ((prev: boolean) => boolean)) => void;

  // HUD exclusive-expand coordination
  lastExclusiveExpand: HudExclusiveExpandRecord | null;
  requestHudExclusiveExpand: (source: HudExclusiveExpandSource | string) => void;

  // Active control-stack flyout (basemap / 3D viewpoints)
  activeControlFlyout: ControlFlyoutId;
  setActiveControlFlyout: (flyout: ControlFlyoutId) => void;

  // Mobile sheet suppression (<1024px)
  isMobileSheetOpen: boolean;
  setMobileSheetOpen: (open: boolean) => void;

  // Guest onboarding tip visibility (coordinated with mobile reopen pill and sheets)
  isGuestMapTipVisible: boolean;
  setGuestMapTipVisible: (visible: boolean) => void;

  // Background in-flight geometries preserved during tool switching
  inactiveBackgroundFeatures: GeoJSON.FeatureCollection | null;
  setInactiveBackgroundFeatures: (features: GeoJSON.FeatureCollection | null) => void;

  // Modal interaction lock (INV-04)
  isModalLocked: boolean;
  setModalLocked: (locked: boolean) => void;

  // Deterministic Escape handling sequence
  handleGlobalEscape: () => boolean;

  // Reset transient HUDs on major navigation
  resetTransientOverlays: () => void;
}

export const useOverlayRegistry = create<OverlayRegistryStore>((set, get) => ({
  activeMajorOverlay: 'none',
  setActiveMajorOverlay: (id) => {
    set((state) => {
      // If opening a major overlay, yield transient contextual tools, search, and control flyouts
      if (id !== 'none') {
        return {
          activeMajorOverlay: id,
          activeContextualTool: 'none',
          activeSearch: 'closed',
          activeControlFlyout: 'none',
        };
      }
      return { activeMajorOverlay: id };
    });
  },
  isAnyMajorOverlayActive: () => get().activeMajorOverlay !== 'none',

  activePrimaryTool: 'none',
  setActivePrimaryTool: (tool) => {
    set((state) => {
      // When primary tool activates, coordinate contextual tool
      let contextualTool: ContextualToolId = state.activeContextualTool;
      if (tool === 'buffer') contextualTool = 'buffer';
      else if (tool === 'draw') contextualTool = 'drawing';
      else if (tool === 'measure') contextualTool = 'measurement';
      else if (tool === 'none' || tool === 'drag') contextualTool = 'none';

      // INV-01 (Slice 2): buffer surfaces yield to any other primary tool,
      // and 'buffer' activation turns the buffer layer on. Keeps showBuffer /
      // isBufferPanelOpen coherent with the primary-tool slot.
      const yieldBuffer = tool !== 'buffer' && (state.showBuffer || state.isBufferPanelOpen);
      return {
        activePrimaryTool: tool,
        activeContextualTool: contextualTool,
        ...(tool === 'buffer' && !state.showBuffer ? { showBuffer: true } : {}),
        ...(yieldBuffer ? { showBuffer: false, isBufferPanelOpen: false } : {}),
      };
    });
  },

  activeContextualTool: 'none',
  setActiveContextualTool: (tool) => set({ activeContextualTool: tool }),

  activeSearch: 'closed',
  setActiveSearch: (search) => {
    set({
      activeSearch: search,
      // If expanding search, yield competing contextual tools + the AI query
      // builder (INV-05: exactly one expanded search/command surface).
      ...(search !== 'closed'
        ? { activeContextualTool: 'none' as ContextualToolId, showSpatialBuilder: false }
        : {}),
    });
  },

  showBuffer: false,
  setShowBuffer: (open) =>
    set((state) => {
      const next = typeof open === 'function' ? open(state.showBuffer) : open;
      // Contextual 'buffer' is owned by whichever buffer surface stays visible.
      const ctxBuffer = next || state.isBufferPanelOpen;
      return {
        showBuffer: next,
        // INV-01: activating buffer claims the primary-tool slot (yielding
        // measure/draw); deactivating releases it only if it still owns it.
        activePrimaryTool: next
          ? ('buffer' as PrimaryToolId)
          : state.activePrimaryTool === 'buffer'
            ? ('none' as PrimaryToolId)
            : state.activePrimaryTool,
        activeContextualTool: ctxBuffer
          ? ('buffer' as ContextualToolId)
          : state.activeContextualTool === 'buffer'
            ? ('none' as ContextualToolId)
            : state.activeContextualTool,
      };
    }),

  isBufferPanelOpen: false,
  setBufferPanelOpen: (open) =>
    set((state) => {
      const next = typeof open === 'function' ? open(state.isBufferPanelOpen) : open;
      const ctxBuffer = state.showBuffer || next;
      return {
        isBufferPanelOpen: next,
        activeContextualTool: ctxBuffer
          ? ('buffer' as ContextualToolId)
          : state.activeContextualTool === 'buffer'
            ? ('none' as ContextualToolId)
            : state.activeContextualTool,
      };
    }),

  showSpatialBuilder: false,
  setSpatialBuilderOpen: (open) =>
    set((state) => {
      if (open) {
        // INV-05: AI query builder and Omni palette never expand together.
        return state.showSpatialBuilder
          ? {}
          : { showSpatialBuilder: true, activeSearch: 'closed' as SearchSurfaceId };
      }
      return state.showSpatialBuilder ? { showSpatialBuilder: false } : {};
    }),

  isLegendExpanded: false,
  setLegendExpanded: (action) =>
    set((state) => ({
      isLegendExpanded: typeof action === 'function' ? action(state.isLegendExpanded) : action,
    })),

  isMiniMapOpen: false,
  setMiniMapOpen: (action) =>
    set((state) => ({
      isMiniMapOpen: typeof action === 'function' ? action(state.isMiniMapOpen) : action,
    })),

  lastExclusiveExpand: null,
  requestHudExclusiveExpand: (source) => {
    const normalizedSource = source.trim();
    if (!normalizedSource) return;
    set((state) => ({
      lastExclusiveExpand: {
        source: normalizedSource,
        seq: (state.lastExclusiveExpand?.seq ?? 0) + 1,
      },
      ...(normalizedSource !== 'basemap-flyout' &&
      normalizedSource !== 'viewpoints-3d-flyout' &&
      normalizedSource !== 'camera-pad-flyout' &&
      state.activeControlFlyout !== 'none'
        ? { activeControlFlyout: 'none' as ControlFlyoutId }
        : {}),
    }));
  },

  activeControlFlyout: 'none',
  setActiveControlFlyout: (flyout) =>
    set((state) => {
      if (flyout === 'none') {
        return state.activeControlFlyout === 'none'
          ? {}
          : { activeControlFlyout: 'none' as ControlFlyoutId };
      }
      return {
        activeControlFlyout: flyout,
        lastExclusiveExpand: {
          source: flyout,
          seq: (state.lastExclusiveExpand?.seq ?? 0) + 1,
        },
      };
    }),

  isMobileSheetOpen: false,
  setMobileSheetOpen: (open) =>
    set(
      open
        ? { isMobileSheetOpen: true, activeControlFlyout: 'none' as ControlFlyoutId }
        : { isMobileSheetOpen: false },
    ),

  isGuestMapTipVisible: false,
  setGuestMapTipVisible: (visible) => set({ isGuestMapTipVisible: visible }),

  inactiveBackgroundFeatures: null,
  setInactiveBackgroundFeatures: (features) => set({ inactiveBackgroundFeatures: features }),

  isModalLocked: false,
  setModalLocked: (locked) =>
    set(
      locked
        ? { isModalLocked: true, activeControlFlyout: 'none' as ControlFlyoutId }
        : { isModalLocked: false },
    ),

  handleGlobalEscape: () => {
    const s = get();
    // 1. Modals
    if (s.isModalLocked) {
      set({ isModalLocked: false });
      return true;
    }
    // 2. Major Overlays
    if (s.activeMajorOverlay !== 'none') {
      set({ activeMajorOverlay: 'none' });
      return true;
    }
    // 3. Search / Command Palette (incl. AI spatial builder — INV-05)
    if (s.activeSearch !== 'closed') {
      set({ activeSearch: 'closed' });
      return true;
    }
    if (s.showSpatialBuilder) {
      set({ showSpatialBuilder: false });
      return true;
    }
    // 4. Contextual Tool (paired primary/contextual surfaces close as ONE layer)
    if (s.activeContextualTool === 'buffer') {
      if (s.isBufferPanelOpen) {
        get().setBufferPanelOpen(false); // panel yields first; tool layer stays
        return true;
      }
      if (s.showBuffer) {
        get().setShowBuffer(false); // clears primary + contextual buffer together
        return true;
      }
      set({ activeContextualTool: 'none' });
      return true;
    }
    if (s.activeContextualTool !== 'none') {
      const pairedPrimary: PrimaryToolId | null =
        s.activeContextualTool === 'measurement'
          ? 'measure'
          : s.activeContextualTool === 'drawing'
            ? 'draw'
            : null;
      if (pairedPrimary && s.activePrimaryTool === pairedPrimary) {
        set({ activePrimaryTool: 'none', activeContextualTool: 'none' });
        return true;
      }
      set({ activeContextualTool: 'none' });
      return true;
    }
    // 5. Primary Tool
    if (s.activePrimaryTool !== 'none') {
      set({ activePrimaryTool: 'none' });
      return true;
    }
    // 6. Utility (Legend)
    if (s.isLegendExpanded) {
      set({ isLegendExpanded: false });
      return true;
    }
    return false;
  },

  resetTransientOverlays: () =>
    set({
      activeContextualTool: 'none',
      activeSearch: 'closed',
      activeControlFlyout: 'none',
    }),
}));

export function extractHudExclusiveExpandSource(event: Event): string | null {
  if (!('detail' in event)) return null;
  const detail = (event as CustomEvent<unknown>).detail;
  if (!detail || typeof detail !== 'object' || !('source' in detail)) return null;
  const source = (detail as { source?: unknown }).source;
  if (typeof source !== 'string') return null;
  const trimmed = source.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function forwardHudExclusiveExpandWindowEvent(event: Event): void {
  const source = extractHudExclusiveExpandSource(event);
  if (source) {
    useOverlayRegistry.getState().requestHudExclusiveExpand(source);
  }
}

export function useHudExclusiveExpandSubscription(
  onExclusiveExpand: (source: string) => void,
): void {
  const callbackRef = useRef(onExclusiveExpand);
  const lastSeenSeqRef = useRef<number>(
    useOverlayRegistry.getState().lastExclusiveExpand?.seq ?? 0,
  );

  useEffect(() => {
    callbackRef.current = onExclusiveExpand;
  }, [onExclusiveExpand]);

  useEffect(() => {
    return useOverlayRegistry.subscribe((state) => {
      const next = state.lastExclusiveExpand;
      if (!next || next.seq <= lastSeenSeqRef.current) return;
      lastSeenSeqRef.current = next.seq;
      callbackRef.current(next.source);
    });
  }, []);
}
