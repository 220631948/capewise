/**
 * ============================================================
 * FILE: src/pages/PublicSuburbDirectoryPage.tsx
 * PURPOSE:
 *   Public, indexable Cape Town suburb valuation directory mounted at /suburbs
 *   inside PublicLayout. Backs organic suburb discovery with live City of Cape
 *   Town GV2025 valuation roll data from GET /api/suburbs without hydrating
 *   Firebase Auth or workspace providers.
 *
 * RESPONSIBILITIES:
 *   - Fetch paginated, searchable, sortable suburb stats via useSuburbDirectory
 *   - Render SuburbTable linking each suburb directly to /suburbs/:suburbSlug
 *   - Render inline dismissible CoCT terms-of-use notice and attribution footer
 *   - Publish unique route title, meta description, and canonical link
 *
 * ARCHITECTURE ROLE:
 *   Read-only public SEO directory page under PublicLayout (/suburbs).
 *   Kept strictly free of auth, Firestore, bookmarks, projects, and compare state.
 *
 * KEY ELEMENTS:
 *   - PublicSuburbDirectoryPage (named & default export)
 *   - buildPublicSuburbPath helper
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - @/components/suburb (SuburbTable, SuburbTermsOfUseBanner, COCT_OPEN_DATA_TERMS_URL, readSuburbTermsAcknowledged)
 *   - @/components/ui/Button
 *   - @/hooks/useSuburbDirectory
 *   - @/hooks/useRouteMeta
 *   - @/utils/areaSlug (toAreaSlug)
 *
 * DATA FLOW:
 *   Input: GET /api/suburbs?search&sort&dir&page&pageSize and optional ?search= URL param
 *   Output: Indexable suburb valuation directory with links to /suburbs/:suburbSlug, /app/map, and /rates
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for public SEO suburb directory route (/suburbs).
 *
 * AI AGENT NOTES:
 *   - Do not import useAuth, useBookmarks, useProjects, CompareContext, or Firestore here.
 *   - Use semantic design tokens from src/index.css only; surface-950 is scoped to .public-editorial.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, ChevronRight, Map as MapIcon } from 'lucide-react';
import {
  COCT_OPEN_DATA_TERMS_URL,
  SuburbTable,
  SuburbTermsOfUseBanner,
  readSuburbTermsAcknowledged,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useSuburbDirectory } from '@/hooks/useSuburbDirectory';
import type { SuburbListItem } from '@/types/suburb';
import { toAreaSlug } from '@/utils/areaSlug';

export function buildPublicSuburbPath(suburb: Pick<SuburbListItem, 'suburb'>): string {
  const slug = toAreaSlug(suburb.suburb);
  return slug ? `/suburbs/${slug}` : '/suburbs';
}

export const PublicSuburbDirectoryPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Suburb Property Valuations (GV2025) — CapeWise GIS',
    description:
      'Compare City of Cape Town GV2025 median municipal valuations, price per square metre, and rated property counts across Cape Town suburbs.',
    canonicalPath: '/suburbs',
  });

  const [searchParams] = useSearchParams();
  const initialSearchParam = searchParams.get('search')?.trim() ?? '';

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
    initialSearch: initialSearchParam,
    initialSortBy: 'medianValueZar',
    initialSortDir: 'desc',
    pageSize: 20,
  });

  useEffect(() => {
    const param = searchParams.get('search')?.trim() ?? '';
    if (param) {
      setSearchQuery(param);
    }
  }, [searchParams, setSearchQuery]);

  const tableSortBy: 'medianValueZar' | 'zarPerSqm' | 'propertyCount' =
    sortBy === 'zarPerSqm' || sortBy === 'propertyCount' ? sortBy : 'medianValueZar';

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-surface-300"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
          <span className="text-surface-200">Suburbs</span>
        </nav>

        <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between border-b border-surface-800 pb-6">
          <div className="space-y-3 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-surface-700 bg-surface-900 px-3 py-1 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
              City of Cape Town GV2025 Valuation Roll
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
              Cape Town Suburb Property Valuations
            </h1>
            <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
              Browse median municipal property values, land rates per square metre, and rated
              property counts sourced directly from the City of Cape Town Open Data Portal. Select
              any suburb for a full valuation profile or open it on the live cadastral map.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              Open Live Map
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-900 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Calculator className="h-4 w-4" aria-hidden="true" />
              Rates Calculator
            </Link>
          </div>
        </header>

        <section aria-label="Cape Town suburb valuation directory" className="space-y-6">
          {!isBannerDismissed && (
            <SuburbTermsOfUseBanner onDismiss={() => setIsBannerDismissed(true)} />
          )}

          <SuburbTable
            suburbs={suburbs}
            isLoading={isLoading}
            error={error}
            sortBy={tableSortBy}
            sortDir={sortDir}
            onSort={(column) => toggleSort(column)}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            buildSuburbHref={buildPublicSuburbPath}
          />

          {!isLoading && !error && (
            <nav
              aria-label="Suburb directory pagination"
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <span className="text-xs text-surface-300">
                Page {currentPage} of {totalPages}
                {total != null ? ` · ${total.toLocaleString('en-ZA')} suburbs on record` : ''}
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
            className="border-t border-surface-800 pt-4 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              Source: City of Cape Town Open Data Portal (GV2025 roll), provided &ldquo;as-is&rdquo;
              for advisory screening.
            </span>
            <a
              href={COCT_OPEN_DATA_TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center text-primary-400 underline hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded"
            >
              City of Cape Town Open Data Terms of Use
            </a>
          </footer>
        </section>
      </div>
    </div>
  );
};

export default PublicSuburbDirectoryPage;
