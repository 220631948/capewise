/**
 * ============================================================
 * FILE: src/store/overlayRegistryStore.ts
 * PURPOSE:
 *   Active overlay docking coordinator that tracks the currently open major UI 
 *   components (Drawers, Modals, Agents) to automatically minimize secondary 
 *   floating HUDs (Draw Toolbar, Map Legend) and prevent Z-index collisions.
 *
 * RESPONSIBILITIES:
 *   - Track active major overlay (RightDetailDrawer, GisAgentPanel, etc.)
 *   - Provide global boolean `isAnyMajorOverlayActive`
 *
 * ARCHITECTURE ROLE:
 *   Global state manager (Zustand) connecting MapPage layout state to 
 *   descendant floating HUDs.
 *
 * KEY ELEMENTS:
 *   - useOverlayRegistry
 *   - MajorOverlayId
 *
 * DEPENDENCIES:
 *   - zustand
 *
 * DATA FLOW:
 *   Input: Overlay mount/unmount triggers from MapPage
 *   Output: forceMinimize broadcast to secondary HUDs
 *
 * CHANGE NOTES:
 *   - Designed to guarantee >= 75% visible map canvas
 *
 * AI AGENT NOTES:
 *   - HUD components should listen to `isAnyMajorOverlayActive()` and gracefully compact themselves.
 * ============================================================
 */
import { create } from 'zustand';

export type MajorOverlayId = 
  | 'right-drawer' 
  | 'osint-drawer' 
  | 'gis-agent' 
  | 'similar-parcels' 
  | 'compare-modal' 
  | 'osint-verification'
  | 'none';

interface OverlayRegistryStore {
  activeMajorOverlay: MajorOverlayId;
  setActiveMajorOverlay: (id: MajorOverlayId) => void;
  isAnyMajorOverlayActive: () => boolean;
}

export const useOverlayRegistry = create<OverlayRegistryStore>((set, get) => ({
  activeMajorOverlay: 'none',
  setActiveMajorOverlay: (id) => set({ activeMajorOverlay: id }),
  isAnyMajorOverlayActive: () => get().activeMajorOverlay !== 'none',
}));
