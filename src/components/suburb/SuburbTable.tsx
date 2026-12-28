/**
 * ============================================================
 * FILE: src/components/suburb/SuburbTable.tsx
 * PURPOSE:
 *   Sortable suburb table with search, displaying median value,
 *   ZAR/m², and property count per suburb.
 *
 * RESPONSIBILITIES:
 *   - Render persistent search toolbar unconditionally across loading, fetching, error, and empty states
 *   - Render server-filtered suburb rows with sortable columns
 *   - Handle initial loading skeleton, background refetch indicator, empty, and retryable error states
 *   - Delegates row rendering to SuburbRow
 *
 * ARCHITECTURE ROLE:
 *   Presentational component consumed by SuburbIndexPage.
 *   Receives data and sort/search/retry handlers as props.
 *
 * KEY ELEMENTS:
 *   - SuburbTable component
 *   - SuburbTableProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui (Button, Input, Table)
 *   - @/components/suburb/SuburbRow
 *   - @/types/suburb (SuburbListItem)
 *   - lucide-react (Search, ChevronUp, ChevronDown)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Kept card header and search input mounted across all states,
 *     removed client-side suburbs.filter(), separated initial skeleton from
 *     background refetching, replaced window.location.reload() with onRetry,
 *     and added toolbarActions slot for CSV export.
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - All metric columns sortable; default sort median descending (handled by parent).
 *   - Filtering and pagination are server-side via GET /api/suburbs.
 *   - WCAG AA: label-in-name on search input, focus-ring on buttons, min 44px touch targets.
 *   - Design tokens: surface-*, primary-*, state-*, focus-ring.
 * ============================================================
 */

import React from 'react';
import { Search, ChevronUp, ChevronDown } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Table, TableHead, SortableTableHead } from '@/components/ui/Table';
import { cn } from '@/lib/utils';
import { SuburbRow } from './SuburbRow';
import { SuburbListItem } from '@/types/suburb';

export interface SuburbTableProps {
  suburbs: SuburbListItem[];
  isLoading: boolean;
  isInitialLoading?: boolean;
  isFetching?: boolean;
  error: string | null;
  sortBy: 'medianValueZar' | 'zarPerSqm' | 'propertyCount';
  sortDir: 'asc' | 'desc';
  onSort: (column: SuburbTableProps['sortBy']) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onRetry?: () => void;
  total?: number | null;
  source?: string | null;
  toolbarActions?: React.ReactNode;
}

const SORTABLE_COLUMNS: (keyof Pick<SuburbListItem, 'medianValueZar' | 'zarPerSqm' | 'propertyCount'>)[] = [
  'medianValueZar',
  'zarPerSqm',
  'propertyCount',
];

const COLUMN_LABELS: Record<string, string> = {
  medianValueZar: 'Median Value (ZAR)',
  zarPerSqm: 'ZAR/m²',
  propertyCount: 'Properties on Record',
};

export const SuburbTable: React.FC<SuburbTableProps> = ({
  suburbs,
  isLoading,
  isInitialLoading,
  isFetching,
  error,
  sortBy,
  sortDir,
  onSort,
  searchQuery,
  onSearchChange,
  onRetry,
  total,
  source,
  toolbarActions,
}) => {
  const showInitialSkeleton = isInitialLoading !== undefined ? isInitialLoading : isLoading;
  const showFetchingIndicator = Boolean(isFetching && !showInitialSkeleton);

  const countSummary =
    total != null
      ? `${suburbs.length} of ${total.toLocaleString()} suburbs`
      : `${suburbs.length} suburbs`;

  return (
    <div className="bg-elevated rounded-xl border border-border-default overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 border-b border-border-default">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search suburbs..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-10 min-h-[44px] text-sm focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Search suburbs by name"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {showFetchingIndicator && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-xs text-surface-500"
            >
              <span
                className="animate-spin h-3.5 w-3.5 border-2 border-primary-500 border-t-transparent rounded-full"
                aria-hidden="true"
              />
              Updating...
            </span>
          )}
          <div className="text-sm text-surface-500">
            {countSummary}
          </div>
          {toolbarActions}
        </div>
      </div>

      {showInitialSkeleton ? (
        <div className="p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm text-surface-500" role="status" aria-live="polite">
            <span className="animate-spin h-5 w-5 border-2 border-primary-500 border-t-transparent rounded-full" aria-hidden="true" />
            Loading suburb data...
          </div>
          <Table caption="Loading suburb valuation comparison" className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border-default">
                <TableHead className="h-auto py-3 px-4 font-medium text-surface-500">Suburb</TableHead>
                <TableHead className="h-auto py-3 px-4 font-medium text-surface-500">Median Value (ZAR)</TableHead>
                <TableHead className="h-auto py-3 px-4 font-medium text-surface-500">ZAR/m²</TableHead>
                <TableHead className="h-auto py-3 px-4 font-medium text-surface-500">Properties on Record</TableHead>
                <TableHead className="h-auto py-3 px-4 font-medium text-surface-500">Actions</TableHead>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-b border-border-default animate-pulse">
                  <td className="py-3 px-4"><div className="h-4 bg-muted rounded w-3/4" /></td>
                  <td className="py-3 px-4"><div className="h-4 bg-muted rounded w-1/2" /></td>
                  <td className="py-3 px-4"><div className="h-4 bg-muted rounded w-1/3" /></td>
                  <td className="py-3 px-4"><div className="h-4 bg-muted rounded w-1/4" /></td>
                  <td className="py-3 px-4"><div className="h-8 bg-muted rounded w-24" /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : error ? (
        <div className="p-6" role="alert">
          <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
            <p className="text-state-error font-medium">Failed to load suburb data</p>
            <p className="text-sm text-surface-500 mt-1">{error}</p>
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-[44px] focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={() => onRetry?.()}
            >
              Retry
            </Button>
          </div>
        </div>
      ) : suburbs.length === 0 ? (
        <div className="p-12 text-center">
          <p className="text-surface-500">
            {searchQuery.trim()
              ? `No suburbs match "${searchQuery.trim()}".`
              : 'No suburbs available.'}
          </p>
          {searchQuery.trim() && (
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-[44px] focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={() => onSearchChange('')}
            >
              Clear search
            </Button>
          )}
        </div>
      ) : (
        <Table caption="Cape Town suburb valuation comparison" className="w-full text-left text-sm">
          <thead className="bg-muted/50">
            <tr className="border-b border-border-default">
              <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary sticky left-0 bg-muted/50 z-10">
                Suburb
              </TableHead>
              {SORTABLE_COLUMNS.map((col) => (
                <SortableTableHead
                  key={col}
                  sortDirection={sortBy === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  onSort={() => onSort(col)}
                  className="h-auto py-3 px-4 font-medium text-fg-secondary whitespace-nowrap"
                  buttonClassName="hover:text-primary-600 dark:hover:text-primary-400 normal-case tracking-normal"
                  style={{ minWidth: '140px' }}
                >
                  <span>{COLUMN_LABELS[col]}</span>
                  {sortBy === col && (
                    sortDir === 'asc'
                      ? <ChevronUp className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      : <ChevronDown className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  )}
                </SortableTableHead>
              ))}
              <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary whitespace-nowrap">
                Actions
              </TableHead>
            </tr>
          </thead>
          <tbody
            aria-busy={showFetchingIndicator}
            className={cn(
              'divide-y divide-border-default/60 transition-opacity',
              showFetchingIndicator && 'opacity-60',
            )}
          >
            {suburbs.map((suburb) => (
              <SuburbRow key={suburb.suburb} suburb={suburb} source={source} />
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
};
