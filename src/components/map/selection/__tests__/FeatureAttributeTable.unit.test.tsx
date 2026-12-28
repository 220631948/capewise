/**
 * ============================================================
 * FILE: src/components/map/selection/__tests__/FeatureAttributeTable.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ARIA grid compliance, single-tab-stop roving focus,
 *   2D keyboard navigation, and selection hooks on FeatureAttributeTable.
 *
 * RESPONSIBILITIES:
 *   - Verify `role="grid"` has `aria-labelledby` linked to the heading,
 *     `aria-rowcount`, `aria-colcount`, header & body `role="rowgroup"`,
 *     and 1-based `aria-rowindex` / `aria-colindex` on rows and cells.
 *   - Verify 2D arrow-key navigation across header and body cells without
 *     trapping focus in header sort/resize controls.
 *   - Verify `Space` and `Shift+ArrowDown` invoke `onApplySelection`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { SelectionAction } from '@/hooks/useSpatialSelection';

const SAMPLE_FEATURES: GeoJSON.Feature[] = [
  {
    type: 'Feature',
    id: 'feat-1',
    geometry: { type: 'Point', coordinates: [18.42, -33.92] },
    properties: { erf: '1001', suburb: 'Green Point', zoning: 'GR4' },
  },
  {
    type: 'Feature',
    id: 'feat-2',
    geometry: { type: 'Point', coordinates: [18.43, -33.91] },
    properties: { erf: '1002', suburb: 'Sea Point', zoning: 'GB1' },
  },
  {
    type: 'Feature',
    id: 'feat-3',
    geometry: { type: 'Point', coordinates: [18.44, -33.93] },
    properties: { erf: '1003', suburb: 'Gardens', zoning: 'SR1' },
  },
];

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevElement = globalThis.Element;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevLocalStorage = globalThis.localStorage;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  class MockResizeObserver {
    private cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.cb(
        [
          {
            target,
            contentRect: {
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              bottom: 400,
              right: 800,
              width: 800,
              height: 400,
              toJSON: () => ({}),
            } as DOMRectReadOnly,
            borderBoxSize: [{ blockSize: 400, inlineSize: 800 }] as unknown as ReadonlyArray<ResizeObserverSize>,
            contentBoxSize: [{ blockSize: 400, inlineSize: 800 }] as unknown as ReadonlyArray<ResizeObserverSize>,
            devicePixelContentBoxSize: [] as ReadonlyArray<ResizeObserverSize>,
          },
        ],
        this as unknown as ResizeObserver
      );
    }
    unobserve() {}
    disconnect() {}
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  if (typeof dom.window.requestAnimationFrame !== 'function') {
    (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number;
    (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  // Give scroll containers a non-zero height in jsdom so @tanstack/react-virtual renders rows
  const origGetBoundingClientRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 400,
      right: 800,
      width: 800,
      height: 400,
      toJSON: () => ({}),
    } as DOMRect;
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    value: 400,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: 400,
  });

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    dom.window.HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('FeatureAttributeTable ARIA DataGrid integration', () => {
  it('renders accessible role="grid" with aria-labelledby, rowgroups, indexes, and 2D keyboard navigation', async () => {
    await withDom(async (dom, container) => {
      const { FeatureAttributeTable } = await import('../FeatureAttributeTable');
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const appliedSelections: Array<{ action: SelectionAction; count: number }> = [];

      try {
        await act(async () => {
          root.render(
            <FeatureAttributeTable
              getFeatures={() => SAMPLE_FEATURES}
              selectedIds={new Set()}
              onApplySelection={(action, features) => {
                appliedSelections.push({ action, count: features.length });
              }}
              onClearSelection={() => {}}
              onClose={() => {}}
            />
          );
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const grid = container.querySelector('[role="grid"]');
        assert.ok(grid, 'must render role="grid"');

        const labelledBy = grid.getAttribute('aria-labelledby');
        assert.ok(labelledBy, 'grid must have aria-labelledby');
        const heading = dom.window.document.getElementById(labelledBy);
        assert.ok(heading, 'aria-labelledby must reference the heading element');
        assert.strictEqual(heading.textContent, 'Attribute table');

        assert.strictEqual(grid.getAttribute('aria-rowcount'), '4', 'aria-rowcount includes header + 3 features');
        assert.strictEqual(grid.getAttribute('aria-colcount'), '3');

        const rowgroups = grid.querySelectorAll('[role="rowgroup"]');
        assert.strictEqual(rowgroups.length, 2, 'must render header and body role="rowgroup"');

        const headerCells = grid.querySelectorAll('[role="columnheader"]');
        assert.strictEqual(headerCells.length, 3);
        assert.strictEqual(headerCells[0].getAttribute('aria-rowindex'), '1');
        assert.strictEqual(headerCells[0].getAttribute('aria-colindex'), '1');
        assert.strictEqual(headerCells[2].getAttribute('aria-colindex'), '3');

        const firstBodyCell = grid.querySelector<HTMLElement>('[role="gridcell"][aria-rowindex="2"][aria-colindex="1"]');
        const secondColBodyCell = grid.querySelector<HTMLElement>('[role="gridcell"][aria-rowindex="2"][aria-colindex="2"]');
        const secondRowBodyCell = grid.querySelector<HTMLElement>('[role="gridcell"][aria-rowindex="3"][aria-colindex="1"]');
        assert.ok(firstBodyCell && secondColBodyCell && secondRowBodyCell, 'virtualized body gridcells must render with 1-based indexes');

        // Single tab stop while body cell is active (header controls have tabIndex=-1)
        const tabbables = Array.from(grid.querySelectorAll('[tabindex="0"]'));
        assert.strictEqual(tabbables.length, 1, 'must expose a single tab stop inside the grid');
        assert.strictEqual(tabbables[0], firstBodyCell);

        // Navigate right -> (1, 1)
        await act(async () => firstBodyCell.focus());
        await act(async () => {
          firstBodyCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(dom.window.document.activeElement, secondColBodyCell);

        // Navigate left -> (1, 0)
        await act(async () => {
          secondColBodyCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(dom.window.document.activeElement, firstBodyCell);

        // Space selects current row
        await act(async () => {
          firstBodyCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        });
        assert.deepStrictEqual(appliedSelections[0], { action: 'new', count: 1 });

        // Shift+ArrowDown extends selection to row 2
        await act(async () => {
          firstBodyCell.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true })
          );
        });
        assert.strictEqual(dom.window.document.activeElement, secondRowBodyCell);
        assert.deepStrictEqual(appliedSelections[1], { action: 'add', count: 2 });

        // ArrowUp twice reaches header sort button cleanly without trapping focus
        await act(async () => {
          secondRowBodyCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        await act(async () => {
          firstBodyCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        const firstSortButton = headerCells[0].querySelector('button[data-grid-focus-target="true"]');
        assert.strictEqual(dom.window.document.activeElement, firstSortButton, 'ArrowUp into header must focus sort button');
      } finally {
        await act(async () => root.unmount());
      }
    });
  });
});
