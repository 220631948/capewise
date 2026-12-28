/**
 * ============================================================
 * FILE: src/pages/__tests__/CommercialSuccessPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSuccessPage verifying sequential single-flight
 *   visibility-aware polling, bounded exponential backoff within 60 seconds,
 *   coalesced manual Check again rechecks, delayed-confirmation recovery UI,
 *   and immediate handling of FAILED or CANCELLED order statuses.
 *
 * RESPONSIBILITIES:
 *   - Verify PENDING order stops automatic polling within 60s / MAX_POLL_ATTEMPTS
 *   - Verify single-flight polling at 3500ms latency (max concurrent = 1)
 *   - Verify rapid/in-flight manual Check again clicks coalesce without overlap
 *   - Verify hidden tabs pause polling (0 requests) and visible resumes immediately
 *   - Verify timed-out state renders Check again, /support/report-recovery, and /support links
 *   - Verify explicit FAILED or CANCELLED status stops polling immediately and renders an alert
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialSuccessPage.tsx.
 *
 * KEY ELEMENTS:
 *   - Deterministic virtual clock + setTimeout harness over JSDOM
 *   - Mock fetch for /api/commercial/orders/:reference/status with AbortSignal tracking
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialSuccessPage
 *
 * DATA FLOW:
 *   Input: /commercial/success?session_id=... and mocked status responses
 *   Output: assertions on concurrency, backoff delays, visibility pause, and rendered UI
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Updated harness for sequential setTimeout polling and added
 *     tests for 3500ms slow-network single-flight, coalesced manual rechecks,
 *     hidden-tab pause/resume, bounded exponential backoff, and CANCELLED status.
 *   - 2026-12-26: Created unit test suite for CommercialSuccessPage bounded polling and terminal statuses.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  CommercialSuccessPage,
  MAX_POLL_ATTEMPTS,
  MAX_POLL_DELAY_MS,
  POLL_INTERVAL_MS,
} from '@/pages/CommercialSuccessPage';

interface ScheduledTimer {
  id: number;
  fireAt: number;
  delay: number;
  cb: () => void;
}

interface TimerHarness {
  activeCount: () => number;
  recordedDelays: () => number[];
  lastDelay: () => number | null;
  tickNext: () => Promise<boolean>;
  advanceBy: (ms: number) => Promise<void>;
  setHidden: (hidden: boolean) => Promise<void>;
  flushMicrotasks: () => Promise<void>;
}

async function withSuccessPageDom(
  initialEntry: string,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement; timers: TimerHarness }) => Promise<void>,
  options?: { initialHidden?: boolean }
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevFetch = g.fetch;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  let currentTime = 0;
  let nextId = 1;
  let hidden = options?.initialHidden ?? false;
  const recordedDelays: number[] = [];
  const activeTimers = new Map<number, ScheduledTimer>();

  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });

  (dom.window as unknown as Record<string, unknown>).setTimeout = (
    cb: () => void,
    delay = 0
  ) => {
    const id = nextId++;
    const safeDelay = Math.max(0, Number(delay) || 0);
    recordedDelays.push(safeDelay);
    activeTimers.set(id, { id, fireAt: currentTime + safeDelay, delay: safeDelay, cb });
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).clearTimeout = (id: number) => {
    activeTimers.delete(id);
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  const timers: TimerHarness = {
    activeCount: () => activeTimers.size,
    recordedDelays: () => [...recordedDelays],
    lastDelay: () => (recordedDelays.length > 0 ? recordedDelays[recordedDelays.length - 1] : null),
    flushMicrotasks,
    tickNext: async () => {
      let next: ScheduledTimer | null = null;
      for (const t of activeTimers.values()) {
        if (!next || t.fireAt < next.fireAt) {
          next = t;
        }
      }
      if (!next) return false;
      activeTimers.delete(next.id);
      currentTime = next.fireAt;
      await act(async () => {
        next.cb();
        await flushMicrotasks();
      });
      return true;
    },
    advanceBy: async (ms: number) => {
      const target = currentTime + ms;
      while (true) {
        let next: ScheduledTimer | null = null;
        for (const t of activeTimers.values()) {
          if (t.fireAt <= target && (!next || t.fireAt < next.fireAt)) {
            next = t;
          }
        }
        if (!next) break;
        activeTimers.delete(next.id);
        currentTime = next.fireAt;
        await act(async () => {
          next.cb();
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
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/commercial/success',
              element: React.createElement(CommercialSuccessPage),
            })
          )
        )
      );
      await flushMicrotasks();
    });

    await fn({ dom, container, timers });
  } finally {
    await act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
    g.window = prevWindow;
    g.document = prevDocument;
    g.fetch = prevFetch;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('CommercialSuccessPage', () => {
  it('stops polling after MAX_POLL_ATTEMPTS with bounded backoff and renders recovery links with manual recheck', async () => {
    let fetchCount = 0;
    let shouldReturnPaid = false;

    const mockFetch = (async () => {
      fetchCount += 1;
      if (shouldReturnPaid) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-12345678-demo',
            shortCode: 'CW-12345678',
            entitlementToken: 'sample-download-claim-value',
            erfNumber: '1029',
            suburb: 'Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ status: 'PENDING' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-ref-101', mockFetch, async ({ container, timers }) => {
      assert.strictEqual(fetchCount, 1, 'initial mount must check order status once');
      assert.strictEqual(timers.activeCount(), 1, 'pending status must schedule next sequential timer');
      assert.strictEqual(timers.lastDelay(), POLL_INTERVAL_MS);

      // Drive remaining attempts up to MAX_POLL_ATTEMPTS
      for (let i = 1; i < MAX_POLL_ATTEMPTS; i += 1) {
        const fired = await timers.tickNext();
        assert.strictEqual(fired, true);
      }

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS, 'polling must run up to MAX_POLL_ATTEMPTS');
      assert.strictEqual(
        timers.activeCount(),
        0,
        'polling timer must stop automatically once MAX_POLL_ATTEMPTS is reached'
      );

      // Verify exponential backoff stayed bounded at <= MAX_POLL_DELAY_MS (8000ms)
      const delays = timers.recordedDelays();
      assert.strictEqual(delays[0], 3000);
      assert.strictEqual(delays[1], 4500);
      assert.strictEqual(delays[2], 6750);
      assert.strictEqual(delays[3], MAX_POLL_DELAY_MS);
      for (const d of delays) {
        assert.ok(d <= MAX_POLL_DELAY_MS, `backoff delay ${d} exceeded ${MAX_POLL_DELAY_MS}ms`);
      }

      // Verify delayed-confirmation UI and recovery links
      assert.match(container.textContent || '', /taking longer than expected/i);
      const recoveryLink = container.querySelector('a[href="/support/report-recovery"]');
      const supportLink = container.querySelector('a[href="/support"]');
      const checkAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Check again')
      );
      assert.ok(recoveryLink, 'timed-out view must link to /support/report-recovery');
      assert.ok(supportLink, 'timed-out view must link to /support');
      assert.ok(checkAgainBtn, 'timed-out view must render a manual Check again button');

      // Manual Check again resolves to ready when order becomes PAID
      shouldReturnPaid = true;
      await act(async () => {
        checkAgainBtn.click();
        await timers.flushMicrotasks();
      });

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS + 1);
      assert.match(container.textContent || '', /Your sealed PDF is ready/i);
    });
  });

  it('enforces single-flight concurrency at 3500ms latency and coalesces manual rechecks', async () => {
    let fetchCount = 0;
    let inFlight = 0;
    let maxConcurrent = 0;
    const resolvers: Array<() => void> = [];
    let shouldReturnPaid = false;

    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      assert.ok(init?.signal, 'status fetch must include AbortSignal');
      fetchCount += 1;
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);

      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      inFlight -= 1;

      if (shouldReturnPaid) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-slow-9999',
            shortCode: 'CW-SLOW9999',
            entitlementToken: 'sample-download-claim-slow',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ status: 'PENDING' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-slow-3500', mockFetch, async ({ container, timers }) => {
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(timers.activeCount(), 0, 'no timer scheduled while initial request is in flight');

      // Simulate 3500ms latency (> POLL_INTERVAL_MS) while attempt 1 is still pending
      await timers.advanceBy(3500);
      assert.strictEqual(fetchCount, 1, 'slow 3500ms request must not trigger overlapping poll');
      assert.strictEqual(maxConcurrent, 1);

      // Settle attempt 1 -> transitions to pending and schedules backoff timer
      await act(async () => {
        resolvers.shift()!();
        await timers.flushMicrotasks();
      });
      assert.strictEqual(timers.activeCount(), 1);

      const checkAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Check again')
      );
      assert.ok(checkAgainBtn, 'pending view must render Check again button');

      // Click Check again during wait -> cancels pending timer and starts attempt 2
      await act(async () => {
        checkAgainBtn.click();
        await timers.flushMicrotasks();
      });
      assert.strictEqual(fetchCount, 2);
      assert.strictEqual(timers.activeCount(), 0);

      // Click Check again repeatedly while attempt 2 is in flight -> must coalesce
      await act(async () => {
        checkAgainBtn.click();
        checkAgainBtn.click();
        await timers.flushMicrotasks();
      });
      assert.strictEqual(fetchCount, 2, 'rapid manual rechecks while in flight must coalesce');
      assert.strictEqual(maxConcurrent, 1);

      // Resolve attempt 2 as PAID
      shouldReturnPaid = true;
      await act(async () => {
        resolvers.shift()!();
        await timers.flushMicrotasks();
      });
      assert.strictEqual(maxConcurrent, 1);
      assert.match(container.textContent || '', /Your sealed PDF is ready/i);
    });
  });

  it('pauses polling in hidden tabs and immediately checks when returning to visible', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ status: 'PENDING' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-hidden-1',
      mockFetch,
      async ({ timers }) => {
        assert.strictEqual(fetchCount, 0, 'hidden tab must send 0 initial polling requests');
        await timers.advanceBy(15_000);
        assert.strictEqual(fetchCount, 0, 'hidden tab must send 0 requests while inactive');

        // User returns to tab -> immediate check fires
        await timers.setHidden(false);
        assert.strictEqual(fetchCount, 1, 'becoming visible must trigger immediate status check');
        assert.strictEqual(timers.activeCount(), 1);

        // User switches away again -> timer cleared, 0 requests while hidden
        await timers.setHidden(true);
        assert.strictEqual(timers.activeCount(), 0);
        await timers.advanceBy(15_000);
        assert.strictEqual(fetchCount, 1);

        // Returning triggers immediate check
        await timers.setHidden(false);
        assert.strictEqual(fetchCount, 2);
      },
      { initialHidden: true }
    );
  });

  it('stops polling immediately and shows an error alert when order status is FAILED or CANCELLED', async () => {
    for (const terminalStatus of ['FAILED', 'CANCELLED'] as const) {
      let fetchCount = 0;

      const mockFetch = (async () => {
        fetchCount += 1;
        return new Response(JSON.stringify({ status: terminalStatus }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await withSuccessPageDom(
        `/commercial/success?session_id=order-${terminalStatus.toLowerCase()}-1`,
        mockFetch,
        async ({ container, timers }) => {
          assert.strictEqual(fetchCount, 1);
          assert.strictEqual(timers.activeCount(), 0, `${terminalStatus} status must not start polling`);

          const alertEl = container.querySelector('[role="alert"]');
          assert.ok(alertEl, `${terminalStatus} status must render an error alert`);
          if (terminalStatus === 'CANCELLED') {
            assert.match(alertEl.textContent || '', /payment was cancelled/i);
          } else {
            assert.match(alertEl.textContent || '', /could not be completed/i);
          }
          assert.ok(
            container.querySelector('a[href="/support/report-recovery"]'),
            'error state must include Report Recovery link'
          );
          assert.ok(
            container.querySelector('a[href="/support"]'),
            'error state must include Support link'
          );
        }
      );
    }
  });
});
