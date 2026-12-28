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

import { apiFetch } from '@/lib/apiClient';
export type SuburbSortKey =
  | 'suburb'
  | 'medianValueZar'
  | 'zarPerSqm'
  | 'propertyCount'
  | 'valueChangePct';

export type SuburbSortDir = 'asc' | 'desc';

export interface UseSuburbDirectoryOptions {
  initialSearch?: string;
  initialSortBy?: SuburbSortKey;
  initialSortDir?: SuburbSortDir;
  pageSize?: number;
  debounceMs?: number;
  enabled?: boolean;
}

export interface UseSuburbDirectoryResult {
  suburbs: SuburbListItem[];
  isLoading: boolean;
  error: string | null;
  total: number | null;
  totalPages: number;
  source: string | null;
  lastUpdated: string | null;
  searchQuery: string;
  sortBy: SuburbSortKey;
  sortDir: SuburbSortDir;
  currentPage: number;
  pageSize: number;
  setSearchQuery: (query: string) => void;
  setSortBy: (column: SuburbSortKey) => void;
  setSortDir: (dir: SuburbSortDir) => void;
  toggleSort: (column: SuburbSortKey) => void;
  setCurrentPage: React.Dispatch<React.SetStateAction<number>>;
  refetch: () => void;
}

export function useSuburbDirectory(
  options: UseSuburbDirectoryOptions = {},
): UseSuburbDirectoryResult {
  const {
    initialSearch = '',
    initialSortBy = 'medianValueZar',
    initialSortDir = 'desc',
    pageSize = 20,
    debounceMs = 300,
    enabled = true,
  } = options;

  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [source, setSource] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const [searchQuery, setSearchQueryState] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [sortBy, setSortByState] = useState<SuburbSortKey>(initialSortBy);
  const [sortDir, setSortDirState] = useState<SuburbSortDir>(initialSortDir);
  const [currentPage, setCurrentPage] = useState(1);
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
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();

    const fetchSuburbs = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          search: debouncedSearch.trim(),
          sort: sortBy,
          dir: sortDir,
          page: String(currentPage),
          pageSize: String(pageSize),
        });
        const response = await apiFetch(`/api/suburbs?${params.toString()}`, {
          signal: controller.signal,
          silentAuthProbe: true,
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
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : 'Unable to load suburb valuation roll.';
        setError(message);
        setSuburbs([]);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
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

  const refetch = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return {
    suburbs,
    isLoading,
    error,
    total,
    totalPages,
    source,
    lastUpdated,
    searchQuery,
    sortBy,
    sortDir,
    currentPage,
    pageSize,
    setSearchQuery,
    setSortBy,
    setSortDir,
    toggleSort,
    setCurrentPage,
    refetch,
  };
}
