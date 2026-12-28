/**
 * ============================================================
 * FILE: src/hooks/useSuburbDirectory.ts
 * PURPOSE:
 *   Shared data-fetching hook for GET /api/suburbs consumed by both
 *   AreaIndexPage (/app/areas) and SuburbIndexPage (/app/suburbs).
 *   Centralizes debounced search, sorting, server-side pagination,
 *   request cancellation, and retryable error handling.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/suburbs with search, sort, dir, page, and pageSize params
 *   - Debounce search input (>= 300ms) while keeping controlled input responsive
 *   - Cancel stale in-flight requests via AbortController
 *   - Expose sort, search, pagination, and refetch controls
 *
 * ARCHITECTURE ROLE:
 *   Shared data-access hook eliminating duplicate fetch/pagination/error logic
 *   between AreaIndexPage and SuburbIndexPage.
 *
 * KEY ELEMENTS:
 *   - SuburbSortKey, SuburbSortDir, UseSuburbDirectoryOptions, UseSuburbDirectoryResult
 *   - useSuburbDirectory hook
 *
 * DEPENDENCIES:
 *   - react
 *   - @/types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: initialSearch, initialSortBy, initialSortDir, pageSize, debounceMs
 *   Output: paginated SuburbListItem[], total, totalPages, source, loading/error state, handlers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added `initialPage`, separated `isInitialLoading` from `isFetching`
 *     (keeping `isLoading` backwards compatible), exposed `debouncedSearch` and
 *     `syncFromUrl` for bidirectional URL query synchronization, and preserved
 *     previous rows during background refetches.
 *   - 2026-12-25: Initial creation to unify GET /api/suburbs fetching across
 *     AreaIndexPage and SuburbIndexPage.
 *
 * AI AGENT NOTES:
 *   - Search debounce defaults to 300ms per AGENTS.md map/UI input discipline.
 *   - Changing searchQuery or sort resets currentPage to 1.
 * ============================================================
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import type { SuburbListItem } from '@/types/suburb';

export type SuburbSortKey =
  | 'suburb'
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'propertyCount'
  | 'valueChangePct';

export type SuburbSortDir = 'asc' | 'desc';

export interface SuburbDirectoryUrlState {
  search: string;
  sortBy: SuburbSortKey;
  sortDir: SuburbSortDir;
  page: number;
}

export interface UseSuburbDirectoryOptions {
  initialSearch?: string;
  initialSortBy?: SuburbSortKey;
  initialSortDir?: SuburbSortDir;
  initialPage?: number;
  pageSize?: number;
  debounceMs?: number;
  enabled?: boolean;
}

export interface UseSuburbDirectoryResult {
  suburbs: SuburbListItem[];
  isLoading: boolean;
  isInitialLoading: boolean;
  isFetching: boolean;
  error: string | null;
  total: number | null;
  totalPages: number;
  source: string | null;
  lastUpdated: string | null;
  searchQuery: string;
  debouncedSearch: string;
  sortBy: SuburbSortKey;
  sortDir: SuburbSortDir;
  currentPage: number;
  pageSize: number;
  setSearchQuery: (query: string) => void;
  setSortBy: (column: SuburbSortKey) => void;
  setSortDir: (dir: SuburbSortDir) => void;
  toggleSort: (column: SuburbSortKey) => void;
  setCurrentPage: React.Dispatch<React.SetStateAction<number>>;
  syncFromUrl: (next: SuburbDirectoryUrlState) => void;
  refetch: () => void;
}

function normalizePageNumber(page?: number): number {
  if (typeof page !== 'number' || !Number.isFinite(page) || page < 1) {
    return 1;
  }
  return Math.floor(page);
}

export function useSuburbDirectory(
  options: UseSuburbDirectoryOptions = {},
): UseSuburbDirectoryResult {
  const {
    initialSearch = '',
    initialSortBy = 'medianValueZar',
    initialSortDir = 'desc',
    initialPage = 1,
    pageSize = 20,
    debounceMs = 300,
    enabled = true,
  } = options;

  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [isFetching, setIsFetching] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [source, setSource] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const [searchQuery, setSearchQueryState] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [sortBy, setSortByState] = useState<SuburbSortKey>(initialSortBy);
  const [sortDir, setSortDirState] = useState<SuburbSortDir>(initialSortDir);
  const [currentPage, setCurrentPage] = useState(() => normalizePageNumber(initialPage));
  const [reloadNonce, setReloadNonce] = useState(0);

  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [searchQuery, debounceMs]);

  useEffect(() => {
    if (!enabled) {
      setIsFetching(false);
      return;
    }

    const controller = new AbortController();

    const fetchSuburbs = async () => {
      setIsFetching(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          search: debouncedSearch.trim(),
          sort: sortBy,
          dir: sortDir,
          page: String(currentPage),
          pageSize: String(pageSize),
        });
        const response = await fetch(`/api/suburbs?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Failed to load suburbs (HTTP ${response.status})`);
        }
        const data = await response.json();
        if (controller.signal.aborted) return;

        setSuburbs(Array.isArray(data?.suburbs) ? data.suburbs : []);
        setTotalPages(typeof data?.totalPages === 'number' ? Math.max(1, data.totalPages) : 1);
        setTotal(typeof data?.total === 'number' ? data.total : null);
        setSource(typeof data?.source === 'string' ? data.source : null);
        setLastUpdated(typeof data?.lastUpdated === 'string' ? data.lastUpdated : null);
        setHasLoadedOnce(true);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : 'Unable to load suburb valuation roll.';
        setError(message);
      } finally {
        if (!controller.signal.aborted) {
          setIsFetching(false);
        }
      }
    };

    void fetchSuburbs();
    return () => {
      controller.abort();
    };
  }, [enabled, debouncedSearch, sortBy, sortDir, currentPage, pageSize, reloadNonce]);

  const setSearchQuery = useCallback((query: string) => {
    setSearchQueryState(query);
    setCurrentPage(1);
  }, []);

  const setSortBy = useCallback((column: SuburbSortKey) => {
    setSortByState(column);
    setCurrentPage(1);
  }, []);

  const setSortDir = useCallback((dir: SuburbSortDir) => {
    setSortDirState(dir);
    setCurrentPage(1);
  }, []);

  const toggleSort = useCallback((column: SuburbSortKey) => {
    setSortByState((prevSort) => {
      if (prevSort === column) {
        setSortDirState((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'));
        return prevSort;
      }
      setSortDirState(column === 'suburb' ? 'asc' : 'desc');
      return column;
    });
    setCurrentPage(1);
  }, []);

  const syncFromUrl = useCallback((next: SuburbDirectoryUrlState) => {
    setSearchQueryState(next.search);
    setDebouncedSearch(next.search);
    setSortByState(next.sortBy);
    setSortDirState(next.sortDir);
    setCurrentPage(normalizePageNumber(next.page));
  }, []);

  const refetch = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const isInitialLoading = enabled && isFetching && !hasLoadedOnce;

  return {
    suburbs,
    isLoading: isFetching,
    isInitialLoading,
    isFetching,
    error,
    total,
    totalPages,
    source,
    lastUpdated,
    searchQuery,
    debouncedSearch,
    sortBy,
    sortDir,
    currentPage,
    pageSize,
    setSearchQuery,
    setSortBy,
    setSortDir,
    toggleSort,
    setCurrentPage,
    syncFromUrl,
    refetch,
  };
}
