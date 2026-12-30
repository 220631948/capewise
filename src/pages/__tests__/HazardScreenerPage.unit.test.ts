/**
 * ============================================================
 * FILE: src/pages/__tests__/HazardScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and compliance guardrail tests for
 *   HazardScreenerPage (/hazard-screener):
 *   - Public guest rendering under PublicLayout without auth redirect
 *   - CoctAddressAutocompleteInput resolution -> flood, water-table, coastal,
 *     wildfire preview, and statutory blocker count cards
 *   - Fail-closed UNAVAILABLE wildfire rendering when upstream times out
 *   - Graceful 429 rate-limit message without crashing other hazard cards
 *   - Provincial screening notice from evaluateFloodAndWaterTableRisk
 *   - Lazy-loaded CommercialSnapshotCheckoutModal prefilled with erfNumber,
 *     suburb, and TIER_2_FEASIBILITY alongside DossierTierComparisonTable
 *   - Compliance guardrails (no ClimateResilienceService, verbatim POPIA notice)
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
import { HazardScreenerPage } from '@/pages/HazardScreenerPage';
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
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    DocumentFragment: g.DocumentFragment,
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
  g.DocumentFragment = dom.window.DocumentFragment;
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
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')
    ?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('HazardScreenerPage Unit & Interactive Suite', () => {
  it('renders public SSR shell with POPIA notice, tier comparison, and zero forbidden heuristics', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(HazardScreenerPage)),
    );

    assert.ok(html.includes('Cape Town Parcel Hazard Screener'));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes('Environmental hazard screening'));
    assert.equal(html.includes('coastal_storm_surge'), false);
    assert.equal(html.includes('§'), false);

    // Static contract checks for routing, nav discovery, and no ClimateResilienceService usage
    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/HazardScreenerPage.tsx'), 'utf8');
    const serviceSrc = readFileSync(
      join(REPO_ROOT, 'src/services/environmental/hazardScreenerService.ts'),
      'utf8',
    );
    const appSrc = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const layoutSrc = readFileSync(join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'), 'utf8');

    assert.equal(/^\s*import\b.*ClimateResilienceService/m.test(pageSrc), false);
    assert.equal(/ClimateResilienceService\.(?!ts\b)/.test(pageSrc), false);
    assert.equal(/^\s*import\b.*ClimateResilienceService/m.test(serviceSrc), false);
    assert.equal(/ClimateResilienceService\.(?!ts\b)/.test(serviceSrc), false);
    assert.ok(appSrc.includes('path="/hazard-screener"'));
    assert.ok(layoutSrc.includes('to="/hazard-screener"'));
  });

  it('resolves address autocomplete, renders all 5 peril cards, and opens lazy Tier 2 checkout modal prefilled', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hazard-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    const riskRequestBodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C01600070000123400000',
                erfNumber: '1234',
                suburb: 'Retreat',
                address: '45 Main Road, Retreat',
                zoning: 'SR1',
                extentM2: 480,
                coordinates: [18.468, -34.057],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/environmental/risk')) {
        riskRequestBodies.push(JSON.parse(String(init?.body || '{}')));
        return new Response(
          JSON.stringify({
            data: {
              parcelSg26: 'C01600070000123400000',
              riskTier: 'MODERATE',
              wuiBoundaryStatus: 'unavailable',
              dataAvailability: 'available',
              provenance: {
                source: 'NASA FIRMS',
                evidenceTier: 'Tier 1',
                attribution: 'NASA FIRMS VIIRS / MODIS Active Fire Data',
                queriedAt: '2026-12-29T10:00:00.000Z',
                queryWindowHours: 72,
              },
              previewMode: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(HazardScreenerPage)));
      });

      const addressInput = container.querySelector('#hazard-address-autocomplete') as HTMLInputElement;
      assert.ok(addressInput, 'Address autocomplete input must render');

      await act(async () => {
        setNativeInputValue(dom, addressInput, '45 Main Road, Retreat');
      });

      // Wait for autocomplete debounce (300ms) + fetch
      await act(async () => {
        await new Promise((r) => setTimeout(r, 400));
      });

      const option = container.querySelector('[role="option"]') as HTMLElement | null;
      assert.ok(option, 'Autocomplete suggestion option must appear');

      await act(async () => {
        option.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      // Verify POST /api/environmental/risk was called with preview: true
      assert.equal(riskRequestBodies.length, 1);
      assert.equal(riskRequestBodies[0].preview, true);
      assert.equal(riskRequestBodies[0].parcelSg26, 'C01600070000123400000');

      // Verify all 5 headline cards render with Retreat Cape Flats & wildfire data
      const floodCard = container.querySelector('[data-testid="hazard-card-flood"]');
      const waterCard = container.querySelector('[data-testid="hazard-card-water-table"]');
      const coastalCard = container.querySelector('[data-testid="hazard-card-coastal"]');
      const wildfireCard = container.querySelector('[data-testid="hazard-card-wildfire"]');
      const blockersCard = container.querySelector('[data-testid="hazard-card-blockers"]');

      assert.ok(floodCard?.textContent?.includes('Keysers River'));
      assert.ok(waterCard?.textContent?.includes('< 1.5m (Shallow)'));
      assert.ok(coastalCard?.textContent?.includes('Inland parcel'));
      assert.ok(wildfireCard?.textContent?.includes('Buffer proximity'));
      assert.ok(wildfireCard?.textContent?.includes('NASA FIRMS'));
      assert.ok(blockersCard?.textContent?.includes('0 Active'));

      // Click primary unlock button -> opens lazy CommercialSnapshotCheckoutModal prefilled
      const unlockBtn = container.querySelector(
        '[data-testid="unlock-tier2-primary-btn"]',
      ) as HTMLButtonElement | null;
      assert.ok(unlockBtn, 'Primary Tier 2 unlock button must render');

      await act(async () => {
        unlockBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });

      const dialog = dom.window.document.querySelector('[role="dialog"]');
      assert.ok(dialog, 'Lazy CommercialSnapshotCheckoutModal dialog must open');
      const dialogText = dialog.textContent || '';
      assert.ok(dialogText.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
      assert.ok(dialogText.includes('1234'), 'Checkout modal must prefill erfNumber');
      assert.ok(dialogText.includes('Retreat'), 'Checkout modal must prefill suburb');
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('renders fail-closed UNAVAILABLE on wildfire timeout and graceful retry message on 429 without crashing other cards', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hazard-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    let riskMode: '504' | '429' = '504';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600070000567800000',
            erfNumber: '5678',
            suburb: 'Sea Point',
            municipality: 'City of Cape Town',
            zoning: 'GR2',
            extentM2: 600,
            address: '10 Beach Road, Sea Point',
            coordinates: [18.3827, -33.9168],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/environmental/risk')) {
        if (riskMode === '504') {
          return new Response(
            JSON.stringify({
              code: 'UPSTREAM_TIMEOUT',
              message: 'NASA FIRMS evidence is currently unavailable; no fire data was inferred.',
              data: {
                parcelSg26: 'C01600070000567800000',
                riskTier: 'UNAVAILABLE',
                wuiBoundaryStatus: 'unavailable',
                dataAvailability: 'unavailable',
                unavailableReason: 'timeout',
                provenance: {
                  source: 'NASA FIRMS',
                  evidenceTier: 'Tier 1',
                  attribution: 'NASA FIRMS VIIRS / MODIS Active Fire Data',
                  queriedAt: '2026-12-29T10:00:00.000Z',
                  queryWindowHours: 72,
                },
                previewMode: true,
              },
            }),
            { status: 504, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            code: 'RATE_LIMITED',
            message: 'Guest wildfire preview rate limit reached.',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(HazardScreenerPage)));
      });

      const erfInput = container.querySelector('#hazard-erf-input') as HTMLInputElement;
      const lookupBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes('Look Up Parcel'),
      )!;

      await act(async () => {
        setNativeInputValue(dom, erfInput, '5678');
      });
      await act(async () => {
        lookupBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      // 504 timeout -> fail-closed UNAVAILABLE while coastal & blocker cards stay intact
      const wildfireBadge = container.querySelector('[data-testid="wildfire-tier-badge"]');
      const wildfireCard = container.querySelector('[data-testid="hazard-card-wildfire"]');
      const coastalCard = container.querySelector('[data-testid="hazard-card-coastal"]');
      const blockersCard = container.querySelector('[data-testid="hazard-card-blockers"]');

      assert.equal(wildfireBadge?.textContent?.trim(), 'UNAVAILABLE');
      assert.ok(wildfireCard?.textContent?.includes('No fire-free status was inferred'));
      assert.ok(coastalCard?.textContent?.includes('High coastal exposure (< 100 m)'));
      assert.ok(blockersCard?.textContent?.includes('1 Active'));

      // Retry when rate-limited (429) -> clear retry message without crashing other cards
      riskMode = '429';
      const retryBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes('Retry Wildfire Preview'),
      )!;
      assert.ok(retryBtn, 'Retry Wildfire Preview button must render on unavailable state');

      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      assert.equal(
        container.querySelector('[data-testid="wildfire-tier-badge"]')?.textContent?.trim(),
        'RATE LIMITED',
      );
      assert.ok(
        container.querySelector('[data-testid="hazard-card-coastal"]')?.textContent?.includes('High coastal exposure'),
      );
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('surfaces provincial screening notice for parcels outside the City of Cape Town metro', async () => {
    const { dom, restore } = setupJsdom('http://localhost/hazard-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(HazardScreenerPage)));
      });

      const suburbInput = container.querySelector('#hazard-suburb-input') as HTMLInputElement;
      const municipalityInput = container.querySelector(
        '#hazard-municipality-input',
      ) as HTMLInputElement;
      const screenManuallyBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes('Screen Manually'),
      )!;

      await act(async () => {
        setNativeInputValue(dom, suburbInput, 'Stellenbosch Central');
        setNativeInputValue(dom, municipalityInput, 'Stellenbosch Municipality');
      });
      await act(async () => {
        screenManuallyBtn.click();
      });

      const provincialNotice = container.querySelector(
        '[data-testid="provincial-screening-notice"]',
      );
      assert.ok(provincialNotice, 'Provincial screening notice must render for non-CoCT parcels');
      assert.ok(
        provincialNotice.textContent?.includes('outside the Cape Flats aquifer'),
      );
      assert.ok(
        container
          .querySelector('[data-testid="hazard-card-water-table"]')
          ?.textContent?.includes('Unverified (Provincial)'),
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
