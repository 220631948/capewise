/**
 * ============================================================
 * FILE: src/pages/app/AreaIndexPage.tsx
 * PURPOSE:
 *   Live Area Directory for exploring Cape Town suburbs and planning areas
 *   backed by the City of Cape Town GV2025 municipal valuation roll
 *   (GET /api/suburbs). Provides debounced search, metric sorting,
 *   server-side pagination, and direct navigation to area profiles and the
 *   map workspace.
 *
 * RESPONSIBILITIES:
 *   - Consume useSuburbDirectory() for shared GET /api/suburbs pagination,
 *     search, sorting, and retryable error handling
 *   - Render live suburb cards with GV2025 median valuation, ZAR/m²,
 *     property count, area profile link (/app/areas/:slug), and map link
 *     (/app/map?allotmentArea=<suburb>)
 *   - Render accessible loading skeletons, empty state, and error retry states
 *
 * ARCHITECTURE ROLE:
 *   Route-level Area Directory page under /app/areas, paired with the
 *   Suburb Valuation Table at /app/suburbs and AreaDetailPage at /app/areas/:areaId.
 *
 * KEY ELEMENTS:
 *   - AreaIndexPage component (named export)
 *   - Search, sort-by, sort-direction, and pagination controls (WCAG 2.2 AA)
 *   - Suburb directory cards with primary profile CTA and secondary map CTA
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useSuburbDirectory
 *   - @/hooks/useRouteMeta
 *   - @/utils/areaSlug (buildAreaDetailPath, buildAreaMapPath)
 *   - @/components/ui (Button, Input, Skeleton, InlineAlert)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: GET /api/suburbs paginated response via useSuburbDirectory()
 *   Output: Interactive suburb directory cards linking to /app/areas/:slug
 *     and /app/map?allotmentArea=<suburb>
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Replaced DEMO placeholder shell, disabled Filters button,
 *     and dummy /app/areas/cbd-precinct link with live CoCT GV2025 suburb
 *     directory backed by useSuburbDirectory().
 *
 * AI AGENT NOTES:
 *   - Uses design tokens from src/index.css exclusively.
 *   - Minimum 44px touch targets on all interactive controls (WCAG 2.2 AA).
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import {
  Map as MapIcon,
  Search,
  ArrowUpDown,
  ArrowUpRight,
  MapPin,
  Table2,
  Building2,
  X,
} from 'lucide-react';
import { Button, Input, Skeleton, InlineAlert } from '@/components/ui';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  useSuburbDirectory,
  type SuburbSortKey,
} from '@/hooks/useSuburbDirectory';
import { buildAreaDetailPath, buildAreaMapPath } from '@/utils/areaSlug';

const SORT_OPTIONS: ReadonlyArray<{ value: SuburbSortKey; label: string }> = [
  { value: 'medianValueZar', label: 'Median Valuation' },
  { value: 'zarPerSqm', label: 'Rate per m²' },
  { value: 'propertyCount', label: 'Property Count' },
  { value: 'suburb', label: 'Area Name (A–Z)' },
];

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

export const AreaIndexPage: React.FC = () => {
  useRouteMeta({ title: 'Area Directory — CapeWise GIS' });

  const {
    suburbs,
    isLoading,
    error,
    total,
    totalPages,
    source,
    searchQuery,
    sortBy,
    sortDir,
    currentPage,
    setSearchQuery,
    setSortBy,
    setSortDir,
    setCurrentPage,
    refetch,
  } = useSuburbDirectory({
    initialSortBy: 'medianValueZar',
    initialSortDir: 'desc',
    pageSize: 18,
  });

  const handleSortFieldChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextSort = e.target.value as SuburbSortKey;
    setSortBy(nextSort);
    setSortDir(nextSort === 'suburb' ? 'asc' : 'desc');
  };

  const handleToggleSortDirection = () => {
    setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
  };

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2">
                <MapIcon className="w-6 h-6 text-primary-600 shrink-0" aria-hidden="true" />
                Area Directory
              </h1>
              <p className="text-surface-600 mt-1 text-sm">
                Browse Cape Town suburbs and area profiles with live CoCT GV2025 valuation roll summaries.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link to="/app/suburbs">
                  <Table2 className="w-4 h-4 mr-2" aria-hidden="true" />
                  Valuation Table
                </Link>
              </Button>
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link to="/app/map">
                  <MapPin className="w-4 h-4 mr-2" aria-hidden="true" />
                  Map Workspace
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div
        role="region"
        aria-label="Area Directory Content"
        className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8"
      >
        <div className="max-w-7xl mx-auto space-y-6">
          {/* Search & Sort Controls */}
          <div className="bg-surface-50 p-4 border border-surface-200 rounded-xl shadow-xs flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 max-w-xl">
              <label htmlFor="area-directory-search" className="sr-only">
                Search suburbs and areas
              </label>
              <Search
                className="w-4 h-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                id="area-directory-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Cape Town suburbs (e.g. Sea Point, Camps Bay, Claremont)..."
                aria-label="Search suburbs and areas"
                className="pl-10 pr-10 min-h-[44px] text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear area search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-900 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="area-directory-sort"
                  className="text-xs font-medium text-surface-600 whitespace-nowrap"
                >
                  Sort by
                </label>
                <select
                  id="area-directory-sort"
                  value={sortBy}
                  onChange={handleSortFieldChange}
                  className="min-h-[44px] rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={handleToggleSortDirection}
                className="min-h-[44px] text-xs"
                aria-label={`Sort direction: ${sortDir === 'asc' ? 'Ascending' : 'Descending'}. Click to toggle.`}
              >
                <ArrowUpDown className="w-4 h-4 mr-1.5" aria-hidden="true" />
                {sortDir === 'asc' ? 'Asc' : 'Desc'}
              </Button>
            </div>
          </div>

          {/* Live Provenance Summary Bar */}
          {!error && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-surface-600">
              <span>
                {isLoading
                  ? 'Loading live CoCT GV2025 suburbs...'
                  : total != null
                    ? `Showing ${suburbs.length} of ${total.toLocaleString('en-ZA')} Cape Town areas`
                    : `${suburbs.length} areas loaded`}
              </span>
              {source && (
                <span className="font-mono text-[11px] text-surface-500">
                  Source: {source}
                </span>
              )}
            </div>
          )}

          {/* Error State */}
          {error && (
            <InlineAlert variant="error" className="rounded-xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="font-semibold text-sm">Unable to load the area directory</p>
                  <p className="text-xs mt-1">{error}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={refetch}
                  className="min-h-[44px] shrink-0"
                >
                  Retry
                </Button>
              </div>
            </InlineAlert>
          )}

          {/* Loading Skeleton Grid */}
          {isLoading && !error && (
            <div
              aria-busy="true"
              aria-label="Loading areas"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
            >
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-surface-200 bg-surface-50 p-5 space-y-4"
                >
                  <Skeleton className="h-5 w-40" />
                  <div className="grid grid-cols-3 gap-3">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <Skeleton className="h-11 flex-1" />
                    <Skeleton className="h-11 w-28" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Empty State */}
          {!isLoading && !error && suburbs.length === 0 && (
            <div className="border border-surface-200 rounded-xl p-12 flex flex-col items-center justify-center text-center bg-surface-50">
              <Building2 className="w-12 h-12 text-surface-300 mb-4" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-surface-900">
                No areas match &ldquo;{searchQuery}&rdquo;
              </h2>
              <p className="text-surface-600 text-sm max-w-md mt-1">
                Try a different Cape Town suburb name or clear your search filter to browse all rated areas.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                {searchQuery && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSearchQuery('')}
                    className="min-h-[44px]"
                  >
                    Clear search
                  </Button>
                )}
                <Button asChild className="min-h-[44px]">
                  <Link to="/app/map">Open Map Workspace</Link>
                </Button>
              </div>
            </div>
          )}

          {/* Live Suburb Cards Grid */}
          {!isLoading && !error && suburbs.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {suburbs.map((item) => {
                const detailPath = buildAreaDetailPath(item.suburb);
                const mapPath = buildAreaMapPath(item.suburb);

                return (
                  <article
                    key={item.suburb}
                    className="rounded-xl border border-surface-200 bg-surface-50 p-5 shadow-xs hover:border-primary-300 transition-colors flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-bold text-surface-900 leading-snug">
                          <Link
                            to={detailPath}
                            className="hover:text-primary-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-sm"
                          >
                            {item.suburb}
                          </Link>
                        </h2>
                        {item.valueChangePct != null && Number.isFinite(item.valueChangePct) && (
                          <span
                            className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-primary-100 text-primary-700 shrink-0"
                            title="GV2025 municipal valuation roll change"
                          >
                            {item.valueChangePct >= 0 ? '+' : ''}
                            {item.valueChangePct.toFixed(1)}%
                          </span>
                        )}
                      </div>

                      <dl className="grid grid-cols-3 gap-3 border-t border-surface-100 pt-3">
                        <div>
                          <dt className="text-[11px] font-medium text-surface-500">
                            Median Value
                          </dt>
                          <dd className="text-sm font-semibold font-mono tabular-nums text-surface-900 mt-0.5">
                            {formatZar(item.medianValueZar)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-surface-500">
                            Rate / m²
                          </dt>
                          <dd className="text-sm font-semibold font-mono tabular-nums text-surface-900 mt-0.5">
                            {item.zarPerSqm != null
                              ? `R ${Math.round(item.zarPerSqm).toLocaleString('en-ZA')}`
                              : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-medium text-surface-500">
                            Properties
                          </dt>
                          <dd className="text-sm font-semibold font-mono tabular-nums text-surface-900 mt-0.5">
                            {item.propertyCount.toLocaleString('en-ZA')}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-surface-100">
                      <Button asChild size="sm" className="flex-1 min-h-[44px]">
                        <Link to={detailPath}>
                          Area Profile
                          <ArrowUpRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
                        </Link>
                      </Button>
                      <Button asChild size="sm" variant="outline" className="min-h-[44px]">
                        <Link
                          to={mapPath}
                          aria-label={`View ${item.suburb} on map`}
                        >
                          <MapPin className="w-4 h-4 mr-1.5" aria-hidden="true" />
                          Map
                        </Link>
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Server-side Pagination */}
          {!isLoading && !error && suburbs.length > 0 && (
            <nav
              aria-label="Area directory pagination"
              className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-surface-200"
            >
              <span className="text-xs text-surface-600">
                Page {currentPage} of {totalPages}
                {total != null ? ` · ${total.toLocaleString('en-ZA')} areas on record` : ''}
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
        </div>
      </div>
    </div>
  );
};
