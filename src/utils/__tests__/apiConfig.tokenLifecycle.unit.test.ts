/**
 * ============================================================
 * FILE: src/utils/__tests__/apiConfig.tokenLifecycle.unit.test.ts
 * PURPOSE:
 *   Automated unit tests verifying client token lifecycle unification,
 *   fetchWithAuthRetry forceRefresh behavior, Request cloning in
 *   installApiFetchInterceptor, and sign-out CacheStorage cleanup.
 *
 * RESPONSIBILITIES:
 *   - Prove /api/* requests after sign-out never attach a prior user's Bearer token
 *   - Prove fetchWithAuthRetry(url, { forceRefresh: true }) requests a fresh token
 *     and sends it on attempt one even when installApiFetchInterceptor is active
 *   - Prove fetchWithAuthRetry preserves 401/403 single-retry, 5xx no-retry, and
 *     identical-token no-retry contracts
 *   - Prove window.fetch(new Request('/api/example', { method: 'POST', body }))
 *     (and PUT/DELETE) preserves HTTP method, JSON body, and Authorization header
 *   - Prove purgeClientCaches posts CLEAR_CACHES to the active Service Worker and
 *     deletes CacheStorage buckets
 *   - Prove AuthContext logout and firebase signOutUser clear token state and
 *     purge caches before signOutUser resolves
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`tsx --test`) to guard client
 *   credential hygiene and fetch interceptor contracts in CI.
 *
 * KEY ELEMENTS:
 *   - __setApiIdTokenResolverForTesting / __resetApiFetchInterceptorForTesting
 *   - fetchWithAuthRetry, installApiFetchInterceptor, clearIdTokenCache
 *   - purgeClientCaches, SW_CLEAR_CACHES_MESSAGE_TYPE
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/utils/apiConfig, @/lib/cacheCleanup
 *
 * DATA FLOW:
 *   Input:  Simulated browser window/fetch/Request/CacheStorage/SW globals
 *   Output: TAP test assertions verifying zero credential replay and intact Requests
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchWithAuthRetry,
  installApiFetchInterceptor,
  __setApiIdTokenResolverForTesting,
  __resetApiFetchInterceptorForTesting,
} from '@/utils/apiConfig';
import { purgeClientCaches, SW_CLEAR_CACHES_MESSAGE_TYPE } from '@/lib/cacheCleanup';

type CapturedFetchCall = {
  url: string;
  method: string;
  authorization: string | null;
  contentType: string | null;
  bodyText: string | null;
};

async function captureRequest(input: RequestInfo | URL, init?: RequestInit): Promise<CapturedFetchCall> {
  if (input instanceof Request) {
    const bodyText =
      input.method !== 'GET' && input.method !== 'HEAD' ? await input.clone().text() : null;
    return {
      url: input.url,
      method: input.method,
      authorization: input.headers.get('authorization'),
      contentType: input.headers.get('content-type'),
      bodyText,
    };
  }
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? 'GET').toUpperCase();
  const bodyText = typeof init?.body === 'string' ? init.body : null;
  return {
    url: String(input),
    method,
    authorization: headers.get('authorization'),
    contentType: headers.get('content-type'),
    bodyText,
  };
}

function setupMockWindow(options: {
  hostname: string;
  origin: string;
  protocol?: string;
  port?: string;
  baseFetch: typeof fetch;
}): () => void {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  const mockWindow = {
    location: {
      hostname: options.hostname,
      origin: options.origin,
      protocol: options.protocol ?? 'http:',
      port: options.port ?? '',
    },
    fetch: options.baseFetch,
  };

  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    mockWindow.fetch(input, init)) as typeof fetch;

  return () => {
    __resetApiFetchInterceptorForTesting();
    __setApiIdTokenResolverForTesting(null);
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  };
}

test('sign-out and account switch: /api/* requests never replay a previous user bearer credential', async () => {
  const calls: CapturedFetchCall[] = [];
  let activeCredential: string | null = 'user-alpha-session-credential';

  const cleanup = setupMockWindow({
    hostname: 'localhost',
    origin: 'http://localhost:3000',
    port: '3000',
    baseFetch: async (input, init) => {
      calls.push(await captureRequest(input, init));
      return new Response('{}', { status: 200 });
    },
  });

  try {
    __setApiIdTokenResolverForTesting(async () => activeCredential);
    installApiFetchInterceptor();

    // User A makes an authenticated API call
    await window.fetch('/api/search?q=seapoint');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].authorization, 'Bearer user-alpha-session-credential');

    // User A signs out -> Firebase currentUser becomes null
    activeCredential = null;
    await window.fetch('/api/search?q=after-signout');
    assert.equal(calls.length, 2);
    assert.equal(
      calls[1].authorization,
      null,
      'after sign-out, /api/* requests must never attach the prior user credential',
    );

    // User B signs in immediately -> requests must carry only User B's credential
    activeCredential = 'user-beta-session-credential';
    await window.fetch('/api/search?q=user-b');
    assert.equal(calls.length, 3);
    assert.equal(calls[2].authorization, 'Bearer user-beta-session-credential');
  } finally {
    cleanup();
  }
});

test('fetchWithAuthRetry({ forceRefresh: true }) requests a fresh token and sends it on attempt one even with interceptor active', async () => {
  const calls: CapturedFetchCall[] = [];
  const tokenRequests: boolean[] = [];
  let activeCredential = 'stale-pre-claim-credential';
  const freshCredential = 'fresh-post-claim-credential';

  const cleanup = setupMockWindow({
    hostname: 'localhost',
    origin: 'http://localhost:3000',
    port: '3000',
    baseFetch: async (input, init) => {
      calls.push(await captureRequest(input, init));
      return new Response('{"ok":true}', { status: 200 });
    },
  });

  try {
    __setApiIdTokenResolverForTesting(async (forceRefresh = false) => {
      tokenRequests.push(forceRefresh);
      if (forceRefresh) {
        activeCredential = freshCredential;
        return freshCredential;
      }
      return activeCredential;
    });

    installApiFetchInterceptor();

    const response = await fetchWithAuthRetry('/api/admin/sync-user-roles', {
      method: 'POST',
      forceRefresh: true,
    });

    assert.equal(response.status, 200);
    assert.equal(calls.length, 1, 'should succeed on the very first attempt');
    assert.deepEqual(tokenRequests, [true], 'must call resolveApiIdToken(true) before attempt one');
    assert.equal(
      calls[0].authorization,
      `Bearer ${freshCredential}`,
      'interceptor must preserve the force-refreshed Bearer header from attempt one',
    );
  } finally {
    cleanup();
  }
});

test('fetchWithAuthRetry retries once on 401/403, never retries 5xx or identical tokens', async () => {
  const calls: CapturedFetchCall[] = [];
  const tokenRequests: boolean[] = [];
  let responseQueue: Response[] = [];
  let cachedCred = 'initial-credential';
  let forcedCred = 'refreshed-credential';

  const cleanup = setupMockWindow({
    hostname: 'localhost',
    origin: 'http://localhost:3000',
    port: '3000',
    baseFetch: async (input, init) => {
      calls.push(await captureRequest(input, init));
      const next = responseQueue.shift();
      if (!next) throw new Error('no queued response');
      return next;
    },
  });

  try {
    __setApiIdTokenResolverForTesting(async (forceRefresh = false) => {
      tokenRequests.push(forceRefresh);
      if (forceRefresh) {
        cachedCred = forcedCred;
        return forcedCred;
      }
      return cachedCred;
    });

    // 403 -> force refresh -> retry once -> 200
    responseQueue = [new Response('{}', { status: 403 }), new Response('{}', { status: 200 })];
    const res403 = await fetchWithAuthRetry('/api/admin/report');
    assert.equal(res403.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].authorization, 'Bearer initial-credential');
    assert.equal(calls[1].authorization, 'Bearer refreshed-credential');
    assert.deepEqual(tokenRequests, [false, true]);

    // 500 -> never retry
    calls.length = 0;
    tokenRequests.length = 0;
    responseQueue = [new Response('{}', { status: 500 })];
    const res500 = await fetchWithAuthRetry('/api/admin/report');
    assert.equal(res500.status, 500);
    assert.equal(calls.length, 1);
    assert.deepEqual(tokenRequests, [false]);

    // 401 with identical forced token -> no retry
    calls.length = 0;
    tokenRequests.length = 0;
    cachedCred = 'unchanged-credential';
    forcedCred = 'unchanged-credential';
    responseQueue = [new Response('{}', { status: 401 })];
    const res401 = await fetchWithAuthRetry('/api/admin/report');
    assert.equal(res401.status, 401);
    assert.equal(calls.length, 1);
    assert.deepEqual(tokenRequests, [false, true]);
  } finally {
    cleanup();
  }
});

test('installApiFetchInterceptor preserves POST, PUT, DELETE Request method, JSON body, and Authorization header', async () => {
  const calls: CapturedFetchCall[] = [];

  const cleanup = setupMockWindow({
    hostname: 'capewise.web.app',
    origin: 'https://capewise.web.app',
    protocol: 'https:',
    baseFetch: async (input, init) => {
      calls.push(await captureRequest(input, init));
      return new Response('{"saved":true}', { status: 200 });
    },
  });

  try {
    __setApiIdTokenResolverForTesting(async () => 'active-user-credential');
    installApiFetchInterceptor();

    // POST with same-origin full URL Request (as browsers construct for new Request('/api/example', ...))
    const postReq = new Request('https://capewise.web.app/api/example', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    });
    await window.fetch(postReq);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].bodyText, '{"ok":true}');
    assert.equal(calls[0].contentType, 'application/json');
    assert.equal(calls[0].authorization, 'Bearer active-user-credential');
    assert.match(calls[0].url, /\/api\/example$/);

    // PUT with Request + init header override must keep Authorization attached
    const putReq = new Request('https://capewise.web.app/api/example/42', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{"updated":true}',
    });
    await window.fetch(putReq, { headers: { 'X-Trace': 'trace-1', 'Content-Type': 'application/json' } });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, 'PUT');
    assert.equal(calls[1].bodyText, '{"updated":true}');
    assert.equal(calls[1].authorization, 'Bearer active-user-credential');

    // DELETE with Request
    const deleteReq = new Request('https://capewise.web.app/api/example/42', {
      method: 'DELETE',
    });
    await window.fetch(deleteReq);

    assert.equal(calls.length, 3);
    assert.equal(calls[2].method, 'DELETE');
    assert.equal(calls[2].authorization, 'Bearer active-user-credential');
  } finally {
    cleanup();
  }
});

test('purgeClientCaches posts CLEAR_CACHES to serviceWorker.controller and deletes all CacheStorage entries', async () => {
  const postedMessages: unknown[] = [];
  const remainingCaches = new Set(['tile-cache-v2', 'tile-cache-v1', 'proxy-search-cache-v1']);

  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  Object.defineProperty(globalThis, 'navigator', {
    value: {
      serviceWorker: {
        controller: {
          postMessage: (msg: unknown) => {
            postedMessages.push(msg);
          },
        },
      },
    },
    configurable: true,
    writable: true,
  });

  Object.defineProperty(globalThis, 'caches', {
    value: {
      keys: async () => Array.from(remainingCaches),
      delete: async (name: string) => remainingCaches.delete(name),
    },
    configurable: true,
    writable: true,
  });

  try {
    await purgeClientCaches();
    assert.deepEqual(postedMessages, [{ type: SW_CLEAR_CACHES_MESSAGE_TYPE }]);
    assert.equal(remainingCaches.size, 0, 'all CacheStorage buckets must be deleted on sign-out');
  } finally {
    if (prevNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
    if (prevCachesDesc) {
      Object.defineProperty(globalThis, 'caches', prevCachesDesc);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  }
});

test('AuthContext logout and firebase signOutUser clear token state and purge CacheStorage before signOutUser resolves', () => {
  const authContextSrc = fs.readFileSync(path.resolve('src/contexts/AuthContext.tsx'), 'utf8');
  const firebaseSrc = fs.readFileSync(path.resolve('src/lib/firebase.ts'), 'utf8');
  const apiConfigSrc = fs.readFileSync(path.resolve('src/utils/apiConfig.ts'), 'utf8');

  // apiConfig.ts must not retain the 5-minute module-level idTokenCache
  assert.ok(
    !apiConfigSrc.includes('ID_TOKEN_CACHE_TTL_MS'),
    'apiConfig.ts must not maintain a separate 5-minute ID_TOKEN_CACHE_TTL_MS cache',
  );
  assert.ok(
    !apiConfigSrc.includes('let idTokenCache'),
    'apiConfig.ts must not store a separate module-level idTokenCache',
  );

  // AuthContext logout must clear token state and purge caches before awaiting signOutUser()
  const logoutIdx = authContextSrc.indexOf('const logout = useCallback(async () =>');
  const signOutAwaitIdx = authContextSrc.indexOf('await signOutUser();', logoutIdx);
  assert.ok(logoutIdx > 0 && signOutAwaitIdx > logoutIdx);
  const beforeSignOutResolves = authContextSrc.slice(logoutIdx, signOutAwaitIdx);
  assert.match(beforeSignOutResolves, /clearIdTokenCache\(\)/);
  assert.match(beforeSignOutResolves, /await purgeClientCaches\(\)/);

  // firebase.ts signOutUser must clear cached tokens and purge CacheStorage
  const signOutFnIdx = firebaseSrc.indexOf('export async function signOutUser()');
  const signOutEndIdx = firebaseSrc.indexOf('export async function ensureUserDocuments', signOutFnIdx);
  assert.ok(signOutFnIdx > 0 && signOutEndIdx > signOutFnIdx);
  const signOutBody = firebaseSrc.slice(signOutFnIdx, signOutEndIdx);
  assert.match(signOutBody, /clearIdTokenCache\(\)/);
  assert.match(signOutBody, /await purgeClientCaches\(\)/);
});
