/**
 * ============================================================
 * FILE: src/components/map/workspace/useWorkspaceEscapeDispatcher.ts
 * PURPOSE:
 *   One owner for the Escape key across the map workspace. Fourteen separate
 *   window-level keydown listeners used to compete for the same keypress, so a
 *   single Escape could close the legend, the toolbar menu and the detail
 *   drawer at once. Layers now register with a priority and exactly one runs.
 *
 * RESPONSIBILITIES:
 *   - Maintain a module-level priority-ordered Escape layer stack
 *   - Install one window keydown listener and dispatch to the top active layer
 *   - Expose useEscapeLayer() for components to register a dismiss handler
 *
 * ARCHITECTURE ROLE:
 *   Overlay lifecycle coordination for every /app route. Mounted once by
 *   AppLayout (the authenticated shell, which also owns OmniSearchPalette);
 *   individual surfaces register themselves via useEscapeLayer(). Priority
 *   order mirrors the canonical Escape hierarchy: modal, major overlay,
 *   search, contextual tool, primary tool, utility, detail, dock.
 *
 * KEY ELEMENTS:
 *   - ESCAPE_PRIORITY (named levels)
 *   - registerEscapeLayer / useEscapeLayer / useWorkspaceEscapeDispatcher
 *
 * DEPENDENCIES:
 *   - react (useEffect, useLayoutEffect, useRef)
 *
 * DATA FLOW:
 *   Input:  registrations of { id, priority, handler, isActive }.
 *   Output: exactly one handler invocation per Escape keypress.
 *
 * CHANGE NOTES:
 *   - The dispatcher calls preventDefault + stopPropagation on the winning
 *     layer so late-registered listeners cannot also react.
 *   - Layers live outside React state on purpose: registering must not
 *     re-render the workspace on every mount/unmount.
 *   - 2026-10-02: mounting moved from MapPage to AppLayout, because
 *     OmniSearchPalette is shell chrome available on every /app route and it
 *     registers a `search` layer. The listener is reference-counted so two
 *     mounts can never install two listeners.
 *
 * AI AGENT NOTES:
 *   - A component that still adds its own window Escape listener defeats this
 *     system; register it here instead.
 *   - isActive must be cheap and side-effect free; it is read on keypress.
 * ============================================================
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

export const ESCAPE_PRIORITY = {
  modal: 10,
  majorOverlay: 20,
  search: 30,
  contextualTool: 40,
  primaryTool: 50,
  utility: 60,
  detail: 70,
  dock: 80,
} as const;

export type EscapeLayer = {
  id: string;
  priority: number;
  handler: () => void;
  isActive: () => boolean;
};

const layers = new Map<string, EscapeLayer>();

export function registerEscapeLayer(layer: EscapeLayer): () => void {
  layers.set(layer.id, layer);
  return () => {
    if (layers.get(layer.id) === layer) layers.delete(layer.id);
  };
}

/** Resolve the single layer that owns this Escape press (lowest priority wins). */
export function selectEscapeLayer(activeIds?: Set<string>): EscapeLayer | null {
  let winner: EscapeLayer | null = null;
  for (const layer of layers.values()) {
    if (activeIds && !activeIds.has(layer.id)) continue;
    if (!layer.isActive()) continue;
    if (!winner || layer.priority < winner.priority) winner = layer;
  }
  return winner;
}

/**
 * Install the one window listener. Mounted by AppLayout (the authenticated
 * shell) so every /app route — including the header search palette on non-map
 * pages — has a dispatcher. Reference-counted so a second mount can never
 * install a second listener and let two layers answer one Escape.
 */
let dispatcherMounts = 0;
let dispatcherTeardown: (() => void) | null = null;

export function useWorkspaceEscapeDispatcher(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    dispatcherMounts += 1;
    if (!dispatcherTeardown) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        const winner = selectEscapeLayer();
        if (!winner) return;
        event.preventDefault();
        event.stopPropagation();
        winner.handler();
      };
      window.addEventListener('keydown', onKeyDown);
      dispatcherTeardown = () => window.removeEventListener('keydown', onKeyDown);
    }
    return () => {
      dispatcherMounts -= 1;
      if (dispatcherMounts === 0 && dispatcherTeardown) {
        dispatcherTeardown();
        dispatcherTeardown = null;
      }
    };
  }, []);
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Register a dismiss handler for this component. `active` gates whether the
 * layer currently wants the key, so a hidden surface never steals Escape.
 */
export function useEscapeLayer(
  id: string,
  priority: number,
  handler: () => void,
  active: boolean
): void {
  const handlerRef = useRef(handler);
  const activeRef = useRef(active);
  handlerRef.current = handler;
  activeRef.current = active;

  useIsomorphicLayoutEffect(() => {
    return registerEscapeLayer({
      id,
      priority,
      handler: () => handlerRef.current(),
      isActive: () => activeRef.current,
    });
  }, [id, priority]);
}

/** Test seam: clear all registered layers. */
export function resetEscapeLayers(): void {
  layers.clear();
}
