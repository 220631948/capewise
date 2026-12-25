/**
 * ============================================================
 * FILE: src/components/suburb/SuburbTable.tsx
 * PURPOSE:
 *   Sortable suburb table with search, displaying median value,
 *   ZAR/m², and property count per suburb.
 *
 * RESPONSIBILITIES:
 *   - Render suburb rows with sortable columns
 *   - Provide suburb name search/filter
 *   - Handle loading, empty, and error states
 *   - Delegates row rendering to SuburbRow
 *
 * ARCHITECTURE ROLE:
 *   Presentational component consumed by SuburbIndexPage.
 *   Receives data and sort/search handlers as props.
 *
 * KEY ELEMENTS:
 *   - SuburbTable component
 *   - SuburbTableProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui (Button, Input)
 *   - @/components/suburb/SuburbRow
 *   - @/types/suburb (SuburbListItem)
 *   - lucide-react (Search, ChevronUp, ChevronDown)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - All metric columns sortable; default sort median descending (handled by parent).
 *   - Suburb name search filters client-side.
 *   - WCAG AA: label-in-name on search input, focus-ring on buttons, min 44px touch targets.
 *   - Design tokens: surface-*, primary-*, state-*, focus-ring.
 * ============================================================
 */

import React from 'react';
import { Search, ChevronUp, ChevronDown } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { SortableTableHead } from '@/components/ui/Table';
import { SuburbRow } from './SuburbRow';
import { SuburbListItem } from '@/types/suburb';

export interface SuburbTableProps {
  suburbs: SuburbListItem[];
  isLoading: boolean;
  error: string | null;
  sortBy: 'medianValueZar' | 'zarPerSqm' | 'propertyCount';
  sortDir: 'asc' | 'desc';
  onSort: (column: SuburbTableProps['sortBy']) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

const SORTABLE_COLUMNS: (keyof Pick<
  SuburbListItem,
  'medianValueZar' | 'zarPerSqm' | 'propertyCount'
>)[] = ['medianValueZar', 'zarPerSqm', 'propertyCount'];

const COLUMN_LABELS: Record<string, string> = {
  medianValueZar: 'Median Value (ZAR)',
  zarPerSqm: 'ZAR/m²',
  propertyCount: 'Properties on Record',
};

const COLUMN_FORMATTERS: Record<string, (value: number | null) => string> = {
  medianValueZar: (v) => (v != null ? `R ${v.toLocaleString()}` : '—'),
  zarPerSqm: (v) => (v != null ? `R ${Math.round(v).toLocaleString()}` : '—'),
  propertyCount: (v) => (v != null ? v.toLocaleString() : '—'),
};

export const SuburbTable: React.FC<SuburbTableProps> = ({
  suburbs,
  isLoading,
  error,
  sortBy,
  sortDir,
  onSort,
  searchQuery,
  onSearchChange,
}) => {
  const filtered = React.useMemo(() => {
    if (!searchQuery.trim()) return suburbs;
    const q = searchQuery.trim().toLowerCase();
    return suburbs.filter((s) => s.suburb.toLowerCase().includes(q));
  }, [suburbs, searchQuery]);

  if (isLoading) {
    return (
      <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm text-surface-500">
          <span
            className="animate-spin h-5 w-5 border-2 border-primary-500 border-t-transparent rounded-full"
            aria-hidden="true"
          />
          Loading suburb data...
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-surface-200 dark:border-surface-700">
                <th className="py-3 px-4 font-medium text-surface-500">Suburb</th>
                <th className="py-3 px-4 font-medium text-surface-500">Median Value (ZAR)</th>
                <th className="py-3 px-4 font-medium text-surface-500">ZAR/m²</th>
                <th className="py-3 px-4 font-medium text-surface-500">Properties on Record</th>
                <th className="py-3 px-4 font-medium text-surface-500">Actions</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 5 }).map((_, i) => (
                <tr
                  key={i}
                  className="border-b border-surface-100 dark:border-surface-800 animate-pulse"
                >
                  <td className="py-3 px-4">
                    <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-3/4" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-1/2" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-1/3" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-1/4" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-8 bg-surface-200 dark:bg-surface-700 rounded w-24" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
        <p className="text-state-error font-medium">Failed to load suburb data</p>
        <p className="text-sm text-surface-500 mt-1">{error}</p>
        <Button variant="outline" className="mt-4" onClick={() => window.location.reload()}>
          Retry
        </Button>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-12 text-center">
        <p className="text-surface-500">No suburbs match "{searchQuery}".</p>
        <Button variant="outline" className="mt-4" onClick={() => onSearchChange('')}>
          Clear search
        </Button>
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
          {filtered.length} of {suburbs.length} suburbs
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-100 dark:bg-surface-800/50">
            <tr className="border-b border-surface-200 dark:border-surface-700">
              <th
                className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 sticky left-0 bg-surface-100 dark:bg-surface-800/50 z-10"
                scope="col"
              >
                Suburb
              </th>
              {SORTABLE_COLUMNS.map((col) => (
                <SortableTableHead
                  key={col}
                  sortDirection={
                    sortBy === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  onSort={() => onSort(col)}
                  className="h-auto py-3 px-4 font-medium text-surface-700 dark:text-surface-300 whitespace-nowrap"
                  buttonClassName="hover:text-primary-600 dark:hover:text-primary-400 normal-case tracking-normal"
                  style={{ minWidth: '140px' }}
                >
                  <span>{COLUMN_LABELS[col]}</span>
                  {sortBy === col &&
                    (sortDir === 'asc' ? (
                      <ChevronUp
                        className="h-4 w-4 text-primary-600 dark:text-primary-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronDown
                        className="h-4 w-4 text-primary-600 dark:text-primary-400"
                        aria-hidden="true"
                      />
                    ))}
                </SortableTableHead>
              ))}
              <th
                className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 whitespace-nowrap"
                scope="col"
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
            {filtered.map((suburb) => (
              <SuburbRow key={suburb.suburb} suburb={suburb} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
