/**
 * ============================================================
 * FILE: src/lib/cacheCleanup.ts
 * PURPOSE:
 *   Dependency-free browser cache cleanup helper invoked on sign-out to
 *   purge CacheStorage entries and notify the active Service Worker to
 *   clear its caches immediately.
 *
 * RESPONSIBILITIES:
 *   - Send `{ type: 'CLEAR_CACHES' }` to `navigator.serviceWorker.controller`
 *   - Enumerate and delete all CacheStorage buckets via `caches.keys()`
 *   - Fail gracefully in SSR, private browsing, or restricted contexts so
 *     sign-out is never blocked by unavailable storage APIs
 *
 * ARCHITECTURE ROLE:
 *   Shared sign-out cleanup utility consumed by `src/lib/firebase.ts`
 *   (`signOutUser`) and `src/contexts/AuthContext.tsx` (`logout`). Kept
 *   dependency-free so it adds negligible weight to the entry bundle.
 *
 * KEY ELEMENTS:
 *   - SW_CLEAR_CACHES_MESSAGE_TYPE ('CLEAR_CACHES')
 *   - purgeClientCaches(): Promise<void>
 *
 * DEPENDENCIES:
 *   - Native browser Service Worker and CacheStorage APIs only (optional)
 *
 * DATA FLOW:
 *   Input:  Sign-out trigger from AuthContext or signOutUser
 *   Output: postMessage to active service worker + CacheStorage deletion
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to prevent cross-user CacheStorage leakage across
 *     shared browser sessions on sign-out.
 * ============================================================
 */

export const SW_CLEAR_CACHES_MESSAGE_TYPE = 'CLEAR_CACHES';

/**
 * Notifies the active Service Worker to clear all worker caches and deletes
 * all accessible CacheStorage entries in the current browser origin.
 * Never throws so restricted/private/SSR environments cannot block sign-out.
 */
export async function purgeClientCaches(): Promise<void> {
  if (typeof navigator !== 'undefined') {
    try {
      const controller = navigator.serviceWorker?.controller;
      if (controller && typeof controller.postMessage === 'function') {
        controller.postMessage({ type: SW_CLEAR_CACHES_MESSAGE_TYPE });
      }
    } catch {
      // Service worker messaging unavailable; continue with direct CacheStorage cleanup.
    }
  }

  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames.map((name) =>
          caches.delete(name).catch(() => false),
        ),
      );
    } catch {
      // CacheStorage unavailable (e.g. insecure context or private browsing); never fatal.
    }
  }
}
