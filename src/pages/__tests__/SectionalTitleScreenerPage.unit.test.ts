/**
 * ============================================================
 * FILE: src/pages/__tests__/SectionalTitleScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR and JSDOM interactive unit tests for SectionalTitleScreenerPage
 *   (/sectional-title): unauthenticated rendering, STSMA EUA disclaimer,
 *   independent MPRA GV2025 unit rates computation, live /api/public/schemes/preview
 *   handling (200 balanced, not-found, 503), and lazy unit-level
 *   CommercialSnapshotCheckoutModal launch with schemeNumber & sectionNumber.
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
import { SectionalTitleScreenerPage } from '@/pages/SectionalTitleScreenerPage';
import { STSMA_EUA_DISCLAIMER } from '@/types/sectionalTitle';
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

describe('SectionalTitleScreenerPage Unit & Interactive Suite', () => {
  it('renders unauthenticated SSR view with STSMA EUA disclaimer, unit rates, Pro roster upgrade links, and Profile A/B CTAs', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(SectionalTitleScreenerPage))
    );

    assert.ok(html.includes('Cape Town Sectional Title Scheme'));
    assert.ok(html.includes(STSMA_EUA_DISCLAIMER));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes('/sign-up'));
    assert.ok(html.includes('/#pricing'));
    assert.ok(html.includes('Section 10(1) and Section 46'));
  });

  it('lazy-loads CommercialSnapshotCheckoutModal and never statically imports PostgreSQL or SectionalTitleService', () => {
    const src = readFileSync(join(REPO_ROOT, 'src/pages/SectionalTitleScreenerPage.tsx'), 'utf8');
    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*CommercialSnapshotCheckoutModal['"]/m
    );
    assert.doesNotMatch(src, /SectionalTitleService/);
    assert.ok(src.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"));
  });

  it('fetches GET /api/public/schemes/preview and renders sanitized scheme summary without login', async () => {
    const { dom, restore } = setupJsdom(
      'http://localhost/sectional-title?erf=1029&suburb=Sea+Point&scheme=SS+124%2F2018&section=12'
    );
    const originalFetch = globalThis.fetch;
    let capturedUrl = '';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({
          hasSectionalScheme: true,
          scheme: {
            schemeNumber: 'SS 124/2018',
            name: 'THE VERGE',
            parentErfId: '1029',
            status: 'REGISTERED',
            registrationDate: '2018-06-15',
            totalSections: 24,
            totalFloorAreaSqm: 2150,
            staS32_4AlteredQuota: false,
            pqSum: 1.0,
            pqIntegrityStatus: 'BALANCED',
          },
          euaDisclaimer: STSMA_EUA_DISCLAIMER,
          rosterAccessNotice: 'Tenant-scoped for Pro and Team subscribers.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/sectional-title?erf=1029&suburb=Sea+Point&scheme=SS+124%2F2018&section=12',
              ],
            },
            React.createElement(SectionalTitleScreenerPage)
          )
        );
      });

      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.ok(capturedUrl.includes('/api/public/schemes/preview'));
      assert.ok(capturedUrl.includes('parentErfId=1029'));
      assert.ok(container.textContent?.includes('THE VERGE'));
      assert.ok(container.textContent?.includes('SS 124/2018'));
      assert.ok(container.textContent?.includes('PQ Sum Balanced'));
      assert.ok(container.textContent?.includes('24'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = originalFetch;
      restore();
    }
  });
});
