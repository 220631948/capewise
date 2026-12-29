/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorPanel.focus.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying keyboard focus restoration when removing saved
 *   estimate snapshots in RatesCalculatorPanel (WCAG 2.2 SC 2.4.3).
 *
 * RESPONSIBILITIES:
 *   - Verify removing a saved snapshot moves focus to the next remaining snapshot
 *   - Verify removing the final saved snapshot moves focus to the explicit
 *     "Save Estimate Snapshot" fallback button and never drops to document.body
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting direct state-removal focus order in RatesCalculatorPanel.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + RatesCalculatorPanel harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/rates/RatesCalculatorPanel
 *
 * DATA FLOW:
 *   Input: Pre-seeded localStorage snapshots + DOM click on remove buttons
 *   Output: Verified document.activeElement targets after each removal
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial focus restoration test for RatesCalculatorPanel.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('RatesCalculatorPanel snapshot deletion focus fallback', () => {
  it('moves focus to the next snapshot and then to Save Estimate Snapshot when the last snapshot is removed', async () => {
    const dom = new JSDOM('<!doctype html><html><body><main id="main-content" tabindex="-1"><div id="root"></div></main></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      Event: g.Event,
      EventTarget: g.EventTarget,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.Event = dom.window.Event;
    g.EventTarget = dom.window.EventTarget;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
    const caf = (id: number) => clearTimeout(id);
    dom.window.requestAnimationFrame = raf;
    dom.window.cancelAnimationFrame = caf;
    g.requestAnimationFrame = raf;
    g.cancelAnimationFrame = caf;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    dom.window.localStorage.setItem(
      'capewise:rates-snapshot:888',
      JSON.stringify([
        {
          id: 'snap-1',
          erfNumber: '888',
          marketValueZar: 2_500_000,
          category: 'residential',
          meterSizeMm: 15,
          monthlyRatesZar: 1200,
          annualRatesZar: 14400,
          rateFactor: 0.006,
          savedAt: '2026-12-28T10:00:00.000Z',
        },
        {
          id: 'snap-2',
          erfNumber: '888',
          marketValueZar: 4_000_000,
          category: 'commercial',
          meterSizeMm: 20,
          monthlyRatesZar: 3100,
          annualRatesZar: 37200,
          rateFactor: 0.009,
          savedAt: '2026-12-28T11:00:00.000Z',
        },
      ]),
    );

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'workspace',
              erfNumber: '888',
              initialValuationZar: 3_000_000,
            }),
          ),
        );
      });

      const removeButtons = () =>
        Array.from(
          dom.window.document.querySelectorAll('button[aria-label^="Remove saved snapshot"]'),
        ) as HTMLButtonElement[];

      assert.equal(removeButtons().length, 2, 'Two saved snapshots should render');

      // 1. Remove first snapshot -> focus moves to second snapshot's focusable button
      const firstRemove = removeButtons()[0];
      firstRemove.focus();
      await act(async () => {
        firstRemove.click();
      });
      await act(async () => {
        await sleep(40);
      });

      assert.equal(removeButtons().length, 1);
      assert.notEqual(dom.window.document.activeElement, dom.window.document.body);
      assert.ok(
        dom.window.document.activeElement?.textContent?.includes('commercial') ||
          dom.window.document.activeElement === removeButtons()[0],
        'Focus should move into the remaining snapshot card',
      );

      // 2. Remove final snapshot -> focus moves to Save Estimate Snapshot button
      const lastRemove = removeButtons()[0];
      lastRemove.focus();
      await act(async () => {
        lastRemove.click();
      });
      await act(async () => {
        await sleep(40);
      });

      assert.equal(removeButtons().length, 0);
      const saveBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Save Estimate Snapshot'),
      );
      assert.equal(dom.window.document.activeElement, saveBtn, 'Focus must fall back to Save Estimate Snapshot button');
      assert.notEqual(dom.window.document.activeElement, dom.window.document.body);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.EventTarget = prev.EventTarget;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
      dom.window.close();
    }
  });
});
