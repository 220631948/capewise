/**
 * ============================================================
 * FILE: src/utils/__tests__/serviceWorker.caching.unit.test.ts
 * PURPOSE:
 *   Automated unit tests for `public/sw.js` proving public-only bounded tile
 *   caching, complete CacheStorage bypass for authenticated/API/private traffic,
 *   obsolete cache deletion on `activate`, and `CLEAR_CACHES` message handling.
 *
 * RESPONSIBILITIES:
 *   - Verify `activate` deletes `tile-cache-v1` and `proxy-search-cache-v1`
 *     while preserving `tile-cache-v2` and calling `clients.claim()`
 *   - Verify `fetch` bypasses CacheStorage for any request carrying an
 *     `Authorization` header (including tile URLs and `/api/*`)
 *   - Verify `fetch` bypasses CacheStorage for `/api/proxy`, `/api/search`,
 *     `/api/tiles/*`, non-allowlisted origins, sensitive query params, and
 *     responses with `Cache-Control: private` or `no-store`
 *   - Verify public unauthenticated tiles from allowlisted origins are cached
 *     in `tile-cache-v2` with stale-while-revalidate and evict oldest entries
 *     when the entry cap is exceeded
 *   - Verify `message` `{ type: 'CLEAR_CACHES' }` purges all caches
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`tsx --test`) to guard
 *   Service Worker security and caching invariants without requiring a browser.
 *
 * KEY ELEMENTS:
 *   - createServiceWorkerHarness(): loads `public/sw.js` into an isolated vm
 *     context with spec-shaped CacheStorage and ServiceWorkerGlobalScope fakes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:vm
 *   - public/sw.js
 *
 * DATA FLOW:
 *   Input:  Synthetic install, activate, fetch, and message Service Worker events
 *   Output: TAP assertions on CacheStorage state and event.respondWith calls
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

class FakeCache {
  private entries = new Map<string, Response>();

  async match(request: Request | string): Promise<Response | undefined> {
    const key = typeof request === 'string' ? request : request.url;
    const found = this.entries.get(key);
    return found ? found.clone() : undefined;
  }

  async put(request: Request | string, response: Response): Promise<void> {
    const key = typeof request === 'string' ? request : request.url;
    // Preserve insertion order for FIFO eviction tests
    this.entries.delete(key);
    this.entries.set(key, response.clone());
  }

  async keys(): Promise<Request[]> {
    return Array.from(this.entries.keys()).map((url) => new Request(url));
  }

  async delete(request: Request | string): Promise<boolean> {
    const key = typeof request === 'string' ? request : request.url;
    return this.entries.delete(key);
  }

  size(): number {
    return this.entries.size;
  }

  hasUrl(url: string): boolean {
    return this.entries.has(url);
  }
}

class FakeCacheStorage {
  private buckets = new Map<string, FakeCache>();
  public openCalls: string[] = [];

  seed(name: string, urls: string[] = []): FakeCache {
    const cache = new FakeCache();
    for (const url of urls) {
      void cache.put(url, new Response('seeded', { status: 200 }));
    }
    this.buckets.set(name, cache);
    return cache;
  }

  async open(name: string): Promise<FakeCache> {
    this.openCalls.push(name);
    let cache = this.buckets.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.buckets.set(name, cache);
    }
    return cache;
  }

  async keys(): Promise<string[]> {
    return Array.from(this.buckets.keys());
  }

  async delete(name: string): Promise<boolean> {
    return this.buckets.delete(name);
  }

  getBucket(name: string): FakeCache | undefined {
    return this.buckets.get(name);
  }
}

function createServiceWorkerHarness(fetchImpl: (request: Request) => Promise<Response>) {
  const swSource = fs.readFileSync(path.resolve('public/sw.js'), 'utf8');
  const listeners = new Map<string, Array<(event: any) => void>>();
  const cacheStorage = new FakeCacheStorage();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const selfObj: Record<string, unknown> = {
    location: { origin: 'https://capewise.web.app' },
    addEventListener: (type: string, handler: (event: any) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    skipWaiting: () => {
      skipWaitingCalled = true;
      return Promise.resolve();
    },
    clients: {
      claim: () => {
        clientsClaimCalled = true;
        return Promise.resolve();
      },
    },
  };

  const sandbox = {
    self: selfObj,
    caches: cacheStorage,
    fetch: (input: Request | string) => fetchImpl(input instanceof Request ? input : new Request(input)),
    URL,
    Request,
    Response,
    Headers,
    Blob,
    Set,
    Promise,
    console,
  };

  vm.runInNewContext(swSource, sandbox, { filename: 'public/sw.js' });

  async function dispatchActivate(): Promise<void> {
    const waitPromises: Promise<unknown>[] = [];
    for (const handler of listeners.get('activate') ?? []) {
      handler({
        waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
      });
    }
    await Promise.all(waitPromises);
  }

  async function dispatchMessage(
    data: unknown,
    origin = 'https://capewise.web.app'
  ): Promise<{ replies: unknown[] }> {
    const waitPromises: Promise<unknown>[] = [];
    const replies: unknown[] = [];
    for (const handler of listeners.get('message') ?? []) {
      handler({
        data,
        origin,
        waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
        ports: [
          {
            postMessage: (msg: unknown) => replies.push(msg),
          },
        ],
      });
    }
    await Promise.all(waitPromises);
    return { replies };
  }

  async function dispatchFetch(request: Request): Promise<{
    intercepted: boolean;
    response: Response | null;
  }> {
    let responsePromise: Promise<Response> | null = null;
    const waitPromises: Promise<unknown>[] = [];

    for (const handler of listeners.get('fetch') ?? []) {
      handler({
        request,
        respondWith: (p: Promise<Response> | Response) => {
          responsePromise = Promise.resolve(p);
        },
        waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
      });
    }

    if (!responsePromise) {
      return { intercepted: false, response: null };
    }

    const response = await responsePromise;
    await Promise.all(waitPromises);
    return { intercepted: true, response };
  }

  return {
    cacheStorage,
    dispatchActivate,
    dispatchMessage,
    dispatchFetch,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClientsClaimCalled: () => clientsClaimCalled,
  };
}

test('sw.js activate deletes legacy tile-cache-v1 and proxy-search-cache-v1 while keeping tile-cache-v2', async () => {
  const harness = createServiceWorkerHarness(async () => new Response('ok', { status: 200 }));
  harness.cacheStorage.seed('tile-cache-v1', ['https://services.arcgisonline.com/MapServer/tile/1/2/3']);
  harness.cacheStorage.seed('proxy-search-cache-v1', ['https://capewise.web.app/api/search?q=secret']);
  harness.cacheStorage.seed('tile-cache-v2', ['https://services.arcgisonline.com/MapServer/tile/4/5/6']);

  await harness.dispatchActivate();

  const keys = await harness.cacheStorage.keys();
  assert.deepEqual(keys, ['tile-cache-v2']);
  assert.equal(harness.wasClientsClaimCalled(), true);
});

test('sw.js bypasses CacheStorage completely for any request carrying an Authorization header', async () => {
  const harness = createServiceWorkerHarness(async () => new Response('secret-tile', { status: 200 }));

  const requests = [
    new Request('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/10/1/2', {
      headers: { Authorization: 'Bearer user-session-credential' },
    }),
    new Request('https://capewise.web.app/api/tiles/properties/10/1/2.pbf', {
      headers: { Authorization: 'Bearer user-session-credential' },
    }),
    new Request('https://capewise.web.app/api/search?q=clifton', {
      headers: { Authorization: 'Bearer user-session-credential' },
    }),
    new Request('https://capewise.web.app/api/proxy?target=foo', {
      headers: { Authorization: 'Bearer user-session-credential' },
    }),
  ];

  for (const req of requests) {
    const result = await harness.dispatchFetch(req);
    assert.equal(
      result.intercepted,
      false,
      `authorized request ${req.url} must bypass service worker caching`,
    );
  }

  assert.equal(
    harness.cacheStorage.openCalls.length,
    0,
    'CacheStorage must never be opened for Authorization-bearing requests',
  );
});

test('sw.js bypasses CacheStorage for /api/* routes, non-allowlisted origins, sensitive query params, and private/no-store responses', async () => {
  let nextResponseFactory = () =>
    new Response('tile-bytes', {
      status: 200,
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });

  const harness = createServiceWorkerHarness(async () => nextResponseFactory());

  // 1. /api/proxy, /api/search, /api/tiles/* without Authorization still bypass CacheStorage
  const bypassedRequests = [
    new Request('https://capewise.web.app/api/proxy?url=test'),
    new Request('https://capewise.web.app/api/search?q=camps-bay'),
    new Request('https://capewise.web.app/api/tiles/properties/12/1/2.pbf'),
    new Request('https://untrusted-tiles.example.com/tiles/12/1/2.pbf'),
    new Request('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/1/2/3?tenantId=t-1'),
    new Request('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/1/2/3', {
      method: 'POST',
    }),
  ];

  for (const req of bypassedRequests) {
    const res = await harness.dispatchFetch(req);
    assert.equal(res.intercepted, false, `non-public/API request ${req.url} must bypass SW cache`);
  }
  assert.equal(harness.cacheStorage.openCalls.length, 0);

  // 2. Allowlisted public tile with Cache-Control: private must NOT be stored
  nextResponseFactory = () =>
    new Response('private-tile', {
      status: 200,
      headers: { 'Cache-Control': 'private, max-age=60' },
    });
  const privateTileUrl =
    'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/10/100/200';
  const privateResult = await harness.dispatchFetch(new Request(privateTileUrl));
  assert.equal(privateResult.intercepted, true);
  assert.equal(privateResult.response?.status, 200);
  assert.equal(harness.cacheStorage.getBucket('tile-cache-v2')?.hasUrl(privateTileUrl), false);

  // 3. Allowlisted public tile with Cache-Control: no-store must NOT be stored
  nextResponseFactory = () =>
    new Response('nostore-tile', {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  const noStoreTileUrl =
    'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/10/100/201';
  const noStoreResult = await harness.dispatchFetch(new Request(noStoreTileUrl));
  assert.equal(noStoreResult.intercepted, true);
  assert.equal(noStoreResult.response?.status, 200);
  assert.equal(harness.cacheStorage.getBucket('tile-cache-v2')?.hasUrl(noStoreTileUrl), false);
});

test('sw.js caches public unauthenticated tiles in tile-cache-v2 with stale-while-revalidate and evicts oldest tiles past cap', async () => {
  let fetchCount = 0;
  const harness = createServiceWorkerHarness(async (req) => {
    fetchCount += 1;
    return new Response(`tile-body-${fetchCount}-${req.url}`, {
      status: 200,
      headers: { 'Cache-Control': 'public, max-age=86400' },
    });
  });

  // Populate 255 public tiles (exceeding MAX_TILE_CACHE_ENTRIES = 250)
  for (let i = 0; i < 255; i += 1) {
    const url = `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/12/100/${i}`;
    const res = await harness.dispatchFetch(new Request(url));
    assert.equal(res.intercepted, true);
    assert.equal(res.response?.status, 200);
  }

  const tileCache = harness.cacheStorage.getBucket('tile-cache-v2');
  assert.ok(tileCache, 'tile-cache-v2 must be created for public tiles');
  assert.equal(tileCache.size(), 250, 'tile-cache-v2 must stay within the 250-entry cap');

  // Oldest 5 entries (0..4) must have been evicted; newest (5..254) must remain
  for (let i = 0; i < 5; i += 1) {
    const evictedUrl = `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/12/100/${i}`;
    assert.equal(tileCache.hasUrl(evictedUrl), false, `oldest tile ${i} should be evicted`);
  }
  const keptUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/12/100/254';
  assert.equal(tileCache.hasUrl(keptUrl), true, 'newest tile should remain cached');

  // Stale-while-revalidate: requesting a cached tile returns cached copy and refreshes in background
  const beforeFetches = fetchCount;
  const cachedRes = await harness.dispatchFetch(new Request(keptUrl));
  assert.equal(cachedRes.intercepted, true);
  assert.equal(cachedRes.response?.status, 200);
  assert.equal(fetchCount, beforeFetches + 1, 'stale-while-revalidate should refresh in background');
});

test('sw.js CLEAR_CACHES postMessage immediately deletes all CacheStorage buckets for same-origin only', async () => {
  const harness = createServiceWorkerHarness(async () => new Response('ok', { status: 200 }));
  harness.cacheStorage.seed('tile-cache-v2', [
    'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/MapServer/tile/1/2/3',
  ]);
  harness.cacheStorage.seed('tile-cache-v1', ['https://example.com/old']);

  // Cross-origin message must be ignored
  const crossOrigin = await harness.dispatchMessage(
    { type: 'CLEAR_CACHES' },
    'https://untrusted.example'
  );
  assert.equal(crossOrigin.replies.length, 0);
  assert.deepEqual((await harness.cacheStorage.keys()).sort(), ['tile-cache-v1', 'tile-cache-v2']);

  // Same-origin message clears all CacheStorage buckets
  const { replies } = await harness.dispatchMessage({ type: 'CLEAR_CACHES' });

  assert.deepEqual(await harness.cacheStorage.keys(), []);
  assert.equal(replies.length, 1);
  assert.equal((replies[0] as { cleared?: boolean }).cleared, true);
});
