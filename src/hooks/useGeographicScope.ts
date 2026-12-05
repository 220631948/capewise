/**
 * ============================================================
 * FILE: src/hooks/useGeographicScope.ts
 * PURPOSE:
 *   Manages the active geographic scope for CapeWise GIS. Scope is a
 *   multi-suburb additive set that ANDs with attribute filters — selecting
 *   a suburb adds it to scope (never replaces), and scope filters which
 *   features/tables/charts are visible. Implements a per-suburb read cache
 *   with a threshold of N=5 suburbs: below the threshold, per-suburb
 *   results are cached and unioned; above it, queries re-run against the
 *   expanded scope.
 *
 * RESPONSIBILITIES:
 *   - Track activeSuburbs (Set<string>) — the current geographic scope
 *   - addSuburb(name): add a suburb to scope (additive, never replaces)
 *   - removeSuburb(name): remove a suburb from scope
 *   - clearScope(): reset to citywide (no geographic filter)
 *   - isInScope(suburb): check if a suburb is in scope
 *   - scopeSize(): number of suburbs in scope
 *   - shouldCachePerSuburb(): true when scopeSize < 5 (cache threshold)
 *   - scopeSuburbs(): array of active suburb names
 *
 * ARCHITECTURE ROLE:
 *   State root for geographic scope (Part C.12). Consumed by SuburbLayer,
 *   attribute tables, analysis modules, and any component that needs to
 *   filter by geographic scope. State lives in memory (not persisted) and
 *   is scoped to the current browser session.
 *
 * KEY ELEMENTS:
 *   - GeographicScopeState interface
 *   - useGeographicScope() hook
 *   - SUBURB_CACHE_THRESHOLD = 5 (user decision #3)
 *   - suburbResultCache: Map<string, unknown[]> for per-suburb results
 *
 * DATA FLOW:
 *   Input:
 *     User clicks a suburb on the map (SuburbLayer)
 *     User removes a suburb from scope chips (GeographicScopeBar)
 *     User clicks "Clear scope / citywide" (GeographicScopeBar)
 *   Output:
 *     activeSuburbs set + derived values consumed by filter chains
 *
 * CHANGE NOTES:
 *   - 2026-11-13: State moved to the shared geographicScopeStore; the hook
 *     now reads it via useSyncExternalStore. Previously each caller owned a
 *     private useState, so suburb clicks never reached the scope bar.
 *   - 2026-11-12: Created for Phase 1 (Core Map + Suburb Interaction)
 *   - Cache threshold N=5 per user decision; above 5, queries re-run
 *   - Scope is additive: adding a suburb never removes existing ones
 *   - Scope ANDs with attribute filters (never replaces them)
 * ============================================================
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  addSuburbToScope,
  clearGeographicScope,
  getActiveSuburbsSnapshot,
  getCachedSuburbResults as readCachedSuburbResults,
  removeSuburbFromScope,
  setCachedSuburbResults as writeCachedSuburbResults,
  subscribeToGeographicScope,
} from '@/services/geographicScopeStore';

/** Cache threshold: below this many suburbs, cache per-suburb results and union them. */
export const SUBURB_CACHE_THRESHOLD = 5;

export interface GeographicScopeState {
  /** Set of suburb names currently in scope. Empty = citywide (no geographic filter). */
  activeSuburbs: ReadonlySet<string>;
  /** Number of suburbs in scope. */
  scopeSize: number;
  /** True when scope is empty (citywide — no geographic filter applied). */
  isCitywide: boolean;
  /** True when scope should use per-suburb caching (size < SUBURB_CACHE_THRESHOLD). */
  shouldCachePerSuburb: boolean;
  /** Array view of active suburb names (stable for rendering). */
  scopeSuburbs: string[];
  /** Add a suburb to scope (additive). Idempotent. */
  addSuburb: (suburbName: string) => void;
  /** Remove a suburb from scope. No-op if not present. */
  removeSuburb: (suburbName: string) => void;
  /** Clear all suburbs — restore citywide scope. */
  clearScope: () => void;
  /** Check if a suburb is currently in scope. */
  isInScope: (suburbName: string) => boolean;
  /** Get cached results for a suburb (undefined if not cached). */
  getCachedSuburbResults: (suburbName: string) => unknown[] | undefined;
  /** Cache results for a suburb. */
  setCachedSuburbResults: (suburbName: string, results: unknown[]) => void;
}

export function useGeographicScope(): GeographicScopeState {
  // Shared module store: every consumer sees the same scope (SuburbLayer clicks
  // must reach GeographicScopeBar and every table/analysis surface).
  const activeSuburbs = useSyncExternalStore(
    subscribeToGeographicScope,
    getActiveSuburbsSnapshot,
    getActiveSuburbsSnapshot
  );

  const scopeSize = activeSuburbs.size;
  const isCitywide = scopeSize === 0;
  const shouldCachePerSuburb = scopeSize > 0 && scopeSize < SUBURB_CACHE_THRESHOLD;
  const scopeSuburbs = useMemo(
    () => Array.from(activeSuburbs).sort(),
    [activeSuburbs]
  );

  const addSuburb = useCallback((suburbName: string) => addSuburbToScope(suburbName), []);
  const removeSuburb = useCallback((suburbName: string) => removeSuburbFromScope(suburbName), []);
  const clearScope = useCallback(() => clearGeographicScope(), []);

  const isInScope = useCallback(
    (suburbName: string) => activeSuburbs.has(suburbName.trim()),
    [activeSuburbs]
  );

  const getCachedSuburbResults = useCallback(
    (suburbName: string): unknown[] | undefined => readCachedSuburbResults(suburbName),
    []
  );

  const setCachedSuburbResults = useCallback(
    (suburbName: string, results: unknown[]) => writeCachedSuburbResults(suburbName, results),
    []
  );

  return {
    activeSuburbs,
    scopeSize,
    isCitywide,
    shouldCachePerSuburb,
    scopeSuburbs,
    addSuburb,
    removeSuburb,
    clearScope,
    isInScope,
    getCachedSuburbResults,
    setCachedSuburbResults,
  };
}

export default useGeographicScope;
