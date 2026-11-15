/**
 * ============================================================
 * FILE: src/services/geographicScopeStore.ts
 * PURPOSE:
 *   Process-wide geographic scope store shared by every map consumer.
 *   Replaces the per-component `useState` that previously made each
 *   `useGeographicScope()` caller own a private, unsynchronised scope.
 *
 * RESPONSIBILITIES:
 *   - Hold the active suburb set (additive; empty = citywide)
 *   - Publish changes to subscribers (useSyncExternalStore contract)
 *   - Hold the per-suburb result cache (threshold policy lives in the hook)
 *
 * ARCHITECTURE ROLE:
 *   Module-scoped state root. Consumed by useGeographicScope and therefore
 *   by SuburbLayer, GeographicScopeBar, the selection workbench, the
 *   attribute table, and analysis cards. Pure TypeScript, no React import.
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created while wiring Phase 4 scope propagation. The old
 *     hook state was local to each component, so a suburb click never
 *     updated the scope chips.
 * ============================================================
 */

export type ScopeListener = () => void;

let activeSuburbs: ReadonlySet<string> = new Set();
const listeners = new Set<ScopeListener>();
const suburbResultCache = new Map<string, unknown[]>();

export function subscribeToGeographicScope(listener: ScopeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getActiveSuburbsSnapshot(): ReadonlySet<string> {
  return activeSuburbs;
}

function publish(next: ReadonlySet<string>): void {
  activeSuburbs = next;
  listeners.forEach((listener) => listener());
}

/** Add a suburb (trimmed). Empty names and duplicates are ignored. */
export function addSuburbToScope(suburbName: string): void {
  const name = suburbName.trim();
  if (name.length === 0 || activeSuburbs.has(name)) return;
  const next = new Set(activeSuburbs);
  next.add(name);
  publish(next);
}

export function removeSuburbFromScope(suburbName: string): void {
  const name = suburbName.trim();
  if (!activeSuburbs.has(name)) return;
  const next = new Set(activeSuburbs);
  next.delete(name);
  publish(next);
}

export function clearGeographicScope(): void {
  if (activeSuburbs.size === 0) return;
  publish(new Set());
}

export function getCachedSuburbResults(suburbName: string): unknown[] | undefined {
  return suburbResultCache.get(suburbName);
}

export function setCachedSuburbResults(suburbName: string, results: unknown[]): void {
  suburbResultCache.set(suburbName, results);
}

/** Test-only: reset scope and cache between cases. */
export function resetGeographicScopeForTests(): void {
  activeSuburbs = new Set();
  suburbResultCache.clear();
  listeners.forEach((listener) => listener());
}
