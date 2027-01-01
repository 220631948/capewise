/**
 * ============================================================
 * FILE: src/pages/__tests__/WayleaveScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and compliance guardrail tests for
 *   WayleaveScreenerPage (/wayleave-screener): 3 route input modes (presets,
 *   pasted WGS84 LineString validated by validateCorridorLineString, and
 *   /app/map?tool=corridor deep-link), free teaser metrics & fail-closed
 *   unverified badges, blurred gated BoQ/conflict preview with single primary
 *   checkout CTA, lazy CorridorCheckoutAdapterModal (PayFast +
 *   CREDIT_PACK_CATALOG pack_5/pack_15/pack_50), and secondary B2B upsell
 *   panel (PLAN_CATALOG.team & PLAN_CATALOG.enterprise -> /pilot).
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
import { WayleaveScreenerPage } from '@/pages/WayleaveScreenerPage';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { CORRIDOR_WAYLEAVE_DISCLAIMER } from '@/services/corridor/corridorWayleaveService';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';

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

function setNativeTextareaValue(dom: JSDOM, el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLTextAreaElement.prototype,
    'value',
  )?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('WayleaveScreenerPage Unit & Interactive Suite', () => {
  it('renders SSR free teaser card, blurred gated preview with single primary CTA, B2B upsell panel, and disclaimer', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(WayleaveScreenerPage)),
    );

    // Hero & Free Teaser Card
    assert.ok(html.includes('Cape Town Corridor Wayleave'));
    assert.ok(html.includes('Geodesic Trench Length'));
    assert.ok(html.includes('Aggregate Homes Passed'));
    assert.ok(html.includes('Railway Reserve'));
    assert.ok(html.includes('Wetlands &amp; Watercourses'));
    assert.ok(html.includes('Heritage Protection'));
    assert.ok(html.includes('Electricity Substations'));

    // Blurred gated preview + single primary checkout CTA
    assert.ok(html.includes('blur-sm'));
    assert.ok(html.includes(`Unlock Corridor Dossier (${DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel})`));

    // Secondary B2B upsell reading PLAN_CATALOG.team and PLAN_CATALOG.enterprise -> /pilot
    assert.ok(html.includes(`${PLAN_CATALOG.team.name} Workspace`));
    assert.ok(html.includes(`${PLAN_CATALOG.enterprise.name} Workspace`));
    assert.ok(html.includes('/pilot?intent=team_workspace&amp;plan=team&amp;source=wayleave_screener'));
    assert.ok(
      html.includes('/pilot?intent=team_workspace&amp;plan=enterprise&amp;source=wayleave_screener'),
    );

    // Disclaimer
    assert.ok(html.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));
  });

  it('supports all 3 input modes, preserves fail-closed unverified badges, validates pasted coords, and opens lazy checkout modal with CREDIT_PACK_CATALOG', async () => {
    const { dom, restore } = setupJsdom('http://localhost/wayleave-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(typeof input === 'string' ? input : input.toString());
      // Address points: 2 inside corridor
      if (url.includes('ODP_SPLIT_6') && url.includes('/1/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4664, -33.9742] },
                properties: { OBJECTID: 1 },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4682, -33.9675] },
                properties: { OBJECTID: 2 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      // Railway: conflict
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4664, -33.9742] },
                properties: { LINE_NAME: 'Southern Line' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      // Heritage: upstream 503 -> must fail-closed to 'unverified'
      if (url.includes('ODP_SPLIT_3') && url.includes('/3/query')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      // Other layers: clear (empty FeatureCollection)
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, null, React.createElement(WayleaveScreenerPage)),
        );
        await new Promise((r) => setTimeout(r, 40));
      });

      // Verify free teaser card shows conflict for railway and fail-closed Unverified for heritage
      const railwayCard = container.querySelector('[data-testid="teaser-layer-railway"]');
      const heritageCard = container.querySelector('[data-testid="teaser-layer-heritage"]');
      const wetlandsCard = container.querySelector('[data-testid="teaser-layer-wetlands"]');
      assert.ok(railwayCard?.textContent?.includes('Conflict'));
      assert.ok(heritageCard?.textContent?.includes('Unverified'));
      assert.ok(wetlandsCard?.textContent?.includes('Clear'));

      // Switch to Paste WGS84 mode and test coordinate validation rejection of [0, 0]
      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const pasteModeBtn = buttons.find((b) => b.textContent?.includes('Paste WGS84'));
      assert.ok(pasteModeBtn);
      await act(async () => {
        pasteModeBtn.click();
      });

      const textarea = container.querySelector('#wayleave-coords-textarea') as HTMLTextAreaElement;
      assert.ok(textarea);
      await act(async () => {
        setNativeTextareaValue(dom, textarea, '[[18.4648, -33.9806], [0, 0]]');
      });

      const submitBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => b.textContent?.includes('Validate & Screen Pasted Route'));
      assert.ok(submitBtn);
      await act(async () => {
        submitBtn.click();
      });
      assert.ok(container.textContent?.includes('[0, 0]'));

      // Switch to Draw on Map mode and verify deep-link to /app/map?tool=corridor
      const drawModeBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => b.textContent?.includes('Draw on Map'));
      assert.ok(drawModeBtn);
      await act(async () => {
        drawModeBtn.click();
      });
      const mapLink = container.querySelector(
        '[data-testid="wayleave-draw-map-link"]',
      ) as HTMLAnchorElement;
      assert.ok(mapLink);
      assert.equal(mapLink.getAttribute('href'), '/app/map?tool=corridor');

      // Click single primary checkout CTA to lazy-load CorridorCheckoutAdapterModal
      const checkoutCta = container.querySelector(
        '[data-testid="wayleave-primary-checkout-cta"]',
      ) as HTMLButtonElement;
      assert.ok(checkoutCta);
      await act(async () => {
        checkoutCta.click();
        await new Promise((r) => setTimeout(r, 60));
      });

      const docText = dom.window.document.body.textContent ?? '';
      assert.ok(docText.includes(CREDIT_PACK_CATALOG.pack_5.name));
      assert.ok(docText.includes(CREDIT_PACK_CATALOG.pack_15.name));
      assert.ok(docText.includes(CREDIT_PACK_CATALOG.pack_50.name));
      assert.ok(docText.includes('Continue to PayFast Checkout'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = originalFetch;
      restore();
    }
  });

  it('enforces lazy checkout/pdf boundaries, zero hardcoded ZAR prices, and untouched compliance flags', () => {
    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/WayleaveScreenerPage.tsx'), 'utf8');
    const adapterSrc = readFileSync(
      join(REPO_ROOT, 'src/components/corridor/CorridorCheckoutAdapterModal.tsx'),
      'utf8',
    );
    const upsellSrc = readFileSync(
      join(REPO_ROOT, 'src/components/corridor/CorridorB2BUpsellPanel.tsx'),
      'utf8',
    );

    // Lazy-loaded checkout modal & no static pdf-lib import
    assert.ok(pageSrc.includes("lazy(() =>\n  import('@/components/corridor/CorridorCheckoutAdapterModal')"));
    assert.ok(!/^\s*import\s+.*from\s+['"]pdf-lib['"]/m.test(pageSrc));

    // Zero hardcoded ZAR price literals (e.g. R199, R450, R495, R660, R1,185, R1,990, R2,950)
    for (const src of [pageSrc, adapterSrc, upsellSrc]) {
      assert.ok(
        !/\bR\s?\d[\d,]*\b/.test(src),
        'Wayleave UI files must never hardcode ZAR price literals',
      );
    }

    // Compliance flags remain false
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });
});
