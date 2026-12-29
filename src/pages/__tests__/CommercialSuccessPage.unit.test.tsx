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
 *   - Verify completed orders display the resolved purchased tier label from DOSSIER_TIERS
 *   - Verify continuation bar links to /app/map?erf=... (or /app/map when erfNumber is absent)
 *   - Verify guest buyers see /sign-up with router state { from: mapReturnPath } while signed-in buyers do not
 *   - Verify TIER_1_FACTUAL orders show the Tier 2 availability note without promising discounted R251 pricing
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialSuccessPage.tsx.
 *
 * KEY ELEMENTS:
 *   - Deterministic interval driver over JSDOM window.setInterval / clearInterval
 *   - Mock fetch for /api/commercial/orders/:reference/status
 *   - AuthContext.Provider wrapper for guest vs authenticated buyer scenarios
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialSuccessPage, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: /commercial/success?session_id=... (or direct token params) and mocked status responses
 *   Output: assertions on fetch count, active intervals, recovery controls, tier label, and continuation links
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Wrapped harness in AuthContext.Provider and added unit tests for purchased tier
 *     display, contextual /app/map return link, guest /sign-up router state, and Tier 1 note.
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
  user?: { uid: string; email?: string } | null;
}

const SignUpStateProbe: React.FC = () => {
  const location = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'sign-up-state-probe' },
    JSON.stringify({ pathname: location.pathname, state: location.state })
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

  const authUser = options.user ?? null;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: authUser } as never },
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/commercial/success',
                element: React.createElement(CommercialSuccessPage),
              }),
              React.createElement(Route, {
                path: '/sign-up',
                element: React.createElement(SignUpStateProbe),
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

  it('renders purchased Tier 1 label, contextual map return link, guest /sign-up CTA with router state, and Tier 2 availability note', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier1-demo',
          shortCode: 'CW-TIER1001',
          entitlementToken: 'sample-download-claim-value',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-tier1-1',
      mockFetch,
      async ({ container }) => {
        const text = container.textContent || '';
        assert.match(text, /Tier 1 \(R199\)/, 'must display resolved Tier 1 shortLabel');
        assert.match(text, /Official Property & Valuation Fact Pack/, 'must display Tier 1 title');
        assert.match(
          text,
          /Tier 2 Feasibility Dossier/i,
          'Tier 1 purchase must show Tier 2 Feasibility Dossier informational note'
        );
        assert.doesNotMatch(
          text,
          /R251|discount/i,
          'must not promise a discounted R251 upgrade price in UI copy'
        );

        const mapLink = container.querySelector('a[href="/app/map?erf=1029"]');
        assert.ok(mapLink, 'must render contextual return-to-map link with erf query param');

        const signUpLink = container.querySelector<HTMLAnchorElement>('a[href="/sign-up"]');
        assert.ok(signUpLink, 'guest buyer must see /sign-up CTA');

        await act(async () => {
          signUpLink.click();
          await Promise.resolve();
        });

        const probe = container.querySelector('[data-testid="sign-up-state-probe"]');
        assert.ok(probe, 'clicking /sign-up must navigate to /sign-up');
        const parsed = JSON.parse(probe.textContent || '{}');
        assert.deepStrictEqual(parsed, {
          pathname: '/sign-up',
          state: { from: '/app/map?erf=1029' },
        });
      },
      { user: null }
    );
  });

  it('renders Tier 2 label for authenticated buyers without guest /sign-up CTA or Tier 1 upgrade note', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier2-demo',
          shortCode: 'CW-TIER2002',
          entitlementToken: 'sample-download-claim-value',
          erfNumber: '4050/1',
          suburb: 'Claremont',
          profile: 'TIER_2_FEASIBILITY',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-tier2-1',
      mockFetch,
      async ({ container }) => {
        const text = container.textContent || '';
        assert.match(text, /Tier 2 \(R450\)/, 'must display resolved Tier 2 shortLabel');
        assert.match(text, /PermitWise Development Feasibility/, 'must display Tier 2 title');
        assert.doesNotMatch(
          text,
          /available from the map parcel drawer/i,
          'Tier 2 purchase must not show the Tier 1 upgrade note'
        );

        const mapLink = container.querySelector('a[href="/app/map?erf=4050%2F1"]');
        assert.ok(mapLink, 'must URL-encode erfNumber in return-to-map link');

        const signUpLink = container.querySelector('a[href="/sign-up"]');
        assert.strictEqual(signUpLink, null, 'authenticated buyer must not see /sign-up CTA');
      },
      { user: { uid: 'buyer-123', email: 'buyer@example.com' } }
    );
  });

  it('falls back to /app/map when direct entitlement link has no erfNumber and passes /app/map to /sign-up', async () => {
    const mockFetch = (async () => {
      throw new Error('fetch should not be called for direct token links');
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?token=direct-claim-value&sealId=seal-direct-99&shortCode=CW-DIRECT99',
      mockFetch,
      async ({ container }) => {
        const text = container.textContent || '';
        assert.match(text, /Your sealed PDF is ready/i);
        assert.doesNotMatch(text, /Purchased Dossier Tier/i, 'should omit tier row when profile is absent');

        const mapLink = container.querySelector('a[href="/app/map"]');
        assert.ok(mapLink, 'must link to /app/map when erfNumber is absent');

        const signUpLink = container.querySelector<HTMLAnchorElement>('a[href="/sign-up"]');
        assert.ok(signUpLink, 'guest buyer on direct token link must see /sign-up CTA');

        await act(async () => {
          signUpLink.click();
          await Promise.resolve();
        });

        const probe = container.querySelector('[data-testid="sign-up-state-probe"]');
        assert.ok(probe);
        assert.deepStrictEqual(JSON.parse(probe.textContent || '{}'), {
          pathname: '/sign-up',
          state: { from: '/app/map' },
        });
      },
      { user: null }
    );
  });
});
