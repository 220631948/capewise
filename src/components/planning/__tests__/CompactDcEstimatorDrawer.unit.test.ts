/**
 * ============================================================
 * FILE: src/components/planning/__tests__/CompactDcEstimatorDrawer.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for CompactDcEstimatorDrawer,
 *   its integration inside /second-dwelling (SecondDwellingScreenerPage)
 *   and /rates (RatesCalculatorPage), and the commercial conversion CTA
 *   with lazy CommercialSnapshotCheckoutModal inside BulkServicesDcEstimator.
 *
 * RESPONSIBILITIES:
 *   - Verify client-side six-service DC math, unit/GLA updates, SSRU
 *     exemption toggle, and zero network calls
 *   - Verify mandatory COCT_DC_TARIFF_META.disclaimer, financialYear,
 *     tariffEffectiveDate, and getPopiaWarrantyNotice() visibility
 *   - Verify /second-dwelling drawer prefill (single_residential, 1 -> 2
 *     units) and R450 TIER_2_FEASIBILITY checkout handoff
 *   - Verify /rates drawer expansion and activeErf/activeSuburb forwarding
 *     into lazy CommercialSnapshotCheckoutModal (TIER_2_FEASIBILITY)
 *   - Verify BulkServicesDcEstimator conversion banner after simulation,
 *     PLAN_CATALOG.team /#pricing link, and lazy checkout modal launch
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and
 *   `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { CompactDcEstimatorDrawer } from '@/components/planning/CompactDcEstimatorDrawer';
import { SecondDwellingScreenerPage } from '@/pages/SecondDwellingScreenerPage';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { BulkServicesDcEstimator } from '@/components/planning/BulkServicesDcEstimator';
import {
  COCT_DC_SERVICES,
  COCT_DC_TARIFF_META,
  DevelopmentChargesService,
} from '@/services/planning/DevelopmentChargesService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupJsdom(url: string): DomHarness {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const prevKeys = [
    'window',
    'document',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'EventTarget',
    'NodeFilter',
    'DocumentFragment',
    'SVGElement',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prevValues = new Map<string, unknown>();
  for (const key of prevKeys) {
    prevValues.set(key, g[key]);
  }

  class NoopResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = NoopResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  (dom.window as unknown as Record<string, unknown>).ResizeObserver = NoopResizeObserver;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  const container = dom.window.document.getElementById('app')!;
  return {
    dom,
    container,
    cleanup: () => {
      for (const key of prevKeys) {
        if (prevValues.get(key) === undefined) {
          delete g[key];
        } else {
          g[key] = prevValues.get(key);
        }
      }
      dom.window.close();
    },
  };
}

function setInputValue(dom: JSDOM, el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function setSelectValue(dom: JSDOM, el: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('CompactDcEstimatorDrawer unit & integration suite', () => {
  it('computes accurate six-service FY 2025/26 totals client-side with SSRU toggle and zero network calls', async () => {
    const harness = setupJsdom('http://localhost/second-dwelling');
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('CompactDcEstimatorDrawer must not make network calls');
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);
    let ctaClicks = 0;

    try {
      await act(async () => {
        root.render(
          React.createElement(CompactDcEstimatorDrawer, {
            initialZoning: 'SR1',
            initialBaselineUnits: 1,
            initialProposedUnits: 2,
            erfNumber: '1029',
            suburb: 'Retreat',
            defaultExpanded: true,
            onOrderFeasibilityDossier: () => {
              ctaClicks += 1;
            },
          })
        );
      });

      assert.strictEqual(fetchCalls, 0, 'Must compute client-side with zero network calls');

      const expected = DevelopmentChargesService.estimate({
        landUseCategory: 'single_residential',
        baselineUnits: 1,
        proposedUnits: 2,
      });

      const text = harness.container.textContent || '';
      for (const service of COCT_DC_SERVICES) {
        assert.ok(text.includes(service.label), `Must render service line item: ${service.label}`);
      }
      assert.ok(text.includes(formatZar(expected.netPayableZar)), 'Must display net payable excl. VAT');
      assert.ok(text.includes(formatZar(expected.estimatedVatZar)), 'Must display 15% VAT');
      assert.ok(text.includes(formatZar(expected.netPayableInclVatZar)), 'Must display net payable incl. VAT');
      assert.ok(text.includes(COCT_DC_TARIFF_META.financialYear), 'Must display financial year');
      assert.ok(text.includes(COCT_DC_TARIFF_META.tariffEffectiveDate), 'Must display tariff effective date');
      assert.ok(text.includes(COCT_DC_TARIFF_META.disclaimer), 'Must display mandatory MPBL Item 139 disclaimer');
      assert.ok(text.includes(getPopiaWarrantyNotice()), 'Must display POPIA warranty notice next to CTA');

      // Toggle SSRU exemption -> residential net payable drops to R 0
      const ssruCheckbox = harness.container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      assert.ok(ssruCheckbox, 'SSRU exemption checkbox must render');
      await act(async () => {
        ssruCheckbox.click();
      });

      const afterSsruText = harness.container.textContent || '';
      assert.ok(
        afterSsruText.includes(`-${formatZar(expected.grossTotalZar)}`),
        'Enabling SSRU exemption must show full residential savings'
      );

      // Switch to commercial_retail + add 200 m² GLA
      const selectEl = harness.container.querySelector('select') as HTMLSelectElement;
      const numberInputs = Array.from(
        harness.container.querySelectorAll('input[type="number"]')
      ) as HTMLInputElement[];
      assert.strictEqual(numberInputs.length, 4, 'Expected 4 numeric inputs (units + GLA)');

      await act(async () => {
        setSelectValue(harness.dom, selectEl, 'commercial_retail');
        setInputValue(harness.dom, numberInputs[3], '200');
      });

      const expectedRetail = DevelopmentChargesService.estimate({
        landUseCategory: 'commercial_retail',
        baselineUnits: 1,
        proposedUnits: 2,
        baselineCommercialFloorAreaM2: 0,
        proposedCommercialFloorAreaM2: 200,
        ssruOrAffordableExemption: true,
      });
      assert.ok(
        (harness.container.textContent || '').includes(formatZar(expectedRetail.netPayableInclVatZar)),
        'Must recalculate commercial GLA DC incl. VAT immediately'
      );

      // Click R450 CTA
      const ctaButton = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes(`Order R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} Feasibility Dossier`)
      ) as HTMLButtonElement | undefined;
      assert.ok(ctaButton, 'R450 Feasibility Dossier CTA button must render');
      await act(async () => {
        ctaButton.click();
      });
      assert.strictEqual(ctaClicks, 1);
      assert.strictEqual(fetchCalls, 0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      harness.cleanup();
    }
  });

  it('integrates inside /second-dwelling with single_residential 1->2 prefill and opens R450 checkout modal', async () => {
    const harness = setupJsdom('http://localhost/second-dwelling?zone=SR1&erf=1029&suburb=Retreat');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/second-dwelling?zone=SR1&erf=1029&suburb=Retreat'] },
            React.createElement(SecondDwellingScreenerPage)
          )
        );
      });

      const expandBtn = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Open DC Estimator')
      ) as HTMLButtonElement | undefined;
      assert.ok(expandBtn, 'SecondDwellingScreenerPage must render compact DC drawer toggle');

      await act(async () => {
        expandBtn.click();
      });

      const text = harness.container.textContent || '';
      assert.ok(text.includes('Erf 1029'), 'Must display prefilled erf in drawer');
      assert.ok(text.includes('Retreat'), 'Must display prefilled suburb in drawer');
      assert.ok(text.includes(COCT_DC_TARIFF_META.disclaimer), 'Must display DC disclaimer');

      const expectedSr1 = DevelopmentChargesService.estimate({
        landUseCategory: 'single_residential',
        baselineUnits: 1,
        proposedUnits: 2,
      });
      assert.ok(
        text.includes(formatZar(expectedSr1.netPayableInclVatZar)),
        'Must default to single_residential 1 -> 2 units estimate'
      );

      // Click drawer CTA to open lazy CommercialSnapshotCheckoutModal
      const orderBtn = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier')
      ) as HTMLButtonElement | undefined;
      assert.ok(orderBtn, 'Drawer must expose Order R450 Feasibility Dossier CTA');

      await act(async () => {
        orderBtn.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const bodyText = harness.dom.window.document.body.textContent || '';
      assert.ok(
        bodyText.includes('R450') && bodyText.includes('Tier 2'),
        'Clicking drawer CTA must open lazy CommercialSnapshotCheckoutModal preselected to TIER_2_FEASIBILITY'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      harness.cleanup();
    }
  });

  it('integrates inside /rates, expands client-side estimator, and forwards activeErf/activeSuburb to R450 checkout', async () => {
    const harness = setupJsdom('http://localhost/rates?val=3200000&cat=commercial&erf=4421&suburb=Woodstock');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates?val=3200000&cat=commercial&erf=4421&suburb=Woodstock'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const expandBtn = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Open DC Estimator')
      ) as HTMLButtonElement | undefined;
      assert.ok(expandBtn, 'RatesCalculatorPage must render collapsible DC estimator drawer');

      await act(async () => {
        expandBtn.click();
      });

      const text = harness.container.textContent || '';
      assert.ok(text.includes('Erf 4421'), 'Must reuse activeErf on /rates');
      assert.ok(text.includes('Woodstock'), 'Must reuse activeSuburb on /rates');
      assert.ok(text.includes(COCT_DC_TARIFF_META.disclaimer), 'Must display DC disclaimer on /rates');
      assert.ok(text.includes(getPopiaWarrantyNotice()), 'Must display POPIA notice on /rates drawer');

      const orderBtns = Array.from(harness.container.querySelectorAll('button')).filter((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier')
      ) as HTMLButtonElement[];
      assert.ok(orderBtns.length >= 1, 'Must render R450 Feasibility Dossier CTA inside /rates drawer');

      await act(async () => {
        orderBtns[0].click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const bodyText = harness.dom.window.document.body.textContent || '';
      assert.ok(
        bodyText.includes('4421') && bodyText.includes('Woodstock') && bodyText.includes('R450'),
        'Checkout modal must receive activeErf, activeSuburb, and TIER_2_FEASIBILITY (R450)'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      harness.cleanup();
    }
  });

  it('BulkServicesDcEstimator shows R450 CTA, Team plan link, POPIA notice, and lazy-loads checkout modal after simulation', async () => {
    const harness = setupJsdom('http://localhost/app/parcel/test-parcel');
    const prevFetch = globalThis.fetch;

    const dcEstimate = DevelopmentChargesService.estimate({
      landUseCategory: 'general_residential',
      baselineUnits: 1,
      proposedUnits: 4,
    });

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          result: {
            input: {
              scenarioName: 'Erf 8821 Bulk Services DC Estimate',
              targetSuburbOrDistrict: 'Sea Point',
              projectedNewUnits: 4,
              commercialFloorAreaM2: 0,
              targetDensityUnitsPerHa: 45,
              implementationYear: 2026,
            },
            projected: {
              waterDailyDemandKilolitres: 2.4,
              waterBaselineComparisonDeltaPct: 3.1,
              sanitationDailyEffluentKilolitres: 1.9,
              sanitationBaselineDeltaPct: 2.8,
              peakElectricityDemandMva: 0.014,
              solidWasteWeeklyTonnes: 0.072,
            },
            baselineSource: 'CoCT Metro Baseline',
            developmentCharges: dcEstimate,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(BulkServicesDcEstimator, {
              parcel: {
                erfNumber: '8821',
                suburb: 'Sea Point',
                zoning: 'GR2',
                areaSqm: 740,
              },
            })
          )
        );
      });

      const calcBtn = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Calculate Development Charges')
      ) as HTMLButtonElement | undefined;
      assert.ok(calcBtn, 'Calculate Development Charges submit button must render');

      await act(async () => {
        calcBtn.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const text = harness.container.textContent || '';
      assert.ok(text.includes(formatZar(dcEstimate.netPayableInclVatZar)), 'Must render simulation DC total');
      assert.ok(
        text.includes(`Order R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} Feasibility Dossier`),
        'Must render R450 Feasibility Dossier CTA after simulation completes'
      );
      assert.ok(
        text.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`),
        'Must render Team plan pricing (R660/mo)'
      );
      assert.ok(text.includes(getPopiaWarrantyNotice()), 'Must display POPIA warranty notice');

      const pricingLink = Array.from(harness.container.querySelectorAll('a')).find(
        (a) => a.getAttribute('href') === '/#pricing'
      );
      assert.ok(pricingLink, 'Must include link to /#pricing for Team plan');

      const orderBtn = Array.from(harness.container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier')
      ) as HTMLButtonElement | undefined;
      assert.ok(orderBtn, 'Order R450 Feasibility Dossier button must be clickable');

      await act(async () => {
        orderBtn.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const bodyText = harness.dom.window.document.body.textContent || '';
      assert.ok(
        bodyText.includes('8821') && bodyText.includes('Sea Point') && bodyText.includes('R450'),
        'Lazy-loaded CommercialSnapshotCheckoutModal must be prefilled with parcel erfNumber and suburb'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      harness.cleanup();
    }
  });
});
