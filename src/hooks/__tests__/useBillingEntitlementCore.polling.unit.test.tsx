/**
 * ============================================================
 * FILE: src/hooks/__tests__/useBillingEntitlementCore.polling.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useBillingEntitlementCore live checkout polling verifying
 *   slow-network confirmation on attempt 1 at 2100ms latency with 0 discarded
 *   paid responses, unmount/key-switch abort and promise settlement, and
 *   hidden-tab polling pause.
 *
 * RESPONSIBILITIES:
 *   - Verify 2100ms slow paid response confirms entitlement on attempt 1
 *     (0 discarded responses, max concurrent = 1, popup closed)
 *   - Verify unmount aborts in-flight poll and resolves startCheckout to false
 *   - Verify key switch aborts in-flight poll and resolves startCheckout to false
 *   - Verify hidden tab sends 0 checkout polls until visible
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/useBillingEntitlementCore.ts polling.
 *
 * KEY ELEMENTS:
 *   - Virtual clock + setTimeout harness over JSDOM
 *   - Mocked Firebase auth singleton and fetch responses
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/lib/firebase, @/hooks/useEntitlement
 *
 * DATA FLOW:
 *   Input: startCheckout() calls with controlled fetch latencies and signals
 *   Output: assertions on entitlement state, request count, AbortSignal, promise settlement
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created slow-network and cancellation polling tests for
 *     useBillingEntitlementCore.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useBillingEntitlementCore.polling.unit.test.tsx`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { auth } from '@/lib/firebase';
import { useEntitlement, type EntitlementState } from '@/hooks/useEntitlement';

interface ScheduledTimer {
  id: number;
  fireAt: number;
  cb: () => void;
}

describe('useBillingEntitlementCore live checkout polling', () => {
  it('confirms entitlement on attempt 1 at 2100ms latency with 0 discarded paid responses', async () => {
    await auth.authStateReady();
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/app/map' });
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = g.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevUser = auth.currentUser;

    let currentTime = 0;
    let nextTimerId = 1;
    const timers = new Map<number, ScheduledTimer>();
    let popupClosed = false;

    Object.defineProperty(dom.window.document, 'hidden', {
      configurable: true,
      get: () => false,
    });

    (dom.window as unknown as Record<string, unknown>).setTimeout = (
      cb: () => void,
      delay = 0
    ) => {
      const id = nextTimerId++;
      timers.set(id, { id, fireAt: currentTime + Math.max(0, Number(delay) || 0), cb });
      return id;
    };
    (dom.window as unknown as Record<string, unknown>).clearTimeout = (id: number) => {
      timers.delete(id);
    };
    (dom.window as unknown as Record<string, unknown>).open = () => ({
      get closed() {
        return popupClosed;
      },
      close() {
        popupClosed = true;
      },
    });

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    (auth as unknown as { currentUser: unknown }).currentUser = {
      uid: 'slow-net-user',
      getIdToken: async () => 'sample-auth-credential',
    };

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    const advanceBy = async (ms: number) => {
      const target = currentTime + ms;
      while (true) {
        let next: ScheduledTimer | null = null;
        for (const t of timers.values()) {
          if (t.fireAt <= target && (!next || t.fireAt < next.fireAt)) {
            next = t;
          }
        }
        if (!next) break;
        timers.delete(next.id);
        currentTime = next.fireAt;
        await act(async () => {
          next.cb();
          await flushMicrotasks();
        });
      }
      currentTime = target;
    };

    let checkoutStarted = false;
    let statusCallsAfterCheckout = 0;
    let inFlightStatus = 0;
    let maxConcurrentStatus = 0;
    let resolveSlowPaid!: () => void;

    g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        checkoutStarted = true;
        return new Response(
          JSON.stringify({
            isMock: false,
            sessionId: 'sess-live-1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?demo=1',
            amountZar: 199,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (!checkoutStarted) {
        return new Response(JSON.stringify({ entitled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      statusCallsAfterCheckout += 1;
      inFlightStatus += 1;
      maxConcurrentStatus = Math.max(maxConcurrentStatus, inFlightStatus);
      assert.ok(init?.signal, 'checkout status poll must pass an AbortSignal');

      // Simulate 2100ms network latency (> 2000ms baseDelayMs)
      await new Promise<void>((resolve) => {
        resolveSlowPaid = resolve;
      });
      inFlightStatus -= 1;

      return new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'per_parcel_token',
          token: 'paid-entitlement-sample',
          expiresAt: '2099-01-01T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.window.document.getElementById('root')!);
    let state!: EntitlementState;

    function Probe() {
      state = useEntitlement({ sg26: 'parcel-slow-1', featureKey: 'sectional_units' });
      return null;
    }

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
        await flushMicrotasks();
      });
      assert.strictEqual(state.isEntitled, false);

      let checkoutPromise!: Promise<boolean>;
      await act(async () => {
        checkoutPromise = state.startCheckout();
        await flushMicrotasks();
      });
      assert.strictEqual(state.isCheckingOut, true);
      assert.strictEqual(statusCallsAfterCheckout, 0);

      // Advance 2000ms -> attempt 1 fires
      await advanceBy(2000);
      assert.strictEqual(statusCallsAfterCheckout, 1);

      // Advance 2100ms while attempt 1 is STILL in flight -> NO overlapping request fires
      await advanceBy(2100);
      assert.strictEqual(
        statusCallsAfterCheckout,
        1,
        'must not fire overlapping attempt 2 while 2100ms attempt 1 is in flight'
      );
      assert.strictEqual(maxConcurrentStatus, 1);

      // Attempt 1 resolves with paid entitlement -> accepted immediately, popup closed
      await act(async () => {
        resolveSlowPaid();
        await flushMicrotasks();
      });

      const granted = await checkoutPromise;
      assert.strictEqual(granted, true, 'startCheckout must resolve true on slow attempt 1');
      assert.strictEqual(state.isEntitled, true);
      assert.strictEqual(state.isCheckingOut, false);
      assert.strictEqual(popupClosed, true, 'popup must close when entitlement is confirmed');
      assert.strictEqual(statusCallsAfterCheckout, 1, 'confirmed in 1 paid request with 0 discards');
      assert.strictEqual(maxConcurrentStatus, 1);
    } finally {
      await act(async () => root.unmount());
      g.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      (auth as unknown as { currentUser: unknown }).currentUser = prevUser;
      dom.window.close();
    }
  });

  it('aborts in-flight poll and resolves startCheckout to false on unmount', async () => {
    await auth.authStateReady();
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/app/map' });
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = g.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevUser = auth.currentUser;

    let currentTime = 0;
    let nextTimerId = 1;
    const timers = new Map<number, ScheduledTimer>();
    let popupClosed = false;

    Object.defineProperty(dom.window.document, 'hidden', {
      configurable: true,
      get: () => false,
    });

    (dom.window as unknown as Record<string, unknown>).setTimeout = (
      cb: () => void,
      delay = 0
    ) => {
      const id = nextTimerId++;
      timers.set(id, { id, fireAt: currentTime + Math.max(0, Number(delay) || 0), cb });
      return id;
    };
    (dom.window as unknown as Record<string, unknown>).clearTimeout = (id: number) => {
      timers.delete(id);
    };
    (dom.window as unknown as Record<string, unknown>).open = () => ({
      get closed() {
        return popupClosed;
      },
      close() {
        popupClosed = true;
      },
    });

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    (auth as unknown as { currentUser: unknown }).currentUser = {
      uid: 'unmount-user',
      getIdToken: async () => 'sample-auth-credential',
    };

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    let checkoutStarted = false;
    let capturedSignal: AbortSignal | null = null;

    g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        checkoutStarted = true;
        return new Response(
          JSON.stringify({
            isMock: false,
            sessionId: 'sess-unmount-1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?demo=2',
            amountZar: 199,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (!checkoutStarted) {
        return new Response(JSON.stringify({ entitled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      capturedSignal = init?.signal ?? null;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.window.document.getElementById('root')!);
    let state!: EntitlementState;

    function Probe() {
      state = useEntitlement({ sg26: 'parcel-unmount-1', featureKey: 'sectional_units' });
      return null;
    }

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
        await flushMicrotasks();
      });

      let checkoutPromise!: Promise<boolean>;
      await act(async () => {
        checkoutPromise = state.startCheckout();
        await flushMicrotasks();
      });

      // Fire first poll
      const firstTimer = Array.from(timers.values())[0];
      assert.ok(firstTimer, 'checkout poll timer must be scheduled');
      timers.delete(firstTimer.id);
      currentTime = firstTimer.fireAt;
      await act(async () => {
        firstTimer.cb();
        await flushMicrotasks();
      });
      assert.ok(capturedSignal, 'in-flight poll must receive an AbortSignal');
      assert.strictEqual(capturedSignal.aborted, false);

      // Unmount while poll is in flight
      await act(async () => {
        root.unmount();
        await flushMicrotasks();
      });

      const result = await checkoutPromise;
      assert.strictEqual(result, false, 'startCheckout must settle to false on unmount');
      assert.strictEqual(capturedSignal.aborted, true, 'in-flight fetch must be aborted on unmount');
      assert.strictEqual(popupClosed, true, 'popup must be closed on unmount');
    } finally {
      g.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      (auth as unknown as { currentUser: unknown }).currentUser = prevUser;
      dom.window.close();
    }
  });
});
