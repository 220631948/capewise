/**
 * ============================================================
 * FILE: src/utils/__tests__/apiConfig.interceptor.unit.test.ts
 * PURPOSE:
 *   Unit tests for installApiFetchInterceptor single-flight 401 token
 *   refresh, one-shot replay, non-replayable stream guards, and
 *   useApiErrorStore error reporting (401/403/5xx + silent probes).
 *
 * RESPONSIBILITIES:
 *   - Verify concurrent 401 responses trigger exactly one forced getIdToken(true)
 *   - Verify refreshed token updates idTokenCache and replays each request once
 *   - Verify unrecovered 401 sets useApiErrorStore to an auth error without looping
 *   - Verify non-replayable ReadableStream bodies are not retried on 401
 *   - Verify 403 and 429 are not retried; 403/5xx report to useApiErrorStore
 *   - Verify safe idempotent 5xx registers onRetry while POST 5xx does not
 *   - Verify silent health probes do not flash useApiErrorStore
 *
 * ARCHITECTURE ROLE:
 *   Deterministic unit test executed via `npx tsx --test`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../apiConfig, @/lib/apiError
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  installApiFetchInterceptor,
  _setIdTokenResolverForTesting,
  _resetApiFetchInterceptorForTesting,
} from '../apiConfig';
import { useApiErrorStore } from '@/lib/apiError';

interface MockFetchCall {
  url: string;
  authorization: string | null;
  method: string;
}

function installWindowMock(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const mockWindow = {
    location: {
      protocol: 'http:',
      hostname: 'localhost',
      port: '3000',
      origin: 'http://localhost:3000',
      pathname: '/app/map',
      search: '?erf=12345',
      hash: '#zoning',
    },
    fetch: fetchImpl,
  };
  g.window = mockWindow;
  return {
    mockWindow,
    restore: () => {
      g.window = prevWindow;
    },
  };
}

describe('installApiFetchInterceptor single-flight 401 refresh and error reporting', () => {
  beforeEach(() => {
    _resetApiFetchInterceptorForTesting();
    useApiErrorStore.getState().clearApiError();
  });

  afterEach(() => {
    _resetApiFetchInterceptorForTesting();
    useApiErrorStore.getState().clearApiError();
  });

  it('coalesces concurrent 401 responses into a single forced refresh, updates idTokenCache, and replays each request once', async () => {
    const calls: MockFetchCall[] = [];
    let forcedRefreshCount = 0;
    let cachedReadCount = 0;

    let releaseRefresh!: (token: string) => void;
    const refreshGate = new Promise<string>((resolve) => {
      releaseRefresh = resolve;
    });

    const { mockWindow, restore } = installWindowMock(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      const method = init?.method ?? 'GET';
      calls.push({ url, authorization: auth, method });

      if (auth === 'Bearer stale-id-credential') {
        return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
      }
      if (auth === 'Bearer fresh-id-credential') {
        return new Response(JSON.stringify({ ok: true, url }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unexpected auth' }), { status: 401 });
    });

    try {
      _setIdTokenResolverForTesting(async (forceRefresh = false) => {
        if (forceRefresh) {
          forcedRefreshCount += 1;
          return await refreshGate;
        }
        cachedReadCount += 1;
        return 'stale-id-credential';
      });

      installApiFetchInterceptor();

      const p1 = mockWindow.fetch('/api/parcel/zoning?erf=12345');
      const p2 = mockWindow.fetch('/api/parcel/rates?erf=12345');

      // Wait a tick so both requests hit 401 and enter refreshIdTokenSingleFlight
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(forcedRefreshCount, 1, 'concurrent 401s must share exactly one forced getIdToken(true) call');

      releaseRefresh('fresh-id-credential');
      const [res1, res2] = await Promise.all([p1, p2]);

      assert.equal(res1.status, 200);
      assert.equal(res2.status, 200);
      assert.equal(forcedRefreshCount, 1, 'still only one forced refresh total');
      assert.equal(calls.length, 4, 'each request runs once with stale token and replays once with fresh token');
      assert.equal(useApiErrorStore.getState().error, null, 'recovered 401 must not show ApiErrorBanner');

      // Subsequent request should use the updated idTokenCache without another getIdToken call
      const prevCachedReads = cachedReadCount;
      const res3 = await mockWindow.fetch('/api/parcel/nearby?erf=12345');
      assert.equal(res3.status, 200);
      assert.equal(cachedReadCount, prevCachedReads, 'idTokenCache should serve the refreshed token');
      assert.equal(calls[4].authorization, 'Bearer fresh-id-credential');
    } finally {
      _resetApiFetchInterceptorForTesting();
      restore();
    }
  });

  it('sets useApiErrorStore to an auth error on unrecovered 401 without entering an infinite retry loop', async () => {
    let fetchCount = 0;
    let forcedRefreshCount = 0;

    const { mockWindow, restore } = installWindowMock(async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ error: 'revoked' }), { status: 401 });
    });

    try {
      _setIdTokenResolverForTesting(async (forceRefresh = false) => {
        if (forceRefresh) {
          forcedRefreshCount += 1;
          return 'fresh-but-revoked-credential';
        }
        return 'stale-credential';
      });

      installApiFetchInterceptor();

      const res = await mockWindow.fetch('/api/projects');
      assert.equal(res.status, 401);
      assert.equal(forcedRefreshCount, 1, 'must attempt forced refresh at most once');
      assert.equal(fetchCount, 2, 'must replay at most once (initial + 1 retry), never looping');

      const storeState = useApiErrorStore.getState();
      assert.ok(storeState.error, 'unrecovered 401 must populate useApiErrorStore');
      assert.equal(storeState.error.status, 401);
      assert.equal(storeState.error.isAuthError, true);
      assert.equal(storeState.onRetry, null, '401 auth error should not register an automatic Retry handler');
    } finally {
      _resetApiFetchInterceptorForTesting();
      restore();
    }
  });

  it('never retries a 401 request with a non-replayable ReadableStream body', async () => {
    let fetchCount = 0;
    const { mockWindow, restore } = installWindowMock(async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
    });

    try {
      _setIdTokenResolverForTesting(async (forceRefresh = false) =>
        forceRefresh ? 'fresh-credential' : 'stale-credential',
      );
      installApiFetchInterceptor();

      const streamBody = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('chunk'));
          controller.close();
        },
      });

      const res = await mockWindow.fetch('/api/import/stream', {
        method: 'POST',
        body: streamBody,
      });

      assert.equal(res.status, 401);
      assert.equal(fetchCount, 1, 'non-replayable ReadableStream body must never be replayed');
      assert.equal(useApiErrorStore.getState().error?.isAuthError, true);
    } finally {
      _resetApiFetchInterceptorForTesting();
      restore();
    }
  });

  it('does not retry 403 or 429, reports 403 and 5xx appropriately, and suppresses silent health probes', async () => {
    const responses = [
      new Response('{}', { status: 403 }),
      new Response('{}', { status: 429 }),
      new Response('{}', { status: 503 }),
      new Response('{}', { status: 200 }),
      new Response('{}', { status: 503 }),
      new Response('{}', { status: 503 }),
    ];
    let fetchCount = 0;
    let forcedRefreshCount = 0;

    const { mockWindow, restore } = installWindowMock(async () => {
      fetchCount += 1;
      return responses.shift() ?? new Response('{}', { status: 200 });
    });

    try {
      _setIdTokenResolverForTesting(async (forceRefresh = false) => {
        if (forceRefresh) forcedRefreshCount += 1;
        return 'active-credential';
      });
      installApiFetchInterceptor();

      // 403 Forbidden: no retry, reports authz error
      const res403 = await mockWindow.fetch('/api/admin/roles');
      assert.equal(res403.status, 403);
      assert.equal(forcedRefreshCount, 0, '403 must not trigger token refresh in interceptor');
      assert.equal(useApiErrorStore.getState().error?.isAuthzError, true);

      useApiErrorStore.getState().clearApiError();

      // 429 Too Many Requests: no retry, no banner error
      const res429 = await mockWindow.fetch('/api/proxy/cadastre');
      assert.equal(res429.status, 429);
      assert.equal(useApiErrorStore.getState().error, null);

      // 503 on GET: reports error with replayable onRetry
      const res503Get = await mockWindow.fetch('/api/suburbs');
      assert.equal(res503Get.status, 503);
      assert.equal(useApiErrorStore.getState().error?.status, 503);
      assert.equal(typeof useApiErrorStore.getState().onRetry, 'function', 'GET 503 should register onRetry');

      // Invoke onRetry in place
      const prevCount = fetchCount;
      useApiErrorStore.getState().onRetry?.();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(fetchCount, prevCount + 1, 'onRetry should replay the GET request in place');

      useApiErrorStore.getState().clearApiError();

      // 503 on POST: reports error WITHOUT onRetry
      const res503Post = await mockWindow.fetch('/api/projects', { method: 'POST', body: '{}' });
      assert.equal(res503Post.status, 503);
      assert.equal(useApiErrorStore.getState().error?.status, 503);
      assert.equal(useApiErrorStore.getState().onRetry, null, 'POST 503 must not register automatic onRetry');

      useApiErrorStore.getState().clearApiError();

      // Silent probe /api/health 503: does not flash ApiErrorBanner
      const resHealth = await mockWindow.fetch('/api/health');
      assert.equal(resHealth.status, 503);
      assert.equal(useApiErrorStore.getState().error, null, '/api/health probe must not populate useApiErrorStore');
    } finally {
      _resetApiFetchInterceptorForTesting();
      restore();
    }
  });
});
