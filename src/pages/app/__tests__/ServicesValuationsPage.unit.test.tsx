/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ServicesValuationsPage.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM integration tests for ServicesValuationsPage verifying
 *   honest outage feedback, partial-outage warnings, healthy empty states,
 *   and working 44px Retry controls across ValuationBandsPanel and
 *   BuildingPlanApprovalsTrendPanel.
 *
 * RESPONSIBILITIES:
 *   - Verify total HTTP 502 outage renders error cards and Retry buttons on both panels
 *   - Verify error headings avoid internal jargon (ArcGIS, FeatureServer, HTTP status codes)
 *   - Verify partial building-plan trend outage shows available data, failed years, and working Retry
 *   - Verify healthy HTTP 200 empty/zero responses render empty/zero states without an error card
 *   - Verify clicking Retry re-fetches and replaces error cards with chart data on recovery
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite executed by `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - ServicesValuationsPage, ValuationBandsPanel, BuildingPlanApprovalsTrendPanel
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/app/ServicesValuationsPage
 *
 * DATA FLOW:
 *   Input: Mocked globalThis.fetch responses + DOM click events on Retry buttons
 *   Output: Verified rendered error cards, partial warnings, empty states, and recovered charts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to cover outage, partial outage, healthy empty, and Retry recovery.
 *   - 2026-12-31: Merged upstream CSS loader hook, partial-outage Retry recovery assertion,
 *     and healthy zero-approvals notice check.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

interface DomHarness {
  doc: Document;
  mountPage: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  flush: () => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost:3000/app/services/valuations',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    PointerEvent: g.PointerEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
    apiBaseUrl: process.env.VITE_API_BASE_URL,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  g.ResizeObserver = MockResizeObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  process.env.VITE_API_BASE_URL = 'http://localhost:3000';

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes } = await import('react-router');
  const { ServicesValuationsPage } = await import('@/pages/app/ServicesValuationsPage');

  let root: ReturnType<typeof createRoot> | null = null;

  const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  };

  const harness: DomHarness = {
    doc: dom.window.document,
    mountPage: async () => {
      const container = dom.window.document.getElementById('app')!;
      root = createRoot(container);
      await React.act(async () => {
        root!.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/services/valuations'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/services/valuations',
                element: React.createElement(ServicesValuationsPage),
              }),
            ),
          ),
        );
      });
      await flush();
    },
    click: async (el) => {
      assert.ok(el, 'Expected clickable element to exist');
      await React.act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await flush();
    },
    flush,
    unmount: async () => {
      if (root) {
        await React.act(async () => {
          root!.unmount();
        });
        root = null;
      }
    },
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.SVGElement = prev.SVGElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.DocumentFragment = prev.DocumentFragment;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.EventTarget = prev.EventTarget;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.PointerEvent = prev.PointerEvent;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    globalThis.fetch = prev.fetch;
    if (prev.apiBaseUrl === undefined) {
      delete process.env.VITE_API_BASE_URL;
    } else {
      process.env.VITE_API_BASE_URL = prev.apiBaseUrl;
    }
    dom.window.close();
  }
}

function getRetryButtons(doc: Document): HTMLButtonElement[] {
  return Array.from(doc.querySelectorAll('button')).filter(
    (btn) => btn.textContent?.trim() === 'Retry',
  );
}

describe('ServicesValuationsPage outage, partial outage, empty, and retry states', () => {
  it('renders error cards and 44px Retry buttons on total HTTP 502 outage instead of false empty states', async () => {
    await withDom(async (h) => {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Bad Gateway' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      await h.mountPage();

      const text = h.doc.body.textContent ?? '';
      assert.match(text, /Municipal valuation data is temporarily unavailable/);
      assert.match(text, /Building-plan approval data is temporarily unavailable/);
      assert.doesNotMatch(text, /No valued suburbs on roll/);
      assert.doesNotMatch(text, /No building-plan approvals are recorded by the source since 2014/);

      const headings = Array.from(h.doc.querySelectorAll('h3')).map((el) => el.textContent ?? '');
      for (const heading of headings) {
        assert.doesNotMatch(heading, /ArcGIS|FeatureServer|HTTP\s*\d{3}/i);
      }

      const retryButtons = getRetryButtons(h.doc);
      assert.equal(retryButtons.length, 2, 'Both panels should render a Retry button');
      for (const btn of retryButtons) {
        assert.ok(btn.className.includes('min-h-[44px]'), 'Retry button must enforce 44px height');
      }
    });
  });

  it('renders available bars, failed-year notice, and working Retry button on partial building-plan outage', async () => {
    await withDom(async (h) => {
      let failPartialYears = true;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const urlStr = decodeURIComponent(decodeURIComponent(String(input)));
        if (urlStr.includes('Valuations_Suburbs')) {
          return new Response(
            JSON.stringify({
              features: [
                {
                  attributes: {
                    OBJECTID: 1,
                    OFFICIAL_SUBURB: 'CLAREMONT',
                    GV2025_VAL: 3_500_000,
                    GV2022_VAL: 3_000_000,
                    MED_LAND_EXTENT_m2: 600,
                    NUM_RES_PROP: 2500,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (
          failPartialYears &&
          (urlStr.includes(">= timestamp '2020-01-01") ||
            urlStr.includes(">= timestamp '2021-01-01"))
        ) {
          return new Response(JSON.stringify({ error: 'Bad Gateway' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ count: 950 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      await h.mountPage();

      const text = h.doc.body.textContent ?? '';
      assert.match(text, /Could not load 2 year\(s\) \(2020, 2021\)/);
      assert.doesNotMatch(text, /No building-plan approvals are recorded by the source since 2014/);

      const retryButtons = getRetryButtons(h.doc);
      assert.equal(retryButtons.length, 1, 'Partial outage panel should render a Retry button');
      assert.ok(retryButtons[0].className.includes('min-h-[44px]'));

      failPartialYears = false;
      await h.click(retryButtons[0]);

      const recoveredText = h.doc.body.textContent ?? '';
      assert.doesNotMatch(recoveredText, /Could not load 2 year\(s\)/);
      assert.equal(getRetryButtons(h.doc).length, 0);
    });
  });

  it('renders empty state and guarded zero-approvals notice without an error card on healthy HTTP 200 zero-record responses', async () => {
    await withDom(async (h) => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const urlStr = decodeURIComponent(String(input));
        if (urlStr.includes('Valuations_Suburbs')) {
          return new Response(JSON.stringify({ features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ count: 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      await h.mountPage();

      const text = h.doc.body.textContent ?? '';
      assert.match(text, /No valued suburbs on roll/);
      assert.match(text, /No building-plan approvals are recorded by the source since 2014\./);
      assert.doesNotMatch(text, /Municipal valuation data is temporarily unavailable/);
      assert.doesNotMatch(text, /Building-plan approval data is temporarily unavailable/);
      assert.equal(getRetryButtons(h.doc).length, 0);
    });
  });

  it('re-fetches and replaces error cards with chart data when Retry is clicked after recovery', async () => {
    await withDom(async (h) => {
      let valuationsRecovered = false;
      let trendRecovered = false;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const urlStr = decodeURIComponent(String(input));
        if (urlStr.includes('Valuations_Suburbs')) {
          if (!valuationsRecovered) {
            return new Response(JSON.stringify({ error: 'Bad Gateway' }), {
              status: 502,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              features: [
                {
                  attributes: {
                    OBJECTID: 10,
                    OFFICIAL_SUBURB: 'RONDEBOSCH',
                    GV2025_VAL: 4_200_000,
                    GV2022_VAL: 3_800_000,
                    MED_LAND_EXTENT_m2: 710,
                    NUM_RES_PROP: 3100,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (!trendRecovered) {
          return new Response(JSON.stringify({ error: 'Bad Gateway' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ count: 1450 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      await h.mountPage();
      assert.equal(getRetryButtons(h.doc).length, 2);

      // Recover valuation roll and click first Retry button
      valuationsRecovered = true;
      await h.click(getRetryButtons(h.doc)[0]);

      let text = h.doc.body.textContent ?? '';
      assert.doesNotMatch(text, /Municipal valuation data is temporarily unavailable/);
      assert.match(text, /Suburbs on roll/);
      assert.equal(getRetryButtons(h.doc).length, 1, 'Only building-plan Retry should remain');

      // Recover building-plan trend and click remaining Retry button
      trendRecovered = true;
      await h.click(getRetryButtons(h.doc)[0]);

      text = h.doc.body.textContent ?? '';
      assert.doesNotMatch(text, /Building-plan approval data is temporarily unavailable/);
      assert.equal(getRetryButtons(h.doc).length, 0, 'No Retry buttons should remain after recovery');
    });
  });
});
