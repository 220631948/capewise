/**
 * ============================================================
 * FILE: src/pages/__tests__/CommercialCheckoutReturnPages.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialCancelPage (profile preservation from query
 *   params into summary card and retry modal) and CommercialSuccessPage
 *   (immediate halt on FAILED/CANCELLED with retry link and 20-attempt
 *   polling cap with delayed-confirmation recovery links).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { ORDER_STATUS_MAX_POLL_ATTEMPTS } from '@/shared/commercialCheckoutContract';

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

async function withReturnPageDom(
  initialEntry: string,
  routePath: string,
  componentLoader: () => Promise<React.ComponentType>,
  fetchMock: FetchMock,
  run: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    flushInterval: () => Promise<void>;
    intervalCount: () => number;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const activeIntervals = new Map<number, () => void>();
  let nextTimerId = 1;

  const globalsToRestore: Array<[string, unknown]> = [];
  const setGlobal = (key: string, value: unknown) => {
    globalsToRestore.push([key, (globalThis as Record<string, unknown>)[key]]);
    (globalThis as Record<string, unknown>)[key] = value;
  };

  (dom.window as unknown as Record<string, unknown>).setInterval = (fn: () => void) => {
    const id = nextTimerId++;
    activeIntervals.set(id, fn);
    return id;
  };
  (dom.window as unknown as Record<string, unknown>).clearInterval = (id: number) => {
    activeIntervals.delete(id);
  };

  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('EventTarget', dom.window.EventTarget);
  setGlobal('Event', dom.window.Event);
  setGlobal('CustomEvent', dom.window.CustomEvent);
  setGlobal('NodeFilter', dom.window.NodeFilter);
  setGlobal('Node', dom.window.Node);
  setGlobal('Element', dom.window.Element);
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('HTMLFormElement', dom.window.HTMLFormElement);
  setGlobal('SVGElement', dom.window.SVGElement);
  setGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setGlobal('MutationObserver', dom.window.MutationObserver);
  setGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  setGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setGlobal('fetch', fetchMock);

  const { createRoot } = await import('react-dom/client');
  const PageComponent = await componentLoader();
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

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
              path: routePath,
              element: React.createElement(PageComponent),
            })
          )
        )
      );
    });

    await run({
      dom,
      container,
      flushInterval: async () => {
        const callbacks = Array.from(activeIntervals.values());
        for (const cb of callbacks) {
          await act(async () => {
            cb();
          });
        }
      },
      intervalCount: () => activeIntervals.size,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, prev] of globalsToRestore.reverse()) {
      (globalThis as Record<string, unknown>)[key] = prev;
    }
    dom.window.close();
  }
}

describe('CommercialCancelPage', () => {
  it('preserves TIER_2_FEASIBILITY in the summary card and passes it to the retry modal', async () => {
    await withReturnPageDom(
      '/commercial/cancel?erfNumber=55443&suburb=Claremont&profile=TIER_2_FEASIBILITY',
      '/commercial/cancel',
      async () => (await import('@/pages/CommercialCancelPage')).CommercialCancelPage,
      async () => new Response('{}', { status: 200 }),
      async ({ dom, container }) => {
        const text = container.textContent || '';
        assert.match(text, /Erf 55443/);
        assert.match(text, /Claremont/);
        assert.match(text, /Tier 2 \(R450\)/);

        const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry checkout')
        );
        assert.ok(retryBtn, 'Retry checkout button must render');

        await act(async () => {
          retryBtn.click();
        });
        // Flush lazy import of CommercialSnapshotCheckoutModal
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        const tier2Card = (
          Array.from(dom.window.document.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[]
        ).find((b) => b.textContent?.includes('Tier 2 — PermitWise'));
        assert.ok(tier2Card, 'Retry modal must open with tier selector');
        assert.equal(
          tier2Card.getAttribute('aria-pressed'),
          'true',
          'TIER_2_FEASIBILITY must remain selected when retrying from /commercial/cancel'
        );
      }
    );
  });
});

describe('CommercialSuccessPage', () => {
  it('immediately stops polling on FAILED status and renders retry link carrying erfNumber, suburb, and profile', async () => {
    let fetchCount = 0;
    await withReturnPageDom(
      '/commercial/success?session_id=pf_ord_0123456789abcdef0123456789abcdef',
      '/commercial/success',
      async () => (await import('@/pages/CommercialSuccessPage')).CommercialSuccessPage,
      async () => {
        fetchCount += 1;
        return new Response(
          JSON.stringify({
            status: 'FAILED',
            erfNumber: '55443',
            suburb: 'Claremont',
            profile: 'TIER_2_FEASIBILITY',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      async ({ container, intervalCount }) => {
        assert.equal(fetchCount, 1);
        assert.equal(intervalCount(), 0, 'Polling must stop immediately on terminal FAILED status');

        const text = container.textContent || '';
        assert.match(text, /no dossier was issued/i);

        const retryLink = Array.from(container.querySelectorAll('a')).find((a) =>
          a.textContent?.includes('Retry checkout')
        );
        assert.ok(retryLink, 'Retry checkout link must render');
        const href = retryLink.getAttribute('href') || '';
        const parsed = new URL(href, 'http://localhost');
        assert.equal(parsed.pathname, '/commercial/cancel');
        assert.equal(parsed.searchParams.get('erfNumber'), '55443');
        assert.equal(parsed.searchParams.get('suburb'), 'Claremont');
        assert.equal(parsed.searchParams.get('profile'), 'TIER_2_FEASIBILITY');

        const supportLink = container.querySelector('a[href="/support"]');
        assert.ok(supportLink, '/support link must render on terminal FAILED state');
      }
    );
  });

  it('immediately stops polling on CANCELLED status and renders retry and support links', async () => {
    await withReturnPageDom(
      '/commercial/success?session_id=pf_ord_fedcba9876543210fedcba9876543210',
      '/commercial/success',
      async () => (await import('@/pages/CommercialSuccessPage')).CommercialSuccessPage,
      async () =>
        new Response(
          JSON.stringify({
            status: 'CANCELLED',
            erfNumber: '1029',
            suburb: 'Camps Bay',
            profile: 'TIER_1_FACTUAL',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      async ({ container, intervalCount }) => {
        assert.equal(intervalCount(), 0, 'Polling must stop immediately on terminal CANCELLED status');
        assert.match(container.textContent || '', /payment was cancelled/i);
        assert.ok(container.querySelector('a[href^="/commercial/cancel"]'));
        assert.ok(container.querySelector('a[href="/support"]'));
      }
    );
  });

  it('caps PENDING polling at 20 attempts (60s) and renders Check again, /support/report-recovery, and /support', async () => {
    let fetchCount = 0;
    await withReturnPageDom(
      '/commercial/success?session_id=pf_ord_11112222333344445555666677778888',
      '/commercial/success',
      async () => (await import('@/pages/CommercialSuccessPage')).CommercialSuccessPage,
      async () => {
        fetchCount += 1;
        return new Response(JSON.stringify({ status: 'PENDING' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async ({ container, flushInterval, intervalCount }) => {
        assert.equal(fetchCount, 1);
        assert.equal(intervalCount(), 1, 'Polling interval should be active while PENDING');

        // Advance through remaining attempts up to ORDER_STATUS_MAX_POLL_ATTEMPTS (20)
        for (let i = 1; i < ORDER_STATUS_MAX_POLL_ATTEMPTS; i++) {
          await flushInterval();
        }

        assert.equal(fetchCount, ORDER_STATUS_MAX_POLL_ATTEMPTS);
        assert.equal(intervalCount(), 0, 'Polling must stop after 20 attempts');

        const text = container.textContent || '';
        assert.match(text, /taking longer than expected/i);
        assert.ok(
          Array.from(container.querySelectorAll('button')).some((b) =>
            b.textContent?.includes('Check again')
          ),
          'Check again button must render on timeout'
        );
        assert.ok(
          container.querySelector('a[href="/support/report-recovery"]'),
          '/support/report-recovery link must render on timeout'
        );
        assert.ok(
          container.querySelector('a[href="/support"]'),
          '/support link must render on timeout'
        );
      }
    );
  });
});
