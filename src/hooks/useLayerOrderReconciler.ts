/**
 * ============================================================
 * FILE: src/hooks/useLayerOrderReconciler.ts
 * PURPOSE:
 *   Runtime MapLibre GL layer-order reconciler hook that enforces the
 *   canonical five-tier cartographic hierarchy via minimal map.moveLayer()
 *   calls on styledata events and active layer state changes, without
 *   importing maplibre-gl or adding React layer positioning props.
 *
 * RESPONSIBILITIES:
 *   - Read map.getStyle().layers and compute minimal tier-order fixes via
 *     computeLayerMoves() from layerHierarchyRegistry
 *   - Perform zero map.moveLayer() calls when the style stack is already
 *     in valid tier order
 *   - Guard against recursive styledata loops with a re-entrancy lock
 *   - Coalesce rapid styledata bursts and state changes with
 *     requestAnimationFrame
 *   - Clean up listeners and pending animation frames on unmount
 *
 * ARCHITECTURE ROLE:
 *   Wired into src/pages/app/MapPage.tsx with mapRef and active layer
 *   state dependencies. Keeps conditional rasters, masks, choropleths,
 *   imported datasets, buffers, selection highlights, and gl-draw-*
 *   handles in their canonical tiers across toggles and style updates.
 *
 * KEY ELEMENTS:
 *   - ReconcilableMapLike (minimal structural interface for MapLibre map)
 *   - reconcileMapLayerOrder(map, lockRef?) (imperative reconciliation helper)
 *   - useLayerOrderReconciler(mapRef, deps, suspended?) (React hook)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef)
 *   - @/components/map/layerHierarchyRegistry (computeLayerMoves, StyleLayerDescriptor)
 *
 * DATA FLOW:
 *   Input:
 *     mapRef (.current?.getMap?.()), dependency array of active layer/toggle
 *     state, optional suspended flag during basemap switches
 *   Output:
 *     Minimal map.moveLayer() side effects on mismatched layers; returns
 *     number of moves applied from reconcileMapLayerOrder()
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace single-tier gl-draw-* enforcement with
 *     full five-tier runtime reconciliation and rAF coalescing.
 *
 * AI AGENT NOTES:
 *   - Do NOT import maplibre-gl or react-map-gl/maplibre in this file;
 *     MapPage defers vendor-gis into a lazy chunk.
 *   - Never add React layer ordering props; all runtime corrections go
 *     through map.moveLayer() inside the re-entrancy lock.
 * ============================================================
 */

import { useEffect, useRef } from 'react';
import {
  computeLayerMoves,
  type StyleLayerDescriptor,
} from '@/components/map/layerHierarchyRegistry';

export interface ReconcilableMapLike {
  isStyleLoaded?: () => boolean;
  getStyle?: () => { layers?: StyleLayerDescriptor[] } | undefined;
  getLayer?: (id: string) => unknown;
  moveLayer?: (id: string, targetLayerId?: string) => void;
  on?: (event: string, listener: () => void) => void;
  off?: (event: string, listener: () => void) => void;
}

export interface ReconcilableMapRefLike {
  getMap?: () => ReconcilableMapLike | null | undefined;
}

function resolveMapInstance(
  current: ReconcilableMapRefLike | ReconcilableMapLike | null | undefined
): ReconcilableMapLike | null {
  if (!current) return null;
  if ('getMap' in current && typeof current.getMap === 'function') {
    return current.getMap() ?? null;
  }
  return current as ReconcilableMapLike;
}

/**
 * Imperatively inspects map.getStyle().layers and moves only layers whose
 * current index violates the five-tier hierarchy. Returns the number of
 * moveLayer() calls executed (0 when already sorted or locked).
 */
export function reconcileMapLayerOrder(
  map: ReconcilableMapLike | null | undefined,
  reentrancyLock?: { current: boolean }
): number {
  if (!map || typeof map.getStyle !== 'function' || typeof map.moveLayer !== 'function') {
    return 0;
  }
  if (reentrancyLock?.current) {
    return 0;
  }

  try {
    if (typeof map.isStyleLoaded === 'function' && !map.isStyleLoaded()) {
      return 0;
    }

    const style = map.getStyle();
    const layers = style?.layers;
    if (!layers || layers.length <= 1) {
      return 0;
    }

    const moves = computeLayerMoves(layers);
    if (moves.length === 0) {
      return 0;
    }

    if (reentrancyLock) {
      reentrancyLock.current = true;
    }

    let applied = 0;
    for (const move of moves) {
      if (typeof map.getLayer === 'function' && !map.getLayer(move.id)) {
        continue;
      }
      if (move.targetLayerId !== undefined) {
        if (typeof map.getLayer === 'function' && !map.getLayer(move.targetLayerId)) {
          continue;
        }
        map.moveLayer(move.id, move.targetLayerId);
      } else {
        map.moveLayer(move.id);
      }
      applied++;
    }
    return applied;
  } catch {
    // Map may be torn down mid-transition.
    return 0;
  } finally {
    if (reentrancyLock) {
      reentrancyLock.current = false;
    }
  }
}

function scheduleFrame(cb: () => void): { id: number; isRaf: boolean } {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return { id: window.requestAnimationFrame(cb), isRaf: true };
  }
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return { id: globalThis.requestAnimationFrame(cb), isRaf: true };
  }
  return { id: setTimeout(cb, 0) as unknown as number, isRaf: false };
}

function cancelFrame(handle: { id: number; isRaf: boolean } | null): void {
  if (!handle) return;
  if (handle.isRaf) {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(handle.id);
      return;
    }
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(handle.id);
      return;
    }
  }
  clearTimeout(handle.id);
}

/**
 * Reconciles MapLibre layer z-order on `styledata` events and whenever active
 * layer dependencies change, using a re-entrancy lock and requestAnimationFrame
 * coalescing so moveLayer() mutations never trigger recursive styledata loops.
 */
export function useLayerOrderReconciler(
  mapRef: React.RefObject<ReconcilableMapRefLike | ReconcilableMapLike | null>,
  deps: readonly unknown[],
  suspended = false
): void {
  const isReconcilingRef = useRef(false);
  const pendingFrameRef = useRef<{ id: number; isRaf: boolean } | null>(null);
  const depsKey = deps
    .map((dep) => (Array.isArray(dep) ? dep.join(',') : String(dep)))
    .join('|');

  useEffect(() => {
    const map = resolveMapInstance(mapRef.current);
    if (!map || suspended) return;

    const scheduleReconcile = () => {
      // Ignore styledata callbacks fired synchronously by our own moveLayer() calls.
      if (isReconcilingRef.current) return;
      // Coalesce bursts within the same animation frame.
      if (pendingFrameRef.current !== null) return;

      pendingFrameRef.current = scheduleFrame(() => {
        pendingFrameRef.current = null;
        reconcileMapLayerOrder(map, isReconcilingRef);
      });
    };

    map.on?.('styledata', scheduleReconcile);
    scheduleReconcile();

    return () => {
      cancelFrame(pendingFrameRef.current);
      pendingFrameRef.current = null;
      map.off?.('styledata', scheduleReconcile);
    };
  }, [mapRef, depsKey, suspended]);
}
