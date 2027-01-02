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
 *   - 2026-12-31: Split /app/suburbs into top-level Suburb Directory (default)
 *     and Stress & Radar tabs synced with ?view=directory|intelligence, deferred
 *     mounting/fetching SuburbStressAndRadarPanel until selected, and wired
 *     searchQuery + onClearSearch into the intelligence tab.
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
 *   - Public guest-accessible route: registered with guard: 'public' in
 *     src/config/appRouteTable.ts and src/config/routeManifest.ts. The
 *     terms-of-use banner is a non-blocking data-provenance notice, not auth.
 *   - Server-side pagination/search/sort via GET /api/suburbs query params.
 *   - Design tokens from src/index.css only.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  SuburbTable,
  SuburbTermsOfUseBanner,
  COCT_OPEN_DATA_TERMS_URL,
  readSuburbTermsAcknowledged,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useSuburbDirectory } from '@/hooks/useSuburbDirectory';
import { SuburbStressAndRadarPanel } from '@/components/suburb/SuburbStressAndRadarPanel';

export type SuburbIndexView = 'directory' | 'intelligence';

function parseSuburbIndexView(raw: string | null, tabParam?: string | null): SuburbIndexView {
  if (raw === 'intelligence') return 'intelligence';
  if (raw === 'directory') return 'directory';
  if (tabParam?.trim().toLowerCase() === 'radar') return 'intelligence';
  return 'directory';
}

export const SuburbIndexPage: React.FC = () => {
  useRouteMeta({ title: 'Suburb Valuation Table — CapeWise GIS' });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSearchParam = searchParams.get('search')?.trim() ?? '';
  const activeView: SuburbIndexView = parseSuburbIndexView(
    searchParams.get('view'),
    searchParams.get('tab'),
  );

  const [hasVisitedDirectory, setHasVisitedDirectory] = useState<boolean>(
    () => activeView === 'directory',
  );

  useEffect(() => {
    if (activeView === 'directory' && !hasVisitedDirectory) {
      setHasVisitedDirectory(true);
    }
  }, [activeView, hasVisitedDirectory]);

  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() =>
    readSuburbTermsAcknowledged(),
  );

  const {
    suburbs,
    isLoading,
    error,
    total,
    totalPages,
    searchQuery,
    sortBy,
    sortDir,
    currentPage,
    setSearchQuery,
    toggleSort,
    setCurrentPage,
  } = useSuburbDirectory({
    initialSearch: urlSearchParam,
    initialSortBy: 'medianValueZar',
    initialSortDir: 'desc',
    pageSize: 20,
    enabled: hasVisitedDirectory,
  });

  useEffect(() => {
    if (urlSearchParam) {
      setSearchQuery(urlSearchParam);
    }
  }, [urlSearchParam, setSearchQuery]);

  const handleViewChange = useCallback(
    (nextValue: string) => {
      const nextView: SuburbIndexView = parseSuburbIndexView(nextValue);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('view', nextView);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
    if (searchParams.has('search')) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('search');
          return next;
        },
        { replace: true },
      );
    }
  }, [searchParams, setSearchParams, setSearchQuery]);

  const handleDismissBanner = () => {
    setIsBannerDismissed(true);
  };

  const tableSortBy: 'medianValueZar' | 'zarPerSqm' | 'propertyCount' =
    sortBy === 'zarPerSqm' || sortBy === 'propertyCount' ? sortBy : 'medianValueZar';

  const handleSort = (column: 'medianValueZar' | 'zarPerSqm' | 'propertyCount') => {
    toggleSort(column);
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
  };

  return (
    <Tabs
      value={activeView}
      onValueChange={handleViewChange}
      className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50"
    >
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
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
                className="min-h-[44px]"
              >
                Map Workspace
              </Button>
            </div>
          </div>

          <TabsList
            variant="underline"
            aria-label="Suburb workspace views"
            className="gap-6 border-b-0 border-t border-surface-200 mt-4"
          >
            <TabsTrigger
              value="directory"
              variant="underline"
              className="px-1 py-3 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Suburb Directory
            </TabsTrigger>
            <TabsTrigger
              value="intelligence"
              variant="underline"
              className="px-1 py-3 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Stress &amp; Radar
            </TabsTrigger>
          </TabsList>
        </div>
      </header>

      <div role="region" aria-label="Suburb Comparison Dashboard" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {!isBannerDismissed && (
            <SuburbTermsOfUseBanner onDismiss={handleDismissBanner} />
          )}

          <TabsContent value="directory" className="mt-0 space-y-6">
            <SuburbTable
              suburbs={suburbs}
              isLoading={isLoading}
              error={error}
              sortBy={tableSortBy}
              sortDir={sortDir}
              onSort={handleSort}
              searchQuery={searchQuery}
              onSearchChange={handleSearchChange}
            />
            {/* Server-side pagination. The table shows one page of the roll;
                without these controls only the first 20 suburbs were reachable. */}
            {!isLoading && !error && (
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
            <footer
              aria-label="Data provenance attribution"
              className="border-t border-surface-200 dark:border-surface-800 pt-3 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-2"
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
          </TabsContent>

          <TabsContent value="intelligence" className="mt-0 space-y-6">
            {activeView === 'intelligence' && (
              <SuburbStressAndRadarPanel
                searchQuery={searchQuery}
                onClearSearch={handleClearSearch}
              />
            )}
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
};

export default SuburbIndexPage;