/**
 * ============================================================
 * FILE: src/pages/__tests__/SellReadyPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and guardrail unit tests for SellReadyPage
 *   (/sell-ready): Section 118 advance rates clearance buffer, provisional
 *   Annexure 6 utility gating, 5-CoC readiness checklist with registry
 *   citations, URL query sync, lazy R199/R450 checkout modal launch with
 *   POPIA notice, and conveyancer Team CTA catalog values.
 * CHANGE NOTES:
 *   - 2026-12-31: Bind globalThis.HTMLFormElement in setupJsdom so Radix Switch
 *     form-reset effects do not throw ReferenceError under Node JSDOM.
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
import { AuthContext } from '@/contexts/AuthContext';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

let cachedSellReadyPage: typeof import('@/pages/SellReadyPage').SellReadyPage | null = null;

/**
 * Defer importing SellReadyPage until a DOM is attached for initial module
 * evaluation so @radix-ui/utils (pulled in via Switch / Dialog) caches
 * canUseDOM === true while keeping SSR tests running without global window/document.
 */
async function loadSellReadyPage() {
  if (cachedSellReadyPage) return cachedSellReadyPage;

  const g = globalThis as Record<string, unknown>;
  const needsBootstrapDom = typeof g.window === 'undefined' || typeof g.document === 'undefined';
  const prevWindow = g.window;
  const prevDocument = g.document;
  let bootstrapDom: JSDOM | null = null;

  if (needsBootstrapDom) {
    bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/sell-ready',
    });
    g.window = bootstrapDom.window;
    g.document = bootstrapDom.window.document;
  }

  try {
    const mod = await import('@/pages/SellReadyPage');
    cachedSellReadyPage = mod.SellReadyPage;
    return cachedSellReadyPage;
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

describe('SellReadyPage Unit & Interactive Suite', () => {
  it('renders guest /sell-ready screen via SSR with Section 118 buffer, provisional utility notice, 5 CoCs, POPIA notice, and Team plan catalog values', async () => {
    const SellReadyPage = await loadSellReadyPage();
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(SellReadyPage))
    );

    assert.ok(html.includes('Section 118'));
    assert.ok(html.includes('Municipal Systems Act (Act 32 of 2000) Section 118'));
    assert.ok(html.includes('City of Cape Town Water By-law (2010, as amended) Section 14'));
    assert.ok(html.includes('Electrical Installation Regulations'));
    assert.ok(html.includes('Pressure Equipment Regulations'));
    assert.ok(html.includes('Electrical Machinery Regulations'));
    assert.ok(html.includes('Western Cape Conveyancing Practice'));
    assert.ok(html.includes('Provisional — Excluded from Verified Totals'));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
    assert.ok(html.includes(`${PLAN_CATALOG.team.maxUsers} workspace seats`));
    assert.ok(html.includes(`${PLAN_CATALOG.team.exportQuota} monthly dossier`));
    assert.ok(html.includes(String(PLAN_CATALOG.team.monthlyPriceZar)));
    assert.ok(html.includes('/sign-up?plan=team'));
    assert.ok(!html.includes('/register-tenant'));
    assert.ok(html.includes('/#pricing'));
  });

  it('routes Team workspace CTA by auth role (billing admin vs signed-in non-admin) without linking to /register-tenant', async () => {
    const SellReadyPage = await loadSellReadyPage();

    const adminAuth = {
      user: { uid: 'admin-1', email: 'admin@firm.co.za' },
      role: 'tenant_admin',
      hasPermission: (perm: string) => perm === 'manage_billing',
    } as unknown as React.ContextType<typeof AuthContext>;

    const adminHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: adminAuth },
        React.createElement(MemoryRouter, null, React.createElement(SellReadyPage))
      )
    );
    assert.ok(adminHtml.includes('/app/settings?tab=billing&amp;plan=team'));
    assert.ok(adminHtml.includes('Choose Team'));
    assert.ok(!adminHtml.includes('/register-tenant'));

    const memberAuth = {
      user: { uid: 'member-1', email: 'agent@firm.co.za' },
      role: 'standard_user',
      hasPermission: () => false,
    } as unknown as React.ContextType<typeof AuthContext>;

    const memberHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: memberAuth },
        React.createElement(MemoryRouter, null, React.createElement(SellReadyPage))
      )
    );
    assert.ok(memberHtml.includes('href="/app/map"'));
    assert.ok(memberHtml.includes('Open workspace'));
    assert.ok(memberHtml.includes('Ask your workspace admin'));
    assert.ok(!memberHtml.includes('/app/settings'));
    assert.ok(!memberHtml.includes('/register-tenant'));
  });

  it('prefills valuation, advance window, CoC toggles, Erf, and suburb from URL query parameters', async () => {
    const SellReadyPage = await loadSellReadyPage();
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/sell-ready?val=5000000&cat=residential&months=5&gas=1&fence=1&water=borehole&beetle=0&erf=4512&suburb=Sea+Point',
          ],
        },
        React.createElement(SellReadyPage)
      )
    );

    assert.ok(html.includes('5-Month Rates Buffer'));
    assert.ok(html.includes('Erf 4512 (Sea Point)'));
    assert.ok(html.includes('Verify Municipal Connection'));
    assert.ok(html.includes('Excluded by Seller Toggle'));
  });

  it('jsdom: updates buffer, CoCs, and URL search params immediately on interaction and launches lazy checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/sell-ready?erf=8810&suburb=Claremont');
    const { createRoot } = await import('react-dom/client');
    const SellReadyPage = await loadSellReadyPage();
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
            { initialEntries: ['/sell-ready?erf=8810&suburb=Claremont'] },
            React.createElement(LocationSpy),
            React.createElement(SellReadyPage)
          )
        );
      });

      // Switch advance collection window to 5 months
      const fiveMoBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => btn.textContent?.trim() === '5 mo'
      );
      assert.ok(fiveMoBtn, '5 mo button must render');

      await act(async () => {
        fiveMoBtn.click();
      });
      assert.ok(container.textContent?.includes('5-Month Rates Buffer'));
      assert.ok(latestSearch.includes('months=5'));

      // Toggle Gas Appliances on
      const gasSwitch = container.querySelector(
        '#sell-ready-gas-switch'
      ) as HTMLButtonElement | null;
      assert.ok(gasSwitch, 'Gas switch must render');

      await act(async () => {
        gasSwitch.click();
      });
      assert.strictEqual(gasSwitch.getAttribute('aria-checked'), 'true');
      assert.ok(latestSearch.includes('gas=1'));

      // Click R199 Seller Pack button to mount lazy CommercialSnapshotCheckoutModal
      const tier1Btn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => btn.textContent?.includes(`Order ${DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel}`)
      );
      assert.ok(tier1Btn, 'Tier 1 Seller Pack checkout button must render');

      await act(async () => {
        tier1Btn.click();
      });

      const popiaNotice = getPopiaWarrantyNotice();
      let dialogText = dom.window.document.body.textContent ?? '';
      const modalDeadline = Date.now() + 2000;
      while (
        !(
          (dialogText.includes('Commercial Checkout') || dialogText.includes('8810')) &&
          dialogText.includes(popiaNotice)
        ) &&
        Date.now() < modalDeadline
      ) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        dialogText = dom.window.document.body.textContent ?? '';
      }

      assert.ok(dialogText.includes('Commercial Checkout') || dialogText.includes('8810'));
      assert.ok(dialogText.includes(popiaNotice));
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('enforces lazy route registration, plain-English citations, and no hardcoded prices', () => {
    const appSrc = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes("import('@/pages/SellReadyPage')"));
    assert.ok(appSrc.includes('path="/sell-ready"'));

    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/SellReadyPage.tsx'), 'utf8');
    assert.ok(pageSrc.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"));
    assert.ok(!/from\s+['"]@\/services\/SpatialComputationService['"]/.test(pageSrc));
    assert.ok(!/§\s*\d+/.test(pageSrc), 'SellReadyPage must spell out Section numbers in plain English');
    assert.ok(pageSrc.includes('DOSSIER_TIERS'));
    assert.ok(pageSrc.includes('PLAN_CATALOG'));
  });
});
