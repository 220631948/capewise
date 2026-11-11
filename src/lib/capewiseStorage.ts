/**
 * ============================================================
 * FILE: src/lib/capewiseStorage.ts
 * PURPOSE:
 *   Sign-out hygiene for CapeWise-namespaced browser storage (SEC-001).
 *   Cached claims, layer preferences, recent activity and workspace
 *   state must not survive on a shared device after the user leaves.
 *
 * RESPONSIBILITIES:
 *   - Remove every `capewise_*` / `capewise.*` key from the storages
 *     handed in, tolerating unavailable storage and partial failures.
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
 *
 * AI AGENT NOTES:
 *   - Collect keys before removing: Storage.length shrinks while iterating
 *     if removeItem runs inside the same loop.
 * ============================================================
 */

type PurgeableStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>;

const isCapewiseKey = (key: string): boolean =>
  key.startsWith('capewise_') || key.startsWith('capewise.');

/** Removes all CapeWise-namespaced keys from each storage. Never throws. */
export function purgeCapewiseStorage(storages: PurgeableStorage[]): void {
  for (const storage of storages) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && isCapewiseKey(key)) keys.push(key);
      }
      // Remove each key independently: a single failure must not strand the
      // remaining CapeWise keys on a shared device.
      for (const key of keys) {
        try {
          storage.removeItem(key);
        } catch {
          // One key could not be removed; keep purging the rest.
        }
      }
    } catch {
      // Storage unavailable (private mode / sandboxed iframe): sign-out must not fail.
    }
  }
}
