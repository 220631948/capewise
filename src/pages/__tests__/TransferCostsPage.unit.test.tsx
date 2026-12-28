/**
 * ============================================================
 * FILE: src/pages/__tests__/TransferCostsPage.unit.test.tsx
 * PURPOSE:
 *   SSR and interactive jsdom tests for TransferCostsPage,
 *   TransferCostsCalculatorPanel, PublicLayout navigation links,
 *   RatesCalculatorPage cross-link banner, GET /api/commercial/lookup/erf
 *   (200, 409, 404, 503), and pre-offer dossier upsell compliance.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { TransferCostsPage } from '@/pages/TransferCostsPage';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AuthContext } from '@/contexts/AuthContext';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  SAMPLE_SEA_POINT_PDF_HREF,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';

const MOCK_AUTH_VALUE = {
  user: null,
  logout: async () => undefined,
} as unknown as React.ContextType<typeof AuthContext>;

function withProviders(element: React.ReactElement, initialEntries: string[] = ['/transfer-costs']) {
  return React.createElement(
    MotionPreferenceProvider,
    null,
    React.createElement(
      AuthContext.Provider,
      { value: MOCK_AUTH_VALUE },
      React.createElement(MemoryRouter, { initialEntries }, element)
    )
  );
}

async function withJsdom(url: string, run: (dom: JSDOM) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const g = globalThis as Record<string, unknown>;
  const domWin = dom.window as unknown as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'navigator',
    'fetch',
    'HTMLElement',
    'HTMLFormElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'HTMLSelectElement',
    'SVGElement',
    'Node',
    'NodeFilter',
    'Element',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'FocusEvent',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const resizeObserverCtor = domWin.ResizeObserver ?? ResizeObserverStub;
  if (!domWin.ResizeObserver) {
    domWin.ResizeObserver = resizeObserverCtor;
  }

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = resizeObserverCtor;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    await run(dom);
  } finally {
    for (const key of keys) {
      const desc = saved.get(key);
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete g[key];
      }
    }
    dom.window.close();
  }
}

describe('TransferCostsPage & Public Navigation Unit Suite', () => {
  it('renders TransferCostsPage via SSR with SARS brackets, CoCT rates, and compliant dossier upsell', () => {
    const html = renderToStaticMarkup(
      withProviders(React.createElement(TransferCostsPage), ['/transfer-costs'])
    );

    assert.ok(html.includes('Cape Town Transfer Duty'));
    assert.ok(html.includes('2025/26'));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`));
    assert.ok(html.includes('Before you sign the Offer to Purchase'));
    assert.ok(html.includes(SAMPLE_SEA_POINT_PDF_HREF));
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.ok(html.includes(getPopiaWarrantyNotice(false)));
  });

  it('exposes /transfer-costs in PublicLayout nav/footer and cross-links from RatesCalculatorPage', () => {
    const layoutHtml = renderToStaticMarkup(
      withProviders(React.createElement(PublicLayout), ['/'])
    );
    assert.ok(layoutHtml.includes('href="/transfer-costs"'), 'PublicLayout must link to /transfer-costs');

    const ratesHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/rates?val=3200000&cat=commercial&erf=1234&suburb=SEA+POINT'] },
        React.createElement(RatesCalculatorPage)
      )
    );
    assert.ok(
      ratesHtml.includes('/transfer-costs?price=3200000'),
      'RatesCalculatorPage must cross-link to /transfer-costs with prefilled context'
    );
  });

  it('jsdom: validates onBlur without premature role="alert", supports 100% cash mode, VAT toggle, and copy-link', async () => {
    await withJsdom('http://localhost/transfer-costs', async (dom) => {
      let copiedUrl = '';
      Object.defineProperty(dom.window.navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            copiedUrl = text;
          },
        },
        configurable: true,
      });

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
            withProviders(React.createElement(TransferCostsPage), [
              '/transfer-costs?price=2500000&deposit=250000&rate=11.25&term=20',
            ])
          );
        });

        const priceInput = container.querySelector('#transfer-price-input') as HTMLInputElement;
        assert.ok(priceInput, 'Purchase price input must render');

        // Typing negative value must NOT raise role="alert" before blur
        await act(async () => {
          setNativeValue(priceInput, '-100');
        });
        assert.strictEqual(container.querySelector('[role="alert"]'), null);

        // Blur triggers role="alert"
        await act(async () => {
          priceInput.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
          priceInput.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
        });
        assert.ok(container.querySelector('[role="alert"]'), 'onBlur must show validation alert');

        // Restore valid price R2,500,000
        await act(async () => {
          setNativeValue(priceInput, '2500000');
        });

        // Click 100% Cash preset -> hides bond registration attorney fee & sets bond repayment to R 0
        const cashBtn = (
          Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => (b.textContent || '').includes('100% Cash'));
        assert.ok(cashBtn, '100% Cash preset button must exist');
        await act(async () => {
          cashBtn.click();
        });
        assert.ok(
          container.textContent?.includes('Cash purchase (100% deposit)'),
          'Cash purchase banner must appear'
        );
        assert.ok(
          !container.textContent?.includes('Bond Registration Attorney Fee'),
          'Bond registration attorney fee row must be hidden for 100% cash purchase'
        );

        // Toggle VAT-inclusive sale -> sets transfer duty to R 0 and shows Section 9(15) statutory note
        const vatSwitch = container.querySelector('button[role="switch"]') as HTMLButtonElement;
        assert.ok(vatSwitch, 'VAT-inclusive switch must render');
        await act(async () => {
          vatSwitch.click();
        });
        assert.strictEqual(vatSwitch.getAttribute('aria-checked'), 'true');
        assert.ok(
          container.textContent?.includes('Section 9(15)'),
          'VAT-inclusive toggle must display statutory exemption note'
        );

        // Copy shareable link
        const copyBtn = (
          Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => (b.textContent || '').includes('Copy shareable breakdown link'));
        assert.ok(copyBtn, 'Copy shareable link button must exist');
        await act(async () => {
          copyBtn.click();
        });
        assert.ok(
          copiedUrl.includes('/transfer-costs?price=2500000&deposit=2500000') &&
            copiedUrl.includes('vat=1'),
          `Expected shareable URL with params, received: ${copiedUrl}`
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('jsdom: handles GET /api/commercial/lookup/erf 200 prefill, 409 disambiguation, 404 fallback, and 503 offline', async () => {
    await withJsdom('http://localhost/transfer-costs', async (dom) => {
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

      const fetchCalls: string[] = [];
      let nextResponse: { status: number; body: Record<string, unknown> } = {
        status: 200,
        body: {},
      };

      (globalThis as Record<string, unknown>).fetch = async (url: string) => {
        fetchCalls.push(String(url));
        return {
          ok: nextResponse.status >= 200 && nextResponse.status < 300,
          status: nextResponse.status,
          json: async () => nextResponse.body,
        };
      };

      try {
        await act(async () => {
          root.render(
            withProviders(React.createElement(TransferCostsPage), ['/transfer-costs'])
          );
        });

        const erfInput = container.querySelector('#transfer-erf-input') as HTMLInputElement;
        const lookupBtn = (
          Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => (b.textContent || '').includes('Lookup Erf'));
        assert.ok(erfInput && lookupBtn);

        // 1) 409 Ambiguous suburb disambiguation
        nextResponse = {
          status: 409,
          body: { code: 'ERF_AMBIGUOUS', suburbs: ['SEA POINT', 'CLAREMONT'] },
        };
        await act(async () => {
          setNativeValue(erfInput, '1234');
        });
        await act(async () => {
          lookupBtn.click();
        });
        assert.ok(fetchCalls[0]?.includes('/api/commercial/lookup/erf?erfNumber=1234'));
        const seaPointChip = (
          Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => b.textContent?.trim() === 'SEA POINT');
        assert.ok(seaPointChip, '409 response must render clickable suburb disambiguation chips');

        // 2) Clicking suburb chip triggers 200 prefill & maps GB1 -> commercial category
        nextResponse = {
          status: 200,
          body: {
            erfNumber: '1234',
            suburb: 'SEA POINT',
            zoning: 'GB1',
            extentM2: 650,
            address: '12 MAIN ROAD',
          },
        };
        await act(async () => {
          seaPointChip.click();
        });
        assert.ok(
          fetchCalls[1]?.includes('erfNumber=1234&suburb=SEA+POINT'),
          `Expected disambiguated lookup call, got ${fetchCalls[1]}`
        );
        assert.ok(container.textContent?.includes('Parcel matched: Erf 1234'));
        const categorySelect = container.querySelector(
          '#transfer-category-select'
        ) as HTMLSelectElement;
        assert.strictEqual(categorySelect.value, 'commercial');

        // 3) 404 Not Found manual fallback
        nextResponse = { status: 404, body: { code: 'ERF_NOT_FOUND' } };
        await act(async () => {
          setNativeValue(erfInput, '999999');
        });
        await act(async () => {
          lookupBtn.click();
        });
        assert.ok(
          container.textContent?.includes('No City of Cape Town parcel found'),
          '404 must render non-blocking manual fallback message'
        );

        // 4) 503 Offline graceful degradation
        nextResponse = { status: 503, body: { code: 'CADASTRE_UNAVAILABLE' } };
        await act(async () => {
          lookupBtn.click();
        });
        assert.ok(
          container.textContent?.includes('temporarily offline'),
          '503 must render graceful offline degradation message'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
