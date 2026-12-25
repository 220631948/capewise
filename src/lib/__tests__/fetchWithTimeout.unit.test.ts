/**
 * ============================================================
 * FILE: src/lib/__tests__/fetchWithTimeout.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/fetchWithTimeout.ts covering normal
 *   completion, timeout aborts, timer cleanup on rejection,
 *   injectable fetchImpl, and parent AbortSignal forwarding.
 *
 * RESPONSIBILITIES:
 *   - Verify withTimeoutSignal resolves and clears timers on success
 *   - Verify timeout aborts signal with AbortError semantics
 *   - Verify timers are cleared on rejected operations/fetches
 *   - Verify fetchWithTimeout forwards options to injectable fetchImpl
 *   - Verify parent AbortSignal forwarding and listener cleanup
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite registered under npm run test:unit.
 *
 * KEY ELEMENTS:
 *   - withTimeoutSignal tests
 *   - fetchWithTimeout tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../fetchWithTimeout
 *
 * DATA FLOW:
 *   Input:
 *     Mocked fetch implementations, AbortControllers, and short timeouts
 *   Output:
 *     Assertions verifying abort semantics and timer/listener cleanup
 *
 * CHANGE NOTES:
 *   - Uses short real timers (5-25ms) and globalThis.clearTimeout spies
 *     so tests remain deterministic and fast.
 *
 * AI AGENT NOTES:
 *   - Always restore patched globalThis timers in finally/afterEach.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout, withTimeoutSignal } from '../fetchWithTimeout';

const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  globalThis.fetch = originalFetch;
});

describe('withTimeoutSignal', () => {
  it('resolves on normal completion and clears the timeout timer', async () => {
    let clearedCount = 0;
    const trackedClear = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;
    globalThis.clearTimeout = trackedClear;

    let observedAborted: boolean | null = null;
    const result = await withTimeoutSignal(5_000, async (signal) => {
      observedAborted = signal.aborted;
      return 'ok';
    });

    assert.equal(result, 'ok');
    assert.equal(observedAborted, false);
    assert.equal(clearedCount, 1);
  });

  it('aborts the signal on timeout and surfaces AbortError', async () => {
    let observedSignal: AbortSignal | null = null;

    await assert.rejects(
      () =>
        withTimeoutSignal(10, (signal) => {
          observedSignal = signal;
          return new Promise((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true },
            );
          });
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );

    assert.ok(observedSignal !== null);
    assert.equal((observedSignal as AbortSignal).aborted, true);
  });

  it('clears the timeout timer when the operation rejects', async () => {
    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    await assert.rejects(
      () =>
        withTimeoutSignal(5_000, async () => {
          throw new Error('boom');
        }),
      /boom/,
    );

    assert.equal(clearedCount, 1);
  });

  it('forwards parent AbortSignal cancellation and removes the listener in finally', async () => {
    const parent = new AbortController();
    let addCount = 0;
    let removeCount = 0;

    const origAdd = parent.signal.addEventListener.bind(parent.signal);
    const origRemove = parent.signal.removeEventListener.bind(parent.signal);
    parent.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      addCount += 1;
      return origAdd(...args);
    }) as AbortSignal['addEventListener'];
    parent.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      removeCount += 1;
      return origRemove(...args);
    }) as AbortSignal['removeEventListener'];

    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    let innerSignal: AbortSignal | null = null;
    const promise = withTimeoutSignal(
      5_000,
      (signal) => {
        innerSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Parent aborted', 'AbortError')),
            { once: true },
          );
        });
      },
      { signal: parent.signal },
    );

    parent.abort();

    await assert.rejects(
      () => promise,
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );

    assert.ok(innerSignal !== null);
    assert.equal((innerSignal as AbortSignal).aborted, true);
    assert.equal(addCount, 1);
    assert.equal(removeCount, 1);
    assert.equal(clearedCount, 1);
  });

  it('immediately aborts when parent AbortSignal is already aborted without scheduling a timer', async () => {
    const parent = new AbortController();
    parent.abort();

    let scheduledCount = 0;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      scheduledCount += 1;
      return originalSetTimeout(...args);
    }) as typeof setTimeout;

    let innerAborted = false;
    await withTimeoutSignal(
      5_000,
      async (signal) => {
        innerAborted = signal.aborted;
      },
      { signal: parent.signal },
    );

    assert.equal(innerAborted, true);
    assert.equal(scheduledCount, 0);
  });
});

describe('fetchWithTimeout', () => {
  it('delegates to injectable fetchImpl with request options and managed AbortSignal', async () => {
    let capturedUrl: RequestInfo | URL | null = null;
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = input;
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const res = await fetchWithTimeout('https://example.test/api', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: '{"a":1}',
      timeoutMs: 2_000,
      fetchImpl: mockFetch,
    });

    assert.equal(res.status, 200);
    assert.equal(capturedUrl, 'https://example.test/api');
    assert.equal(capturedInit?.method, 'POST');
    assert.equal(capturedInit?.body, '{"a":1}');
    assert.ok(capturedInit?.signal instanceof AbortSignal);
    assert.equal(capturedInit?.signal?.aborted, false);
  });

  it('defaults to globalThis.fetch when fetchImpl is omitted and clears timer on rejection', async () => {
    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    globalThis.fetch = (async () => {
      throw new TypeError('network down');
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithTimeout('https://example.test/fail', { timeoutMs: 3_000 }),
      /network down/,
    );

    assert.equal(clearedCount, 1);
  });

  it('aborts injectable fetchImpl with AbortError on timeout', async () => {
    const mockFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Timed out', 'AbortError')),
          { once: true },
        );
      });

    await assert.rejects(
      () => fetchWithTimeout('https://example.test/slow', { timeoutMs: 10, fetchImpl: mockFetch }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
  });
});
