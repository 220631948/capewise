/**
 * ============================================================
 * FILE: src/server/http/osintFetch.test.ts
 * PURPOSE:
 *   Unit tests for `fetchWithOsintPolicy` verifying per-request AbortController
 *   timeout enforcement, timer cleanup (no leaks), `AbortSignal.any` caller
 *   cancellation, and ordered fallback host execution.
 *
 * RUN:
 *   npx tsx --test src/server/http/osintFetch.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithOsintPolicy } from './osintFetch';
import { getOsintAttribution } from './osintEgressManifest';

describe('fetchWithOsintPolicy', () => {
  it('enforces per-request AbortController timeout and cleans up timer without leaking', async () => {
    let activeTimers = 0;
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;

    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      activeTimers += 1;
      const handle = origSetTimeout(...args);
      return handle;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      if (id !== undefined) {
        activeTimers = Math.max(0, activeTimers - 1);
      }
      return origClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      let capturedSignal: AbortSignal | undefined;
      const hangingFetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          capturedSignal = init?.signal ?? undefined;
          capturedSignal?.addEventListener('abort', () => {
            reject(capturedSignal?.reason ?? new Error('aborted'));
          });
        })) as typeof fetch;

      await assert.rejects(
        () =>
          fetchWithOsintPolicy('https://services6.arcgis.com/test', {
            fetcher: hangingFetch,
            timeoutMs: 25,
          }),
        /timed out after 25ms/
      );

      assert.strictEqual(capturedSignal?.aborted, true);
      assert.strictEqual(activeTimers, 0, 'timeout timer must be cleared in finally');
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });

  it('clears timeout timer immediately when request succeeds fast', async () => {
    let cleared = 0;
    const origClearTimeout = globalThis.clearTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      cleared += 1;
      return origClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      const fastFetch = (async () =>
        new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

      const result = await fetchWithOsintPolicy('https://services6.arcgis.com/fast', {
        fetcher: fastFetch,
        timeoutMs: 10_000,
      });

      assert.strictEqual(result.response.status, 200);
      assert.strictEqual(result.host, 'services6.arcgis.com');
      assert.strictEqual(
        result.attribution,
        getOsintAttribution('services6.arcgis.com')
      );
      assert.ok(cleared >= 1, 'clearTimeout must be invoked on successful response');
    } finally {
      globalThis.clearTimeout = origClearTimeout;
    }
  });

  it('combines caller signal via AbortSignal.any and does not fall back on caller abort', async () => {
    const callerController = new AbortController();
    const calledUrls: string[] = [];

    const mockFetch = ((url: RequestInfo | URL, init?: RequestInit) => {
      calledUrls.push(String(url));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new Error('caller aborted'));
        });
        setTimeout(() => callerController.abort(new Error('caller cancelled')), 10);
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchWithOsintPolicy(
          [
            'https://earth-search.aws.element84.com/v1/search',
            'https://planetarycomputer.microsoft.com/api/stac/v1/search',
          ],
          {
            fetcher: mockFetch,
            signal: callerController.signal,
            timeoutMs: 5_000,
          }
        ),
      /caller cancelled/
    );

    assert.deepStrictEqual(calledUrls, [
      'https://earth-search.aws.element84.com/v1/search',
    ]);
  });

  it('falls back to secondary host when primary fails or returns non-ok HTTP status', async () => {
    const calledUrls: string[] = [];
    const mockFetch = (async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      if (new URL(urlStr).hostname === 'earth-search.aws.element84.com') {
        return new Response('Upstream error', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [{ id: 'fallback-scene' }] }), {
        status: 200,
      });
    }) as typeof fetch;

    const result = await fetchWithOsintPolicy(
      [
        'https://earth-search.aws.element84.com/v1/search',
        'https://planetarycomputer.microsoft.com/api/stac/v1/search',
      ],
      {
        fetcher: mockFetch,
        timeoutMs: 1_000,
      }
    );

    assert.deepStrictEqual(calledUrls, [
      'https://earth-search.aws.element84.com/v1/search',
      'https://planetarycomputer.microsoft.com/api/stac/v1/search',
    ]);
    assert.strictEqual(result.attemptIndex, 1);
    assert.strictEqual(result.host, 'planetarycomputer.microsoft.com');
    assert.match(result.attribution, /Copernicus Sentinel-2/);
    assert.match(result.attribution, /ESA.*CC BY/);
  });
});
