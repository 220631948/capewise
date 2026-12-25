/**
 * ============================================================
 * FILE: src/components/solar/__tests__/InsightsTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for InsightsTab verifying honest preview state (disabled
 *   Run Assessment button, no simulated setTimeout run, no static LIVE
 *   badges or no-op Plain Report download button), removal of internal
 *   spec/ticket IDs (FEAT-COMM-001, P0-B, D-22/D-23, D-24, OQ4), and
 *   dispatching COMMERCIAL_CHECKOUT_EVENT with { feature: 'solar_sealed_report' }.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { COMMERCIAL_CHECKOUT_EVENT } from '@/layouts/useCommercialCheckoutRouting';

async function withInsightsDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(
    dom.window
  );
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { InsightsTab } = await import('@/components/solar/InsightsTab');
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
              element: React.createElement(InsightsTab),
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
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('InsightsTab', () => {
  it('renders honest preview state without internal tags, static LIVE badges, or no-op report buttons and dispatches COMMERCIAL_CHECKOUT_EVENT for solar_sealed_report', async () => {
    await withInsightsDom(async ({ dom, container }) => {
      const text = container.textContent ?? '';
      for (const forbidden of ['FEAT-COMM-001', 'P0-B', 'D-22/D-23', 'D-24', 'OQ4']) {
        assert.ok(
          !text.includes(forbidden),
          `InsightsTab must not expose internal tag ${forbidden}`
        );
      }
      assert.ok(!text.includes('LIVE'), 'InsightsTab must not render static LIVE badges');
      assert.ok(
        text.includes('Sealed reports require a paid plan'),
        'must show self-serve upgrade notice'
      );
      assert.ok(
        text.includes('Live solar feasibility assessments are not yet connected'),
        'must explain that live feasibility assessments are not yet connected'
      );

      // Run Assessment button must be disabled in preview mode
      const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run Assessment')
      );
      assert.ok(runButton, 'Run Assessment button must render');
      assert.strictEqual(
        runButton.disabled,
        true,
        'Run Assessment button must be disabled in preview mode'
      );

      // No-op Download Plain Report button must not exist
      const plainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download Plain Report')
      );
      assert.strictEqual(plainBtn, undefined, 'No-op Download Plain Report button must be removed');

      // Upgrade for Sealed Report button must remain enabled and dispatch checkout event
      const sealedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upgrade for Sealed Report')
      );
      assert.ok(sealedBtn, 'Upgrade for Sealed Report button must render');
      assert.strictEqual(
        sealedBtn.disabled,
        false,
        'Upgrade for Sealed Report button must NOT be disabled'
      );

      const dispatchedEvents: unknown[] = [];
      const listener = (event: Event) => {
        dispatchedEvents.push((event as CustomEvent<unknown>).detail);
      };
      dom.window.addEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);

      try {
        await act(async () => {
          sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
      } finally {
        dom.window.removeEventListener(COMMERCIAL_CHECKOUT_EVENT, listener);
      }

      assert.deepStrictEqual(
        dispatchedEvents,
        [{ feature: 'solar_sealed_report' }],
        'Clicking Upgrade for Sealed Report must dispatch COMMERCIAL_CHECKOUT_EVENT with solar_sealed_report'
      );
    });
  });
});
