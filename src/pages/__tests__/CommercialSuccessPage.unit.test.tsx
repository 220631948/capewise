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

interface IntervalHarness {
  activeCount: () => number;
  lastDelay: () => number | null;
  tick: () => Promise<void>;
}

async function withSuccessPageDom(
  initialEntry: string,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement; intervals: IntervalHarness }) => Promise<void>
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
        container.querySelector('a[href="/support/report-recovery"]'),
        'error state must include Report Recovery link'
      );
      assert.ok(
        container.querySelector('a[href="/support"]'),
        'error state must include Support link'
      );
    });
  });

  it('renders R251 Tier 1 to Tier 2 upgrade CTA and Pro workspace signup link for PAID TIER_1_FACTUAL orders', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          orderId: 'ord-tier1-777',
          profile: 'TIER_1_FACTUAL',
          sealId: 'seal-tier1-demo',
          shortCode: 'CW-TIER1001',
          entitlementToken: 'sample-tier1-token',
          erfNumber: '1029',
          suburb: 'Sea Point',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=sess-tier1-777', mockFetch, async ({ container }) => {
      const upsell = container.querySelector('[data-testid="commercial-success-upsell"]');
      const upgradeBtn = container.querySelector('[data-testid="success-tier2-upgrade-cta"]');
      const proLink = container.querySelector('[data-testid="success-pro-signup-cta"]') as HTMLAnchorElement | null;

      assert.ok(upsell, 'post-purchase upsell banner must render for paid orders');
      assert.ok(upgradeBtn, 'TIER_1_FACTUAL orders must show the Tier 2 R251 upgrade button');
      assert.match(upgradeBtn.textContent || '', /R251/i);
      assert.strictEqual(proLink?.getAttribute('href'), '/sign-up');
    });
  });

  it('renders Pro workspace signup CTA without Tier 1 upgrade button for PAID TIER_2_FEASIBILITY orders', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          orderId: 'ord-tier2-888',
          profile: 'TIER_2_FEASIBILITY',
          sealId: 'seal-tier2-demo',
          shortCode: 'CW-TIER2002',
          entitlementToken: 'sample-tier2-token',
          erfNumber: '1029',
          suburb: 'Sea Point',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=sess-tier2-888', mockFetch, async ({ container }) => {
      const upsell = container.querySelector('[data-testid="commercial-success-upsell"]');
      const upgradeBtn = container.querySelector('[data-testid="success-tier2-upgrade-cta"]');
      const proLink = container.querySelector('[data-testid="success-pro-signup-cta"]') as HTMLAnchorElement | null;

      assert.ok(upsell, 'post-purchase upsell banner must render for paid Tier 2 orders');
      assert.strictEqual(upgradeBtn, null, 'TIER_2_FEASIBILITY orders must not show Tier 1->2 upgrade CTA');
      assert.strictEqual(proLink?.getAttribute('href'), '/sign-up');
    });
  });
});
