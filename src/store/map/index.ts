/**
 * ============================================================
 * FILE: src/store/map/index.ts
 * PURPOSE: Public import surface for the map workspace intent store.
 * ============================================================
 */
export {
  useMapWorkspaceStore,
  resetMapWorkspaceStore,
  createInitialIntent,
  selectSelection,
  MAP_INTENT_KEYS,
  DOCK_MIN_WIDTH,
  DOCK_MAX_WIDTH,
  DOCK_DEFAULT_WIDTH,
} from './mapWorkspaceStore';

export type {
  MapWorkspaceState,
  MapWorkspaceIntent,
  MapWorkspaceActions,
  DockObject,
  ParcelSection,
  MapTool,
  BaseMapId,
} from './mapWorkspaceStore';
