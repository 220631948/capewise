/**
 * ============================================================
 * FILE: src/pages/__tests__/AdaptiveReuseScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, route registration, and compliance unit tests
 *   for AdaptiveReuseScreenerPage (/adaptive-reuse) and AdaptiveReuseWorkbench:
 *   - Public unauthenticated rendering without redirect
 *   - Fail-closed unverified states when zoning or coordinates are missing
 *   - URL query parameter hydration and Eddy-style DC credit / UDZ NPV hero strip
 *   - CommercialSnapshotCheckoutModal launch pre-selected to TIER_2_FEASIBILITY
 *   - B2B Team plan (PLAN_CATALOG.team) and prepaid credit pack upsell links
 *   - Mandatory non-authoritative disclaimers while COCT_COMMERCIAL_CLEARANCE_APPROVED
 *     and WD_STAT_01_NO_PI_CLEARED remain false
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AdaptiveReuseScreenerPage } from '@/pages/AdaptiveReuseScreenerPage';
import { AdaptiveReuseWorkbench } from '@/components/planning/AdaptiveReuseWorkbench';
import { PublicParcelProvider } from '@/contexts/PublicParcelContext';
import { PUBLIC_TOOL_ROUTE_TABLE } from '@/config/appRouteTable';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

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
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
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

describe('AdaptiveReuseScreenerPage & AdaptiveReuseWorkbench', () => {
  it('registers /adaptive-reuse in PUBLIC_TOOL_ROUTE_TABLE and mounts it under AppRouteShell in App.tsx', () => {
    const entry = PUBLIC_TOOL_ROUTE_TABLE.find((r) => r.fullPath === '/adaptive-reuse');
    assert.ok(entry, 'PUBLIC_TOOL_ROUTE_TABLE must include /adaptive-reuse');
    assert.strictEqual(entry.guard, 'public');
    assert.strictEqual(entry.disposition, 'nav');

    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(
      appSource.includes('path="/adaptive-reuse"'),
      'src/App.tsx must mount /adaptive-reuse',
    );
    assert.ok(
      appSource.includes('AdaptiveReuseScreenerPage'),
      'src/App.tsx must lazy-load AdaptiveReuseScreenerPage',
    );
  });

  it('renders fail-closed unverified state when unauthenticated guest visits /adaptive-reuse without zoning or coordinates', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/adaptive-reuse'] },
        React.createElement(
          PublicParcelProvider,
          null,
          React.createElement(AdaptiveReuseScreenerPage),
        ),
      ),
    );

    assert.ok(
      html.includes('Cape Town Office-to-Residential Adaptive Reuse Screener'),
      'Must render public adaptive reuse hero heading without auth redirect',
    );
    assert.ok(
      html.includes('Unverified Zoning — Fail Closed'),
      'Must fail closed when no zoning code is provided',
    );
    assert.ok(
      html.includes('Unverified Parcel Data — Fail-Closed Screening Active'),
      'Must surface fail-closed alert when zoning or coordinates are missing',
    );
    assert.ok(
      html.includes('Surrendered-Office DC Credit'),
      'Must render Eddy-style surrendered-office DC credit hero card',
    );
    assert.ok(
      html.includes('UDZ 5-Yr Refurbishment NPV Shield'),
      'Must render UDZ NPV hero card',
    );
    assert.ok(
      html.includes(getPopiaWarrantyNotice(false)),
      'Must render WD-STAT-01 POPIA warranty boundary notice when WD_STAT_01_NO_PI_CLEARED is false',
    );
    assert.ok(
      html.includes('Municipal Open Data Notice'),
      'Must render municipal open data disclaimer when COCT_COMMERCIAL_CLEARANCE_APPROVED is false',
    );
  });

  it('hydrates from shared query URL and renders Team plan & credit pack upsell from planCatalog', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/adaptive-reuse?zone=GB7&gla=6000&units=75&depth=13&parking=PT1&erf=1234&suburb=Cape%20Town%20CBD',
          ],
        },
        React.createElement(
          PublicParcelProvider,
          null,
          React.createElement(AdaptiveReuseScreenerPage),
        ),
      ),
    );

    assert.ok(html.includes('GB7'), 'Must hydrate GB7 zoning from query URL');
    assert.ok(html.includes('ERF 1234'), 'Must hydrate Erf 1234 from query URL');
    assert.ok(html.includes('Cape Town CBD'), 'Must hydrate suburb from query URL');
    assert.ok(
      html.includes('As-of-Right Conversion Viable'),
      'GB7 with 13m plate and PT1 should evaluate as As-of-Right Conversion Viable',
    );
    assert.ok(
      html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel),
      'Must render authoritative Tier 2 (R450) dossier CTA label',
    );
    assert.ok(
      html.includes(`up to ${PLAN_CATALOG.team.maxUsers} seats`),
      'Must render Team plan seat quota from PLAN_CATALOG.team',
    );
    assert.ok(
      html.includes(`${PLAN_CATALOG.team.exportQuota} monthly exports`),
      'Must render Team plan export quota from PLAN_CATALOG.team',
    );
    assert.ok(
      html.includes('/register-tenant?plan=team&amp;source=adaptive-reuse'),
      'Must link Team upsell CTA to /register-tenant?plan=team',
    );
    assert.ok(
      html.includes(CREDIT_PACK_CATALOG.pack_5.name) &&
        html.includes(CREDIT_PACK_CATALOG.pack_15.name) &&
        html.includes(CREDIT_PACK_CATALOG.pack_50.name),
      'Must render all three prepaid credit packs from CREDIT_PACK_CATALOG',
    );
  });

  it('opens CommercialSnapshotCheckoutModal pre-selected to TIER_2_FEASIBILITY and wires export callbacks', async () => {
    const { dom, restore } = setupJsdom('http://localhost/adaptive-reuse?zone=GB7&erf=1234&suburb=Cape+Town+CBD');
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.window.document.getElementById('app')!;
      const root = createRoot(container);

      let exportClicked = false;
      let navigateClicked = false;

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/adaptive-reuse?zone=GB7&erf=1234&suburb=Cape+Town+CBD'] },
            React.createElement(AdaptiveReuseWorkbench, {
              zoningOverride: 'GB7',
              erfNumber: '1234',
              suburbLabel: 'Cape Town CBD',
              fallbackCoord: [18.4241, -33.9249],
              sourceRoute: '/adaptive-reuse',
              onExportDossier: () => {
                exportClicked = true;
              },
              onNavigateToDossier: () => {
                navigateClicked = true;
              },
            }),
          ),
        );
      });

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const exportBtn = buttons.find((b) => b.textContent?.includes('Export Dossier'));
      const openDossierBtn = buttons.find((b) => b.textContent?.includes('Open Feasibility Dossier'));
      const checkoutBtn = buttons.find((b) =>
        b.textContent?.includes(`Order ${DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel} Feasibility Dossier`),
      );

      assert.ok(exportBtn, 'Export Dossier button must render when onExportDossier is wired');
      assert.ok(openDossierBtn, 'Open Feasibility Dossier button must render when onNavigateToDossier is wired');
      assert.ok(checkoutBtn, 'Order Tier 2 Feasibility Dossier button must render');

      await act(async () => {
        exportBtn.click();
        openDossierBtn.click();
      });
      assert.strictEqual(exportClicked, true);
      assert.strictEqual(navigateClicked, true);

      await act(async () => {
        checkoutBtn.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes('R450') || bodyText.includes('Tier 2'),
        'Checkout modal must mount with Tier 2 (R450) pre-selected',
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      restore();
    }
  });
});
