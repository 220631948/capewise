/**
 * ============================================================
 * FILE: src/components/suburb/SuburbTable.tsx
 * PURPOSE:
 *   Sortable, paginated suburb table with search.
 *
 * RESPONSIBILITIES:
 *   - Render suburb rows with sortable columns
 *   - Emit search/sort/page changes to the page (server-side querying)
 *   - Handle loading, empty, and error states
 *
 * ARCHITECTURE ROLE:
 *   Presentational component consumed by SuburbIndexPage. It performs no
 *   filtering or sorting itself: the API owns search, sort and pagination,
 *   so the UI can never disagree with the counts it displays.
 *
 * KEY ELEMENTS:
 *   - SuburbTable component / SuburbTableProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui (Button, Input)
 *   - ./SuburbRow
 *   - @/types/suburb
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Server-side search/sort/pagination (removed client filtering),
 *     added the GV2022→GV2025 change column, relabelled ZAR/m² as an
 *     indicative value density, surfaced `lastUpdated`/`stale`.
 *
 * AI AGENT NOTES:
 *   - The ZAR/m² column is a ratio of medians; never label it "median R/m²".
 *   - WCAG AA: aria-sort on headers, 44px touch targets, focus-ring tokens.
 * ============================================================
 */

import React from 'react';
import { Search, ChevronUp, ChevronDown, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { SuburbRow } from './SuburbRow';
import type { SuburbListItem } from '@/types/suburb';

export type SuburbSortField =
  | 'suburb'
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'propertyCount'
  | 'valueChangePct';

export interface SuburbTableProps {
  suburbs: SuburbListItem[];
  isLoading: boolean;
  error: string | null;
  sortBy: SuburbSortField;
  sortDir: 'asc' | 'desc';
  onSort: (column: SuburbSortField) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  total: number;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  lastUpdated: string | null;
  isStale: boolean;
  onRetry: () => void;
}

// Metric columns rendered beside the dedicated (separately sortable) Suburb
// header. `suburb` is deliberately absent here: it has its own <th>.
const SORTABLE_COLUMNS: SuburbSortField[] = [
  'medianValueZar',
  'zarPerSqm',
  'valueChangePct',
  'propertyCount',
];

const COLUMN_LABELS: Record<SuburbSortField, string> = {
  suburb: 'Suburb',
  medianValueZar: 'Median value (ZAR)',
  zarPerSqm: 'Value density (R/m²)',
  valueChangePct: 'Change 2022→2025',
  propertyCount: 'Properties on record',
};

const COLUMN_HINTS: Partial<Record<SuburbSortField, string>> = {
  medianValueZar: 'Median residential valuation on the GV2025 roll (GV2025_VAL).',
  zarPerSqm:
    'Indicative value density: median value ÷ median land extent. A ratio of two medians, not a median of per-parcel rates.',
  valueChangePct: 'Computed change in median valuation between the GV2022 and GV2025 rolls.',
  propertyCount: 'Number of residential properties on the valuation roll (factual count).',
};

function formatLastUpdated(value: string | null): string {
  if (!value) return 'unknown';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'unknown';
  return parsed.toLocaleString('en-ZA', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const SuburbTable: React.FC<SuburbTableProps> = ({
  suburbs,
  isLoading,
  error,
  sortBy,
  sortDir,
  onSort,
  searchQuery,
  onSearchChange,
  total,
  page,
  totalPages,
  onPageChange,
  lastUpdated,
  isStale,
  onRetry,
}) => {
  if (error) {
    // Keep the search control rendered: "Retry" repeats the same query, so the
    // user must be able to correct or clear the search from the error state.
    return (
      <div className="space-y-4">
        <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
          <p className="text-state-error font-medium">Failed to load suburb data</p>
          <p className="text-sm text-surface-500 mt-1">{error}</p>
          <div className="flex items-center justify-center gap-3 mt-4">
            <Button variant="outline" onClick={onRetry}>
              Retry
            </Button>
            {searchQuery && (
              <Button variant="ghost" onClick={() => onSearchChange('')}>
                Clear search
              </Button>
            )}
          </div>
        </div>
        <div className="relative max-w-md mx-auto">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder="Search suburbs..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search suburbs by name"
            className="pl-10 min-h-[44px] text-sm"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 border-b border-surface-200 dark:border-surface-800">
        <div className="relative flex-1 max-w-md">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder="Search suburbs..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-10 min-h-[44px] text-sm"
            aria-label="Search suburbs by name"
          />
        </div>
        <div className="text-sm text-surface-500">
          <span aria-live="polite">
            {total.toLocaleString()} {total === 1 ? 'suburb' : 'suburbs'}
          </span>
          <span className="mx-2 text-surface-300 dark:text-surface-700" aria-hidden="true">
            |
          </span>
          <span title="When CapeWise last refreshed the valuation snapshot">
            Data {isStale ? 'cached' : 'fetched'} {formatLastUpdated(lastUpdated)}
          </span>
        </div>
      </div>

      {isStale && (
        <div className="px-4 py-2 text-xs bg-state-warning/10 text-state-warning border-b border-state-warning/20">
          Showing a cached snapshot because the City of Cape Town data source is not responding.
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-100 dark:bg-surface-800/50">
            <tr className="border-b border-surface-200 dark:border-surface-700">
              <th
                className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 sticky left-0 bg-surface-100 dark:bg-surface-800/50 z-10 select-none"
                scope="col"
                aria-sort={sortBy === 'suburb' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button
                  type="button"
                  onClick={() => onSort('suburb')}
                  className="flex min-h-[44px] items-center gap-1.5 text-left cursor-pointer hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-2 py-1 -mx-2"
                >
                  <span>Suburb</span>
                  {sortBy === 'suburb' &&
                    (sortDir === 'asc' ? (
                      <ChevronUp className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    ))}
                </button>
              </th>
              {SORTABLE_COLUMNS.map((col) => (
                <th
                  key={col}
                  scope="col"
                  aria-sort={sortBy === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 select-none whitespace-nowrap"
                  style={{ minWidth: '150px' }}
                >
                  <button
                    type="button"
                    onClick={() => onSort(col)}
                    className="flex min-h-[44px] items-center gap-1.5 text-left cursor-pointer hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-2 py-1 -mx-2"
                  >
                    <span>{COLUMN_LABELS[col]}</span>
                    {COLUMN_HINTS[col] && (
                      <Info
                        className="h-3.5 w-3.5 text-surface-400 shrink-0"
                        aria-label={COLUMN_HINTS[col]}
                      >
                        <title>{COLUMN_HINTS[col]}</title>
                      </Info>
                    )}
                    {sortBy === col &&
                      (sortDir === 'asc' ? (
                        <ChevronUp className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      ))}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className="animate-pulse">
                  {Array.from({ length: SORTABLE_COLUMNS.length + 1 }).map((__, cell) => (
                    <td key={cell} className="py-3 px-4">
                      <div className="h-4 rounded bg-surface-200 dark:bg-surface-700" style={{ width: `${90 - cell * 12}%` }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : suburbs.length === 0 ? (
              <tr>
                <td colSpan={SORTABLE_COLUMNS.length + 1} className="py-12 px-4 text-center">
                  <p className="text-surface-500">
                    {searchQuery
                      ? `No suburbs match “${searchQuery}”.`
                      : 'No suburb data is available yet.'}
                  </p>
                  {searchQuery && (
                    <Button variant="outline" className="mt-4" onClick={() => onSearchChange('')}>
                      Clear search
                    </Button>
                  )}
                </td>
              </tr>
            ) : (
              suburbs.map((suburb) => <SuburbRow key={suburb.suburb} suburb={suburb} />)
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <nav
          aria-label="Suburb table pagination"
          className="flex items-center justify-between gap-4 px-4 py-3 border-t border-surface-200 dark:border-surface-800 text-sm"
        >
          <span className="text-surface-500">
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="min-h-[44px]"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1 || isLoading}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="min-h-[44px]"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= totalPages || isLoading}
              aria-label="Next page"
            >
              Next
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
};
