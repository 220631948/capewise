/**
 * ============================================================
 * FILE: src/pages/__tests__/InclusionaryScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and compliance unit tests for
 *   InclusionaryScreenerPage (/inclusionary-housing): stacked incentive
 *   rendering, URL parameter prefill, 409 suburb disambiguation, fail-closed
 *   coordinate handling, lazy CommercialSnapshotCheckoutModal launch
 *   pre-selected to TIER_2_FEASIBILITY, planCatalog.ts pricing accuracy,
 *   and draft-policy + POPIA disclaimer visibility.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Deferred InclusionaryScreenerPage import through a bootstrap
 *     DOM helper so @radix-ui/utils caches canUseDOM === true (matching
 *     RatesCalculatorPage.unit.test.ts), and polled for the lazy-loaded
 *     CommercialSnapshotCheckoutModal dialog instead of a fixed 60ms sleep.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';

type InclusionaryScreenerPageComponent =
  typeof import('@/pages/InclusionaryScreenerPage').InclusionaryScreenerPage;

let cachedInclusionaryScreenerPage: InclusionaryScreenerPageComponent | null = null;

/**
 * Defer importing InclusionaryScreenerPage until a DOM is attached for initial
 * module evaluation so @radix-ui/utils (pulled in via Toast/Dialog) caches
 * canUseDOM === true while keeping SSR tests running without global window/document.
 */
async function loadInclusionaryScreenerPage(): Promise<InclusionaryScreenerPageComponent> {
  if (cachedInclusionaryScreenerPage) return cachedInclusionaryScreenerPage;

  const g = globalThis as Record<string, unknown>;
  const needsBootstrapDom = typeof g.window === 'undefined' || typeof g.document === 'undefined';
  const prevWindow = g.window;
  const prevDocument = g.document;
  let bootstrapDom: JSDOM | null = null;

  if (needsBootstrapDom) {
    bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/inclusionary-housing',
    });
    g.window = bootstrapDom.window;
    g.document = bootstrapDom.window.document;
  }

  try {
    const mod = await import('@/pages/InclusionaryScreenerPage');
    cachedInclusionaryScreenerPage = mod.InclusionaryScreenerPage;
    return cachedInclusionaryScreenerPage;
  } finally {
    if (needsBootstrapDom) {
      g.window = prevWindow;
      g.document = prevDocument;
      bootstrapDom?.window.close();
    }
  }
}

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, restore };
}

function setNativeInputValue(dom: JSDOM, el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('InclusionaryScreenerPage Unit & Interactive Suite', () => {
  it('renders default public screener via SSR with stacked incentives, disclaimers, POPIA notice, and authoritative planCatalog pricing', async () => {
    const InclusionaryScreenerPage = await loadInclusionaryScreenerPage();
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(InclusionaryScreenerPage))
    );

    assert.ok(html.includes('Cape Town Inclusionary Housing'));
    assert.ok(html.includes('Stacked Incentive Summary'));
    assert.ok(html.includes('Draft CoCT Inclusionary Housing Policy'));
    assert.ok(html.includes('Promulgated Statutory Schedules'));
    assert.ok(html.includes('Indicative Approximate Spatial Boundaries'));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(CREDIT_PACK_CATALOG.pack_5.name));
    assert.ok(html.includes(CREDIT_PACK_CATALOG.pack_15.name));
    assert.ok(html.includes(CREDIT_PACK_CATALOG.pack_50.name));
    assert.ok(html.includes(`R${CREDIT_PACK_CATALOG.pack_5.priceZar}`));
    assert.ok(html.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}`));
  });

  it('prefills scenario from URL query parameters and fails closed when corridor=none omits coordinates', async () => {
    const InclusionaryScreenerPage = await loadInclusionaryScreenerPage();
    const availableHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/inclusionary-housing?erf=1234&suburb=Woodstock&zone=MU2&area=2000&setAside=25&bonus=30&parking=PT2',
          ],
        },
        React.createElement(InclusionaryScreenerPage)
      )
    );

    assert.ok(availableHtml.includes('ERF 1234'));
    assert.ok(availableHtml.includes('Zoning MU2'));
    assert.ok(availableHtml.includes('PT2:'));

    const failClosedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: ['/inclusionary-housing?zone=GR4&area=1200&corridor=none'],
        },
        React.createElement(InclusionaryScreenerPage)
      )
    );

    assert.ok(failClosedHtml.includes('Unavailable'));
    assert.ok(failClosedHtml.includes('Valid WGS84 [longitude, latitude] parcel coordinates are missing.'));
    assert.ok(failClosedHtml.includes('Draft CoCT Inclusionary Housing Policy'));
    assert.ok(failClosedHtml.includes('Promulgated Statutory Schedules'));
    assert.ok(failClosedHtml.includes('Indicative Approximate Spatial Boundaries'));
  });

  it('handles 409 suburb disambiguation, fail-closed invalid coordinates, and lazy Tier 2 checkout modal handoff', async () => {
    const { dom, restore } = setupJsdom('http://localhost/inclusionary-housing');
    const InclusionaryScreenerPage = await loadInclusionaryScreenerPage();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('/api/commercial/lookup/erf') && !url.includes('suburb=')) {
        return new Response(
          JSON.stringify({
            error: 'Multiple suburbs match this erf number.',
            code: 'ERF_AMBIGUOUS',
            suburbs: ['WOODSTOCK', 'SALT RIVER'],
          }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/lookup/erf') && url.includes('SALT+RIVER')) {
        return new Response(
          JSON.stringify({
            erfNumber: '4567',
            suburb: 'SALT RIVER',
            zoning: 'MU2',
            extentM2: 1500,
            address: '42 Albert Road, Salt River',
            coordinates: [0, 0], // Null Island — must fail closed without fabricating coordinates
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/lookup/erf') && url.includes('WOODSTOCK')) {
        return new Response(
          JSON.stringify({
            erfNumber: '4567',
            suburb: 'WOODSTOCK',
            zoning: 'MU2',
            extentM2: 1500,
            address: '10 Victoria Road, Woodstock',
            coordinates: [18.448, -33.928],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, null, React.createElement(InclusionaryScreenerPage))
        );
      });

      const erfInput = container.querySelector('#inclusionary-erf-input') as HTMLInputElement;
      assert.ok(erfInput, 'Expected erf lookup input');

      await act(async () => {
        setNativeInputValue(dom, erfInput, '4567');
      });

      const submitBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Screen Erf')
      );
      assert.ok(submitBtn, 'Expected Screen Erf submit button');

      await act(async () => {
        submitBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      // Verify 409 suburb disambiguation buttons appear
      const saltRiverBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('SALT RIVER')
      );
      const woodstockBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('WOODSTOCK')
      );
      assert.ok(saltRiverBtn && woodstockBtn, 'Expected clickable 409 suburb disambiguation chips');

      // Clicking SALT RIVER returns [0, 0] Null Island -> must fail closed
      await act(async () => {
        saltRiverBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      assert.ok(
        container.textContent?.includes('Unavailable — Required Parcel Attributes Missing or Invalid'),
        'Expected Null Island [0, 0] parcel coordinates to fail closed'
      );

      // Re-lookup with WOODSTOCK valid coordinates
      const suburbInput = container.querySelector('#inclusionary-suburb-input') as HTMLInputElement;
      await act(async () => {
        setNativeInputValue(dom, suburbInput, 'WOODSTOCK');
      });
      await act(async () => {
        submitBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      assert.ok(
        container.textContent?.includes('Resolved Live Parcel: Erf 4567, WOODSTOCK'),
        'Expected resolved live parcel banner for Woodstock'
      );
      assert.ok(
        container.textContent?.includes('Stacked Incentive Summary'),
        'Expected stacked incentives for valid Woodstock parcel'
      );

      // Open lazy-loaded Tier 2 Feasibility Dossier checkout modal
      const orderBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel)
      );
      assert.ok(orderBtn, 'Expected Tier 2 Feasibility Dossier CTA button');

      await act(async () => {
        orderBtn.click();
      });

      const deadline = Date.now() + 5_000;
      let dialog = dom.window.document.querySelector('[role="dialog"]');
      while (!dialog && Date.now() < deadline) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });
        dialog = dom.window.document.querySelector('[role="dialog"]');
      }

      assert.ok(dialog, 'Expected lazy-loaded CommercialSnapshotCheckoutModal dialog to open');
      assert.ok(
        dialog.textContent?.includes('4567') ||
          (dialog.querySelector('input[value="4567"]') !== null),
        'Expected prefilled Erf 4567 in checkout modal'
      );
      assert.ok(
        dialog.textContent?.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel),
        'Expected TIER_2_FEASIBILITY profile in checkout modal'
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/lookup/erf?erfNumber=4567')),
        'Expected /api/commercial/lookup/erf call via lookupCommercialErf'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = originalFetch;
      restore();
    }
  });
});
