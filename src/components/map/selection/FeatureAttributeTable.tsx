/**
 * ============================================================
 * FILE: src/components/map/selection/FeatureAttributeTable.tsx
 * PURPOSE:
 *   Generic, layer-agnostic attribute table for the CapeWise map
 *   workbench. Shows every selectable vector feature (not just cadastre),
 *   with search, sortable columns, drag-resizable columns, virtualized
 *   rows, record counts, CSV export, and bidirectional selection sync
 *   with the map.
 *
 * RESPONSIBILITIES:
 *   - Snapshot selectable features on open with an explicit Refresh action
 *   - Apply the active geographic scope and a debounced (300ms) search
 *   - Sort by column click (asc/desc, numeric vs string aware)
 *   - Resize columns by dragging the header divider
 *   - Virtualize rows with @tanstack/react-virtual
 *   - Reflect map selection (selectedIds) and drive map selection
 *     (click = New, Ctrl/Cmd = add, Shift = range add)
 *   - Export the current filtered/sorted view to CSV
 *
 * ARCHITECTURE ROLE:
 *   Docked bottom panel owned by MapToolsZone. Selection state remains in
 *   useSpatialSelection; this component computes views and calls back.
 *
 * KEY ELEMENTS:
 *   - FeatureAttributeTable (exported component)
 *   - FeatureAttributeTableProps
 *   - ResizableHeaderCell internal helper
 *
 * DEPENDENCIES:
 *   - react, @tanstack/react-virtual, lucide-react
 *   - @/services/attributeTableService
 *   - @/hooks/useGeographicScope
 *   - @/utils/featureId
 *
 * DATA FLOW:
 *   Input:  getFeatures(), selectedIds, onApplySelection(action, features)
 *   Output: selection callbacks, CSV download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Migrated onto shared DataGrid primitive with aria-labelledby,
 *     role="rowgroup", 1-based aria-rowindex/aria-colindex, roving tabIndex,
 *     2D keyboard navigation, Shift+Arrow/Space selection, and virtualizer scroll sync.
 *   - 2026-11-13: Created for Phase 4 (Part C.5). CadastreDataTableModal
 *     stays the parcel workflow table; this one works for any vector layer.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Download, RefreshCw, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import { AccessibleResizeHandle, ResizePresetMenu } from '@/components/ui/AccessibleResizeHandle';
import {
  DataGrid,
  DataGridCell,
  DataGridColumnHeader,
  DataGridRow,
  DataGridRowGroup,
  useDataGridContext,
  type DataGridRangeSelectEvent,
  type DataGridSelectionEvent,
} from '@/components/ui/DataGrid';
import type { SelectionAction } from '@/hooks/useSpatialSelection';
import { useGeographicScope } from '@/hooks/useGeographicScope';
import { deriveFeatureId } from '@/utils/featureId';
import {
  buildAttributeColumns,
  featuresToCsv,
  filterFeatures,
  sortFeatures,
  type AttributeColumn,
  type SortDirection,
} from '@/services/attributeTableService';

export interface FeatureAttributeTableProps {
  getFeatures: () => GeoJSON.Feature[];
  selectedIds: ReadonlySet<string>;
  onApplySelection: (action: SelectionAction, features: GeoJSON.Feature[]) => void;
  onClearSelection: () => void;
  onClose: () => void;
  className?: string;
}

const ROW_HEIGHT = 32;
const MIN_COLUMN_WIDTH = 90;
const MAX_COLUMN_WIDTH = 480;
const DEFAULT_COLUMN_WIDTH = 150;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

const HeaderCell: React.FC<{
  column: AttributeColumn;
  colIndex: number;
  width: number;
  sortField: string | null;
  sortDirection: SortDirection;
  onSort: (field: string) => void;
  onResize: (field: string, width: number) => void;
}> = ({ column, colIndex, width, sortField, sortDirection, onSort, onResize }) => {
  const isSorted = sortField === column.name;
  const grid = useDataGridContext();
  const isActive = grid.isCellActive(0, colIndex);
  const controlTabIndex = isActive ? 0 : -1;

  return (
    <DataGridColumnHeader
      colIndex={colIndex}
      delegateFocus
      aria-sort={isSorted ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="relative flex shrink-0 items-center border-b border-r border-border-default bg-muted pr-2"
      style={{ width }}
    >
      <button
        type="button"
        data-grid-focus-target="true"
        tabIndex={controlTabIndex}
        onClick={() => onSort(column.name)}
        className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1 px-2 text-left text-[11px] font-semibold uppercase tracking-wide text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        title={`Sort by ${column.name}`}
      >
        <span className="truncate">{column.name}</span>
        {isSorted && (sortDirection === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" aria-hidden="true" /> : <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />)}
      </button>
      <ResizePresetMenu
        label={`Resize ${column.name} column options`}
        menuHeading={`${column.name} width`}
        density="compact"
        tabIndex={controlTabIndex}
        value={width}
        min={MIN_COLUMN_WIDTH}
        max={MAX_COLUMN_WIDTH}
        step={24}
        defaultValue={DEFAULT_COLUMN_WIDTH}
        showStepItems={true}
        presets={[
          { label: 'Narrow (110px)', value: 110 },
          { label: 'Default (150px)', value: DEFAULT_COLUMN_WIDTH },
          { label: 'Wide (260px)', value: 260 },
        ]}
        onResize={(nextWidth) => onResize(column.name, nextWidth)}
        className="mr-1 text-fg-secondary hover:text-fg-primary"
      />
      <AccessibleResizeHandle
        label={`Resize ${column.name} column`}
        orientation="vertical"
        tabIndex={controlTabIndex}
        value={width}
        min={MIN_COLUMN_WIDTH}
        max={MAX_COLUMN_WIDTH}
        valueText={`${Math.round(width)} pixels`}
        step={16}
        largeStep={48}
        onResize={(nextWidth) => onResize(column.name, nextWidth)}
        className="absolute right-0 top-0 h-full w-2 min-h-[24px] hover:bg-primary-400/60 focus-visible:bg-primary-500/50"
      />
    </DataGridColumnHeader>
  );
};

export const FeatureAttributeTable: React.FC<FeatureAttributeTableProps> = ({
  getFeatures,
  selectedIds,
  onApplySelection,
  onClearSelection,
  onClose,
  className,
}) => {
  const [features, setFeatures] = useState<GeoJSON.Feature[] | null>(null);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [lastClickedIndex, setLastClickedIndex] = useState<number | null>(null);
  const headingId = useId();

  const { activeSuburbs, isCitywide, scopeSuburbs } = useGeographicScope();
  const debouncedSearch = useDebouncedValue(search, 300);

  const refresh = useCallback(() => {
    setFeatures(getFeatures().filter((feature) => Boolean(feature?.geometry)));
    setLastClickedIndex(null);
  }, [getFeatures]);

  useEffect(() => {
    refresh();
    // Snapshot once per open; Refresh re-collects deliberately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const columns = useMemo(() => (features ? buildAttributeColumns(features) : []), [features]);

  const filtered = useMemo(() => {
    if (!features) return [];
    return filterFeatures(features, {
      search: debouncedSearch,
      scopeSuburbs: isCitywide ? undefined : activeSuburbs,
    });
  }, [features, debouncedSearch, activeSuburbs, isCitywide]);

  const sorted = useMemo(() => {
    if (!sortField) return filtered;
    const column = columns.find((entry) => entry.name === sortField);
    return sortFeatures(filtered, sortField, sortDirection, column?.type ?? 'string');
  }, [filtered, sortField, sortDirection, columns]);

  const totalWidth = useMemo(
    () => columns.reduce((sum, column) => sum + (columnWidths[column.name] ?? DEFAULT_COLUMN_WIDTH), 0),
    [columns, columnWidths]
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleResize = (field: string, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [field]: width }));
  };

  const applyRowSelection = useCallback(
    (
      feature: GeoJSON.Feature,
      index: number,
      modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }
    ) => {
      if (modifiers.shiftKey && lastClickedIndex !== null) {
        const start = Math.min(lastClickedIndex, index);
        const end = Math.max(lastClickedIndex, index);
        onApplySelection('add', sorted.slice(start, end + 1));
      } else if (modifiers.ctrlKey || modifiers.metaKey) {
        onApplySelection('add', [feature]);
      } else {
        onApplySelection('new', [feature]);
      }
      setLastClickedIndex(index);
    },
    [lastClickedIndex, onApplySelection, sorted]
  );

  const handleRowClick = (
    event: React.MouseEvent,
    feature: GeoJSON.Feature,
    index: number
  ) => {
    applyRowSelection(feature, index, {
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    });
  };

  const handleRequestScrollToRow = useCallback(
    (gridRowIndex: number) => {
      if (gridRowIndex > 0) {
        virtualizer.scrollToIndex(gridRowIndex - 1);
      } else if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    },
    [virtualizer]
  );

  const handleGridCellSelect = useCallback(
    (event: DataGridSelectionEvent) => {
      const dataIndex = event.row - 1;
      if (dataIndex < 0 || dataIndex >= sorted.length) return;
      applyRowSelection(sorted[dataIndex], dataIndex, {
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      });
    },
    [applyRowSelection, sorted]
  );

  const handleGridRangeSelect = useCallback(
    (event: DataGridRangeSelectEvent) => {
      if (sorted.length === 0) return;
      const fromData = Math.max(0, Math.min(sorted.length - 1, event.fromRow - 1));
      const toData = Math.max(0, Math.min(sorted.length - 1, event.toRow - 1));
      const anchor = lastClickedIndex ?? fromData;
      const start = Math.min(anchor, toData);
      const end = Math.max(anchor, toData);
      onApplySelection('add', sorted.slice(start, end + 1));
      if (lastClickedIndex === null) {
        setLastClickedIndex(anchor);
      }
    },
    [lastClickedIndex, onApplySelection, sorted]
  );

  const handleGridCellActivate = useCallback(
    ({ row }: { row: number; col: number }) => {
      const dataIndex = row - 1;
      if (dataIndex < 0 || dataIndex >= sorted.length) return;
      applyRowSelection(sorted[dataIndex], dataIndex, {
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
      });
    },
    [applyRowSelection, sorted]
  );

  const handleExport = () => {
    const csv = featuresToCsv(sorted, columns);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `capewise-features-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  return (
    <section
      data-testid="feature-attribute-table"
      aria-label="Feature attribute table"
      className={cn(
        'pointer-events-auto flex h-[52vh] min-h-[280px] flex-col overflow-hidden rounded-xl border border-border-default/80 bg-elevated/97 shadow-2xl backdrop-blur-md',
        className
      )}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border-default px-3 py-2">
        <div className="flex items-center gap-2">
          <h2 id={headingId} className="text-sm font-semibold text-fg-primary">Attribute table</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-fg-secondary">
            {sorted.length} of {features?.length ?? 0}
          </span>
          {!isCitywide && (
            <span className="rounded-full bg-primary-500/15 px-2 py-0.5 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
              Scope: {scopeSuburbs.length} suburb{scopeSuburbs.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <label htmlFor="attribute-table-search" className="sr-only">Search features</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-surface-400" />
            <input
              id="attribute-table-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search attributes"
              className="min-h-[34px] w-40 rounded-md border border-border-control bg-elevated pl-7 pr-2 text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={refresh}
            aria-label="Reload features"
            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md text-surface-500 hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={sorted.length === 0}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-border-default px-2 text-xs font-semibold text-fg-secondary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            className="inline-flex min-h-[34px] items-center rounded-md px-2 text-xs font-semibold text-fg-secondary hover:bg-muted hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close attribute table"
            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md text-surface-500 hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {features === null ? (
        <p className="p-4 text-xs text-surface-500">Loading features…</p>
      ) : features.length === 0 ? (
        <p className="p-4 text-xs text-surface-500">No selectable vector features are loaded. Enable a vector layer.</p>
      ) : sorted.length === 0 ? (
        <p className="p-4 text-xs text-surface-500">
          No features match the current search{isCitywide ? '' : ' and geographic scope'}.
        </p>
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-auto">
          <DataGrid
            aria-labelledby={headingId}
            rowCount={sorted.length + 1}
            colCount={columns.length}
            initialActiveCell={{ row: sorted.length > 0 ? 1 : 0, col: 0 }}
            onRequestScrollToRow={handleRequestScrollToRow}
            onCellSelect={handleGridCellSelect}
            onRangeSelect={handleGridRangeSelect}
            onCellActivate={handleGridCellActivate}
            style={{ width: totalWidth, minWidth: '100%' }}
          >
            <DataGridRowGroup className="sticky top-0 z-status">
              <DataGridRow rowIndex={0} className="flex">
                {columns.map((column, colIndex) => (
                  <HeaderCell
                    key={column.name}
                    column={column}
                    colIndex={colIndex}
                    width={columnWidths[column.name] ?? DEFAULT_COLUMN_WIDTH}
                    sortField={sortField}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                    onResize={handleResize}
                  />
                ))}
              </DataGridRow>
            </DataGridRowGroup>

            <DataGridRowGroup style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualizer.getVirtualItems().map((row) => {
                const feature = sorted[row.index];
                const id = deriveFeatureId(feature);
                const isSelected = selectedIds.has(id);
                const props = (feature.properties ?? {}) as Record<string, unknown>;
                return (
                  <DataGridRow
                    key={row.key}
                    rowIndex={row.index + 1}
                    aria-selected={isSelected}
                    onClick={(event) => handleRowClick(event, feature, row.index)}
                    className={cn(
                      'absolute left-0 top-0 flex w-full cursor-pointer border-b border-border-default text-xs',
                      isSelected
                        ? 'bg-primary-500/15 text-fg-primary'
                        : 'text-fg-secondary hover:bg-muted'
                    )}
                    style={{ transform: `translateY(${row.start}px)`, height: `${row.size}px` }}
                  >
                    {columns.map((column, colIndex) => (
                      <DataGridCell
                        key={column.name}
                        colIndex={colIndex}
                        className="shrink-0 truncate border-r border-border-default px-2 py-1.5"
                        style={{ width: columnWidths[column.name] ?? DEFAULT_COLUMN_WIDTH }}
                        title={props[column.name] === null || props[column.name] === undefined ? '' : String(props[column.name])}
                      >
                        {props[column.name] === null || props[column.name] === undefined ? '' : String(props[column.name])}
                      </DataGridCell>
                    ))}
                  </DataGridRow>
                );
              })}
            </DataGridRowGroup>
          </DataGrid>
        </div>
      )}
    </section>
  );
};

export default FeatureAttributeTable;
