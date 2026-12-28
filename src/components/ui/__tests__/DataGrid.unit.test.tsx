/**
 * ============================================================
 * FILE: src/components/ui/__tests__/DataGrid.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared keyboard-navigable ARIA DataGrid primitive
 *   and `useDataGrid` hook in `src/components/ui/DataGrid.tsx`.
 *
 * RESPONSIBILITIES:
 *   - Verify ARIA grid hierarchy (`role="grid"`, `aria-rowcount`, `aria-colcount`,
 *     `role="rowgroup"`, `role="row"`, `role="columnheader"`, `role="gridcell"`,
 *     and 1-based `aria-rowindex` / `aria-colindex`).
 *   - Verify single-tab-stop roving `tabIndex`.
 *   - Verify 2D keyboard navigation (`ArrowRight`, `ArrowLeft`, `ArrowDown`,
 *     `ArrowUp`, `Home`, `End`, `Ctrl+Home`, `Ctrl+End`, `PageDown`, `PageUp`).
 *   - Verify `Space` selection, `Shift+Arrow` range selection, and `Enter` activation.
 *   - Verify virtualized scroll + deferred focus handoff when jumping to unmounted rows.
 *   - Verify `delegateFocus` for cells containing a single interactive control.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import {
  DataGrid,
  DataGridCell,
  DataGridColumnHeader,
  DataGridRow,
  DataGridRowGroup,
  useDataGrid,
  type DataGridRangeSelectEvent,
  type DataGridSelectionEvent,
} from '../DataGrid';

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function pressKey(
  dom: JSDOM,
  target: Element,
  key: string,
  opts: { ctrlKey?: boolean; shiftKey?: boolean; metaKey?: boolean } = {}
) {
  target.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...opts,
    })
  );
}

describe('DataGrid primitive and useDataGrid hook', () => {
  it('renders valid ARIA grid hierarchy, automatic 1-based indexes, and single tab stop', async () => {
    await withDom(async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            <DataGrid aria-label="Sample spatial grid" rowCount={4} colCount={3} initialActiveCell={{ row: 1, col: 0 }}>
              <DataGridRowGroup>
                <DataGridRow rowIndex={0}>
                  <DataGridColumnHeader colIndex={0}>ERF</DataGridColumnHeader>
                  <DataGridColumnHeader colIndex={1}>Suburb</DataGridColumnHeader>
                  <DataGridColumnHeader colIndex={2}>Zoning</DataGridColumnHeader>
                </DataGridRow>
              </DataGridRowGroup>
              <DataGridRowGroup>
                {[1, 2, 3].map((rowIndex) => (
                  <DataGridRow key={rowIndex} rowIndex={rowIndex}>
                    <DataGridCell colIndex={0}>{`ERF-${rowIndex}`}</DataGridCell>
                    <DataGridCell colIndex={1}>Green Point</DataGridCell>
                    <DataGridCell colIndex={2}>GR4</DataGridCell>
                  </DataGridRow>
                ))}
              </DataGridRowGroup>
            </DataGrid>
          );
        });

        const grid = container.querySelector('[role="grid"]');
        assert.ok(grid, 'must render role="grid"');
        assert.strictEqual(grid.getAttribute('aria-label'), 'Sample spatial grid');
        assert.strictEqual(grid.getAttribute('aria-rowcount'), '4');
        assert.strictEqual(grid.getAttribute('aria-colcount'), '3');

        const rowgroups = grid.querySelectorAll('[role="rowgroup"]');
        assert.strictEqual(rowgroups.length, 2, 'must render header and body rowgroups');

        const headerCell = grid.querySelector('[role="columnheader"][aria-colindex="2"]');
        assert.ok(headerCell);
        assert.strictEqual(headerCell.getAttribute('aria-rowindex'), '1');

        const bodyCell = grid.querySelector('[role="gridcell"][aria-rowindex="3"][aria-colindex="3"]');
        assert.ok(bodyCell);
        assert.strictEqual(bodyCell.textContent, 'GR4');

        // Single tab stop across the entire grid
        const tabbables = Array.from(grid.querySelectorAll('[tabindex="0"]'));
        assert.strictEqual(tabbables.length, 1, 'must expose exactly one tabbable cell');
        assert.strictEqual(tabbables[0].textContent, 'ERF-1');
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('supports 2D arrow keys, Home/End, Ctrl+Home/Ctrl+End, PageUp/PageDown, Space, Shift+Arrow, and Enter', async () => {
    await withDom(async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const selections: DataGridSelectionEvent[] = [];
      const rangeSelections: DataGridRangeSelectEvent[] = [];
      const activations: Array<{ row: number; col: number }> = [];

      try {
        await act(async () => {
          root.render(
            <DataGrid
              aria-label="Navigable grid"
              rowCount={15}
              colCount={3}
              pageSize={5}
              initialActiveCell={{ row: 1, col: 0 }}
              onCellSelect={(ev) => selections.push(ev)}
              onRangeSelect={(ev) => rangeSelections.push(ev)}
              onCellActivate={(coord) => activations.push(coord)}
            >
              <DataGridRowGroup>
                <DataGridRow rowIndex={0}>
                  <DataGridColumnHeader colIndex={0}>Col 0</DataGridColumnHeader>
                  <DataGridColumnHeader colIndex={1}>Col 1</DataGridColumnHeader>
                  <DataGridColumnHeader colIndex={2}>Col 2</DataGridColumnHeader>
                </DataGridRow>
              </DataGridRowGroup>
              <DataGridRowGroup>
                {Array.from({ length: 14 }, (_, idx) => {
                  const rowIndex = idx + 1;
                  return (
                    <DataGridRow key={rowIndex} rowIndex={rowIndex}>
                      <DataGridCell colIndex={0}>{`R${rowIndex}C0`}</DataGridCell>
                      <DataGridCell colIndex={1}>{`R${rowIndex}C1`}</DataGridCell>
                      <DataGridCell colIndex={2}>{`R${rowIndex}C2`}</DataGridCell>
                    </DataGridRow>
                  );
                })}
              </DataGridRowGroup>
            </DataGrid>
          );
        });

        const cellAt = (row: number, col: number) =>
          container.querySelector<HTMLElement>(
            `[aria-rowindex="${row + 1}"][aria-colindex="${col + 1}"]`
          )!;

        // Focus initial active cell (1, 0)
        await act(async () => cellAt(1, 0).focus());
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 0));

        // ArrowRight -> (1, 1)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'ArrowRight'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 1));
        assert.strictEqual(cellAt(1, 1).getAttribute('tabindex'), '0');
        assert.strictEqual(cellAt(1, 0).getAttribute('tabindex'), '-1');

        // End -> (1, 2)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'End'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 2));

        // Home -> (1, 0)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'Home'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 0));

        // PageDown (pageSize=5) -> (6, 0)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'PageDown'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(6, 0));

        // PageUp -> (1, 0)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'PageUp'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 0));

        // Ctrl+End -> (14, 2)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'End', { ctrlKey: true }));
        assert.strictEqual(dom.window.document.activeElement, cellAt(14, 2));

        // Ctrl+Home -> (0, 0) (header cell)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'Home', { ctrlKey: true }));
        assert.strictEqual(dom.window.document.activeElement, cellAt(0, 0));

        // ArrowDown -> (1, 0)
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'ArrowDown'));
        assert.strictEqual(dom.window.document.activeElement, cellAt(1, 0));

        // Space -> selection hook
        await act(async () => pressKey(dom, dom.window.document.activeElement!, ' '));
        assert.strictEqual(selections.length, 1);
        assert.deepStrictEqual({ row: selections[0].row, col: selections[0].col }, { row: 1, col: 0 });

        // Shift+ArrowDown -> moves to (2, 0) and invokes onRangeSelect
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'ArrowDown', { shiftKey: true }));
        assert.strictEqual(dom.window.document.activeElement, cellAt(2, 0));
        assert.strictEqual(rangeSelections.length, 1);
        assert.deepStrictEqual(rangeSelections[0], { fromRow: 1, toRow: 2, col: 0, key: 'ArrowDown' });

        // Enter -> activation hook
        await act(async () => pressKey(dom, dom.window.document.activeElement!, 'Enter'));
        assert.deepStrictEqual(activations, [{ row: 2, col: 0 }]);
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('hands off focus to a virtualized row once onRequestScrollToRow mounts it', async () => {
    await withDom(async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const scrollRequests: number[] = [];

      const VirtualizedHarness: React.FC = () => {
        // Initially only rows 1..5 are mounted; row 25 is unmounted until scrolled.
        const [windowStart, setWindowStart] = useState(1);

        const visibleRows = Array.from({ length: 5 }, (_, i) => windowStart + i).filter((r) => r <= 30);

        return (
          <DataGrid
            aria-label="Virtualized grid"
            rowCount={31}
            colCount={2}
            pageSize={10}
            initialActiveCell={{ row: 1, col: 0 }}
            onRequestScrollToRow={(targetRow) => {
              scrollRequests.push(targetRow);
              if (targetRow >= 1) {
                setWindowStart(Math.max(1, targetRow - 2));
              }
            }}
          >
            <DataGridRowGroup>
              <DataGridRow rowIndex={0}>
                <DataGridColumnHeader colIndex={0}>ID</DataGridColumnHeader>
                <DataGridColumnHeader colIndex={1}>Name</DataGridColumnHeader>
              </DataGridRow>
            </DataGridRowGroup>
            <DataGridRowGroup>
              {visibleRows.map((rowIndex) => (
                <DataGridRow key={rowIndex} rowIndex={rowIndex}>
                  <DataGridCell colIndex={0}>{`Row-${rowIndex}`}</DataGridCell>
                  <DataGridCell colIndex={1}>{`Label-${rowIndex}`}</DataGridCell>
                </DataGridRow>
              ))}
            </DataGridRowGroup>
          </DataGrid>
        );
      };

      try {
        await act(async () => {
          root.render(<VirtualizedHarness />);
        });

        const firstCell = container.querySelector<HTMLElement>('[aria-rowindex="2"][aria-colindex="1"]')!;
        await act(async () => firstCell.focus());
        assert.strictEqual(dom.window.document.activeElement, firstCell);

        // Ctrl+End jumps to row 30, col 1 (initially unmounted)
        await act(async () => {
          pressKey(dom, firstCell, 'End', { ctrlKey: true });
        });

        assert.ok(scrollRequests.includes(30), 'must request scroll to target row 30');
        const targetCell = container.querySelector<HTMLElement>('[aria-rowindex="31"][aria-colindex="2"]');
        assert.ok(targetCell, 'target virtualized cell must mount after scroll');
        assert.strictEqual(
          dom.window.document.activeElement,
          targetCell,
          'focus must land on newly mounted virtualized cell instead of dropping to document.body'
        );
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  it('delegates focus to inner interactive button when delegateFocus is enabled', async () => {
    await withDom(async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const DelegatedHarness: React.FC = () => {
        const controller = useDataGrid({
          rowCount: 2,
          colCount: 2,
          initialActiveCell: { row: 1, col: 0 },
        });
        return (
          <DataGrid as="table" controller={controller} rowCount={2} colCount={2} aria-label="Delegated grid">
            <DataGridRowGroup as="thead">
              <DataGridRow as="tr" rowIndex={0}>
                <DataGridColumnHeader as="th" colIndex={0}>Item</DataGridColumnHeader>
                <DataGridColumnHeader as="th" colIndex={1}>Value</DataGridColumnHeader>
              </DataGridRow>
            </DataGridRowGroup>
            <DataGridRowGroup as="tbody">
              <DataGridRow as="tr" rowIndex={1}>
                <DataGridCell as="td" colIndex={0} delegateFocus>
                  <button
                    type="button"
                    data-grid-focus-target="true"
                    tabIndex={controller.isCellActive(1, 0) ? 0 : -1}
                  >
                    Open item
                  </button>
                </DataGridCell>
                <DataGridCell as="td" colIndex={1}>42</DataGridCell>
              </DataGridRow>
            </DataGridRowGroup>
          </DataGrid>
        );
      };

      try {
        await act(async () => {
          root.render(<DelegatedHarness />);
        });

        const btn = container.querySelector<HTMLButtonElement>('button')!;
        const valueCell = container.querySelector<HTMLElement>('[aria-rowindex="2"][aria-colindex="2"]')!;
        assert.strictEqual(btn.getAttribute('tabindex'), '0');
        assert.strictEqual(valueCell.getAttribute('tabindex'), '-1');

        await act(async () => btn.focus());
        await act(async () => pressKey(dom, btn, 'ArrowRight'));
        assert.strictEqual(dom.window.document.activeElement, valueCell);
        assert.strictEqual(btn.getAttribute('tabindex'), '-1');
        assert.strictEqual(valueCell.getAttribute('tabindex'), '0');

        await act(async () => pressKey(dom, valueCell, 'ArrowLeft'));
        assert.strictEqual(dom.window.document.activeElement, btn);
        assert.strictEqual(btn.getAttribute('tabindex'), '0');
      } finally {
        await act(async () => root.unmount());
      }
    });
  });
});
