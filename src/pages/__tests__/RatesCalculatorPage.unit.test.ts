/**
 * ============================================================
 * FILE: src/pages/__tests__/RatesCalculatorPage.unit.test.ts
 * PURPOSE:
 *   Fail-first (Red -> Green) unit and interactive jsdom DOM tests for
 *   RatesCalculatorPage, RatesCalculatorPanel, deriveRatesUiState(),
 *   PaiaPage, and TermsPage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { PaiaPage } from '@/pages/PaiaPage';
import { TermsPage } from '@/pages/TermsPage';
import {
  RatesCalculatorPanel,
  deriveRatesUiState,
} from '@/components/rates/RatesCalculatorPanel';
import { buildRatesCalculatorPath } from '@/utils/ratesCalculatorUrl';

describe('Slice 1A Public Pages & RatesCalculatorPanel Unit Suite', () => {
  it('renders RatesCalculatorPage, PaiaPage, and TermsPage via SSR without throwing', () => {
    const ratesHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(RatesCalculatorPage))
    );
    assert.ok(ratesHtml.includes('2026/27') || ratesHtml.includes('Rates Calculator'));
    assert.ok(ratesHtml.includes('0.00701'));

    const paiaHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(PaiaPage))
    );
    assert.ok(paiaHtml.includes('Pre-Launch Draft'));
    assert.ok(paiaHtml.includes('Section 51'));
    assert.ok(paiaHtml.includes('/support'));

    const termsHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(TermsPage))
    );
    assert.ok(termsHtml.includes('Pre-Launch Draft'));
    assert.ok(termsHtml.includes('/support'));
  });

  it('deriveRatesUiState covers all 10 mandatory UI states cleanly', () => {
    const requiredStates = [
      'loading',
      'success',
      'empty',
      'error',
      'unauthorized',
      'forbidden',
      'offline',
      'slow',
      'retry',
      'partial',
    ] as const;

    const observed = new Set<string>();
    const samples = [
      deriveRatesUiState({ isLoading: true, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: true, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: true, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: true, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: true, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: true, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: true, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: true, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: false }),
      deriveRatesUiState({ isLoading: false, isOffline: false, isSlow: false, isRetrying: false, hasError: false, isForbidden: false, isEmpty: false, isUnauthorizedSave: false, isPartialUtilities: true }),
    ];

    for (const s of samples) {
      observed.add(s);
    }
    for (const req of requiredStates) {
      assert.ok(observed.has(req), `deriveRatesUiState failed to yield state: ${req}`);
    }
  });

  it('jsdom: suppresses role="alert" mid-typing, validates onBlur, and fills "Did you mean R 2,500,000?" at 0ms', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, { variant: 'editorial' })
          )
        );
      });

      const input = container.querySelector('input[type="number"], input[inputmode="decimal"]') as HTMLInputElement;
      assert.ok(input, 'Market valuation input must render');

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      // Mid-typing negative input must NOT raise role="alert" before blur
      await act(async () => {
        setNativeValue(input, '-50');
      });
      assert.strictEqual(container.querySelector('[role="alert"]'), null);

      // Blurring negative input MUST raise role="alert" (React 19 delegates onBlur via focusout)
      await act(async () => {
        input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
        input.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
      });
      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'onBlur on invalid negative input must display role="alert"');

      // Typing shorthand 2.5 + blur reveals "Did you mean R 2,500,000?" suggestion button
      await act(async () => {
        setNativeValue(input, '2.5');
      });
      await act(async () => {
        input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
        input.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
      });

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const didYouMeanBtn = buttons.find((b) =>
        (b.textContent || '').replace(/\s+/g, ' ').includes('Did you mean R 2,500,000?')
      );
      assert.ok(didYouMeanBtn, 'Must offer "Did you mean R 2,500,000?" quick-fix button');

      await act(async () => {
        didYouMeanBtn.click();
      });

      assert.strictEqual(input.value, '2500000');
      const expectedMonthly = Math.round(((2_500_000 - 620_000) * 0.00701) / 12);
      assert.ok(
        container.textContent?.includes(String(expectedMonthly)) ||
          container.textContent?.includes(expectedMonthly.toLocaleString('en-ZA')),
        'Clicking suggestion must recalculate post-SAPOA monthly rates immediately (0ms)'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('parses cat=industrial, meter, erf, and suburb query params and falls back safely on invalid params', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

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
                '/rates?val=5200000&cat=industrial&meter=40&erf=4567&suburb=PAARDEN+EILAND',
              ],
            },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect = container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      const erfInput = container.querySelector('#rates-erf-input') as HTMLInputElement | null;
      const suburbInput = container.querySelector('#rates-suburb-input') as HTMLInputElement | null;
      const industrialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));

      assert.strictEqual(valInput?.value, '5200000');
      assert.strictEqual(meterSelect?.value, '40');
      assert.strictEqual(erfInput?.value, '4567');
      assert.strictEqual(suburbInput?.value, 'PAARDEN EILAND');
      assert.strictEqual(industrialRadio?.getAttribute('aria-checked'), 'true');
      assert.ok(container.textContent?.includes('Erf 4567'));

      await act(async () => {
        root.unmount();
      });

      // Invalid URL query params must fall back cleanly to defaults
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates?val=-100&cat=unknown&meter=999'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const valInput2 = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect2 = container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      const residentialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Residential'));

      assert.strictEqual(valInput2?.value, '2500000');
      assert.strictEqual(meterSelect2?.value, '15');
      assert.strictEqual(residentialRadio?.getAttribute('aria-checked'), 'true');

      await act(async () => {
        root2.unmount();
      });

      assert.strictEqual(
        buildRatesCalculatorPath({
          val: 3_200_000,
          cat: 'industrial',
          meter: 25,
          erf: '1234',
          suburb: 'MILNERTON',
        }),
        '/rates?val=3200000&cat=industrial&meter=25&erf=1234&suburb=MILNERTON'
      );
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('hydrates sessionStorage draft when URL params are absent, overrides stale draft with URL params, and syncs edits back to URL', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    dom.window.sessionStorage.setItem(
      'capewise:rates-calculator:draft',
      JSON.stringify({
        marketValueZar: 3_750_000,
        category: 'industrial',
        meterSizeMm: 25,
        erfNumber: '888',
        suburb: 'MILNERTON',
      })
    );

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    try {
      // 1. No URL params -> hydrates from sessionStorage draft
      const root1 = createRoot(container);
      await act(async () => {
        root1.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPage),
            React.createElement(LocationObserver)
          )
        );
      });

      const valInput1 = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect1 = container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      const industrialRadio1 = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));

      assert.strictEqual(valInput1?.value, '3750000');
      assert.strictEqual(meterSelect1?.value, '25');
      assert.strictEqual(industrialRadio1?.getAttribute('aria-checked'), 'true');

      await act(async () => {
        root1.unmount();
      });

      // 2. Explicit URL params override stale sessionStorage draft and debounce-sync changes back to URL
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates?val=4100000&cat=commercial'] },
            React.createElement(RatesCalculatorPage),
            React.createElement(LocationObserver)
          )
        );
      });

      const valInput2 = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const commercialRadio2 = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial'));
      const industrialRadio2 = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial')) as HTMLButtonElement | undefined;

      assert.strictEqual(valInput2?.value, '4100000');
      assert.strictEqual(commercialRadio2?.getAttribute('aria-checked'), 'true');
      assert.ok(industrialRadio2, 'Industrial radio button must render');

      await act(async () => {
        industrialRadio2.click();
      });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2150));
      });

      const syncedParams = new URLSearchParams(latestSearch);
      assert.strictEqual(syncedParams.get('val'), '4100000');
      assert.strictEqual(syncedParams.get('cat'), 'industrial');
      assert.strictEqual(syncedParams.get('meter'), '15');

      await act(async () => {
        root2.unmount();
      });
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('renders zoning screener cross-link forwarding erf/suburb to /app/map and opens R450 TIER_2_FEASIBILITY checkout when erf is present', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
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

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;

    try {
      // 1. Without erf: links to /app/map?tab=planning and disables direct R450 checkout button
      const root1 = createRoot(container);
      await act(async () => {
        root1.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const mapLinkNoErf = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Check Zoning on Live Map')
      );
      assert.ok(mapLinkNoErf, 'Cross-link to live map must render');
      assert.strictEqual(mapLinkNoErf.getAttribute('href'), '/app/map?tab=planning');

      const checkoutBtnNoErf = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier')
      ) as HTMLButtonElement | undefined;
      assert.ok(checkoutBtnNoErf, 'Order R450 Feasibility Dossier button must render');
      assert.strictEqual(checkoutBtnNoErf.disabled, true, 'Checkout button must be disabled without erf');

      await act(async () => {
        root1.unmount();
      });

      // 2. With erf & suburb: forwards both to /app/map and enables direct R450 checkout modal
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates?erf=4567&suburb=PAARDEN+EILAND'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const mapLinkWithErf = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Check Zoning on Live Map')
      );
      assert.ok(mapLinkWithErf, 'Cross-link to live map must render with erf');
      const href = mapLinkWithErf.getAttribute('href') || '';
      assert.ok(href.includes('/app/map?'), 'Link must point to /app/map');
      assert.ok(href.includes('erf=4567'), 'Link must forward erf param');
      assert.ok(href.includes('suburb=PAARDEN+EILAND'), 'Link must forward suburb param');
      assert.ok(href.includes('tab=planning'), 'Link must select planning tab');

      const checkoutBtnWithErf = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Order R450 Feasibility Dossier')
      ) as HTMLButtonElement | undefined;
      assert.ok(checkoutBtnWithErf, 'Order R450 Feasibility Dossier button must render');
      assert.strictEqual(checkoutBtnWithErf.disabled, false, 'Checkout button must be enabled when erf is entered');

      await act(async () => {
        checkoutBtnWithErf.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });

      // Verify lazy-loaded CommercialSnapshotCheckoutModal rendered in document body with R450 Tier 2 preselected
      const dialogText = dom.window.document.body.textContent || '';
      assert.ok(
        dialogText.includes('R450') && dialogText.includes('4567'),
        'Clicking Order R450 Feasibility Dossier must open CommercialSnapshotCheckoutModal prefilled with erf and R450 tier'
      );

      await act(async () => {
        root2.unmount();
      });
    } finally {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
