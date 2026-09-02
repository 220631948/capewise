/**
 * ============================================================
 * FILE: src/store/overlayRegistryStore.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's store layer, contributing to overall system architecture.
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
