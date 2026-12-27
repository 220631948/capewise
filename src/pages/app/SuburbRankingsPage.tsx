/**
 * ============================================================
 * FILE: src/pages/app/SuburbRankingsPage.tsx
 * PURPOSE:
 *   Route-level page for /app/suburb-rankings. Lists Cape Town suburbs
 *   ranked and sortable by safety index, GV2025 median valuation, school
 *   count, healthcare access, and civic responsiveness, with an inline
 *   side-by-side comparison panel (up to 3 suburbs) powered by
 *   SuburbCompare. Owns data fetching from GET /api/suburbs (search,
 *   sort, direction, pagination) and compare-selection state.
 *
 * RESPONSIBILITIES:
 *   - Fetch suburbs from GET /api/suburbs with search/sort/page/pageSize
 *   - Sort by any ranking metric (server-side sort keys)
 *   - Debounce search input >= 300ms before fetching
 *   - Track compare selection (max 3) and render SuburbCompare inline
 *   - Handle loading, empty, and error states
 *   - Persist nothing to localStorage (compare lives in session state)
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/suburb-rankings, registered
 *   in src/config/appRouteTable.ts and src/App.tsx. Follows existing
 *   page patterns (SuburbIndexPage, ComparePage).
 *
 * KEY ELEMENTS:
 *   - SuburbRankingsPage component (named export)
 *   - RANKING_METRICS metric definitions (label, sort key, formatter)
 *   - Compare selection (max 3) with per-row add/remove actions
 *   - Inline SuburbCompare panel for the current selection
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate, useSearchParams)
 *   - @/components/suburb (SuburbCompare)
 *   - @/components/ui (Button, Input)
 *   - @/components/ui/Table (SortableTableHead)
 *   - @/types/suburb (SuburbListItem)
 *   - @/hooks/useRouteMeta (useRouteMeta)
 *   - lucide-react (Search, ChevronUp, ChevronDown, Shield, Building2, School, Hospital, Users, TrendingUp, Plus, Trash2)
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/suburbs?search&sort&dir&page&pageSize -> {suburbs, total, page, pageSize, totalPages}
 *   Output:
 *     Ranked suburb table UI; compare-selection mutations; navigation
 *
 * CHANGE NOTES:
 *   - Search is debounced >= 300ms (instant-feedback rule: search is the
 *     only delayed input here; no sliders/draw/pan/zoom on this page).
 *   - Livability metrics (safetyIndex, schoolCount, healthcareAccess,
 *     civicResponsiveness) are nullable server-side; they sort with nulls
 *     last and render as "—" until a source dataset is wired up.
 *   - gv2025Median mirrors medianValueZar from GV2025_VAL, so GV2025
 *     Median ranks real valuation data.
 *
 * AI AGENT NOTES:
 *   - Authenticated route: registered behind RequireAuth ('auth' guard)
 *     in src/App.tsx via appRouteTable; guard 'auth'.
 *   - Sort keys must match src/server/routes/suburbRoutes.ts SORT_KEYS
 *     or the API returns 400 invalid_sort_key.
 *   - Design tokens from src/index.css only: surface-*, primary-*,
 *     state-*, focus-ring. No raw hex, white/black/slate/zinc surfaces.
 *   - Min 44px touch targets on buttons; focus-visible ring via
 *     focus-ring.
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Search,
  ChevronUp,
  ChevronDown,
  Shield,
  Building2,
  School,
  Hospital,
  Users,
  TrendingUp,
  Trash2,
} from 'lucide-react';
import { SuburbListItem } from '@/types/suburb';
import { SuburbCompare, MAX_COMPARE_SUBURBS } from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SortableTableHead } from '@/components/ui/Table';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export type RankingSortKey =
  | 'suburb'
  | 'gv2025Median'
  | 'safetyIndex'
  | 'schoolCount'
  | 'healthcareAccess'
  | 'civicResponsiveness'
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'propertyCount'
  | 'valueChangePct';

interface RankingMetric {
  key: RankingSortKey;
  label: string;
  icon: React.ElementType;
  format: (value: number | null) => string;
}

const RANKING_METRICS: readonly RankingMetric[] = [
  { key: 'safetyIndex', label: 'Safety Index', icon: Shield, format: (v) => (v != null ? `${v}/100` : '—') },
  { key: 'gv2025Median', label: 'GV2025 Median (ZAR)', icon: Building2, format: (v) => (v != null ? `R ${v.toLocaleString()}` : '—') },
  { key: 'schoolCount', label: 'Schools', icon: School, format: (v) => (v != null ? v.toLocaleString() : '—') },
  { key: 'healthcareAccess', label: 'Healthcare Access', icon: Hospital, format: (v) => (v != null ? `${v}/100` : '—') },
  { key: 'civicResponsiveness', label: 'Civic Responsiveness', icon: Users, format: (v) => (v != null ? `${v}/100` : '—') },
  { key: 'propertyCount', label: 'Properties on Record', icon: Users, format: (v) => (v != null ? v.toLocaleString() : '—') },
  { key: 'valueChangePct', label: 'GV2025 Value Change', icon: TrendingUp, format: (v) => (v != null ? `${v >= 0 ? '+' : ''}${v}%` : '—') },
];

const COLUMN_KEYS: readonly RankingSortKey[] = [
  'suburb',
  'safetyIndex',
  'gv2025Median',
  'schoolCount',
  'healthcareAccess',
  'civicResponsiveness',
  'propertyCount',
];

const DEFAULT_SORT: RankingSortKey = 'gv2025Median';
const DEFAULT_DIR: 'asc' | 'desc' = 'desc';
const DEFAULT_PAGE_SIZE = 20;

const isInSelection = (selection: readonly SuburbListItem[], suburb: SuburbListItem) =>
  selection.some((s) => s.suburb === suburb.suburb);

export const SuburbRankingsPage: React.FC = () => {
  useRouteMeta({ title: 'Suburb Rankings — CapeWise GIS' });
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialSearchParam = searchParams.get('search')?.trim() ?? '';

  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<RankingSortKey>(DEFAULT_SORT);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(DEFAULT_DIR);
  const [searchQuery, setSearchQuery] = useState(initialSearchParam);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [total, setTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [compareSelection, setCompareSelection] = useState<SuburbListItem[]>([]);

  const fetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const param = searchParams.get('search')?.trim() ?? '';
    if (param !== searchQuery) {
      setSearchQuery(param);
      setPage(1);
    }
  }, [searchParams, searchQuery]);

  useEffect(() => {
    const stored = localStorage.getItem('suburb-rankings-compared');
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setPage(1);
        }
      } catch {
        // ignore parse errors
      }
    }
  }, []);

  const fetchSuburbs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        search: searchQuery,
        sort: sortBy,
        dir: sortDir,
        page: String(page),
        pageSize: String(pageSize),
      });
      const response = await fetch(`/api/suburbs?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`Failed to load suburb rankings: ${response.status}`);
      }
      const data = await response.json();
      setSuburbs(Array.isArray(data.suburbs) ? data.suburbs : []);
      setTotalPages(typeof data.totalPages === 'number' ? data.totalPages : 1);
      if (typeof data.total === 'number') setTotal(data.total);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      setSuburbs([]);
    } finally {
      setIsLoading(false);
    }
  }, [searchQuery, sortBy, sortDir, page, pageSize]);

  // Debounced fetch: search changes wait >= 300ms before hitting the API.
  useEffect(() => {
    if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current);
    fetchTimeoutRef.current = setTimeout(() => {
      setPage(1);
      void fetchSuburbs();
    }, 300);
    return () => {
      if (fetchTimeoutRef.current) clearTimeout(fetchTimeoutRef.current);
    };
  }, [searchQuery, fetchSuburbs]);

  // Sort/page/pageSize changes fetch immediately (no debounce for sort).
  useEffect(() => {
    void fetchSuburbs();
  }, [sortBy, sortDir, page, pageSize, fetchSuburbs]);

  const handleSort = (column: RankingSortKey) => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir('desc');
    }
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
  };

  const handlePageChange = (next: number) => {
    setPage(Math.max(1, Math.min(totalPages || 1, next)));
  };

  const toggleCompare = (suburb: SuburbListItem) => {
    setCompareSelection((prev) => {
      if (isInSelection(prev, suburb)) {
        return prev.filter((s) => s.suburb !== suburb.suburb);
      }
      if (prev.length >= MAX_COMPARE_SUBURBS) return prev;
      return [...prev, suburb];
    });
  };

  const clearCompare = () => setCompareSelection([]);

  const compareButtonLabel = (suburb: SuburbListItem) =>
    isInSelection(compareSelection, suburb) ? 'In comparison' : 'Add to compare';

  const compareButtonDisabled = (suburb: SuburbListItem) =>
    isInSelection(compareSelection, suburb) ||
    (compareSelection.length >= MAX_COMPARE_SUBURBS);

  const handleRemoveFromCompare = (suburb: SuburbListItem) => {
    setCompareSelection((prev) => prev.filter((s) => s.suburb !== suburb.suburb));
  };

  const formatMetric = (key: RankingSortKey, value: number | null) => {
    const metric = RANKING_METRICS.find((m) => m.key === key);
    return metric ? metric.format(value) : '—';
  };

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <span>App</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Suburb Rankings</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2">
                Suburb Rankings
              </h1>
              <p className="text-sm text-surface-500 mt-1">
                Rank Cape Town suburbs by safety index, GV2025 median valuation,
                school count, healthcare access, and civic responsiveness.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => navigate('/app/map')}
                className="inline-flex items-center gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-4 py-2 text-sm font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors min-h-[44px]"
              >
                Map Workspace
              </button>
            </div>
          </div>
        </div>
      </header>

      <div role="region" aria-label="Suburb Rankings" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 border-b border-surface-200 dark:border-surface-800">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  placeholder="Search suburbs…"
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  className="pl-10 min-h-[44px] text-sm"
                  aria-label="Search suburbs by name"
                />
              </div>
              <div className="text-sm text-surface-500">
                {suburbs.length} of {total != null ? total.toLocaleString() : suburbs.length} suburbs
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-100 dark:bg-surface-800/50 sticky top-0 z-10">
                  <tr className="border-b border-surface-200 dark:border-surface-700">
                    <th
                      className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 sticky left-0 bg-surface-100 dark:bg-surface-800/50 z-20"
                      scope="col"
                    >
                      Suburb
                    </th>
                    {COLUMN_KEYS.filter((k) => k !== 'suburb').map((col) => (
                      <SortableTableHead
                        key={col}
                        sortDirection={
                          sortBy === col ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                        }
                        onSort={() => handleSort(col)}
                        className="h-auto py-3 px-4 font-medium text-surface-700 dark:text-surface-300 whitespace-nowrap"
                        buttonClassName="hover:text-primary-600 dark:hover:text-primary-400 normal-case tracking-normal"
                        style={{ minWidth: '150px' }}
                      >
                        <span>{RANKING_METRICS.find((m) => m.key === col)?.label ?? col}</span>
                        {sortBy === col && (
                          sortDir === 'asc'
                            ? <ChevronUp className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                            : <ChevronDown className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                        )}
                      </SortableTableHead>
                    ))}
                    <th className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 w-32" scope="col">
                      Compare
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
                  {isLoading && (
                    <tr>
                      <td colSpan={COLUMN_KEYS.length + 2} className="py-10 text-center">
                        <div className="flex items-center justify-center gap-2 text-sm text-surface-500">
                          <span className="animate-spin h-5 w-5 border-2 border-primary-500 border-t-transparent rounded-full" aria-hidden="true" />
                          Loading suburb rankings…
                        </div>
                      </td>
                    </tr>
                  )}
                  {error && (
                    <tr>
                      <td colSpan={COLUMN_KEYS.length + 2} className="py-10 text-center">
                        <div className="bg-state-error/10 border border-state-error/30 rounded-lg p-4 inline-block">
                          <p className="text-state-error font-medium">Failed to load suburb rankings</p>
                          <p className="text-sm text-surface-500 mt-1">{error}</p>
                          <Button variant="outline" className="mt-4" onClick={() => void fetchSuburbs()}>
                            Retry
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!isLoading && !error && suburbs.length === 0 && (
                    <tr>
                      <td colSpan={COLUMN_KEYS.length + 2} className="py-12 text-center">
                        <p className="text-surface-500">No suburbs match "{searchQuery}".</p>
                        <Button variant="outline" className="mt-4" onClick={() => handleSearchChange('')}>
                          Clear search
                        </Button>
                      </td>
                    </tr>
                  )}
                  {!isLoading && !error &&
                    suburbs.map((suburb) => (
                      <tr
                        key={suburb.suburb}
                        className="hover:bg-surface-100/50 dark:hover:bg-surface-800/50 transition-colors"
                      >
                        <td className="py-3 px-4 font-medium text-surface-900 dark:text-surface-100">
                          {suburb.suburb}
                        </td>
                        {COLUMN_KEYS.filter((k) => k !== 'suburb').map((col) => (
                          <td key={col} className="py-3 px-4 tabular-nums font-mono text-surface-700 dark:text-surface-300">
                            {formatMetric(col, suburb[col])}
                          </td>
                        ))}
                        <td className="py-3 px-4">
                          <Button
                            type="button"
                            size="sm"
                            variant={isInSelection(compareSelection, suburb) ? 'outline' : 'default'}
                            disabled={compareButtonDisabled(suburb)}
                            onClick={() => toggleCompare(suburb)}
                            className="min-h-[44px] text-xs w-full"
                          >
                            {compareButtonLabel(suburb)}
                          </Button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            {!isLoading && !error && (
              <nav aria-label="Suburb rankings pagination" className="border-t border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-surface-500">
                  Page {page} of {totalPages}
                  {total != null ? ` · ${total.toLocaleString()} suburbs on record` : ''}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] text-xs"
                    disabled={page <= 1}
                    onClick={() => handlePageChange(page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] text-xs"
                    disabled={page >= totalPages}
                    onClick={() => handlePageChange(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            )}
          </div>

          {compareSelection.length > 0 && (
            <section aria-label="Suburb comparison" className="mt-6">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Side-by-side comparison ({compareSelection.length} of {MAX_COMPARE_SUBURBS})
                </h2>
                <Button type="button" size="sm" variant="outline" onClick={clearCompare} className="min-h-[44px] text-xs text-state-error hover:text-state-error hover:bg-state-error/15">
                  <Trash2 className="w-4 h-4 mr-2" aria-hidden="true" />
                  Clear comparison
                </Button>
              </div>
              <SuburbCompare suburbs={compareSelection} onRemove={handleRemoveFromCompare} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
};

export default SuburbRankingsPage;
