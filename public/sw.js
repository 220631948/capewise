/**
 * ============================================================
 * FILE: public/sw.js
 * PURPOSE:
 *   Service worker for CapeWise that provides bounded, public-only offline
 *   caching for unauthenticated basemap tiles while bypassing CacheStorage
 *   completely for all authenticated, tenant-scoped, or API traffic.
 *
 * RESPONSIBILITIES:
 *   - install: skipWaiting so the new worker activates immediately.
 *   - activate: delete obsolete cache versions (including legacy `tile-cache-v1`
 *     and `proxy-search-cache-v1`) and call clients.claim().
 *   - message: handle `{ type: 'CLEAR_CACHES' }` to immediately purge all
 *     CacheStorage buckets on user sign-out.
 *   - fetch: intercept only public, unauthenticated GET map tile requests from
 *     explicitly allowlisted origins using stale-while-revalidate against
 *     `tile-cache-v2` with a fixed entry cap and FIFO eviction.
 *
 * ARCHITECTURE ROLE:
 *   Served from public/ and registered by `src/main.tsx`. Improves basemap
 *   resilience on unstable connectivity without risking cross-user or
 *   cross-tenant cache leakage.
 *
 * KEY ELEMENTS:
 *   - TILE_CACHE_NAME ('tile-cache-v2'), MAX_TILE_CACHE_ENTRIES (250)
 *   - ALLOWED_CACHES, ALLOWED_PUBLIC_TILE_ORIGINS
 *   - PUBLIC_TILE_URL_PATTERN, SENSITIVE_QUERY_PARAMS
 *   - isPublicCacheableTileRequest(request, url), isCacheableResponse(response)
 *   - trimTileCache(cache, maxEntries)
 *
 * DEPENDENCIES:
 *   - Native Service Worker and CacheStorage APIs only (dependency-free).
 *
 * DATA FLOW:
 *   Input:
 *     fetch events for GET public basemap tile requests; activate lifecycle
 *     events; `CLEAR_CACHES` postMessage events on sign-out.
 *   Output:
 *     Stale-while-revalidate cached public tiles, offline 404 fallback on miss,
 *     and direct network passthrough (no CacheStorage touch) for all `/api/*`,
 *     authenticated, non-allowlisted, or `private`/`no-store` traffic.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened to bypass CacheStorage for any request carrying an
 *     `Authorization` header, any `/api/*` route (including `/api/proxy`,
 *     `/api/search`, `/api/tiles/*`), non-allowlisted origins, sensitive query
 *     parameters, or responses with `Cache-Control: private` / `no-store`.
 *     Bumped tile cache to `tile-cache-v2` with bounded FIFO eviction, added
 *     `activate` cleanup of obsolete caches, and added `CLEAR_CACHES` message
 *     handling.
 *
 * AI AGENT NOTES:
 *   - Keep this file dependency-free using native Service Worker APIs only.
 *   - Never cache POST/PUT/DELETE, Authorization-bearing requests, `/api/*`
 *     responses, or `private`/`no-store` responses.
 * ============================================================
 */

const TILE_CACHE_NAME = 'tile-cache-v2';
const ALLOWED_CACHES = new Set([TILE_CACHE_NAME]);
const MAX_TILE_CACHE_ENTRIES = 250;

const PUBLIC_TILE_URL_PATTERN = /\/tiles\/|\/tile\/|\.pbf|\.mvt|MapServer|\/mosaic\//i;

const SENSITIVE_QUERY_PARAMS = new Set([
  'tenantid',
  'tenant_id',
  'token',
  'access_token',
  'id_token',
  'auth',
  'authorization',
  'sig',
  'sas',
  'key',
  'api_key',
  'apikey',
]);

const STATIC_PUBLIC_TILE_ORIGINS = [
  'https://services.arcgisonline.com',
  'https://server.arcgisonline.com',
  'https://basemaps.cartocdn.com',
  'https://a.basemaps.cartocdn.com',
  'https://b.basemaps.cartocdn.com',
  'https://c.basemaps.cartocdn.com',
  'https://d.basemaps.cartocdn.com',
  'https://tiles.openfreemap.org',
  'https://demotiles.maplibre.org',
  'https://tile.openstreetmap.org',
  'https://a.tile.openstreetmap.org',
  'https://b.tile.openstreetmap.org',
  'https://c.tile.openstreetmap.org',
  'https://esapqa.capetown.gov.za',
];

function getAllowedPublicTileOrigins() {
  const origins = new Set(STATIC_PUBLIC_TILE_ORIGINS);
  if (self.location && self.location.origin) {
    origins.add(self.location.origin);
  }
  return origins;
}

function hasSensitiveQueryParams(url) {
  for (const key of url.searchParams.keys()) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isPublicCacheableTileRequest(request, url) {
  if (request.method !== 'GET') return false;
  if (request.headers && request.headers.has('authorization')) return false;

  // Never cache any /api/* endpoint (including /api/proxy, /api/search, /api/tiles/*).
  if (url.pathname.startsWith('/api/')) return false;

  if (!getAllowedPublicTileOrigins().has(url.origin)) return false;
  if (hasSensitiveQueryParams(url)) return false;
  if (!PUBLIC_TILE_URL_PATTERN.test(url.pathname)) return false;

  return true;
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.status !== 200) return false;

  const cacheControl = response.headers ? (response.headers.get('cache-control') || '') : '';
  if (/\b(no-store|private)\b/i.test(cacheControl)) {
    return false;
  }

  const vary = response.headers ? (response.headers.get('vary') || '') : '';
  if (vary.includes('*') || /\bauthorization\b/i.test(vary)) {
    return false;
  }

  return true;
}

async function trimTileCache(cache, maxEntries = MAX_TILE_CACHE_ENTRIES) {
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excessCount = keys.length - maxEntries;
  const keysToDelete = keys.slice(0, excessCount);
  await Promise.all(keysToDelete.map((key) => cache.delete(key)));
}

async function putAndTrimTile(cache, request, response) {
  await cache.put(request, response);
  await trimTileCache(cache, MAX_TILE_CACHE_ENTRIES);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => !ALLOWED_CACHES.has(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event || !self.location || event.origin !== self.location.origin) {
    return;
  }
  if (!event.data || event.data.type !== 'CLEAR_CACHES') {
    return;
  }

  const clearPromise = caches.keys().then((cacheNames) =>
    Promise.all(cacheNames.map((name) => caches.delete(name)))
  );

  if (typeof event.waitUntil === 'function') {
    event.waitUntil(clearPromise);
  }

  if (event.ports && event.ports[0] && typeof event.ports[0].postMessage === 'function') {
    clearPromise.then(
      () => event.ports[0].postMessage({ cleared: true }),
      () => event.ports[0].postMessage({ cleared: false })
    );
  }
});

self.addEventListener('fetch', (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  if (!isPublicCacheableTileRequest(event.request, url)) {
    // Bypass CacheStorage completely for authenticated, API, or non-public traffic.
    return;
  }

  event.respondWith(
    caches.open(TILE_CACHE_NAME).then((cache) => {
      return cache.match(event.request).then((cachedResponse) => {
        const networkFetch = fetch(event.request)
          .then((networkResponse) => {
            if (isCacheableResponse(networkResponse)) {
              const writePromise = putAndTrimTile(cache, event.request, networkResponse.clone());
              if (typeof event.waitUntil === 'function') {
                event.waitUntil(writePromise);
              }
            }
            return networkResponse;
          })
          .catch(() => {
            if (cachedResponse) {
              return cachedResponse;
            }
            return new Response(new Blob(), { status: 404, statusText: 'Offline' });
          });

        if (cachedResponse) {
          // Stale-while-revalidate: serve cached public tile immediately and refresh in background.
          if (typeof event.waitUntil === 'function') {
            event.waitUntil(networkFetch.catch(() => undefined));
          }
          return cachedResponse;
        }

        return networkFetch;
      });
    })
  );
});
