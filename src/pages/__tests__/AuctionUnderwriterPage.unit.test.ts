/**
 * ============================================================
 * FILE: src/pages/__tests__/AuctionUnderwriterPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and guardrail unit tests for
 *   AuctionUnderwriterPage (/auction-underwriter): public guest rendering,
 *   URL query parameter prefill & sync, GET /api/commercial/lookup/erf
 *   handling (200, 409, 404, 503 + Null-Island rejection), UNKNOWN_COVERAGE
 *   notices, verified statutory citations without raw section symbols, lazy
 *   CommercialSnapshotCheckoutModal launch, and bundle-boundary hygiene.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:discover` and `npm run test:all`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

let cachedPage: typeof import('@/pages/AuctionUnderwriterPage').AuctionUnderwriterPage | null = null;

async function loadAuctionUnderwriterPage() {
  if (cachedPage) return cachedPage;

  const g = globalThis as Record<string, unknown>;
  const needsBootstrapDom = typeof g.window === 'undefined' || typeof g.document === 'undefined';
  const prevWindow = g.window;
  const prevDocument = g.document;
  let bootstrapDom: JSDOM | null = null;

  if (needsBootstrapDom) {
    bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/auction-underwriter',
    });
    g.window = bootstrapDom.window;
    g.document = bootstrapDom.window.document;
  }

  try {
    const mod = await import('@/pages/AuctionUnderwriterPage');
    cachedPage = mod.AuctionUnderwriterPage;
    return cachedPage;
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
    DocumentFragment: g.DocumentFragment,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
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
    fetch: g.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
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
      if (v === undefined) {
        delete g[k];
      } else {
        g[k] = v;
      }
    }
    dom.window.close();
  };

  return { dom, restore };
}

describe('AuctionUnderwriterPage Unit & Interactive Suite', () => {
  it('renders guest /auction-underwriter via SSR with Rule 46A, Section 118(1)/118(3), PIE Act, UNKNOWN_COVERAGE, POPIA notice, and catalog pricing', async () => {
    const AuctionUnderwriterPage = await loadAuctionUnderwriterPage();
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(AuctionUnderwriterPage))
    );

    assert.ok(html.includes('Uniform Rules of Court (High Court of South Africa) Rule 46A'));
    assert.ok(html.includes('Municipal Systems Act (Act 32 of 2000) Section 118'));
    assert.ok(html.includes('Municipal Systems Act (Act 32 of 2000) Section 118(3)'));
    assert.ok(html.includes('Jordaan'));
    assert.ok(html.includes('Prevention of Illegal Eviction'));
    assert.ok(html.includes('UNKNOWN_COVERAGE'));
    assert.ok(html.includes('Provisional — Excluded from Verified Totals'));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes(`${PLAN_CATALOG.team.maxUsers} workspace seats`));
    assert.ok(html.includes(String(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(!html.includes('§'), 'Rendered page must contain zero raw section symbols');
  });

  it('prefills inputs from URL query parameters', async () => {
    const AuctionUnderwriterPage = await loadAuctionUnderwriterPage();
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/auction-underwriter?arv=4000000&val=3500000&cat=commercial&adv=5&evict_mo=8&erf=7721&suburb=Woodstock',
          ],
        },
        React.createElement(AuctionUnderwriterPage)
      )
    );

    assert.ok(html.includes('5-month advance rates buffer'));
    assert.ok(html.includes('8 mo eviction carry'));
    assert.ok(html.includes('Erf 7721 (Woodstock)'));
  });

  it('jsdom: syncs URL params on interaction, handles 409/200/404/503 erf lookups + invalid coordinates, and launches lazy checkout modal', async () => {
    const { dom, restore } = setupJsdom(
      'http://localhost/auction-underwriter?erf=1234&suburb=Woodstock'
    );
    const { createRoot } = await import('react-dom/client');
    const AuctionUnderwriterPage = await loadAuctionUnderwriterPage();
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let latestSearch = '';
    const LocationSpy: React.FC = () => {
      const location = useLocation();
      latestSearch = location.search;
      return null;
    };

    let fetchMode: '409' | '200_null_island' | '404' | '503' = '409';
    (globalThis as Record<string, unknown>).fetch = async (input: unknown) => {
      const url = String(input);
      assert.ok(url.startsWith('/api/commercial/lookup/erf'));
      if (fetchMode === '409') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ suburbs: ['WOODSTOCK', 'SALT RIVER'] }),
        };
      }
      if (fetchMode === '200_null_island') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            erfNumber: '1234',
            suburb: 'WOODSTOCK',
            zoning: 'GB1',
            extentM2: 450,
            address: '10 Victoria Rd',
            coordinates: [0, 0],
          }),
        };
      }
      if (fetchMode === '404') {
        return {
          ok: false,
          status: 404,
          json: async () => ({ error: 'Not found' }),
        };
      }
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: 'Service unavailable' }),
      };
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/auction-underwriter?erf=1234&suburb=Woodstock'] },
            React.createElement(LocationSpy),
            React.createElement(AuctionUnderwriterPage)
          )
        );
      });

      // Switch advance clearance window to 5 mo
      const fiveMoBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === '5 mo'
      );
      assert.ok(fiveMoBtn, '5 mo button must render');
      await act(async () => {
        fiveMoBtn.click();
      });
      assert.ok(latestSearch.includes('adv=5'));

      // Toggle Section 118(3) stress test
      const stressSwitch = container.querySelector(
        '#auction-s118-3-stress-switch'
      ) as HTMLButtonElement | null;
      assert.ok(stressSwitch, 'Section 118(3) stress switch must render');
      await act(async () => {
        stressSwitch.click();
      });
      assert.ok(latestSearch.includes('stress118_3=1'));

      // Trigger erf lookup -> 409 suburb disambiguation
      const lookupBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Look Up Erf')
      );
      assert.ok(lookupBtn, 'Look Up Erf button must render');
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(container.textContent?.includes('WOODSTOCK'));
      assert.ok(container.textContent?.includes('SALT RIVER'));

      // Click WOODSTOCK option -> 200 with invalid [0, 0] coordinates rejected gracefully
      fetchMode = '200_null_island';
      const woodstockBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'WOODSTOCK'
      );
      assert.ok(woodstockBtn, 'WOODSTOCK disambiguation button must render');
      await act(async () => {
        woodstockBtn.click();
      });
      assert.ok(container.textContent?.includes('Resolved Erf 1234'));
      assert.ok(container.textContent?.includes('coordinates returned by the lookup service were invalid'));
      assert.ok(latestSearch.includes('cat=commercial'));

      // Trigger 404 lookup
      fetchMode = '404';
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(container.textContent?.includes('No City of Cape Town parcel found'));

      // Trigger 503 lookup
      fetchMode = '503';
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(container.textContent?.includes('temporarily unavailable'));

      // Launch lazy CommercialSnapshotCheckoutModal
      const tier2Btn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes(`Order ${DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel}`)
      );
      assert.ok(tier2Btn, 'Tier 2 Feasibility Dossier checkout button must render');
      await act(async () => {
        tier2Btn.click();
      });

      const popiaNotice = getPopiaWarrantyNotice();
      let dialogText = dom.window.document.body.textContent ?? '';
      const deadline = Date.now() + 2000;
      while (
        !(
          (dialogText.includes('Commercial Checkout') || dialogText.includes('1234')) &&
          dialogText.includes(popiaNotice)
        ) &&
        Date.now() < deadline
      ) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        dialogText = dom.window.document.body.textContent ?? '';
      }

      assert.ok(dialogText.includes('Commercial Checkout') || dialogText.includes('1234'));
      assert.ok(dialogText.includes(popiaNotice));
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('enforces lazy route registration, plain-English citations, Turf-free imports, and catalog pricing', () => {
    const appSrc = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes("import('@/pages/AuctionUnderwriterPage')"));
    assert.ok(appSrc.includes('path="/auction-underwriter"'));

    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/AuctionUnderwriterPage.tsx'), 'utf8');
    assert.ok(pageSrc.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"));
    assert.ok(!/from\s+['"]@\/services\/SpatialComputationService['"]/.test(pageSrc));
    assert.ok(!/from\s+['"]@turf\//.test(pageSrc));
    assert.ok(!/from\s+['"]maplibre-gl['"]/.test(pageSrc));
    assert.ok(!/§\s*\d+/.test(pageSrc), 'AuctionUnderwriterPage must spell out Section numbers in plain English');
    assert.ok(pageSrc.includes('DOSSIER_TIERS'));
    assert.ok(pageSrc.includes('PLAN_CATALOG'));
  });
});
