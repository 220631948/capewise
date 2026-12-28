/**
 * ============================================================
 * FILE: src/pages/PublicSuburbDetailPage.tsx
 * PURPOSE:
 *   Public SEO suburb detail page (/suburbs/:slug) under PublicLayout.
 *   Hydrates live City of Cape Town GV2025 valuation statistics from
 *   GET /api/suburbs via fetchSuburbForAreaId, previews municipal rates
 *   and development headroom, preserves CoCT Open Data Portal provenance
 *   labels, and presents three guest conversion hooks.
 *
 * RESPONSIBILITIES:
 *   - Hydrate suburb metrics for :slug via fetchSuburbForAreaId and areaSlug helpers
 *   - Set dynamic document.title and <meta name="description"> via useRouteMeta
 *   - Display GV2025 median valuation, ZAR/m², property count, value change,
 *     rates preview link (buildRatesCalculatorPath), and development headroom card
 *   - Render three conversion hooks:
 *       1. "Check your exact Erf in {Suburb}" -> buildAreaMapPath
 *       2. "Order Sealed R199/R450 Dossier" -> lazy CommercialSnapshotCheckoutModal
 *       3. "Unlock Pro CSV/PDF exports" -> /sign-up?next=/app/areas/{slug}
 *   - Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED teaser provenance labeling
 *   - Handle loading, HTTP 429/502/504 retryable error, and HTTP 200 unknown-suburb states
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public page mounted at /suburbs/:slug under PublicLayout.
 *   Never exposes tenant bookmarks, projects, watchlists, or workspace analytics.
 *
 * KEY ELEMENTS:
 *   - PublicSuburbDetailPage (named + default export)
 *   - Lazy CommercialSnapshotCheckoutModal for guest R199/R450 dossier checkout
 *
 * DEPENDENCIES:
 *   - react, react-dom (createPortal), react-router (Link, useParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/utils/suburbLookup (fetchSuburbForAreaId)
 *   - @/utils/areaSlug (normalizeAreaSlug, toAreaSlug, buildAreaMapPath)
 *   - @/utils/ratesCalculatorUrl (buildRatesCalculatorPath)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - @/components/suburb (SuburbTermsOfUseBanner, COCT_OPEN_DATA_TERMS_URL, readSuburbTermsAcknowledged)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *
 * DATA FLOW:
 *   Input: :slug route param -> GET /api/suburbs via fetchSuburbForAreaId
 *   Output: Live GV2025 suburb profile, rates link, headroom preview, conversion hooks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created public /suburbs/:slug SEO detail page under PublicLayout.
 *
 * AI AGENT NOTES:
 *   - Keep lazy-loaded in src/App.tsx and keep CommercialSnapshotCheckoutModal lazy
 *     so bundle boundaries stay clean (qa:lazy-chunks).
 *   - Never render <main> here (PublicLayout owns the single main landmark).
 *   - Do not add <link rel="canonical"> via useRouteMeta.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router';
import {
  MapPin,
  Calculator,
  FileCheck2,
  Lock,
  Building2,
  TrendingUp,
  RefreshCw,
  ShieldCheck,
  ArrowUpRight,
  ArrowLeft,
  Layers,
} from 'lucide-react';
import {
  SuburbTermsOfUseBanner,
  COCT_OPEN_DATA_TERMS_URL,
  readSuburbTermsAcknowledged,
} from '@/components/suburb';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { buildAreaMapPath, normalizeAreaSlug, toAreaSlug } from '@/utils/areaSlug';
import { buildRatesCalculatorPath } from '@/utils/ratesCalculatorUrl';
import { fetchSuburbForAreaId } from '@/utils/suburbLookup';
import type { SuburbListItem } from '@/types/suburb';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

function formatChangePct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

export const PublicSuburbDetailPage: React.FC = () => {
  const { slug } = useParams();
  const authContext = useOptionalAuth();
  const user = authContext?.user ?? null;

  const normalizedArea = slug ? normalizeAreaSlug(slug) : '';
  const formattedArea = normalizedArea
    ? normalizedArea.replace(/\b\w/g, (c) => c.toUpperCase())
    : '';

  const [matchedSuburb, setMatchedSuburb] = useState<SuburbListItem | null>(null);
  const [suburbSource, setSuburbSource] = useState<string | null>(null);
  const [suburbError, setSuburbError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(slug));
  const [fetchNonce, setFetchNonce] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() =>
    readSuburbTermsAcknowledged(),
  );

  useEffect(() => {
    let cancelled = false;
    if (!slug || !normalizedArea) {
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadSuburb = async () => {
      setIsLoading(true);
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbError(null);
      try {
        const result = await fetchSuburbForAreaId(slug, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) return;
        setMatchedSuburb(result.suburb);
        setSuburbSource(result.source);
        setSuburbError(null);
      } catch (err: unknown) {
        if (
          cancelled ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setMatchedSuburb(null);
        setSuburbSource(null);
        setSuburbError(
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
  }, [slug, normalizedArea, fetchNonce]);

  const handleRetry = useCallback(() => {
    setFetchNonce((n) => n + 1);
  }, []);

  const displayAreaName = matchedSuburb?.suburb || formattedArea || slug || 'Suburb';
  const canonicalSlug = toAreaSlug(matchedSuburb?.suburb || normalizedArea) || slug || '';
  const mapHref = buildAreaMapPath(matchedSuburb?.suburb || formattedArea || normalizedArea);
  const ratesHref = buildRatesCalculatorPath({
    val: matchedSuburb?.medianValueZar ?? null,
    cat: 'residential',
    suburb: matchedSuburb?.suburb || formattedArea || null,
  });
  const signUpHref = canonicalSlug
    ? `/sign-up?next=/app/areas/${canonicalSlug}`
    : '/sign-up?next=/app/suburbs';

  const metaDescription = matchedSuburb
    ? `Explore ${matchedSuburb.suburb} GV2025 municipal valuations (${formatZar(matchedSuburb.medianValueZar)} median across ${matchedSuburb.propertyCount.toLocaleString('en-ZA')} rated properties), rates estimates, and parcel lookup in Cape Town.`
    : `Explore ${displayAreaName} GV2025 municipal property valuations, rates estimates, and live cadastral parcel lookup in Cape Town.`;

  useRouteMeta({
    title: `${displayAreaName} Property Valuations & Rates (GV2025) — CapeWise GIS`,
    description: metaDescription,
  });

  const checkoutModal = checkoutOpen ? (
    <Suspense fallback={null}>
      <CommercialSnapshotCheckoutModal
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        user={user}
        erfNumber=""
        suburb={displayAreaName}
        initialProfile="TIER_1_FACTUAL"
      />
    </Suspense>
  ) : null;

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center rounded hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <Link
            to="/suburbs"
            className="inline-flex min-h-[44px] items-center rounded hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Suburbs
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-fg-primary">{displayAreaName}</span>
        </nav>

        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
              <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              City of Cape Town · GV2025 Roll
            </span>
            {!COCT_COMMERCIAL_CLEARANCE_APPROVED && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-state-info-bg border border-state-info-border text-state-info text-xs font-mono font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Public Open Data Portal Teaser
              </span>
            )}
            {matchedSuburb?.provenanceBadge && (
              <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-muted border border-border-default text-fg-secondary text-xs font-mono">
                {matchedSuburb.provenanceBadge}
              </span>
            )}
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary font-display">
              {displayAreaName} Property Valuations
            </h1>
            <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
              Municipal valuation roll overview, estimated City of Cape Town property rates, and
              parcel-level development headroom lookup for {displayAreaName}.
            </p>
          </div>
        </header>

        {!isBannerDismissed && (
          <SuburbTermsOfUseBanner onDismiss={() => setIsBannerDismissed(true)} />
        )}

        {isLoading ? (
          <section aria-label="Loading suburb valuation profile" className="space-y-6" role="status">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3"
                >
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-7 w-32" />
                </div>
              ))}
            </div>
            <div className="rounded-2xl border border-border-default bg-elevated p-6 space-y-3">
              <Skeleton className="h-5 w-52" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          </section>
        ) : suburbError ? (
          <section
            role="alert"
            aria-label="Suburb valuation error"
            className="rounded-2xl border border-state-error-border bg-state-error-bg p-6 sm:p-8 space-y-4"
          >
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-state-error">
                Unable to load suburb valuation data
              </h2>
              <p className="text-sm text-fg-secondary leading-relaxed">{suburbError}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={handleRetry}
                className="min-h-[44px] border-border-control text-fg-primary hover:bg-muted"
              >
                <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                Retry
              </Button>
              <Link
                to="/suburbs"
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-border-default bg-elevated text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Browse all suburbs</span>
              </Link>
            </div>
          </section>
        ) : !matchedSuburb ? (
          <section
            aria-label="Suburb not found"
            className="rounded-2xl border border-border-default bg-elevated p-8 text-center space-y-4"
          >
            <div className="space-y-2 max-w-lg mx-auto">
              <h2 className="text-xl font-bold text-fg-primary font-display">
                Suburb not found in GV2025 roll
              </h2>
              <p className="text-sm text-fg-secondary leading-relaxed">
                No verified suburb record matches &ldquo;{displayAreaName}&rdquo; in the City of
                Cape Town General Valuation 2025 roll. Browse the full directory or search directly
                on the interactive map.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/suburbs"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Browse all suburbs</span>
              </Link>
              <Link
                to="/app/map"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl border border-border-default bg-muted hover:bg-elevated text-fg-primary text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Open Live Map</span>
              </Link>
            </div>
          </section>
        ) : (
          <>
            <section aria-label="GV2025 suburb valuation metrics" className="space-y-4">
              <h2 className="text-lg font-bold text-fg-primary font-display">
                GV2025 Valuation Roll Summary
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-1.5">
                  <span className="text-xs font-mono uppercase tracking-wider text-fg-secondary block">
                    Median Valuation
                  </span>
                  <span className="text-2xl font-extrabold tabular-nums font-mono text-fg-primary block">
                    {formatZar(matchedSuburb.medianValueZar)}
                  </span>
                  <span className="text-xs text-fg-secondary block">GV2025 municipal roll</span>
                </div>

                <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-1.5">
                  <span className="text-xs font-mono uppercase tracking-wider text-fg-secondary block">
                    Median ZAR / m²
                  </span>
                  <span className="text-2xl font-extrabold tabular-nums font-mono text-fg-primary block">
                    {matchedSuburb.zarPerSqm != null
                      ? `${formatZar(matchedSuburb.zarPerSqm)}/m²`
                      : 'Not available'}
                  </span>
                  <span className="text-xs text-fg-secondary block">Land &amp; improvement rate</span>
                </div>

                <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-1.5">
                  <span className="text-xs font-mono uppercase tracking-wider text-fg-secondary block">
                    Rated Properties
                  </span>
                  <span className="text-2xl font-extrabold tabular-nums font-mono text-fg-primary block">
                    {matchedSuburb.propertyCount.toLocaleString('en-ZA')}
                  </span>
                  <span className="text-xs text-state-success block">Factual roll count</span>
                </div>

                <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-1.5">
                  <span className="text-xs font-mono uppercase tracking-wider text-fg-secondary block">
                    Valuation Roll Change
                  </span>
                  <span className="text-2xl font-extrabold tabular-nums font-mono text-fg-primary flex items-center gap-1.5">
                    <TrendingUp className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    <span>{formatChangePct(matchedSuburb.valueChangePct)}</span>
                  </span>
                  <span className="text-xs text-fg-secondary block">GV2022 to GV2025 delta</span>
                </div>
              </div>
            </section>

            <section
              aria-label="Rates estimate and development headroom preview"
              className="grid grid-cols-1 md:grid-cols-2 gap-6"
            >
              <div className="rounded-2xl border border-border-default bg-elevated p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
                    <Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Municipal Rates Preview</span>
                  </div>
                  <h2 className="text-lg font-bold text-fg-primary font-display">
                    Estimate monthly rates for {displayAreaName}
                  </h2>
                  <p className="text-sm text-fg-secondary leading-relaxed">
                    Launch the City of Cape Town FY2026/27 municipal rates calculator pre-filled
                    with the {displayAreaName} median valuation of{' '}
                    <span className="font-mono font-semibold text-fg-primary">
                      {formatZar(matchedSuburb.medianValueZar)}
                    </span>{' '}
                    and the R 620,000 residential exemption threshold.
                  </p>
                </div>
                <div>
                  <Link
                    to={ratesHref}
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-border-control bg-muted hover:bg-surface-700 text-fg-primary text-xs font-bold uppercase tracking-wider font-mono transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Calculate rates for {displayAreaName}</span>
                    <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="rounded-2xl border border-border-default bg-elevated p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-wider text-primary-400">
                    <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Development Headroom Preview</span>
                  </div>
                  <h2 className="text-lg font-bold text-fg-primary font-display">
                    Zoning &amp; bulk envelope screening in {displayAreaName}
                  </h2>
                  <p className="text-sm text-fg-secondary leading-relaxed">
                    Suburb medians summarize the roll, while actual development headroom depends on
                    each parcel&apos;s zoning zone, floor-area ratio, coverage, height limits, and
                    overlay restrictions. Select any erf in {displayAreaName} on the live map to
                    inspect parcel-level statutory rights.
                  </p>
                </div>
                <div className="text-xs font-mono text-fg-secondary border-t border-border-default pt-3">
                  Source: {suburbSource || 'City of Cape Town Open Data Portal (GV2025)'}
                </div>
              </div>
            </section>

            <section
              aria-label="Next steps for this suburb"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-6 sm:p-8 space-y-6"
            >
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-fg-primary font-display">
                  Inspect an exact property in {displayAreaName}
                </h2>
                <p className="text-sm text-fg-secondary leading-relaxed">
                  Move from suburb medians to parcel-level cadastral boundaries, cryptographically
                  sealed feasibility dossiers, or full workspace analytics.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Link
                  to={mapHref}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-primary-500/50 bg-primary-600 hover:bg-primary-500 p-5 text-surface-50 transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <MapPin className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-sm font-bold block">
                      Check your exact Erf in {displayAreaName}
                    </span>
                    <span className="text-xs text-surface-100 block">
                      Open the free interactive cadastre map centered on {displayAreaName}.
                    </span>
                  </div>
                </Link>

                <button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border-control bg-muted hover:bg-surface-700 p-5 text-left text-fg-primary transition-colors min-h-[44px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    <ArrowUpRight className="w-4 h-4 text-fg-secondary shrink-0" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-sm font-bold block">
                      Order Sealed R199/R450 Dossier
                    </span>
                    <span className="text-xs text-fg-secondary block">
                      Guest pay-per-parcel PDF with SHA-256 verification seal. No subscription.
                    </span>
                  </div>
                </button>

                <Link
                  to={signUpHref}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border-default bg-canvas hover:bg-muted p-5 text-fg-primary transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Lock className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    <ArrowUpRight className="w-4 h-4 text-fg-secondary shrink-0" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <span className="text-sm font-bold block">Unlock Pro CSV/PDF exports</span>
                    <span className="text-xs text-fg-secondary block">
                      Open full multi-tab area analysis, project linking, and gated exports.
                    </span>
                  </div>
                </Link>
              </div>
            </section>
          </>
        )}

        <footer
          aria-label="Data provenance attribution"
          className="border-t border-border-default pt-4 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            Source: {suburbSource || 'City of Cape Town Open Data Portal (GV2025 roll)'}, provided
            &ldquo;as-is&rdquo; as a public teaser. Enterprise redistribution remains gated.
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

      {checkoutModal &&
        (typeof document !== 'undefined' ? createPortal(checkoutModal, document.body) : checkoutModal)}
    </div>
  );
};

export default PublicSuburbDetailPage;
