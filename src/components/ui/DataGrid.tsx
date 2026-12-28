/**
 * ============================================================
 * FILE: src/components/ui/DataGrid.tsx
 * PURPOSE:
 *   Reusable, WCAG 2.2 Level A compliant ARIA DataGrid primitive and
 *   roving-focus keyboard navigation hook (`useDataGrid`). Supports both
 *   div-based virtualized grids (e.g., FeatureAttributeTable) and semantic
 *   table-based grids (e.g., SectionalUnitsTab).
 *
 * RESPONSIBILITIES:
 *   - Enforce an accessible name (`aria-label` or `aria-labelledby`) on every grid
 *     (WCAG 2.2 SC 4.1.2, Techniques ARIA14/ARIA16).
 *   - Render valid ARIA grid hierarchy: `role="grid"` with `aria-rowcount` and
 *     `aria-colcount`, `role="rowgroup"`, `role="row"` with 1-based `aria-rowindex`,
 *     and `role="columnheader"` / `role="gridcell"` with 1-based `aria-rowindex`
 *     and `aria-colindex` (WCAG 2.2 SC 1.3.1, Technique G115).
 *   - Maintain a single tab stop via roving `tabIndex` (WCAG 2.2 SC 2.1.2) and
 *     full 2D keyboard navigation: ArrowUp, ArrowDown, ArrowLeft, ArrowRight,
 *     Home, End, Ctrl+Home, Ctrl+End, PageUp, PageDown, plus Space and
 *     Shift+Arrow selection hooks (WCAG 2.2 SC 2.1.1, Technique G90).
 *   - Coordinate virtualized row scrolling (`onRequestScrollToRow`) with deferred
 *     focus handoff so off-screen rows mount before `.focus()` is called.
 *   - Support focus delegation for cells with a single interactive inner control.
 *
 * ARCHITECTURE ROLE:
 *   Shared UI-kit primitive alongside `src/components/ui/Table.tsx`, re-exported
 *   through `src/components/ui/index.ts`.
 *
 * KEY ELEMENTS:
 *   - useDataGrid, useDataGridContext, useDataGridRowContext
 *   - DataGrid, DataGridRowGroup, DataGridRow, DataGridColumnHeader, DataGridCell
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  rowCount, colCount, optional initialActiveCell, pageSize,
 *           onRequestScrollToRow, selection/activation callbacks
 *   Output: Roving active cell state, ARIA attributes, DOM focus management
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for FeatureAttributeTable and SectionalUnitsTab
 *     ARIA grid compliance and 2D keyboard navigation.
 *
 * AI AGENT NOTES:
 *   - Uses React 19 ref-as-prop (no forwardRef).
 *   - Never intercept keyboard events whose defaultPrevented is already true or
 *     that originate from nested inputs/separators/menus.
 * ============================================================
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

export interface GridCoordinate {
  /** 0-based grid row index (0 = header row if present). */
  row: number;
  /** 0-based grid column index. */
  col: number;
}

export interface DataGridSelectionEvent {
  row: number;
  col: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

export interface DataGridRangeSelectEvent {
  fromRow: number;
  toRow: number;
  col: number;
  key: 'ArrowUp' | 'ArrowDown' | 'PageUp' | 'PageDown' | 'Home' | 'End';
}

export interface UseDataGridOptions {
  /** Total number of rows in the grid (including header row if present). */
  rowCount: number;
  /** Total number of columns in the grid. */
  colCount: number;
  /** Initial focused coordinate (defaults to { row: 0, col: 0 }). */
  initialActiveCell?: GridCoordinate;
  /** Row jump delta for PageUp / PageDown (defaults to 10). */
  pageSize?: number;
  /**
   * Optional callback invoked before focusing a target row so virtualized
   * containers (e.g. `@tanstack/react-virtual`) can scroll it into view.
   */
  onRequestScrollToRow?: (rowIndex: number) => void;
  /** Optional callback fired when Space is pressed on a non-button grid cell. */
  onCellSelect?: (event: DataGridSelectionEvent) => void;
  /** Optional callback fired when Shift+ArrowUp/ArrowDown/PageUp/PageDown moves rows. */
  onRangeSelect?: (event: DataGridRangeSelectEvent) => void;
  /** Optional callback fired when Enter is pressed on a non-button grid cell. */
  onCellActivate?: (coord: GridCoordinate) => void;
  /** Optional callback fired whenever the active cell coordinate changes. */
  onActiveCellChange?: (coord: GridCoordinate) => void;
}

export interface DataGridController {
  rowCount: number;
  colCount: number;
  activeCell: GridCoordinate;
  setActiveCell: (coord: GridCoordinate) => void;
  isCellActive: (row: number, col: number) => boolean;
  moveFocus: (targetRow: number, targetCol: number) => void;
  registerCell: (
    row: number,
    col: number,
    element: HTMLElement | null,
    delegateFocus?: boolean
  ) => void;
  handleGridKeyDown: (event: React.KeyboardEvent<HTMLElement>, row: number, col: number) => void;
}

const DEFAULT_PAGE_SIZE = 10;
const MAX_FOCUS_RETRY_FRAMES = 6;

function coordKey(row: number, col: number): string {
  return `${row}:${col}`;
}

function clampCoord(coord: GridCoordinate, rowCount: number, colCount: number): GridCoordinate {
  const maxRow = Math.max(0, rowCount - 1);
  const maxCol = Math.max(0, colCount - 1);
  return {
    row: Math.max(0, Math.min(maxRow, coord.row)),
    col: Math.max(0, Math.min(maxCol, coord.col)),
  };
}

function isNestedInteractiveTarget(target: EventTarget | null, cellElement: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target === cellElement) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a') {
    return true;
  }
  const role = target.getAttribute('role');
  if (
    role === 'button' ||
    role === 'link' ||
    role === 'separator' ||
    role === 'menuitem' ||
    role === 'option' ||
    role === 'listbox' ||
    role === 'combobox' ||
    role === 'slider' ||
    role === 'textbox'
  ) {
    return true;
  }
  return Boolean(target.closest('[role="menu"], [role="listbox"], [role="dialog"]'));
}

function isNavigationBlockedByTarget(target: EventTarget | null, cellElement: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target === cellElement) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }
  const role = target.getAttribute('role');
  if (role === 'separator' || role === 'slider' || role === 'menuitem' || role === 'option') {
    return true;
  }
  return Boolean(target.closest('[role="menu"], [role="listbox"], [role="dialog"]'));
}

function resolveFocusableElement(cell: HTMLElement, delegateFocus?: boolean): HTMLElement {
  if (!delegateFocus) return cell;
  const explicitTarget = cell.querySelector<HTMLElement>('[data-grid-focus-target="true"]');
  if (explicitTarget) return explicitTarget;
  const firstInteractive = cell.querySelector<HTMLElement>(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return firstInteractive ?? cell;
}

interface RegisteredCellEntry {
  element: HTMLElement;
  delegateFocus?: boolean;
}

export function useDataGrid({
  rowCount,
  colCount,
  initialActiveCell = { row: 0, col: 0 },
  pageSize = DEFAULT_PAGE_SIZE,
  onRequestScrollToRow,
  onCellSelect,
  onRangeSelect,
  onCellActivate,
  onActiveCellChange,
}: UseDataGridOptions): DataGridController {
  const [rawActiveCell, setRawActiveCell] = React.useState<GridCoordinate>(() =>
    clampCoord(initialActiveCell, rowCount, colCount)
  );

  const activeCell = React.useMemo(
    () => clampCoord(rawActiveCell, rowCount, colCount),
    [rawActiveCell, rowCount, colCount]
  );

  const cellsRef = React.useRef<Map<string, RegisteredCellEntry>>(new Map());
  const pendingFocusRef = React.useRef<GridCoordinate | null>(null);
  const rafIdRef = React.useRef<number | null>(null);

  const cancelPendingRaf = React.useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  React.useEffect(() => cancelPendingRaf, [cancelPendingRaf]);

  const tryFocusCell = React.useCallback((row: number, col: number): boolean => {
    const entry = cellsRef.current.get(coordKey(row, col));
    if (!entry || !entry.element.isConnected) {
      return false;
    }
    const target = resolveFocusableElement(entry.element, entry.delegateFocus);
    target.focus();
    return true;
  }, []);

  const schedulePendingFocus = React.useCallback(
    (target: GridCoordinate, retriesRemaining: number) => {
      cancelPendingRaf();
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        if (tryFocusCell(target.row, target.col)) {
          pendingFocusRef.current = null;
        }
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        const pending = pendingFocusRef.current;
        if (!pending || pending.row !== target.row || pending.col !== target.col) {
          return;
        }
        if (tryFocusCell(pending.row, pending.col)) {
          pendingFocusRef.current = null;
          return;
        }
        if (retriesRemaining > 0) {
          schedulePendingFocus(target, retriesRemaining - 1);
        }
      });
    },
    [cancelPendingRaf, tryFocusCell]
  );

  const setActiveCell = React.useCallback(
    (coord: GridCoordinate) => {
      const clamped = clampCoord(coord, rowCount, colCount);
      setRawActiveCell((prev) => {
        if (prev.row === clamped.row && prev.col === clamped.col) return prev;
        onActiveCellChange?.(clamped);
        return clamped;
      });
    },
    [rowCount, colCount, onActiveCellChange]
  );

  const moveFocus = React.useCallback(
    (targetRow: number, targetCol: number) => {
      if (rowCount <= 0 || colCount <= 0) return;
      const next = clampCoord({ row: targetRow, col: targetCol }, rowCount, colCount);
      const rowChanged = next.row !== activeCell.row;
      const isMounted = Boolean(cellsRef.current.get(coordKey(next.row, next.col))?.element.isConnected);
      setActiveCell(next);

      if (onRequestScrollToRow && (rowChanged || !isMounted)) {
        onRequestScrollToRow(next.row);
      }

      if (tryFocusCell(next.row, next.col)) {
        pendingFocusRef.current = null;
        cancelPendingRaf();
      } else {
        pendingFocusRef.current = next;
        schedulePendingFocus(next, MAX_FOCUS_RETRY_FRAMES);
      }
    },
    [
      rowCount,
      colCount,
      activeCell.row,
      setActiveCell,
      onRequestScrollToRow,
      tryFocusCell,
      cancelPendingRaf,
      schedulePendingFocus,
    ]
  );

  const registerCell = React.useCallback(
    (row: number, col: number, element: HTMLElement | null, delegateFocus?: boolean) => {
      const key = coordKey(row, col);
      if (!element) {
        cellsRef.current.delete(key);
        return;
      }
      cellsRef.current.set(key, { element, delegateFocus });

      const pending = pendingFocusRef.current;
      if (pending && pending.row === row && pending.col === col && element.isConnected) {
        pendingFocusRef.current = null;
        cancelPendingRaf();
        const focusTarget = resolveFocusableElement(element, delegateFocus);
        focusTarget.focus();
      }
    },
    [cancelPendingRaf]
  );

  const isCellActive = React.useCallback(
    (row: number, col: number) => activeCell.row === row && activeCell.col === col,
    [activeCell]
  );

  const handleGridKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>, row: number, col: number) => {
      if (event.defaultPrevented) return;
      if (rowCount <= 0 || colCount <= 0) return;

      const cellElement = event.currentTarget;
      if (isNavigationBlockedByTarget(event.target, cellElement)) {
        return;
      }

      const { key, ctrlKey, metaKey, shiftKey } = event;

      if (key === 'ArrowRight') {
        event.preventDefault();
        moveFocus(row, col + 1);
        return;
      }
      if (key === 'ArrowLeft') {
        event.preventDefault();
        moveFocus(row, col - 1);
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        const nextRow = Math.min(rowCount - 1, row + 1);
        moveFocus(nextRow, col);
        if (shiftKey && nextRow !== row) {
          onRangeSelect?.({ fromRow: row, toRow: nextRow, col, key: 'ArrowDown' });
        }
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        const nextRow = Math.max(0, row - 1);
        moveFocus(nextRow, col);
        if (shiftKey && nextRow !== row) {
          onRangeSelect?.({ fromRow: row, toRow: nextRow, col, key: 'ArrowUp' });
        }
        return;
      }
      if (key === 'Home') {
        event.preventDefault();
        if (ctrlKey || metaKey) {
          moveFocus(0, 0);
          if (shiftKey) {
            onRangeSelect?.({ fromRow: row, toRow: 0, col: 0, key: 'Home' });
          }
        } else {
          moveFocus(row, 0);
        }
        return;
      }
      if (key === 'End') {
        event.preventDefault();
        const lastCol = Math.max(0, colCount - 1);
        if (ctrlKey || metaKey) {
          const lastRow = Math.max(0, rowCount - 1);
          moveFocus(lastRow, lastCol);
          if (shiftKey) {
            onRangeSelect?.({ fromRow: row, toRow: lastRow, col: lastCol, key: 'End' });
          }
        } else {
          moveFocus(row, lastCol);
        }
        return;
      }
      if (key === 'PageDown') {
        event.preventDefault();
        const nextRow = Math.min(rowCount - 1, row + pageSize);
        moveFocus(nextRow, col);
        if (shiftKey && nextRow !== row) {
          onRangeSelect?.({ fromRow: row, toRow: nextRow, col, key: 'PageDown' });
        }
        return;
      }
      if (key === 'PageUp') {
        event.preventDefault();
        const nextRow = Math.max(0, row - pageSize);
        moveFocus(nextRow, col);
        if (shiftKey && nextRow !== row) {
          onRangeSelect?.({ fromRow: row, toRow: nextRow, col, key: 'PageUp' });
        }
        return;
      }
      if (key === ' ' && !isNestedInteractiveTarget(event.target, cellElement)) {
        if (onCellSelect) {
          event.preventDefault();
          onCellSelect({ row, col, shiftKey, ctrlKey, metaKey });
        }
        return;
      }
      if (key === 'Enter' && !isNestedInteractiveTarget(event.target, cellElement)) {
        if (onCellActivate) {
          event.preventDefault();
          onCellActivate({ row, col });
        }
      }
    },
    [rowCount, colCount, pageSize, moveFocus, onRangeSelect, onCellSelect, onCellActivate]
  );

  return React.useMemo(
    () => ({
      rowCount,
      colCount,
      activeCell,
      setActiveCell,
      isCellActive,
      moveFocus,
      registerCell,
      handleGridKeyDown,
    }),
    [
      rowCount,
      colCount,
      activeCell,
      setActiveCell,
      isCellActive,
      moveFocus,
      registerCell,
      handleGridKeyDown,
    ]
  );
}

const DataGridContext = React.createContext<DataGridController | null>(null);
const DataGridRowContext = React.createContext<{ rowIndex: number } | null>(null);

export function useDataGridContext(): DataGridController {
  const ctx = React.useContext(DataGridContext);
  if (!ctx) {
    throw new Error('DataGrid subcomponents must be rendered inside <DataGrid>.');
  }
  return ctx;
}

export function useDataGridRowContext(): { rowIndex: number } {
  const ctx = React.useContext(DataGridRowContext);
  if (!ctx) {
    throw new Error('DataGridColumnHeader and DataGridCell must be rendered inside <DataGridRow>.');
  }
  return ctx;
}

type AccessibleNameProps =
  | { 'aria-label': string; 'aria-labelledby'?: string }
  | { 'aria-label'?: string; 'aria-labelledby': string };

export type DataGridProps = AccessibleNameProps &
  UseDataGridOptions & {
    /** Underlying element tag: 'div' (default for virtualized grids) or 'table'. */
    as?: 'div' | 'table';
    /** Optional externally managed controller from `useDataGrid`. */
    controller?: DataGridController;
    className?: string;
    style?: React.CSSProperties;
    children?: React.ReactNode;
    ref?: React.Ref<HTMLElement>;
  } & Omit<
    React.HTMLAttributes<HTMLElement>,
    'role' | 'aria-label' | 'aria-labelledby' | 'aria-rowcount' | 'aria-colcount'
  >;

export const DataGrid = ({
  as = 'div',
  controller: externalController,
  rowCount,
  colCount,
  initialActiveCell,
  pageSize,
  onRequestScrollToRow,
  onCellSelect,
  onRangeSelect,
  onCellActivate,
  onActiveCellChange,
  className,
  children,
  ref,
  ...props
}: DataGridProps) => {
  const internalController = useDataGrid({
    rowCount,
    colCount,
    initialActiveCell,
    pageSize,
    onRequestScrollToRow,
    onCellSelect,
    onRangeSelect,
    onCellActivate,
    onActiveCellChange,
  });

  const controller = externalController ?? internalController;

  const gridElement =
    as === 'table' ? (
      // eslint-disable-next-line custom-rules/require-accessible-table -- DataGrid forwards required aria-label/aria-labelledby and rowgroup children from callers (enforced on <DataGrid> call sites)
      <table
        ref={ref as React.Ref<HTMLTableElement>}
        role="grid"
        aria-rowcount={controller.rowCount}
        aria-colcount={controller.colCount}
        className={cn(className)}
        {...props}
      >
        {children}
      </table>
    ) : (
      // eslint-disable-next-line custom-rules/require-accessible-table -- DataGrid forwards required aria-label/aria-labelledby and rowgroup children from callers (enforced on <DataGrid> call sites)
      <div
        ref={ref as React.Ref<HTMLDivElement>}
        role="grid"
        aria-rowcount={controller.rowCount}
        aria-colcount={controller.colCount}
        className={cn(className)}
        {...props}
      >
        {children}
      </div>
    );

  return <DataGridContext.Provider value={controller}>{gridElement}</DataGridContext.Provider>;
};
DataGrid.displayName = 'DataGrid';

export interface DataGridRowGroupProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'thead' | 'tbody' | 'tfoot';
  ref?: React.Ref<HTMLElement>;
}

export const DataGridRowGroup = ({
  as = 'div',
  className,
  children,
  ref,
  ...props
}: DataGridRowGroupProps) => {
  if (as === 'thead') {
    return (
      <thead ref={ref as React.Ref<HTMLTableSectionElement>} className={cn(className)} {...props}>
        {children}
      </thead>
    );
  }
  if (as === 'tbody') {
    return (
      <tbody ref={ref as React.Ref<HTMLTableSectionElement>} className={cn(className)} {...props}>
        {children}
      </tbody>
    );
  }
  if (as === 'tfoot') {
    return (
      <tfoot ref={ref as React.Ref<HTMLTableSectionElement>} className={cn(className)} {...props}>
        {children}
      </tfoot>
    );
  }
  return (
    <div ref={ref as React.Ref<HTMLDivElement>} role="rowgroup" className={cn(className)} {...props}>
      {children}
    </div>
  );
};
DataGridRowGroup.displayName = 'DataGridRowGroup';

export interface DataGridRowProps extends React.HTMLAttributes<HTMLElement> {
  /** 0-based grid row index; rendered as 1-based `aria-rowindex={rowIndex + 1}`. */
  rowIndex: number;
  as?: 'div' | 'tr';
  ref?: React.Ref<HTMLElement>;
}

export const DataGridRow = ({
  rowIndex,
  as = 'div',
  className,
  children,
  ref,
  ...props
}: DataGridRowProps) => {
  const rowContext = React.useMemo(() => ({ rowIndex }), [rowIndex]);
  const ariaRowIndex = rowIndex + 1;

  const rowElement =
    as === 'tr' ? (
      <tr
        ref={ref as React.Ref<HTMLTableRowElement>}
        role="row"
        aria-rowindex={ariaRowIndex}
        className={cn(className)}
        {...props}
      >
        {children}
      </tr>
    ) : (
      <div
        ref={ref as React.Ref<HTMLDivElement>}
        role="row"
        aria-rowindex={ariaRowIndex}
        className={cn(className)}
        {...props}
      >
        {children}
      </div>
    );

  return <DataGridRowContext.Provider value={rowContext}>{rowElement}</DataGridRowContext.Provider>;
};
DataGridRow.displayName = 'DataGridRow';

function mergeRefs<T>(
  externalRef: React.Ref<T> | undefined,
  internalRef: (instance: T | null) => void
): React.RefCallback<T> {
  return (instance: T | null) => {
    internalRef(instance);
    if (typeof externalRef === 'function') {
      externalRef(instance);
    } else if (externalRef && typeof externalRef === 'object') {
      (externalRef as React.MutableRefObject<T | null>).current = instance;
    }
  };
}

export interface DataGridColumnHeaderProps extends React.ThHTMLAttributes<HTMLElement> {
  /** 0-based column index; rendered as 1-based `aria-colindex={colIndex + 1}`. */
  colIndex: number;
  /** Optional 0-based row index override (defaults to parent `DataGridRow` index). */
  rowIndex?: number;
  as?: 'div' | 'th';
  /**
   * When true, focus is delegated to the cell's primary interactive child
   * (e.g. sort button) and the cell container itself stays `tabIndex={-1}`.
   */
  delegateFocus?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export const DataGridColumnHeader = ({
  colIndex,
  rowIndex: rowIndexProp,
  as = 'div',
  delegateFocus = false,
  scope = 'col',
  className,
  children,
  onFocus,
  onKeyDown,
  ref,
  ...props
}: DataGridColumnHeaderProps) => {
  const grid = useDataGridContext();
  const rowCtx = useDataGridRowContext();
  const rowIndex = rowIndexProp ?? rowCtx.rowIndex;
  const isActive = grid.isCellActive(rowIndex, colIndex);

  const registerRef = React.useCallback(
    (node: HTMLElement | null) => {
      grid.registerCell(rowIndex, colIndex, node, delegateFocus);
    },
    [grid, rowIndex, colIndex, delegateFocus]
  );

  const handleFocus = (event: React.FocusEvent<HTMLElement>) => {
    grid.setActiveCell({ row: rowIndex, col: colIndex });
    onFocus?.(event);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    onKeyDown?.(event);
    grid.handleGridKeyDown(event, rowIndex, colIndex);
  };

  const sharedProps = {
    role: 'columnheader' as const,
    'aria-rowindex': rowIndex + 1,
    'aria-colindex': colIndex + 1,
    tabIndex: delegateFocus ? -1 : isActive ? 0 : -1,
    'data-grid-active': isActive ? 'true' : undefined,
    onFocus: handleFocus,
    onKeyDown: handleKeyDown,
    className: cn(
      !delegateFocus && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
      className
    ),
    ...props,
  };

  if (as === 'th') {
    return (
      <th
        ref={mergeRefs(ref as React.Ref<HTMLTableCellElement>, registerRef)}
        scope={scope}
        {...sharedProps}
      >
        {children}
      </th>
    );
  }

  return (
    <div ref={mergeRefs(ref as React.Ref<HTMLDivElement>, registerRef)} {...sharedProps}>
      {children}
    </div>
  );
};
DataGridColumnHeader.displayName = 'DataGridColumnHeader';

export interface DataGridCellProps extends React.TdHTMLAttributes<HTMLElement> {
  /** 0-based column index; rendered as 1-based `aria-colindex={colIndex + 1}`. */
  colIndex: number;
  /** Optional 0-based row index override (defaults to parent `DataGridRow` index). */
  rowIndex?: number;
  as?: 'div' | 'td';
  /**
   * When true, focus is delegated to the cell's single inner interactive control
   * (e.g. a button) so assistive technologies like VoiceOver announce the control
   * directly without a nested focus stop.
   */
  delegateFocus?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export const DataGridCell = ({
  colIndex,
  rowIndex: rowIndexProp,
  as = 'div',
  delegateFocus = false,
  className,
  children,
  onFocus,
  onKeyDown,
  ref,
  ...props
}: DataGridCellProps) => {
  const grid = useDataGridContext();
  const rowCtx = useDataGridRowContext();
  const rowIndex = rowIndexProp ?? rowCtx.rowIndex;
  const isActive = grid.isCellActive(rowIndex, colIndex);

  const registerRef = React.useCallback(
    (node: HTMLElement | null) => {
      grid.registerCell(rowIndex, colIndex, node, delegateFocus);
    },
    [grid, rowIndex, colIndex, delegateFocus]
  );

  const handleFocus = (event: React.FocusEvent<HTMLElement>) => {
    grid.setActiveCell({ row: rowIndex, col: colIndex });
    onFocus?.(event);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    onKeyDown?.(event);
    grid.handleGridKeyDown(event, rowIndex, colIndex);
  };

  const sharedProps = {
    role: 'gridcell' as const,
    'aria-rowindex': rowIndex + 1,
    'aria-colindex': colIndex + 1,
    tabIndex: delegateFocus ? -1 : isActive ? 0 : -1,
    'data-grid-active': isActive ? 'true' : undefined,
    onFocus: handleFocus,
    onKeyDown: handleKeyDown,
    className: cn(
      !delegateFocus && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
      className
    ),
    ...props,
  };

  if (as === 'td') {
    return (
      <td ref={mergeRefs(ref as React.Ref<HTMLTableCellElement>, registerRef)} {...sharedProps}>
        {children}
      </td>
    );
  }

  return (
    <div ref={mergeRefs(ref as React.Ref<HTMLDivElement>, registerRef)} {...sharedProps}>
      {children}
    </div>
  );
};
DataGridCell.displayName = 'DataGridCell';
