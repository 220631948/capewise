/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SolarPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SolarPage, ScreenTab, and SitesTab verifying that
 *   direct visits to /app/solar render an honest authenticated preview
 *   banner with links to operational Spatial views, no infinite tile
 *   loading skeleton, explicit sample-data labeling, no dead Save Polygon
 *   button, and zero internal spec tags or contradictory public/no-login claims.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';

async function withSolarDom(
  renderElement: () => Promise<React.ReactElement>,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEventTarget = globalThis.EventTarget;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevNodeFilter = globalThis.NodeFilter;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(
    dom.window
  );
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const element = await renderElement();
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/solar'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/solar',
              element,
            })
          )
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
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('SolarPage & Solar Preview Tabs', () => {
  it('renders an honest preview banner, operational Spatial links, and unavailable ScreenTab state without internal tags or public/no-login claims', async () => {
    await withSolarDom(
      async () => {
        const { SolarPage } = await import('@/pages/app/SolarPage');
        return React.createElement(SolarPage);
      },
      async ({ container }) => {
        const text = container.textContent ?? '';

        // Preview banner & honest unavailable state
        assert.ok(
          text.includes('Solar Analysis is currently in development'),
          'must render development preview banner'
        );
        assert.ok(
          text.includes('Pre-computed solar screening tiles are not yet active'),
          'ScreenTab must render honest unavailable state'
        );
        assert.ok(
          !text.includes('Loading solar tiles'),
          'must never trap users on Loading solar tiles skeleton'
        );

        // Links back to operational Spatial modules
        const hrefs = Array.from(container.querySelectorAll('a')).map((a) =>
          a.getAttribute('href')
        );
        assert.ok(hrefs.includes('/app/map'), 'must link back to /app/map');
        assert.ok(hrefs.includes('/app/planning'), 'must link back to /app/planning');

        // Zero internal spec IDs or contradictory public/no-login claims
        for (const forbidden of [
          'FEAT-SOL-001',
          'D-10',
          'PBI-046',
          'D-22/D-23',
          'D-24',
          'OQ4',
          'Free, Public, No Login',
          'Public Screening — Free',
        ]) {
          assert.ok(!text.includes(forbidden), `SolarPage must not expose "${forbidden}"`);
        }
      }
    );
  });

  it('labels SitesTab fixture explicitly as sample data, omits PBI-046, and removes the dead Save Polygon button', async () => {
    await withSolarDom(
      async () => {
        const { SitesTab } = await import('@/components/solar/SitesTab');
        return React.createElement(SitesTab);
      },
      async ({ dom, container }) => {
        const text = container.textContent ?? '';
        assert.ok(!text.includes('PBI-046'), 'SitesTab must not expose PBI-046');
        assert.ok(text.includes('Sample Data'), 'SitesTab must explicitly badge sample data');
        assert.ok(
          text.includes('Sample Site Data'),
          'Site card must explicitly label sample site data'
        );

        // Open MobileCaptureDialog and verify Save Polygon button is absent
        const previewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Mobile Capture Preview')
        );
        assert.ok(previewBtn, 'Mobile Capture Preview button must render');

        await act(async () => {
          previewBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });

        const dialogText = dom.window.document.body.textContent ?? '';
        assert.ok(
          !dialogText.includes('Save Polygon'),
          'MobileCaptureDialog must not render an unwired Save Polygon button'
        );
      }
    );
  });
});
