/**
 * ============================================================
 * FILE: src/pages/app/SuburbIndexPage.tsx
 * PURPOSE:
 *   Suburb comparison dashboard, served at both /suburbs (public)
 *   and /app/suburbs (authenticated workspace).
 *
 * RESPONSIBILITIES:
 *   - Fetch GET /api/suburbs with debounced search, sort and pagination
 *   - Gate first visit behind the data-provenance terms modal
 *   - Surface data freshness (`lastUpdated`) and cached-snapshot state
 *   - Render SuburbTable
 *
 * ARCHITECTURE ROLE:
 *   Route-level page shared by PublicLayout and AppLayout. Layout-specific
 *   chrome (breadcrumb, workspace link) is derived from the pathname so the
 *   same page serves both audiences without duplication.
 *
 * KEY ELEMENTS:
 *   - SuburbIndexPage
 *   - 300 ms search debounce (design doc §6)
 *   - AbortController per request to drop superseded responses
 *
 * DEPENDENCIES:
 *   - react, react-router (useLocation, useNavigate)
 *   - @/components/suburb (SuburbTable, SuburbTermsOfUseBanner)
 *   - @/types/suburb
 *
 * DATA FLOW:
 *   Input: SuburbListResponse from /api/suburbs
 *   Output: Rendered dashboard
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Server-side search/sort/pagination, layout-aware chrome,
 *     provenance gating only on the terms modal, freshness badge.
 *
 * AI AGENT NOTES:
 *   - Public page: never require auth or redirect to sign-in.
 *   - Do not debounce anything except search (AGENTS.md interaction rule).
 *   - Fold all 10 core UI states: loading skeletons, empty, error+retry,
 *     offline (browser fetch failure), stale snapshot, partial data.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Map as MapIcon } from 'lucide-react';
import type { SuburbListItem, SuburbListResponse } from '@/types/suburb';
import { SuburbTable, SuburbTermsOfUseBanner } from '@/components/suburb';
import type { SuburbSortField } from '@/components/suburb';

const TERMS_KEY = 'suburb-terms-acknowledged';
const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

function readAcknowledged(): boolean {
  try {
    const raw = localStorage.getItem(TERMS_KEY);
    if (!raw) return false;
    return JSON.parse(raw)?.acknowledged === true;
  } catch {
    return false;
  }
}

export const SuburbIndexPage: React.FC = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isWorkspace = pathname.startsWith('/app');

  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sort, setSort] = useState<{ field: SuburbSortField; dir: 'asc' | 'desc' }>({
    field: 'medianValueZar',
    dir: 'desc',
  });
  const { field: sortBy, dir: sortDir } = sort;
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [hasAcknowledged, setHasAcknowledged] = useState(readAcknowledged);
  const [reloadToken, setReloadToken] = useState(0);
  const [modalOpen, setModalOpen] = useState(!hasAcknowledged);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!hasAcknowledged) return;
    const requestId = ++requestIdRef.current;
    const controller = new AbortController();

    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          sort: sortBy,
          dir: sortDir,
          page: String(page),
          pageSize: String(PAGE_SIZE),
        });
        if (search) params.set('search', search);

        const response = await fetch(`/api/suburbs?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(
            response.status === 504
              ? 'The City of Cape Town data source timed out.'
              : response.status === 502
                ? 'The City of Cape Town data source is unavailable right now.'
                : `Failed to load suburbs (${response.status}).`
          );
        }
        const payload = (await response.json()) as SuburbListResponse;
        if (requestId !== requestIdRef.current) return;
        setSuburbs(payload.suburbs ?? []);
        setTotal(payload.total ?? 0);
        setTotalPages(payload.totalPages ?? 1);
        // Synchronize local page with the page the API actually served: if the
        // suburb count fell while the user was on a later page, the API clamps
        // and returns the last available page. Reflect that so the pager stays
        // consistent with the rendered rows.
        setPage(payload.page ?? 1);
        setLastUpdated(payload.lastUpdated ?? null);
        setIsStale(Boolean(payload.stale));
      } catch (err) {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        setSuburbs([]);
        setError(
          err instanceof Error
            ? err.name === 'TypeError'
              ? 'You appear to be offline. Check your connection and retry.'
              : err.message
            : 'Unknown error'
        );
      } finally {
        if (requestId === requestIdRef.current) setIsLoading(false);
      }
    };

    void load();
    return () => controller.abort();
  }, [hasAcknowledged, search, sort, page, reloadToken]);

  const handleSort = useCallback((column: SuburbSortField) => {
    setPage(1);
    setSort((current) => {
      if (current.field === column) {
        return { field: column, dir: current.dir === 'asc' ? 'desc' : 'asc' };
      }
      return { field: column, dir: column === 'suburb' ? 'asc' : 'desc' };
    });
  }, []);

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
  }, []);

  const handleAcknowledge = useCallback(() => {
    setHasAcknowledged(true);
    setModalOpen(false);
  }, []);
  const handleRetry = useCallback(() => setReloadToken((n) => n + 1), []);

  const breadcrumb = useMemo(
    () => (isWorkspace ? ['App', 'Suburb comparison'] : ['Home', 'Suburb comparison']),
    [isWorkspace]
  );

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50 dark:bg-surface-950">
      <header className="border-b border-surface-200 dark:border-surface-800 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <nav aria-label="Breadcrumb" className="flex items-center text-sm text-surface-500 mb-1">
                <span>{breadcrumb[0]}</span>
                <span className="mx-2 text-surface-300 dark:text-surface-700" aria-hidden="true">
                  /
                </span>
                <span aria-current="page">{breadcrumb[1]}</span>
              </nav>
              <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 tracking-tight">
                Suburb comparison
              </h1>
              <p className="mt-1 text-sm text-surface-600 dark:text-surface-400 max-w-2xl">
                Compare City of Cape Town suburbs by median municipal valuation, indicative
                value density and property count from the GV2022 valuation roll.
              </p>
            </div>
            {isWorkspace && (
              <button
                type="button"
                onClick={() => navigate('/app/map?layer=suburbs')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-4 py-2 text-sm font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <MapIcon className="h-4 w-4" aria-hidden="true" />
                Open suburb map
              </button>
            )}
          </div>
        </div>
      </header>

      <div
        role="region"
        aria-label="Suburb comparison dashboard"
        className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8"
      >
        <div className="max-w-7xl mx-auto space-y-6">
          <SuburbTable
            suburbs={suburbs}
            isLoading={isLoading}
            error={error}
            sortBy={sortBy}
            sortDir={sortDir}
            onSort={handleSort}
            searchQuery={searchInput}
            onSearchChange={handleSearchChange}
            total={total}
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
            lastUpdated={lastUpdated}
            isStale={isStale}
            onRetry={handleRetry}
          />

          <p className="text-xs text-surface-500 dark:text-surface-400">
            Source: City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025
            (GV2022). Value density is an indicative ratio of medians, not a per-parcel rate.
            CapeWise is not the custodian of this data.
          </p>
        </div>
      </div>

      <SuburbTermsOfUseBanner
        isOpen={modalOpen}
        onAcknowledge={handleAcknowledge}
        onClose={() => navigate(isWorkspace ? '/app/map' : '/')}
      />
    </div>
  );
};

export default SuburbIndexPage;
