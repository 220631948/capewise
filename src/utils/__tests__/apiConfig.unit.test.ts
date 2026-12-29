/**
 * ============================================================
 * FILE: src/utils/__tests__/apiConfig.unit.test.ts
 * PURPOSE:
 *   Unit tests for client auth fetch layer (src/utils/apiConfig.ts),
 *   service worker retirement (src/utils/retireServiceWorker.ts), and
 *   self-unregistering cleanup worker (public/sw.js).
 *
 * RESPONSIBILITIES:
 *   - Prove sign-out / account switch never replays a prior user's bearer token
 *   - Prove fetchWithAuthRetry({ forceRefresh: true }) sends a force-refreshed
 *     token on attempt one even with installApiFetchInterceptor installed
 *   - Prove window.fetch with a POST Request object preserves method, body,
 *     credentials, custom headers, and Authorization header across URL rewrites
 *   - Prove retireLegacyServiceWorkers unregisters service workers and deletes
 *     tile-cache-v1 and proxy-search-cache-v1
 *   - Prove public/sw.js deletes all caches and unregisters itself on activate
 *     with zero fetch listeners
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered unit test suite executed by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - loadFreshApiConfig() isolated module loader
 *   - installApiFetchInterceptor + fetchWithAuthRetry integration tests
 *   - retireLegacyServiceWorkers + public/sw.js lifecycle tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:vm
 *   - @/utils/apiConfig, @/utils/retireServiceWorker
 *
 * DATA FLOW:
 *   Input: Mocked browser globals (window, fetch, navigator.serviceWorker, caches)
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial suite verifying client auth fetch fixes and SW retirement.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

type ApiConfigModule = typeof import('@/utils/apiConfig');

let moduleCaseCounter = 0;
async function loadFreshApiConfig(): Promise<ApiConfigModule> {
  moduleCaseCounter += 1;
  return (await import(`../apiConfig.ts?unit_case=${moduleCaseCounter}`)) as ApiConfigModule;
}

function withMockWindow(
  location: { origin: string; hostname: string; protocol: string; port: string },
  fetchImpl: typeof fetch,
  fn: () => Promise<void>,
): Promise<void> {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  const prevXhr = (globalThis as Record<string, unknown>).XMLHttpRequest;

  const mockWindow: Record<string, unknown> = {
    location,
    fetch: fetchImpl,
  };

  function FakeXhr() {
    // Minimal stub for installApiFetchInterceptor
  }
  FakeXhr.prototype.open = function open() {
    return undefined;
  };

  (globalThis as Record<string, unknown>).window = mockWindow;
  (globalThis as Record<string, unknown>).XMLHttpRequest = FakeXhr;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    (mockWindow.fetch as typeof fetch)(input, init)) as typeof fetch;

  return fn().finally(() => {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevXhr === undefined) {
      delete (globalThis as Record<string, unknown>).XMLHttpRequest;
    } else {
      (globalThis as Record<string, unknown>).XMLHttpRequest = prevXhr;
    }
    globalThis.fetch = prevFetch;
  });
}

test('sign-out invalidates client ID token state and subsequent /api/* requests never replay prior user bearer token', async () => {
  let activeUserToken: string | null = 'user-a-session-token';
  const recordedAuthHeaders: Array<string | null> = [];

  const mockOriginalFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    recordedAuthHeaders.push(headers.get('Authorization'));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await withMockWindow(
    { origin: 'https://capewise.web.app', hostname: 'capewise.web.app', protocol: 'https:', port: '' },
    mockOriginalFetch,
    async () => {
      const apiConfig = await loadFreshApiConfig();
      apiConfig.setApiIdTokenResolverForTests(async () => activeUserToken);
      apiConfig.installApiFetchInterceptor();

      // User A authenticated request
      await window.fetch('/api/search?q=claremont');

      // User A signs out
      activeUserToken = null;
      apiConfig.clearApiIdTokenCache();
      await window.fetch('/api/search?q=claremont');

      // User B signs in immediately
      activeUserToken = 'user-b-session-token';
      await window.fetch('/api/search?q=claremont');

      apiConfig.setApiIdTokenResolverForTests(null);
    },
  );

  assert.deepEqual(recordedAuthHeaders, [
    'Bearer user-a-session-token',
    null,
    'Bearer user-b-session-token',
  ]);
});

test('fetchWithAuthRetry with forceRefresh: true sends a force-refreshed token on attempt one even with interceptor installed', async () => {
  const tokenCalls: boolean[] = [];
  const recordedAuthHeaders: Array<string | null> = [];

  const mockOriginalFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    recordedAuthHeaders.push(headers.get('Authorization'));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await withMockWindow(
    { origin: 'https://capewise.web.app', hostname: 'capewise.web.app', protocol: 'https:', port: '' },
    mockOriginalFetch,
    async () => {
      const apiConfig = await loadFreshApiConfig();
      apiConfig.setApiIdTokenResolverForTests(async (forceRefresh) => {
        tokenCalls.push(forceRefresh);
        return forceRefresh ? 'refreshed-admin-token' : 'stale-cached-token';
      });
      apiConfig.installApiFetchInterceptor();

      // Warm call first (non-forced)
      await window.fetch('/api/health');

      // Now call fetchWithAuthRetry with forceRefresh: true
      const res = await apiConfig.fetchWithAuthRetry('/api/admin/user-mismatch-report', {
        forceRefresh: true,
      });

      assert.equal(res.status, 200);
      apiConfig.setApiIdTokenResolverForTests(null);
    },
  );

  assert.deepEqual(tokenCalls, [false, true]);
  assert.deepEqual(recordedAuthHeaders, [
    'Bearer stale-cached-token',
    'Bearer refreshed-admin-token',
  ]);
});

test('window.fetch with a POST Request object preserves method, body, credentials, custom headers, and Authorization across cross-origin rewrite', async () => {
  let capturedRequest: Request | null = null;
  let capturedBodyText = '';

  const mockOriginalFetch = (async (input: RequestInfo | URL) => {
    assert.ok(input instanceof Request, 'expected rewritten Request instance');
    capturedRequest = input;
    capturedBodyText = await input.clone().text();
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;

  await withMockWindow(
    { origin: 'https://capewise.web.app', hostname: 'capewise.web.app', protocol: 'https:', port: '' },
    mockOriginalFetch,
    async () => {
      const apiConfig = await loadFreshApiConfig();
      apiConfig.setApiIdTokenResolverForTests(async () => 'mutation-bearer-token');
      apiConfig.installApiFetchInterceptor();

      const payload = JSON.stringify({ erf: '12345', action: 'update' });
      const req = new Request('https://capewise.web.app/api/parcels/update', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Trace': 'trace-001',
        },
        body: payload,
      });

      const res = await window.fetch(req);
      assert.equal(res.status, 200);
      apiConfig.setApiIdTokenResolverForTests(null);
    },
  );

  assert.ok(capturedRequest !== null);
  const reqOut = capturedRequest as Request;
  assert.equal(reqOut.url, 'https://capewise-fd-dev-api.azurewebsites.net/api/parcels/update');
  assert.equal(reqOut.method, 'POST');
  assert.equal(reqOut.credentials, 'include');
  assert.equal(reqOut.headers.get('Content-Type'), 'application/json');
  assert.equal(reqOut.headers.get('X-Client-Trace'), 'trace-001');
  assert.equal(reqOut.headers.get('Authorization'), 'Bearer mutation-bearer-token');
  assert.equal(capturedBodyText, JSON.stringify({ erf: '12345', action: 'update' }));
});

test('retireLegacyServiceWorkers unregisters existing registrations and deletes legacy caches', async () => {
  const { retireLegacyServiceWorkers, LEGACY_SW_CACHE_NAMES } = await import(
    '../retireServiceWorker.ts'
  );

  const unregisteredScopes: string[] = [];
  const deletedCaches: string[] = [];

  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        getRegistrations: async () => [
          {
            scope: 'https://capewise.web.app/',
            unregister: async () => {
              unregisteredScopes.push('https://capewise.web.app/');
              return true;
            },
          },
        ],
      },
    },
  });

  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      delete: async (name: string) => {
        deletedCaches.push(name);
        return true;
      },
    },
  });

  try {
    await retireLegacyServiceWorkers();
  } finally {
    if (prevNavigator) {
      Object.defineProperty(globalThis, 'navigator', prevNavigator);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
    if (prevCaches) {
      Object.defineProperty(globalThis, 'caches', prevCaches);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  }

  assert.deepEqual(unregisteredScopes, ['https://capewise.web.app/']);
  assert.deepEqual(deletedCaches, [...LEGACY_SW_CACHE_NAMES]);
});

test('public/sw.js skips waiting on install, deletes all caches and unregisters on activate, and adds no fetch listener', async () => {
  const swPath = path.resolve('public/sw.js');
  const swSource = fs.readFileSync(swPath, 'utf8');

  const listeners = new Map<string, (event: unknown) => void>();
  let skipWaitingCalled = false;
  let unregisterCalled = false;
  const deletedCaches: string[] = [];
  const waitUntilPromises: Array<Promise<unknown>> = [];

  const sandbox = {
    self: {
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        listeners.set(type, handler);
      },
      skipWaiting: () => {
        skipWaitingCalled = true;
      },
      registration: {
        unregister: async () => {
          unregisterCalled = true;
          return true;
        },
      },
    },
    caches: {
      keys: async () => ['tile-cache-v1', 'proxy-search-cache-v1', 'legacy-misc-v0'],
      delete: async (name: string) => {
        deletedCaches.push(name);
        return true;
      },
    },
  };

  vm.runInNewContext(swSource, sandbox);

  assert.equal(listeners.has('install'), true, 'must register install listener');
  assert.equal(listeners.has('activate'), true, 'must register activate listener');
  assert.equal(listeners.has('fetch'), false, 'must NOT register any fetch listener');

  listeners.get('install')?.({});
  assert.equal(skipWaitingCalled, true, 'install must call self.skipWaiting()');

  listeners.get('activate')?.({
    waitUntil: (promise: Promise<unknown>) => {
      waitUntilPromises.push(promise);
    },
  });
  await Promise.all(waitUntilPromises);

  assert.deepEqual(deletedCaches, ['tile-cache-v1', 'proxy-search-cache-v1', 'legacy-misc-v0']);
  assert.equal(unregisterCalled, true, 'activate must call self.registration.unregister()');
});
