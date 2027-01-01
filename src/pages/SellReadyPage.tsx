/**
 * ============================================================
 * FILE: src/pages/SellReadyPage.tsx
 * PURPOSE:
 *   Public route (/sell-ready) under PublicLayout allowing Cape Town
 *   property sellers, listing agents, and conveyancers to estimate an
 *   indicative FY2026/27 Section 118 advance rates clearance buffer and
 *   screen the five transfer Compliance Certificates (CoCs) without
 *   signing in.
 *
 * RESPONSIBILITIES:
 *   - Render public-editorial seller compliance screener under PublicLayout
 *   - Compute indicative Section 118 advance rates clearance buffer via
 *     computeSection118ClearanceBuffer() (reusing computeCoctRates)
 *   - Mark fixed water, sanitation, and refuse availability charges as
 *     provisional and excluded from verified numeric totals while
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Compute deterministic 5-CoC readiness checklist via
 *     evaluateTransferCocChecklist() with every citation resolved through
 *     STATUTORY_CITATION_REGISTRY
 *   - Support optional live Erf lookup via GET /api/commercial/lookup/erf
 *     (200, 409 suburb disambiguation, 404, 503 graceful handling)
 *   - Sync shareable URL query parameters (val, cat, months, gas, fence,
 *     water, beetle, erf, suburb) and validate valuation with
 *     checkValuationSanityZar()
 *   - Lazy-load CommercialSnapshotCheckoutModal for TIER_1_FACTUAL and
 *     TIER_2_FEASIBILITY using DOSSIER_TIERS and getPopiaWarrantyNotice()
 *   - Surface conveyancer & agency Team plan CTA from PLAN_CATALOG.team
 *
 * ARCHITECTURE ROLE:
 *   Public supply-side acquisition & advisory tool route ('/sell-ready')
 *   under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SellReadyPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/municipalRatesService (checkValuationSanityZar)
 *   - @/services/permitwise/sellerComplianceScreener
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/utils/sellReadyUrl
 *   - @/utils/ratesCalculatorUrl (inferRatesCategoryFromZoning)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (val, cat, months, gas, fence, water,
 *          beetle, erf, suburb) and optional live erf lookup response
 *   Output: Indicative Section 118 advance rates buffer, 5-CoC checklist
 *           with statutory citations, lazy dossier checkout modal, and
 *           conveyancer Team plan CTA
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Replaced bare /register-tenant Team CTA with shared
 *     resolveSubscriptionPlanCta and isAuthenticatedBillingAdmin helpers.
 *   - 2026-12-30: Created dedicated public /sell-ready seller compliance
 *     screener and citation pack using semantic theme tokens.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier or subscription plan prices; read from
 *     DOSSIER_TIERS and PLAN_CATALOG.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle
 *     boundaries and avoid importing vendor-turf bundles.
 *   - Spell out statutory sections in plain English (no raw section symbols).
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Info,
  Link2,
  Link as LinkIcon,
  MapPin,
  Search,
  Shield,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import { Switch } from '@/components/ui/Switch';
import {
  checkValuationSanityZar,
  type CoctRatesCategory,
} from '@/services/municipalRatesService';
import {
  SELL_READY_ADVANCE_MONTH_OPTIONS,
  SELL_READY_DEFAULT_ADVANCE_MONTHS,
  computeSection118ClearanceBuffer,
  evaluateTransferCocChecklist,
  type SellReadyAdvanceMonths,
  type SellerWaterSupplyType,
  type TransferCocChecklistItem,
} from '@/services/permitwise/sellerComplianceScreener';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import {
  isAuthenticatedBillingAdmin,
  resolveSubscriptionPlanCta,
} from '@/utils/publicCtaRouting';
import { inferRatesCategoryFromZoning } from '@/utils/ratesCalculatorUrl';
import {
  buildSellReadyPath,
  buildSellReadySearchParams,
  parseSellReadyAdvanceMonths,
  parseSellReadyBoolean,
  parseSellReadyCategory,
  parseSellReadyValuation,
  parseSellReadyWaterSource,
} from '@/utils/sellReadyUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEFAULT_VALUATION_ZAR = 3_500_000;
const DEFAULT_CATEGORY: CoctRatesCategory = 'residential';
const DEFAULT_WATER_SOURCE: SellerWaterSupplyType = 'municipal';

interface ResolvedSellerParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

const RATING_CATEGORY_OPTIONS: ReadonlyArray<{ value: CoctRatesCategory; label: string }> = [
  { value: 'residential', label: 'Residential' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'industrial', label: 'Industrial' },
];

const WATER_SOURCE_OPTIONS: ReadonlyArray<{ value: SellerWaterSupplyType; label: string }> = [
  { value: 'municipal', label: 'Municipal Water Only' },
  { value: 'both', label: 'Municipal + Borehole' },
  { value: 'borehole', label: 'Borehole / Off-Grid Only' },
];

function getCocStatusBadgeClasses(status: TransferCocChecklistItem['status']): string {
  switch (status) {
    case 'REQUIRED':
      return 'bg-state-warning-bg text-state-warning border-state-warning/30';
    case 'CONTRACTUAL':
      return 'bg-primary-500/15 text-primary-300 border-primary-500/30';
    case 'VERIFY_CONNECTION':
      return 'bg-state-info-bg text-state-info border-state-info/30';
    case 'NOT_APPLICABLE':
    default:
      return 'bg-muted text-fg-secondary border-border-default';
  }
}

export const SellReadyPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Seller Compliance & Section 118 Clearance Screener — CapeWise GIS',
    description:
      'Estimate your indicative City of Cape Town Section 118 advance rates clearance buffer and screen the five Cape Town property transfer Compliance Certificates before listing.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialValuation = parseSellReadyValuation(searchParams.get('val')) ?? DEFAULT_VALUATION_ZAR;
  const initialCategory = parseSellReadyCategory(searchParams.get('cat')) ?? DEFAULT_CATEGORY;
  const initialMonths =
    parseSellReadyAdvanceMonths(searchParams.get('months')) ?? SELL_READY_DEFAULT_ADVANCE_MONTHS;
  const initialHasGas = parseSellReadyBoolean(searchParams.get('gas')) ?? false;
  const initialHasElectricFence = parseSellReadyBoolean(searchParams.get('fence')) ?? false;
  const initialWaterSource =
    parseSellReadyWaterSource(searchParams.get('water')) ?? DEFAULT_WATER_SOURCE;
  const initialIncludeBeetle = parseSellReadyBoolean(searchParams.get('beetle')) ?? true;
  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';

  const [rawValuation, setRawValuation] = useState<string>(String(initialValuation));
  const [valuationTouched, setValuationTouched] = useState<boolean>(false);
  const [category, setCategory] = useState<CoctRatesCategory>(initialCategory);
  const [advanceMonths, setAdvanceMonths] = useState<SellReadyAdvanceMonths>(initialMonths);
  const [hasGas, setHasGas] = useState<boolean>(initialHasGas);
  const [hasElectricFence, setHasElectricFence] = useState<boolean>(initialHasElectricFence);
  const [waterSource, setWaterSource] = useState<SellerWaterSupplyType>(initialWaterSource);
  const [includeBeetleClause, setIncludeBeetleClause] = useState<boolean>(initialIncludeBeetle);

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedSellerParcel | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [selectedDossierProfile, setSelectedDossierProfile] =
    useState<DossierProfile>('TIER_1_FACTUAL');

  const lookupRequestIdRef = useRef<number>(0);

  const trimmedValuation = rawValuation.trim();
  const parsedValuation = trimmedValuation === '' ? Number.NaN : Number(trimmedValuation);
  const isValuationEmpty = trimmedValuation === '';
  const isValuationInvalid =
    !isValuationEmpty && (!Number.isFinite(parsedValuation) || parsedValuation < 0);

  const sanityCheck = useMemo(() => {
    if (isValuationEmpty || isValuationInvalid) return null;
    try {
      return checkValuationSanityZar(parsedValuation);
    } catch {
      return null;
    }
  }, [isValuationEmpty, isValuationInvalid, parsedValuation]);

  const clearanceEstimate = useMemo(() => {
    if (isValuationEmpty || isValuationInvalid) return null;
    try {
      return computeSection118ClearanceBuffer({
        marketValueZar: parsedValuation,
        category,
        advanceMonths,
      });
    } catch {
      return null;
    }
  }, [isValuationEmpty, isValuationInvalid, parsedValuation, category, advanceMonths]);

  const cocChecklist = useMemo(
    () =>
      evaluateTransferCocChecklist({
        hasGas,
        hasElectricFence,
        waterSource,
        includeBeetleClause,
      }),
    [hasGas, hasElectricFence, waterSource, includeBeetleClause]
  );

  // Sync shareable URL query parameters whenever valid screener state updates
  useEffect(() => {
    if (!clearanceEstimate) return;
    const nextParams = buildSellReadySearchParams({
      val: clearanceEstimate.marketValueZar,
      cat: category,
      months: advanceMonths,
      gas: hasGas,
      fence: hasElectricFence,
      water: waterSource,
      beetle: includeBeetleClause,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    setSearchParams(
      (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
      { replace: true }
    );
  }, [
    clearanceEstimate,
    category,
    advanceMonths,
    hasGas,
    hasElectricFence,
    waterSource,
    includeBeetleClause,
    activeErfNumber,
    activeSuburb,
    setSearchParams,
  ]);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up your City of Cape Town parcel record.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupError(
          'Live parcel lookup is unavailable in this environment. Enter your municipal valuation and rating category manually below.'
        );
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);

      try {
        const params = new URLSearchParams({ erfNumber: erfQuery });
        if (suburbQuery) {
          params.set('suburb', suburbQuery);
        }

        const response = await fetch(`/api/commercial/lookup/erf?${params.toString()}`);
        if (lookupRequestIdRef.current !== requestId) return;

        let payload: Record<string, unknown> = {};
        try {
          payload = (await response.json()) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (response.status === 409) {
          const suburbs = Array.isArray(payload.suburbs)
            ? payload.suburbs.filter(
                (item): item is string => typeof item === 'string' && item.trim().length > 0
              )
            : [];
          if (suburbs.length > 0) {
            setAmbiguousSuburbs(suburbs);
          } else {
            setErfLookupError(
              'Multiple suburbs match this Erf number. Enter a suburb and try again, or continue manually below.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still screen your transfer readiness manually below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or continue manually below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. You can still enter your municipal roll valuation manually below.'
          );
          return;
        }

        const nextErf =
          typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
            ? payload.erfNumber.trim()
            : erfQuery;
        const nextSuburb =
          typeof payload.suburb === 'string' ? payload.suburb.trim() : suburbQuery;
        const nextZoning = typeof payload.zoning === 'string' ? payload.zoning.trim() : '';
        const nextExtent =
          typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
            ? payload.extentM2
            : null;
        const nextAddress = typeof payload.address === 'string' ? payload.address.trim() : '';

        setResolvedParcel({
          erfNumber: nextErf,
          suburb: nextSuburb,
          zoning: nextZoning,
          extentM2: nextExtent,
          address: nextAddress,
        });
        setActiveErfNumber(nextErf);
        setActiveSuburb(nextSuburb);
        setErfInput(nextErf);
        setSuburbInput(nextSuburb);

        if (nextZoning) {
          setCategory(inferRatesCategoryFromZoning(nextZoning));
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupError(
          'Unable to reach City of Cape Town cadastre lookup. You can still complete your seller compliance screen manually below.'
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput]
  );

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const handleApplySuggestedZar = (suggestedZar: number) => {
    setRawValuation(String(suggestedZar));
    setValuationTouched(false);
  };

  const handleCopyShareableLink = async () => {
    if (!clearanceEstimate) return;
    const sharePath = buildSellReadyPath({
      val: clearanceEstimate.marketValueZar,
      cat: category,
      months: advanceMonths,
      gas: hasGas,
      fence: hasElectricFence,
      water: waterSource,
      beetle: includeBeetleClause,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Shareable Link Copied',
        description: 'Copied your /sell-ready seller compliance summary link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this summary.',
        variant: 'destructive',
      });
    }
  };

  const handleOpenCheckout = (profile: DossierProfile) => {
    setSelectedDossierProfile(profile);
    setIsCheckoutOpen(true);
  };

  const tier1Spec = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const teamPlan = PLAN_CATALOG.team;
  const isAuthenticated = Boolean(user);
  const isBillingAdmin = isAuthenticatedBillingAdmin(auth);
  const teamPlanCta = resolveSubscriptionPlanCta(teamPlan, {
    isAuthenticated,
    isBillingAdmin,
  });
  const popiaNotice = getPopiaWarrantyNotice();

  const checkoutMetadata = useMemo(
    () => ({
      workflow: 'seller_pre_listing',
      advanceMonths,
      category,
      requiredCocCount: cocChecklist.requiredCount,
    }),
    [advanceMonths, category, cocChecklist.requiredCount]
  );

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
        <span className="text-fg-secondary">Seller Readiness Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            Free Public Seller &amp; Conveyancer Tool · Section 118 &amp; 5-CoC Pack
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Sell-Ready Compliance &amp; Section 118 Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Estimate your indicative City of Cape Town Section 118 advance rates clearance buffer
            and verify which of the five transfer Compliance Certificates apply before signing a
            listing mandate — no sign-in required.
          </p>
        </header>

        {/* Optional Live Parcel Lookup */}
        <section
          aria-labelledby="sell-ready-erf-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2
                id="sell-ready-erf-lookup-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Optional: Look Up Your Property by Erf Number
              </h2>
              <p className="text-xs text-fg-secondary">
                Prefill your Erf, suburb, and rating category for shareable links and pre-listing
                dossiers, or skip this step and enter your valuation directly below.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleErfLookup();
            }}
            className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="sell-ready-erf-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Erf Number
              </label>
              <input
                id="sell-ready-erf-input"
                type="text"
                value={erfInput}
                onChange={(e) => {
                  setErfInput(e.target.value);
                  setActiveErfNumber(e.target.value.trim());
                }}
                placeholder="e.g. 1234"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sell-ready-suburb-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Suburb (optional)
              </label>
              <input
                id="sell-ready-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => {
                  setSuburbInput(e.target.value);
                  setActiveSuburb(e.target.value.trim());
                }}
                placeholder="e.g. Sea Point, Claremont"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <button
              type="submit"
              disabled={isLookingUpErf}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isLookingUpErf ? 'Looking up...' : 'Look Up Erf'}
            </button>
          </form>

          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 space-y-3"
            >
              <p className="text-xs font-semibold text-state-warning flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Multiple suburbs match Erf {erfInput.trim()}. Select your suburb to continue:
              </p>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburbOption) => (
                  <button
                    key={suburbOption}
                    type="button"
                    onClick={() => handleSelectAmbiguousSuburb(suburbOption)}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburbOption}
                  </button>
                ))}
              </div>
            </div>
          )}

          {erfLookupError && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 text-xs text-state-warning flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{erfLookupError}</span>
            </div>
          )}

          {resolvedParcel && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-success/30 bg-state-success-bg p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-state-success">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Resolved Erf {resolvedParcel.erfNumber}
                  {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
                </span>
                {resolvedParcel.zoning && (
                  <span className="rounded-full border border-state-success/40 bg-elevated px-2.5 py-0.5 font-mono text-fg-primary">
                    Zoning: {resolvedParcel.zoning}
                  </span>
                )}
                {resolvedParcel.extentM2 !== null && (
                  <span className="font-mono text-fg-secondary">
                    Extent: {Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²
                  </span>
                )}
              </div>
              <p className="text-xs text-fg-secondary">
                Enter your City of Cape Town GV2025 municipal valuation roll figure below to
                estimate your Section 118 advance rates clearance buffer.
              </p>
            </div>
          )}
        </section>

        {/* Main Screener Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <section
            aria-labelledby="sell-ready-inputs-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-6"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="sell-ready-inputs-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <Calculator className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Property &amp; Transfer Inputs
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyShareableLink()}
                disabled={!clearanceEstimate}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                Share Link
              </button>
            </div>

            {/* Valuation Roll Input */}
            <div className="space-y-2">
              <label
                htmlFor="sell-ready-valuation-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Municipal Roll Valuation (ZAR)
              </label>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono font-bold text-fg-secondary"
                >
                  R
                </span>
                <input
                  id="sell-ready-valuation-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="50000"
                  value={rawValuation}
                  onChange={(e) => setRawValuation(e.target.value)}
                  onBlur={() => setValuationTouched(true)}
                  placeholder="e.g. 3500000"
                  aria-invalid={valuationTouched && (isValuationEmpty || isValuationInvalid)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas pl-9 pr-4 py-2.5 text-base font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
              <p className="text-xs text-fg-secondary">
                Enter your City of Cape Town GV2025 municipal valuation roll figure in rands.
              </p>

              {valuationTouched && isValuationEmpty && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Enter a municipal roll valuation in ZAR to estimate your Section 118 buffer.
                </div>
              )}

              {valuationTouched && isValuationInvalid && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Enter a valid non-negative rand valuation (for example 3500000).
                </div>
              )}

              {valuationTouched &&
                sanityCheck?.suspicious &&
                sanityCheck.reason === 'MILLIONS_SHORTHAND' &&
                sanityCheck.suggestedZar !== null && (
                  <div className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3 space-y-2">
                    <p className="text-xs text-state-warning font-medium">
                      That figure looks like shorthand in millions rather than full rands.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleApplySuggestedZar(sanityCheck.suggestedZar!)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-3.5 py-2 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Did you mean {formatZar(sanityCheck.suggestedZar, WHOLE_ZAR_OPTIONS)}?
                    </button>
                  </div>
                )}

              {valuationTouched &&
                sanityCheck?.suspicious &&
                sanityCheck.reason === 'UNUSUALLY_LOW_ZAR' && (
                  <div className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3 text-xs text-state-warning flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      This valuation is unusually low for a Cape Town erf. Confirm you entered the
                      full rand amount from your municipal roll notice.
                    </span>
                  </div>
                )}
            </div>

            {/* Rating Category */}
            <fieldset className="space-y-2">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Municipal Rating Category
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {RATING_CATEGORY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={category === option.value}
                    onClick={() => setCategory(option.value)}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      category === option.value
                        ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                        : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>

            {/* Section 118 Advance Collection Window */}
            <fieldset className="space-y-2">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Section 118 Advance Collection Window
              </legend>
              <div className="grid grid-cols-4 gap-2">
                {SELL_READY_ADVANCE_MONTH_OPTIONS.map((months) => (
                  <button
                    key={months}
                    type="button"
                    aria-pressed={advanceMonths === months}
                    onClick={() => setAdvanceMonths(months)}
                    className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs font-mono font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      advanceMonths === months
                        ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                        : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500'
                    }`}
                  >
                    {months} mo
                  </button>
                ))}
              </div>
              <p className="text-xs text-fg-secondary">
                Municipalities collect advance rates covering the clearance certificate validity
                window (typically 2 to 5 months depending on transfer timing).
              </p>
            </fieldset>

            {/* Water Supply Selector */}
            <fieldset className="space-y-2">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Property Water Supply
              </legend>
              <div className="grid grid-cols-1 gap-2">
                {WATER_SOURCE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={waterSource === option.value}
                    onClick={() => setWaterSource(option.value)}
                    className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      waterSource === option.value
                        ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                        : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>

            {/* Property Feature Toggles for CoCs */}
            <fieldset className="space-y-3">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Transfer Certificate Property Features
              </legend>

              <div className="space-y-2.5">
                <label
                  htmlFor="sell-ready-gas-switch"
                  className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    hasGas
                      ? 'border-primary-500 bg-primary-600/15 text-fg-primary'
                      : 'border-border-default bg-canvas text-fg-secondary hover:border-border-control'
                  }`}
                >
                  <span className="text-xs font-semibold">
                    Gas Appliances / Permanent LPG Installation
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold text-fg-secondary">
                      {hasGas ? 'Yes' : 'No'}
                    </span>
                    <Switch
                      id="sell-ready-gas-switch"
                      aria-label="Gas Appliances / Permanent LPG Installation"
                      checked={hasGas}
                      onCheckedChange={setHasGas}
                    />
                  </div>
                </label>

                <label
                  htmlFor="sell-ready-fence-switch"
                  className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    hasElectricFence
                      ? 'border-primary-500 bg-primary-600/15 text-fg-primary'
                      : 'border-border-default bg-canvas text-fg-secondary hover:border-border-control'
                  }`}
                >
                  <span className="text-xs font-semibold">Electric Security Fence Installed</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold text-fg-secondary">
                      {hasElectricFence ? 'Yes' : 'No'}
                    </span>
                    <Switch
                      id="sell-ready-fence-switch"
                      aria-label="Electric Security Fence Installed"
                      checked={hasElectricFence}
                      onCheckedChange={setHasElectricFence}
                    />
                  </div>
                </label>

                <label
                  htmlFor="sell-ready-beetle-switch"
                  className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    includeBeetleClause
                      ? 'border-primary-500 bg-primary-600/15 text-fg-primary'
                      : 'border-border-default bg-canvas text-fg-secondary hover:border-border-control'
                  }`}
                >
                  <span className="text-xs font-semibold">
                    Standard Western Cape Beetle Clause
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold text-fg-secondary">
                      {includeBeetleClause ? 'Included' : 'Excluded'}
                    </span>
                    <Switch
                      id="sell-ready-beetle-switch"
                      aria-label="Standard Western Cape Beetle Clause"
                      checked={includeBeetleClause}
                      onCheckedChange={setIncludeBeetleClause}
                    />
                  </div>
                </label>
              </div>
            </fieldset>
          </section>

          {/* Right Column: Section 118 Buffer + 5-CoC Checklist + CTAs */}
          <div className="lg:col-span-7 space-y-6">
            {/* Section 118 Indicative Advance Rates Buffer Card */}
            <section
              aria-labelledby="sell-ready-section118-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    FY2026/27 Post-SAPOA Property Rates · {advanceMonths}-Month Advance Window
                  </p>
                  <h2
                    id="sell-ready-section118-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <ShieldCheck className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    Indicative Section 118 Clearance Buffer
                  </h2>
                </div>
                <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold text-primary-300">
                  0% VAT on Property Rates
                </span>
              </div>

              {clearanceEstimate ? (
                <>
                  <div className="rounded-xl border border-primary-500/30 bg-canvas p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        {clearanceEstimate.advanceMonths}-Month Rates Buffer
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-primary-400 mt-1">
                        {formatZar(clearanceEstimate.verifiedTotalBufferZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">indicative rates only</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Monthly Property Rates
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        {formatZar(clearanceEstimate.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        factor {clearanceEstimate.rates.rateFactor.toFixed(6)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Annual Property Rates
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        {formatZar(clearanceEstimate.annualRatesZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        exempt:{' '}
                        {formatZar(clearanceEstimate.rates.exemptValueZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                    </div>
                  </div>

                  {/* Provisional Fixed Utilities Gating Disclosure */}
                  <div
                    className={`rounded-xl border p-4 text-xs space-y-2 ${
                      clearanceEstimate.fixedUtilitiesProvisional
                        ? 'border-state-warning/30 bg-state-warning-bg text-fg-primary'
                        : 'border-state-success/30 bg-state-success-bg text-fg-primary'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          clearanceEstimate.fixedUtilitiesProvisional
                            ? 'text-state-warning'
                            : 'text-state-success'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="font-bold text-fg-primary">
                          Fixed Water, Sanitation &amp; Refuse Availability Charges:{' '}
                          {clearanceEstimate.fixedUtilitiesProvisional
                            ? 'Provisional — Excluded from Verified Totals'
                            : 'Verified'}
                        </p>
                        <p className="text-fg-secondary leading-relaxed">
                          {clearanceEstimate.utilityScheduleNotice}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Statutory Citation & Advisory Notice */}
                  <div className="rounded-xl border border-border-default bg-canvas p-3.5 text-xs text-fg-secondary space-y-2">
                    <p className="font-mono text-primary-300">
                      Statutory Basis: {clearanceEstimate.citation.fullCitation}
                    </p>
                    <ul className="space-y-1 text-fg-secondary">
                      {clearanceEstimate.disclaimers.map((note) => (
                        <li key={note} className="flex items-start gap-2">
                          <Info
                            className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-border-default bg-canvas p-4 text-xs text-fg-secondary">
                  Enter a valid municipal roll valuation on the left to estimate your FY2026/27
                  Section 118 advance rates clearance buffer.
                </div>
              )}
            </section>

            {/* 5-CoC Readiness Checklist Card */}
            <section
              aria-labelledby="sell-ready-coc-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Cape Town Transfer Readiness · {cocChecklist.summaryLine}
                  </p>
                  <h2
                    id="sell-ready-coc-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <ClipboardCheck
                      className="w-5 h-5 text-primary-400 shrink-0"
                      aria-hidden="true"
                    />
                    Five Transfer Compliance Certificates (CoCs)
                  </h2>
                </div>
              </div>

              <ul className="space-y-3">
                {cocChecklist.items.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-xl border border-border-default bg-canvas p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-fg-primary">{item.title}</h3>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${getCocStatusBadgeClasses(item.status)}`}
                      >
                        {item.statusLabel}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary leading-relaxed">{item.summary}</p>
                    <p className="text-xs text-fg-secondary">{item.actionNote}</p>
                    <p className="text-xs font-mono text-primary-300 pt-1">
                      Citation: {item.citation.fullCitation}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            {/* Seller Pre-Listing Dossier CTA Card (R199 + R450) */}
            <section
              aria-labelledby="sell-ready-dossier-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Seller Pre-Listing Verification Pack
                </p>
                <h2
                  id="sell-ready-dossier-cta-heading"
                  className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                  Order a Sealed Seller Pre-Listing Dossier
                </h2>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                Equip your listing agent, prospective buyers, or transferring conveyancer with a
                sealed City of Cape Town cadastral, zoning, and GV2025 rates pack before going to
                market
                {activeErfNumber
                  ? ` for Erf ${activeErfNumber}${activeSuburb ? ` (${activeSuburb})` : ''}`
                  : ''}
                .
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border-default bg-canvas p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono uppercase tracking-wider text-primary-300">
                      {tier1Spec.shortLabel}
                    </p>
                    <h3 className="text-sm font-bold text-fg-primary">{tier1Spec.title}</h3>
                    <p className="text-xs text-fg-secondary leading-relaxed">{tier1Spec.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenCheckout('TIER_1_FACTUAL')}
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier1Spec.shortLabel} Seller Pack
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono uppercase tracking-wider text-primary-300">
                      {tier2Spec.shortLabel}
                    </p>
                    <h3 className="text-sm font-bold text-fg-primary">{tier2Spec.title}</h3>
                    <p className="text-xs text-fg-secondary leading-relaxed">{tier2Spec.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenCheckout('TIER_2_FEASIBILITY')}
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-primary-500/60 bg-primary-600/15 hover:bg-primary-600/25 px-4 py-2.5 text-xs font-bold text-primary-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier2Spec.shortLabel} Feasibility Pack
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-border-default bg-canvas p-3 text-xs text-fg-secondary flex items-start gap-2">
                <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{popiaNotice}</span>
              </div>
            </section>

            {/* Conveyancer & Listing Agency Team Plan CTA Card */}
            <section
              aria-labelledby="sell-ready-conveyancer-cta-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-primary-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                    For Conveyancers &amp; Listing Agencies · {teamPlan.name} Plan
                  </p>
                  <h2
                    id="sell-ready-conveyancer-cta-heading"
                    className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <Users className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    Manage Mandate &amp; Transfer Files in One Workspace
                  </h2>
                </div>
                <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold text-primary-300">
                  {formatZar(teamPlan.monthlyPriceZar, WHOLE_ZAR_OPTIONS)} / month
                </span>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                {teamPlan.tagline} Onboard up to{' '}
                <strong className="text-fg-primary">{teamPlan.maxUsers} workspace seats</strong>{' '}
                with{' '}
                <strong className="text-fg-primary">
                  {teamPlan.exportQuota} monthly dossier &amp; CSV exports
                </strong>{' '}
                for your transfer secretaries, conveyancers, and listing agents.
              </p>

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-fg-secondary">
                {teamPlan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    to={teamPlanCta.to}
                    data-testid="sell-ready-team-cta"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-2.5 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {teamPlanCta.label}
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/#pricing"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-default bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Compare All Workspace Plans
                  </Link>
                </div>
                <p className="text-xs text-fg-secondary">{teamPlanCta.note}</p>
              </div>
            </section>
          </div>
        </div>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Clearance figures and certificate indicators are advisory estimates only and do not
            replace official City of Cape Town Section 118 clearance certificates, municipal
            valuation notices, or legal advice from a transferring conveyancer.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to={
                clearanceEstimate
                  ? `/rates?val=${Math.round(clearanceEstimate.marketValueZar)}&cat=${category}`
                  : '/rates'
              }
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
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={activeErfNumber}
            suburb={activeSuburb}
            user={user}
            initialProfile={selectedDossierProfile}
            metadata={checkoutMetadata}
          />
        </Suspense>
      )}
    </div>
  );
};
