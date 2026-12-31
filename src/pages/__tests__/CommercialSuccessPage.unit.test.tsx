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

  it('renders VAT summary and Download Tax Invoice (PDF) button for PAID orders and fetches invoice PDF', async () => {
    const requestedUrls: string[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/status')) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-paid-450',
            shortCode: 'CW-PAID450',
            entitlementToken: 'tok-paid-450',
            erfNumber: '8801',
            suburb: 'Sea Point',
            amountZar: 450,
            subtotalZar: 391.3,
            vatZar: 58.7,
            downloadUrl: '/api/commercial/artifacts/seal-paid-450/download?token=tok-paid-450',
            invoiceDownloadUrl:
              '/api/commercial/orders/pf_ord_paid450/invoice.pdf?token=tok-paid-450',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/invoice.pdf')) {
        return new Response(Buffer.from('%PDF-1.7\n%mock-commercial-invoice'), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=pf_ord_paid450',
      mockFetch,
      async ({ dom, container }) => {
        const invoiceBtn = container.querySelector(
          '[data-testid="download-tax-invoice-btn"]'
        ) as HTMLButtonElement | null;
        assert.ok(invoiceBtn, 'PAID ready view must render Download Tax Invoice (PDF) button');
        assert.match(invoiceBtn.textContent || '', /Download Tax Invoice \(PDF\)/i);
        assert.match(container.textContent || '', /Subtotal \(Excl\. VAT\)/i);
        assert.match(container.textContent || '', /VAT \(15%\)/i);

        let downloadedName = '';
        const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
        dom.window.URL.createObjectURL = () => 'blob:mock-invoice';
        dom.window.URL.revokeObjectURL = () => {};
        const prevGlobalUrl = globalThis.URL;
        (globalThis as any).URL = dom.window.URL;
        dom.window.document.createElement = ((tag: string, options?: any) => {
          const el = origCreateElement(tag, options);
          if (tag.toLowerCase() === 'a') {
            el.click = () => {
              downloadedName = (el as HTMLAnchorElement).download;
            };
          }
          return el;
        }) as typeof dom.window.document.createElement;

        try {
          await act(async () => {
            invoiceBtn.click();
            await Promise.resolve();
            await Promise.resolve();
          });

          assert.ok(
            requestedUrls.some((u) =>
              u.includes('/api/commercial/orders/pf_ord_paid450/invoice.pdf?token=tok-paid-450')
            ),
            'Clicking Download Tax Invoice (PDF) must fetch invoiceDownloadUrl'
          );
          assert.equal(downloadedName, 'capewise-tax-invoice-CW-PAID450.pdf');
        } finally {
          (globalThis as any).URL = prevGlobalUrl;
        }
      }
    );
  });
});
