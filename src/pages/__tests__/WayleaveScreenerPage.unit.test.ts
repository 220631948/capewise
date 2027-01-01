/**
 * ============================================================
 * FILE: src/pages/__tests__/WayleaveScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and guardrail unit tests for
 *   WayleaveScreenerPage (/wayleave-screener) and CorridorWayleavePanel:
 *   unauthenticated access, preset & pasted WGS84 coordinate validation
 *   (including Null Island [0, 0] rejection without calling upstream GIS),
 *   fail-closed 'Unverified' rendering, blurred conflict & BoQ gating,
 *   lazy CorridorDossierCheckoutModal launch with buyer email + disclaimer
 *   gate + CREDIT_PACK_CATALOG display, unlocked PDF/CSV downloads, and
 *   B2B Team/Enterprise /pilot prefill CTAs.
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
import { CorridorWayleavePanel } from '@/components/map/corridor/CorridorWayleavePanel';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  computeCorridorGeometry,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';
import {
  WAYLEAVE_CORRIDOR_PRESETS,
  formatZarAmount,
} from '@/services/corridor/corridorWayleaveExport';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';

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

function setNativeValue(
  dom: JSDOM,
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function buildMockGisResponse(features: unknown[]) {
  return new Response(JSON.stringify({ type: 'FeatureCollection', features }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('WayleaveScreenerPage & CorridorWayleavePanel Unit & Interactive Suite', () => {
  it('renders /wayleave-screener via SSR for unauthenticated visitors with presets, B2B plans from planCatalog, and disclaimer', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(WayleaveScreenerPage)),
    );

    assert.ok(html.includes('Cape Town Corridor Wayleave'));
    assert.ok(html.includes(WAYLEAVE_CORRIDOR_PRESETS[0].name));
    assert.ok(html.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));
    assert.ok(html.includes(formatZarAmount(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(html.includes(formatZarAmount(PLAN_CATALOG.enterprise.monthlyPriceZar)));
    assert.ok(html.includes(formatZarAmount(CREDIT_PACK_CATALOG.pack_5.priceZar)));
    assert.ok(html.includes('/pilot?'));
  });

  it('keeps CorridorDossierCheckoutModal lazy-loaded in WayleaveScreenerPage and CorridorWayleavePanel', () => {
    const pageSrc = readFileSync(
      join(REPO_ROOT, 'src/pages/WayleaveScreenerPage.tsx'),
      'utf8',
    );
    const panelSrc = readFileSync(
      join(REPO_ROOT, 'src/components/map/corridor/CorridorWayleavePanel.tsx'),
      'utf8',
    );
    assert.ok(
      pageSrc.includes("import('@/components/commercial/CorridorDossierCheckoutModal')"),
      'WayleaveScreenerPage must lazy-load CorridorDossierCheckoutModal',
    );
    assert.ok(
      panelSrc.includes("import('@/components/commercial/CorridorDossierCheckoutModal')"),
      'CorridorWayleavePanel must lazy-load CorridorDossierCheckoutModal',
    );
  });

  it('rejects Null Island [0, 0] pasted coordinates without calling upstream GIS, preserves fail-closed Unverified, gates details behind blur, and unlocks via checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/wayleave-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input.toString();
      const url = decodeURIComponent(rawUrl);
      requestedUrls.push(url);

      if (url.includes('/api/commercial/checkout/snapshot')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        assert.strictEqual(body.buyerEmail, 'planner@fibre.co.za');
        assert.strictEqual(body.metadata?.workflow, 'wayleave_corridor_dossier');
        return new Response(
          JSON.stringify({
            sessionId: 'sess-wl-1',
            sealId: 'seal-wl-1',
            shortCode: 'CW-WL-2026',
            entitlementToken: 'ent-token-demo',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      // Simulate wetlands failing (503) to verify fail-closed 'Unverified'
      if (url.toLowerCase().includes('wetland')) {
        return new Response('Upstream error', { status: 503 });
      }

      // Address points inside Century City preset corridor
      if (url.includes('ODP_SPLIT_12') && url.includes('/1/')) {
        return buildMockGisResponse([
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.5116, -33.8924] },
            properties: { OBJECTID: 1 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.5117, -33.8924] },
            properties: { OBJECTID: 2 },
          },
        ]);
      }

      // Railway intersecting feature
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/')) {
        return buildMockGisResponse([
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.5115, -33.8920],
                [18.5117, -33.8928],
              ],
            },
            properties: { LINE_NAME: 'Monte Vista Rail Crossing' },
          },
        ]);
      }

      return buildMockGisResponse([]);
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/wayleave-screener'] },
            React.createElement(WayleaveScreenerPage),
          ),
        );
      });

      // 1. Switch to Paste WGS84 mode and enter Null Island [0, 0]
      const pasteTab = container.querySelector('[data-testid="wayleave-mode-paste"]') as HTMLButtonElement;
      await act(async () => {
        pasteTab.click();
      });

      const textarea = container.querySelector('[data-testid="wayleave-coordinates-input"]') as HTMLTextAreaElement;
      await act(async () => {
        setNativeValue(dom, textarea, '[[0, 0], [18.5116, -33.8924]]');
      });

      const runBtn = container.querySelector('[data-testid="wayleave-run-screen-btn"]') as HTMLButtonElement;
      await act(async () => {
        runBtn.click();
      });

      const validationErr = container.querySelector('[data-testid="wayleave-validation-error"]');
      assert.ok(validationErr?.textContent?.includes('Null-Island'), 'Null Island must trigger validation error');
      assert.strictEqual(requestedUrls.length, 0, 'Invalid coordinates must not call upstream GIS endpoints');

      // 2. Switch back to Preset mode and run screening
      const presetTab = container.querySelector('[data-testid="wayleave-mode-preset"]') as HTMLButtonElement;
      await act(async () => {
        presetTab.click();
      });

      const runPresetBtn = container.querySelector('[data-testid="wayleave-run-screen-btn"]') as HTMLButtonElement;
      await act(async () => {
        runPresetBtn.click();
      });

      // Wait for async screening completion
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.ok(requestedUrls.length >= 6, 'Preset screening must query GIS layers');
      const freeTeaser = container.querySelector('[data-testid="wayleave-free-teaser"]');
      assert.ok(freeTeaser, 'Free teaser summary must render');
      assert.ok(
        container.querySelector('[data-testid="wayleave-layer-badge-wetlands"]')?.textContent?.includes('Unverified'),
        'Failed wetlands layer must render fail-closed Unverified badge',
      );
      assert.ok(
        container.querySelector('[data-testid="wayleave-layer-badge-railway"]')?.textContent?.includes('Conflict'),
        'Intersecting railway layer must render Conflict badge',
      );

      // 3. Itemized breakdown must be blurred before entitlement verification
      const gatedContent = container.querySelector('[data-testid="wayleave-gated-content"]');
      assert.ok(gatedContent?.className.includes('blur-sm'), 'Gated content must be blurred while locked');

      // 4. Open lazy-loaded checkout modal
      const checkoutCta = container.querySelector('[data-testid="wayleave-primary-checkout-cta"]') as HTMLButtonElement;
      await act(async () => {
        checkoutCta.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const modalEmail = dom.window.document.querySelector('#wayleave-checkout-email') as HTMLInputElement | null;
      const modalAck = dom.window.document.querySelector('#wayleave-checkout-acknowledge') as HTMLInputElement | null;
      const modalSubmit = dom.window.document.querySelector('[data-testid="wayleave-checkout-submit"]') as HTMLButtonElement | null;

      assert.ok(modalEmail && modalAck && modalSubmit, 'Lazy checkout modal inputs must render');
      assert.strictEqual(modalSubmit.disabled, true, 'Checkout submit must be disabled until email + disclaimer acknowledged');
      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-credit-pack-pack_5"]'),
        'Checkout modal must display CREDIT_PACK_CATALOG pack_5',
      );
      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-credit-pack-pack_15"]'),
        'Checkout modal must display CREDIT_PACK_CATALOG pack_15',
      );
      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-credit-pack-pack_50"]'),
        'Checkout modal must display CREDIT_PACK_CATALOG pack_50',
      );

      // Fill email + check disclaimer acknowledgment
      await act(async () => {
        setNativeValue(dom, modalEmail, 'planner@fibre.co.za');
        modalAck.click();
      });
      assert.strictEqual(modalSubmit.disabled, false, 'Checkout submit must enable after valid email + disclaimer');

      // Submit checkout
      const modalForm = modalSubmit.closest('form') as HTMLFormElement;
      await act(async () => {
        modalForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-checkout-confirmed"]'),
        'Checkout confirmation state must render after entitlement verification',
      );
      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-modal-download-pdf"]'),
        'PDF download button must unlock in modal',
      );
      assert.ok(
        dom.window.document.querySelector('[data-testid="wayleave-modal-download-csv"]'),
        'CSV download button must unlock in modal',
      );

      // Itemized table on page should now be unblurred
      const unlockedContent = container.querySelector('[data-testid="wayleave-gated-content"]');
      assert.ok(!unlockedContent?.className.includes('blur-sm'), 'Gated content must unblur after entitlement verification');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = originalFetch;
      restore();
    }
  });

  it('renders paid dossier checkout CTA and B2B Team/Enterprise /pilot links in CorridorWayleavePanel', () => {
    const geometry = computeCorridorGeometry(WAYLEAVE_CORRIDOR_PRESETS[0].coordinates, 15);
    const mockResult: CorridorWayleaveScreeningResult = {
      corridorName: 'Test Corridor',
      geometry,
      homesPassedCount: 85,
      homesPassedPerKm: 60.7,
      homesPassedStatus: 'verified',
      homesPassedError: null,
      roadSegmentCount: 10,
      roadStatus: 'verified',
      roadError: null,
      conflicts: [
        {
          key: 'railway',
          label: 'Railway Reserve',
          datasetName: 'CoCT Railway Network',
          datasetUrl: 'https://example.test/railway',
          status: 'unverified',
          overlapCount: 0,
          nearestDistanceMeters: null,
          markers: [],
          retrievedAt: '2026-12-31T10:00:00.000Z',
          errorReason: 'Timeout',
        },
      ],
      conflictMarkers: [],
      hasAnyConflict: false,
      hasUnverifiedLayers: true,
      retrievedAt: '2026-12-31T10:00:00.000Z',
      disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
    };

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(CorridorWayleavePanel, {
          coordinates: WAYLEAVE_CORRIDOR_PRESETS[0].coordinates,
          halfWidthMeters: 15,
          onHalfWidthChange: () => {},
          isDrawingLine: false,
          onStartDrawLine: () => {},
          isScreening: false,
          screeningError: null,
          result: mockResult,
          onRescreen: () => {},
          onClear: () => {},
          onClose: () => {},
        }),
      ),
    );

    assert.ok(html.includes('corridor-panel-checkout-cta'), 'CorridorWayleavePanel must include paid dossier checkout CTA');
    assert.ok(html.includes('corridor-b2b-upsell-compact'), 'CorridorWayleavePanel must include B2B upsell card');
    assert.ok(html.includes(formatZarAmount(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(html.includes(formatZarAmount(PLAN_CATALOG.enterprise.monthlyPriceZar)));
    assert.ok(html.includes('/pilot?intent=team_workspace'));
    assert.ok(html.includes('Unverified'));
    assert.ok(html.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));
  });
});
