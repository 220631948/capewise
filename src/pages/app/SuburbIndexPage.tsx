/**
 * ============================================================
 * FILE: src/pages/app/SuburbIndexPage.tsx
 * PURPOSE:
 *   Route-level page for /app/suburbs. Displays the suburb comparison
 *   dashboard with a terms-of-use gate, sortable/searchable table, and
 *   server-side pagination over the live CoCT valuation roll.
 *
 * RESPONSIBILITIES:
 *   - Owns data fetching from GET /api/suburbs (search, sort, page, pageSize)
 *   - Manages terms acknowledgement state (localStorage)
 *   - Handles sort, search, pagination, loading/error states
 *   - Renders SuburbTable and SuburbTermsOfUseBanner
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
 *   - @/types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: GET /api/suburbs?search&sort&dir&page&pageSize response
 *   Output: Rendered suburb dashboard UI + pagination controls
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Unified terms storage key with SuburbTermsOfUseBanner
 *     (SUBURB_TERMS_ACKNOWLEDGED_KEY), initialized acknowledgement synchronously
 *     with try/catch, removed unused state and empty #data-status-banner, gated
 *     /api/suburbs fetching on acknowledgement, and wired cancel navigation.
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

import React, { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { SuburbListItem } from '@/types/suburb';
import {
  SuburbTable,
  SuburbTermsOfUseBanner,
  SUBURB_TERMS_ACKNOWLEDGED_KEY,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';

function readTermsAcknowledged(): boolean {
  try {
    const stored = localStorage.getItem(SUBURB_TERMS_ACKNOWLEDGED_KEY);
    if (!stored) return false;
    const parsed: unknown = JSON.parse(stored);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { acknowledged?: unknown }).acknowledged === true
    );
  } catch {
    return false;
  }
}

export const SuburbIndexPage: React.FC = () => {
  useRouteMeta({ title: 'Suburb Comparison — CapeWise GIS' });
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const initialSearchParam = searchParams.get('search')?.trim() ?? '';
  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'medianValueZar' | 'zarPerSqm' | 'propertyCount'>(
    'medianValueZar'
  );
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [searchQuery, setSearchQuery] = useState(initialSearchParam);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    const param = searchParams.get('search')?.trim() ?? '';
    if (param) {
      setSearchQuery(param);
      setCurrentPage(1);
    }
  }, [searchParams]);
  const [pageSize] = useState(20);
  const [isAcknowledged, setIsAcknowledged] = useState<boolean>(readTermsAcknowledged);
  const [isTermsDismissed, setIsTermsDismissed] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(1);

  const handleAcknowledge = useCallback(() => {
    setIsAcknowledged(true);
  }, []);

  const handleTermsCancel = useCallback(() => {
    setIsTermsDismissed(true);
    const historyState =
      typeof window !== 'undefined' ? (window.history.state as { idx?: unknown } | null) : null;
    const hasPriorHistory =
      typeof historyState?.idx === 'number'
        ? historyState.idx > 0
        : location.key !== 'default' ||
          (typeof window !== 'undefined' && window.history.length > 1);
    if (hasPriorHistory) {
      navigate(-1);
    } else {
      navigate('/app/map', { replace: true });
    }
  }, [location.key, navigate]);

  const fetchSuburbs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        search: searchQuery,
        sort: sortBy,
        dir: sortDir,
        page: String(currentPage),
        pageSize: String(pageSize),
      });
      const response = await fetch(`/api/suburbs?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`Failed to load suburbs: ${response.status}`);
      }
      const data = await response.json();
      setSuburbs(data.suburbs);
      // The API paginates; without total/totalPages the table can only ever
      // show page 1 and the caller cannot tell whether more rows exist.
      setTotalPages(typeof data.totalPages === 'number' ? data.totalPages : 1);
      if (typeof data.total === 'number') setTotal(data.total);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      setSuburbs([]);
    } finally {
      setIsLoading(false);
    }
  }, [searchQuery, sortBy, sortDir, currentPage, pageSize]);

  useEffect(() => {
    if (!isAcknowledged) return;
    fetchSuburbs();
  }, [isAcknowledged, fetchSuburbs]);

  const handleSort = (column: 'medianValueZar' | 'zarPerSqm' | 'propertyCount') => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir('desc');
    }
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    setCurrentPage(1);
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
                <span>Suburb Comparison</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2">
                Suburb Comparison Dashboard
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => navigate('/app/map')}
                className="inline-flex items-center gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-4 py-2 text-sm font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors"
              >
                Map Workspace
              </button>
            </div>
          </div>
        </div>
      </header>

      <div
        role="region"
        aria-label="Suburb Comparison Dashboard"
        className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8"
      >
        <div className="max-w-7xl mx-auto space-y-6">
          {!isAcknowledged && (
            <SuburbTermsOfUseBanner
              isOpen={!isTermsDismissed}
              onAcknowledge={handleAcknowledge}
              onCancel={handleTermsCancel}
            />
          )}
          {isAcknowledged && (
            <>
              <SuburbTable
                suburbs={suburbs}
                isLoading={isLoading}
                error={error}
                sortBy={sortBy}
                sortDir={sortDir}
                onSort={handleSort}
                searchQuery={searchQuery}
                onSearchChange={handleSearchChange}
              />
              {/* Server-side pagination. The table shows one page of the roll;
                  without these controls only the first 20 suburbs were reachable. */}
              {!isLoading && !error && (
                <nav
                  aria-label="Suburb pagination"
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <span className="text-xs text-surface-500">
                    Page {currentPage} of {totalPages}
                    {total != null ? ` · ${total.toLocaleString()} suburbs on record` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-[44px] text-xs"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-[44px] text-xs"
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </nav>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default SuburbIndexPage;
