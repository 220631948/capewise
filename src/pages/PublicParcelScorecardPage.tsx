/**
 * ============================================================
 * FILE: src/pages/PublicParcelScorecardPage.tsx
 * PURPOSE:
 *   Public read-only parcel scorecard mounted at /p/:sg26 under PublicLayout.
 *   Allows unauthenticated buyers, agents, and WhatsApp/email recipients to
 *   inspect POPIA-redacted, commercial-clearance-compliant Cape Town parcel
 *   facts and start an R199 Factual Snapshot, R450 Feasibility Dossier, or
 *   lead-capture request without hitting RequireAuth.
 *
 * RESPONSIBILITIES:
 *   - Fetch redacted parcel teaser from GET /api/public/parcel/:sg26
 *   - Render Loading, Success, NotFound, Error, and Retry states cleanly
 *   - Display erf number, SG26 code, suburb, extent, DMS 2015 zoning summary,
 *     indicative FY2025 rates estimate, headline risk flags, and provenance
 *   - Wire R199 (TIER_1_FACTUAL) and R450 (TIER_2_FEASIBILITY) CTAs to lazy
 *     CommercialSnapshotCheckoutModal plus /pilot lead-capture fallback
 *   - Support ?checkout=TIER_1_FACTUAL|TIER_2_FEASIBILITY deep links from embeds
 *
 * ARCHITECTURE ROLE:
 *   Public route page mounted in src/App.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - PublicParcelScorecardPage
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - lucide-react
 *   - @/components/ui/Button
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - Lazy @/components/commercial/CommercialSnapshotCheckoutModal
 *
 * DATA FLOW:
 *   Input: :sg26 route param + optional ?checkout= query param
 *   Output: Redacted parcel scorecard UI and commercial checkout / lead handoff
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  FileText,
  Info,
  MapPin,
  RefreshCw,
  Ruler,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

interface PublicParcelRiskFlag {
  code: string;
  severity: 'info' | 'warning';
  label: string;
  detail: string;
}

interface PublicParcelTeaserData {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  address: string;
  wardName: string | null;
  extentM2: number | null;
  zoning: string;
  zoningSummary: {
    code: string;
    name: string;
    category: string;
    maxFloorFactor: number | null;
    maxCoveragePct: number | null;
    maxHeightM: number | null;
    primaryUses: string[];
  } | null;
  indicativeRates: {
    fiscalYear: string;
    benchmarkValuationZar: number;
    estimatedAnnualPerBenchmarkZar: number;
    estimatedMonthlyPerBenchmarkZar: number;
    rebateAppliedZar: number;
    rateFactor: number;
    valuationRollRestricted: boolean;
    summaryLine: string;
    disclaimer: string;
  };
  headlineRiskFlags: PublicParcelRiskFlag[];
  provenance: {
    source: string;
    sourceLabel: string;
    retrievedAt: string;
    commercialClearanceApproved: boolean;
    popiaRedacted: boolean;
    noPiCleared: boolean;
  };
  checkoutProfiles: {
    factualSnapshot: { profile: 'TIER_1_FACTUAL'; label: string; priceZar: number };
    feasibilityDossier: { profile: 'TIER_2_FEASIBILITY'; label: string; priceZar: number };
  };
}

type LoadState = 'loading' | 'success' | 'not_found' | 'error';

function resolveCheckoutParam(raw: string | null): DossierProfile | null {
  if (raw === 'TIER_1_FACTUAL' || raw === 'TIER_2_FEASIBILITY') {
    return raw;
  }
  return null;
}

export const PublicParcelScorecardPage: React.FC = () => {
  const { sg26 = '' } = useParams<{ sg26: string }>();
  const [searchParams] = useSearchParams();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [parcel, setParcel] = useState<PublicParcelTeaserData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [retryCount, setRetryCount] = useState<number>(0);

  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');

  const pageTitle = parcel
    ? `${parcel.erfNumber ? `Erf ${parcel.erfNumber}` : parcel.sg26Code}, ${parcel.suburb} — CapeWise Parcel Scorecard`
    : `Parcel Scorecard (${sg26}) — CapeWise GIS`;

  useRouteMeta({
    title: pageTitle,
    description:
      parcel?.indicativeRates.summaryLine ||
      'Public read-only Cape Town parcel scorecard with verified cadastral zoning, extent, and indicative FY2025 municipal rates.',
  });

  const fetchParcel = useCallback(async (signal?: AbortSignal) => {
    const cleaned = sg26.trim();
    if (!cleaned) {
      setLoadState('not_found');
      setParcel(null);
      return;
    }
    setLoadState('loading');
    setErrorMessage('');
    try {
      const response = await fetch(
        resolveApiUrl(`/api/public/parcel/${encodeURIComponent(cleaned)}`),
        { signal },
      );
      if (response.status === 404 || response.status === 400) {
        setParcel(null);
        setLoadState('not_found');
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || 'Could not load parcel scorecard from municipal cadastre.');
      }
      const data = (await response.json()) as PublicParcelTeaserData;
      setParcel(data);
      setLoadState('success');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setParcel(null);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to reach CapeWise parcel records right now.',
      );
      setLoadState('error');
    }
  }, [sg26]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchParcel(controller.signal);
    return () => controller.abort();
  }, [fetchParcel, retryCount]);

  useEffect(() => {
    const requestedProfile = resolveCheckoutParam(searchParams.get('checkout'));
    if (requestedProfile && loadState === 'success' && parcel) {
      setCheckoutProfile(requestedProfile);
      setCheckoutOpen(true);
    }
  }, [searchParams, loadState, parcel]);

  const openCheckout = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  };

  const pilotHref = `/pilot?intent=single_dossier&erf=${encodeURIComponent(
    parcel?.erfNumber || sg26,
  )}&source=public_scorecard`;

  return (
    <div className="bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        {loadState === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-4"
          >
            <div className="h-4 w-40 rounded bg-muted" />
            <div className="h-8 w-72 rounded bg-muted" />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="h-24 rounded-xl bg-muted" />
              <div className="h-24 rounded-xl bg-muted" />
              <div className="h-24 rounded-xl bg-muted" />
            </div>
            <p className="text-sm text-fg-secondary">Loading verified public parcel facts…</p>
          </div>
        )}

        {loadState === 'not_found' && (
          <section className="rounded-2xl border border-border-default bg-elevated p-8 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-state-warning-bg text-state-warning flex items-center justify-center">
              <MapPin className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-fg-primary">Parcel record not found</h1>
            <p className="text-sm text-fg-secondary max-w-lg mx-auto">
              We could not locate a public City of Cape Town cadastre record matching identifier{' '}
              <span className="font-mono text-fg-primary">{sg26 || 'unknown'}</span>.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button asChild className="min-h-[44px]">
                <Link to="/app/map">Explore Live Map</Link>
              </Button>
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link to={pilotHref}>Request Manual Dossier</Link>
              </Button>
            </div>
          </section>
        )}

        {loadState === 'error' && (
          <section
            role="alert"
            className="rounded-2xl border border-state-error-border bg-state-error-bg p-6 sm:p-8 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-fg-primary">
                  Unable to load public parcel scorecard
                </h1>
                <p className="text-sm text-fg-secondary">{errorMessage}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                className="min-h-[44px]"
              >
                <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                Retry Lookup
              </Button>
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link to={pilotHref}>Request Dossier by Email</Link>
              </Button>
            </div>
          </section>
        )}

        {loadState === 'success' && parcel && (
          <>
            {/* Header Card */}
            <section className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-state-success-border bg-state-success-bg px-3 py-1 text-xs font-semibold text-state-success">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Public Read-Only Scorecard · POPIA Redacted
                </span>
                <span className="font-mono text-xs text-fg-secondary">
                  SG26: {parcel.sg26Code}
                </span>
              </div>

              <div className="space-y-2">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-fg-primary">
                  {parcel.erfNumber ? `Erf ${parcel.erfNumber}` : parcel.sg26Code}, {parcel.suburb}
                </h1>
                <p className="text-sm text-fg-secondary flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {parcel.address || `${parcel.suburb}, ${parcel.municipality}`}
                    {parcel.wardName ? ` · ${parcel.wardName}` : ''}
                  </span>
                </p>
              </div>

              {/* Key Property Facts Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-fg-secondary uppercase tracking-wider">
                    <Ruler className="w-4 h-4 text-primary-500" aria-hidden="true" />
                    Cadastral Extent
                  </div>
                  <p className="text-xl font-bold text-fg-primary">
                    {parcel.extentM2 !== null
                      ? `${parcel.extentM2.toLocaleString('en-ZA')} m²`
                      : 'Not published'}
                  </p>
                  <p className="text-xs text-fg-secondary">{parcel.municipality}</p>
                </div>

                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-fg-secondary uppercase tracking-wider">
                    <Building2 className="w-4 h-4 text-primary-500" aria-hidden="true" />
                    DMS 2015 Zoning
                  </div>
                  <p className="text-xl font-bold text-fg-primary">{parcel.zoning}</p>
                  <p className="text-xs text-fg-secondary">
                    {parcel.zoningSummary?.name || 'Confirm against municipal zoning certificate'}
                  </p>
                </div>

                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-fg-secondary uppercase tracking-wider">
                    <Calculator className="w-4 h-4 text-primary-500" aria-hidden="true" />
                    Indicative Rates ({parcel.indicativeRates.fiscalYear})
                  </div>
                  <p className="text-xl font-bold text-fg-primary">
                    R{parcel.indicativeRates.estimatedMonthlyPerBenchmarkZar.toLocaleString('en-ZA')}/mo
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Per R{(parcel.indicativeRates.benchmarkValuationZar / 1_000_000).toFixed(0)}M benchmark
                  </p>
                </div>
              </div>
            </section>

            {/* Zoning & Indicative Rates Detail */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <section className="rounded-2xl border border-border-default bg-elevated p-6 space-y-4">
                <h2 className="text-lg font-bold text-fg-primary">Zoning Envelope Summary</h2>
                {parcel.zoningSummary ? (
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div className="rounded-lg bg-muted p-3">
                      <dt className="text-xs text-fg-secondary">Category</dt>
                      <dd className="font-semibold text-fg-primary mt-0.5">
                        {parcel.zoningSummary.category}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                      <dt className="text-xs text-fg-secondary">Max Height</dt>
                      <dd className="font-semibold text-fg-primary mt-0.5">
                        {parcel.zoningSummary.maxHeightM !== null
                          ? `${parcel.zoningSummary.maxHeightM} m`
                          : 'Per scheme'}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                      <dt className="text-xs text-fg-secondary">Max Coverage</dt>
                      <dd className="font-semibold text-fg-primary mt-0.5">
                        {parcel.zoningSummary.maxCoveragePct !== null
                          ? `${parcel.zoningSummary.maxCoveragePct}%`
                          : 'Per scheme'}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                      <dt className="text-xs text-fg-secondary">Max Floor Factor</dt>
                      <dd className="font-semibold text-fg-primary mt-0.5">
                        {parcel.zoningSummary.maxFloorFactor !== null
                          ? String(parcel.zoningSummary.maxFloorFactor)
                          : 'Per scheme'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm text-fg-secondary">
                    Primary DMS 2015 envelope parameters were not attached to this public layer record.
                    Order a sealed dossier for full statutory verification.
                  </p>
                )}
              </section>

              <section className="rounded-2xl border border-border-default bg-elevated p-6 space-y-4">
                <h2 className="text-lg font-bold text-fg-primary">Headline Flags &amp; Redaction Notice</h2>
                <ul className="space-y-3">
                  {parcel.headlineRiskFlags.map((flag) => (
                    <li
                      key={flag.code}
                      className={`rounded-xl border p-3 text-sm flex items-start gap-2.5 ${
                        flag.severity === 'warning'
                          ? 'border-state-warning-border bg-state-warning-bg'
                          : 'border-border-default bg-muted'
                      }`}
                    >
                      {flag.severity === 'warning' ? (
                        <AlertTriangle
                          className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <Info
                          className="w-4 h-4 text-primary-500 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <p className="font-semibold text-fg-primary">{flag.label}</p>
                        <p className="text-xs text-fg-secondary mt-0.5">{flag.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-fg-secondary">{parcel.indicativeRates.disclaimer}</p>
              </section>
            </div>

            {/* Dual-Profile Dossier Conversion CTA */}
            <section className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-5">
              <div className="space-y-1">
                <h2 className="text-xl font-bold text-fg-primary">
                  Order a Sealed Property Due Diligence Dossier
                </h2>
                <p className="text-sm text-fg-secondary">
                  Unlock full statutory screening, zoning rules breakdown, and tamper-evident PDF delivery for{' '}
                  {parcel.erfNumber ? `Erf ${parcel.erfNumber}` : parcel.sg26Code}.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border-default bg-muted p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-fg-primary">
                        {parcel.checkoutProfiles.factualSnapshot.label}
                      </span>
                      <span className="text-lg font-bold text-primary-500">
                        R{parcel.checkoutProfiles.factualSnapshot.priceZar}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      Verified cadastral extent, DMS 2015 zoning parameters, rates model, and cryptographic report seal.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full min-h-[44px]"
                    onClick={() => openCheckout('TIER_1_FACTUAL')}
                  >
                    <FileText className="w-4 h-4 mr-2" aria-hidden="true" />
                    Order Factual Snapshot (R199)
                  </Button>
                </div>

                <div className="rounded-xl border border-primary-500/40 bg-muted p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-fg-primary">
                        {parcel.checkoutProfiles.feasibilityDossier.label}
                      </span>
                      <span className="text-lg font-bold text-primary-500">
                        R{parcel.checkoutProfiles.feasibilityDossier.priceZar}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      Full pre-feasibility yield envelope, statutory blocker screening, departure delta, and 3D massing brief.
                    </p>
                  </div>
                  <Button
                    type="button"
                    className="w-full min-h-[44px]"
                    onClick={() => openCheckout('TIER_2_FEASIBILITY')}
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" aria-hidden="true" />
                    Order Feasibility Dossier (R450)
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-default text-xs text-fg-secondary">
                <span>
                  Source: {parcel.provenance.sourceLabel} · Retrieved{' '}
                  {new Date(parcel.provenance.retrievedAt).toLocaleDateString('en-ZA')}
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <Link
                    to="/rates"
                    className="inline-flex min-h-[44px] items-center font-semibold text-primary-500 hover:underline focus-ring rounded"
                  >
                    Model Custom Rates
                  </Link>
                  <Link
                    to={pilotHref}
                    className="inline-flex min-h-[44px] items-center gap-1 font-semibold text-primary-500 hover:underline focus-ring rounded"
                  >
                    Request Dossier / Talk to Team
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </section>

            {checkoutOpen && (
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={checkoutOpen}
                  onClose={() => setCheckoutOpen(false)}
                  erfNumber={parcel.erfNumber || parcel.sg26Code}
                  suburb={parcel.suburb}
                  initialProfile={checkoutProfile}
                />
              </Suspense>
            )}
          </>
        )}
      </div>
    </div>
  );
};
