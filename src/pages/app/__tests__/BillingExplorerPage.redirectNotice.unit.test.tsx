/**
 * ============================================================
 * FILE: src/pages/app/__tests__/BillingExplorerPage.redirectNotice.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying that navigating to /app/services/arrears
 *   redirects to /app/services/billing and renders a brief, plain-language,
 *   dismissible status notice on BillingExplorerPage without exposing
 *   internal jargon, while direct visits to /app/services/billing omit
 *   the redirect notice.
 *
 * RESPONSIBILITIES:
 *   - Verify redirect from /app/services/arrears lands on /app/services/billing
 *     with the dismissible status notice visible
 *   - Verify notice copy uses plain language with zero internal jargon
 *     (no "fail-closed", no "layerDataRights")
 *   - Verify clicking the dismiss button hides the notice
 *   - Verify direct visits to /app/services/billing do not show the notice
 *
 * ARCHITECTURE ROLE:
 *   Automated regression test for the /app/services/arrears redirect UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + React 19 createRoot + act harness
 *   - BillingExplorerPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/app/BillingExplorerPage
 *
 * DATA FLOW:
 *   Input: MemoryRouter initialEntries (/app/services/arrears or /app/services/billing)
 *   Output: TAP test assertions on rendered DOM and router pathname
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit test suite for /app/services/arrears -> /app/services/billing
 *     redirect status notice and dismissal behavior.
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

async function withDom(
  initialPath: string,
  fn: (ctx: {
    doc: Document;
    getPathname: () => string;
    click: (el: Element | null) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialPath}`,
  });

  const savedGlobals: Record<string, unknown> = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    Event: globalThis.Event,
    MouseEvent: globalThis.MouseEvent,
    CustomEvent: globalThis.CustomEvent,
    EventTarget: globalThis.EventTarget,
    SVGElement: globalThis.SVGElement,
    DocumentFragment: globalThis.DocumentFragment,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    CustomEvent: dom.window.CustomEvent,
    EventTarget: dom.window.EventTarget,
    SVGElement: dom.window.SVGElement,
    DocumentFragment: dom.window.DocumentFragment,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async () =>
      new Response(
        JSON.stringify({ suburbs: [], total: 0, page: 1, pageSize: 25, totalPages: 0 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Navigate, Route, Routes, useLocation } = await import('react-router');
  const { BillingExplorerPage } = await import('../BillingExplorerPage');

  let currentPathname = initialPath;
  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    currentPathname = loc.pathname;
    return null;
  };

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await React.act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialPath] },
          React.createElement(LocationProbe),
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/services/arrears',
              element: React.createElement(Navigate, {
                to: '/app/services/billing',
                replace: true,
                state: { redirectedFrom: '/app/services/arrears' },
              }),
            }),
            React.createElement(Route, {
              path: '/app/services/billing',
              element: React.createElement(BillingExplorerPage),
            }),
          ),
        ),
      );
    });

    await fn({
      doc: dom.window.document,
      getPathname: () => currentPathname,
      click: async (el: Element | null) => {
        assert.ok(el, 'Expected clickable element to exist');
        await React.act(async () => {
          (el as HTMLElement).click();
        });
      },
    });
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    dom.window.close();
    for (const [key, value] of Object.entries(savedGlobals)) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
  }
}

describe('BillingExplorerPage arrears redirect status notice', () => {
  it('redirects /app/services/arrears to /app/services/billing with a plain-language dismissible status notice', async () => {
    await withDom('/app/services/arrears', async ({ doc, getPathname, click }) => {
      assert.strictEqual(getPathname(), '/app/services/billing');

      const notice = doc.querySelector('[data-testid="arrears-redirect-notice"]');
      assert.ok(notice, 'Expected arrears redirect notice to be rendered');
      assert.strictEqual(notice.getAttribute('role'), 'status');

      const text = notice.textContent ?? '';
      assert.match(text, /arrears and prepaid/i);
      assert.match(text, /electricity and water billing/i);
      assert.ok(
        !/fail-closed/i.test(text),
        'Redirect status notice must not contain internal "fail-closed" jargon',
      );
      assert.ok(
        !/layerDataRights/i.test(text),
        'Redirect status notice must not contain internal "layerDataRights" jargon',
      );

      // Live billing explorer heading is also visible
      assert.match(doc.body.textContent ?? '', /Municipal Billing Explorer/);

      // Dismissing hides the notice
      const dismissBtn = notice.querySelector('button[aria-label="Dismiss redirect notice"]');
      assert.ok(dismissBtn, 'Expected accessible dismiss button inside notice');
      await click(dismissBtn);

      assert.strictEqual(
        doc.querySelector('[data-testid="arrears-redirect-notice"]'),
        null,
        'Notice should disappear after clicking dismiss',
      );
    });
  });

  it('does not render the redirect notice on direct visits to /app/services/billing', async () => {
    await withDom('/app/services/billing', async ({ doc, getPathname }) => {
      assert.strictEqual(getPathname(), '/app/services/billing');
      assert.strictEqual(
        doc.querySelector('[data-testid="arrears-redirect-notice"]'),
        null,
        'Direct /app/services/billing visits must not show the arrears redirect notice',
      );
      assert.match(doc.body.textContent ?? '', /Municipal Billing Explorer/);
    });
  });
});
