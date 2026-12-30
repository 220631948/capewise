/**
 * ============================================================
 * FILE: src/pages/__tests__/FarmScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom DOM tests for the public /farm-screener
 *   route (FarmScreenerPage), verifying unauthenticated search, portion
 *   disambiguation, zero-match fail-closed notice, SALA + DWS WARMS display,
 *   PLAN_CATALOG Team/Enterprise upsell, PROVINCIAL_FARM checkout modal launch
 *   with locked farm metadata & POPIA notice, and bundle boundary hygiene.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { FarmScreenerPage } from '@/pages/FarmScreenerPage';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

function installDom(url = 'http://localhost:3000/farm-screener') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }
  const prevNavigator = globalThis.navigator;

  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });

  return {
    dom,
    cleanup: () => {
      dom.window.close();
      for (const key of keys) {
        g[key] = saved.get(key);
      }
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
      });
    },
  };
}

async function flushPromises(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

describe('FarmScreenerPage public route', () => {
  it('renders initial SSR shell with Team and Enterprise PLAN_CATALOG upsell and zero server-only imports', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/farm-screener'] },
        React.createElement(FarmScreenerPage)
      )
    );

    assert.ok(html.includes('Western Cape Farm SALA'));
    assert.ok(html.includes('Team Workspace'));
    assert.ok(html.includes('Enterprise Workspace'));
    assert.ok(html.includes(String(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(html.includes(String(PLAN_CATALOG.team.exportQuota)));
    assert.ok(html.includes('/sign-up?plan=team'));
    assert.ok(html.includes('/pilot?plan=enterprise'));

    // Static hygiene: never import provincialFarmDossierSeal (node:crypto) and keep checkout modal lazy
    const pageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/FarmScreenerPage.tsx'),
      'utf-8'
    );
    assert.strictEqual(
      /from\s+['"][^'"]*provincialFarmDossierSeal/.test(pageSource),
      false,
      'FarmScreenerPage must not import server-only provincialFarmDossierSeal'
    );
    assert.ok(pageSource.includes("lazy(() =>\n  import('@/components/commercial/CommercialSnapshotCheckoutModal')"));
  });

  it('hydrates ?key= query param, renders SALA & DWS WARMS screening, and opens PROVINCIAL_FARM checkout with locked farm metadata and POPIA notice', async () => {
    const { dom, cleanup } = installDom(
      'http://localhost:3000/farm-screener?key=W053C009000000000162000440'
    );
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/farm-screener?key=W053C009000000000162000440'] },
            React.createElement(FarmScreenerPage)
          )
        );
      });
      await flushPromises();

      const text = container.textContent ?? '';
      assert.ok(text.includes('BEAUFORT WEST Farm'), 'Should render resolved farm name');
      assert.ok(text.includes('W053C009000000000162000440'), 'Should display PRCL_KEY');
      assert.ok(text.includes('SALA Act 70 of 1970 Screening'), 'Should display SALA screening');
      assert.ok(text.includes('DWS WARMS'), 'Should display DWS WARMS checklist');
      assert.ok(text.includes(getPopiaWarrantyNotice()), 'Should display POPIA warranty notice');
      assert.ok(
        text.includes(String(DOSSIER_TIERS.PROVINCIAL_FARM.priceZar)),
        'Should display PROVINCIAL_FARM price'
      );

      // Click primary CTA to open lazy CommercialSnapshotCheckoutModal
      const cta = container.querySelector(
        '[data-testid="buy-provincial-farm-dossier-cta"]'
      ) as HTMLButtonElement | null;
      assert.ok(cta, 'Buy Provincial Farm Dossier CTA should be rendered');

      await act(async () => {
        cta!.click();
      });
      await flushPromises(10);

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes(DOSSIER_TIERS.PROVINCIAL_FARM.shortLabel),
        'Checkout modal should be pre-selected to PROVINCIAL_FARM'
      );
      assert.ok(
        bodyText.includes('W053C009000000000162000440'),
        'Checkout modal should lock the resolved farm PRCL_KEY'
      );
      assert.ok(
        bodyText.includes(getPopiaWarrantyNotice()),
        'Checkout modal should display POPIA warranty notice'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('shows honest fail-closed notice with /pilot and /support links on zero matches', async () => {
    const { dom, cleanup } = installDom(
      'http://localhost:3000/farm-screener?q=NONEXISTENT_FARM_XYZ_999999'
    );
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/farm-screener?q=NONEXISTENT_FARM_XYZ_999999'] },
            React.createElement(FarmScreenerPage)
          )
        );
      });
      await flushPromises();

      const zeroPanel = container.querySelector('[data-testid="farm-screener-zero-matches"]');
      assert.ok(zeroPanel, 'Zero-match fail-closed panel should render');
      const text = zeroPanel!.textContent ?? '';
      assert.ok(text.includes('fails closed'));
      assert.ok(zeroPanel!.querySelector('a[href="/pilot"]'), 'Should link to /pilot');
      assert.ok(zeroPanel!.querySelector('a[href="/support"]'), 'Should link to /support');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
