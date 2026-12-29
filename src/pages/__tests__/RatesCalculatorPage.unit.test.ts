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
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { AppRatesCalculatorPage } from '@/pages/app/AppRatesCalculatorPage';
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

  it('renders AppRatesCalculatorPage in workspace mode without surface-950/public-editorial and saves snapshots', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/rates?val=4800000&cat=commercial&meter=25&erf=2045&suburb=SEA+POINT',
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
                '/app/rates?val=4800000&cat=commercial&meter=25&erf=2045&suburb=SEA+POINT',
              ],
            },
            React.createElement(AppRatesCalculatorPage)
          )
        );
      });

      assert.ok(
        !container.innerHTML.includes('public-editorial'),
        'AppRatesCalculatorPage must not apply .public-editorial inside AppLayout'
      );
      assert.ok(
        !container.innerHTML.includes('surface-950'),
        'AppRatesCalculatorPage must not use surface-950 tokens'
      );

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect = container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      assert.strictEqual(valInput?.value, '4800000');
      assert.strictEqual(meterSelect?.value, '25');

      const mapLink = Array.from<HTMLAnchorElement>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Live Parcel Map')
      );
      assert.ok(mapLink, 'Open Live Parcel Map link must render on /app/rates');
      assert.strictEqual(mapLink.getAttribute('href'), '/app/map?erf=2045');

      const saveBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render');

      await act(async () => {
        saveBtn.click();
      });

      assert.ok(
        container.textContent?.includes("Snapshot saved to this browser's local workspace storage."),
        'Saving in /app/rates workspace mode must succeed and show saved confirmation'
      );
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Saved snapshot must appear in comparison strip'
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

  it('flushes edits within <2000ms before navigating to /sign-in with /app/rates return state, before /app/map, and on unmount', async () => {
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

    let capturedSignInFrom: { pathname?: string; search?: string } | undefined;
    const SignInCapture: React.FC = () => {
      const loc = useLocation();
      const state = loc.state as { from?: { pathname?: string; search?: string } } | null;
      capturedSignInFrom = state?.from;
      return React.createElement('div', null, 'Sign in destination');
    };

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      // 1. Edit valuation, click Save -> Sign in immediately (<2000ms) -> flushes draft + sets /app/rates?... return target
      const root1 = createRoot(container);
      await act(async () => {
        root1.render(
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
                element: React.createElement(SignInCapture),
              })
            )
          )
        );
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      assert.ok(valInput);
      await act(async () => {
        setNativeValue(valInput, '6150000');
      });

      const commercialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial')) as HTMLButtonElement | undefined;
      assert.ok(commercialRadio);
      await act(async () => {
        commercialRadio.click();
      });

      const saveBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find(
        (b) => (b.textContent || '').includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn);
      await act(async () => {
        saveBtn.click();
      });

      const signInLink = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(signInLink, 'Sign in link must render after editorial save click');
      await act(async () => {
        signInLink.click();
      });

      assert.strictEqual(capturedSignInFrom?.pathname, '/app/rates');
      const returnParams = new URLSearchParams(capturedSignInFrom?.search || '');
      assert.strictEqual(returnParams.get('val'), '6150000');
      assert.strictEqual(returnParams.get('cat'), 'commercial');

      const flushedDraft = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number; category?: string };
      assert.strictEqual(flushedDraft.marketValueZar, 6150000);
      assert.strictEqual(flushedDraft.category, 'commercial');

      await act(async () => {
        root1.unmount();
      });

      // 2. Unmount flush within <2000ms persists draft and invokes onStateChange synchronously
      dom.window.sessionStorage.clear();
      const flushedSnapshots: Array<{ marketValueZar: number; category: string }> = [];
      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPanel, {
              variant: 'editorial',
              onStateChange: (snap) => {
                flushedSnapshots.push({
                  marketValueZar: snap.marketValueZar,
                  category: snap.category,
                });
              },
            })
          )
        );
      });

      const valInput2 = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      assert.ok(valInput2);
      await act(async () => {
        setNativeValue(valInput2, '7250000');
      });

      await act(async () => {
        root2.unmount();
      });

      const unmountDraft = JSON.parse(
        dom.window.sessionStorage.getItem('capewise:rates-calculator:draft') || '{}'
      ) as { marketValueZar?: number };
      assert.strictEqual(unmountDraft.marketValueZar, 7250000);
      assert.ok(
        flushedSnapshots.some((s) => s.marketValueZar === 7250000),
        'Unmounting with pending edits must flush onStateChange synchronously'
      );
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('hydrates resolvedParcel on mount when ?erf= is present without clobbering explicit ?val= or ?cat= and encodes ?erf= on map link', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/rates?erf=1234/A&val=5400000&cat=commercial',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = globalThis.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let erfLookupCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/commercial/lookup/erf')) {
        erfLookupCount += 1;
        return new Response(
          JSON.stringify({
            erfNumber: '1234/A',
            suburb: 'SEA POINT',
            zoning: 'Single Residential 1',
            extentM2: 620,
            address: '10 Main Road, Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('/api/suburbs')) {
        return new Response(JSON.stringify({ suburbs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/rates?erf=1234/A&val=5400000&cat=commercial'] },
            React.createElement(AppRatesCalculatorPage)
          )
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      assert.strictEqual(erfLookupCount, 1, 'Mount ?erf= hydration must trigger exactly once');
      assert.ok(
        container.textContent?.includes('10 Main Road, Sea Point'),
        'Resolved parcel address must hydrate on mount'
      );
      assert.ok(
        container.textContent?.includes('Single Residential 1'),
        'Resolved parcel zoning must hydrate on mount'
      );

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const commercialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Commercial'));

      assert.strictEqual(valInput?.value, '5400000', 'Explicit ?val= must not be clobbered');
      assert.strictEqual(
        commercialRadio?.getAttribute('aria-checked'),
        'true',
        'Explicit ?cat=commercial must not be overwritten by Single Residential 1 zoning'
      );

      const mapLink = Array.from<HTMLAnchorElement>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Live Parcel Map')
      );
      assert.strictEqual(mapLink?.getAttribute('href'), '/app/map?erf=1234%2FA');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
