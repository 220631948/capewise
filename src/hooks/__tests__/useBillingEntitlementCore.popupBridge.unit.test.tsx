/**
 * ============================================================
 * FILE: src/hooks/__tests__/useBillingEntitlementCore.popupBridge.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useBillingEntitlementCore popup return bridge,
 *   same-origin postMessage validation, immediate same-tab fallback
 *   for blocked popups and mobile viewports, mock auto-completion
 *   preservation, and same-tab return polling.
 *
 * RESPONSIBILITIES:
 *   - Verify desktop popup checkout passes /billing/return returnUrl/cancelUrl
 *   - Verify verified same-origin postMessage triggers immediate checkStatus and resolves true
 *   - Verify untrusted event.origin postMessage events are ignored
 *   - Verify window.open returning null falls back immediately to same-tab navigation without stalling
 *   - Verify mobile viewport falls back immediately to same-tab checkout with current URL return params
 *   - Verify mock checkout auto-completion remains intact
 *   - Verify same-tab ?billing_return=success triggers bounded entitlement polling on mount
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/useBillingEntitlementCore.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM harness with deterministic interval driver and mocked window.open / fetch
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useBillingEntitlementCore, @/utils/billingPopupBridge, @/lib/firebase
 *
 * DATA FLOW:
 *   Input: Simulated desktop/mobile viewports, fetch responses, popup/postMessage events
 *   Output: Assertions on checkout payload URLs, navigation fallback, and entitlement resolution
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created popup bridge and same-tab fallback test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { auth } from '@/lib/firebase';
import {
  useBillingEntitlementCore,
  type BillingEntitlementState,
} from '@/hooks/useBillingEntitlementCore';
import {
  BILLING_RETURN_MESSAGE_TYPE,
  BILLING_RETURN_PATH,
} from '@/utils/billingPopupBridge';

interface TestHarness {
  dom: JSDOM;
  getState: () => BillingEntitlementState;
  navigatedUrls: string[];
  activeIntervalCount: () => number;
  tickIntervals: () => Promise<void>;
}

async function withEntitlementHookDom(
  options: {
    url?: string;
    innerWidth?: number;
    userAgent?: string;
    fetchImpl: typeof fetch;
    windowOpenImpl?: (...args: unknown[]) => Window | null;
  },
  fn: (harness: TestHarness) => Promise<void>
): Promise<void> {
  await auth.authStateReady();
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: options.url ?? 'https://capewise.co.za/app/map?erf=1042',
  });

  if (options.innerWidth !== undefined) {
    Object.defineProperty(dom.window, 'innerWidth', {
      value: options.innerWidth,
      configurable: true,
    });
  }
  if (options.userAgent !== undefined) {
    Object.defineProperty(dom.window.navigator, 'userAgent', {
      value: options.userAgent,
      configurable: true,
    });
  }
  if (options.windowOpenImpl) {
    (dom.window as unknown as Record<string, unknown>).open = options.windowOpenImpl;
  }

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevFetch = g.fetch;
  const prevUser = auth.currentUser;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
  const prevSetInterval = g.setInterval;
  const prevClearInterval = g.clearInterval;

  let nextTimerId = 1;
  const intervals = new Map<number, () => void>();
  const mockSetInterval = (cb: () => void) => {
    const id = nextTimerId++;
    intervals.set(id, cb);
    return id as unknown as ReturnType<typeof setInterval>;
  };
  const mockClearInterval = (id: ReturnType<typeof setInterval>) => {
    intervals.delete(id as unknown as number);
  };

  g.setInterval = mockSetInterval;
  g.clearInterval = mockClearInterval;
  (dom.window as unknown as Record<string, unknown>).setInterval = mockSetInterval;
  (dom.window as unknown as Record<string, unknown>).clearInterval = mockClearInterval;
  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = options.fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  (auth as unknown as { currentUser: unknown }).currentUser = {
    uid: 'buyer-1',
    getIdToken: async () => 'mock-token',
  };

  const navigatedUrls: string[] = [];
  let latestState!: BillingEntitlementState;

  function Probe() {
    latestState = useBillingEntitlementCore({
      requestKey: 'sg26-1042::TIER_1_FACTUAL',
      hasRequiredKeys: true,
      statusQuery: 'sg26=sg26-1042&profile=TIER_1_FACTUAL',
      buildCheckoutPayload: ({ returnUrl, cancelUrl }) => ({
        sg26: 'sg26-1042',
        profile: 'TIER_1_FACTUAL',
        returnUrl,
        cancelUrl,
      }),
      buildMockCompletePayload: ({ sessionId, amountZar }) => ({
        sessionId,
        amountZar,
      }),
      popupName: 'payfast_checkout',
      unauthenticatedError: 'Sign in required',
      logTag: 'testHook',
      navigateToUrl: (url) => {
        navigatedUrls.push(url);
      },
    });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);

  try {
    await act(async () => {
      root.render(React.createElement(Probe));
      await Promise.resolve();
      await Promise.resolve();
    });

    await fn({
      dom,
      getState: () => latestState,
      navigatedUrls,
      activeIntervalCount: () => intervals.size,
      tickIntervals: async () => {
        for (const cb of Array.from(intervals.values())) {
          await act(async () => {
            await cb();
            await Promise.resolve();
          });
        }
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.setInterval = prevSetInterval;
    g.clearInterval = prevClearInterval;
    g.fetch = prevFetch;
    (auth as unknown as { currentUser: unknown }).currentUser = prevUser;
    g.window = prevWindow;
    g.document = prevDocument;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('useBillingEntitlementCore popup return bridge & same-tab fallback', () => {
  it('passes /billing/return URLs for desktop popup checkout, rejects untrusted origins, and settles on same-origin postMessage', async () => {
    let checkoutBody: Record<string, string> | null = null;
    let entitledNow = false;
    let popupClosed = false;

    const mockPopup = {
      get closed() {
        return popupClosed;
      },
      close: () => {
        popupClosed = true;
      },
    } as unknown as Window;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        checkoutBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'sess-live-1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?m_payment_id=1',
            amountZar: 199,
            isMock: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/entitlements/status')) {
        return new Response(
          JSON.stringify(
            entitledNow
              ? { entitled: true, token: 'ent-tok-1', expiresAt: '2099-01-01T00:00:00Z' }
              : { entitled: false }
          ),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withEntitlementHookDom(
      {
        innerWidth: 1280,
        fetchImpl: mockFetch,
        windowOpenImpl: () => mockPopup,
      },
      async ({ dom, getState, activeIntervalCount }) => {
        let checkoutPromise!: Promise<boolean>;
        await act(async () => {
          checkoutPromise = getState().startCheckout();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.ok(checkoutBody, 'checkout session request must be sent');
        const returnUrl = new URL(checkoutBody!.returnUrl);
        const cancelUrl = new URL(checkoutBody!.cancelUrl);
        assert.equal(returnUrl.pathname, BILLING_RETURN_PATH);
        assert.equal(returnUrl.searchParams.get('status'), 'success');
        assert.equal(cancelUrl.pathname, BILLING_RETURN_PATH);
        assert.equal(cancelUrl.searchParams.get('status'), 'cancelled');
        assert.equal(activeIntervalCount(), 1, 'backup polling interval must be active');

        // Untrusted origin message must be ignored
        entitledNow = true;
        await act(async () => {
          dom.window.dispatchEvent(
            new dom.window.MessageEvent('message', {
              origin: 'https://evil.example',
              data: { type: BILLING_RETURN_MESSAGE_TYPE, status: 'success' },
            })
          );
          await Promise.resolve();
        });
        assert.equal(getState().isEntitled, false, 'untrusted origin message must not trigger entitlement');

        // Verified same-origin message triggers immediate status check and closes popup
        await act(async () => {
          dom.window.dispatchEvent(
            new dom.window.MessageEvent('message', {
              origin: 'https://capewise.co.za',
              data: {
                type: BILLING_RETURN_MESSAGE_TYPE,
                status: 'success',
                requestKey: 'sg26-1042::TIER_1_FACTUAL',
              },
            })
          );
          await Promise.resolve();
          await Promise.resolve();
        });

        const result = await checkoutPromise;
        assert.equal(result, true);
        assert.equal(getState().isEntitled, true);
        assert.equal(popupClosed, true, 'popup should be closed on completion');
        assert.equal(activeIntervalCount(), 0, 'backup polling must stop after completion');
      }
    );
  });

  it('falls back immediately to same-tab redirect when window.open returns null (no 60s stall)', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-blocked-1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?blocked=1',
            amountZar: 199,
            isMock: false,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ entitled: false }), { status: 200 });
    };

    await withEntitlementHookDom(
      {
        innerWidth: 1280,
        fetchImpl: mockFetch,
        windowOpenImpl: () => null,
      },
      async ({ getState, navigatedUrls, activeIntervalCount }) => {
        let result!: boolean;
        await act(async () => {
          result = await getState().startCheckout();
        });

        assert.equal(result, false);
        assert.deepEqual(navigatedUrls, ['https://sandbox.payfast.co.za/eng/process?blocked=1']);
        assert.equal(activeIntervalCount(), 0, 'blocked popup must NOT start 60s polling interval');
        assert.equal(getState().isCheckingOut, false);
      }
    );
  });

  it('uses current page URL with return params and redirects same-tab on mobile viewports without calling window.open', async () => {
    let checkoutBody: Record<string, string> | null = null;
    let windowOpenCalled = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        checkoutBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'sess-mobile-1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?mobile=1',
            amountZar: 199,
            isMock: false,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ entitled: false }), { status: 200 });
    };

    await withEntitlementHookDom(
      {
        url: 'https://capewise.co.za/app/map?erf=1042',
        innerWidth: 390,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
        fetchImpl: mockFetch,
        windowOpenImpl: () => {
          windowOpenCalled = true;
          return null;
        },
      },
      async ({ getState, navigatedUrls, activeIntervalCount }) => {
        await act(async () => {
          await getState().startCheckout();
        });

        assert.equal(windowOpenCalled, false, 'mobile checkout must skip window.open');
        assert.ok(checkoutBody);
        assert.equal(checkoutBody!.returnUrl, 'https://capewise.co.za/app/map?erf=1042&billing_return=success');
        assert.equal(checkoutBody!.cancelUrl, 'https://capewise.co.za/app/map?erf=1042&billing_return=cancelled');
        assert.deepEqual(navigatedUrls, ['https://sandbox.payfast.co.za/eng/process?mobile=1']);
        assert.equal(activeIntervalCount(), 0);
      }
    );
  });

  it('preserves mock checkout auto-completion without opening a popup or redirecting', async () => {
    let mockCompleteCalled = false;
    let windowOpenCalled = false;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/billing/create-checkout-session')) {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-mock-1',
            checkoutUrl: 'https://mock.local/pay',
            amountZar: 199,
            isMock: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/mock-complete')) {
        mockCompleteCalled = true;
        return new Response(JSON.stringify({ entitlementToken: 'mock-ent-token' }), { status: 200 });
      }
      return new Response(JSON.stringify({ entitled: false }), { status: 200 });
    };

    await withEntitlementHookDom(
      {
        innerWidth: 1280,
        fetchImpl: mockFetch,
        windowOpenImpl: () => {
          windowOpenCalled = true;
          return null;
        },
      },
      async ({ getState, navigatedUrls }) => {
        let result!: boolean;
        await act(async () => {
          result = await getState().startCheckout();
        });

        assert.equal(result, true);
        assert.equal(mockCompleteCalled, true);
        assert.equal(windowOpenCalled, false);
        assert.deepEqual(navigatedUrls, []);
        assert.equal(getState().isEntitled, true);
        assert.equal(getState().entitlementToken, 'mock-ent-token');
      }
    );
  });

  it('resumes bounded entitlement polling when returning to the same tab with ?billing_return=success', async () => {
    let statusCalls = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/billing/entitlements/status')) {
        statusCalls += 1;
        return new Response(
          JSON.stringify(
            statusCalls >= 2
              ? { entitled: true, token: 'same-tab-token', expiresAt: '2099-01-01T00:00:00Z' }
              : { entitled: false }
          ),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withEntitlementHookDom(
      {
        url: 'https://capewise.co.za/app/map?erf=1042&billing_return=success',
        innerWidth: 390,
        fetchImpl: mockFetch,
      },
      async ({ getState, activeIntervalCount, tickIntervals }) => {
        assert.equal(statusCalls, 1);
        assert.equal(getState().isEntitled, false);
        assert.equal(activeIntervalCount(), 1, 'same-tab return must start bounded polling');

        await tickIntervals();

        assert.equal(statusCalls, 2);
        assert.equal(getState().isEntitled, true);
        assert.equal(getState().entitlementToken, 'same-tab-token');
        assert.equal(activeIntervalCount(), 0, 'polling must stop once entitled');
      }
    );
  });
});
