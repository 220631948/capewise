/**
 * ============================================================
 * FILE: src/store/workspaceGeometryStore.ts
 * PURPOSE:
 *   Single authority for the MapPage workspace's measured geometry: how much
 *   real viewport width the left and right docks occupy, and therefore what
 *   safe area remains for the map canvas and every floating surface. Replaces
 *   five components each recomputing `right: desktopWidth + 16` against a
 *   `useState(360)` that was never updated.
 *
 * RESPONSIBILITIES:
 *   - Hold measured dock widths, viewport size, breakpoint and drag state
 *   - Expose derived safe-area insets for camera padding and zone placement
 *   - Ignore sub-pixel churn so layout updates do not cause render storms
 *
 * ARCHITECTURE ROLE:
 *   Placement layer. Written only by useWorkspaceGeometry (which observes the
 *   panels WorkspacePanelLayout owns) and read by MapPage (camera padding),
 *   MapOverlayZone, and any surface that needs the available map box.
 *   It deliberately holds NO overlay identity or lifecycle state — that stays
 *   in overlayRegistryStore, so there is still exactly one overlay authority.
 *
 * KEY ELEMENTS:
 *   - useWorkspaceGeometryStore
 *   - selectSafeAreaInsets, selectDockWidths
 *
 * DEPENDENCIES:
 *   - zustand
 *   - computeSafeAreaInsets, SafeAreaInsets, WorkspaceMeasurements
 *     from @/components/map/workspace/workspaceGeometry
 *
 * DATA FLOW:
 *   Input:  pixel measurements from ResizeObserver / matchMedia.
 *   Output: geometry state + memoised safe-area insets.
 *
 * CHANGE NOTES:
 *   - Insets are computed on write, not in selectors, so consumers get a stable
 *     object reference and React can bail out when nothing changed.
 *   - isDragging freezes nothing but is exposed so surfaces can suppress
 *     transitions while a handle is being dragged.
 *
 * AI AGENT NOTES:
 *   - Do not put overlay open/close state here; that belongs to the overlay
 *     registry. Mixing them recreates the duplicate-authority problem.
 *   - Do not read window.innerWidth at call sites; publish it through
 *     useWorkspaceGeometry so breakpoints stay single-sourced.
 * ============================================================
 */
import { create } from 'zustand';
import {
  computeSafeAreaInsets,
  type SafeAreaInsets,
  type WorkspaceMeasurements,
} from '@/components/map/workspace/workspaceGeometry';

/** Ignore jitter below this many pixels so resize does not thrash renders. */
const EPSILON_PX = 0.5;

type GeometryFields =
  | 'leftDockWidth'
  | 'rightDockWidth'
  | 'viewportWidth'
  | 'viewportHeight'
  | 'isDesktop';

export type WorkspaceGeometryState = WorkspaceMeasurements & {
  insets: SafeAreaInsets;
  /** Merge measured fields; recomputes insets only when something really moved. */
  publish: (next: Partial<Pick<WorkspaceMeasurements, GeometryFields>>) => void;
  setDragging: (dragging: boolean) => void;
};

const INITIAL: WorkspaceMeasurements = {
  leftDockWidth: 0,
  rightDockWidth: 0,
  viewportWidth: 0,
  viewportHeight: 0,
  isDesktop: true,
  isDragging: false,
};

function changed(a: WorkspaceMeasurements, b: WorkspaceMeasurements): boolean {
  return (
    Math.abs(a.leftDockWidth - b.leftDockWidth) > EPSILON_PX ||
    Math.abs(a.rightDockWidth - b.rightDockWidth) > EPSILON_PX ||
    Math.abs(a.viewportWidth - b.viewportWidth) > EPSILON_PX ||
    Math.abs(a.viewportHeight - b.viewportHeight) > EPSILON_PX ||
    a.isDesktop !== b.isDesktop
  );
}

export const useWorkspaceGeometryStore = create<WorkspaceGeometryState>((set, get) => ({
  ...INITIAL,
  insets: computeSafeAreaInsets(INITIAL),
  publish: (next) => {
    const current = get();
    const merged: WorkspaceMeasurements = {
      leftDockWidth: next.leftDockWidth ?? current.leftDockWidth,
      rightDockWidth: next.rightDockWidth ?? current.rightDockWidth,
      viewportWidth: next.viewportWidth ?? current.viewportWidth,
      viewportHeight: next.viewportHeight ?? current.viewportHeight,
      isDesktop: next.isDesktop ?? current.isDesktop,
      isDragging: current.isDragging,
    };
    if (!changed(current, merged)) return;
    set({ ...merged, insets: computeSafeAreaInsets(merged) });
  },
  setDragging: (dragging) => {
    if (get().isDragging === dragging) return;
    set({ isDragging: dragging });
  },
}));

export const selectSafeAreaInsets = (s: WorkspaceGeometryState): SafeAreaInsets => s.insets;

export const selectDockWidths = (s: WorkspaceGeometryState) => ({
  left: s.leftDockWidth,
  right: s.rightDockWidth,
});
