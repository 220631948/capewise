/**
 * ============================================================
 * FILE: src/pages/PublicSuburbProfilePage.tsx
 * PURPOSE:
 *   Public, indexable suburb valuation profile page mounted at
 *   /suburbs/:suburbSlug inside PublicLayout. Displays live City of Cape Town
 *   GV2025 median valuation, price per square metre, rated property count,
 *   valuation roll change, and provenance disclosures without hydrating
 *   Firebase Auth or workspace providers.
 *
 * RESPONSIBILITIES:
 *   - Resolve :suburbSlug against public GET /api/suburbs via fetchSuburbForAreaId
 *   - Handle loading, retryable HTTP/network error, not-found, and success states
 *   - Publish dynamic route title, meta description, and canonical link via useRouteMeta
 *   - Provide direct CTAs to /app/map?allotmentArea=..., /rates, and signed-in /app/areas/:slug
 *
 * ARCHITECTURE ROLE:
 *   Read-only public SEO suburb profile under PublicLayout (/suburbs/:suburbSlug).
 *   Zero Firestore, useAuth, useBookmarks, useProjects, or CompareContext dependencies.
 *
 * KEY ELEMENTS:
 *   - PublicSuburbProfilePage (named & default export)
 *   - PublicSuburbProfilePageProps (optional fetchSuburb override for unit tests)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useParams)
 *   - lucide-react
 *   - @/components/ui (Button, Skeleton)
 *   - @/components/ui/InlineAlert
 *   - @/components/suburb (COCT_OPEN_DATA_TERMS_URL)
 *   - @/hooks/useRouteMeta
 *   - @/utils/areaSlug (normalizeAreaSlug, toAreaSlug)
 *   - @/utils/suburbLookup (fetchSuburbForAreaId)
 *
 * DATA FLOW:
 *   Input: :suburbSlug route parameter -> GET /api/suburbs
 *   Output: Public suburb valuation profile with links to live map, rates model, and workspace
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for public SEO suburb profile route (/suburbs/:suburbSlug).
 *
 * AI AGENT NOTES:
 *   - Never import useAuth, useBookmarks, useProjects, CompareContext, or Firestore here.
 *   - Keep user-facing copy factual and free of internal governance markers.
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  ArrowRight,
  Building2,
  Calculator,
  ChevronRight,
  ExternalLink,
  Lock,
  MapPin,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { Button, Skeleton } from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { COCT_OPEN_DATA_TERMS_URL } from '@/components/suburb';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import type { SuburbListItem } from '@/types/suburb';
import { normalizeAreaSlug, toAreaSlug } from '@/utils/areaSlug';
import { fetchSuburbForAreaId } from '@/utils/suburbLookup';

export interface PublicSuburbProfilePageProps {
  /** Optional lookup override for isolated unit testing. */
  fetchSuburb?: typeof fetchSuburbForAreaId;
}

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

export const PublicSuburbProfilePage: React.FC<PublicSuburbProfilePageProps> = ({
  fetchSuburb = fetchSuburbForAreaId,
}) => {
  const { suburbSlug } = useParams<{ suburbSlug: string }>();
  const normalizedName = suburbSlug ? normalizeAreaSlug(suburbSlug) : '';
  const formattedFallbackName = normalizedName
    ? normalizedName.replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Cape Town Suburb';

  const [matchedSuburb, setMatchedSuburb] = useState<SuburbListItem | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(suburbSlug));
  const [fetchNonce, setFetchNonce] = useState(0);

  const displayName = matchedSuburb?.suburb || formattedFallbackName;
  const canonicalSlug = toAreaSlug(matchedSuburb?.suburb || normalizedName || suburbSlug || '');
  const canonicalPath = canonicalSlug ? `/suburbs/${canonicalSlug}` : '/suburbs';

  useRouteMeta({
    title: `${displayName}, Cape Town — Property Valuations & Rates (GV2025) — CapeWise GIS`,
    description: matchedSuburb
      ? `Live City of Cape Town GV2025 valuation profile for ${matchedSuburb.suburb}: median value ${formatZar(matchedSuburb.medianValueZar)}, ${matchedSuburb.propertyCount.toLocaleString('en-ZA')} rated properties, plus live cadastral map and municipal rates calculator.`
      : `Explore City of Cape Town GV2025 municipal property valuations, price per square metre, and cadastral map layers for ${displayName}.`,
    canonicalPath,
  });

  useEffect(() => {
    let cancelled = false;
    if (!suburbSlug || !normalizedName) {
      setMatchedSuburb(null);
      setSourceLabel(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadSuburb = async () => {
      setIsLoading(true);
      setMatchedSuburb(null);
      setSourceLabel(null);
      setError(null);
      try {
        const result = await fetchSuburb(suburbSlug, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) return;
        setMatchedSuburb(result.suburb);
        setSourceLabel(result.source);
      } catch (err: unknown) {
        if (
          cancelled ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to reach the suburb valuation service. Check your connection and try again.',
        );
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void loadSuburb();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [suburbSlug, normalizedName, fetchSuburb, fetchNonce]);

  const handleRetry = useCallback(() => {
    setFetchNonce((n) => n + 1);
  }, []);

  const mapQueryName = matchedSuburb?.suburb || formattedFallbackName;
  const mapHref = `/app/map?allotmentArea=${encodeURIComponent(mapQueryName)}`;

  const ratesParams = new URLSearchParams();
  if (matchedSuburb?.medianValueZar != null && Number.isFinite(matchedSuburb.medianValueZar)) {
    ratesParams.set('val', String(Math.round(matchedSuburb.medianValueZar)));
  }
  if (mapQueryName) {
    ratesParams.set('suburb', mapQueryName);
  }
  const ratesHref = ratesParams.toString() ? `/rates?${ratesParams.toString()}` : '/rates';

  const workspaceAreaPath = canonicalSlug ? `/app/areas/${canonicalSlug}` : '/app/suburbs';

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-surface-300"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
          <Link
            to="/suburbs"
            className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Suburbs
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
          <span className="text-surface-200">{displayName}</span>
        </nav>

        <header className="space-y-4 border-b border-surface-800 pb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-surface-700 bg-surface-900 px-3 py-1 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            Cape Town Suburb Profile · GV2025
          </div>
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50 capitalize">
                {displayName}
              </h1>
              <p className="text-sm sm:text-base text-surface-300 max-w-2xl">
                Public municipal valuation roll summary for {displayName}, City of Cape Town.
                Inspect individual erven on the live map or model FY2026/27 municipal rates.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to={mapHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <MapPin className="h-4 w-4" aria-hidden="true" />
                Explore on Live Map
              </Link>
              <Link
                to={ratesHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-900 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Calculator className="h-4 w-4" aria-hidden="true" />
                Estimate Rates
              </Link>
            </div>
          </div>
        </header>

        {isLoading ? (
          <div
            aria-label="Loading suburb valuation profile"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
              >
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-7 w-36" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
        ) : error ? (
          <InlineAlert variant="error" title="Unable to load suburb valuation data">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs leading-relaxed">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-[44px] shrink-0"
                onClick={handleRetry}
              >
                <RefreshCw className="h-4 w-4 mr-2" aria-hidden="true" />
                Retry
              </Button>
            </div>
          </InlineAlert>
        ) : matchedSuburb ? (
          <>
            <section aria-label="GV2025 valuation summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Median Valuation (GV2025)
                </span>
                <span className="text-2xl font-bold tabular-nums font-mono text-surface-50 block">
                  {formatZar(matchedSuburb.medianValueZar)}
                </span>
                <span className="text-xs text-surface-400 block">CoCT municipal roll</span>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Median Rate per m²
                </span>
                <span className="text-2xl font-bold tabular-nums font-mono text-surface-50 block">
                  {matchedSuburb.zarPerSqm != null
                    ? `${formatZar(matchedSuburb.zarPerSqm)}/m²`
                    : 'Not available'}
                </span>
                <span className="text-xs text-surface-400 block">Derived from median extent</span>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  Rated Properties
                </span>
                <span className="text-2xl font-bold tabular-nums font-mono text-surface-50 block">
                  {matchedSuburb.propertyCount.toLocaleString('en-ZA')}
                </span>
                <span className="text-xs text-surface-400 block">Residential roll count</span>
              </div>

              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-1.5">
                <span className="text-xs font-mono uppercase tracking-wider text-surface-400 block">
                  GV2022 to GV2025 Change
                </span>
                <span className="text-2xl font-bold tabular-nums font-mono text-surface-50 flex items-center gap-1.5">
                  <TrendingUp className="h-5 w-5 text-primary-400 shrink-0" aria-hidden="true" />
                  {matchedSuburb.valueChangePct != null
                    ? `${matchedSuburb.valueChangePct >= 0 ? '+' : ''}${matchedSuburb.valueChangePct.toFixed(1)}%`
                    : 'Not available'}
                </span>
                <span className="text-xs text-surface-400 block">Roll-to-roll median delta</span>
              </div>
            </section>

            <section
              aria-label="Next steps for this suburb"
              className="grid grid-cols-1 md:grid-cols-2 gap-6"
            >
              <div className="rounded-2xl border border-surface-800 bg-surface-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <h2 className="text-lg font-bold text-surface-50 flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-primary-400" aria-hidden="true" />
                    Inspect Individual Parcels in {matchedSuburb.suburb}
                  </h2>
                  <p className="text-sm text-surface-300 leading-relaxed">
                    Open {matchedSuburb.suburb} on the interactive CapeWise cadastral map to view
                    erf boundaries, indicative zoning overlays, and individual parcel valuations.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link
                    to={mapHref}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open {matchedSuburb.suburb} on Map
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to={ratesHref}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Model FY2026/27 Rates
                  </Link>
                </div>
              </div>

              <div className="rounded-2xl border border-primary-500/30 bg-surface-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <h2 className="text-lg font-bold text-surface-50 flex items-center gap-2">
                    <Lock className="h-5 w-5 text-primary-400" aria-hidden="true" />
                    Full Workspace Area Analysis
                  </h2>
                  <p className="text-sm text-surface-300 leading-relaxed">
                    Sign in to unlock multi-suburb comparisons, environmental screening, saved
                    bookmarks, and project linking for {matchedSuburb.suburb}.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link
                    to="/sign-in"
                    state={{ from: { pathname: workspaceAreaPath } }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-primary-500/50 bg-primary-600/15 px-4 py-2.5 text-sm font-semibold text-primary-300 hover:bg-primary-600/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Sign in for Full Analysis
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to={workspaceAreaPath}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-surface-700 px-4 py-2.5 text-sm font-medium text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open in Workspace
                  </Link>
                </div>
              </div>
            </section>

            <section
              aria-label="Data provenance"
              className="rounded-2xl border border-surface-800 bg-surface-900/70 p-5 space-y-2 text-xs text-surface-300"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono uppercase tracking-wider text-surface-200 font-semibold">
                  Source &amp; Provenance
                </span>
                <span className="rounded border border-surface-700 bg-surface-800 px-2 py-0.5 font-mono text-[11px] text-primary-300">
                  {matchedSuburb.provenanceBadge}
                </span>
              </div>
              <p className="leading-relaxed">
                {sourceLabel ||
                  'City of Cape Town Open Data Portal — Valuations Suburbs for 2022 and 2025 (GV2025)'}
                . Figures are aggregated municipal roll medians provided &ldquo;as-is&rdquo; for
                advisory research and do not replace formal municipal valuation certificates or
                deeds-office transfers.
              </p>
              <div className="pt-1">
                <a
                  href={COCT_OPEN_DATA_TERMS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-primary-400 underline hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded"
                >
                  <span>City of Cape Town Open Data Terms of Use</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </section>
          </>
        ) : (
          <div className="rounded-2xl border border-surface-800 bg-surface-900 p-8 text-center space-y-4">
            <h2 className="text-xl font-bold text-surface-50">Suburb not found on valuation roll</h2>
            <p className="text-sm text-surface-300 max-w-lg mx-auto">
              No verified suburb record matched &ldquo;{displayName}&rdquo; in the City of Cape Town
              GV2025 valuation roll. Browse the full directory or search directly on the live map.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/suburbs"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Browse All Suburbs
              </Link>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-700 bg-surface-800 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Open Live Map
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PublicSuburbProfilePage;
