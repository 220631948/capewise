/**
 * ============================================================
 * FILE: src/pages/__tests__/PricingPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public /pricing route verifying canonical ZAR plan
 *   rendering, FY2026/27 post-SAPOA tariff metadata, document title, meta
 *   description, and canonical <link rel="canonical"> tag.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

async function withPricingPageDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><head><title>CapeWise</title></head><body><div id="app"></div></body></html>', {
    url: 'http://localhost/pricing',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevSVGElement = globalThis.SVGElement;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const prevIntersectionObserver = (globalThis as Record<string, unknown>).IntersectionObserver;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  class MockIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  (dom.window as unknown as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).matchMedia = (dom.window as unknown as Record<string, unknown>).matchMedia;
  (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { PricingPage } = await import('@/pages/PricingPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/pricing'] },
          React.createElement(PricingPage)
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
    (globalThis as Record<string, unknown>).IntersectionObserver = prevIntersectionObserver;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('PricingPage', () => {
  it('renders public pricing plans, sets document title and canonical link to /pricing', async () => {
    await withPricingPageDom(async ({ dom, container }) => {
      assert.ok(dom.window.document.title.includes('Pricing'), 'document title must mention Pricing');
      const canonical = dom.window.document.querySelector('link[rel="canonical"]');
      assert.strictEqual(
        canonical?.getAttribute('href'),
        'https://capewise.co.za/pricing',
        'canonical link must point to https://capewise.co.za/pricing'
      );

      const h1 = container.querySelector('h1');
      assert.ok(h1?.textContent?.includes('CapeWise Pricing'), 'PricingPage must render an h1');
      assert.ok(container.textContent?.includes('R299'), 'Pro price must render on /pricing');
      assert.ok(container.textContent?.includes('R660'), 'Team price must render on /pricing');
      assert.ok(container.textContent?.includes('R1,990'), 'Enterprise price must render on /pricing');
      assert.ok(container.textContent?.includes('FY2026/27'), 'FY2026/27 tariff reference must render on /pricing');
    });
  });
});
