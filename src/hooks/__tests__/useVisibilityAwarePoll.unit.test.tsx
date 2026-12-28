/**
 * ============================================================
 * FILE: src/hooks/__tests__/useVisibilityAwarePoll.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useVisibilityAwarePoll covering sequential setTimeout
 *   execution, single-flight concurrency, per-attempt AbortController
 *   cancellation, visibility pause/resume, bounded exponential backoff,
 *   attempt/elapsed caps, and clean unmount settlement.
 *
 * RESPONSIBILITIES:
 *   - Verify sequential execution with max concurrent = 1 under slow latency
 *   - Verify recheckNow() coalesces in-flight checks and cancels pending timers
 *   - Verify AbortController aborts on stop(), key change, and unmount
 *   - Verify document.hidden pauses timers (0 requests) and visibilitychange resumes immediately
 *   - Verify backoff clamps at <= 8000ms and respects maxAttempts / maxElapsedMs
 *   - Verify AbortError is treated as clean stop and never invokes onError
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/hooks/useVisibilityAwarePoll.ts.
 *
 * KEY ELEMENTS:
 *   - Deterministic virtual clock + setTimeout harness over JSDOM
 *   - Visibility state controller for document.hidden + visibilitychange
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useVisibilityAwarePoll
 *
 * DATA FLOW:
 *   Input: synthetic poll callbacks, virtual clock ticks, visibility events
 *   Output: assertions on concurrency, delays, AbortSignal state, stop reasons
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit test suite for useVisibilityAwarePoll.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useVisibilityAwarePoll.unit.test.tsx`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  useVisibilityAwarePoll,
  computeBackoffDelayMs,
  HARD_MAX_POLL_DELAY_MS,
  type PollStopReason,
  type UseVisibilityAwarePollOptions,
  type UseVisibilityAwarePollResult,
} from '@/hooks/useVisibilityAwarePoll';

interface ScheduledTimer {
  id: number;
  fireAt: number;
  delay: number;
  cb: () => void;
}

interface PollTestHarness {
  now: () => number;
  recordedDelays: number[];
  pendingTimerCount: () => number;
  advanceBy: (ms: number) => Promise<void>;
  setHidden: (hidden: boolean) => Promise<void>;
  flushMicrotasks: () => Promise<void>;
}

async function withPollDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    harness: PollTestHarness;
    createRoot: (container: Element) => ReturnType<typeof import('react-dom/client').createRoot>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  let currentTime = 1_000_000;
  let nextTimerId = 1;
  let hidden = false;
  const timers = new Map<number, ScheduledTimer>();
  const recordedDelays: number[] = [];

  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });

  (dom.window as unknown as Record<string, unknown>).setTimeout = (
    cb: () => void,
    delay = 0
  ) => {
    const id = nextTimerId++;
    const safeDelay = Math.max(0, Number(delay) || 0);
    recordedDelays.push(safeDelay);
    timers.set(id, { id, fireAt: currentTime + safeDelay, delay: safeDelay, cb });
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).clearTimeout = (id: number) => {
    timers.delete(id);
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  const harness: PollTestHarness = {
    now: () => currentTime,
    recordedDelays,
    pendingTimerCount: () => timers.size,
    flushMicrotasks,
    advanceBy: async (ms: number) => {
      const target = currentTime + ms;
      while (true) {
        let nextTimer: ScheduledTimer | null = null;
        for (const t of timers.values()) {
          if (t.fireAt <= target && (!nextTimer || t.fireAt < nextTimer.fireAt)) {
            nextTimer = t;
          }
        }
        if (!nextTimer) break;
        timers.delete(nextTimer.id);
        currentTime = nextTimer.fireAt;
        await act(async () => {
          nextTimer.cb();
          await flushMicrotasks();
        });
      }
      currentTime = target;
    },
    setHidden: async (nextHidden: boolean) => {
      hidden = nextHidden;
      await act(async () => {
        dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
        await flushMicrotasks();
      });
    },
  };

  try {
    await fn({ dom, container, harness, createRoot });
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('useVisibilityAwarePoll', () => {
  it('executes sequentially via setTimeout and enforces single-flight concurrency', async () => {
    await withPollDom(async ({ container, harness, createRoot }) => {
      const root = createRoot(container);
      let inFlight = 0;
      let maxConcurrent = 0;
      let calls = 0;
      const resolvers: Array<() => void> = [];
      let controls!: UseVisibilityAwarePollResult;

      function Probe() {
        controls = useVisibilityAwarePoll({
          baseDelayMs: 2000,
          maxDelayMs: 8000,
          now: harness.now,
          pollFn: async () => {
            calls += 1;
            inFlight += 1;
            maxConcurrent = Math.max(maxConcurrent, inFlight);
            await new Promise<void>((resolve) => {
              resolvers.push(resolve);
            });
            inFlight -= 1;
            return calls >= 2 ? 'stop' : 'continue';
          },
        });
        return null;
      }

      try {
        await act(async () => {
          root.render(React.createElement(Probe));
        });

        let stopReasonPromise!: Promise<PollStopReason>;
        await act(async () => {
          stopReasonPromise = controls.start({ immediate: true });
          await harness.flushMicrotasks();
        });

        assert.strictEqual(calls, 1);
        assert.strictEqual(harness.pendingTimerCount(), 0, 'no timer scheduled while request is in flight');

        // Advance 5000ms (> baseDelayMs) while attempt 1 is still in flight
        await harness.advanceBy(5000);
        assert.strictEqual(calls, 1, 'slow request must not overlap with a second poll');
        assert.strictEqual(maxConcurrent, 1);

        // Coalesce repeated manual recheckNow calls while in flight
        await act(async () => {
          void controls.recheckNow();
          void controls.recheckNow();
          await harness.flushMicrotasks();
        });
        assert.strictEqual(calls, 1, 'recheckNow during in-flight request must coalesce');
        assert.strictEqual(maxConcurrent, 1);

        // Settle attempt 1 -> schedules attempt 2 after 2000ms
        await act(async () => {
          resolvers.shift()!();
          await harness.flushMicrotasks();
        });
        assert.strictEqual(harness.pendingTimerCount(), 1);
        assert.strictEqual(harness.recordedDelays[0], 2000);

        // Manual recheckNow during backoff wait cancels pending timer and fires immediately
        await act(async () => {
          void controls.recheckNow();
          await harness.flushMicrotasks();
        });
        assert.strictEqual(harness.pendingTimerCount(), 0);
        assert.strictEqual(calls, 2);

        await act(async () => {
          resolvers.shift()!();
          await harness.flushMicrotasks();
        });

        const reason = await stopReasonPromise;
        assert.strictEqual(reason, 'completed');
        assert.strictEqual(maxConcurrent, 1);
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('aborts in-flight requests on stop, key change, and unmount and settles start() cleanly', async () => {
    await withPollDom(async ({ container, harness, createRoot }) => {
      const root = createRoot(container);
      const signals: AbortSignal[] = [];
      let onErrorCount = 0;
      let controls!: UseVisibilityAwarePollResult;

      function Probe({ pollKey }: { pollKey: string }) {
        controls = useVisibilityAwarePoll({
          key: pollKey,
          baseDelayMs: 2000,
          now: harness.now,
          onError: () => {
            onErrorCount += 1;
          },
          pollFn: async ({ signal }) => {
            signals.push(signal);
            await new Promise<void>((_, reject) => {
              signal.addEventListener('abort', () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              });
            });
            return 'continue';
          },
        });
        return null;
      }

      try {
        await act(async () => {
          root.render(React.createElement(Probe, { pollKey: 'key-1' }));
        });

        // 1. Explicit stop()
        let reasonPromise!: Promise<PollStopReason>;
        await act(async () => {
          reasonPromise = controls.start({ immediate: true });
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals.length, 1);
        assert.strictEqual(signals[0].aborted, false);

        await act(async () => {
          controls.stop();
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals[0].aborted, true, 'stop() must abort active AbortController');
        assert.strictEqual(await reasonPromise, 'stopped');

        // 2. Key change
        await act(async () => {
          reasonPromise = controls.start({ immediate: true });
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals.length, 2);
        await act(async () => {
          root.render(React.createElement(Probe, { pollKey: 'key-2' }));
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals[1].aborted, true, 'key change must abort active request');
        assert.strictEqual(await reasonPromise, 'key_changed');

        // 3. Unmount settlement
        await act(async () => {
          reasonPromise = controls.start({ immediate: true });
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals.length, 3);
        await act(async () => {
          root.unmount();
          await harness.flushMicrotasks();
        });
        assert.strictEqual(signals[2].aborted, true, 'unmount must abort active request');
        assert.strictEqual(await reasonPromise, 'unmounted');
        assert.strictEqual(onErrorCount, 0, 'AbortError must not trigger onError');
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('pauses timers when document.hidden is true and triggers an immediate poll on visible', async () => {
    await withPollDom(async ({ container, harness, createRoot }) => {
      const root = createRoot(container);
      let calls = 0;

      function Probe() {
        useVisibilityAwarePoll({
          enabled: true,
          key: 'vis-1',
          immediate: true,
          baseDelayMs: 3000,
          maxDelayMs: 8000,
          now: harness.now,
          pollFn: async () => {
            calls += 1;
            return 'continue';
          },
        });
        return null;
      }

      try {
        // Start hidden: 0 requests sent while hidden
        await harness.setHidden(true);
        await act(async () => {
          root.render(React.createElement(Probe));
          await harness.flushMicrotasks();
        });
        assert.strictEqual(calls, 0, 'hidden tab must send 0 initial polling requests');
        await harness.advanceBy(15_000);
        assert.strictEqual(calls, 0, 'hidden tab must send 0 requests over elapsed time');

        // Become visible: immediate poll fires
        await harness.setHidden(false);
        assert.strictEqual(calls, 1, 'visibilitychange to visible must trigger immediate poll');
        assert.strictEqual(harness.pendingTimerCount(), 1);

        // Hide again: pending timer is cleared and no requests fire
        await harness.setHidden(true);
        assert.strictEqual(harness.pendingTimerCount(), 0, 'hiding tab must clear pending timer');
        await harness.advanceBy(20_000);
        assert.strictEqual(calls, 1, 'no requests while hidden');

        // Return to visible: immediate check fires
        await harness.setHidden(false);
        assert.strictEqual(calls, 2);
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('clamps exponential backoff at <= 8000ms and stops within maxElapsedMs (60s)', async () => {
    assert.strictEqual(computeBackoffDelayMs(1, 3000, 8000, 1.5), 3000);
    assert.strictEqual(computeBackoffDelayMs(2, 3000, 8000, 1.5), 4500);
    assert.strictEqual(computeBackoffDelayMs(3, 3000, 8000, 1.5), 6750);
    assert.strictEqual(computeBackoffDelayMs(4, 3000, 8000, 1.5), 8000);
    assert.strictEqual(computeBackoffDelayMs(10, 3000, 25000, 2), HARD_MAX_POLL_DELAY_MS);

    await withPollDom(async ({ container, harness, createRoot }) => {
      const root = createRoot(container);
      let calls = 0;
      let timedOut = false;

      function Probe() {
        const options: UseVisibilityAwarePollOptions = {
          enabled: true,
          key: 'backoff-1',
          immediate: true,
          baseDelayMs: 3000,
          maxDelayMs: 12_000, // should clamp to 8000
          backoffFactor: 1.5,
          maxAttempts: 20,
          maxElapsedMs: 60_000,
          now: harness.now,
          pollFn: async () => {
            calls += 1;
            return 'continue';
          },
          onTimeout: () => {
            timedOut = true;
          },
        };
        useVisibilityAwarePoll(options);
        return null;
      }

      try {
        await act(async () => {
          root.render(React.createElement(Probe));
          await harness.flushMicrotasks();
        });

        await harness.advanceBy(65_000);
        assert.strictEqual(timedOut, true, 'must time out within 60s window');
        assert.strictEqual(harness.pendingTimerCount(), 0);
        assert.ok(calls < 20, `exponential backoff must send fewer than 20 requests in 60s (got ${calls})`);
        for (const d of harness.recordedDelays) {
          assert.ok(d <= HARD_MAX_POLL_DELAY_MS, `delay ${d} exceeded ${HARD_MAX_POLL_DELAY_MS}ms cap`);
        }
      } finally {
        await act(async () => root.unmount());
      }
    });
  });
});
