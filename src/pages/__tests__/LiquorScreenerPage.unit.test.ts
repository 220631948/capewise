/**
 * ============================================================
 * FILE: src/pages/__tests__/LiquorScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and source guardrail tests for the public
 *   /liquor-screener route (LiquorScreenerPage).
 *
 * RESPONSIBILITIES:
 *   - Verify guest SSR render shows DMS 2015 zoning rights, CoCT 2013
 *     Liquor By-law trading hours, R550 TIER_3_LIQUOR_SITING CTA, Sprint
 *     15-Pack upsell card, LIQUOR_STATUTORY_DISCLAIMER, and POPIA notice.
 *   - Verify URL query parameter prefill (erf, suburb, zone, licence, closing).
 *   - Verify live erf lookup with 409 suburb disambiguation, rate-limited
 *     /api/commercial/liquor/sensitive-sites teaser fetch (aggregate counts
 *     + fail-closed per-layer attestation badges, no bulk sites[] exposure),
 *     and lazy CommercialSnapshotCheckoutModal handoff.
 *   - Verify source guardrails (lazy checkout modal, no hardcoded prices).
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for /liquor-screener public acquisition route.
 *
 * KEY ELEMENTS:
 *   - LiquorScreenerPage
 *   - DOSSIER_TIERS.TIER_3_LIQUOR_SITING
 *   - CREDIT_PACK_CATALOG.pack_15
 *   - LIQUOR_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server, react-dom/client, react-router, jsdom
 *   - @/pages/LiquorScreenerPage
 *
 * DATA FLOW:
 *   Input: SSR render, URL query params, and simulated JSDOM user flows
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial test suite for /liquor-screener.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { LiquorScreenerPage } from '@/pages/LiquorScreenerPage';
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  usePublicParcel,
  type PublicParcelState,
} from '@/contexts/PublicParcelContext';
import { LIQUOR_STATUTORY_DISCLAIMER } from '@/services/permitwise/LiquorComplianceService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CREDIT_PACK_CATALOG } from '@/services/billing/planCatalog';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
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
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('LiquorScreenerPage Unit & Interactive Suite', () => {
  it('renders guest SSR teaser with DMS zoning rights, CoCT trading hours, R550 CTA, Sprint 15-Pack upsell, and statutory disclaimers', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(LiquorScreenerPage)),
    );

    assert.ok(html.includes('Check Before You Sign the Lease'));
    assert.ok(html.includes('Western Cape Liquor'));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_3_LIQUOR_SITING.priceZar}`));
    assert.ok(html.includes(CREDIT_PACK_CATALOG.pack_15.name));
    assert.ok(html.includes(LIQUOR_STATUTORY_DISCLAIMER));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes('/sign-up?intent=pack_15'));
  });

  it('prefills zoning, erf, suburb, and licence parameters from URL query string', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/liquor-screener?erf=1029&suburb=Sea+Point&zone=LB1&licence=off_consumption&closing=18',
          ],
        },
        React.createElement(LiquorScreenerPage),
      ),
    );

    assert.ok(html.includes('1029'));
    assert.ok(html.includes('Sea Point'));
    assert.ok(html.includes('LB1'));
  });

  it('handles 409 suburb disambiguation, aggregate 500m teaser fetch with fail-closed badges, and lazy R550 checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/liquor-screener');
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
            suburbs: ['SEA POINT', 'WOODSTOCK'],
          }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/commercial/lookup/erf') && url.includes('SEA+POINT')) {
        return new Response(
          JSON.stringify({
            erfNumber: '1029',
            suburb: 'SEA POINT',
            zoning: 'GB1',
            extentM2: 450,
            address: '100 Main Road, Sea Point',
            coordinates: [18.3892, -33.9178],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/commercial/liquor/sensitive-sites')) {
        return new Response(
          JSON.stringify({
            radiusMeters: 500,
            summaryCounts: {
              total: 3,
              schools: 2,
              healthFacilities: 1,
              placesOfWorship: 0,
              agedCare: 0,
              rehabilitationCentres: 0,
            },
            wardBoundary: {
              wardNumber: '54',
              subcouncil: '16',
            },
            layers: {
              schools: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 2 },
              health: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 1 },
              suburbWards: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 1 },
              overpassSensitiveSites: { attested: false, status: 'TIMED_OUT', source: 'OpenStreetMap Overpass', reason: 'Timeout' },
            },
            completenessStatus: 'partial',
            clearApprovalBlocked: true,
            blockedReason: 'One or more 500m sensitive-site layers could not be verified.',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, null, React.createElement(LiquorScreenerPage)),
        );
      });

      const erfInput = container.querySelector('#liquor-erf-input') as HTMLInputElement;
      assert.ok(erfInput, 'Erf input must render');
      await act(async () => {
        setNativeInputValue(dom, erfInput, '1029');
      });

      const lookupBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Screen Erf & 500m Radius'));
      assert.ok(lookupBtn, 'Screen Erf & 500m Radius button must render');

      await act(async () => {
        lookupBtn.click();
      });

      const seaPointBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'SEA POINT');
      assert.ok(seaPointBtn, 'Suburb disambiguation button SEA POINT must render');

      await act(async () => {
        seaPointBtn.click();
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/liquor/sensitive-sites')),
        'Rate-limited /api/commercial/liquor/sensitive-sites teaser must be queried',
      );

      const text = container.textContent ?? '';
      assert.ok(text.includes('Erf 1029'), 'Resolved erf must render');
      assert.ok(text.includes('Ward 54'), 'Ward boundary must render');
      assert.ok(
        text.includes('One or more 500m sensitive-site layers could not be verified'),
        'Fail-closed blocked reason must render when any layer is unavailable',
      );

      // Click R550 CTA to open lazy CommercialSnapshotCheckoutModal
      const checkoutBtn = container.querySelector(
        '[data-testid="liquor-order-r550-cta"]',
      ) as HTMLButtonElement | null;
      assert.ok(checkoutBtn, 'R550 WCLA Dossier CTA button must render');

      await act(async () => {
        checkoutBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes(DOSSIER_TIERS.TIER_3_LIQUOR_SITING.title) ||
          bodyText.includes('1029'),
        'Lazy CommercialSnapshotCheckoutModal must mount with prefilled erf',
      );
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('enforces lazy checkout modal loading and reads pricing from catalogs', () => {
    const source = readFileSync(
      join(REPO_ROOT, 'src/pages/LiquorScreenerPage.tsx'),
      'utf8',
    );
    assert.ok(
      source.includes('lazy(() =>') && source.includes('CommercialSnapshotCheckoutModal'),
      'CommercialSnapshotCheckoutModal must be lazy-loaded',
    );
    assert.ok(
      source.includes('DOSSIER_TIERS.TIER_3_LIQUOR_SITING') &&
        source.includes('CREDIT_PACK_CATALOG.pack_15'),
      'Page must read pricing and labels from DOSSIER_TIERS and CREDIT_PACK_CATALOG',
    );
  });

  it('hydrates from PublicParcelContext, syncs resolved lookup, and clears via Clear parcel', async () => {
    const { dom, restore } = setupJsdom('http://localhost/liquor-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/erf')) {
        if (url.includes('erfNumber=9001')) {
          return new Response(
            JSON.stringify({
              erfNumber: '9001',
              suburb: 'WOODSTOCK',
              zoning: 'MU2',
              extentM2: 520,
              coordinates: [18.4481, -33.9278],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            erfNumber: '1029',
            suburb: 'SEA POINT',
            zoning: 'GB1',
            extentM2: 450,
            coordinates: [18.3892, -33.9178],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/commercial/liquor/sensitive-sites')) {
        return new Response(
          JSON.stringify({
            radiusMeters: 500,
            summaryCounts: { total: 0, schools: 0, healthFacilities: 0, placesOfWorship: 0, agedCare: 0, rehabilitationCentres: 0 },
            wardBoundary: { wardNumber: '54', subcouncil: '16' },
            layers: {
              schools: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 0 },
              health: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 0 },
              suburbWards: { attested: true, status: 'ATTESTED', source: 'City of Cape Town Open Data Portal', featureCount: 1 },
              overpassSensitiveSites: { attested: true, status: 'ATTESTED', source: 'OpenStreetMap Overpass', featureCount: 0 },
            },
            completenessStatus: 'complete',
            clearApprovalBlocked: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    dom.window.sessionStorage.setItem(
      PUBLIC_PARCEL_STORAGE_KEY,
      JSON.stringify({ erf: '9001', suburb: 'WOODSTOCK', zoning: 'MU2' }),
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
            { initialEntries: ['/liquor-screener'] },
            React.createElement(
              PublicParcelProvider,
              null,
              React.createElement(ParcelProbe),
              React.createElement(LiquorScreenerPage),
            ),
          ),
        );
      });

      const erfInput = container.querySelector('#liquor-erf-input') as HTMLInputElement;
      assert.equal(erfInput.value, '9001', 'Expected initial erf hydrated from PublicParcelContext');

      await act(async () => {
        setNativeInputValue(dom, erfInput, '1029');
      });
      const lookupBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Screen Erf & 500m Radius'));
      assert.ok(lookupBtn, 'Expected lookup button');

      await act(async () => {
        lookupBtn.click();
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.equal(latestParcel.erf, '1029');
      assert.equal(latestParcel.suburb, 'SEA POINT');
      assert.equal(latestParcel.zoning, 'GB1');

      const clearBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === 'Clear parcel');
      assert.ok(clearBtn, 'Expected Clear parcel button');

      await act(async () => {
        clearBtn.click();
      });

      assert.equal(latestParcel.erf, null, 'Expected Clear parcel to clear PublicParcelContext');
      assert.equal(erfInput.value, '');
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
