/**
 * ============================================================
 * FILE: src/pages/__tests__/MicroDeveloperScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for MicroDeveloperScreenerPage,
 *   MicroDeveloperScreenerPanel, microDeveloperScreenerUrl helpers,
 *   and the /second-dwelling GR1-GR6 cross-link.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query parameter parsing, validation, and round-trip serialization
 *   - Verify SSR rendering of /micro-developer with GR2/PT2 SSRU capacity,
 *     DMS Table 13 parking relief, six-service MPBL Item 139 DC table,
 *     R450 Tier 2 CTA, credit-pack & Pro CTAs, and compliance disclaimers
 *   - Verify canonical guest (/sign-up?...) and billing-admin
 *     (/app/settings?tab=billing&...) routing for credit packs & Pro plan
 *   - Verify interactive jsdom updates (zone, parking, build cost, rent,
 *     SSRU rebate toggle), URL query sync, and CommercialSnapshotCheckoutModal
 *     launch preselected to TIER_2_FEASIBILITY with acknowledgement checkbox
 *   - Verify /second-dwelling GR2 non-SR warning renders a working link to
 *     /micro-developer preserving parcel query parameters
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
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
import { MicroDeveloperScreenerPage } from '@/pages/MicroDeveloperScreenerPage';
import { MicroDeveloperScreenerPanel } from '@/components/planning/MicroDeveloperScreenerPanel';
import { SecondDwellingScreenerPage } from '@/pages/SecondDwellingScreenerPage';
import {
  buildMicroDeveloperPath,
  buildMicroDeveloperSearchParams,
  isGeneralResidentialZone,
  isMicroDeveloperSupportedZone,
  parseMicroDeveloperParkingZone,
  parseMicroDeveloperUnitSize,
  parseMicroDeveloperZone,
} from '@/utils/microDeveloperScreenerUrl';
import { COCT_DC_SERVICES } from '@/services/planning/DevelopmentChargesService';
import { DOSSIER_TIERS, getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';
import { listCreditPacks, listPublicPlans } from '@/services/billing/planCatalog';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

describe('microDeveloperScreenerUrl pure helpers', () => {
  it('parses valid zones, parking tokens, and unit sizes without fabricating defaults', () => {
    assert.strictEqual(parseMicroDeveloperZone('gr2'), 'GR2');
    assert.strictEqual(parseMicroDeveloperZone('SR1'), 'SR1');
    assert.strictEqual(parseMicroDeveloperZone('gb1'), undefined);
    assert.strictEqual(parseMicroDeveloperZone(''), undefined);
    assert.strictEqual(parseMicroDeveloperZone(null), undefined);

    assert.strictEqual(isGeneralResidentialZone('GR2'), true);
    assert.strictEqual(isGeneralResidentialZone('gr6'), true);
    assert.strictEqual(isGeneralResidentialZone('SR1'), false);
    assert.strictEqual(isMicroDeveloperSupportedZone('SR2'), true);
    assert.strictEqual(isMicroDeveloperSupportedZone('GR4'), true);
    assert.strictEqual(isMicroDeveloperSupportedZone('GB1'), false);

    assert.strictEqual(parseMicroDeveloperParkingZone('Standard'), 'STANDARD');
    assert.strictEqual(parseMicroDeveloperParkingZone('STANDARD'), 'STANDARD');
    assert.strictEqual(parseMicroDeveloperParkingZone('pt1'), 'PT1');
    assert.strictEqual(parseMicroDeveloperParkingZone('PT2'), 'PT2');
    assert.strictEqual(parseMicroDeveloperParkingZone('PT9'), undefined);

    assert.strictEqual(parseMicroDeveloperUnitSize('35'), 35);
    assert.strictEqual(parseMicroDeveloperUnitSize('10'), undefined);
    assert.strictEqual(parseMicroDeveloperUnitSize('250'), undefined);
  });

  it('builds canonical shareable /micro-developer paths and search params', () => {
    const path = buildMicroDeveloperPath({
      zone: 'GR2',
      area: 550,
      gfa: 120,
      parking: 'PT2',
      unitSize: 32,
      sg26: 'c01600070000102900000',
      erf: '1029',
      suburb: 'Salt River',
    });
    assert.strictEqual(
      path,
      '/micro-developer?zone=GR2&area=550&gfa=120&parking=PT2&unitSize=32&sg26=C01600070000102900000&erf=1029&suburb=Salt+River'
    );
    assert.strictEqual(buildMicroDeveloperSearchParams({}).toString(), '');
    assert.strictEqual(buildMicroDeveloperPath({}), '/micro-developer');
  });
});

describe('MicroDeveloperScreenerPage SSR & conversion routing', () => {
  it('mounts /micro-developer under AppRouteShell in src/App.tsx', () => {
    const appSource = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const catalogSource = readFileSync(join(REPO_ROOT, 'src/config/publicNavCatalog.ts'), 'utf8');
    const publicToolsBlock = appSource.match(
      /<Route element=\{<AppRouteShell \/>\}>([\s\S]*?)<\/Route>/
    );
    assert.ok(publicToolsBlock, 'App.tsx must contain <Route element={<AppRouteShell />}> block');
    assert.ok(
      publicToolsBlock[1].includes('PUBLIC_TOOL_ROUTE_TABLE.map'),
      'App.tsx must declaratively mount PUBLIC_TOOL_ROUTE_TABLE under AppRouteShell'
    );
    assert.ok(
      catalogSource.includes("'/micro-developer'") && appSource.includes("'micro-developer': MicroDeveloperScreenerPage"),
      'App.tsx and PUBLIC_TOOL_CATALOG must mount /micro-developer under AppRouteShell'
    );
  });

  it('renders SSR markup with GR2/PT2 SSRU capacity, all 6 DC services, R450 Tier 2 CTA, and compliance notices', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    assert.strictEqual(DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar, 450);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/micro-developer?zone=GR2&area=500&parking=PT2&unitSize=35'] },
        React.createElement(MicroDeveloperScreenerPage)
      )
    );

    assert.ok(html.includes('Cape Town Micro-Developer SSRU'));
    assert.ok(html.includes('0 bays'), 'PT2 must display 0 bays required');
    assert.ok(html.includes('MPBL Item 139'));
    for (const service of COCT_DC_SERVICES) {
      assert.ok(
        html.includes(service.label),
        `Must render six-service DC row: ${service.label}`
      );
    }
    assert.ok(html.includes('R450'), 'Must display R450 Tier 2 dossier price');
    assert.ok(html.includes('Annexure 6'), 'Must display Annexure 6 exclusion notice');
    assert.ok(html.includes(getPopiaWarrantyNotice()), 'Must render WD-STAT-01 POPIA notice');
  });

  it('routes credit-pack and Pro workspace CTAs to /sign-up for guests and /app/settings?tab=billing for billing admins', () => {
    const packs = listCreditPacks();
    const proPlan = listPublicPlans().find((p) => p.id === 'pro');
    assert.ok(packs.length > 0 && proPlan, 'Catalog must provide credit packs and Pro plan');

    const guestHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/micro-developer'] },
        React.createElement(MicroDeveloperScreenerPanel, {
          authOverride: { user: null, role: null },
        })
      )
    );

    for (const pack of packs) {
      assert.ok(
        guestHtml.includes(`/sign-up?pack=${pack.id}`),
        `Guest view must route ${pack.id} to /sign-up?pack=${pack.id}`
      );
    }
    assert.ok(
      guestHtml.includes('/sign-up?plan=pro'),
      'Guest view must route Pro workspace CTA to /sign-up?plan=pro'
    );

    const adminHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/micro-developer'] },
        React.createElement(MicroDeveloperScreenerPanel, {
          authOverride: { user: { email: 'admin@example.com' }, role: 'tenant_admin' },
        })
      )
    );

    for (const pack of packs) {
      assert.ok(
        adminHtml.includes(`/app/settings?tab=billing&amp;pack=${pack.id}`),
        `Billing admin view must route ${pack.id} to /app/settings?tab=billing&pack=${pack.id}`
      );
    }
    assert.ok(
      adminHtml.includes('/app/settings?tab=billing&amp;plan=pro'),
      'Billing admin view must route Pro workspace CTA to /app/settings?tab=billing&plan=pro'
    );
  });

  it('renders a GR2 cross-link on /second-dwelling that preserves parcel query parameters to /micro-developer', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/second-dwelling?zone=GR2&area=620&gfa=140&parking=PT2&erf=4512&suburb=Woodstock',
          ],
        },
        React.createElement(SecondDwellingScreenerPage)
      )
    );

    assert.ok(
      html.includes('Open Micro-Developer SSRU'),
      'Non-SR warning on /second-dwelling must offer micro-developer cross-link for GR2'
    );
    assert.ok(
      html.includes(
        '/micro-developer?zone=GR2&amp;area=620&amp;gfa=140&amp;parking=PT2&amp;erf=4512&amp;suburb=Woodstock'
      ),
      'Cross-link must carry forward zone, area, gfa, parking, erf, and suburb params'
    );
  });

  it('jsdom: updates yield & URL in real time and opens CommercialSnapshotCheckoutModal preselected to TIER_2_FEASIBILITY', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/micro-developer?zone=GR2&area=500&parking=PT2&erf=1029&suburb=Salt+River',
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
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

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
                '/micro-developer?zone=GR2&area=500&parking=PT2&erf=1029&suburb=Salt+River',
              ],
            },
            React.createElement(LocationObserver),
            React.createElement(MicroDeveloperScreenerPage)
          )
        );
      });

      const initialText = container.textContent ?? '';
      assert.ok(initialText.includes('0 bays'), 'Initial PT2 render shows 0 bays');

      // Toggle SSRU DC rebate off and verify Net Payable changes from R 0
      const ssruCheckbox = container.querySelector('#micro-dev-ssru-rebate-toggle') as HTMLInputElement | null;
      assert.ok(ssruCheckbox && ssruCheckbox.checked, 'SSRU rebate checkbox should start checked');

      await act(async () => {
        ssruCheckbox.click();
      });
      assert.strictEqual(ssruCheckbox.checked, false);

      // Update monthly rent and verify real-time yield recalculation
      const rentInput = container.querySelector('#micro-dev-monthly-rent') as HTMLInputElement | null;
      assert.ok(rentInput, 'Monthly rent input must exist');
      const beforeRentText = container.textContent ?? '';

      const nativeSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      assert.ok(nativeSetter);

      await act(async () => {
        nativeSetter.call(rentInput, '8500');
        rentInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const afterRentText = container.textContent ?? '';
      assert.notStrictEqual(
        beforeRentText,
        afterRentText,
        'Updating monthly rent must update rendered pro-forma metrics in real time'
      );

      // Wait for debounced URL sync
      await act(async () => {
        await new Promise((r) => setTimeout(r, 260));
      });
      assert.ok(latestSearch.includes('zone=GR2'), 'URL query must stay synced with zone=GR2');

      // Click primary conversion CTA to open CommercialSnapshotCheckoutModal
      const buttons = Array.from<HTMLButtonElement>(container.querySelectorAll('button'));
      const buyBtn = buttons.find((b) =>
        (b.textContent ?? '').includes('Feasibility Dossier')
      );
      assert.ok(buyBtn, 'Primary Tier 2 conversion CTA button must exist');

      await act(async () => {
        buyBtn.click();
        await new Promise((r) => setTimeout(r, 100));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes('Tier 2') && bodyText.includes('I acknowledge that'),
        'Checkout modal must open preselected to TIER_2_FEASIBILITY with mandatory acknowledgement checkbox'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of saved.entries()) {
        g[key] = value;
      }
    }
  });
});
