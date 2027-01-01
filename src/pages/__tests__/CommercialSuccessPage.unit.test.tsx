/**
 * ============================================================
 * FILE: src/pages/__tests__/CommercialSuccessPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSuccessPage verifying status-matched header
 *   chrome and document titles, bounded post-payment polling (20-attempt cap),
 *   delayed-confirmation recovery UI, terminal FAILED/CANCELLED checkout retry
 *   flows, transient lookup/download errors, and empty-query visits.
 *
 * RESPONSIBILITIES:
 *   - Verify status-matched badges, h1 headings, breadcrumbs, and document.title across statuses
 *   - Verify PENDING order stops automatic polling after MAX_POLL_ATTEMPTS (20)
 *   - Verify timed-out state renders Check again, /support/report-recovery, and /support links
 *   - Verify clicking Check again triggers a fresh status check and transitions to confirmed on PAID
 *   - Verify FAILED and CANCELLED stop polling, render Retry checkout (opening modal without re-polling),
 *     parcel-preserving Return to Map, and Contact Support
 *   - Verify transient 500 lookup errors and PDF download errors keep Try again and Report Recovery
 *   - Verify empty-query visits render No Active Order header and dossier recovery fallback
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/CommercialSuccessPage.tsx.
 *
 * KEY ELEMENTS:
 *   - Deterministic interval driver over JSDOM window.setInterval / clearInterval
 *   - Mock fetch for /api/commercial/orders/:reference/status and artifact downloads
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/CommercialSuccessPage
 *
 * DATA FLOW:
 *   Input: /commercial/success URLs and mocked status/download responses
 *   Output: assertions on fetch count, active intervals, header metadata, and recovery controls
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Expanded tests for status-driven headers/breadcrumbs/titles across pending,
 *     timed_out, PAID, FAILED, CANCELLED, transient 500 errors, empty-query visits, checkout
 *     retry modal, and post-entitlement download failures.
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
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    body: HTMLElement;
    intervals: IntervalHarness;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const keys = [
    'window',
    'document',
    'fetch',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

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
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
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

    await fn({ dom, container, body: dom.window.document.body, intervals });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

function getHeaderState(dom: JSDOM, container: HTMLElement) {
  const breadcrumb = container.querySelector('nav[aria-label="Breadcrumb"]')?.textContent || '';
  const header = container.querySelector('header');
  const h1 = header?.querySelector('h1')?.textContent?.trim() || '';
  const headerText = header?.textContent || '';
  return {
    title: dom.window.document.title,
    breadcrumb,
    h1,
    headerText,
  };
}

describe('CommercialSuccessPage', () => {
  it('drives header chrome and document title across pending, timed_out, and PAID states with bounded polling', async () => {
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

    await withSuccessPageDom(
      '/commercial/success?session_id=order-ref-101',
      mockFetch,
      async ({ dom, container, intervals }) => {
        assert.strictEqual(fetchCount, 1, 'initial mount must check order status once');
        assert.strictEqual(intervals.activeCount(), 1, 'pending status must schedule polling interval');
        assert.strictEqual(intervals.lastDelay(), POLL_INTERVAL_MS);

        // Pending header chrome must not claim confirmation
        const pendingHeader = getHeaderState(dom, container);
        assert.strictEqual(pendingHeader.title, 'Confirming payment — CapeWise GIS');
        assert.match(pendingHeader.breadcrumb, /Confirming Payment/);
        assert.match(pendingHeader.headerText, /Payment Pending/);
        assert.strictEqual(pendingHeader.h1, 'Confirming your payment');
        assert.doesNotMatch(pendingHeader.headerText, /Order Confirmation|Thank you for your purchase/);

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

        // Timed-out header chrome and recovery links
        const timedOutHeader = getHeaderState(dom, container);
        assert.strictEqual(timedOutHeader.title, 'Payment confirmation delayed — CapeWise GIS');
        assert.match(timedOutHeader.breadcrumb, /Confirmation Delayed/);
        assert.match(timedOutHeader.headerText, /Confirmation Delayed/);
        assert.strictEqual(timedOutHeader.h1, 'Payment confirmation delayed');
        assert.doesNotMatch(timedOutHeader.headerText, /Order Confirmation/);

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

        // Manual Check again resolves to confirmed PAID state
        shouldReturnPaid = true;
        await act(async () => {
          checkAgainBtn.click();
          await Promise.resolve();
        });

        assert.strictEqual(fetchCount, MAX_POLL_ATTEMPTS + 1);
        const paidHeader = getHeaderState(dom, container);
        assert.strictEqual(paidHeader.title, 'Payment complete — CapeWise GIS');
        assert.match(paidHeader.breadcrumb, /Payment Complete/);
        assert.match(paidHeader.headerText, /Order Confirmation/);
        assert.strictEqual(paidHeader.h1, 'Thank you for your purchase');
        assert.match(container.textContent || '', /Your sealed PDF is ready/i);
        assert.ok(
          container.querySelector('a[href="/verify/seal-12345678-demo"]'),
          'confirmed view must keep public seal verification link'
        );
      }
    );
  });

  it('renders Payment Failed header and opens checkout retry modal with order metadata on FAILED without re-polling', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          status: 'FAILED',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_2_FEASIBILITY',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-failed-1',
      mockFetch,
      async ({ dom, container, body, intervals }) => {
        assert.strictEqual(fetchCount, 1);
        assert.strictEqual(intervals.activeCount(), 0, 'FAILED status must not start polling');

        const header = getHeaderState(dom, container);
        assert.strictEqual(header.title, 'Payment unsuccessful — CapeWise GIS');
        assert.match(header.breadcrumb, /Payment Failed/);
        assert.match(header.headerText, /Payment Failed/);
        assert.strictEqual(header.h1, 'Your payment could not be completed');
        assert.doesNotMatch(header.headerText, /Order Confirmation|Thank you for your purchase/);

        const alertEl = container.querySelector('[role="alert"]');
        assert.ok(alertEl, 'FAILED status must render an alert');
        assert.match(alertEl.textContent || '', /could not be completed/i);
        assert.match(alertEl.textContent || '', /Erf 1029/);
        assert.match(alertEl.textContent || '', /Sea Point/);
        assert.match(alertEl.textContent || '', /Tier 2 \(R450\)/);

        const retryCheckoutBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        const tryAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Try again')
        );
        const returnToMapLink = container.querySelector('a[href="/app/map?erf=1029"]');
        const supportLink = container.querySelector('a[href="/support"]');
        const recoveryLink = container.querySelector('a[href^="/support/report-recovery"]');

        assert.ok(retryCheckoutBtn, 'FAILED status must render a Retry checkout button');
        assert.strictEqual(tryAgainBtn, undefined, 'FAILED status must not render Try again re-poll button');
        assert.strictEqual(recoveryLink, null, 'FAILED status must not render Report Recovery link');
        assert.ok(returnToMapLink, 'FAILED status must preserve erfNumber on Return to Map link');
        assert.ok(supportLink, 'FAILED status must render Contact Support link');

        // Clicking Retry checkout opens the modal with Tier 2 preselected and does not re-poll
        await act(async () => {
          retryCheckoutBtn.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
        });

        assert.strictEqual(fetchCount, 1, 'clicking Retry checkout must not re-poll the failed order');
        const tier2Button = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Tier 2')
        );
        assert.ok(tier2Button, 'Tier 2 selector button must render inside retry checkout modal');
        assert.strictEqual(
          tier2Button.getAttribute('aria-pressed'),
          'true',
          'Tier 2 from failed order metadata must be preselected in retry modal'
        );
      }
    );
  });

  it('renders Payment Cancelled header and falls back cleanly when CANCELLED omits parcel metadata', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ status: 'CANCELLED' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-cancelled-1',
      mockFetch,
      async ({ dom, container, body, intervals }) => {
        assert.strictEqual(fetchCount, 1);
        assert.strictEqual(intervals.activeCount(), 0, 'CANCELLED status must not start polling');

        const header = getHeaderState(dom, container);
        assert.strictEqual(header.title, 'Payment cancelled — CapeWise GIS');
        assert.match(header.breadcrumb, /Payment Cancelled/);
        assert.match(header.headerText, /Payment Cancelled/);
        assert.strictEqual(header.h1, 'Your payment was cancelled');
        assert.doesNotMatch(header.headerText, /Order Confirmation|Thank you for your purchase/);

        const retryCheckoutBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        const returnToMapLink = container.querySelector('a[href="/app/map"]');
        const supportLink = container.querySelector('a[href="/support"]');

        assert.ok(retryCheckoutBtn, 'CANCELLED status must render Retry checkout button');
        assert.ok(returnToMapLink, 'CANCELLED status without erfNumber must fall back to /app/map');
        assert.ok(supportLink, 'CANCELLED status must render Contact Support link');

        await act(async () => {
          retryCheckoutBtn.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
        });

        assert.strictEqual(fetchCount, 1, 'clicking Retry checkout must not re-poll the cancelled order');
        const tier1Button = Array.from(body.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Tier 1')
        );
        assert.ok(tier1Button, 'Retry checkout modal must open with Tier 1 default when profile is omitted');
        assert.strictEqual(tier1Button.getAttribute('aria-pressed'), 'true');
      }
    );
  });

  it('keeps Try again, Report Recovery, and Contact Support on transient 500 lookup errors', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ error: 'Upstream database unavailable' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=order-500-err',
      mockFetch,
      async ({ dom, container, intervals }) => {
        assert.strictEqual(fetchCount, 1);
        assert.strictEqual(intervals.activeCount(), 0);

        const header = getHeaderState(dom, container);
        assert.strictEqual(header.title, 'Unable to verify order — CapeWise GIS');
        assert.match(header.breadcrumb, /Verification Issue/);
        assert.match(header.headerText, /Verification Unavailable/);
        assert.strictEqual(header.h1, 'Unable to verify payment status');
        assert.doesNotMatch(header.headerText, /Order Confirmation/);

        const tryAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Try again')
        );
        const retryCheckoutBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        assert.ok(tryAgainBtn, 'transient error must render Try again button');
        assert.strictEqual(retryCheckoutBtn, undefined, 'transient error must not render Retry checkout');
        assert.ok(
          container.querySelector('a[href="/support/report-recovery?orderRef=order-500-err"]'),
          'transient error must include Report Recovery link with orderRef'
        );
        assert.ok(container.querySelector('a[href="/support"]'), 'transient error must include Support link');

        await act(async () => {
          tryAgainBtn.click();
          await Promise.resolve();
        });
        assert.strictEqual(fetchCount, 2, 'Try again on transient lookup error must re-poll order status');
      }
    );
  });

  it('renders No Active Order header and recovery fallback on empty-query visits', async () => {
    let fetchCount = 0;

    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ status: 'PENDING' }), { status: 200 });
    }) as typeof fetch;

    await withSuccessPageDom('/commercial/success', mockFetch, async ({ dom, container, intervals }) => {
      assert.strictEqual(fetchCount, 0, 'empty-query visit must not call order status API');
      assert.strictEqual(intervals.activeCount(), 0);

      const header = getHeaderState(dom, container);
      assert.strictEqual(header.title, 'Order status — CapeWise GIS');
      assert.match(header.breadcrumb, /Order Status/);
      assert.match(header.headerText, /No Active Order/);
      assert.strictEqual(header.h1, 'No order reference found');
      assert.doesNotMatch(header.headerText, /Order Confirmation|Thank you for your purchase/);

      assert.match(container.textContent || '', /Need to access a previously purchased dossier\?/i);
      assert.ok(container.querySelector('a[href="/support/report-recovery"]'));
      assert.ok(container.querySelector('a[href="/app/map"]'));
    });
  });

  it('shows R251 Upgrade to Tier 2 button for TIER_1_FACTUAL orders and hides it for TIER_2_FEASIBILITY orders', async () => {
    const tier1Fetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier1-demo',
          shortCode: 'CW-TIER1001',
          entitlementToken: 'sample-download-claim-value',
          erfNumber: '1029',
          suburb: 'Sea Point',
          sg26: 'C01600070000102900000',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-t1-1', tier1Fetch, async ({ container }) => {
      const upgradeBtn = container.querySelector('[data-testid="success-upgrade-tier2-button"]');
      assert.ok(upgradeBtn, 'TIER_1_FACTUAL order must render Upgrade to Tier 2 button');
      assert.match(upgradeBtn.textContent || '', /Upgrade to Tier 2 \(R251\)/);
    });

    const tier2Fetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'PAID',
          sealId: 'seal-tier2-demo',
          shortCode: 'CW-TIER2001',
          entitlementToken: 'sample-download-claim-value',
          erfNumber: '1029',
          suburb: 'Sea Point',
          sg26: 'C01600070000102900000',
          profile: 'TIER_2_FEASIBILITY',
          amountZar: 450,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withSuccessPageDom('/commercial/success?session_id=order-t2-1', tier2Fetch, async ({ container }) => {
      const upgradeBtn = container.querySelector('[data-testid="success-upgrade-tier2-button"]');
      assert.strictEqual(
        upgradeBtn,
        null,
        'TIER_2_FEASIBILITY order must hide Upgrade to Tier 2 button'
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
        (globalThis as unknown as { URL: typeof dom.window.URL }).URL = dom.window.URL;
        dom.window.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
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
          (globalThis as unknown as { URL: typeof prevGlobalUrl }).URL = prevGlobalUrl;
        }
      }
    );
  });

  it('preserves download retry and expired-token recovery when PDF download fails after entitlement loads', async () => {
    let downloadAttempts = 0;
    let returnExpired = false;

    const mockFetch = (async () => {
      downloadAttempts += 1;
      if (returnExpired) {
        return new Response(
          JSON.stringify({ code: 'TOKEN_EXPIRED', error: 'Download token expired' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Temporary storage error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?token=tok-123&sealId=seal-abc12345',
      mockFetch,
      async ({ dom, container }) => {
        const confirmedHeader = getHeaderState(dom, container);
        assert.strictEqual(confirmedHeader.title, 'Payment complete — CapeWise GIS');
        assert.match(confirmedHeader.headerText, /Order Confirmation/);

        const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download Sealed PDF Dossier')
        );
        assert.ok(downloadBtn, 'Download button must render for direct entitlement');

        await act(async () => {
          downloadBtn.click();
          await Promise.resolve();
        });

        assert.strictEqual(downloadAttempts, 1);
        const errorHeader = getHeaderState(dom, container);
        assert.strictEqual(errorHeader.title, 'Download unavailable — CapeWise GIS');
        assert.match(errorHeader.headerText, /Download Unavailable/);
        assert.doesNotMatch(errorHeader.headerText, /Payment Failed/);

        const tryAgainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Try again')
        );
        assert.ok(tryAgainBtn, 'transient download error must keep Try again button');

        returnExpired = true;
        await act(async () => {
          tryAgainBtn.click();
          await Promise.resolve();
        });

        assert.strictEqual(downloadAttempts, 2);
        assert.ok(
          container.querySelector(
            'a[href="/support/report-recovery?sealId=seal-abc12345&reason=TOKEN_EXPIRED"]'
          ),
          'expired download token must route to Report Recovery with sealId and reason=TOKEN_EXPIRED'
        );
      }
    );
  });

  it('delivers 3D Massing DXF with coordinate mode selection, persists entitlement to sessionStorage, and renders clean CAD Preview return link', async () => {
    const requestedUrls: string[] = [];
    let dxfAttempt = 0;

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/commercial/orders/pf_ord_dxf199/status')) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-dxf-199',
            shortCode: 'CW-DXF199',
            entitlementToken: 'signed-sitepack-grant-199',
            erfNumber: '1029',
            suburb: 'Retreat',
            sg26: 'C01600070000102900000',
            profile: 'TIER_1_FACTUAL',
            amountZar: 199,
            subtotalZar: 173.04,
            vatZar: 25.96,
            downloadUrl: '/api/commercial/artifacts/seal-dxf-199/download?token=signed-sitepack-grant-199',
            massingDownloadUrl:
              '/api/commercial/artifacts/seal-dxf-199/massing.dxf?token=signed-sitepack-grant-199',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/massing.dxf')) {
        dxfAttempt += 1;
        if (dxfAttempt === 1) {
          return new Response(
            JSON.stringify({
              code: 'COCT_CADASTRE_UNAVAILABLE',
              error: 'City of Cape Town cadastre lookup is temporarily unavailable.',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n', {
          status: 200,
          headers: { 'Content-Type': 'application/dxf; charset=utf-8' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withSuccessPageDom(
      '/commercial/success?session_id=pf_ord_dxf199',
      mockFetch,
      async ({ dom, container }) => {
        // Seed checkout context as if user came from /cad-preview
        dom.window.sessionStorage.setItem(
          'capewise:sitepack:checkout-context:v1',
          JSON.stringify({
            originPath: '/cad-preview',
            erfNumber: '1029',
            suburb: 'Retreat',
            sg26: 'C01600070000102900000',
            zoningCode: 'GR4',
            coordinateMode: 'georeferenced_lo19',
            buyerEmail: 'architect@studio.co.za',
            savedAt: Date.now(),
          })
        );

        const dxfBtn = container.querySelector(
          '[data-testid="download-3d-massing-dxf-btn"]'
        ) as HTMLButtonElement | null;
        assert.ok(dxfBtn, 'Download 3D Massing DXF button must render on PAID card');

        // Verify sessionStorage persisted the verified entitlement
        const rawStored = dom.window.sessionStorage.getItem('capewise:sitepack:entitlements:v1');
        assert.ok(rawStored, 'Verified entitlement must be persisted to sessionStorage');
        assert.ok(rawStored.includes('signed-sitepack-grant-199'));
        assert.ok(rawStored.includes('C01600070000102900000'));

        // Switch coordinate mode to Lo19
        const lo19Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Lo19 (EPSG:2048)')
        );
        assert.ok(lo19Btn, 'Lo19 coordinate mode button must render');
        await act(async () => {
          lo19Btn.click();
        });

        // Verify Return to CAD Preview link has parcel params and NO secrets
        const returnLink = container.querySelector(
          '[data-testid="return-to-cad-preview-link"]'
        ) as HTMLAnchorElement | null;
        assert.ok(returnLink, 'Return to CAD Preview link must render');
        const href = returnLink.getAttribute('href') || '';
        assert.match(href, /^\/cad-preview\?/);
        assert.ok(href.includes('erf=1029'));
        assert.ok(href.includes('sg26=C01600070000102900000'));
        assert.ok(href.includes('mode=georeferenced_lo19'));
        assert.ok(!href.includes('signed-sitepack-grant-199'), 'URL must never contain entitlementToken');
        assert.ok(!href.includes('architect@studio.co.za'), 'URL must never contain buyerEmail');

        // First click hits 503 -> shows retry button while PDF button stays visible
        await act(async () => {
          dxfBtn.click();
          await Promise.resolve();
          await Promise.resolve();
        });
        assert.ok(
          container.textContent?.includes('temporarily unavailable'),
          '503 error message must display inline'
        );
        const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry 3D DXF download')
        );
        assert.ok(retryBtn, 'Retry 3D DXF download button must render on 503');
        assert.ok(
          container.textContent?.includes('Download Sealed PDF Dossier'),
          'PDF download button must remain available during 3D DXF failure'
        );

        // Retry succeeds -> downloads .dxf file
        let downloadedName = '';
        const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
        dom.window.URL.createObjectURL = () => 'blob:mock-dxf';
        dom.window.URL.revokeObjectURL = () => {};
        const prevGlobalUrl = globalThis.URL;
        (globalThis as unknown as { URL: typeof dom.window.URL }).URL = dom.window.URL;
        dom.window.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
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
            retryBtn.click();
            await Promise.resolve();
            await Promise.resolve();
          });
          assert.equal(downloadedName, 'capewise-erf-1029-massing.dxf');
          assert.ok(
            requestedUrls.some(
              (u) => u.includes('/massing.dxf') && u.includes('coordinateMode=georeferenced_lo19')
            ),
            '3D DXF request must include selected coordinateMode'
          );
          assert.ok(container.textContent?.includes('4-layer 3D Massing DXF downloaded.'));
        } finally {
          (globalThis as unknown as { URL: typeof prevGlobalUrl }).URL = prevGlobalUrl;
        }
      }
    );
  });
});
