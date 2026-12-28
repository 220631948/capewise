/**
 * ============================================================
 * FILE: src/pages/__tests__/OvervaluationScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for the public GV2025 overvaluation
 *   screener (/objections), covering deterministic verdict scoring,
 *   FY2026/27 post-SAPOA rates savings math, shareable URL query params,
 *   HTTP 409 suburb disambiguation, HTTP 404/503 manual fallback,
 *   CommercialSnapshotCheckoutModal handoff, and /app/appeals handoff.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { OvervaluationScreenerPage } from '@/pages/OvervaluationScreenerPage';
import { computeCoctRates } from '@/services/SpatialComputationService';
import {
  buildAppealsHandoffPath,
  buildObjectionsPath,
  evaluateOvervaluationScreening,
  parseObjectionsQueryParams,
  shouldHighlightObjectionCrossLink,
} from '@/utils/overvaluationScreener';

describe('GV2025 Overvaluation Screener Domain & Page Suite', () => {
  it('computes canonical FY2026/27 post-SAPOA monthly, annual, and 5-year savings accurately', () => {
    const res = evaluateOvervaluationScreening({
      municipalValuationZar: 4_200_000,
      estimatedMarketValueZar: 3_200_000,
      category: 'residential',
    });

    const expectedCurrent = computeCoctRates({ marketValueZar: 4_200_000, category: 'residential' });
    const expectedMarket = computeCoctRates({ marketValueZar: 3_200_000, category: 'residential' });
    const expectedMonthly = Math.max(0, expectedCurrent.monthlyRatesZar - expectedMarket.monthlyRatesZar);
    const expectedAnnual = Math.max(0, expectedCurrent.annualRatesZar - expectedMarket.annualRatesZar);

    assert.strictEqual(res.monthlySavingsZar, expectedMonthly);
    assert.strictEqual(res.annualSavingsZar, expectedAnnual);
    assert.strictEqual(res.fiveYearSavingsZar, expectedAnnual * 5);
    assert.strictEqual(res.overvaluationAmountZar, 1_000_000);
    assert.strictEqual(res.variancePct, 31.3);
    assert.strictEqual(res.verdict, 'STRONG');
    assert.ok(
      res.disclaimers.some((d) => d.toLowerCase().includes('zero synthetic comparable')),
      'Disclaimers must state zero synthetic comparables'
    );
  });

  it('classifies Strong, Moderate, and Weak verdicts deterministically across variance, savings, and GV2022 jump', () => {
    // Strong via variance >= 20%
    const strong = evaluateOvervaluationScreening({
      municipalValuationZar: 3_900_000,
      estimatedMarketValueZar: 3_000_000,
      category: 'residential',
    });
    assert.strictEqual(strong.verdict, 'STRONG');

    // Strong via commercial category with >= 15% variance & >= R3,000 annual savings
    const strongCommercial = evaluateOvervaluationScreening({
      municipalValuationZar: 2_320_000,
      estimatedMarketValueZar: 2_000_000,
      category: 'commercial',
    });
    assert.strictEqual(strongCommercial.verdict, 'STRONG');

    // Moderate via 10-19.9% variance
    const moderate = evaluateOvervaluationScreening({
      municipalValuationZar: 2_240_000,
      estimatedMarketValueZar: 2_000_000,
      category: 'residential',
    });
    assert.strictEqual(moderate.verdict, 'MODERATE');

    // Strong upgraded when optional GV2022 jump >= 40% and variance >= 10%
    const strongViaGv2022 = evaluateOvervaluationScreening({
      municipalValuationZar: 2_240_000,
      estimatedMarketValueZar: 2_000_000,
      category: 'residential',
      gv2022ValuationZar: 1_500_000,
    });
    assert.strictEqual(strongViaGv2022.verdict, 'STRONG');
    assert.ok((strongViaGv2022.gv2022JumpPct ?? 0) >= 40);

    // Weak when municipal <= estimated market value
    const weakAtMarket = evaluateOvervaluationScreening({
      municipalValuationZar: 2_800_000,
      estimatedMarketValueZar: 3_000_000,
      category: 'residential',
    });
    assert.strictEqual(weakAtMarket.verdict, 'WEAK');
    assert.strictEqual(weakAtMarket.annualSavingsZar, 0);
    assert.strictEqual(weakAtMarket.fiveYearSavingsZar, 0);

    // Weak when variance is tiny (< 6%) and annual savings are small
    const weakSmallGap = evaluateOvervaluationScreening({
      municipalValuationZar: 1_030_000,
      estimatedMarketValueZar: 1_000_000,
      category: 'residential',
    });
    assert.strictEqual(weakSmallGap.verdict, 'WEAK');
  });

  it('parses and builds shareable /objections and /app/appeals handoff query parameters cleanly', () => {
    const built = buildObjectionsPath({
      val: 4_500_000,
      est: 3_600_000,
      cat: 'industrial',
      erf: '15286',
      suburb: 'CAMPS BAY',
    });
    assert.strictEqual(
      built,
      '/objections?val=4500000&est=3600000&cat=commercial&erf=15286&suburb=CAMPS+BAY'
    );

    const parsed = parseObjectionsQueryParams(new URLSearchParams(built.split('?')[1]));
    assert.strictEqual(parsed.val, 4_500_000);
    assert.strictEqual(parsed.est, 3_600_000);
    assert.strictEqual(parsed.cat, 'commercial');
    assert.strictEqual(parsed.erf, '15286');
    assert.strictEqual(parsed.suburb, 'CAMPS BAY');

    const appealsPath = buildAppealsHandoffPath({
      val: 4_500_000,
      est: 3_600_000,
      cat: 'residential',
      erf: '15286',
      suburb: 'CAMPS BAY',
    });
    assert.strictEqual(
      appealsPath,
      '/app/appeals?val=4500000&est=3600000&cat=residential&erf=15286&suburb=CAMPS+BAY'
    );

    assert.strictEqual(shouldHighlightObjectionCrossLink(2_500_000, 13_179), true);
    assert.strictEqual(shouldHighlightObjectionCrossLink(900_000, 1_963), false);
  });

  it('renders OvervaluationScreenerPage via SSR without auth and without fabricated comparables', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/objections?val=4500000&est=3500000&cat=residential&erf=15286&suburb=CAMPS+BAY'] },
        React.createElement(OvervaluationScreenerPage)
      )
    );
    assert.ok(html.includes('Cape Town GV2025 Overvaluation Screener'));
    assert.ok(html.includes('Strong Objection Case'));
    assert.ok(html.includes('Transparent Formula Breakdown'));
    assert.ok(html.includes('Order Sealed Dossier'));
    assert.ok(html.includes('/app/appeals?val=4500000&amp;est=3500000&amp;cat=residential&amp;erf=15286&amp;suburb=CAMPS+BAY'));
    assert.ok(!html.includes('<main'), 'Page must not render a duplicate <main> landmark');
  });

  it('jsdom: handles 409 suburb disambiguation, 503 manual fallback, and CommercialSnapshotCheckoutModal handoff', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/objections?val=4200000&est=3200000&cat=residential',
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
      'fetch',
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

    let fetchCalls: string[] = [];
    g.fetch = async (input: string | URL) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url.includes('/api/commercial/lookup/erf') && url.includes('erfNumber=9999') && !url.includes('suburb=')) {
        return {
          status: 409,
          ok: false,
          json: async () => ({
            code: 'ERF_AMBIGUOUS',
            suburbs: ['CAMPS BAY', 'SEA POINT'],
          }),
        } as unknown as Response;
      }
      if (url.includes('/api/commercial/lookup/erf') && url.includes('suburb=CAMPS+BAY')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            erfNumber: '9999',
            suburb: 'CAMPS BAY',
            zoning: 'SR1',
            extentM2: 680,
            address: '12 Victoria Road, Camps Bay',
          }),
        } as unknown as Response;
      }
      if (url.includes('/api/commercial/lookup/erf') && url.includes('erfNumber=5555')) {
        return {
          status: 503,
          ok: false,
          json: async () => ({
            code: 'COCT_CADASTRE_UNAVAILABLE',
          }),
        } as unknown as Response;
      }
      return {
        status: 404,
        ok: false,
        json: async () => ({}),
      } as unknown as Response;
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/objections?val=4200000&est=3200000&cat=residential'] },
            React.createElement(OvervaluationScreenerPage)
          )
        );
      });

      // 1. Trigger HTTP 409 Erf ambiguity
      const erfInput = container.querySelector('#screener-erf-input') as HTMLInputElement;
      const lookupBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Look up Erf')
      );
      assert.ok(erfInput && lookupBtn, 'Erf input and lookup button must render');

      await act(async () => {
        setNativeValue(erfInput, '9999');
      });
      await act(async () => {
        lookupBtn.click();
      });

      const campsBayBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (b) => (b.textContent || '').trim() === 'CAMPS BAY'
      );
      assert.ok(campsBayBtn, '409 response must render suburb disambiguation selector');

      // 2. Select CAMPS BAY -> resolves parcel
      await act(async () => {
        campsBayBtn.click();
      });
      assert.ok(container.textContent?.includes('Erf 9999'));
      assert.ok(container.textContent?.includes('CAMPS BAY'));
      assert.ok(container.textContent?.includes('SR1'));

      // 3. Click Sealed Dossier CTA -> opens CommercialSnapshotCheckoutModal with prefilled Erf & Suburb
      const dossierBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Order Sealed Dossier')
      );
      assert.ok(dossierBtn, 'Sealed Dossier CTA must render');

      await act(async () => {
        dossierBtn.click();
      });
      // Allow React.lazy import of CommercialSnapshotCheckoutModal to resolve
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      const dialog = dom.window.document.querySelector('[role="dialog"]');
      assert.ok(dialog, 'Clicking Sealed Dossier CTA must open CommercialSnapshotCheckoutModal');
      assert.ok(
        dialog.textContent?.includes('9999') ||
          Array.from<HTMLInputElement>(dialog.querySelectorAll('input')).some((i) => i.value === '9999'),
        'Checkout modal must prefill Erf 9999'
      );
      assert.ok(
        dialog.textContent?.includes('CAMPS BAY') ||
          Array.from<HTMLInputElement>(dialog.querySelectorAll('input')).some((i) => i.value === 'CAMPS BAY'),
        'Checkout modal must prefill suburb CAMPS BAY'
      );
      const emailInput = dialog.querySelector('input[type="email"]');
      assert.ok(emailInput, 'Checkout modal must preserve guest buyer email input');

      // Close modal
      const closeBtn = Array.from<HTMLButtonElement>(dialog.querySelectorAll('button')).find((b) =>
        (b.getAttribute('aria-label') || b.textContent || '').toLowerCase().includes('close')
      );
      if (closeBtn) {
        await act(async () => {
          closeBtn.click();
        });
      }

      // 4. Trigger HTTP 503 -> displays ARIA alert while keeping manual inputs active
      fetchCalls = [];
      await act(async () => {
        setNativeValue(erfInput, '5555');
        const suburbInput = container.querySelector('#screener-suburb-input') as HTMLInputElement;
        setNativeValue(suburbInput, '');
      });
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(fetchCalls.some((u) => u.includes('erfNumber=5555')));
      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, '503 error must render an ARIA role="alert" notice');
      assert.ok(
        alertEl.textContent?.includes('temporarily unavailable'),
        '503 alert must explain cadastre lookup unavailability'
      );
      const municipalInput = container.querySelector('#screener-municipal-input') as HTMLInputElement;
      assert.strictEqual(municipalInput.disabled, false, 'Manual valuation input must remain active');
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of saved.entries()) {
        g[key] = value;
      }
      dom.window.close();
    }
  });
});
