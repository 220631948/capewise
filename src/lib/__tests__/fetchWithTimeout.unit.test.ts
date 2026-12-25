/**
 * ============================================================
 * FILE: src/lib/__tests__/fetchWithTimeout.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/fetchWithTimeout.ts covering normal completion,
 *   timeout abort producing AbortError, guaranteed timer cleanup on
 *   rejection, injectable fetchImpl forwarding, and parent AbortSignal
 *   cancellation without listener leaks.
 *
 * RESPONSIBILITIES:
 *   - Verify withTimeoutSignal and fetchWithTimeout success paths
 *   - Verify timeout expiry aborts signal and rejects with AbortError
 *   - Verify clearTimeout runs on both fulfilled and rejected outcomes
 *   - Verify injectable fetchImpl receives URL, init options, and signal
 *   - Verify parent AbortSignal forwarding and listener cleanup
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via `npm run test:unit` (node:test via tsx).
 *
 * KEY ELEMENTS:
 *   - describe('withTimeoutSignal')
 *   - describe('fetchWithTimeout')
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../fetchWithTimeout
 *
 * DATA FLOW:
 *   Input:
 *     Mock async callbacks, mock fetchImpl, AbortController parent signals
 *   Output:
 *     Assertions on resolved values, AbortError propagation, and cleanup counts
 *
 * CHANGE NOTES:
 *   - Uses short millisecond timeouts (5-30ms) for deterministic, fast execution.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.setTimeout / clearTimeout in finally blocks
 *     when spying on timer lifecycle.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout, withTimeoutSignal } from '../fetchWithTimeout';

describe('withTimeoutSignal', () => {
  test('resolves normally and clears the timeout timer on success', async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const scheduled: ReturnType<typeof setTimeout>[] = [];
    const cleared: ReturnType<typeof setTimeout>[] = [];

    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      const id = originalSetTimeout(...args);
      scheduled.push(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      cleared.push(id);
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      const value = await withTimeoutSignal(500, async (signal) => {
        assert.equal(signal.aborted, false);
        return 'ok';
      });
      assert.equal(value, 'ok');
      assert.equal(scheduled.length, 1);
      assert.deepEqual(cleared, scheduled);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  test('aborts signal on timeout with AbortError semantics', async () => {
    let observedSignal: AbortSignal | undefined;

    await assert.rejects(
      () =>
        withTimeoutSignal(10, (signal) => {
          observedSignal = signal;
          return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            });
          });
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );

    assert.equal(observedSignal?.aborted, true);
  });

  test('clears timer when callback rejects before timeout', async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const scheduled: ReturnType<typeof setTimeout>[] = [];
    const cleared: ReturnType<typeof setTimeout>[] = [];

    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      const id = originalSetTimeout(...args);
      scheduled.push(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      cleared.push(id);
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      await assert.rejects(
        () =>
          withTimeoutSignal(500, async () => {
            throw new Error('upstream failure');
          }),
        /upstream failure/,
      );
      assert.equal(scheduled.length, 1);
      assert.deepEqual(cleared, scheduled);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  test('forwards parent AbortSignal cancellation and removes abort listener on completion', async () => {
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

    // 1. Normal completion cleans up listener
    const result = await withTimeoutSignal(500, async () => 42, { signal: parent.signal });
    assert.equal(result, 42);
    assert.equal(addCount, 1);
    assert.equal(removeCount, 1);

    // 2. Parent abort cancels in-flight callback
    await assert.rejects(
      () =>
        withTimeoutSignal(
          500,
          (signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
              });
              queueMicrotask(() => parent.abort());
            }),
          { signal: parent.signal },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
    assert.equal(addCount, 2);
    assert.equal(removeCount, 2);
  });

  test('handles already-aborted parent AbortSignal immediately', async () => {
    const parent = new AbortController();
    parent.abort();

    let signalWasAborted = false;
    await withTimeoutSignal(
      500,
      async (signal) => {
        signalWasAborted = signal.aborted;
      },
      { signal: parent.signal },
    );
    assert.equal(signalWasAborted, true);
  });
});

describe('fetchWithTimeout', () => {
  test('forwards URL, RequestInit options, and managed signal to injectable fetchImpl', async () => {
    let capturedUrl: RequestInfo | URL | undefined;
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = input;
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await fetchWithTimeout('https://example.test/api', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: '{"a":1}',
      timeoutMs: 500,
      fetchImpl: mockFetch,
    });

    assert.equal(res.status, 200);
    assert.equal(capturedUrl, 'https://example.test/api');
    assert.equal(capturedInit?.method, 'POST');
    assert.deepEqual(capturedInit?.headers, { Accept: 'application/json' });
    assert.equal(capturedInit?.body, '{"a":1}');
    assert.ok(capturedInit?.signal instanceof AbortSignal);
    assert.equal(capturedInit?.signal.aborted, false);
  });

  test('rejects with AbortError when fetchImpl exceeds timeoutMs', async () => {
    const stallingFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        });
      });

    await assert.rejects(
      () =>
        fetchWithTimeout('https://example.test/slow', {
          timeoutMs: 10,
          fetchImpl: stallingFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
  });

  test('clears timer when fetchImpl rejects', async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const scheduled: ReturnType<typeof setTimeout>[] = [];
    const cleared: ReturnType<typeof setTimeout>[] = [];

    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      const id = originalSetTimeout(...args);
      scheduled.push(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      cleared.push(id);
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    const failingFetch: typeof fetch = async () => {
      throw new TypeError('network down');
    };

    try {
      await assert.rejects(
        () =>
          fetchWithTimeout('https://example.test/fail', {
            timeoutMs: 500,
            fetchImpl: failingFetch,
          }),
        /network down/,
      );
      assert.equal(scheduled.length, 1);
      assert.deepEqual(cleared, scheduled);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  test('forwards parent AbortSignal to fetchImpl', async () => {
    const parent = new AbortController();
    const stallingFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        });
        queueMicrotask(() => parent.abort());
      });

    await assert.rejects(
      () =>
        fetchWithTimeout('https://example.test/cancel', {
          timeoutMs: 500,
          signal: parent.signal,
          fetchImpl: stallingFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
  });
});
