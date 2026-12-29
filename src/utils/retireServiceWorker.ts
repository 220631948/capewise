/**
 * ============================================================
 * FILE: src/utils/retireServiceWorker.ts
 * PURPOSE:
 *   One-time browser cleanup utility that unregisters any previously
 *   registered service workers and deletes legacy CacheStorage buckets
 *   (`tile-cache-v1`, `proxy-search-cache-v1`).
 *
 * RESPONSIBILITIES:
 *   - Unregister all active ServiceWorkerRegistrations when supported
 *   - Delete legacy `tile-cache-v1` and `proxy-search-cache-v1` caches
 *   - Swallow restricted-context errors (e.g. private browsing / sandboxed iframes)
 *
 * ARCHITECTURE ROLE:
 *   Called once on window load from src/main.tsx in place of legacy `/sw.js`
 *   registration so returning browsers clean up immediately and new sessions
 *   never register a service worker.
 *
 * KEY ELEMENTS:
 *   - LEGACY_SW_CACHE_NAMES
 *   - retireLegacyServiceWorkers()
 *
 * DEPENDENCIES:
 *   - Browser Service Worker API (navigator.serviceWorker)
 *   - Browser CacheStorage API (caches)
 *
 * DATA FLOW:
 *   Input: Browser globals (navigator.serviceWorker, caches)
 *   Output: Unregistered service workers and deleted legacy caches
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added to replace unconditional /sw.js registration in src/main.tsx.
 * ============================================================
 */

export const LEGACY_SW_CACHE_NAMES = ['tile-cache-v1', 'proxy-search-cache-v1'] as const;

export async function retireLegacyServiceWorkers(): Promise<void> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map((registration) => registration.unregister().catch(() => false)),
      );
    } catch {
      // Ignore ServiceWorker lookup/unregister errors (e.g. restricted contexts)
    }
  }

  if (typeof caches !== 'undefined' && caches) {
    try {
      await Promise.all(
        LEGACY_SW_CACHE_NAMES.map((cacheName) => caches.delete(cacheName).catch(() => false)),
      );
    } catch {
      // Ignore CacheStorage cleanup errors
    }
  }
}
