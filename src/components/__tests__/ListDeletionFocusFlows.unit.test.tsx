/**
 * ============================================================
 * FILE: src/components/__tests__/ListDeletionFocusFlows.unit.test.tsx
 * PURPOSE:
 *   Representative component-level unit tests verifying WCAG 2.2 SC 2.4.3
 *   list-deletion focus management across real CapeWise UI surfaces:
 *   CompareTray, LayerAttributionBar, and RatesCalculatorPanel.
 *
 * RESPONSIBILITIES:
 *   - Verify CompareTray chip removal focuses next sibling and falls back to #main-content on empty
 *   - Verify LayerAttributionBar chip removal focuses next sibling and falls back to #main-content on empty
 *   - Verify RatesCalculatorPanel snapshot removal focuses next sibling and falls back to Save button on empty
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite protecting direct-removal UI flows from focus drops to document.body.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/contexts/CompareContext, @/components/compare/CompareTray
 *   - @/components/map/LayerAttributionBar
 *   - @/components/rates/RatesCalculatorPanel
 *
 * DATA FLOW:
 *   Input: Harness mounts real components and clicks remove buttons
 *   Output: Verified document.activeElement never drops to document.body
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial component-level focus flow tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function flushFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 35));
}

async function withComponentDom(fn: (doc: Document) => Promise<void>): Promise<void> {
  const dom = new JSDOM(
    '<!doctype html><html><body><main id="main-content" tabindex="-1"></main><div id="app"></div></body></html>',
    { url: 'http://localhost/app/map' },
  );

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  try {
    await fn(dom.window.document);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.getComputedStyle = prev.getComputedStyle;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

describe('List deletion focus flows across real components', () => {
  it('CompareTray focuses next chip on remove and #main-content when last chip unmounts the tray', async () => {
    await withComponentDom(async (doc) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { CompareProvider, COMPARE_STORAGE_KEY } = await import('@/contexts/CompareContext');
      const { CompareTray } = await import('@/components/compare/CompareTray');

      globalThis.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({
          schemaVersion: 1,
          items: [
            { id: 'bm-1', type: 'bookmark', title: 'Erf 101' },
            { id: 'bm-2', type: 'bookmark', title: 'Erf 202' },
          ],
        }),
      );

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(CompareProvider, null, React.createElement(CompareTray)),
          ),
        );
      });

      const remove1 = doc.querySelector('button[aria-label="Remove Erf 101 from compare"]') as HTMLButtonElement;
      assert.ok(remove1, 'First chip remove button should render');
      remove1.focus();

      await act(async () => {
        remove1.click();
        await flushFrame();
      });

      assert.equal(
        doc.activeElement?.getAttribute('aria-label'),
        'Remove Erf 202 from compare',
        'Removing first chip should focus next chip remove button',
      );

      const remove2 = doc.querySelector('button[aria-label="Remove Erf 202 from compare"]') as HTMLButtonElement;
      await act(async () => {
        remove2.click();
        await flushFrame();
      });

      assert.equal(doc.activeElement?.id, 'main-content', 'Removing last chip should focus #main-content');
      assert.notEqual(doc.activeElement, doc.body);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('LayerAttributionBar focuses next layer chip on remove and #main-content when last layer is removed', async () => {
    await withComponentDom(async (doc) => {
      const React = await import('react');
      const { act, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { LayerAttributionBar } = await import('@/components/map/LayerAttributionBar');

      function BarHarness() {
        const [layers, setLayers] = useState([
          {
            id: 'layer-1',
            title: 'Zoning Overlay',
            attribution: 'CoCT',
            provenance: 'live_external_layer' as const,
          },
          {
            id: 'layer-2',
            title: 'Flood Lines',
            attribution: 'CoCT',
            provenance: 'cached_layer' as const,
          },
        ]);

        return React.createElement(LayerAttributionBar, {
          activeLayers: layers,
          onRemoveLayer: (id: string) => setLayers((prev) => prev.filter((l) => l.id !== id)),
        });
      }

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(BarHarness));
      });

      const removeFirst = doc.querySelector('button[aria-label="Remove Zoning Overlay layer"]') as HTMLButtonElement;
      assert.ok(removeFirst);
      removeFirst.focus();

      await act(async () => {
        removeFirst.click();
        await flushFrame();
      });

      assert.equal(
        doc.activeElement?.getAttribute('aria-label'),
        'Remove Flood Lines layer',
        'Removing first layer chip should focus next layer chip',
      );

      const removeSecond = doc.querySelector('button[aria-label="Remove Flood Lines layer"]') as HTMLButtonElement;
      await act(async () => {
        removeSecond.click();
        await flushFrame();
      });

      assert.equal(doc.activeElement?.id, 'main-content', 'Removing last layer should focus #main-content');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('RatesCalculatorPanel focuses next snapshot on remove and Save button when last snapshot is removed', async () => {
    await withComponentDom(async (doc) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPanel, {
              initialValuationZar: 3000000,
              initialCategory: 'residential',
            }),
          ),
        );
      });

      const saveBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => b.textContent?.includes('Save Estimate Snapshot'),
      );
      assert.ok(saveBtn, 'Save Estimate Snapshot button should render');

      // Save 2 snapshots
      await act(async () => {
        saveBtn.click();
        await flushFrame();
      });
      await act(async () => {
        saveBtn.click();
        await flushFrame();
      });

      const removeButtons = Array.from(
        doc.querySelectorAll('button[aria-label^="Remove saved snapshot"]'),
      ) as HTMLButtonElement[];
      assert.equal(removeButtons.length, 2, 'Two saved snapshots should render');

      removeButtons[0].focus();
      await act(async () => {
        removeButtons[0].click();
        await flushFrame();
      });

      const remainingRemove = doc.querySelector(
        'button[aria-label^="Remove saved snapshot"]',
      ) as HTMLButtonElement;
      assert.ok(remainingRemove, 'One saved snapshot should remain');
      assert.equal(
        doc.activeElement,
        remainingRemove,
        'Removing first snapshot should focus remaining snapshot remove button',
      );

      await act(async () => {
        remainingRemove.click();
        await flushFrame();
      });

      assert.equal(
        doc.activeElement,
        saveBtn,
        'Removing last snapshot should focus Save Estimate Snapshot button, not document.body',
      );

      await act(async () => {
        root.unmount();
      });
    });
  });
});
