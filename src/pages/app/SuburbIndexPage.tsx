/**
 * ============================================================
 * FILE: src/pages/app/SuburbIndexPage.tsx
 * PURPOSE:
 *   Route-level page for /app/suburbs. Displays the suburb comparison
 *   dashboard with an inline dismissible provenance banner, sortable/searchable
 *   table, server-side pagination, and persistent CoCT attribution footer over
 *   the live CoCT valuation roll.
 *
 * RESPONSIBILITIES:
 *   - Owns data fetching from GET /api/suburbs (search, sort, page, pageSize)
 *   - Initializes inline provenance banner dismissal synchronously from localStorage
 *   - Handles sort, search, pagination, loading/error states
 *   - Renders SuburbTermsOfUseBanner (when not dismissed), SuburbTable, pagination,
 *     and compact CoCT Open Data attribution footer
 *
 * ARCHITECTURE ROLE:
 *   Public route-level page under /app/suburbs. Follows existing
 *   page patterns (ParcelDetailPage, AreaDetailPage).
 *
 * KEY ELEMENTS:
 *   - SuburbIndexPage component (named export)
 *   - Local state for sorting, searching, loading, errors
 *   - Acknowledgement banner with localStorage persistence
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/suburb (SuburbTable, SuburbTermsOfUseBanner)
 *   - @/components/ui/Button (Button)
 *   - @/hooks/useSuburbDirectory (useSuburbDirectory)
 *
 * DATA FLOW:
 *   Input: GET /api/suburbs?search&sort&dir&page&pageSize response
 *   Output: Rendered suburb dashboard UI + pagination controls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added bidirectional URL query sync for search/sort/dir/page
 *     (omitting defaults, replace:true on debounced search), wired onRetry to
 *     refetch with separated isInitialLoading/isFetching states, and added
 *     cancellable CSV export respecting MAX_PAGE_SIZE=100 and CoCT GV2025 provenance.
 *   - 2026-12-26: Integrated shared useSuburbDirectory hook while keeping
 *     SuburbTable unconditional and non-blocking inline provenance banner.
 *   - 2026-12-25: Replaced blocking terms modal gate with inline dismissible
 *     SuburbTermsOfUseBanner persisted under `suburb-terms-acknowledged`
 *     (initialized synchronously), rendered SuburbTable unconditionally,
 *     removed legacy unused terms state and placeholder markup, and added a
 *     compact CoCT attribution footer below pagination.
 *   - 2026-12-24: Initialized searchQuery from URL `search` query parameter so
 *     ParcelDetailPage suburb breadcrumbs filter the roll immediately.
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Added SuburbAcknowledgementBanner and SuburbTermsOfUseBanner for data-provenance gating
 *   - 2026-11-27: Route and /api/suburbs registered — before that the page was
 *     unreachable (the service, table and types had existed since 2026-11-10).
 *   - 2026-11-28: Removed the "Colour the map by" selector. It drove mapMetric
 *     state the page never read, because the page renders no map — a visible
 *     control that did nothing. SuburbChoroplethLayer has no polygon geometry to
 *     draw (SuburbListItem.geometry is never populated), so there is no map to
 *     colour. Added server-side pagination using the total/totalPages the API
 *     already returns; without it only the first 20 of 659 suburbs were reachable.
 *
 * AI AGENT NOTES:
 *   - Authenticated route: registered behind RequireAuth in src/App.tsx. The
 *     terms-of-use banner is a data-provenance gate, not auth.
 *   - Server-side pagination/search/sort via GET /api/suburbs query params.
 *   - Design tokens from src/index.css only.
 * ============================================================
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Download, X } from 'lucide-react';
import {
  SuburbTable,
  SuburbTermsOfUseBanner,
  COCT_OPEN_DATA_TERMS_URL,
  readSuburbTermsAcknowledged,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  useSuburbDirectory,
  type SuburbSortDir,
  type SuburbSortKey,
} from '@/hooks/useSuburbDirectory';
import {
  fetchAllMatchingSuburbsForExport,
  triggerSuburbsCsvDownload,
} from '@/utils/suburbCsvExport';

type TableSortKey = 'medianValueZar' | 'zarPerSqm' | 'propertyCount';

const DEFAULT_SORT_BY: TableSortKey = 'medianValueZar';
const DEFAULT_SORT_DIR: SuburbSortDir = 'desc';
const DEFAULT_PAGE = 1;

function parseSortKey(raw: string | null): TableSortKey {
  if (raw === 'zarPerSqm' || raw === 'propertyCount' || raw === 'medianValueZar') {
    return raw;
  }
  return DEFAULT_SORT_BY;
}

function parseSortDir(raw: string | null): SuburbSortDir {
  return raw === 'asc' || raw === 'desc' ? raw : DEFAULT_SORT_DIR;
}

function parsePage(raw: string | null): number {
  if (!raw) return DEFAULT_PAGE;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_PAGE;
}

function parseSuburbUrlParams(params: URLSearchParams): {
  search: string;
  sortBy: TableSortKey;
  sortDir: SuburbSortDir;
  page: number;
} {
  return {
    search: params.get('search')?.trim() ?? '',
    sortBy: parseSortKey(params.get('sort')),
    sortDir: parseSortDir(params.get('dir')),
    page: parsePage(params.get('page')),
  };
}

function buildSuburbUrlParams(state: {
  search: string;
  sortBy: SuburbSortKey;
  sortDir: SuburbSortDir;
  page: number;
}): URLSearchParams {
  const next = new URLSearchParams();
  const trimmedSearch = state.search.trim();
  if (trimmedSearch) {
    next.set('search', trimmedSearch);
  }
  if (state.sortBy !== DEFAULT_SORT_BY) {
    next.set('sort', state.sortBy);
  }
  if (state.sortDir !== DEFAULT_SORT_DIR) {
    next.set('dir', state.sortDir);
  }
  if (state.page > DEFAULT_PAGE) {
    next.set('page', String(state.page));
  }
  return next;
}

export const SuburbIndexPage: React.FC = () => {
  useRouteMeta({ title: 'Suburb Valuation Table — CapeWise GIS' });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialUrlStateRef = useRef(parseSuburbUrlParams(searchParams));

  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() =>
    readSuburbTermsAcknowledged(),
  );

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(
    null,
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const isExportingRef = useRef(false);

  const {
    suburbs,
    isLoading,
    isInitialLoading,
    isFetching,
    error,
    total,
    totalPages,
    source,
    searchQuery,
    debouncedSearch,
    sortBy,
    sortDir,
    currentPage,
    setSearchQuery,
    toggleSort,
    setCurrentPage,
    syncFromUrl,
    refetch,
  } = useSuburbDirectory({
    initialSearch: initialUrlStateRef.current.search,
    initialSortBy: initialUrlStateRef.current.sortBy,
    initialSortDir: initialUrlStateRef.current.sortDir,
    initialPage: initialUrlStateRef.current.page,
    pageSize: 20,
  });

  const lastSyncedSearchStringRef = useRef<string>(searchParams.toString());
  const prevDebouncedSearchRef = useRef<string>(debouncedSearch);

  // Sync hook state -> URL query parameters (omitting defaults; replace:true on debounced search typing)
  useEffect(() => {
    const nextParams = buildSuburbUrlParams({
      search: debouncedSearch,
      sortBy,
      sortDir,
      page: currentPage,
    });
    const nextString = nextParams.toString();
    const isSearchDriven = prevDebouncedSearchRef.current !== debouncedSearch;
    prevDebouncedSearchRef.current = debouncedSearch;

    if (nextString !== lastSyncedSearchStringRef.current) {
      lastSyncedSearchStringRef.current = nextString;
      setSearchParams(nextParams, { replace: isSearchDriven });
    }
  }, [debouncedSearch, sortBy, sortDir, currentPage, setSearchParams]);

  // Sync external URL changes (e.g. Back/Forward navigation) -> hook state
  useEffect(() => {
    const currentUrlString = searchParams.toString();
    if (currentUrlString === lastSyncedSearchStringRef.current) {
      return;
    }
    lastSyncedSearchStringRef.current = currentUrlString;
    const parsed = parseSuburbUrlParams(searchParams);
    prevDebouncedSearchRef.current = parsed.search;
    syncFromUrl(parsed);
  }, [searchParams, syncFromUrl]);

  // Abort any in-flight CSV export on unmount
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, []);

  const handleDismissBanner = () => {
    setIsBannerDismissed(true);
  };

  const tableSortBy: TableSortKey =
    sortBy === 'zarPerSqm' || sortBy === 'propertyCount' ? sortBy : 'medianValueZar';

  const handleSort = (column: TableSortKey) => {
    toggleSort(column);
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
  };

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    isExportingRef.current = false;
    setIsExporting(false);
    setExportProgress(null);
  }, []);

  const handleExportCsv = useCallback(async () => {
    if (isExportingRef.current) return;
    setExportError(null);

    if (totalPages <= 1) {
      triggerSuburbsCsvDownload(suburbs, {
        searchQuery: debouncedSearch,
        sourceLabel: source,
      });
      return;
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    isExportingRef.current = true;
    setIsExporting(true);
    setExportProgress({ current: 0, total: Math.max(1, Math.ceil((total ?? suburbs.length) / 100)) });

    try {
      const result = await fetchAllMatchingSuburbsForExport({
        search: debouncedSearch,
        sortBy: tableSortBy,
        sortDir,
        signal: controller.signal,
        onProgress: (current, totalExportPages) => {
          setExportProgress({ current, total: totalExportPages });
        },
      });
      if (controller.signal.aborted) return;
      triggerSuburbsCsvDownload(result.suburbs, {
        searchQuery: debouncedSearch,
        sourceLabel: result.source ?? source,
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (controller.signal.aborted) return;
      setExportError(
        err instanceof Error ? err.message : 'Unable to export suburb valuation CSV.',
      );
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        isExportingRef.current = false;
        setIsExporting(false);
        setExportProgress(null);
      }
    }
  }, [debouncedSearch, sortDir, source, suburbs, tableSortBy, total, totalPages]);

  const exportToolbarActions = (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isExporting || isInitialLoading || Boolean(error) || suburbs.length === 0}
        onClick={() => void handleExportCsv()}
        className="min-h-[44px] text-xs gap-1.5 focus-visible:ring-2 focus-visible:ring-focus-ring"
        aria-label={
          isExporting && exportProgress
            ? `Exporting CSV page ${exportProgress.current} of ${exportProgress.total}`
            : 'Export filtered suburbs to CSV'
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {isExporting
            ? exportProgress && exportProgress.current > 0
              ? `Exporting (${exportProgress.current}/${exportProgress.total})...`
              : 'Exporting...'
            : 'Export CSV'}
        </span>
      </Button>
      {isExporting && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleCancelExport}
          className="min-h-[44px] text-xs gap-1 focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-label="Cancel CSV export"
        >
          <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Cancel</span>
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <span>App</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Suburb Valuation Table</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2">
                Suburb Valuation Comparison
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/app/map')}
                className="min-h-[44px] focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Map Workspace
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div role="region" aria-label="Suburb Comparison Dashboard" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {!isBannerDismissed && (
            <SuburbTermsOfUseBanner onDismiss={handleDismissBanner} />
          )}
          {exportError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-state-error/30 bg-state-error/10 px-4 py-3 text-sm text-state-error"
            >
              <span>{exportError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-[44px] text-xs focus-visible:ring-2 focus-visible:ring-focus-ring"
                onClick={() => setExportError(null)}
              >
                Dismiss
              </Button>
            </div>
          )}
          <SuburbTable
            suburbs={suburbs}
            isLoading={isLoading}
            isInitialLoading={isInitialLoading}
            isFetching={isFetching}
            error={error}
            sortBy={tableSortBy}
            sortDir={sortDir}
            onSort={handleSort}
            searchQuery={searchQuery}
            onSearchChange={handleSearchChange}
            onRetry={refetch}
            total={total}
            source={source}
            toolbarActions={exportToolbarActions}
          />
          {/* Server-side pagination. The table shows one page of the roll;
              without these controls only the first 20 suburbs were reachable. */}
          {!isInitialLoading && !error && (
            <nav aria-label="Suburb pagination" className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-surface-500">
                Page {currentPage} of {totalPages}
                {total != null ? ` · ${total.toLocaleString()} suburbs on record` : ''}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] text-xs focus-visible:ring-2 focus-visible:ring-focus-ring"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] text-xs focus-visible:ring-2 focus-visible:ring-focus-ring"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
          <footer
            aria-label="Data provenance attribution"
            className="border-t border-surface-200 dark:border-surface-800 pt-3 text-xs text-surface-600 dark:text-surface-400 flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              Source: City of Cape Town Open Data Portal (GV2025 roll), provided &ldquo;as-is&rdquo;.
            </span>
            <a
              href={COCT_OPEN_DATA_TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-600 dark:text-primary-400 underline hover:text-primary-500 dark:hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 rounded"
            >
              City of Cape Town Open Data Terms of Use
            </a>
          </footer>
        </div>
      </div>
    </div>
  );
};

export default SuburbIndexPage;