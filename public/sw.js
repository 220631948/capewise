/**
 * ============================================================
 * FILE: public/sw.js
 * PURPOSE:
 *   Minimal self-unregistering cleanup service worker. Replaces the legacy
 *   caching worker so existing production browsers automatically delete
 *   `tile-cache-v1`, `proxy-search-cache-v1`, and any other legacy caches
 *   and unregister `/sw.js` without intercepting network traffic.
 *
 * RESPONSIBILITIES:
 *   - install: call self.skipWaiting() so this cleanup worker activates immediately.
 *   - activate: delete all CacheStorage entries and unregister the service worker.
 *   - fetch: intentionally omitted; all requests use standard browser networking.
 *
 * ARCHITECTURE ROLE:
 *   Served from public/sw.js so browsers with an existing `/sw.js` registration
 *   receive a valid update script that tears down legacy caches and unregisters
 *   itself cleanly.
 *
 * KEY ELEMENTS:
 *   - install listener (self.skipWaiting)
 *   - activate listener (caches.keys -> caches.delete + self.registration.unregister)
 *
 * DEPENDENCIES:
 *   - Native Service Worker APIs only (self.skipWaiting, caches, self.registration).
 *
 * DATA FLOW:
 *   Input: Service worker install and activate lifecycle events.
 *   Output: Deleted CacheStorage buckets and unregistered service worker.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Retired legacy tile/API caching service worker to eliminate
 *     cross-user CacheStorage persistence and unbounded tile caching.
 * ============================================================
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames.map((name) => caches.delete(name)));
      } catch {
        // Ignore CacheStorage cleanup errors
      }
      try {
        await self.registration.unregister();
      } catch {
        // Ignore unregister errors
      }
    })(),
  );
});
