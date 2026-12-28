/**
 * ============================================================
 * FILE: src/lib/collectionCacheRegistry.ts
 * PURPOSE:
 *   Zero-dependency registry of client-side Firestore collection cache and
 *   listener teardown callbacks. Allows AuthContext to clear all cached
 *   collections and active listeners on sign-out or tenant switch without
 *   statically importing Firebase runtime modules into the public bundle.
 *
 * RESPONSIBILITIES:
 *   - Register cache/listener clear callbacks from collection hooks and managers
 *   - Invoke all registered cleaners safely on sign-out or tenant transition
 *
 * ARCHITECTURE ROLE:
 *   Lightweight leaf coordination utility shared by AuthContext, useDeals,
 *   useProjects, and FirestoreListenerManager.
 *
 * KEY ELEMENTS:
 *   - registerCollectionCacheCleaner(cleaner)
 *   - clearAllCollectionCaches()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; must NEVER import Firebase or GIS modules)
 *
 * DATA FLOW:
 *   Input:  cleaner callbacks registered by data hooks / listener managers
 *   Output: synchronous best-effort invocation of all registered cleaners
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to keep AuthContext free of static Firebase imports
 *     while guaranteeing zero cross-tenant or post-logout cache leakage.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free so verify-landing-preload-manifest stays green.
 * ============================================================
 */

type CacheCleaner = () => void;

const cacheCleaners = new Set<CacheCleaner>();

/**
 * Registers a cleanup function to be invoked when the user signs out or
 * switches tenants. Returns an unregister handle.
 */
export function registerCollectionCacheCleaner(cleaner: CacheCleaner): () => void {
  cacheCleaners.add(cleaner);
  return () => {
    cacheCleaners.delete(cleaner);
  };
}

/**
 * Invokes every registered collection cache and listener cleaner.
 * Individual cleaner errors are isolated so one failure cannot prevent
 * other caches or listeners from being cleared.
 */
export function clearAllCollectionCaches(): void {
  for (const cleaner of Array.from(cacheCleaners)) {
    try {
      cleaner();
    } catch (err) {
      console.warn('[collectionCacheRegistry] Cleaner failed:', err);
    }
  }
}
