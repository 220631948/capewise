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
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { PaiaPage } from '@/pages/PaiaPage';
import { TermsPage } from '@/pages/TermsPage';
import { RatesCalculatorPanel, deriveRatesUiState } from '@/components/rates/RatesCalculatorPanel';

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
      deriveRatesUiState({
        isLoading: true,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: true,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: true,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: true,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: true,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: true,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: true,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: true,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: false,
      }),
      deriveRatesUiState({
        isLoading: false,
        isOffline: false,
        isSlow: false,
        isRetrying: false,
        hasError: false,
        isForbidden: false,
        isEmpty: false,
        isUnauthorizedSave: false,
        isPartialUtilities: true,
      }),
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

      const input = container.querySelector(
        'input[type="number"], input[inputmode="decimal"]'
      ) as HTMLInputElement;
      assert.ok(input, 'Market valuation input must render');

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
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
});
