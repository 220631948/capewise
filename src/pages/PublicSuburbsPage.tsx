/**
 * ============================================================
 * FILE: src/pages/PublicSuburbsPage.tsx
 * PURPOSE:
 *   Public SEO suburb hub route (/suburbs) under PublicLayout.
 *   Exposes the unauthenticated City of Cape Town GV2025 suburb
 *   valuation directory with debounced search, sortable metrics,
 *   server-side pagination across all 659 suburbs, persistent
 *   CoCT Open Data Portal provenance attribution, and guest
 *   conversion links.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/suburbs via useSuburbDirectory without authentication
 *   - Support search, multi-column sorting, and server-side pagination
 *   - Set programmatic title and meta description via useRouteMeta
 *   - Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED teaser provenance labels
 *   - Render honest loading, HTTP 429/502/504 retryable error, and empty states
 *   - Link each suburb to /suburbs/:slug and /app/map?allotmentArea=...
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public page mounted at /suburbs inside PublicLayout.
 *   Does not expose tenant bookmarks, projects, watchlists, or workspace data.
 *
 * KEY ELEMENTS:
 *   - PublicSuburbsPage (named + default export)
 *   - formatPublicSuburbError (HTTP 429/502/504 retryable error mapper)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/hooks/useSuburbDirectory
 *   - @/components/suburb (SuburbTermsOfUseBanner, COCT_OPEN_DATA_TERMS_URL, readSuburbTermsAcknowledged)
 *   - @/components/ui/Table (Table, TableHead, SortableTableHead)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - @/utils/areaSlug (buildPublicSuburbPath, buildAreaMapPath)
 *
 * DATA FLOW:
 *   Input: URL ?search param + user search/sort/page interactions -> GET /api/suburbs
 *   Output: Paginated GV2025 suburb table + links to /suburbs/:slug, /app/map, /sign-up
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created public /suburbs SEO directory hub under PublicLayout.
 *
 * AI AGENT NOTES:
 *   - Keep lazy-loaded in src/App.tsx to protect the eager landing chunk budget.
 *   - Never render <main> here (PublicLayout owns the single main landmark).
 *   - Use .public-editorial semantic tokens only; never raw hex.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Search,
  ChevronUp,
  ChevronDown,
  MapPin,
  ArrowUpRight,
  RefreshCw,
  Building2,
  ShieldCheck,
  Calculator,
  Lock,
} from 'lucide-react';
import {
  SuburbTermsOfUseBanner,
  COCT_OPEN_DATA_TERMS_URL,
  readSuburbTermsAcknowledged,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Table, TableHead, SortableTableHead } from '@/components/ui/Table';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useSuburbDirectory, type SuburbSortKey } from '@/hooks/useSuburbDirectory';
import { buildAreaMapPath, buildPublicSuburbPath } from '@/utils/areaSlug';

const SORTABLE_COLUMNS: ReadonlyArray<{
  key: SuburbSortKey;
  label: string;
}> = [
  { key: 'suburb', label: 'Suburb' },
  { key: 'medianValueZar', label: 'Median Valuation (ZAR)' },
  { key: 'zarPerSqm', label: 'ZAR / m²' },
  { key: 'propertyCount', label: 'Rated Properties' },
  { key: 'valueChangePct', label: 'Roll Change' },
];

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

function formatChangePct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

export function formatPublicSuburbError(errorMessage: string): string {
  if (errorMessage.includes('HTTP 429')) {
    return 'Too many suburb directory requests right now. Please wait a moment and try again.';
  }
  if (errorMessage.includes('HTTP 504')) {
    return 'The City of Cape Town valuation roll timed out before responding. Please try again.';
  }
  if (errorMessage.includes('HTTP 502') || errorMessage.includes('HTTP 503')) {
    return 'The City of Cape Town valuation roll is temporarily unavailable. Please try again.';
  }
  return errorMessage;
}

export const PublicSuburbsPage: React.FC = () => {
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
    refetch,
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

  const suburbCountLabel = total != null ? total.toLocaleString('en-ZA') : '659';

  useRouteMeta({
    title: 'Cape Town Suburb Property Valuations (GV2025) — CapeWise GIS',
    description: `Browse free City of Cape Town GV2025 median municipal valuations, ZAR per square meter, and rated property counts across ${suburbCountLabel} suburbs.`,
  });

  const formattedError = error ? formatPublicSuburbError(error) : null;

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-8">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center rounded hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-fg-primary">Suburbs</span>
        </nav>

        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
              <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              GV2025 Municipal Valuation Directory
            </span>
            {!COCT_COMMERCIAL_CLEARANCE_APPROVED && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-state-info-bg border border-state-info-border text-state-info text-xs font-mono font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Public Open Data Portal Teaser
              </span>
            )}
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary font-display">
                Cape Town Suburb Property Valuations
              </h1>
              <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
                Search, sort, and compare City of Cape Town General Valuation 2025 (GV2025)
                median property valuations, ZAR per square meter, and rated property counts across
                all {suburbCountLabel} suburbs on the public roll.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/app/map"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Explore Live Map</span>
              </Link>
              <Link
                to="/rates"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-border-default bg-elevated hover:bg-muted text-fg-primary text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Rates Calculator</span>
              </Link>
            </div>
          </div>
        </header>

        {!isBannerDismissed && (
          <SuburbTermsOfUseBanner onDismiss={() => setIsBannerDismissed(true)} />
        )}

        <section aria-label="Suburb valuation directory" className="space-y-4">
          <div className="rounded-2xl border border-border-default bg-elevated overflow-hidden shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 border-b border-border-default">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-secondary"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  placeholder="Search Cape Town suburbs (e.g. Sea Point, Camps Bay)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 min-h-[44px] text-sm bg-muted border-border-control text-fg-primary placeholder:text-fg-placeholder"
                  aria-label="Search Cape Town suburbs by name"
                />
              </div>
              <div className="text-xs font-mono text-fg-secondary">
                {isLoading
                  ? 'Loading GV2025 roll...'
                  : total != null
                    ? `${total.toLocaleString('en-ZA')} suburbs matching`
                    : `${suburbs.length.toLocaleString('en-ZA')} suburbs shown`}
              </div>
            </div>

            {isLoading ? (
              <div className="p-4 sm:p-6 space-y-4" role="status" aria-live="polite">
                <div className="flex items-center gap-2 text-sm text-fg-secondary">
                  <span
                    className="animate-spin h-4 w-4 border-2 border-primary-400 border-t-transparent rounded-full"
                    aria-hidden="true"
                  />
                  <span>Loading Cape Town suburb valuation roll...</span>
                </div>
                <Table
                  caption="Loading Cape Town suburb valuations"
                  className="w-full text-left text-sm"
                >
                  <thead>
                    <tr className="border-b border-border-default">
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        Suburb
                      </TableHead>
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        Median Valuation (ZAR)
                      </TableHead>
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        ZAR / m²
                      </TableHead>
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        Rated Properties
                      </TableHead>
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        Roll Change
                      </TableHead>
                      <TableHead className="h-auto py-3 px-4 font-medium text-fg-secondary">
                        Actions
                      </TableHead>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <tr key={idx} className="border-b border-border-default/60 animate-pulse">
                        <td className="py-3.5 px-4">
                          <div className="h-4 bg-muted rounded w-36" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-4 bg-muted rounded w-24" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-4 bg-muted rounded w-20" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-4 bg-muted rounded w-16" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-4 bg-muted rounded w-14" />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="h-8 bg-muted rounded w-24" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            ) : formattedError ? (
              <div
                role="alert"
                className="p-8 text-center space-y-4 bg-state-error-bg border-t border-state-error-border"
              >
                <div className="space-y-1 max-w-lg mx-auto">
                  <h2 className="text-base font-semibold text-state-error">
                    Unable to load suburb valuation data
                  </h2>
                  <p className="text-sm text-fg-secondary">{formattedError}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={refetch}
                  className="min-h-[44px] border-border-control text-fg-primary hover:bg-muted"
                >
                  <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            ) : suburbs.length === 0 ? (
              <div className="p-10 text-center space-y-4">
                <div className="space-y-1 max-w-md mx-auto">
                  <h2 className="text-base font-semibold text-fg-primary">
                    No suburbs match &ldquo;{searchQuery}&rdquo;
                  </h2>
                  <p className="text-sm text-fg-secondary">
                    Check the spelling or clear your search filter to browse all Cape Town
                    suburbs on the GV2025 valuation roll.
                  </p>
                </div>
                {searchQuery && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSearchQuery('')}
                    className="min-h-[44px] border-border-control text-fg-primary hover:bg-muted"
                  >
                    Clear search
                  </Button>
                )}
              </div>
            ) : (
              <Table
                caption="Cape Town GV2025 suburb property valuation directory"
                className="w-full text-left text-sm"
              >
                <thead className="bg-muted/70">
                  <tr className="border-b border-border-default">
                    {SORTABLE_COLUMNS.map((col) => (
                      <SortableTableHead
                        key={col.key}
                        sortDirection={
                          sortBy === col.key
                            ? sortDir === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => toggleSort(col.key)}
                        className="h-auto py-3 px-4 font-semibold text-fg-secondary whitespace-nowrap"
                        buttonClassName="text-fg-secondary hover:text-primary-400 normal-case tracking-normal"
                      >
                        <span>{col.label}</span>
                        {sortBy === col.key &&
                          (sortDir === 'asc' ? (
                            <ChevronUp className="h-4 w-4 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-primary-400" aria-hidden="true" />
                          ))}
                      </SortableTableHead>
                    ))}
                    <TableHead className="h-auto py-3 px-4 font-semibold text-fg-secondary whitespace-nowrap">
                      Actions
                    </TableHead>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {suburbs.map((suburb) => {
                    const detailHref = buildPublicSuburbPath(suburb.suburb);
                    const mapHref = buildAreaMapPath(suburb.suburb);
                    return (
                      <tr key={suburb.suburb} className="hover:bg-muted/40 transition-colors">
                        <td className="py-2 px-4 font-medium text-fg-primary">
                          <Link
                            to={detailHref}
                            className="inline-flex items-center gap-1.5 min-h-[44px] py-2 font-semibold text-primary-400 hover:text-primary-300 hover:underline rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                          >
                            <span>{suburb.suburb}</span>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          </Link>
                        </td>
                        <td className="py-3 px-4 tabular-nums font-mono text-fg-primary whitespace-nowrap">
                          {formatZar(suburb.medianValueZar)}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary whitespace-nowrap">
                          {suburb.zarPerSqm != null ? `${formatZar(suburb.zarPerSqm)}/m²` : '—'}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary whitespace-nowrap">
                          {suburb.propertyCount.toLocaleString('en-ZA')}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-mono text-fg-secondary whitespace-nowrap">
                          {formatChangePct(suburb.valueChangePct)}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <Link
                            to={mapHref}
                            aria-label={`View ${suburb.suburb} on live map`}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-border-default bg-muted/60 text-xs font-semibold text-fg-primary hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                          >
                            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>View on map</span>
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </div>

          {!isLoading && !formattedError && suburbs.length > 0 && (
            <nav
              aria-label="Suburb pagination"
              className="flex flex-wrap items-center justify-between gap-3 pt-1"
            >
              <span className="text-xs font-mono text-fg-secondary">
                Page {currentPage} of {totalPages}
                {total != null ? ` · ${total.toLocaleString('en-ZA')} suburbs on record` : ''}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] px-4 text-xs border-border-control text-fg-primary hover:bg-muted"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] px-4 text-xs border-border-control text-fg-primary hover:bg-muted"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </section>

        <section
          aria-label="Workspace and dossier options"
          className="rounded-2xl border border-border-default bg-elevated p-6 flex flex-col md:flex-row md:items-center justify-between gap-6"
        >
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Workspace Analytics &amp; Exports</span>
            </div>
            <h2 className="text-lg font-bold text-fg-primary font-display">
              Need full multi-tab area analysis, project linking, or CSV &amp; PDF exports?
            </h2>
            <p className="text-sm text-fg-secondary leading-relaxed">
              Public suburb pages provide City of Cape Town Open Data Portal GV2025 teasers.
              Create an analyst workspace for multi-parcel comparison, saved projects, and
              gated export workflows.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/sign-up?next=/app/suburbs"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Unlock Pro CSV/PDF exports</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <footer
          aria-label="Data provenance attribution"
          className="border-t border-border-default pt-4 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            Source: City of Cape Town Open Data Portal (GV2025 roll), provided &ldquo;as-is&rdquo;
            as a public teaser. Enterprise redistribution remains gated.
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
      </div>
    </div>
  );
};

export default PublicSuburbsPage;
