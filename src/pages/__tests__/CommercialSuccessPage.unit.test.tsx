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
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialSuccessPage.tsx.
 *
 * KEY ELEMENTS:
 *   - Deterministic interval driver over JSDOM window.setInterval / clearInterval
 *   - Mock fetch for /api/commercial/orders/:reference/status
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialSuccessPage
 *
 * DATA FLOW:
 *   Input: /commercial/success?session_id=... and mocked status responses
 *   Output: assertions on fetch count, active intervals, and rendered recovery controls
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added unit tests for purchased tier display, contextual /app/map?erf= link,
 *     guest /sign-up state handoff, signed-in buyer view, and one-click R251 Tier 2 upgrade flow.
 *   - 2026-12-26: Created unit test suite for CommercialSuccessPage bounded polling and terminal statuses.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  CommercialSuccessPage,
  MAX_POLL_ATTEMPTS,
  POLL_INTERVAL_MS,
} from '@/pages/CommercialSuccessPage';
import { AuthContext } from '@/contexts/AuthContext';

interface IntervalHarness {
  activeCount: () => number;
  lastDelay: () => number | null;
  tick: () => Promise<void>;
}

interface HarnessOptions {
  user?: { uid: string; email?: string | null } | null;
  onRedirect?: (url: string) => void;
}

const SignUpProbe: React.FC = () => {
  const location = useLocation();
  const state = (location.state as { from?: string } | null) || null;
  return React.createElement(
    'div',
    { 'data-testid': 'signup-probe', 'data-from': state?.from || '' },
    `SignUp target: ${state?.from || 'none'}`
  );
};

async function withSuccessPageDom(
  initialEntry: string,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement; intervals: IntervalHarness }) => Promise<void>,
  options: HarnessOptions = {}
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
  const activeIntervals = new Map<number, () => void>();

  (dom.window as unknown as Record<string, unknown>).setInterval = (
    cb: () => void,
    delay?: number
  ) => {
    const id = nextId++;
    recordedDelay = delay ?? null;
    activeIntervals.set(id, cb);
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).clearInterval = (id: number) => {
    activeIntervals.delete(id);
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const intervals: IntervalHarness = {
    activeCount: () => activeIntervals.size,
    lastDelay: () => recordedDelay,
    tick: async () => {
      const callbacks = Array.from(activeIntervals.values());
      for (const cb of callbacks) {
        await act(async () => {
          cb();
          await Promise.resolve();
        });
      }
    },
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: options.user ?? null } as never },
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/commercial/success',
                element: React.createElement(CommercialSuccessPage, {
                  onRedirect: options.onRedirect,
                }),
              }),
              React.createElement(Route, {
                path: '/sign-up',
                element: React.createElement(SignUpProbe),
              })
            )
          )
        )
      );
      await Promise.resolve();
    });

    await fn({ dom, container, intervals });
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

    await withSuccessPageDom('/commercial/success?session_id=order-ref-101', mockFetch, async ({ container, intervals }) => {
      assert.strictEqual(fetchCount, 1, 'initial mount must check order status once');
      assert.strictEqual(intervals.activeCount(), 1, 'pending status must schedule polling interval');
      assert.strictEqual(intervals.lastDelay(), POLL_INTERVAL_MS);

      // Drive remaining attempts up to the 20-attempt cap
      for (let i = 1; i < MAX_POLL_ATTEMPTS; i += 1) {
        await intervals.tick();
      }

      assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS, 'polling must run up to MAX_POLL_ATTEMPTS');
      assert.strictEqual(
        intervals.activeCount(),
        0,
        'polling interval must stop automatically once MAX_POLL_ATTEMPTS is reached'
      );

      // Verify delayed-confirmation UI and recovery links (with orderRef forwarded)
      assert.match(container.textContent || '', /taking longer than expected/i);
      const recoveryLink = container.querySelector(
        'a[href="/support/report-recovery?orderRef=order-ref-101"]'
      );
      const supportLink = container.querySelector('a[href="/support"]');
      const checkAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Check again')
      );
      assert.ok(recoveryLink, 'timed-out view must link to /support/report-recovery with orderRef');
      assert.ok(supportLink, 'timed-out view must link to /support');
      assert.ok(checkAgainBtn, 'timed-out view must render a manual Check again button');

      // Manual Check again resolves to ready when order becomes PAID
      shouldReturnPaid = true;
      await act(async () => {
        checkAgainBtn.click();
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

    await withSuccessPageDom('/commercial/success?session_id=order-failed-1', mockFetch, async ({ container, intervals }) => {
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(intervals.activeCount(), 0, 'FAILED status must not start polling');

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'FAILED status must render an error alert');
      assert.match(alertEl.textContent || '', /could not be completed/i);
      assert.ok(
        container.querySelector('a[href="/support/report-recovery?orderRef=order-failed-1"]'),
        'error state must include Report Recovery link with orderRef'
      );
      assert.ok(
        container.querySelector('a[href="/support"]'),
        'error state must include Support link'
      );
    });
  });

  it('renders Tier 1 label, contextual map return link, guest /sign-up state handoff, and R251 Tier 2 upgrade card', async () => {
    const orderRef = 'pf_ord_0123456789abcdef0123456789abcdef';
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier1-1029',
          shortCode: 'CW-TIER1029',
          entitlementToken: 'claim-tier1-download-value',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom(`/commercial/success?session_id=${orderRef}`, mockFetch, async ({ container }) => {
      const text = container.textContent || '';
      assert.match(text, /Tier 1 \(R199\)/);
      assert.match(text, /Tier 1 — Official Property & Valuation Fact Pack/);
      assert.match(text, /R251/);

      const mapLink = container.querySelector('a[href="/app/map?erf=1029"]');
      assert.ok(mapLink, 'must link back to /app/map?erf=1029');

      const signUpLink = container.querySelector('a[href="/sign-up"]') as HTMLAnchorElement | null;
      assert.ok(signUpLink, 'guest buyer must see a /sign-up link');

      const upgradeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upgrade to Tier 2 for R251')
      );
      assert.ok(upgradeBtn, 'eligible Tier 1 buyer must see R251 upgrade button');

      // Clicking /sign-up preserves router state { from: '/app/map?erf=1029' }
      await act(async () => {
        signUpLink.click();
        await Promise.resolve();
      });
      const probe = container.querySelector('[data-testid="signup-probe"]');
      assert.ok(probe, 'navigating to /sign-up should mount SignUp route');
      assert.strictEqual(probe.getAttribute('data-from'), '/app/map?erf=1029');
    });
  });

  it('submits verified one-click Tier 2 upgrade payload and redirects to checkoutUrl', async () => {
    const orderRef = 'pf_ord_abcdef0123456789abcdef0123456789';
    let capturedCheckoutBody: Record<string, unknown> | null = null;
    let redirectedTo = '';

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/orders/')) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-tier1-upgrade',
            shortCode: 'CW-UPGRADE1',
            entitlementToken: 'claim-upgrade-entitlement',
            erfNumber: '1029',
            suburb: 'Sea Point',
            profile: 'TIER_1_FACTUAL',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/checkout/snapshot')) {
        capturedCheckoutBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'pf_ord_99999999999999999999999999999999',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?amount=251',
            amountZar: 251,
            isUpgrade: true,
            profile: 'TIER_2_FEASIBILITY',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
    }) as typeof fetch;

    await withSuccessPageDom(
      `/commercial/success?session_id=${orderRef}`,
      mockFetch,
      async ({ container }) => {
        const upgradeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Upgrade to Tier 2 for R251')
        );
        assert.ok(upgradeBtn, 'upgrade button must be present');

        await act(async () => {
          upgradeBtn.click();
          await Promise.resolve();
        });

        assert.ok(capturedCheckoutBody, 'upgrade click must POST to /api/commercial/checkout/snapshot');
        assert.strictEqual(capturedCheckoutBody.profile, 'TIER_2_FEASIBILITY');
        assert.strictEqual(capturedCheckoutBody.erfNumber, '1029');
        assert.strictEqual(capturedCheckoutBody.suburb, 'Sea Point');
        assert.strictEqual(capturedCheckoutBody.priorOrderReference, orderRef);
        assert.strictEqual(capturedCheckoutBody.priorEntitlementToken, 'claim-upgrade-entitlement');
        assert.strictEqual(capturedCheckoutBody.returnUrl, 'http://localhost/commercial/success');
        assert.match(
          String(capturedCheckoutBody.cancelUrl),
          /^http:\/\/localhost\/commercial\/cancel\?.*erfNumber=1029.*suburb=Sea\+Point.*profile=TIER_2_FEASIBILITY/
        );
        assert.strictEqual(redirectedTo, 'https://sandbox.payfast.co.za/eng/process?amount=251');
      },
      {
        onRedirect: (url) => {
          redirectedTo = url;
        },
      }
    );
  });

  it('shows inline error alert if one-click Tier 2 upgrade request fails', async () => {
    const orderRef = 'pf_ord_1234567890abcdef1234567890abcdef';
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/orders/')) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-tier1-err',
            shortCode: 'CW-ERR00001',
            entitlementToken: 'claim-upgrade-err',
            erfNumber: '1029',
            suburb: 'Sea Point',
            profile: 'TIER_1_FACTUAL',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ error: 'Prior entitlement token has expired.', code: 'PRIOR_TOKEN_EXPIRED' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await withSuccessPageDom(`/commercial/success?session_id=${orderRef}`, mockFetch, async ({ container }) => {
      const upgradeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upgrade to Tier 2 for R251')
      );
      assert.ok(upgradeBtn);

      await act(async () => {
        upgradeBtn.click();
        await Promise.resolve();
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'failed upgrade must render an inline error alert');
      assert.match(alertEl.textContent || '', /Prior entitlement token has expired/i);
    });
  });

  it('displays Tier 2 label, hides upgrade card on Tier 2 order, and hides /sign-up for signed-in buyer', async () => {
    const orderRef = 'pf_ord_fedcba9876543210fedcba9876543210';
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier2-2048',
          shortCode: 'CW-TIER2048',
          entitlementToken: 'claim-tier2-download-value',
          erfNumber: '2048',
          suburb: 'Claremont',
          profile: 'TIER_2_FEASIBILITY',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom(
      `/commercial/success?session_id=${orderRef}`,
      mockFetch,
      async ({ container }) => {
        const text = container.textContent || '';
        assert.match(text, /Tier 2 \(R450\)/);
        assert.match(text, /Tier 2 — PermitWise Development Feasibility & Sealed Report/);
        assert.doesNotMatch(text, /Upgrade to Tier 2/);
        assert.ok(
          container.querySelector('a[href="/app/map?erf=2048"]'),
          'Tier 2 buyer must see contextual /app/map?erf=2048 link'
        );
        assert.strictEqual(
          container.querySelector('a[href="/sign-up"]'),
          null,
          'signed-in buyer must not see /sign-up prompt'
        );
      },
      { user: { uid: 'user-signed-in-1', email: 'planner@example.co.za' } }
    );
  });
});
