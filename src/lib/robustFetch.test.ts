/**
 * ============================================================
 * FILE: src/lib/robustFetch.test.ts
 * PURPOSE:
 *   Unit test suite for robustFetch retry, body stream cancellation,
 *   and AbortSignal delay cancellation behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify immediate return on 200 OK
 *   - Verify 429 is returned as-is with NO retry and NO backoff wait
 *   - Verify AbortSignal cancellation aborts retry wait immediately
 *   - Verify unread response stream cancellation on retry
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { robustFetch, fetchJson } from './robustFetch';
import { useApiErrorStore } from './apiError';
import {
  _setIdTokenResolverForTesting,
  _resetApiFetchInterceptorForTesting,
} from '@/utils/apiConfig';

describe('robustFetch', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
    _resetApiFetchInterceptorForTesting();
    useApiErrorStore.getState().clearApiError();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    _resetApiFetchInterceptorForTesting();
    useApiErrorStore.getState().clearApiError();
  });

  it('should return successful response on first attempt', async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const response = await robustFetch('https://example.com/api');
    assert.equal(response.status, 200);
    assert.equal(callCount, 1);
  });

  it('does not retry 429 (proxy rate-limit must not storm)', async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      return new Response(JSON.stringify({ error: 'rate limited' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const start = performance.now();
    const response = await robustFetch('https://example.com/api');
    const elapsed = performance.now() - start;

    assert.equal(response.status, 429);
    assert.equal(callCount, 1, '429 must not be retried');
    // A retry would first wait RETRY_DELAY_MS (2000ms) of backoff.
    assert.ok(elapsed < 1000, `429 must return without a backoff wait, took ${elapsed}ms`);
  });

  it('should abort retry delay immediately when signal is aborted', async () => {
    let bodyCanceled = false;
    globalThis.fetch = (async () => {
      const mockStream = new ReadableStream({
        cancel() {
          bodyCanceled = true;
        },
      });
      // 503 keeps this test on the retrying path (429 is no longer retried).
      return new Response(mockStream, { status: 503 });
    }) as typeof fetch;

    const controller = new AbortController();
    const promise = robustFetch('https://example.com/api', { signal: controller.signal });

    setTimeout(() => controller.abort(), 20);

    await assert.rejects(promise);
    assert.equal(bodyCanceled, true);
  });

  it('refreshes the Firebase token once on 401 and replays immediately without backoff', async () => {
    const seenAuthHeaders: Array<string | null> = [];
    let forcedRefreshCount = 0;

    _setIdTokenResolverForTesting(async (forceRefresh = false) => {
      if (forceRefresh) {
        forcedRefreshCount += 1;
        return 'fresh-robust-credential';
      }
      return 'stale-robust-credential';
    });

    globalThis.fetch = (async (_input, init) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      seenAuthHeaders.push(auth);
      if (seenAuthHeaders.length === 1) {
        return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const start = performance.now();
    const res = await robustFetch('/api/parcel/zoning', {
      headers: { Authorization: 'Bearer stale-robust-credential' },
    });
    const elapsed = performance.now() - start;

    assert.equal(res.status, 200);
    assert.equal(forcedRefreshCount, 1);
    assert.deepEqual(seenAuthHeaders, [
      'Bearer stale-robust-credential',
      'Bearer fresh-robust-credential',
    ]);
    assert.ok(elapsed < 1000, `401 refresh replay must not wait backoff, took ${elapsed}ms`);
  });

  it('fetchJson registers an in-place onRetry callback on safe GET failures and omits it on POST and 401', async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: 'bad gateway' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await assert.rejects(() => fetchJson('/api/suburbs'));
    const stateAfterGet = useApiErrorStore.getState();
    assert.equal(stateAfterGet.error?.status, 502);
    assert.equal(typeof stateAfterGet.onRetry, 'function', 'GET failure must register onRetry callback');

    // Trigger in-place replay
    stateAfterGet.onRetry?.();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(attempts, 2, 'invoking onRetry should replay fetchJson in place');

    // POST failure must not register automatic onRetry
    useApiErrorStore.getState().clearApiError();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'bad gateway' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(() => fetchJson('/api/projects', { method: 'POST', body: '{}' }));
    assert.equal(useApiErrorStore.getState().error?.status, 502);
    assert.equal(useApiErrorStore.getState().onRetry, null, 'POST failure must not register automatic onRetry');

    // Unrecovered 401 must set auth error without onRetry
    useApiErrorStore.getState().clearApiError();
    _setIdTokenResolverForTesting(async () => null);
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(() => fetchJson('/api/projects'));
    assert.equal(useApiErrorStore.getState().error?.isAuthError, true);
    assert.equal(useApiErrorStore.getState().onRetry, null);
  });
});
