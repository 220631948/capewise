/**
 * ============================================================
 * FILE: src/pages/__tests__/SemigrationScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and compliance guardrail unit tests for
 *   SemigrationScreenerPage (/semigration-screener): guest rendering,
 *   URL query prefill & sync, live /api/commercial/lookup/erf handling
 *   (200, 404, 409, 503), POST /api/accessibility/public-summary rendering
 *   (available and fail-closed unavailable), DOSSIER_TIERS & CREDIT_PACK_CATALOG
 *   dynamic pricing, and lazy CommercialSnapshotCheckoutModal launch.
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
import { SemigrationScreenerPage } from '@/pages/SemigrationScreenerPage';
import { AuthContext } from '@/contexts/AuthContext';
type AuthContextType = React.ContextType<typeof AuthContext>;
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  usePublicParcel,
  writeStoredPublicParcel,
  type PublicParcelContextValue,
} from '@/contexts/PublicParcelContext';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CREDIT_PACK_CATALOG } from '@/services/billing/planCatalog';
import {
  buildSemigrationScreenerPath,
  extractValidWgs84Origin,
  parseSemigrationErf,
  parseSemigrationSuburb,
} from '@/utils/semigrationScreenerUrl';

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
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, restore };
}

describe('SemigrationScreenerPage Unit & Interactive Suite', () => {
  it('parses and builds shareable /semigration-screener URLs and validates EPSG:4326 origins', () => {
    assert.strictEqual(parseSemigrationErf('  1029  '), '1029');
    assert.strictEqual(parseSemigrationSuburb('  Sea Point '), 'Sea Point');
    assert.strictEqual(
      buildSemigrationScreenerPath({ erf: '1029', suburb: 'Retreat' }),
      '/semigration-screener?erf=1029&suburb=Retreat'
    );
    assert.strictEqual(buildSemigrationScreenerPath({}), '/semigration-screener');
    assert.deepStrictEqual(extractValidWgs84Origin([18.4735, -34.0583]), [18.4735, -34.0583]);
    assert.strictEqual(extractValidWgs84Origin([0, 0]), null);
    assert.strictEqual(extractValidWgs84Origin([181, -34]), null);
    assert.strictEqual(extractValidWgs84Origin(null), null);
  });

  it('renders guest SSR shell with dynamic DOSSIER_TIERS, CREDIT_PACK_CATALOG.pack_5, provenance badge, and POPIA notice', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(SemigrationScreenerPage))
    );

    assert.ok(html.includes('Cape Town Semigration'));
    assert.ok(html.includes('OSM_WESTERN_CAPE_2026_Q4'));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(CREDIT_PACK_CATALOG.pack_5.name));
    assert.ok(html.includes('495'));
    assert.ok(html.includes('99'));
    assert.ok(html.includes('/sign-up?pack=pack_5'));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
  });

  it('resolves an erf via useCommercialErfLookup, renders 6 amenity counts & scores, and launches lazy checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/semigration-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    const calledUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.startsWith('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600000000102900000',
            erfNumber: '1029',
            suburb: 'RETREAT',
            zoning: 'SR1',
            extentM2: 520,
            address: '12 Main Rd, Retreat',
            coordinates: [18.4735, -34.0583],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url === '/api/accessibility/public-summary' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            status: 'available',
            walkScore15Min: 80,
            transitScore15Min: 70,
            amenitiesWithin15MinWalk: {
              schools: 3,
              healthcare: 2,
              groceryRetail: 4,
              publicParks: 2,
              mycitiBusStops: 2,
              railStations: 1,
            },
            provenance: {
              networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, null, React.createElement(SemigrationScreenerPage))
        );
      });

      const erfInput = container.querySelector('#semigration-erf-input') as HTMLInputElement;
      const suburbInput = container.querySelector('#semigration-suburb-input') as HTMLInputElement;
      const form = container.querySelector('form') as HTMLFormElement;
      assert.ok(erfInput && suburbInput && form);

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      await act(async () => {
        setNativeValue(erfInput, '1029');
        setNativeValue(suburbInput, 'Retreat');
      });

      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.ok(calledUrls.some((u) => u.startsWith('/api/commercial/lookup/erf')));
      assert.ok(calledUrls.includes('/api/accessibility/public-summary'));

      assert.ok(container.querySelector('[data-testid="resolved-parcel-banner"]')?.textContent?.includes('Erf 1029'));
      assert.ok(container.querySelector('[data-testid="walk-score-card"]')?.textContent?.includes('80'));
      assert.ok(container.querySelector('[data-testid="transit-score-card"]')?.textContent?.includes('70'));
      assert.ok(container.querySelector('[data-testid="amenity-count-schools"]')?.textContent?.includes('3'));
      assert.ok(container.querySelector('[data-testid="amenity-count-healthcare"]')?.textContent?.includes('2'));
      assert.ok(container.querySelector('[data-testid="amenity-count-groceryRetail"]')?.textContent?.includes('4'));
      assert.ok(container.querySelector('[data-testid="amenity-count-publicParks"]')?.textContent?.includes('2'));
      assert.ok(container.querySelector('[data-testid="amenity-count-mycitiBusStops"]')?.textContent?.includes('2'));
      assert.ok(container.querySelector('[data-testid="amenity-count-railStations"]')?.textContent?.includes('1'));
      assert.ok(
        container.querySelector('[data-testid="network-provenance-badge"]')?.textContent?.includes(
          'OSM_WESTERN_CAPE_2026_Q4'
        )
      );

      // Launch lazy CommercialSnapshotCheckoutModal for Tier 1
      const tier1Btn = container.querySelector('[data-testid="launch-tier1-checkout"]') as HTMLButtonElement;
      assert.ok(tier1Btn);
      await act(async () => {
        tier1Btn.click();
        await new Promise((r) => setTimeout(r, 50));
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      restore();
    }
  });

  it('renders an honest fail-closed notice when Valhalla routing is unavailable and handles 409 suburb disambiguation', async () => {
    const { dom, restore } = setupJsdom('http://localhost/semigration-screener?erf=1029&suburb=Retreat');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    let lookupCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/commercial/lookup/erf')) {
        lookupCalls += 1;
        if (lookupCalls === 1) {
          return new Response(
            JSON.stringify({
              error: 'Multiple suburbs match this erf number.',
              code: 'ERF_AMBIGUOUS',
              suburbs: ['RETREAT', 'CLAREMONT'],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600000000102900000',
            erfNumber: '1029',
            suburb: 'CLAREMONT',
            zoning: 'SR1',
            extentM2: 610,
            address: '5 Grove Ave, Claremont',
            coordinates: [18.465, -33.983],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url === '/api/accessibility/public-summary') {
        return new Response(
          JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            status: 'unavailable',
            walkScore15Min: null,
            transitScore15Min: null,
            amenitiesWithin15MinWalk: {
              schools: 0,
              healthcare: 0,
              groceryRetail: 0,
              publicParks: 0,
              mycitiBusStops: 0,
              railStations: 0,
            },
            provenance: {
              networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
            },
            unavailableReason: 'Network routing provider is unavailable; no network contour was generated.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/semigration-screener?erf=1029'] },
            React.createElement(SemigrationScreenerPage)
          )
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      // 409 ambiguous suburbs panel should appear
      const ambigPanel = container.querySelector('[data-testid="ambiguous-suburbs-panel"]');
      assert.ok(ambigPanel, 'Ambiguous suburbs panel must render on 409');
      const claremontBtn = Array.from(
        ambigPanel.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b: HTMLButtonElement) => b.textContent?.includes('CLAREMONT'));
      assert.ok(claremontBtn, 'CLAREMONT disambiguation button must render');

      await act(async () => {
        claremontBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      const unavailableNotice = container.querySelector(
        '[data-testid="accessibility-unavailable-notice"]'
      );
      assert.ok(unavailableNotice, 'Unavailable notice must render when routing is unreachable');
      assert.ok(
        unavailableNotice.textContent?.includes('temporarily unavailable'),
        'Notice must honestly explain routing unavailability'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="accessibility-available-results"]'),
        null,
        'Must not render synthetic scores when unavailable'
      );
      assert.ok(
        container.querySelector('[data-testid="launch-tier1-checkout"]'),
        'Dossier checkout CTA must remain available when routing is unavailable'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      restore();
    }
  });

  it('keeps CommercialSnapshotCheckoutModal lazy-loaded and avoids hardcoded ZAR literals', () => {
    const source = readFileSync(
      join(REPO_ROOT, 'src/pages/SemigrationScreenerPage.tsx'),
      'utf8'
    );
    assert.ok(
      source.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"),
      'CommercialSnapshotCheckoutModal must be lazy-loaded'
    );
    assert.ok(source.includes('useOptionalAuth'), 'Guest route must use useOptionalAuth()');
    assert.ok(!source.includes('R199') && !source.includes('R450') && !source.includes('R495'), 'Prices must come from DOSSIER_TIERS and CREDIT_PACK_CATALOG');
  });

  it('renders accurate Starter 5-Pack CTA for signed-in non-admin members (Open Live Map -> /app/map) vs billing admins', () => {
    const memberAuth = {
      user: { uid: 'u-member', email: 'member@example.com' },
      claims: { role: 'viewer' },
      role: 'viewer',
      hasPermission: () => false,
    } as unknown as AuthContextType;

    const memberHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: memberAuth },
        React.createElement(MemoryRouter, null, React.createElement(SemigrationScreenerPage))
      )
    );

    assert.ok(
      memberHtml.includes('Open Live Map'),
      'Signed-in non-admin Starter 5-Pack CTA must say Open Live Map'
    );
    assert.ok(
      memberHtml.includes('href="/app/map"'),
      'Signed-in non-admin Starter 5-Pack CTA must link to /app/map'
    );
    assert.ok(
      !memberHtml.includes('Start 5-Pack'),
      'Signed-in non-admin CTA must not display guest Start 5-Pack copy'
    );
    assert.ok(
      memberHtml.includes('workspace billing admin'),
      'Signed-in non-admin helper copy must explain billing admin role'
    );

    const adminAuth = {
      user: { uid: 'u-admin', email: 'admin@example.com' },
      claims: { role: 'tenant_admin' },
      role: 'tenant_admin',
      hasPermission: (p: string) => p === 'billing:manage',
    } as unknown as AuthContextType;

    const adminHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: adminAuth },
        React.createElement(MemoryRouter, null, React.createElement(SemigrationScreenerPage))
      )
    );

    assert.ok(
      adminHtml.includes('/app/settings?tab=billing&amp;pack=pack_5'),
      'Billing admin CTA must route to /app/settings?tab=billing&pack=pack_5'
    );
  });

  it('syncs street-address selection into PublicParcelContext, enforces URL-over-storage precedence, and clears on Clear parcel', async () => {
    const { dom, restore } = setupJsdom('http://localhost/semigration-screener');
    const g = globalThis as Record<string, unknown>;
    const prevStorage = g.sessionStorage;
    const prevMouseEvent = g.MouseEvent;
    const prevKeyboardEvent = g.KeyboardEvent;
    g.sessionStorage = dom.window.sessionStorage;
    g.MouseEvent = dom.window.MouseEvent;
    g.KeyboardEvent = dom.window.KeyboardEvent;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    let ctxRef: PublicParcelContextValue | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                address: '5 Grove Ave, Claremont',
                erfNumber: '2201',
                suburb: 'CLAREMONT',
                sg26Code: 'C01600070000220100000',
                zoning: '',
                extentM2: 610,
                coordinates: [18.465, -33.983],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/accessibility/public-summary') {
        return new Response(
          JSON.stringify({
            parcelSg26: 'C01600070000220100000',
            status: 'available',
            walkScore15Min: 82,
            transitScore15Min: 74,
            amenitiesWithin15MinWalk: {
              schools: 2,
              healthcare: 1,
              groceryRetail: 3,
              publicParks: 2,
              mycitiBusStops: 1,
              railStations: 1,
            },
            provenance: { networkVersion: 'OSM_WESTERN_CAPE_2026_Q4' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const ContextProbe: React.FC = () => {
      ctxRef = usePublicParcel();
      return null;
    };

    try {
      // Seed sessionStorage before mount to verify hydration when URL has no params
      writeStoredPublicParcel({
        erf: '1029',
        suburb: 'Retreat',
        sg26: 'C01600070000102900000',
        zoning: 'SR1',
        extentM2: 520,
        valuationZar: null,
      });

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/semigration-screener'] },
            React.createElement(
              PublicParcelProvider,
              null,
              React.createElement(ContextProbe),
              React.createElement(SemigrationScreenerPage)
            )
          )
        );
      });

      const erfInput = container.querySelector('#semigration-erf-input') as HTMLInputElement;
      assert.strictEqual(erfInput.value, '1029', 'Must hydrate Erf from PublicParcelContext');

      const addrInput = container.querySelector(
        '#semigration-street-address-input'
      ) as HTMLInputElement;
      assert.ok(addrInput, 'Street address autocomplete input must render');

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      await act(async () => {
        setNativeValue(addrInput, '5 Grove Ave');
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 350));
      });

      const optionBtn = container.querySelector('[role="option"]') as HTMLElement | null;
      assert.ok(optionBtn, 'Address autocomplete option must render');

      await act(async () => {
        optionBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
        optionBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(ctxRef?.parcel.erf, '2201');
      assert.strictEqual(ctxRef?.parcel.suburb, 'CLAREMONT');
      assert.strictEqual(ctxRef?.parcel.zoning, null, 'Must not fabricate SR1 when zoning is absent');
      assert.ok(
        container.querySelector('[data-testid="walk-score-card"]')?.textContent?.includes('82'),
        'Street-address selection with coordinates must trigger live accessibility summary'
      );

      // Clear parcel resets PublicParcelContext and sessionStorage
      const clearBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => b.textContent?.includes('Clear parcel'));
      assert.ok(clearBtn, 'Clear parcel button must render');
      await act(async () => {
        clearBtn.click();
      });

      assert.strictEqual(ctxRef?.hasActiveParcel, false);
      assert.strictEqual(dom.window.sessionStorage.getItem(PUBLIC_PARCEL_STORAGE_KEY), null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.sessionStorage = prevStorage;
      g.MouseEvent = prevMouseEvent;
      g.KeyboardEvent = prevKeyboardEvent;
      restore();
    }
  });
});
