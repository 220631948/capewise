/**
 * ============================================================
 * FILE: src/components/compare/__tests__/CompareTray.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying keyboard focus restoration when removing chips
 *   in CompareTray, including skipping hidden responsive controls and
 *   falling back to #main-content when the last chip unmounts the tray.
 *
 * RESPONSIBILITIES:
 *   - Verify removing the first chip moves focus to the next remaining chip
 *   - Verify removing the final chip moves focus to #main-content (never document.body)
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting CompareTray direct state-removal focus order.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + CompareProvider + CompareTray harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/contexts/CompareContext, @/components/compare/CompareTray
 *
 * DATA FLOW:
 *   Input: Seeded CompareProvider items + clicks on chip remove buttons
 *   Output: Assertions on document.activeElement after each removal
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for CompareTray focus fallback.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useEffect } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('CompareTray chip removal focus fallback', () => {
  it('moves focus to the next chip and falls back to #main-content when the last chip unmounts the tray', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><body><main id="main-content" tabindex="-1"><div id="root"></div></main></body></html>',
      { url: 'http://localhost/app/bookmarks' },
    );

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      Event: g.Event,
      EventTarget: g.EventTarget,
      localStorage: g.localStorage,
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
    g.localStorage = dom.window.localStorage;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
    const caf = (id: number) => clearTimeout(id);
    dom.window.requestAnimationFrame = raf;
    dom.window.cancelAnimationFrame = caf;
    g.requestAnimationFrame = raf;
    g.cancelAnimationFrame = caf;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { CompareProvider, useCompareState } = await import('@/contexts/CompareContext');
    const { CompareTray } = await import('@/components/compare/CompareTray');

    function Seeder() {
      const { addToCompare } = useCompareState();
      useEffect(() => {
        addToCompare({ id: 'p-1', type: 'bookmark', title: 'Sea Point Erf 101', projectId: null });
        addToCompare({ id: 'p-2', type: 'bookmark', title: 'Camps Bay Erf 202', projectId: null });
      }, [addToCompare]);
      return null;
    }

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/bookmarks'] },
            React.createElement(
              CompareProvider,
              null,
              React.createElement(Seeder),
              React.createElement(CompareTray),
            ),
          ),
        );
      });

      const removeFirst = dom.window.document.querySelector(
        'button[aria-label="Remove Sea Point Erf 101 from compare"]',
      ) as HTMLButtonElement | null;
      const removeSecond = dom.window.document.querySelector(
        'button[aria-label="Remove Camps Bay Erf 202 from compare"]',
      ) as HTMLButtonElement | null;
      assert.ok(removeFirst && removeSecond, 'Both compare chip remove buttons should render');

      // 1. Remove first chip -> focus moves to second chip's remove button
      removeFirst.focus();
      await act(async () => {
        removeFirst.click();
      });
      await act(async () => {
        await sleep(40);
      });

      assert.equal(dom.window.document.activeElement, removeSecond, 'Focus must move to the next compare chip');
      assert.notEqual(dom.window.document.activeElement, dom.window.document.body);

      // 2. Remove final chip -> CompareTray unmounts, focus falls back to #main-content
      await act(async () => {
        removeSecond.click();
      });
      await act(async () => {
        await sleep(40);
      });

      assert.equal(
        dom.window.document.activeElement,
        dom.window.document.getElementById('main-content'),
        'Focus must fall back to #main-content when CompareTray unmounts',
      );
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
      g.localStorage = prev.localStorage;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
      dom.window.close();
    }
  });
});
