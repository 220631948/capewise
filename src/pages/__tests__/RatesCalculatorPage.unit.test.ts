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
import React, { StrictMode, act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { PaiaPage } from '@/pages/PaiaPage';
import { TermsPage } from '@/pages/TermsPage';
import {
  RatesCalculatorPanel,
  RATES_DRAFT_STORAGE_KEY,
  RATES_PENDING_SAVE_STORAGE_KEY,
  deriveRatesUiState,
  readRatesSnapshots,
} from '@/components/rates/RatesCalculatorPanel';
import { buildMapParcelPath, buildRatesCalculatorPath } from '@/utils/ratesCalculatorUrl';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { resolveInternalReturnDestination } from '@/utils/returnPath';

type AuthProviderValue = NonNullable<React.ContextType<typeof AuthContext>>;

function createMockAuthContextValue(overrides: {
  user: User | null;
  isAuthReady: boolean;
}): AuthProviderValue {
  return {
    user: overrides.user,
    claims: null,
    loading: !overrides.isAuthReady,
    isProvisioningWorkspace: false,
    isAuthReady: overrides.isAuthReady,
    googleAccessToken: null,
    signInWithGoogle: async () => overrides.user as User,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    provisionPersonalWorkspace: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: overrides.user ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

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

  it('buildMapParcelPath builds /app/map?erf=<encoded> without location param and falls back to /app/map', () => {
    assert.strictEqual(buildMapParcelPath(), '/app/map');
    assert.strictEqual(buildMapParcelPath(null), '/app/map');
    assert.strictEqual(buildMapParcelPath(''), '/app/map');
    assert.strictEqual(buildMapParcelPath('   '), '/app/map');
    assert.strictEqual(buildMapParcelPath(' 1234 '), '/app/map?erf=1234');
    assert.strictEqual(buildMapParcelPath('1234/5'), '/app/map?erf=1234%2F5');
    assert.strictEqual(buildMapParcelPath('ERF 99').includes('location='), false);
  });

  it('renders RatesCalculatorPage via SSR without AuthProvider with ?erf= map link and dossier CTA', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/rates?erf=9901&suburb=CLAREMONT'] },
        React.createElement(RatesCalculatorPage)
      )
    );
    assert.ok(html.includes('/app/map?erf=9901'), 'SSR output must include ?erf=9901 map handoff');
    assert.ok(
      html.includes(`R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`),
      'SSR output must include dossier CTA price from DOSSIER_TIERS'
    );
  });

  it('omits dossier CTA in workspace variant and when onRequestDossier is not provided', () => {
    const workspaceHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(RatesCalculatorPanel, {
          variant: 'workspace',
          erfNumber: '1234',
        })
      )
    );
    assert.strictEqual(workspaceHtml.includes('Order Property Dossier'), false);
    assert.strictEqual(workspaceHtml.includes('Open Live Parcel Map'), false);

    const editorialWithoutCallbackHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(RatesCalculatorPanel, {
          variant: 'editorial',
          erfNumber: '1234',
        })
      )
    );
    assert.strictEqual(editorialWithoutCallbackHtml.includes('Order Property Dossier'), false);
    assert.ok(editorialWithoutCallbackHtml.includes('/app/map?erf=1234'));
  });

  it('updates ?erf= map link on parcel resolution and opens prefilled CommercialSnapshotCheckoutModal on dossier CTA click', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const domGlobalKeys = [
      'window',
      'document',
      'EventTarget',
      'Event',
      'CustomEvent',
      'NodeFilter',
      'HTMLElement',
      'HTMLInputElement',
      'HTMLTextAreaElement',
      'HTMLSelectElement',
      'HTMLFormElement',
      'SVGElement',
      'Element',
      'Node',
      'MutationObserver',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'IS_REACT_ACT_ENVIRONMENT',
      'fetch',
    ] as const;
    const savedGlobals = new Map<string, unknown>();
    for (const key of domGlobalKeys) {
      savedGlobals.set(key, g[key]);
    }

    g.window = dom.window;
    g.document = dom.window.document;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.NodeFilter = dom.window.NodeFilter;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
    g.HTMLSelectElement = dom.window.HTMLSelectElement;
    g.HTMLFormElement = dom.window.HTMLFormElement;
    g.SVGElement = dom.window.SVGElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame =
      dom.window.requestAnimationFrame?.bind(dom.window) ??
      ((cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
    g.cancelAnimationFrame =
      dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.fetch = async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            found: true,
            erfNumber: '1234',
            suburb: 'SEA POINT',
            zoning: 'GR4',
            extentM2: 650,
            address: '10 Main Road, Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      // Before resolution: map link falls back to bare /app/map
      const findMapLink = () =>
        Array.from<Element>(container.querySelectorAll('a')).find((a) =>
          (a.textContent || '').includes('Open Live Parcel Map')
        ) as HTMLAnchorElement | undefined;

      const findDossierBtn = () =>
        Array.from<Element>(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Order Property Dossier')
        ) as HTMLButtonElement | undefined;

      const initialMapLink = findMapLink();
      assert.ok(initialMapLink, 'Open Live Parcel Map link must render');
      assert.strictEqual(initialMapLink.getAttribute('href'), '/app/map');

      // Clicking dossier CTA with no erf resolved opens modal with editable empty erf input
      const dossierBtnBefore = findDossierBtn();
      assert.ok(dossierBtnBefore, 'Dossier CTA button must render in editorial mode');
      assert.ok(
        (dossierBtnBefore.textContent || '').includes(
          `R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`
        ),
        'Dossier CTA must display Tier 1 price from DOSSIER_TIERS'
      );

      await act(async () => {
        dossierBtnBefore.click();
      });
      // Wait for React.lazy modal chunk to resolve
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      const emptyErfInput = dom.window.document.querySelector(
        '#checkout-erf-number'
      ) as HTMLInputElement | null;
      assert.ok(emptyErfInput, 'Checkout modal must render editable erf input when no erf is resolved');
      assert.strictEqual(emptyErfInput.value, '');

      // Close modal
      const closeBtn = Array.from<Element>(dom.window.document.querySelectorAll('button')).find(
        (b) =>
          b.getAttribute('aria-label') === 'Close checkout modal' ||
          (b.textContent || '').trim() === 'Cancel'
      ) as HTMLButtonElement | undefined;
      assert.ok(closeBtn, 'Modal must have a close/cancel button');
      await act(async () => {
        closeBtn.click();
      });

      // Perform live parcel lookup for Erf 1234 in Sea Point
      const erfInput = container.querySelector('#rates-erf-input') as HTMLInputElement | null;
      const suburbInput = container.querySelector('#rates-suburb-input') as HTMLInputElement | null;
      assert.ok(erfInput && suburbInput, 'Erf and suburb lookup inputs must render');

      await act(async () => {
        setNativeValue(erfInput, '1234');
        setNativeValue(suburbInput, 'SEA POINT');
      });

      const lookupBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Look up Erf')
      ) as HTMLButtonElement | undefined;
      assert.ok(lookupBtn, 'Look up Erf button must render');

      await act(async () => {
        lookupBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      // After resolution: map link carries ?erf=1234
      const resolvedMapLink = findMapLink();
      assert.strictEqual(resolvedMapLink?.getAttribute('href'), '/app/map?erf=1234');

      // Clicking dossier CTA now opens modal pre-filled with Erf 1234 and SEA POINT
      const dossierBtnAfter = findDossierBtn();
      assert.ok(dossierBtnAfter);
      await act(async () => {
        dossierBtnAfter.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      const modalText = dom.window.document.body.textContent || '';
      assert.ok(modalText.includes('1234'), 'Modal must display pre-filled erfNumber 1234');
      assert.ok(modalText.includes('SEA POINT'), 'Modal must display pre-filled suburb SEA POINT');
      assert.ok(
        modalText.includes(DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel) ||
          modalText.includes('Tier 1'),
        'Modal must default to TIER_1_FACTUAL'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of savedGlobals.entries()) {
        g[key] = value;
      }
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

  it('allows an already signed-in user on /rates to save a snapshot in one click without redirect or unauthorized notice', async () => {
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

    const signedInUser = { uid: 'rates-user-1', email: 'planner@capewise.test' } as User;
    const authValue = createMockAuthContextValue({ user: signedInUser, isAuthReady: true });

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates'] },
              React.createElement(RatesCalculatorPage)
            )
          )
        );
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      assert.ok(valInput, 'Valuation input must render');
      await act(async () => {
        setNativeValue(valInput, '4200000');
      });

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render');

      await act(async () => {
        saveBtn.click();
      });

      const saved = readRatesSnapshots();
      assert.strictEqual(saved.length, 1, 'Signed-in user must persist exactly 1 snapshot');
      assert.strictEqual(saved[0].marketValueZar, 4_200_000);
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Saved snapshots strip must update immediately'
      );
      assert.ok(
        container.textContent?.includes('Snapshot saved to this browser'),
        'Saved confirmation status must render'
      );
      assert.strictEqual(
        container.querySelector('a[href="/sign-in"]'),
        null,
        'Signed-in user must never see /sign-in unauthorized prompt'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('flushes draft on anonymous save, restores inputs after /sign-in return, auto-saves once under StrictMode, and does not duplicate on reload', async () => {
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

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    const setSelectValue = (el: HTMLSelectElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLSelectElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };

    let capturedReturnDestination: unknown = null;
    const SignInReturnHarness: React.FC<{ signedIn: boolean }> = ({ signedIn }) => {
      const loc = useLocation();
      const navigate = useNavigate();
      const fromState = (loc.state as { from?: unknown } | null)?.from;
      capturedReturnDestination = fromState;
      React.useEffect(() => {
        if (signedIn) {
          navigate(resolveInternalReturnDestination(fromState), { replace: true });
        }
      }, [signedIn, fromState, navigate]);
      return React.createElement('div', { 'data-testid': 'sign-in-harness' }, 'Sign In');
    };

    // Keep MemoryRouter mounted across auth transition using a stateful wrapper
    let setHarnessAuth: ((next: AuthProviderValue) => void) | null = null;
    const FlowShell: React.FC = () => {
      const [authState, setAuthState] = React.useState<AuthProviderValue>(() =>
        createMockAuthContextValue({ user: null, isAuthReady: true })
      );
      setHarnessAuth = setAuthState;
      return React.createElement(
        StrictMode,
        null,
        React.createElement(
          AuthContext.Provider,
          { value: authState },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/rates',
                element: React.createElement(RatesCalculatorPage),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(SignInReturnHarness, {
                  signedIn: Boolean(authState.user),
                }),
              })
            )
          )
        )
      );
    };

    let rootUnmounted = false;

    try {
      await act(async () => {
        root.render(React.createElement(FlowShell));
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect = container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      const commercialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial')) as HTMLButtonElement | undefined;
      const utilitiesCheckbox = container.querySelector(
        'input[type="checkbox"]'
      ) as HTMLInputElement | null;

      assert.ok(valInput && meterSelect && commercialRadio && utilitiesCheckbox);

      // Modify inputs and immediately click Save (< 2000ms debounce window)
      await act(async () => {
        setNativeValue(valInput, '4750000');
        commercialRadio.click();
        setSelectValue(meterSelect, '40');
        utilitiesCheckbox.click();
      });

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn);

      await act(async () => {
        saveBtn.click();
      });

      // Draft and pending-save marker must be flushed immediately to sessionStorage
      const rawDraft = dom.window.sessionStorage.getItem(RATES_DRAFT_STORAGE_KEY);
      assert.ok(rawDraft, 'Draft must be flushed immediately to sessionStorage');
      const parsedDraft = JSON.parse(rawDraft) as Record<string, unknown>;
      assert.strictEqual(parsedDraft.marketValueZar, 4_750_000);
      assert.strictEqual(parsedDraft.category, 'commercial');
      assert.strictEqual(parsedDraft.meterSizeMm, 40);
      assert.strictEqual(parsedDraft.includeFixedUtilities, false);
      assert.ok(
        dom.window.sessionStorage.getItem(RATES_PENDING_SAVE_STORAGE_KEY),
        'Pending-save marker must be recorded in sessionStorage'
      );

      // Follow /sign-in link
      const signInLink = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(signInLink, 'Sign in link must render in unauthorized notice');

      await act(async () => {
        signInLink.click();
      });

      assert.ok(capturedReturnDestination, 'Sign-in route must receive state.from');
      const resolvedDest = resolveInternalReturnDestination(capturedReturnDestination);
      assert.ok(typeof resolvedDest !== 'string' && resolvedDest.pathname === '/rates');
      assert.ok(resolvedDest.search.includes('val=4750000'));
      assert.ok(resolvedDest.search.includes('cat=commercial'));
      assert.ok(resolvedDest.search.includes('meter=40'));

      // Complete sign-in -> SignInReturnHarness navigates back to /rates under StrictMode
      const signedInUser = { uid: 'rates-user-2', email: 'visitor@capewise.test' } as User;
      await act(async () => {
        setHarnessAuth?.(createMockAuthContextValue({ user: signedInUser, isAuthReady: true }));
      });

      // Inputs restored
      const restoredValInput = container.querySelector(
        '#rates-valuation-input'
      ) as HTMLInputElement | null;
      const restoredMeterSelect = container.querySelector(
        '#rates-meter-select'
      ) as HTMLSelectElement | null;
      const restoredCommercialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial'));
      const restoredCheckbox = container.querySelector(
        'input[type="checkbox"]'
      ) as HTMLInputElement | null;

      assert.strictEqual(restoredValInput?.value, '4750000');
      assert.strictEqual(restoredMeterSelect?.value, '40');
      assert.strictEqual(restoredCommercialRadio?.getAttribute('aria-checked'), 'true');
      assert.strictEqual(restoredCheckbox?.checked, false);

      // Pending-save marker cleared and exactly 1 snapshot written even under StrictMode
      assert.strictEqual(
        dom.window.sessionStorage.getItem(RATES_PENDING_SAVE_STORAGE_KEY),
        null,
        'Single-use pending-save marker must be cleared atomically'
      );
      const savedAfterReturn = readRatesSnapshots();
      assert.strictEqual(
        savedAfterReturn.length,
        1,
        'Post-sign-in auto-save must persist exactly 1 snapshot under StrictMode'
      );
      assert.strictEqual(savedAfterReturn[0].marketValueZar, 4_750_000);
      assert.strictEqual(savedAfterReturn[0].category, 'commercial');
      assert.strictEqual(savedAfterReturn[0].meterSizeMm, 40);
      assert.ok(container.textContent?.includes('Saved Snapshots (1/5)'));
      assert.ok(container.textContent?.includes('Snapshot saved to this browser'));

      // Simulate page reload on /rates -> must NOT create a duplicate snapshot
      await act(async () => {
        root.unmount();
        rootUnmounted = true;
      });
      const reloadRoot = createRoot(container);
      try {
        await act(async () => {
          reloadRoot.render(
            React.createElement(
              StrictMode,
              null,
              React.createElement(
                AuthContext.Provider,
                { value: createMockAuthContextValue({ user: signedInUser, isAuthReady: true }) },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/rates?val=4750000&cat=commercial&meter=40'] },
                  React.createElement(RatesCalculatorPage)
                )
              )
            )
          );
        });

        assert.strictEqual(
          readRatesSnapshots().length,
          1,
          'Reloading /rates after post-sign-in save must not duplicate the snapshot'
        );
      } finally {
        await act(async () => {
          reloadRoot.unmount();
        });
      }
    } finally {
      if (!rootUnmounted) {
        await act(async () => {
          root.unmount();
        });
      }
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('triggers on-demand ensureAuthInitialized() when Save is clicked before auth is ready and resolves cleanly for both signed-in and anonymous outcomes', async () => {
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

    let authInitCalls = 0;
    const spyEnsureAuthInitialized = async () => {
      authInitCalls += 1;
    };

    try {
      // Scenario A: cold load with deferred auth settling to a signed-in user
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: createMockAuthContextValue({ user: null, isAuthReady: false }) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates'] },
              React.createElement(RatesCalculatorPanel, {
                variant: 'editorial',
                initialValuationZar: 3_100_000,
                onEnsureAuthInitialized: spyEnsureAuthInitialized,
              })
            )
          )
        );
      });

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn);

      await act(async () => {
        saveBtn.click();
      });

      assert.strictEqual(authInitCalls, 1, 'Clicking Save before auth is ready must call ensureAuthInitialized()');
      assert.strictEqual(
        container.querySelector('a[href="/sign-in"]'),
        null,
        'Must not show false unauthorized prompt while auth is still hydrating'
      );
      assert.ok(
        container.textContent?.includes('Checking session...'),
        'Save button must indicate session check while awaiting auth readiness'
      );

      // Auth settles with a returning signed-in user
      const returningUser = { uid: 'rates-user-3', email: 'returning@capewise.test' } as User;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: createMockAuthContextValue({ user: returningUser, isAuthReady: true }) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates'] },
              React.createElement(RatesCalculatorPanel, {
                variant: 'editorial',
                initialValuationZar: 3_100_000,
                onEnsureAuthInitialized: spyEnsureAuthInitialized,
              })
            )
          )
        );
      });

      assert.strictEqual(readRatesSnapshots().length, 1, 'Settling to signed-in user must persist snapshot immediately');
      assert.strictEqual(readRatesSnapshots()[0].marketValueZar, 3_100_000);
      assert.strictEqual(
        container.querySelector('a[href="/sign-in"]'),
        null,
        'Signed-in user must never see unauthorized notice'
      );
      assert.ok(container.textContent?.includes('Snapshot saved to this browser'));

      // Scenario B: cold load with deferred auth settling to anonymous (user: null)
      await act(async () => {
        root.unmount();
      });
      dom.window.localStorage.clear();
      dom.window.sessionStorage.clear();
      authInitCalls = 0;

      const root2 = createRoot(container);
      try {
        await act(async () => {
          root2.render(
            React.createElement(
              AuthContext.Provider,
              { value: createMockAuthContextValue({ user: null, isAuthReady: false }) },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/rates'] },
                React.createElement(RatesCalculatorPanel, {
                  variant: 'editorial',
                  initialValuationZar: 2_900_000,
                  onEnsureAuthInitialized: spyEnsureAuthInitialized,
                })
              )
            )
          );
        });

        const saveBtn2 = (
          Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => (b.textContent || '').includes('Save Estimate Snapshot'));
        assert.ok(saveBtn2);

        await act(async () => {
          saveBtn2.click();
        });

        assert.strictEqual(authInitCalls, 1);
        assert.strictEqual(container.querySelector('a[href="/sign-in"]'), null);

        // Auth settles with user: null
        await act(async () => {
          root2.render(
            React.createElement(
              AuthContext.Provider,
              { value: createMockAuthContextValue({ user: null, isAuthReady: true }) },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/rates'] },
                React.createElement(RatesCalculatorPanel, {
                  variant: 'editorial',
                  initialValuationZar: 2_900_000,
                  onEnsureAuthInitialized: spyEnsureAuthInitialized,
                })
              )
            )
          );
        });

        assert.ok(
          container.querySelector('a[href="/sign-in"]'),
          'Settling to anonymous user must display /sign-in unauthorized prompt'
        );
        assert.ok(
          dom.window.sessionStorage.getItem(RATES_PENDING_SAVE_STORAGE_KEY),
          'Settling to anonymous user must record pending-save marker'
        );
        assert.strictEqual(readRatesSnapshots().length, 0);
      } finally {
        await act(async () => {
          root2.unmount();
        });
      }
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
