/**
 * ============================================================
 * FILE: src/pages/StreetAlertsPage.tsx
 * PURPOSE:
 *   Public route (`/street-alerts`) under PublicLayout allowing Cape Town
 *   homeowners, buyers, and brokers to preview recent City of Cape Town
 *   building-plan approvals and zoning activity by suburb or erf number
 *   without signing in, with dual conversion paths into Pro daily alerts
 *   and Tier 2 PermitWise Feasibility Dossiers.
 *
 * RESPONSIBILITIES:
 *   - Render a suburb selector and optional erf filter synced with URL query params
 *   - Fetch read-only, short-TTL cached municipal register previews from
 *     `GET /api/public/street-alerts`
 *   - Handle loading, success, empty, and upstream-unavailable fallback states with retry
 *   - Display City of Cape Town Open Data attribution, statutory advisory notices,
 *     and personal-information redaction notices
 *   - Render dual conversion CTAs reading prices from `listPublicPlans()` and
 *     `DOSSIER_TIERS` (never hardcoded)
 *   - Lazy-load `CommercialSnapshotCheckoutModal` pre-selected to `TIER_2_FEASIBILITY`
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & municipal monitoring preview route under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - StreetAlertsPage (exported React.FC)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/roles (canManageBilling)
 *   - @/services/billing/planCatalog (listPublicPlans, PLAN_CATALOG)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/utils/capeTownMunicipalSearch (CAPE_TOWN_MUNICIPAL_AREAS)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED, WD_STAT_01_NO_PI_CLEARED)
 *
 * DATA FLOW:
 *   Input:  Optional URL query params (`suburb`, `erf`) and GET /api/public/street-alerts
 *   Output: Read-only municipal activity preview, Pro signup link, and lazy Tier 2 modal
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial launch of public /street-alerts funnel.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  FileCheck2,
  Info,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { canManageBilling } from '@/lib/roles';
import { PLAN_CATALOG, listPublicPlans } from '@/services/billing/planCatalog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { CAPE_TOWN_MUNICIPAL_AREAS } from '@/utils/capeTownMunicipalSearch';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface StreetAlertItem {
  id: string;
  sourceRegister: 'building_plans' | 'zoning';
  erfNumber: string;
  suburb: string;
  title: string;
  stage: string;
  eventDate: string | null;
  areaSqm: number | null;
  zoneCode: string | null;
  retrievedAt: string;
}

export interface StreetAlertsPreviewData {
  suburb: string;
  areaCode: string;
  region: string;
  erfNumber: string | null;
  items: StreetAlertItem[];
  totalCount: number;
  retrievedAt: string;
  cached: boolean;
  upstreamUnavailable: boolean;
  upstreamErrors: string[];
  attribution: string;
  advisoryNotice: string;
  privacyNotice: string;
}

export interface StreetAlertsPageProps {
  /** Optional preview fetcher override for isolated unit testing. */
  previewFetcher?: (params: { suburb: string; erf: string }) => Promise<StreetAlertsPreviewData>;
  /** Optional auth override for isolated unit testing. */
  authOverride?: {
    user: { uid: string } | null;
    role: string | null;
    hasPermission?: (permission: string) => boolean;
  };
}

function formatZarWhole(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `R${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

async function defaultPreviewFetcher(params: {
  suburb: string;
  erf: string;
}): Promise<StreetAlertsPreviewData> {
  const qs = new URLSearchParams();
  if (params.suburb.trim()) qs.set('suburb', params.suburb.trim());
  if (params.erf.trim()) qs.set('erf', params.erf.trim());
  const response = await fetch(`/api/public/street-alerts?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  const body = (await response.json().catch(() => ({}))) as Partial<StreetAlertsPreviewData> & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.error || 'Municipal register preview is temporarily unavailable.');
  }
  return body as StreetAlertsPreviewData;
}

const DEFAULT_SUBURB =
  CAPE_TOWN_MUNICIPAL_AREAS[1]?.suburb ?? CAPE_TOWN_MUNICIPAL_AREAS[0]?.suburb ?? 'Sea Point & Camps Bay';

export const StreetAlertsPage: React.FC<StreetAlertsPageProps> = ({
  previewFetcher = defaultPreviewFetcher,
  authOverride,
}) => {
  useRouteMeta({
    title: 'Cape Town Street Alerts — Building Plans & Zoning Preview — CapeWise GIS',
    description:
      'Preview recent City of Cape Town building-plan approvals and zoning activity by suburb or erf number, set up daily Pro alerts, or order a Tier 2 feasibility dossier.',
  });

  const authContext = useOptionalAuth();
  const user = authOverride ? authOverride.user : (authContext?.user ?? null);
  const role = authOverride ? authOverride.role : (authContext?.role ?? null);
  const hasPermission = authOverride ? authOverride.hasPermission : authContext?.hasPermission;
  const isBillingAdmin =
    Boolean(user) &&
    canManageBilling(role) &&
    typeof hasPermission === 'function' &&
    hasPermission('manage_billing');

  const proPlan = useMemo(
    () => listPublicPlans().find((p) => p.id === 'pro') ?? PLAN_CATALOG.pro,
    []
  );
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const proPriceLabel = formatZarWhole(proPlan.monthlyPriceZar);
  const tier2PriceLabel = formatZarWhole(tier2Spec.priceZar);

  const [searchParams, setSearchParams] = useSearchParams();
  const initialSuburb = searchParams.get('suburb') || DEFAULT_SUBURB;
  const initialErf = searchParams.get('erf') || '';

  const [selectedSuburb, setSelectedSuburb] = useState<string>(initialSuburb);
  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [activeQuery, setActiveQuery] = useState<{ suburb: string; erf: string }>({
    suburb: initialSuburb,
    erf: initialErf,
  });

  const [preview, setPreview] = useState<StreetAlertsPreviewData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const fetchPreview = useCallback(
    async (query: { suburb: string; erf: string }, isCancelled: () => boolean) => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const result = await previewFetcher(query);
        if (!isCancelled()) {
          setPreview(result);
        }
      } catch (err: unknown) {
        if (!isCancelled()) {
          setPreview(null);
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Unable to load City of Cape Town street alerts right now.'
          );
        }
      } finally {
        if (!isCancelled()) {
          setIsLoading(false);
        }
      }
    },
    [previewFetcher]
  );

  useEffect(() => {
    let cancelled = false;
    void fetchPreview(activeQuery, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeQuery, reloadNonce, fetchPreview]);

  const handleSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextSuburb = selectedSuburb.trim() || DEFAULT_SUBURB;
    const nextErf = erfInput.trim();
    const nextParams = new URLSearchParams();
    nextParams.set('suburb', nextSuburb);
    if (nextErf) {
      nextParams.set('erf', nextErf);
    }
    setSearchParams(nextParams, { replace: true });
    setActiveQuery({ suburb: nextSuburb, erf: nextErf });
  };

  const proCtaDestination = isBillingAdmin ? '/app/settings?tab=billing' : '/sign-up?plan=pro';
  const checkoutErf = activeQuery.erf || preview?.items[0]?.erfNumber || '';
  const checkoutSuburb = preview?.suburb || selectedSuburb;

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Header */}
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 text-xs font-mono font-semibold uppercase tracking-wider text-primary-300">
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            Live Municipal Register Preview
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town Street Alerts
          </h1>
          <p className="max-w-3xl text-sm sm:text-base leading-relaxed text-fg-secondary">
            Preview recent City of Cape Town building-plan approvals and zoning activity near your
            street or suburb before buying, objecting, or developing. No account required to
            preview.
          </p>
        </header>

        {/* Suburb & Erf Search Form */}
        <section
          aria-labelledby="street-alerts-search-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 shadow-xl"
        >
          <h2 id="street-alerts-search-heading" className="text-sm font-semibold text-fg-primary mb-4">
            Select a Cape Town suburb or enter an erf number
          </h2>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-5">
              <label
                htmlFor="street-alerts-suburb"
                className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary mb-1.5"
              >
                Suburb / Municipal Area
              </label>
              <select
                id="street-alerts-suburb"
                name="suburb"
                value={selectedSuburb}
                onChange={(e) => setSelectedSuburb(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {CAPE_TOWN_MUNICIPAL_AREAS.map((area) => (
                  <option key={area.code} value={area.suburb}>
                    {area.suburb} ({area.region})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="street-alerts-erf"
                className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary mb-1.5"
              >
                Erf Number (Optional)
              </label>
              <input
                id="street-alerts-erf"
                name="erf"
                type="text"
                placeholder="e.g. 1234"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={isLoading}
                className="inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-fill px-4 py-2.5 text-sm font-bold text-fg-on-primary shadow-lg shadow-primary-600/20 transition-colors hover:bg-primary-fill-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Checking...
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" aria-hidden="true" />
                    Check Activity
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Dual Conversion CTAs */}
        <section
          aria-labelledby="street-alerts-cta-heading"
          className="grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <h2 id="street-alerts-cta-heading" className="sr-only">
            Next steps for ongoing monitoring or parcel feasibility
          </h2>
          <div className="rounded-2xl border border-primary-500/40 bg-elevated p-5 flex flex-col justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider text-primary-300">
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                Automated Daily Alerts · {proPlan.maxWatchlists} Watchlists
              </div>
              <p className="text-sm text-fg-secondary leading-relaxed">
                Track building plans, heritage overlay gazettes, and zoning changes around up to{' '}
                {proPlan.maxWatchlists} Cape Town areas every day.
              </p>
            </div>
            <Link
              to={proCtaDestination}
              data-testid="street-alerts-pro-cta"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-fill px-4 py-3 text-sm font-bold text-fg-on-primary transition-colors hover:bg-primary-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Monitor this area daily (Pro {proPriceLabel}/mo)
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="rounded-2xl border border-border-default bg-elevated p-5 flex flex-col justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider text-fg-secondary">
                <FileCheck2 className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                Single-Parcel Report · No Subscription Needed
              </div>
              <p className="text-sm text-fg-secondary leading-relaxed">
                {tier2Spec.summary}
              </p>
            </div>
            <button
              type="button"
              data-testid="street-alerts-tier2-cta"
              onClick={() => setCheckoutOpen(true)}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-primary-500/50 bg-muted px-4 py-3 text-sm font-bold text-fg-primary transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Order Tier 2 Feasibility Dossier ({tier2PriceLabel})
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>

        {/* Live Preview Results */}
        <section
          aria-labelledby="street-alerts-results-heading"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="street-alerts-results-heading"
              className="font-display text-xl font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin className="h-5 w-5 text-primary-400" aria-hidden="true" />
              Recent Municipal Activity: {preview?.suburb ?? selectedSuburb}
              {activeQuery.erf ? ` · Erf ${activeQuery.erf}` : ''}
            </h2>
            {preview?.retrievedAt && !isLoading && (
              <span className="text-xs font-mono text-fg-secondary">
                Checked {new Date(preview.retrievedAt).toLocaleDateString('en-ZA', {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })}
                {preview.cached ? ' · Cached preview' : ''}
              </span>
            )}
          </div>

          {isLoading ? (
            <div
              role="status"
              aria-label="Loading municipal street alerts"
              className="rounded-2xl border border-border-default bg-elevated p-8 text-center space-y-3"
            >
              <Loader2 className="h-6 w-6 animate-spin text-primary-400 mx-auto" aria-hidden="true" />
              <p className="text-sm text-fg-secondary">
                Checking City of Cape Town building-plan and zoning registers...
              </p>
            </div>
          ) : errorMessage ? (
            <div
              role="alert"
              data-testid="street-alerts-error-state"
              className="rounded-2xl border border-state-error/50 bg-elevated p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-fg-primary">
                    Unable to reach City of Cape Town registers
                  </p>
                  <p className="text-xs text-fg-secondary">{errorMessage}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry Preview
              </button>
            </div>
          ) : preview?.upstreamUnavailable ? (
            <div
              role="status"
              data-testid="street-alerts-fallback-state"
              className="rounded-2xl border border-state-warning/50 bg-elevated p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-fg-primary">
                    Municipal register preview temporarily unavailable
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    The City of Cape Town Open Data portal did not respond within the preview window.
                    You can retry now, or set up a Pro workspace watchlist to monitor this area automatically.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : preview && preview.items.length === 0 ? (
            <div
              data-testid="street-alerts-empty-state"
              className="rounded-2xl border border-border-default bg-elevated p-8 text-center space-y-2"
            >
              <Building2 className="h-7 w-7 text-fg-secondary mx-auto" aria-hidden="true" />
              <p className="text-sm font-semibold text-fg-primary">
                No recent register entries matched this preview filter
              </p>
              <p className="text-xs text-fg-secondary max-w-xl mx-auto leading-relaxed">
                The absence of a record on the published register is not a refusal, an approval, or a
                compliance determination. Try clearing the erf filter or enabling daily alerts to be
                notified when new records appear.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="street-alerts-list">
              {(preview?.items ?? []).map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/30 bg-primary-500/10 px-2.5 py-0.5 text-xs font-mono font-semibold text-primary-300">
                      {item.sourceRegister === 'building_plans' ? (
                        <>
                          <Building2 className="h-3 w-3" aria-hidden="true" />
                          Building Plan Register
                        </>
                      ) : (
                        <>
                          <Layers className="h-3 w-3" aria-hidden="true" />
                          Zoning Register
                        </>
                      )}
                    </span>
                    <span className="text-xs font-mono text-fg-secondary">
                      Erf {item.erfNumber}
                    </span>
                  </div>

                  <h3 className="text-sm font-semibold text-fg-primary leading-snug">
                    {item.title}
                  </h3>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-secondary">
                    <span>Suburb: {item.suburb}</span>
                    <span>Status: {item.stage}</span>
                    {item.eventDate && <span>Date: {item.eventDate}</span>}
                    {item.areaSqm != null && <span>Area: {Math.round(item.areaSqm)} m²</span>}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Statutory Advisory, Attribution, and Privacy Notices */}
        <section
          aria-labelledby="street-alerts-advisory-heading"
          data-testid="street-alerts-advisory-section"
          className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3 text-xs text-fg-secondary"
        >
          <h2 id="street-alerts-advisory-heading" className="text-xs font-mono font-bold uppercase tracking-wider text-fg-primary flex items-center gap-2">
            <Info className="h-4 w-4 text-primary-400" aria-hidden="true" />
            Source Attribution &amp; Statutory Advisory Notice
          </h2>
          <p className="leading-relaxed">
            <strong className="text-fg-primary">Attribution:</strong>{' '}
            {preview?.attribution ??
              'City of Cape Town Open Data Portal — Building Plan Approvals & Zoning Registers.'}
          </p>
          {!COCT_COMMERCIAL_CLEARANCE_APPROVED && (
            <p className="leading-relaxed">
              <strong className="text-fg-primary">Advisory Disclaimer:</strong>{' '}
              {preview?.advisoryNotice ??
                'Advisory preview only: records are sourced from City of Cape Town Open Data Portal registers and do not constitute statutory approval, municipal consent, or commercial clearance. Confirm all figures directly with the City of Cape Town.'}
            </p>
          )}
          {!WD_STAT_01_NO_PI_CLEARED && (
            <p className="leading-relaxed flex items-start gap-2">
              <ShieldCheck className="h-4 w-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {preview?.privacyNotice ??
                  'Personal owner details (names, phone numbers, email addresses, and identity numbers) are excluded from public street alert previews.'}
              </span>
            </p>
          )}
        </section>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user as never}
            erfNumber={checkoutErf}
            suburb={checkoutSuburb}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
