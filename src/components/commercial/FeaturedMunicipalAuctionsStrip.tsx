/**
 * ============================================================
 * FILE: src/components/commercial/FeaturedMunicipalAuctionsStrip.tsx
 * PURPOSE:
 *   Reusable, lazy-loaded public teaser strip surfacing 3 to 5 live upcoming
 *   City of Cape Town MATR property disposal auction lots (`cct-property-disposals`)
 *   on high-traffic public pages (`/` and `/rates`). Enables unauthenticated
 *   visitors to launch guest R450 TIER_2_FEASIBILITY checkout directly or
 *   navigate to `/sign-up` (or `/app/planning` when signed in) to screen all lots.
 *
 * RESPONSIBILITIES:
 *   - Query `cct-property-disposals` via `queryOpenDatasetTable` (`/api/proxy`)
 *     and normalize rows using `parseDisposalRow` + `selectFeaturedMunicipalAuctions`
 *   - Display up to 5 active lots (suburb, erf, disposal method, auction date,
 *     reserve price) with CoCT Open Data Policy attribution and advisory-only MATR
 *     disclaimers
 *   - Provide per-lot primary CTA (`Order R450 Feasibility Dossier`, priced from
 *     `DOSSIER_TIERS`) and secondary CTA (`Screen All Lots` -> `/sign-up` or `/app/planning`)
 *   - Reuse host checkout callback (`onOrderDossier`) when provided, or mount a
 *     lazy-loaded `CommercialSnapshotCheckoutModal` for guest checkout
 *   - Handle loading, slow network, empty, offline, error, and retry states
 *     gracefully so a failing ArcGIS feed never degrades `/` or `/rates`
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public conversion component mounted below the fold on
 *   `src/pages/Landing.tsx` (inside `DeferredSection` / `SectionErrorBoundary`)
 *   and as an aside on `src/pages/RatesCalculatorPage.tsx`.
 *
 * KEY ELEMENTS:
 *   - FeaturedMunicipalAuctionsStrip (exported React.FC)
 *   - FeaturedMunicipalAuctionsStripProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/Button, @/components/ui/Skeleton
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/services/openDataCatalogService (getOpenDatasetById, queryOpenDatasetTable, OpenDataQueryError)
 *   - @/services/planning/municipalDisposalParser (parseDisposalRow, selectFeaturedMunicipalAuctions)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: Live `cct-property-disposals` rows via `/api/proxy` (or optional injected fetcher)
 *   Output: Featured lot cards, guest TIER_2_FEASIBILITY checkout handoff, /sign-up or /app/planning link
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for public MATR auction teaser strips on `/` and `/rates`.
 *
 * AI AGENT NOTES:
 *   - Comply with COCT_COMMERCIAL_CLEARANCE_APPROVED=false: display municipal
 *     listing attributes for free with CoCT ODP attribution and charge only for
 *     proprietary sealed Tier 2 dossiers.
 *   - Comply with ANNEXURE6_FIXED_UTILITIES_VERIFIED=false and
 *     WD_STAT_01_NO_PI_CLEARED=false: no unverified utility charges or unqualified
 *     POPIA/bank-submission warranty badges.
 *   - Never hardcode dossier pricing; always read from DOSSIER_TIERS.
 *   - Use semantic Tailwind CSS v4 tokens only; keep >=44px touch targets and
 *     avoid `truncate` to satisfy WCAG 2.2 AA and a11y-ci-audit.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Clock,
  FileText,
  Info,
  Landmark,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import {
  getOpenDatasetById,
  queryOpenDatasetTable,
  OpenDataQueryError,
} from '@/services/openDataCatalogService';
import {
  parseDisposalRow,
  selectFeaturedMunicipalAuctions,
  type MunicipalDisposalRecord,
} from '@/services/planning/municipalDisposalParser';
import type { OpenDatasetItem, OpenDatasetTablePayload } from '@/types/openData';
import { cn } from '@/lib/utils';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface FeaturedMunicipalAuctionsStripProps {
  /** Layout variant: full editorial section on `/`, compact aside card on `/rates`. */
  variant?: 'section' | 'aside';
  /** Maximum number of active auction lots to display (clamped to 1..5, default 5). */
  maxItems?: number;
  /**
   * Optional host checkout handler (e.g. `RatesCalculatorPage` reusing its existing
   * lazy `CommercialSnapshotCheckoutModal` state). When omitted, this component
   * mounts its own lazy `CommercialSnapshotCheckoutModal`.
   */
  onOrderDossier?: (target: { erfNumber: string; suburb: string }) => void;
  /** Optional dependency injection hook for deterministic unit tests. */
  fetchTableFn?: (
    dataset: OpenDatasetItem,
    options?: { limit?: number; signal?: AbortSignal }
  ) => Promise<OpenDatasetTablePayload>;
  className?: string;
}

type StripErrorKind = 'error' | 'offline';

const SLOW_NETWORK_THRESHOLD_MS = 4000;

function formatZar(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return 'Unavailable';
  }
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

export const FeaturedMunicipalAuctionsStrip: React.FC<FeaturedMunicipalAuctionsStripProps> = ({
  variant = 'section',
  maxItems = 5,
  onOrderDossier,
  fetchTableFn,
  className,
}) => {
  const user = useOptionalAuth()?.user ?? null;
  const isSignedIn = Boolean(user);
  const screenAllHref = isSignedIn ? '/app/planning' : '/sign-up';
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const clampedMaxItems = Math.max(1, Math.min(5, Math.floor(maxItems)));

  const [lots, setLots] = useState<MunicipalDisposalRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSlowNetwork, setIsSlowNetwork] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? !navigator.onLine
      : false
  );
  const [loadError, setLoadError] = useState<{ kind: StripErrorKind; message: string } | null>(
    null
  );

  // Self-managed lazy checkout modal state (used when host does not supply onOrderDossier)
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [checkoutTarget, setCheckoutTarget] = useState<{ erfNumber: string; suburb: string }>({
    erfNumber: '',
    suburb: '',
  });

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const loadFeaturedLots = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOffline(true);
      setIsLoading(false);
      setIsSlowNetwork(false);
      setLoadError({
        kind: 'offline',
        message:
          'You appear to be offline. Reconnect to load live City of Cape Town municipal auction lots.',
      });
      return;
    }

    const dataset = getOpenDatasetById('cct-property-disposals');
    if (!dataset) {
      setIsLoading(false);
      setIsSlowNetwork(false);
      setLoadError({
        kind: 'error',
        message: 'Live municipal auction listings are temporarily unavailable.',
      });
      return;
    }

    setIsLoading(true);
    setIsSlowNetwork(false);
    setLoadError(null);

    const slowTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => setIsSlowNetwork(true), SLOW_NETWORK_THRESHOLD_MS)
        : null;

    try {
      const fetcher = fetchTableFn ?? queryOpenDatasetTable;
      const payload = await fetcher(dataset, {
        limit: 100,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      const rows = Array.isArray(payload?.rows) ? payload.rows : [];
      const parsed = rows.map((row, idx) => parseDisposalRow(row, idx));
      const featured = selectFeaturedMunicipalAuctions(parsed, clampedMaxItems);
      setLots(featured);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (controller.signal.aborted) return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOffline(true);
        setLoadError({
          kind: 'offline',
          message:
            'Connection lost while loading live City of Cape Town auction lots. Check your network and retry.',
        });
      } else if (err instanceof OpenDataQueryError && (err.status === 401 || err.status === 403)) {
        setLoadError({
          kind: 'error',
          message:
            'Live municipal disposal listings are temporarily restricted. Sign up or retry shortly.',
        });
      } else {
        setLoadError({
          kind: 'error',
          message:
            'Unable to load live City of Cape Town municipal auction lots right now. The rest of the page remains available.',
        });
      }
    } finally {
      if (slowTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(slowTimer);
      }
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsSlowNetwork(false);
      }
    }
  }, [clampedMaxItems, fetchTableFn]);

  useEffect(() => {
    void loadFeaturedLots();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadFeaturedLots]);

  const handleOrderClick = useCallback(
    (lot: MunicipalDisposalRecord) => {
      const erf = lot.erfNumber?.trim() ?? '';
      if (!erf) return;
      const target = {
        erfNumber: erf,
        suburb: lot.suburb,
      };
      if (onOrderDossier) {
        onOrderDossier(target);
        return;
      }
      setCheckoutTarget(target);
      setCheckoutOpen(true);
    },
    [onOrderDossier]
  );

  const isAside = variant === 'aside';
  const headingId = isAside
    ? 'featured-municipal-auctions-aside-heading'
    : 'featured-municipal-auctions-section-heading';

  const content = (
    <div className={cn(isAside ? 'space-y-4' : 'mx-auto max-w-6xl space-y-6')}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
            <Landmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Live CoCT MATR Disposals · 2025–2026</span>
          </div>
          <h2
            id={headingId}
            className={cn(
              'font-bold text-fg-primary min-w-0 whitespace-normal break-words',
              isAside ? 'text-base sm:text-lg' : 'text-2xl sm:text-3xl tracking-tight'
            )}
          >
            Featured Cape Town Municipal Land Auctions
          </h2>
          <p className="text-xs sm:text-sm text-fg-secondary leading-relaxed max-w-2xl">
            Browse upcoming City of Cape Town property disposal lots for free, then order a sealed{' '}
            R{tier2Spec.priceZar} feasibility dossier for any parcel without creating an account.
          </p>
        </div>

        <Link
          to={screenAllHref}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <span>{isSignedIn ? 'Open Full Disposals Screener' : 'Screen All Lots'}</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </Link>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div role="status" aria-live="polite" className="space-y-3">
          {isSlowNetwork && (
            <p className="text-xs text-state-info flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Fetching live City of Cape Town municipal auction lots is taking longer than usual…
              </span>
            </p>
          )}
          <div
            className={cn(
              'grid gap-3',
              isAside ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
            )}
          >
            {Array.from({ length: isAside ? 2 : 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-border-default bg-muted/60 p-4 space-y-3"
              >
                <Skeleton className="h-4 w-2/3 rounded" />
                <Skeleton className="h-3 w-1/2 rounded" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Offline / Error Fallback State */}
      {!isLoading && loadError && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-border-default bg-muted/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {loadError.kind === 'offline' || isOffline ? (
              <WifiOff className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertTriangle
                className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-fg-primary">
                {loadError.kind === 'offline' || isOffline
                  ? 'Offline — Live Auction Feed Paused'
                  : 'Municipal Auction Feed Temporarily Unavailable'}
              </p>
              <p className="text-xs text-fg-secondary whitespace-normal break-words">
                {loadError.message}
              </p>
            </div>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void loadFeaturedLots()}
            className="min-h-[44px] shrink-0 px-4 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !loadError && lots.length === 0 && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-border-default bg-muted/60 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <p className="text-xs text-fg-secondary leading-relaxed">
            No active City of Cape Town MATR disposal auction lots are currently listed in the live
            feed. Create a workspace account to monitor upcoming municipal land releases.
          </p>
          <Link
            to={screenAllHref}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-4 py-2 text-xs font-semibold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span>Screen All Lots</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Featured Auction Lot Cards */}
      {!isLoading && !loadError && lots.length > 0 && (
        <div
          className={cn(
            'grid gap-3',
            isAside ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
          )}
        >
          {lots.map((lot) => {
            const hasValidErf = Boolean(lot.erfNumber && lot.erfNumber.trim().length > 0);
            return (
              <article
                key={lot.id}
                className="rounded-xl border border-border-default bg-muted/60 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-fg-primary min-w-0 whitespace-normal break-words">
                      {lot.suburb}
                    </h3>
                    <span className="shrink-0 rounded border border-border-control bg-elevated px-2 py-0.5 text-[11px] font-mono font-semibold text-primary-600 dark:text-primary-400">
                      {hasValidErf ? `Erf ${lot.erfNumber}` : 'Erf unlisted'}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="min-w-0">
                      <dt className="text-[11px] text-fg-secondary">Disposal Method</dt>
                      <dd className="font-medium text-fg-primary whitespace-normal break-words">
                        {lot.disposalMethod}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[11px] text-fg-secondary">Reserve Price</dt>
                      <dd className="font-mono font-semibold tabular-nums text-fg-primary">
                        {formatZar(lot.reservePriceZar)}
                      </dd>
                    </div>
                    <div className="col-span-2 min-w-0 flex items-center gap-1.5 text-fg-secondary">
                      <Calendar className="w-3.5 h-3.5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      <dt className="sr-only">Auction Date</dt>
                      <dd className="text-xs whitespace-normal break-words">
                        {lot.auctionDate
                          ? `Auction / closing date: ${lot.auctionDate}`
                          : 'Auction date: To be confirmed'}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="space-y-2 pt-2 border-t border-border-default">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      disabled={!hasValidErf}
                      onClick={() => handleOrderClick(lot)}
                      className="min-h-[44px] flex-1 px-3 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                      <FileText className="w-3.5 h-3.5 mr-1.5 shrink-0" aria-hidden="true" />
                      <span>Order R{tier2Spec.priceZar} Feasibility Dossier</span>
                    </Button>

                    <Link
                      to={screenAllHref}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Screen All Lots
                    </Link>
                  </div>

                  {!hasValidErf && (
                    <p className="text-[11px] text-fg-secondary">
                      Direct R{tier2Spec.priceZar} dossier checkout is unavailable because this
                      municipal record has no Erf number.
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Mandatory CoCT Open Data Policy Attribution & Advisory-Only MATR Disclaimer */}
      <div className="pt-3 border-t border-border-default text-[11px] text-fg-secondary flex items-start gap-2">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
        <p className="leading-relaxed">
          Attribution: City of Cape Town Open Data Policy. Municipal property disposal listings are
          displayed free of charge for reference; sealed feasibility dossiers are proprietary
          pre-feasibility analyses. MATR disposal indicators are advisory only and must be verified
          against official municipal auction packs and title deeds.
        </p>
      </div>
    </div>
  );

  const modalNode =
    !onOrderDossier && checkoutOpen && checkoutTarget.erfNumber ? (
      <Suspense fallback={null}>
        <CommercialSnapshotCheckoutModal
          isOpen={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          user={user}
          erfNumber={checkoutTarget.erfNumber}
          suburb={checkoutTarget.suburb}
          initialProfile="TIER_2_FEASIBILITY"
        />
      </Suspense>
    ) : null;

  if (isAside) {
    return (
      <>
        <aside
          aria-labelledby={headingId}
          className={cn(
            'rounded-xl border border-border-default bg-elevated p-5 sm:p-6',
            className
          )}
        >
          {content}
        </aside>
        {modalNode}
      </>
    );
  }

  return (
    <>
      <section
        aria-labelledby={headingId}
        className={cn('px-4 py-14 sm:px-6 sm:py-16', className)}
      >
        {content}
      </section>
      {modalNode}
    </>
  );
};

export default FeaturedMunicipalAuctionsStrip;
