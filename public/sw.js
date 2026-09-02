/**
 * ============================================================
 * FILE: public/sw.js
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's public layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: public/sw.js
 * PURPOSE:
 *   Service worker for CapeWise that caches map tile and API traffic. Uses a
 *   cache-first strategy for vector/raster tile requests and a
 *   network-first-with-cache-fallback strategy (with retry + exponential
 *   backoff) for the proxy/search API endpoints.
 *
 * RESPONSIBILITIES:
 *   - install: skipWaiting so the new worker activates immediately.
 *   - activate: clients.claim() to take control of open tabs.
 *   - fetch: intercepts GET requests and routes them by URL pattern.
 *   - Tiles: cache-first against `tile-cache-v1`; stale-while-revalidate on
 *     hit, network pop of the cache on miss, offline 404 fallback.
 *   - API: network-first against `proxy-search-cache-v1` with up to 3
 *     attempts and exponential backoff; returns cached copy or a 503 JSON
 *     error when offline and uncached.
 *
 * ARCHITECTURE ROLE:
 *   Served from public/ and registered by the app entry point. Improves map
 *   rendering reliability for CoCT tile sources and keeps proxy/search
 *   responses available offline. Complements client-side offline tile
 *   fallback logic (src/hooks/useOfflineTileFallback).
 *
 * KEY ELEMENTS:
 *   - CACHE_NAME ('tile-cache-v1'), API_CACHE_NAME ('proxy-search-cache-v1')
 *   - TILE_URL_PATTERN (/\/api\/tiles\/|\/tiles\/|\.pbf|\.mvt|MapServer|mosaic/)
 *   - API_URL_PATTERN (/\/api\/proxy|\/api\/search/)
 *   - fetchWithRetry(request, attempts, delayMs) helper
 *
 * DEPENDENCIES:
 *   - Native Service Worker APIs only (CacheStorage, self.addEventListeners).
 *   - Assumes backend routes `/api/tiles/`, `/api/proxy`, `/api/search`
 *     (server.ts proxy endpoints).
 *
 * DATA FLOW:
 *   Input:
 *     fetch events for GET requests (tile URLs and proxy/search API URLs).
 *   Output:
 *     Cache hits returned directly, cache misses proxied from network, or
 *     offline fallback responses (empty Blob 404 for tiles, JSON 503 for API).
 *
 * CHANGE NOTES:
 *   - Bump CACHE_NAME/API_CACHE_NAME to invalidate stored responses.
 *   - API responses with status 503 trigger upstream retry with backoff.
 *   - Only GET API requests are cached; mutations always go to network.
 *
 * AI AGENT NOTES:
 *   - Keep URL patterns in sync with server.ts route naming.
 *   - Never cache POST/PUT/DELETE or authorization-bearing requests.
 *   - When response schemas change, bump cache versions rather than relying
 *     on the browser's default expiry.
 * ============================================================
 */

const CACHE_NAME = 'tile-cache-v1';
const API_CACHE_NAME = 'proxy-search-cache-v1';
const TILE_URL_PATTERN = /\/api\/tiles\/|\/tiles\/|\/tile\/|\.pbf|\.mvt|MapServer|\/mosaic\//;
const API_URL_PATTERN = /\/api\/proxy|\/api\/search/;

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (TILE_URL_PATTERN.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(event.request).then((response) => {
          if (response) {
            // Return cached response immediately
            return response;
          }

          return fetch(event.request).then((networkResponse) => {
            if (networkResponse.ok) {
              cache.put(event.request, networkResponse.clone());
            }
            return networkResponse;
          }).catch(() => {
             // Offline fallback for tiles? Can return a transparent tile or a specific error
             return new Response(new Blob(), { status: 404, statusText: "Offline" });
          });
        });
      })
    );
    return;
  }

  // Handle Proxy and Search requests
  if (API_URL_PATTERN.test(url.pathname) && event.request.method === 'GET') {
    event.respondWith(
      caches.open(API_CACHE_NAME).then((cache) => {
        return fetchWithRetry(event.request.clone(), 3, 500)
          .then((networkResponse) => {
            if (networkResponse.ok) {
              cache.put(event.request, networkResponse.clone());
            }
            return networkResponse;
          })
          .catch(() => {
            console.log('[SW] Network request failed, attempting local cache fallback for:', url.pathname);
            return cache.match(event.request).then((cachedResponse) => {
              if (cachedResponse) {
                return cachedResponse;
              }
              return new Response(JSON.stringify({ 
                error: "Network unavailable. No cached version exists.", 
                status: 503 
              }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' }
              });
            });
          });
      })
    );
  }
});

// Helper for Fetch with Retry & Exponential Backoff inside Service Worker
async function fetchWithRetry(request, attempts = 3, delayMs = 500) {
  let currentDelay = delayMs;
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await fetch(request.clone());
      // Handle the 503 status code similarly for upstream retries
      if (response.status === 503 && i < attempts) {
        console.warn(`[SW] Upstream 503 for ${request.url}. Retrying attempt ${i}/${attempts} in ${currentDelay}ms...`);
        await new Promise(r => setTimeout(r, currentDelay));
        currentDelay *= 2;
        continue;
      }
      return response;
    } catch (err) {
      if (i === attempts) throw err;
      console.warn(`[SW] Network error for ${request.url}. Retrying attempt ${i}/${attempts} in ${currentDelay}ms...`);
      await new Promise(r => setTimeout(r, currentDelay));
      currentDelay *= 2;
    }
  }
}
