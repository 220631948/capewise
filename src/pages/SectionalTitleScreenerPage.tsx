/**
 * ============================================================
 * FILE: src/pages/SectionalTitleScreenerPage.tsx
 * PURPOSE:
 *   Public route (/sectional-title) under PublicLayout allowing Cape Town
 *   apartment buyers to preview sectional title scheme integrity (registration
 *   status, total sections, Participation Quota sum band, and STSMA EUA
 *   disclosure), estimate independent per-unit GV2025 municipal rates without
 *   signing in, and purchase unit-level Profile A (R199) or Profile B (R450)
 *   commercial due-diligence dossiers.
 *
 * RESPONSIBILITIES:
 *   - Render an unauthenticated public-editorial sectional title screener
 *   - Query GET /api/public/schemes/preview with parent erf or scheme number
 *     and display sanitized scheme-level metadata only (zero raw unit rosters)
 *   - Compute 0ms advisory monthly municipal rates strictly from an independent
 *     per-unit municipal roll valuation via calculateSectionalUnitRates()
 *   - Display STSMA_EUA_DISCLAIMER and Deeds Office tenant-scoped roster notice
 *   - Lazy-load CommercialSnapshotCheckoutModal prefilled with erfNumber,
 *     suburb, schemeNumber, and sectionNumber
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & advisory tool route ('/sectional-title') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SectionalTitleScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/services/property/sectionalUnitRates (calculateSectionalUnitRates)
 *   - @/services/SpatialComputationService (checkValuationSanityZar)
 *   - @/types/sectionalTitle (STSMA_EUA_DISCLAIMER, PublicSectionalSchemePreviewResponse)
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierProfile)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL params (erf, suburb, scheme, section, val) + user inputs
 *   Output: Sanitized scheme integrity preview, independent GV2025 unit rates,
 *           and unit-scoped commercial dossier checkout
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created public /sectional-title screener with unit-level
 *     Profile A and Profile B dossier checkout.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier pricing; read from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve chunk boundaries.
 *   - Never apportion parent-erf municipal valuations by Participation Quota.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  FileCheck2,
  Info,
  Link as LinkIcon,
  Lock,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { calculateSectionalUnitRates } from '@/services/property/sectionalUnitRates';
import { checkValuationSanityZar } from '@/services/SpatialComputationService';
import {
  STSMA_EUA_DISCLAIMER,
  type PqIntegrityStatus,
  type PublicSectionalSchemePreviewResponse,
} from '@/types/sectionalTitle';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { CoctAddressAutocompleteInput } from '@/components/commercial/CoctAddressAutocompleteInput';
import { resolveApiUrl } from '@/utils/apiConfig';
import { formatZar } from '@/utils/formatters';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEFAULT_UNIT_VALUATION_ZAR = 2_400_000;

const UNIT_USE_OPTIONS = [
  { value: 'Single Residential 1', label: 'Residential Apartment / Flat' },
  { value: 'General Business 1', label: 'Commercial / Retail Section' },
] as const;

function getPqBadgeMeta(status: PqIntegrityStatus): {
  label: string;
  classes: string;
  description: string;
} {
  if (status === 'BALANCED') {
    return {
      label: 'PQ Sum Balanced',
      classes: 'bg-state-success-bg text-state-success border-state-success/30',
      description: 'Participation Quotas sum cleanly within the statutory [0.9999, 1.0001] band.',
    };
  }
  if (status === 'PQ_ROUNDING_DISCREPANCY') {
    return {
      label: 'Minor PQ Rounding Variance',
      classes: 'bg-state-warning-bg text-state-warning border-state-warning/30',
      description: 'Participation Quotas fall within statutory limits but show minor rounding drift.',
    };
  }
  return {
    label: 'PQ Sum Integrity Alert',
    classes: 'bg-state-error-bg text-state-error border-state-error/30',
    description:
      'Participation Quotas fall outside the statutory [0.9999, 1.0001] band and require Deeds Office verification.',
  };
}

export const SectionalTitleScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Sectional Title Screener & Unit Rates Estimator — CapeWise GIS',
    description:
      'Screen Cape Town sectional title schemes for Participation Quota integrity, Exclusive Use Area risks, independent MPRA GV2025 unit municipal rates, and unit-level due-diligence dossiers.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [searchParams] = useSearchParams();

  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';
  const initialScheme = searchParams.get('scheme')?.trim() ?? '';
  const initialSection = searchParams.get('section')?.trim() ?? '';
  const initialValParam = searchParams.get('val')?.trim() ?? '';
  const parsedInitialVal = Number(initialValParam);
  const initialValuationStr =
    initialValParam && Number.isFinite(parsedInitialVal) && parsedInitialVal > 0
      ? String(Math.round(parsedInitialVal))
      : String(DEFAULT_UNIT_VALUATION_ZAR);

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [sg26Hint, setSg26Hint] = useState<string>('');
  const [schemeInput, setSchemeInput] = useState<string>(initialScheme);
  const [sectionInput, setSectionInput] = useState<string>(initialSection);

  const [rawUnitValuation, setRawUnitValuation] = useState<string>(initialValuationStr);
  const [valuationTouched, setValuationTouched] = useState<boolean>(false);
  const [unitUseZoning, setUnitUseZoning] = useState<string>(UNIT_USE_OPTIONS[0].value);

  const [previewResponse, setPreviewResponse] = useState<PublicSectionalSchemePreviewResponse | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');

  const requestIdRef = useRef<number>(0);

  const trimmedValuation = rawUnitValuation.trim();
  const parsedValuation = trimmedValuation === '' ? Number.NaN : Number(trimmedValuation);
  const isValuationEmpty = trimmedValuation === '';
  const isValuationInvalid =
    !isValuationEmpty && (!Number.isFinite(parsedValuation) || parsedValuation <= 0);

  const sanityCheck = useMemo(() => {
    if (isValuationEmpty || isValuationInvalid) return null;
    try {
      return checkValuationSanityZar(parsedValuation);
    } catch {
      return null;
    }
  }, [isValuationEmpty, isValuationInvalid, parsedValuation]);

  const unitRates = useMemo(() => {
    if (isValuationEmpty || isValuationInvalid) {
      return calculateSectionalUnitRates(null, unitUseZoning);
    }
    return calculateSectionalUnitRates(parsedValuation, unitUseZoning);
  }, [isValuationEmpty, isValuationInvalid, parsedValuation, unitUseZoning]);

  const handleScreenScheme = useCallback(
    async (overrides?: { parentErfId?: string; schemeNumber?: string }) => {
      const targetParentErf = (overrides?.parentErfId ?? (sg26Hint || erfInput)).trim();
      const targetScheme = (overrides?.schemeNumber ?? schemeInput).trim();

      if (!targetParentErf && !targetScheme) {
        setPreviewError('Enter a parent Erf number, street address, or scheme number (e.g. SS 124/2018) to screen.');
        return;
      }

      if (typeof fetch !== 'function') {
        setPreviewError('Live scheme preview is unavailable in this environment. You can still calculate unit rates below.');
        return;
      }

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setIsLoadingPreview(true);
      setPreviewError(null);

      try {
        const params = new URLSearchParams();
        if (targetParentErf) params.set('parentErfId', targetParentErf);
        if (targetScheme) params.set('schemeNumber', targetScheme);
        if (!isValuationEmpty && !isValuationInvalid) {
          params.set('unitValuationZar', String(Math.round(parsedValuation)));
          params.set('zoning', unitUseZoning);
        }

        const res = await fetch(resolveApiUrl(`/api/public/schemes/preview?${params.toString()}`));
        if (requestIdRef.current !== requestId) return;

        let payload: Record<string, unknown> = {};
        try {
          payload = (await res.json()) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (res.status === 429) {
          setPreviewError('Too many preview requests right now. Please wait a minute and try again.');
          return;
        }

        if (res.status === 400) {
          setPreviewError(
            typeof payload.error === 'string'
              ? payload.error
              : 'Enter a valid parent Erf number or scheme number to preview.'
          );
          return;
        }

        if (res.status === 503 || !res.ok) {
          setPreviewError(
            typeof payload.error === 'string'
              ? payload.error
              : 'Sectional title register is temporarily unavailable. You can still calculate independent unit rates below.'
          );
          return;
        }

        const typed = payload as unknown as PublicSectionalSchemePreviewResponse;
        setPreviewResponse(typed);
        if (typed.scheme?.schemeNumber && !schemeInput.trim()) {
          setSchemeInput(typed.scheme.schemeNumber);
        }
      } catch {
        if (requestIdRef.current !== requestId) return;
        setPreviewError(
          'Unable to reach the sectional title preview service right now. You can still calculate independent unit rates below.'
        );
      } finally {
        if (requestIdRef.current === requestId) {
          setIsLoadingPreview(false);
        }
      }
    },
    [erfInput, sg26Hint, schemeInput, isValuationEmpty, isValuationInvalid, parsedValuation, unitUseZoning]
  );

  const openUnitCheckout = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setIsCheckoutOpen(true);
  };

  const resolvedSchemeNumber = previewResponse?.scheme?.schemeNumber || schemeInput.trim();
  const resolvedErfForCheckout = erfInput.trim() || previewResponse?.scheme?.parentErfId || '';
  const tier1Spec = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const pqMeta = previewResponse?.scheme
    ? getPqBadgeMeta(previewResponse.scheme.pqIntegrityStatus)
    : null;

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-5xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Sectional Title Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Free Public Cape Town Apartment Buyer Tool · STSMA &amp; MPRA GV2025
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town Sectional Title Scheme &amp; Unit Rates Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Check sectional title scheme registration status, Participation Quota sum integrity, and
            Exclusive Use Area risks before making an offer — plus estimate monthly municipal rates
            from an independent per-unit GV2025 roll valuation without signing in.
          </p>
        </header>

        {/* Scheme Lookup & Unit Context Section */}
        <section
          aria-labelledby="st-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-1">
            <h2
              id="st-lookup-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <Search className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Screen a Sectional Title Scheme by Street Address, Parent Erf, or Scheme Number
            </h2>
            <p className="text-xs text-fg-secondary">
              Search a Cape Town street address to auto-fill the parent Erf and suburb, or enter the
              parent Erf / registered scheme number directly.
            </p>
          </div>

          <CoctAddressAutocompleteInput
            id="st-street-address"
            label="Search by Cape Town street address (optional)"
            suburbHint={suburbInput}
            variant="editorial"
            onSelectMatch={(match) => {
              setErfInput(match.erfNumber);
              setSuburbInput(match.suburb);
              setSg26Hint(match.sg26Code || '');
              setPreviewError(null);
            }}
          />

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleScreenScheme();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="st-erf-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Parent Erf Number
              </label>
              <input
                id="st-erf-input"
                type="text"
                value={erfInput}
                onChange={(e) => {
                  setErfInput(e.target.value);
                  setSg26Hint('');
                }}
                placeholder="e.g. 1029"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="st-suburb-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Suburb
              </label>
              <input
                id="st-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. Sea Point"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="st-scheme-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Scheme Number
              </label>
              <input
                id="st-scheme-input"
                type="text"
                value={schemeInput}
                onChange={(e) => setSchemeInput(e.target.value)}
                placeholder="e.g. SS 124/2018"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="st-section-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Section Number
              </label>
              <input
                id="st-section-input"
                type="text"
                value={sectionInput}
                onChange={(e) => setSectionInput(e.target.value)}
                placeholder="e.g. 12"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <button
              type="submit"
              disabled={isLoadingPreview}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isLoadingPreview ? 'Screening...' : 'Screen Scheme'}
            </button>
          </form>

          {previewError && (
            <div
              role="alert"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 text-xs text-state-warning flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{previewError}</span>
            </div>
          )}

          {/* Sanitized Scheme Preview Result */}
          {previewResponse && (
            <div
              role="status"
              aria-live="polite"
              data-testid="scheme-preview-result"
              className="rounded-xl border border-border-default bg-muted p-4 sm:p-5 space-y-4"
            >
              {previewResponse.hasSectionalScheme && previewResponse.scheme ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-fg-primary">
                          {previewResponse.scheme.name}
                        </span>
                        <span className="rounded-full border border-border-control bg-elevated px-2.5 py-0.5 text-xs font-mono text-primary-400">
                          {previewResponse.scheme.schemeNumber}
                        </span>
                        <span className="rounded-full border border-state-success/30 bg-state-success-bg px-2.5 py-0.5 text-xs font-semibold text-state-success">
                          {previewResponse.scheme.status}
                        </span>
                      </div>
                      <p className="text-xs text-fg-secondary">
                        Parent Erf Reference: <span className="font-mono">{previewResponse.scheme.parentErfId}</span>
                        {' · '}Registered: {previewResponse.scheme.registrationDate}
                      </p>
                    </div>

                    {pqMeta && (
                      <span
                        data-testid="pq-integrity-badge"
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${pqMeta.classes}`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {pqMeta.label}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border border-border-default bg-elevated p-3">
                      <p className="text-xs text-fg-secondary">Total Registered Sections</p>
                      <p className="text-lg font-bold font-mono text-fg-primary mt-0.5">
                        {previewResponse.scheme.totalSections}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border-default bg-elevated p-3">
                      <p className="text-xs text-fg-secondary">Total Scheme Floor Area</p>
                      <p className="text-lg font-bold font-mono text-fg-primary mt-0.5">
                        {Math.round(previewResponse.scheme.totalFloorAreaSqm).toLocaleString('en-ZA')} m²
                      </p>
                    </div>
                    <div className="rounded-lg border border-border-default bg-elevated p-3">
                      <p className="text-xs text-fg-secondary">Participation Quota Sum</p>
                      <p className="text-lg font-bold font-mono text-fg-primary mt-0.5">
                        {previewResponse.scheme.pqSum.toFixed(6)}
                      </p>
                    </div>
                  </div>

                  {pqMeta && (
                    <p className="text-xs text-fg-secondary">{pqMeta.description}</p>
                  )}
                </>
              ) : (
                <div className="flex items-start gap-2.5 text-xs text-fg-secondary">
                  <Info className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold text-fg-primary">
                      No registered sectional title scheme summary was matched for this query yet.
                    </p>
                    <p>
                      You can still estimate monthly municipal rates from your unit&apos;s
                      independent GV2025 roll valuation below or order a unit-level commercial
                      dossier using your parent Erf, scheme number, and section number.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Main Screener Grid: Unit Rates Estimator + Statutory Disclosures & Checkout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Independent Per-Unit GV2025 Rates Estimator */}
          <section
            aria-labelledby="st-rates-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
          >
            <div className="space-y-1">
              <h2
                id="st-rates-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <Calculator className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Independent Unit Municipal Rates (GV2025)
              </h2>
              <p className="text-xs text-fg-secondary">
                Under Section 10(1) and Section 46 of the Municipal Property Rates Act 6 of 2004,
                each sectional title unit is valued independently on the municipal roll — never
                apportioned from the parent Erf by Participation Quota.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="st-unit-valuation-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Unit Municipal Roll Valuation (ZAR)
              </label>
              <input
                id="st-unit-valuation-input"
                type="number"
                inputMode="numeric"
                min={0}
                step={50000}
                value={rawUnitValuation}
                onChange={(e) => setRawUnitValuation(e.target.value)}
                onBlur={() => setValuationTouched(true)}
                placeholder="e.g. 2400000"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              {valuationTouched && isValuationInvalid && (
                <p role="alert" className="text-xs text-state-error font-medium">
                  Enter a positive municipal valuation in Rands (for example, 2400000).
                </p>
              )}
              {valuationTouched && sanityCheck?.suspicious && (
                <div
                  role="status"
                  className="rounded-lg border border-state-warning/30 bg-state-warning-bg p-3 text-xs text-state-warning space-y-2"
                >
                  <p className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {sanityCheck.reason === 'MILLIONS_SHORTHAND'
                        ? 'That figure looks like shorthand in millions rather than full rands.'
                        : 'Double-check that your unit valuation is entered in full rands.'}
                    </span>
                  </p>
                  {sanityCheck.suggestedZar !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setRawUnitValuation(String(sanityCheck.suggestedZar));
                        setValuationTouched(false);
                      }}
                      className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Use {formatZar(sanityCheck.suggestedZar, WHOLE_ZAR_OPTIONS)} instead
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="st-unit-use-select"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Section Property Category
              </label>
              <select
                id="st-unit-use-select"
                value={unitUseZoning}
                onChange={(e) => setUnitUseZoning(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {UNIT_USE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Live 0ms Rates Result */}
            <div
              data-testid="unit-rates-summary"
              className="rounded-xl border border-border-default bg-muted p-4 space-y-3"
            >
              {unitRates.monthlyRatesZar !== null ? (
                <>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                      Estimated Monthly Rates
                    </span>
                    <span className="text-2xl font-bold font-mono text-primary-400">
                      {formatZar(Math.round(unitRates.monthlyRatesZar), WHOLE_ZAR_OPTIONS)} / mo
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border-default text-xs">
                    <div>
                      <p className="text-fg-secondary">Estimated Annual Rates</p>
                      <p className="font-mono font-semibold text-fg-primary mt-0.5">
                        {formatZar(Math.round(unitRates.monthlyRatesZar * 12), WHOLE_ZAR_OPTIONS)}
                      </p>
                    </div>
                    <div>
                      <p className="text-fg-secondary">Statutory Exemption</p>
                      <p className="font-mono font-semibold text-fg-primary mt-0.5">
                        {formatZar(unitRates.statutoryExemptionZar ?? 0, WHOLE_ZAR_OPTIONS)}
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    {unitRates.ratesEstimate?.advisory} ({unitRates.ratesEstimate?.formula}). Excludes
                    body corporate levies, water, sewerage, and refuse charges.
                  </p>
                </>
              ) : (
                <p className="text-xs text-fg-secondary">
                  Enter an independent per-unit municipal roll valuation above to compute advisory
                  monthly City of Cape Town GV2025 rates.
                </p>
              )}
            </div>
          </section>

          {/* Right Column: Unit-Level Dossier Checkout + STSMA EUA Disclaimer + Pro Roster Gate */}
          <div className="lg:col-span-7 space-y-6">
            {/* Unit-Level Commercial Dossier Checkout Card */}
            <section
              aria-labelledby="st-dossier-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Single-Unit Commercial Dossier · No Subscription Required
                </p>
                <h2
                  id="st-dossier-cta-heading"
                  className="text-lg sm:text-xl font-bold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                  Order a Sealed Unit-Level Due-Diligence Dossier
                </h2>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                Purchase a cryptographically sealed PDF dossier scoped to your specific apartment
                unit ({resolvedSchemeNumber || 'your scheme'}
                {sectionInput.trim() ? `, Section ${sectionInput.trim()}` : ''}) with parent Erf
                cadastral verification, municipal valuation &amp; rates profile, and statutory
                compliance checks.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border-default bg-muted p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-mono text-primary-400 uppercase">
                      {tier1Spec.shortLabel}
                    </p>
                    <h3 className="text-sm font-bold text-fg-primary">{tier1Spec.title}</h3>
                    <p className="text-xs text-fg-secondary leading-relaxed">{tier1Spec.summary}</p>
                  </div>
                  <button
                    type="button"
                    data-testid="order-unit-profile-a"
                    onClick={() => openUnitCheckout('TIER_1_FACTUAL')}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-700 px-4 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier1Spec.shortLabel}
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                <div className="rounded-xl border border-border-default bg-muted p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-mono text-primary-400 uppercase">
                      {tier2Spec.shortLabel}
                    </p>
                    <h3 className="text-sm font-bold text-fg-primary">{tier2Spec.title}</h3>
                    <p className="text-xs text-fg-secondary leading-relaxed">{tier2Spec.summary}</p>
                  </div>
                  <button
                    type="button"
                    data-testid="order-unit-profile-b"
                    onClick={() => openUnitCheckout('TIER_2_FEASIBILITY')}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-primary-500 bg-elevated hover:bg-muted px-4 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier2Spec.shortLabel}
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>

            {/* STSMA Exclusive Use Area (EUA) Statutory Disclosure */}
            <section
              aria-labelledby="st-eua-disclaimer-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-2.5"
            >
              <h2
                id="st-eua-disclaimer-heading"
                className="text-sm font-bold text-fg-primary flex items-center gap-2"
              >
                <ShieldCheck className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Exclusive Use Area (EUA) Statutory Disclosure
              </h2>
              <p data-testid="stsma-eua-disclaimer" className="text-xs text-fg-secondary leading-relaxed">
                {previewResponse?.euaDisclaimer || STSMA_EUA_DISCLAIMER}
              </p>
            </section>

            {/* Full Deeds Unit Roster Tenant-Scoped Upgrade Boundary */}
            <section
              aria-labelledby="st-roster-boundary-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3"
            >
              <h2
                id="st-roster-boundary-heading"
                className="text-sm font-bold text-fg-primary flex items-center gap-2"
              >
                <Lock className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Need the Full Scheme Unit Roster &amp; Door Schedule?
              </h2>
              <p className="text-xs text-fg-secondary leading-relaxed">
                City of Cape Town Deeds Office sectional title unit rosters, individual door lists,
                floor areas, and unit-by-unit Participation Quota schedules are tenant-scoped for
                Pro and Team subscribers and are never publicly redistributed on guest pages.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/sign-up"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-700 px-4 py-2 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Start Pro / Team Trial
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </Link>
                <Link
                  to="/#pricing"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas px-4 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Compare Pro &amp; Team Plans
                </Link>
              </div>
            </section>
          </div>
        </div>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Screening results and municipal rates estimates are indicative advisory guidance only
            and do not replace formal Deeds Office title searches, Body Corporate rule inspections,
            or official City of Cape Town valuation notices.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Rates Calculator
            </Link>
            <Link
              to="/str-screener"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              STR Screener
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Privacy Policy
            </Link>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={resolvedErfForCheckout}
            suburb={suburbInput.trim()}
            schemeNumber={resolvedSchemeNumber}
            sectionNumber={sectionInput.trim()}
            user={user}
            initialProfile={checkoutProfile}
          />
        </Suspense>
      )}
    </div>
  );
};
