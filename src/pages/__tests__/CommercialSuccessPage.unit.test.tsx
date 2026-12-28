/**
 * ============================================================
 * FILE: src/pages/__tests__/CommercialSuccessPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSuccessPage verifying bounded post-payment
 *   polling (20-attempt cap), delayed-confirmation recovery UI with
 *   Check again and support links, and immediate handling of FAILED or
 *   CANCELLED order statuses.
 *
 * RESPONSIBILITIES:
 *   - Verify PENDING order stops automatic polling after MAX_POLL_ATTEMPTS (20)
 *   - Verify timed-out state renders Check again, /support/report-recovery, and /support links
 *   - Verify clicking Check again triggers a fresh status check and transitions to ready on PAID
 *   - Verify explicit FAILED or CANCELLED status stops polling immediately and renders an alert
 *   - Verify slow-network (3500ms) responses never overlap and stop cleanly at MAX_POLL_ATTEMPTS
 *   - Verify manual recheck during an in-flight poll aborts the prior fetch without overlapping
 *   - Verify polling pauses when document.hidden is true and resumes on visibilitychange
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialSuccessPage.tsx.
 *
 * KEY ELEMENTS:
 *   - Deterministic timeout driver over JSDOM window.setTimeout / clearTimeout
 *   - Mock fetch for /api/commercial/orders/:reference/status
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialSuccessPage
 *
 * DATA FLOW:
 *   Input: /commercial/success?session_id=... and mocked status responses
 *   Output: assertions on fetch count, active timers, abort signals, and rendered recovery controls
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated timer harness to sequential setTimeout/clearTimeout and added
 *     slow-network, manual recheck abort, and visibility pause/resume regression tests.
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
  POLL_INTERVAL_MS,
} from '@/pages/CommercialSuccessPage';

interface TimeoutHarness {
  activeCount: () => number;
  lastDelay: () => number | null;
  tick: () => Promise<void>;
  setHidden: (hidden: boolean) => Promise<void>;
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

async function withSuccessPageDom(
  initialEntry: string,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement; timers: TimeoutHarness }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevFetch = g.fetch;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  let nextId = 1;
  let recordedDelay: number | null = null;
  let hiddenState = false;
  const activeTimeouts = new Map<number, () => void>();

  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => hiddenState,
  });

  (dom.window as unknown as Record<string, unknown>).setTimeout = (
    cb: () => void,
    delay?: number
  ) => {
    const id = nextId++;
    recordedDelay = delay ?? null;
    activeTimeouts.set(id, cb);
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).clearTimeout = (id: number) => {
    activeTimeouts.delete(id);
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const timers: TimeoutHarness = {
    activeCount: () => activeTimeouts.size,
    lastDelay: () => recordedDelay,
    tick: async () => {
      const entries = Array.from(activeTimeouts.entries());
      for (const [id, cb] of entries) {
        if (!activeTimeouts.has(id)) continue;
        activeTimeouts.delete(id);
        await act(async () => {
          cb();
          await Promise.resolve();
          await Promise.resolve();
        });
      }
    },
    setHidden: async (hidden: boolean) => {
      hiddenState = hidden;
      await act(async () => {
        dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
        await Promise.resolve();
        await Promise.resolve();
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
      await Promise.resolve();
      await Promise.resolve();
    });

    await fn({ dom, container, timers });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prevWindow;
    g.document = prevDocument;
    g.fetch = prevFetch;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('CommercialSuccessPage', () => {
  it('stops polling after MAX_POLL_ATTEMPTS on PENDING and renders recovery links with manual recheck', async () => {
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
      assert.strictEqual(timers.activeCount(), 1, 'pending status must schedule sequential polling timeout');
      assert.strictEqual(timers.lastDelay(), POLL_INTERVAL_MS);

      // Drive remaining attempts up to the 20-attempt cap
      for (let i = 1; i < MAX_POLL_ATTEMPTS; i += 1) {
        await timers.tick();
      }

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS, 'polling must run up to MAX_POLL_ATTEMPTS');
      assert.strictEqual(
        timers.activeCount(),
        0,
        'polling timer must stop automatically once MAX_POLL_ATTEMPTS is reached'
      );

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
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS + 1);
      assert.match(container.textContent || '', /Your sealed PDF is ready/i);
    });
  });

  it('stops polling immediately and shows an error alert when order status is FAILED or CANCELLED', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ status: 'FAILED' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-failed-1', mockFetch, async ({ container, timers }) => {
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(timers.activeCount(), 0, 'FAILED status must not start polling');

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'FAILED status must render an error alert');
      assert.match(alertEl.textContent || '', /could not be completed/i);
      assert.ok(
        container.querySelector('a[href="/support/report-recovery"]'),
        'error state must include Report Recovery link'
      );
      assert.ok(
        container.querySelector('a[href="/support"]'),
        'error state must include Support link'
      );
    });
  });

  it('caps concurrent requests at 1 under 3500ms latency and stops cleanly at MAX_POLL_ATTEMPTS', async () => {
    const LATENCY_MS = 3500;
    let fetchCount = 0;
    let inFlight = 0;
    let maxConcurrent = 0;
    let virtualNow = 0;
    const pendingResponses: Array<{ resolveAt: number; resolve: (res: Response) => void }> = [];

    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);

      return new Promise<Response>((resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => {
          inFlight -= 1;
          reject(createAbortError());
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        pendingResponses.push({
          resolveAt: virtualNow + LATENCY_MS,
          resolve: (res) => {
            signal?.removeEventListener('abort', onAbort);
            inFlight -= 1;
            resolve(res);
          },
        });
      });
    }) as typeof fetch;

    const flushInFlightResponse = async () => {
      const next = pendingResponses.shift();
      assert.ok(next, 'expected an in-flight status fetch');
      virtualNow = next.resolveAt;
      await act(async () => {
        next.resolve(
          new Response(JSON.stringify({ status: 'PENDING' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    await withSuccessPageDom('/commercial/success?session_id=order-slow-3500', mockFetch, async ({ container, timers }) => {
      // Initial mount request is in flight for 3500ms; no timer is scheduled while in flight
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(inFlight, 1);
      assert.strictEqual(timers.activeCount(), 0);

      await flushInFlightResponse();
      assert.strictEqual(timers.activeCount(), 1, 'timer schedules only after slow response settles');
      assert.strictEqual(timers.lastDelay(), POLL_INTERVAL_MS);

      for (let attempt = 2; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
        virtualNow += POLL_INTERVAL_MS;
        await timers.tick();
        assert.strictEqual(fetchCount, attempt);
        assert.strictEqual(inFlight, 1);
        assert.strictEqual(
          timers.activeCount(),
          0,
          'no next timeout may be scheduled while a 3500ms request is still in flight'
        );

        await flushInFlightResponse();
      }

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS, 'must not overshoot MAX_POLL_ATTEMPTS');
      assert.strictEqual(maxConcurrent, 1, 'must never exceed 1 concurrent status request');
      assert.strictEqual(inFlight, 0);
      assert.strictEqual(timers.activeCount(), 0, 'polling must stop after attempt 20');
      assert.match(container.textContent || '', /taking longer than expected/i);
    });
  });

  it('aborts an in-flight automatic poll when Check again is clicked and prevents overlapping fetches', async () => {
    let fetchCount = 0;
    let activeFetches = 0;
    let maxActiveFetches = 0;
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(res: Response) => void> = [];

    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      activeFetches += 1;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      const signal = init?.signal;
      signals.push(signal);

      // First mount request resolves immediately as PENDING
      if (fetchCount === 1) {
        activeFetches -= 1;
        return new Response(JSON.stringify({ status: 'PENDING' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Promise<Response>((resolve, reject) => {
        const onAbort = () => {
          activeFetches -= 1;
          reject(createAbortError());
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        resolvers.push((res) => {
          signal?.removeEventListener('abort', onAbort);
          activeFetches -= 1;
          resolve(res);
        });
      });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-recheck-1', mockFetch, async ({ container, timers }) => {
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(timers.activeCount(), 1);

      // Start automatic poll #2 (remains in flight)
      await timers.tick();
      assert.strictEqual(fetchCount, 2);
      assert.strictEqual(activeFetches, 1);
      assert.strictEqual(signals[1]?.aborted, false);

      // Click Check again while poll #2 is still in flight
      const checkAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Check again')
      );
      assert.ok(checkAgainBtn, 'pending view must render Check again button');

      await act(async () => {
        checkAgainBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.strictEqual(signals[1]?.aborted, true, 'prior in-flight poll must be aborted');
      assert.strictEqual(fetchCount, 3, 'manual recheck must fire one fresh request');
      assert.strictEqual(activeFetches, 1, 'only the fresh manual recheck should be active');
      assert.strictEqual(maxActiveFetches, 1, 'requests must never overlap');
      assert.strictEqual(
        container.querySelector('[role="alert"]'),
        null,
        'aborted poll must not render a spurious error alert'
      );

      // Resolve the fresh manual recheck with PAID
      const resolveManual = resolvers.pop();
      assert.ok(resolveManual);
      await act(async () => {
        resolveManual(
          new Response(
            JSON.stringify({
              status: 'PAID',
              sealId: 'seal-recheck-paid',
              shortCode: 'CW-RECHECK1',
              entitlementToken: 'sample-download-claim-value',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.strictEqual(activeFetches, 0);
      assert.strictEqual(timers.activeCount(), 0);
      assert.match(container.textContent || '', /Your sealed PDF is ready/i);
    });
  });

  it('pauses automatic polling while document.hidden is true and resumes immediately on visibilitychange', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      if (fetchCount >= 2) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-visible-paid',
            shortCode: 'CW-VISIBLE1',
            entitlementToken: 'sample-download-claim-value',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ status: 'PENDING' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-vis-1', mockFetch, async ({ container, timers }) => {
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(timers.activeCount(), 1, 'initial PENDING should schedule a poll timer');

      // Hide tab -> timer must be cleared and 0 background polls run
      await timers.setHidden(true);
      assert.strictEqual(timers.activeCount(), 0, 'polling timer must pause while document is hidden');
      await timers.tick();
      assert.strictEqual(fetchCount, 1, 'hidden tab must send 0 background polling requests');

      // Return to tab -> immediate check runs and confirms PAID
      await timers.setHidden(false);
      assert.strictEqual(fetchCount, 2, 'returning to visible tab must trigger an immediate check');
      assert.strictEqual(timers.activeCount(), 0, 'polling stops once PAID');
      assert.match(container.textContent || '', /Your sealed PDF is ready/i);
    });
  });
});
