/**
 * ============================================================
 * FILE: src/lib/capewiseStorage.ts
 * PURPOSE:
 *   Sign-out hygiene for CapeWise-namespaced browser storage (SEC-001).
 *   Cached claims, layer preferences, recent activity and workspace
 *   state must not survive on a shared device after the user leaves.
 *
 * RESPONSIBILITIES:
 *   - Remove every `capewise_*` / `capewise.*` key and explicit unprefixed
 *     user/workspace keys from the storages handed in, tolerating unavailable
 *     storage and partial failures.
 *
 * ARCHITECTURE ROLE:
 *   Called from AuthContext.logout; no React or Firebase dependency so
 *   it can be unit-tested with plain storage stubs.
 *
 * KEY ELEMENTS:
 *   - purgeCapewiseStorage(storages)
 *
 * DEPENDENCIES:
 *   - None (DOM Storage shape only)
 *
 * DATA FLOW:
 *   Input:
 *     Storage objects (localStorage, sessionStorage)
 *   Output:
 *     Mutated storages with CapeWise keys removed
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Added for SEC-001. Theme preference is intentionally
 *     not in this namespace (`vite-ui-theme`), so it survives sign-out.
 *   - 2026-12-28: Added explicit unprefixed user/workspace keys
 *     (`recentPropertySearches`, `workspace_active_tenant_id`,
 *     `workspace_active_project_id`, `layerPanelOpenGroups`) to sign-out purge.
 *
 * AI AGENT NOTES:
 *   - Collect keys before removing: Storage.length shrinks while iterating
 *     if removeItem runs inside the same loop.
 * ============================================================
 */

type PurgeableStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>;

const UNPREFIXED_CAPEWISE_KEYS = new Set<string>([
  'recentPropertySearches',
  'workspace_active_tenant_id',
  'workspace_active_project_id',
  'layerPanelOpenGroups',
]);

const isCapewiseKey = (key: string): boolean =>
  key.startsWith('capewise_') ||
  key.startsWith('capewise.') ||
  UNPREFIXED_CAPEWISE_KEYS.has(key);

/** Removes all CapeWise-namespaced keys from each storage. Never throws. */
export function purgeCapewiseStorage(storages: PurgeableStorage[]): void {
  for (const storage of storages) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && isCapewiseKey(key)) keys.push(key);
      }
      keys.forEach((key) => storage.removeItem(key));
    } catch {
      // Storage unavailable (private mode / sandboxed iframe): sign-out must not fail.
    }
  }
}
