/**
 * ============================================================
 * FILE: src/store/mapLayerStore.ts
 * PURPOSE:
 *   Shared module-level external store for canonical active GIS map layers.
 *   Implements a getState/subscribe interface compatible with React's
 *   useSyncExternalStore so AppLayout, OmniSearchPalette, and MapPage
 *   (useMapSessionBinding) read and mutate a single source of truth.
 *
 * RESPONSIBILITIES:
 *   - Hold canonicalized, deduplicated activeLayers IDs
 *   - Track whether the user has explicitly mutated layers during the session
 *     (so toggles made from non-map routes survive navigation to /app/map)
 *   - Lazily seed initial layers from persisted map session state with the
 *     5-layer Lean Core Default cold-start cap and Lighthouse empty-list guard
 *   - Provide seedInitialLayers, setActiveLayers, toggleLayer, and resetForTesting
 *
 * ARCHITECTURE ROLE:
 *   Single client-side active layer authority replacing fragmented local
 *   useState in useMapSessionBinding and dead 'omni:toggle-layer' CustomEvents.
 *
 * KEY ELEMENTS:
 *   - MAX_COLD_START_LAYERS, DEFAULT_COLD_START_LAYERS
 *   - canonicalizeLayerList(layers)
 *   - mapLayerStore, useMapLayerStore()
 *
 * DEPENDENCIES:
 *   - react (useSyncExternalStore)
 *   - @/hooks/useMapSessionPersistence (getSavedMapSessionState, migrateLegacyLayerId)
 *   - @/pages/app/map/isLighthouseAudit (detectLighthouseAudit)
 *
 * DATA FLOW:
 *   Input:  URL/session seeds from useMapSessionBinding, toggles from
 *           OmniSearchPalette and MapPage LayerPanel, saved map restores
 *   Output: Reactive canonical activeLayers snapshot to all subscribed consumers
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to unify active GIS layer state across AppLayout,
 *     OmniSearchPalette, and MapPage while preserving URL hydration, saved map
 *     restoration, and the 5-layer cold-start cap.
 *   - Strict zero-PII contract: stores only canonical GIS layer identifiers.
 *
 * AI AGENT NOTES:
 *   - Preserve the module-level useSyncExternalStore pattern used by
 *     src/store/mapFilterStore.ts; do not introduce a new state library.
 * ============================================================
 */

import { useSyncExternalStore } from 'react';
import {
  getSavedMapSessionState,
  migrateLegacyLayerId,
} from '@/hooks/useMapSessionPersistence';
import { detectLighthouseAudit } from '@/pages/app/map/isLighthouseAudit';

export const MAX_COLD_START_LAYERS = 5;
export const DEFAULT_COLD_START_LAYERS = ['erf_boundaries', 'zoning_dms'] as const;

export type MapLayerStoreState = {
  activeLayers: string[];
  hasUserMutated: boolean;
};

type LayerUpdater = string[] | ((prev: string[]) => string[]);
type Listener = () => void;

export function canonicalizeLayerList(layers: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of layers) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const canonical = migrateLegacyLayerId(trimmed);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}

function areLayerListsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function computeColdStartSeedLayers(): string[] {
  if (detectLighthouseAudit(typeof navigator !== 'undefined' ? navigator : undefined)) {
    return [];
  }
  const saved = getSavedMapSessionState();
  const rawLayers =
    saved.activeLayers && saved.activeLayers.length > 0
      ? saved.activeLayers
      : ['erf_boundaries', 'zoning_dms', 'suburb_boundaries'];
  const capped =
    rawLayers.length <= MAX_COLD_START_LAYERS
      ? rawLayers
      : [...DEFAULT_COLD_START_LAYERS];
  return canonicalizeLayerList(capped);
}

let isInitialized = false;
let state: MapLayerStoreState = {
  activeLayers: [...DEFAULT_COLD_START_LAYERS],
  hasUserMutated: false,
};

const listeners = new Set<Listener>();

function ensureInitialized() {
  if (isInitialized) return;
  isInitialized = true;
  state = {
    activeLayers: computeColdStartSeedLayers(),
    hasUserMutated: false,
  };
}

function emit() {
  listeners.forEach((listener) => listener());
}

export const mapLayerStore = {
  getState: (): MapLayerStoreState => {
    ensureInitialized();
    return state;
  },

  subscribe: (listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Synchronously seeds initial layers during useMapSessionBinding's mount-time
   * lazy initializer without triggering render-phase subscriber notifications.
   *
   * - When `force` is true (URL `?layers=` override or Lighthouse audit), the
   *   provided list always wins.
   * - When `force` is false and the user already toggled layers during this
   *   session (e.g. from OmniSearchPalette on a non-map route), the user's
   *   active layers are preserved.
   */
  seedInitialLayers: (
    layers: readonly string[],
    options?: { force?: boolean },
  ): string[] => {
    const force = options?.force === true;
    const next = canonicalizeLayerList(layers);
    if (!force && state.hasUserMutated) {
      isInitialized = true;
      return state.activeLayers;
    }
    isInitialized = true;
    if (!areLayerListsEqual(state.activeLayers, next)) {
      state = {
        ...state,
        activeLayers: next,
      };
    }
    return state.activeLayers;
  },

  setActiveLayers: (updater: LayerUpdater) => {
    ensureInitialized();
    const rawNext =
      typeof updater === 'function' ? updater(state.activeLayers) : updater;
    const next = canonicalizeLayerList(rawNext);
    if (areLayerListsEqual(state.activeLayers, next) && state.hasUserMutated) {
      return;
    }
    state = {
      activeLayers: next,
      hasUserMutated: true,
    };
    emit();
  },

  toggleLayer: (layerId: string) => {
    ensureInitialized();
    const canonical = migrateLegacyLayerId(layerId.trim());
    if (!canonical) return;
    const exists = state.activeLayers.includes(canonical);
    const next = exists
      ? state.activeLayers.filter((id) => id !== canonical)
      : [...state.activeLayers, canonical];
    state = {
      activeLayers: next,
      hasUserMutated: true,
    };
    emit();
  },

  resetForTesting: (initialLayers?: readonly string[]) => {
    if (initialLayers !== undefined) {
      isInitialized = true;
      state = {
        activeLayers: canonicalizeLayerList(initialLayers),
        hasUserMutated: false,
      };
    } else {
      isInitialized = false;
      state = {
        activeLayers: [...DEFAULT_COLD_START_LAYERS],
        hasUserMutated: false,
      };
    }
    emit();
  },
};

export function useMapLayerStore(): MapLayerStoreState {
  return useSyncExternalStore(mapLayerStore.subscribe, mapLayerStore.getState);
}
