/**
 * ============================================================
 * FILE: src/lib/__tests__/fetchWithTimeout.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/fetchWithTimeout.ts covering normal completion,
 *   timeout abort semantics (AbortError + signal.aborted), timer cleanup on
 *   rejection, injectable fetchImpl forwarding, and parent AbortSignal
 *   cancellation and listener cleanup.
 *
 * RESPONSIBILITIES:
 *   - Verify withTimeoutSignal and fetchWithTimeout resolve normally and clear
 *     scheduled timers on success.
 *   - Verify timeout expiration aborts via AbortController.abort() so callers
 *     receive AbortError and signal.aborted === true.
 *   - Verify clearTimeout runs in finally when callbacks or fetchImpl reject.
 *   - Verify injectable fetchImpl receives forwarded RequestInit and signal.
 *   - Verify parent AbortSignal forwarding (already-aborted and mid-flight)
 *     and removeEventListener cleanup.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite registered in package.json `test:unit`.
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
 *   Input: Mock timers, mock fetch implementations, and AbortController signals.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - Uses short millisecond timeouts (5-50ms) and spies on globalThis.clearTimeout
 *     where needed so tests remain fast and deterministic.
 *
 * AI AGENT NOTES:
 *   - Always restore patched globals (setTimeout/clearTimeout) in finally blocks.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout, withTimeoutSignal } from '../fetchWithTimeout';

describe('withTimeoutSignal', () => {
  it('resolves normally and clears the timeout timer on completion', async () => {
    const originalClearTimeout = globalThis.clearTimeout;
    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      const value = await withTimeoutSignal(5000, async (signal) => {
        assert.equal(signal.aborted, false);
        return 'ok';
      });
      assert.equal(value, 'ok');
      assert.equal(clearedCount, 1);
    } finally {
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  it('aborts with AbortError and sets signal.aborted when timeout elapses', async () => {
    let observedSignal: AbortSignal | null = null;
    await assert.rejects(
      () =>
        withTimeoutSignal(10, async (signal) => {
          observedSignal = signal;
          return new Promise<string>((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                const reason = signal.reason;
                reject(
                  reason instanceof Error
                    ? reason
                    : new DOMException('This operation was aborted', 'AbortError'),
                );
              },
              { once: true },
            );
          });
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
    assert.ok(observedSignal !== null);
    assert.equal((observedSignal as AbortSignal).aborted, true);
  });

  it('clears the timeout timer when the callback rejects', async () => {
    const originalClearTimeout = globalThis.clearTimeout;
    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      await assert.rejects(
        () =>
          withTimeoutSignal(5000, async () => {
            throw new Error('upstream failure');
          }),
        /upstream failure/,
      );
      assert.equal(clearedCount, 1);
    } finally {
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  it('forwards mid-flight parent AbortSignal cancellation and removes listener in finally', async () => {
    const parentController = new AbortController();
    let addCalls = 0;
    let removeCalls = 0;
    const originalAdd = parentController.signal.addEventListener.bind(parentController.signal);
    const originalRemove = parentController.signal.removeEventListener.bind(parentController.signal);

    parentController.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      addCalls += 1;
      return originalAdd(...args);
    }) as AbortSignal['addEventListener'];
    parentController.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      removeCalls += 1;
      return originalRemove(...args);
    }) as AbortSignal['removeEventListener'];

    let innerAborted = false;
    await assert.rejects(
      () =>
        withTimeoutSignal(
          5000,
          async (signal) =>
            new Promise<void>((_resolve, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  innerAborted = true;
                  reject(new DOMException('Aborted by parent', 'AbortError'));
                },
                { once: true },
              );
              parentController.abort();
            }),
          { signal: parentController.signal },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );

    assert.equal(innerAborted, true);
    assert.equal(addCalls, 1);
    assert.equal(removeCalls, 1);
  });

  it('removes parent AbortSignal listener on normal completion without leaking', async () => {
    const parentController = new AbortController();
    let addCalls = 0;
    let removeCalls = 0;
    const originalAdd = parentController.signal.addEventListener.bind(parentController.signal);
    const originalRemove = parentController.signal.removeEventListener.bind(parentController.signal);

    parentController.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      addCalls += 1;
      return originalAdd(...args);
    }) as AbortSignal['addEventListener'];
    parentController.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      removeCalls += 1;
      return originalRemove(...args);
    }) as AbortSignal['removeEventListener'];

    const result = await withTimeoutSignal(5000, async () => 'done', {
      signal: parentController.signal,
    });

    assert.equal(result, 'done');
    assert.equal(addCalls, 1);
    assert.equal(removeCalls, 1);
  });

  it('aborts immediately when parent AbortSignal is already aborted', async () => {
    const parentController = new AbortController();
    parentController.abort();

    let sawAborted = false;
    const result = await withTimeoutSignal(
      5000,
      async (signal) => {
        sawAborted = signal.aborted;
        return 'short-circuited';
      },
      { signal: parentController.signal },
    );

    assert.equal(sawAborted, true);
    assert.equal(result, 'short-circuited');
  });
});

describe('fetchWithTimeout', () => {
  it('forwards RequestInit options and managed signal to injectable fetchImpl', async () => {
    let capturedInput: RequestInfo | URL | null = null;
    let capturedInit: RequestInit | undefined;

    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedInput = input;
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const response = await fetchWithTimeout('https://example.test/data', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: '{"hello":"world"}',
      timeoutMs: 5000,
      fetchImpl: mockFetch,
    });

    assert.equal(response.status, 200);
    assert.equal(capturedInput, 'https://example.test/data');
    assert.equal(capturedInit?.method, 'POST');
    assert.deepEqual(capturedInit?.headers, { Accept: 'application/json' });
    assert.equal(capturedInit?.body, '{"hello":"world"}');
    assert.ok(capturedInit?.signal instanceof AbortSignal);
    assert.equal(capturedInit?.signal?.aborted, false);
  });

  it('aborts fetchImpl with AbortError on timeout', async () => {
    const hangingFetch = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          },
          { once: true },
        );
      });

    await assert.rejects(
      () =>
        fetchWithTimeout('https://example.test/slow', {
          timeoutMs: 10,
          fetchImpl: hangingFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
  });

  it('clears the timeout timer when fetchImpl rejects', async () => {
    const originalClearTimeout = globalThis.clearTimeout;
    let clearedCount = 0;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      const failingFetch = async () => {
        throw new Error('ECONNREFUSED');
      };

      await assert.rejects(
        () =>
          fetchWithTimeout('https://example.test/down', {
            timeoutMs: 5000,
            fetchImpl: failingFetch,
          }),
        /ECONNREFUSED/,
      );
      assert.equal(clearedCount, 1);
    } finally {
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  it('forwards parent AbortSignal cancellation to fetchImpl', async () => {
    const parentController = new AbortController();
    const hangingFetch = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('Parent aborted', 'AbortError'));
          },
          { once: true },
        );
        parentController.abort();
      });

    await assert.rejects(
      () =>
        fetchWithTimeout('https://example.test/cancel', {
          timeoutMs: 5000,
          signal: parentController.signal,
          fetchImpl: hangingFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'AbortError');
        return true;
      },
    );
  });
});
