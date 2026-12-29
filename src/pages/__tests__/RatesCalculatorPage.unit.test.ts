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
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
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

  it('allows authenticated users to save snapshots on /rates while preserving .public-editorial styling', async () => {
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

    const mockAuthValue = {
      user: { uid: 'auth-user-1', email: 'buyer@capewise.co.za' } as User,
      claims: { role: 'standard_user', tenantId: 'tenant-1' },
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({ uid: 'auth-user-1' } as User),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => true,
      role: 'standard_user',
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: mockAuthValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates?val=3400000&cat=residential'] },
              React.createElement(RatesCalculatorPage)
            )
          )
        );
      });

      assert.ok(
        container.querySelector('.public-editorial'),
        'Signed-in /rates page must preserve .public-editorial visual styling'
      );

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render');

      await act(async () => {
        saveBtn.click();
      });

      const pageText = container.textContent || '';
      assert.ok(
        pageText.includes("Snapshot saved to this browser's local workspace storage."),
        'Signed-in save must set saved confirmation status'
      );
      assert.ok(
        pageText.includes('Saved Snapshots (1/5)'),
        'Signed-in save must render the Saved Snapshots strip'
      );
      assert.ok(
        !pageText.includes('Sign in to open an authenticated workspace session'),
        'Signed-in save must not show the unauthorized prompt'
      );

      const storedRaw = dom.window.localStorage.getItem('capewise:rates-snapshot:custom');
      assert.ok(storedRaw, 'Snapshot must be persisted in localStorage');
      const stored = JSON.parse(storedRaw) as Array<{ marketValueZar: number; category: string }>;
      assert.strictEqual(stored.length, 1);
      assert.strictEqual(stored[0].marketValueZar, 3_400_000);
      assert.strictEqual(stored[0].category, 'residential');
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

  it('flushes draft and query params synchronously before /sign-in navigation and completes save after returning authenticated', async () => {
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

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    const guestAuthValue = {
      user: null,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({ uid: 'auth-user-2' } as User),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => false,
      role: null,
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    let capturedFrom: { pathname?: string; search?: string } | null = null;
    const SignInProbe: React.FC = () => {
      const loc = useLocation();
      const state = loc.state as { from?: { pathname?: string; search?: string } } | null;
      capturedFrom = state?.from ?? null;
      return React.createElement('div', null, 'SignInProbe');
    };

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: guestAuthValue },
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
                  element: React.createElement(SignInProbe),
                })
              )
            )
          )
        );
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
      const commercialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial')) as HTMLButtonElement;

      // Edit valuation & category without waiting 2000ms debounce
      await act(async () => {
        setNativeValue(valInput, '4750000');
        commercialRadio.click();
      });

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn);

      await act(async () => {
        saveBtn.click();
      });

      // Guest save shows unauthorized prompt and flushes draft immediately
      const draftAfterUnauthorized = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number; category?: string };
      assert.strictEqual(draftAfterUnauthorized.marketValueZar, 4_750_000);
      assert.strictEqual(draftAfterUnauthorized.category, 'commercial');

      // Make another immediate edit (category change) right before clicking Sign in without waiting 2000ms
      const industrialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial')) as HTMLButtonElement;
      await act(async () => {
        industrialRadio.click();
      });

      const signInLink = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(signInLink, 'Sign in link must render after guest save attempt');

      await act(async () => {
        signInLink.click();
      });

      const draftBeforeSignIn = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number; category?: string };
      assert.strictEqual(draftBeforeSignIn.marketValueZar, 4_750_000);
      assert.strictEqual(draftBeforeSignIn.category, 'industrial');
      assert.strictEqual(capturedFrom?.pathname, '/rates');
      const fromParams = new URLSearchParams(capturedFrom?.search || '');
      assert.strictEqual(fromParams.get('val'), '4750000');
      assert.strictEqual(fromParams.get('cat'), 'industrial');

      await act(async () => {
        root.unmount();
      });

      // Return to /rates authenticated -> inputs restored and next save succeeds
      const returnPath = `${capturedFrom?.pathname || '/rates'}${capturedFrom?.search || ''}`;
      const authedAuthValue = {
        ...guestAuthValue,
        user: { uid: 'auth-user-2', email: 'returning@capewise.co.za' } as User,
        role: 'standard_user',
      };
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            AuthContext.Provider,
            { value: authedAuthValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: [returnPath] },
              React.createElement(RatesCalculatorPage)
            )
          )
        );
      });

      const restoredVal = container.querySelector('#rates-valuation-input') as HTMLInputElement;
      assert.strictEqual(restoredVal.value, '4750000');
      const restoredIndustrial = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));
      assert.strictEqual(restoredIndustrial?.getAttribute('aria-checked'), 'true');

      const saveBtn2 = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn2);
      await act(async () => {
        saveBtn2.click();
      });

      assert.ok(
        (container.textContent || '').includes("Snapshot saved to this browser's local workspace storage."),
        'Returning authenticated user must be able to save snapshot on /rates'
      );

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

  it('forwards ?erf= to Open Live Parcel Map, flushes edits before map navigation and unmount, and hydrates ?erf= on mount without overwriting explicit ?val= or ?cat=', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = globalThis.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const erfLookupUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/commercial/lookup/erf')) {
        erfLookupUrls.push(url);
        return new Response(
          JSON.stringify({
            erfNumber: '4567',
            suburb: 'PAARDEN EILAND',
            zoning: 'General Business 1',
            extentM2: 1820,
            address: '22 Section Street, Paarden Eiland',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({
            suburbs: [
              {
                suburb: 'PAARDEN EILAND',
                medianValueZar: 7_100_000,
                propertyCount: 310,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      // 1. Without activeErfNumber, Open Live Parcel Map links to bare /app/map
      const rootEmpty = createRoot(container);
      await act(async () => {
        rootEmpty.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const bareMapLink = Array.from<HTMLAnchorElement>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Live Parcel Map')
      );
      assert.strictEqual(bareMapLink?.getAttribute('href'), '/app/map');

      // Edit immediately before unmount -> unmount flushes draft synchronously
      const emptyValInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
      await act(async () => {
        setNativeValue(emptyValInput, '6300000');
      });
      await act(async () => {
        rootEmpty.unmount();
      });

      const unmountDraft = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number };
      assert.strictEqual(
        unmountDraft.marketValueZar,
        6_300_000,
        'Unmounting must flush pending draft edits synchronously to sessionStorage'
      );

      // 2. Loading /rates?erf=4567&suburb=PAARDEN+EILAND&val=5200000&cat=industrial hydrates parcel once without overwriting val or cat
      let mapRouteSearch = '';
      const MapProbe: React.FC = () => {
        const loc = useLocation();
        mapRouteSearch = loc.search;
        return React.createElement('div', null, 'MapProbe');
      };

      const rootHydrated = createRoot(container);
      await act(async () => {
        rootHydrated.render(
          React.createElement(
            MemoryRouter,
            {
              initialEntries: [
                '/rates?erf=4567&suburb=PAARDEN+EILAND&val=5200000&cat=industrial',
              ],
            },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/rates',
                element: React.createElement(RatesCalculatorPage),
              }),
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(MapProbe),
              })
            )
          )
        );
      });

      assert.strictEqual(
        erfLookupUrls.length,
        1,
        'Mount-time ?erf= hydration must trigger exactly one /api/commercial/lookup/erf call'
      );
      assert.ok(erfLookupUrls[0].includes('erfNumber=4567'));
      assert.ok(erfLookupUrls[0].includes('suburb=PAARDEN+EILAND'));

      const pageText = container.textContent || '';
      assert.ok(
        pageText.includes('22 Section Street, Paarden Eiland'),
        'Mount-time ?erf= hydration must render resolved parcel address'
      );
      assert.ok(
        pageText.includes('General Business 1'),
        'Mount-time ?erf= hydration must render resolved parcel zoning'
      );

      const hydratedValInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
      const industrialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));
      assert.strictEqual(
        hydratedValInput.value,
        '5200000',
        'Mount-time ?erf= hydration must preserve explicit ?val=5200000'
      );
      assert.strictEqual(
        industrialRadio?.getAttribute('aria-checked'),
        'true',
        'Mount-time ?erf= hydration must preserve explicit ?cat=industrial even when zoning is General Business 1'
      );

      const erfMapLink = Array.from<HTMLAnchorElement>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Live Parcel Map')
      );
      assert.strictEqual(
        erfMapLink?.getAttribute('href'),
        '/app/map?erf=4567',
        'Open Live Parcel Map must append ?erf=4567 when activeErfNumber is set'
      );

      // Immediate edit before clicking Open Live Parcel Map flushes draft and navigates with ?erf=4567
      await act(async () => {
        setNativeValue(hydratedValInput, '5850000');
      });
      await act(async () => {
        erfMapLink?.click();
      });

      const draftBeforeMap = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number; erfNumber?: string };
      assert.strictEqual(draftBeforeMap.marketValueZar, 5_850_000);
      assert.strictEqual(draftBeforeMap.erfNumber, '4567');
      assert.strictEqual(mapRouteSearch, '?erf=4567');

      await act(async () => {
        rootHydrated.unmount();
      });
    } finally {
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
