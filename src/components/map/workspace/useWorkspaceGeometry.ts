/**
 * ============================================================
 * FILE: src/components/map/workspace/useWorkspaceGeometry.ts
 * PURPOSE:
 *   Measures the real pixel geometry of the workspace's docked panels and
 *   publishes it as both store state and CSS custom properties, so the map
 *   camera and every floating surface compose against actual occupied space
 *   instead of constants. Replaces the frozen `desktopWidth`/`panelWidth`
 *   state whose setters were never called.
 *
 * RESPONSIBILITIES:
 *   - Observe [data-panel-id] dock/viewport elements owned by WorkspacePanelLayout
 *   - rAF-throttle measurement so pointer drags do not thrash React
 *   - Write --map-safe-* / --dock-*-width custom properties on the workspace root
 *   - Track the desktop breakpoint via matchMedia (never window.innerWidth in render)
 *
 * ARCHITECTURE ROLE:
 *   The only writer of useWorkspaceGeometryStore. Mounted once by MapPage with
 *   a ref to the workspace container; consumers are MapPage (camera padding)
 *   and MapOverlayZone (placement).
 *
 * KEY ELEMENTS:
 *   - useWorkspaceGeometry(rootRef)
 *   - PANEL_IDS (the data-panel-id contract this observer depends on)
 *   - applyVars writes each custom property twice: on the workspace root for
 *     in-tree surfaces, and on documentElement for portal-mounted surfaces
 *     (command palette, modals) that are DOM children of <body>.
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useLayoutEffect)
 *   - useWorkspaceGeometryStore from @/store/workspaceGeometryStore
 *   - buildWorkspaceCssVars from ./workspaceGeometry
 *
 * DATA FLOW:
 *   Input:  rootRef -> the element that both contains the panels and carries
 *           the CSS custom properties.
 *   Output: store updates + inline custom properties on that element.
 *
 * CHANGE NOTES:
 *   - Panels are looked up per measure tick and newly-seen elements are
 *     attached to the same ResizeObserver, because the detail drawer panel can
 *     mount after first paint behind React.lazy.
 *   - Measurement is synchronous on layout effect so the first paint already
 *     has correct offsets and does not flash misplaced overlays.
 *   - Every var is written twice (workspace root + documentElement). The
 *     documentElement copy is what lets the body-level OmniSearch portal
 *     compose against dock occupancy; do not remove it without giving portals
 *     another way to read the bus.
 *
 * AI AGENT NOTES:
 *   - This file must not import overlay lifecycle state; geometry and overlay
 *     identity are separate authorities on purpose.
 *   - Keep writes idempotent: the store already ignores sub-0.5px churn, so do
 *     not add a second debounce layer on top.
 * ============================================================
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useWorkspaceGeometryStore } from '@/store/workspaceGeometryStore';
import { buildWorkspaceCssVars } from './workspaceGeometry';

/** data-panel-id contract published by WorkspacePanelLayout's resizable panels. */
export const PANEL_IDS = {
  leftDock: 'left-discovery',
  rightDock: 'detail-drawer',
  viewport: 'map-viewport',
} as const;

const DESKTOP_MEDIA = '(min-width: 1024px)';

export function useWorkspaceGeometry(rootRef: RefObject<HTMLElement | null>): void {
  const publish = useWorkspaceGeometryStore((s) => s.publish);
  const frameRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const observedRef = useRef<WeakSet<Element>>(new WeakSet());

  const applyVars = useCallback((root: HTMLElement) => {
    const { insets } = useWorkspaceGeometryStore.getState();
    const vars = buildWorkspaceCssVars(useWorkspaceGeometryStore.getState(), insets);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    // Portal-mounted surfaces (command palette, modals) render into <body>, so
    // they are outside `root` and cannot inherit the vars. Mirroring them on
    // <html> keeps one occupancy authority instead of letting portals invent
    // their own offsets.
    for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value);
  }, []);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const left = root.querySelector(`[data-panel-id="${PANEL_IDS.leftDock}"]`);
    const right = root.querySelector(`[data-panel-id="${PANEL_IDS.rightDock}"]`);
    const viewport = root.querySelector(`[data-panel-id="${PANEL_IDS.viewport}"]`) ?? root;

    const widthOf = (el: Element | null) => (el ? el.getBoundingClientRect().width : 0);
    const vpRect = viewport.getBoundingClientRect();

    publish({
      leftDockWidth: widthOf(left),
      rightDockWidth: widthOf(right),
      viewportWidth: vpRect.width,
      viewportHeight: vpRect.height,
    });
    applyVars(root);

    if (observerRef.current) {
      for (const el of [left, right, viewport]) {
        if (el && !observedRef.current.has(el)) {
          observerRef.current.observe(el);
          observedRef.current.add(el);
        }
      }
    }
  }, [rootRef, publish, applyVars]);

  /** Coalesce bursts of resize callbacks into one measurement per frame. */
  const scheduleMeasure = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      measure();
    });
  }, [measure]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (typeof ResizeObserver !== 'undefined') observerRef.current = new ResizeObserver(scheduleMeasure);

    const desktopMq = window.matchMedia(DESKTOP_MEDIA);
    const onBreakpoint = (e: MediaQueryListEvent) => {
      publish({ isDesktop: e.matches });
      scheduleMeasure();
    };
    const onWindowResize = () => scheduleMeasure();
    const onLayoutSettled = () => scheduleMeasure();

    publish({ isDesktop: desktopMq.matches });
    desktopMq.addEventListener('change', onBreakpoint);
    window.addEventListener('resize', onWindowResize);
    // WorkspacePanelLayout fires this after drag-end / collapse / expand, when
    // panel widths have settled but no ResizeObserver entry may be pending.
    window.addEventListener('capewise:map:resize', onLayoutSettled);
    scheduleMeasure();

    return () => {
      desktopMq.removeEventListener('change', onBreakpoint);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('capewise:map:resize', onLayoutSettled);
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedRef.current = new WeakSet();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      // Leaving /app/map must not leave stale dock widths on <html>; other
      // pages' portals would compose against a map that is no longer mounted.
      const { insets } = useWorkspaceGeometryStore.getState();
      const vars = buildWorkspaceCssVars(useWorkspaceGeometryStore.getState(), insets);
      for (const name of Object.keys(vars)) document.documentElement.style.removeProperty(name);
    };
  }, [publish, scheduleMeasure]);
}
