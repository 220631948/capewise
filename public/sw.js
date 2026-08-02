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
