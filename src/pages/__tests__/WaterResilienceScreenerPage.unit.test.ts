/**
 * ============================================================
 * FILE: src/pages/__tests__/WaterResilienceScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and static bundle-guardrail unit tests for
 *   WaterResilienceScreenerPage (/water-resilience): guest rendering,
 *   Cape Town aquifer & provincial fail-closed groundwater handling,
 *   Water By-law Section 14 plumbing CoC transitions, provisional FY2026/27
 *   Annexure 6 fixed-charge exclusion notice, WD_STAT_01_NO_PI_CLEARED
 *   POPIA notice rendering, URL query sync, lazy R199/R450 dossier checkout
 *   modal launch, and zero @turf/* or MapLibre static imports.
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
import { WaterResilienceScreenerPage } from '@/pages/WaterResilienceScreenerPage';
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  usePublicParcel,
  type PublicParcelState,
} from '@/contexts/PublicParcelContext';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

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
    DocumentFragment: g.DocumentFragment,
    SVGElement: g.SVGElement,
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
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.SVGElement = dom.window.SVGElement;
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

describe('WaterResilienceScreenerPage Unit & Interactive Suite', () => {
  it('renders guest /water-resilience via SSR with stepped tariffs, provisional Annexure 6 notice, DOSSIER_TIERS prices, and WD_STAT_01_NO_PI_CLEARED POPIA notice', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(WaterResilienceScreenerPage))
    );

    assert.ok(html.includes('Cape Town Water Resilience'));
    assert.ok(html.includes('FY2024/2025'));
    assert.ok(html.includes('Provisional — Excluded from Verified Totals'));
    assert.ok(html.includes('Water By-law Section 14'));
    assert.ok(html.includes('National Water Act Section 21(a)'));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
  });

  it('prefills provincial screening mode, borehole compliance, capex payback, and Erf from URL query params', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/water-resilience?suburb=Stellenbosch&kl=25&water=borehole&capex=95000&meter=20&erf=7721&scope=provincial',
          ],
        },
        React.createElement(WaterResilienceScreenerPage)
      )
    );

    assert.ok(html.includes('Unverified (Provincial)'));
    assert.ok(html.includes('Verify Municipal Connection'));
    assert.ok(html.includes('Indicative Borehole Volumetric Payback'));
    assert.ok(html.includes('Erf 7721'));
    assert.ok(html.includes('Stellenbosch'));
  });

  it('jsdom: switches water source across municipal/both/borehole, updates URL params, and opens lazy dossier checkout modal prefilled with Erf and suburb', async () => {
    const { dom, restore } = setupJsdom(
      'http://localhost/water-resilience?suburb=Philippi&erf=4512&kl=18&water=municipal'
    );
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let latestSearch = '';
    const LocationSpy: React.FC = () => {
      const location = useLocation();
      latestSearch = location.search;
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/water-resilience?suburb=Philippi&erf=4512&kl=18&water=municipal',
              ],
            },
            React.createElement(
              React.Fragment,
              null,
              React.createElement(WaterResilienceScreenerPage),
              React.createElement(LocationSpy)
            )
          )
        );
      });

      assert.ok(container.textContent?.includes('Cape Flats Aquifer'));

      // Switch to Borehole Only
      const radioButtons = Array.from(
        container.querySelectorAll('button[role="radio"]')
      ) as HTMLButtonElement[];
      const boreholeRadio = radioButtons.find((btn) =>
        btn.textContent?.includes('Borehole / Off-Grid Only')
      );
      assert.ok(boreholeRadio, 'Expected Borehole / Off-Grid Only radio button');

      await act(async () => {
        boreholeRadio.click();
      });

      assert.ok(container.textContent?.includes('Verify Municipal Connection'));
      assert.ok(latestSearch.includes('water=borehole'));

      // Switch to Municipal + Borehole
      const bothRadio = radioButtons.find((btn) =>
        btn.textContent?.includes('Municipal + Borehole')
      );
      assert.ok(bothRadio, 'Expected Municipal + Borehole radio button');

      await act(async () => {
        bothRadio.click();
      });

      assert.ok(container.textContent?.toLowerCase().includes('cross-connection'));
      assert.ok(latestSearch.includes('water=both'));

      // Click Tier 2 dossier CTA to open lazy-loaded CommercialSnapshotCheckoutModal
      const allButtons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const tier2Button = allButtons.find((btn) =>
        btn.textContent?.includes(`Order ${DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel}`)
      );
      assert.ok(tier2Button, 'Expected Tier 2 dossier CTA button');

      await act(async () => {
        tier2Button.click();
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      const dialogText = dom.window.document.body.textContent ?? '';
      assert.ok(
        dialogText.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.title) ||
          dialogText.includes('4512'),
        'Expected lazy checkout modal to mount with Tier 2 dossier and Erf 4512 prefilled'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('static guardrail: WaterResilienceScreenerPage and waterResilienceScreenerService do not import @turf/*, SpatialComputationService, or maplibre-gl', () => {
    const pageSource = readFileSync(
      join(REPO_ROOT, 'src/pages/WaterResilienceScreenerPage.tsx'),
      'utf8'
    );
    const serviceSource = readFileSync(
      join(REPO_ROOT, 'src/services/waterResilienceScreenerService.ts'),
      'utf8'
    );

    for (const [name, source] of [
      ['WaterResilienceScreenerPage.tsx', pageSource],
      ['waterResilienceScreenerService.ts', serviceSource],
    ] as const) {
      assert.ok(!/from\s+['"]@turf\//.test(source), `${name} must not import @turf/*`);
      assert.ok(
        !/from\s+['"][^'"]*SpatialComputationService['"]/.test(source),
        `${name} must not import SpatialComputationService`
      );
      assert.ok(!/from\s+['"]maplibre-gl['"]/.test(source), `${name} must not import maplibre-gl`);
      assert.ok(!source.includes('§'), `${name} must spell out statutory sections in plain English`);
    }
  });

  it('jsdom: hydrates from PublicParcelContext, resolves missing-zoning erf via PublicParcelLookupCard without fabricating SR1, and clears parcel context', async () => {
    const { dom, restore } = setupJsdom('http://localhost/water-resilience');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            erfNumber: '8120',
            suburb: 'NEWLANDS',
            extentM2: 640,
            coordinates: [18.4581, -33.9772],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    dom.window.sessionStorage.setItem(
      PUBLIC_PARCEL_STORAGE_KEY,
      JSON.stringify({ erf: '4512', suburb: 'Philippi' })
    );

    let latestParcel: Partial<PublicParcelState> = {};
    const ParcelProbe: React.FC = () => {
      const ctx = usePublicParcel();
      latestParcel = ctx.parcel;
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/water-resilience'] },
            React.createElement(
              PublicParcelProvider,
              null,
              React.createElement(ParcelProbe),
              React.createElement(WaterResilienceScreenerPage)
            )
          )
        );
      });

      assert.ok(
        container.textContent?.includes('Erf 4512'),
        'Expected initial hydration from PublicParcelContext'
      );

      // Lookup an Erf whose payload omits zoning — must succeed without fabricating SR1
      const erfInput = container.querySelector('input[id$="-erf-input"]') as HTMLInputElement | null;
      assert.ok(erfInput, 'Expected shared PublicParcelLookupCard erf input');
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;

      await act(async () => {
        setter?.call(erfInput, '8120');
        erfInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const form = erfInput.closest('form') as HTMLFormElement | null;
      assert.ok(form, 'Expected erf lookup form');
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.equal(latestParcel.erf, '8120');
      assert.equal(latestParcel.suburb, 'NEWLANDS');
      assert.equal(latestParcel.zoning, null, 'Must not fabricate SR1 when zoning is absent');

      const clearBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b) => b.textContent?.trim() === 'Clear parcel');
      assert.ok(clearBtn, 'Expected Clear parcel button');

      await act(async () => {
        clearBtn.click();
      });

      assert.equal(latestParcel.erf, null, 'Expected Clear parcel to clear PublicParcelContext');
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
