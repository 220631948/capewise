/**
 * ============================================================
 * FILE: src/pages/OvervaluationScreenerPage.tsx
 * PURPOSE:
 *   Public route (/objections) providing Cape Town homeowners with an
 *   instant, unauthenticated GV2025 / SV01 overvaluation screener.
 *   Supports optional live City of Cape Town Erf lookup (with 409 suburb
 *   disambiguation and 404/503 manual fallback), FY2026/27 post-SAPOA
 *   monthly/annual/5-year rates savings math, deterministic Objection
 *   Strength verdicts (Strong, Moderate, Weak), and one-click handoff
 *   to CommercialSnapshotCheckoutModal or /app/appeals.
 *
 * RESPONSIBILITIES:
 *   - Render public-accessible overvaluation screener under PublicLayout
 *   - Support shareable URL query params (val, est, cat, erf, suburb)
 *   - Query GET /api/commercial/lookup/erf with 409/404/503 handling
 *   - Delegate post-SAPOA rates math to evaluateOvervaluationScreening()
 *   - Present zero fabricated comparable sales and clear statutory disclaimers
 *   - Launch CommercialSnapshotCheckoutModal (R199 Profile A / R450 Profile B)
 *     or navigate to /app/appeals with preserved valuation query parameters
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/objections') under PublicLayout with .public-editorial
 *   semantic theme tokens and WCAG 2.2 AA accessibility compliance.
 *
 * KEY ELEMENTS:
 *   - OvervaluationScreenerPage (exported React component)
 *   - Erf lookup panel with 409 suburb disambiguation & manual fallback
 *   - Valuation inputs with sanity quick-fix suggestions
 *   - Deterministic Objection Strength verdict & transparent formula breakdown
 *   - Sealed Dossier Checkout Modal & MPRA Section 49 Evidence Pack CTAs
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal
 *   - @/services/SpatialComputationService (checkValuationSanityZar)
 *   - @/utils/overvaluationScreener
 *   - @/utils/ratesCalculatorUrl (inferRatesCategoryFromZoning, buildRatesCalculatorPath)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: URL query params (val, est, cat, erf, suburb) + user inputs +
 *     optional live cadastre lookup from GET /api/commercial/lookup/erf
 *   Output: Deterministic savings & verdict UI, checkout modal handoff,
 *     and /app/appeals prefilled route transition
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created public GV2025 overvaluation screener route (/objections).
 *
 * AI AGENT NOTES:
 *   - Use src/index.css semantic tokens (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default) and
 *     .public-editorial rules; never raw hex or slate/zinc classes.
 *   - Never render <main> or role="main" (PublicLayout owns the main landmark).
 *   - Never fabricate comparable sales or bypass COCT_COMMERCIAL_CLEARANCE_APPROVED.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  FileCheck2,
  Info,
  Link as LinkIcon,
  MapPin,
  RefreshCw,
  Scale,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import type { DossierProfile } from '@/components/commercial/CommercialSnapshotCheckoutModal';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);
import { checkValuationSanityZar } from '@/services/SpatialComputationService';
import { formatZar } from '@/utils/formatters';
import {
  buildRatesCalculatorPath,
  inferRatesCategoryFromZoning,
} from '@/utils/ratesCalculatorUrl';
import {
  buildAppealsHandoffPath,
  buildObjectionsSearchParams,
  COCT_GV2025_METRO_MEDIAN_GROWTH_PCT,
  evaluateOvervaluationScreening,
  parseObjectionsQueryParams,
  type ObjectionStrengthVerdict,
  type ScreenerRatingCategory,
} from '@/utils/overvaluationScreener';

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEFAULT_MUNICIPAL_VALUATION_ZAR = 3_800_000;
const DEFAULT_ESTIMATED_MARKET_VALUE_ZAR = 3_000_000;

interface LiveErfMetadata {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

interface SuburbBenchmark {
  suburb: string;
  medianValueZar: number;
}

function parseInputZar(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed);
}

function getVerdictBadgeClasses(verdict: ObjectionStrengthVerdict): string {
  switch (verdict) {
    case 'STRONG':
      return 'border-state-success/50 bg-state-success/15 text-state-success';
    case 'MODERATE':
      return 'border-state-warning/50 bg-state-warning/15 text-state-warning';
    case 'WEAK':
      return 'border-border-control bg-muted text-fg-secondary';
  }
}

function getVerdictCardBorderClasses(verdict: ObjectionStrengthVerdict): string {
  switch (verdict) {
    case 'STRONG':
      return 'border-state-success/40';
    case 'MODERATE':
      return 'border-state-warning/40';
    case 'WEAK':
      return 'border-border-default';
  }
}

export const OvervaluationScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town GV2025 Overvaluation & Objection Screener — CapeWise GIS',
    description:
      'Screen your City of Cape Town GV2025 or SV01 municipal valuation for overvaluation, estimate FY2026/27 post-SAPOA rates savings, and prepare an MPRA Section 49 objection.',
  });

  const auth = useOptionalAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = useMemo(() => parseObjectionsQueryParams(searchParams), [searchParams]);

  const [municipalInput, setMunicipalInput] = useState<string>(() =>
    String(initialQuery.val ?? DEFAULT_MUNICIPAL_VALUATION_ZAR)
  );
  const [estimatedInput, setEstimatedInput] = useState<string>(() =>
    String(
      initialQuery.est ??
        (initialQuery.val
          ? Math.round(initialQuery.val * 0.82)
          : DEFAULT_ESTIMATED_MARKET_VALUE_ZAR)
    )
  );
  const [gv2022Input, setGv2022Input] = useState<string>(() =>
    initialQuery.gv2022 ? String(initialQuery.gv2022) : ''
  );
  const [category, setCategory] = useState<ScreenerRatingCategory>(
    () => initialQuery.cat ?? 'residential'
  );

  const [municipalTouched, setMunicipalTouched] = useState(false);
  const [estimatedTouched, setEstimatedTouched] = useState(false);

  // Optional Erf lookup state
  const [erfInput, setErfInput] = useState<string>(() => initialQuery.erf ?? '');
  const [suburbInput, setSuburbInput] = useState<string>(() => initialQuery.suburb ?? '');
  const [activeErfNumber, setActiveErfNumber] = useState<string>(() => initialQuery.erf ?? '');
  const [activeSuburb, setActiveSuburb] = useState<string>(() => initialQuery.suburb ?? '');
  const [isLookingUpErf, setIsLookingUpErf] = useState(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [resolvedParcel, setResolvedParcel] = useState<LiveErfMetadata | null>(null);
  const [suburbBenchmark, setSuburbBenchmark] = useState<SuburbBenchmark | null>(null);
  const lookupRequestIdRef = useRef(0);

  // Checkout modal & share feedback state
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  const municipalValuationZar = useMemo(() => parseInputZar(municipalInput), [municipalInput]);
  const estimatedMarketValueZar = useMemo(() => parseInputZar(estimatedInput), [estimatedInput]);
  const gv2022ValuationZar = useMemo(() => parseInputZar(gv2022Input), [gv2022Input]);

  const municipalSanity = useMemo(
    () =>
      municipalValuationZar !== null
        ? checkValuationSanityZar(municipalValuationZar)
        : { suspicious: false, suggestedZar: null, reason: null },
    [municipalValuationZar]
  );

  const estimatedSanity = useMemo(
    () =>
      estimatedMarketValueZar !== null
        ? checkValuationSanityZar(estimatedMarketValueZar)
        : { suspicious: false, suggestedZar: null, reason: null },
    [estimatedMarketValueZar]
  );

  const screeningResult = useMemo(() => {
    if (municipalValuationZar === null || estimatedMarketValueZar === null) {
      return null;
    }
    try {
      return evaluateOvervaluationScreening({
        municipalValuationZar,
        estimatedMarketValueZar,
        category,
        gv2022ValuationZar,
        suburbMedianValuationZar: suburbBenchmark?.medianValueZar ?? null,
        suburbName: suburbBenchmark?.suburb ?? (activeSuburb || null),
      });
    } catch {
      return null;
    }
  }, [
    municipalValuationZar,
    estimatedMarketValueZar,
    category,
    gv2022ValuationZar,
    suburbBenchmark,
    activeSuburb,
  ]);

  // Keep shareable URL query params synced with screening state
  useEffect(() => {
    const nextParams = buildObjectionsSearchParams({
      val: municipalValuationZar,
      est: estimatedMarketValueZar,
      cat: category,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
      gv2022: gv2022ValuationZar,
    });
    setSearchParams(
      (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
      { replace: true }
    );
  }, [
    municipalValuationZar,
    estimatedMarketValueZar,
    category,
    activeErfNumber,
    activeSuburb,
    gv2022ValuationZar,
    setSearchParams,
  ]);

  const fetchSuburbBenchmark = useCallback(async (suburbName: string, requestId: number) => {
    const trimmed = suburbName.trim();
    if (!trimmed || typeof fetch !== 'function') return;
    try {
      const response = await fetch(`/api/suburbs/${encodeURIComponent(trimmed)}`);
      if (!response.ok || lookupRequestIdRef.current !== requestId) return;
      const payload = (await response.json()) as Record<string, unknown>;
      const medianVal = Number(payload.medianValueZar);
      if (Number.isFinite(medianVal) && medianVal > 0 && lookupRequestIdRef.current === requestId) {
        setSuburbBenchmark({
          suburb:
            typeof payload.suburb === 'string' && payload.suburb.trim()
              ? payload.suburb.trim()
              : trimmed,
          medianValueZar: Math.round(medianVal),
        });
      }
    } catch {
      // Suburb benchmark is optional; ignore network failures silently.
    }
  }, []);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up City of Cape Town parcel details.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupError(
          'Live Erf lookup is unavailable in this environment. You can still run a manual valuation check below.'
        );
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);
      setSuburbBenchmark(null);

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
              'Multiple suburbs match this Erf number. Specify a suburb and retry, or continue with manual valuation inputs below.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. Manual valuation screening remains active below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or continue with manual valuation inputs below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. Manual valuation screening remains active below.'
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
        setErfInput(nextErf);
        setSuburbInput(nextSuburb);
        setActiveErfNumber(nextErf);
        setActiveSuburb(nextSuburb);

        if (nextZoning) {
          const inferred = inferRatesCategoryFromZoning(nextZoning);
          setCategory(inferred === 'residential' ? 'residential' : 'commercial');
        }

        if (nextSuburb) {
          void fetchSuburbBenchmark(nextSuburb, requestId);
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupError(
          'Unable to reach the City of Cape Town cadastre lookup service. Manual valuation screening remains active below.'
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, fetchSuburbBenchmark]
  );

  const handleOpenCheckout = useCallback((profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setIsCheckoutOpen(true);
  }, []);

  const handleCopyShareLink = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedShareLink(true);
      window.setTimeout(() => setCopiedShareLink(false), 2500);
    } catch {
      // Clipboard write may be blocked in non-HTTPS contexts
    }
  }, []);

  const appealsHandoffPath = useMemo(
    () =>
      buildAppealsHandoffPath({
        val: municipalValuationZar,
        est: estimatedMarketValueZar,
        cat: category,
        erf: activeErfNumber || erfInput.trim() || null,
        suburb: activeSuburb || suburbInput.trim() || null,
        gv2022: gv2022ValuationZar,
      }),
    [
      municipalValuationZar,
      estimatedMarketValueZar,
      category,
      activeErfNumber,
      erfInput,
      activeSuburb,
      suburbInput,
      gv2022ValuationZar,
    ]
  );

  const ratesCalculatorPath = useMemo(
    () =>
      buildRatesCalculatorPath({
        val: municipalValuationZar,
        cat: category,
        erf: activeErfNumber || erfInput.trim() || null,
        suburb: activeSuburb || suburbInput.trim() || null,
      }),
    [municipalValuationZar, category, activeErfNumber, erfInput, activeSuburb, suburbInput]
  );

  const checkoutErfNumber = activeErfNumber || erfInput.trim();
  const checkoutSuburb = activeSuburb || suburbInput.trim();
  const showPrimaryConversionCtas =
    screeningResult?.verdict === 'STRONG' || screeningResult?.verdict === 'MODERATE';

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 sm:py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-5xl mx-auto flex flex-wrap items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <Link
          to={ratesCalculatorPath}
          className="inline-flex min-h-[44px] items-center hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          Rates Calculator
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-primary">GV2025 Overvaluation Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Scale className="w-4 h-4" aria-hidden="true" />
            Free Public Screening Tool · GV2025 / SV01 · MPRA Section 49
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary font-display">
            Cape Town GV2025 Overvaluation Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Check whether a higher City of Cape Town GV2025 or SV01 municipal valuation justifies
            an MPRA Section 49 objection. Estimate your FY2026/27 post-SAPOA monthly, annual, and
            5-year rates savings with transparent statutory math and zero fabricated comparables.
          </p>
        </header>

        {/* Main 2-Column Screener Workspace */}
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          {/* Left Column: Erf Lookup + Valuation Inputs */}
          <div className="lg:col-span-6 space-y-6">
            {/* Step 1: Optional Live Erf Lookup */}
            <section
              aria-labelledby="erf-lookup-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2
                    id="erf-lookup-heading"
                    className="text-base font-bold text-fg-primary flex items-center gap-2"
                  >
                    <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                    1. Look up your Erf (Optional)
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Pull live City of Cape Town parcel zoning, extent, and suburb context — or skip
                    straight to manual valuation inputs below.
                  </p>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleErfLookup();
                }}
                className="space-y-3"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="screener-erf-input"
                      className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                    >
                      Erf Number
                    </label>
                    <input
                      id="screener-erf-input"
                      type="text"
                      value={erfInput}
                      onChange={(e) => {
                        setErfInput(e.target.value);
                        setActiveErfNumber(e.target.value.trim());
                        setErfLookupError(null);
                      }}
                      placeholder="e.g. 15286"
                      className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 font-mono text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="screener-suburb-input"
                      className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                    >
                      Suburb (Optional)
                    </label>
                    <input
                      id="screener-suburb-input"
                      type="text"
                      value={suburbInput}
                      onChange={(e) => {
                        setSuburbInput(e.target.value);
                        setActiveSuburb(e.target.value.trim());
                      }}
                      placeholder="e.g. CAMPS BAY"
                      className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLookingUpErf}
                  className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-700 px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {isLookingUpErf ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{isLookingUpErf ? 'Looking up Erf...' : 'Look up Erf'}</span>
                </button>
              </form>

              {/* 409 Ambiguous Suburb Disambiguation */}
              {ambiguousSuburbs.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/50 bg-muted p-4 space-y-3"
                >
                  <div className="flex items-start gap-2 text-xs text-fg-primary">
                    <AlertCircle
                      className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      Multiple suburbs match Erf <strong className="font-mono">{erfInput}</strong>.
                      Select your suburb to complete lookup:
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ambiguousSuburbs.map((suburbOption) => (
                      <button
                        key={suburbOption}
                        type="button"
                        onClick={() => {
                          setSuburbInput(suburbOption);
                          setActiveSuburb(suburbOption);
                          void handleErfLookup(erfInput, suburbOption);
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-lg border border-primary-500/50 bg-elevated px-3 py-1.5 text-xs font-semibold text-primary-400 hover:bg-primary-500/15 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        {suburbOption}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 404 / 503 / Validation Alert */}
              {erfLookupError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/40 bg-muted p-3.5 flex items-start gap-2.5 text-xs text-fg-primary"
                >
                  <AlertCircle
                    className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{erfLookupError}</span>
                </div>
              )}

              {/* Resolved Live Cadastre Metadata */}
              {resolvedParcel && (
                <div className="rounded-xl border border-primary-500/30 bg-muted p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <p className="font-semibold text-fg-primary flex items-center gap-1.5">
                        <CheckCircle2
                          className="w-4 h-4 text-state-success shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          Erf {resolvedParcel.erfNumber}
                          {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
                        </span>
                      </p>
                      {resolvedParcel.address && (
                        <p className="text-fg-secondary">{resolvedParcel.address}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      {resolvedParcel.zoning && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-secondary">
                          <Building2 className="w-3 h-3 text-primary-400" aria-hidden="true" />
                          {resolvedParcel.zoning}
                        </span>
                      )}
                      {resolvedParcel.extentM2 !== null && (
                        <span className="inline-flex items-center rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-secondary">
                          {Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="flex items-start gap-1.5 text-[11px] text-fg-secondary border-t border-border-default pt-2">
                    <Info className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Live cadastre metadata confirms parcel identity and zoning without serving
                      bulk municipal valuation roll files. Enter your GV2025/SV01 notice value
                      below.
                    </span>
                  </p>
                </div>
              )}
            </section>

            {/* Step 2: Manual Valuation Inputs */}
            <section
              aria-labelledby="valuation-inputs-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="space-y-1">
                <h2
                  id="valuation-inputs-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <Calculator className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                  2. Enter Municipal &amp; Market Values
                </h2>
                <p className="text-xs text-fg-secondary">
                  Compare your City of Cape Town GV2025/SV01 notice figure against your estimated
                  open-market value.
                </p>
              </div>

              {/* Property Rating Category */}
              <div className="space-y-2">
                <span
                  id="screener-category-label"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Property Rating Category
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="screener-category-label"
                  className="grid grid-cols-2 gap-2.5"
                >
                  {(['residential', 'commercial'] as const).map((option) => {
                    const isSelected = category === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => setCategory(option)}
                        className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold capitalize transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isSelected
                            ? 'border-primary-400 bg-primary-500/20 text-fg-primary'
                            : 'border-border-control bg-muted text-fg-secondary hover:text-fg-primary'
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Municipal Valuation (ZAR) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="screener-municipal-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  GV2025 / SV01 Municipal Valuation (ZAR)
                </label>
                <input
                  id="screener-municipal-input"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step={50000}
                  value={municipalInput}
                  onChange={(e) => setMunicipalInput(e.target.value)}
                  onBlur={() => setMunicipalTouched(true)}
                  placeholder="e.g. 3800000"
                  aria-invalid={municipalTouched && municipalValuationZar === null}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 font-mono text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {municipalTouched && municipalValuationZar === null && (
                  <p role="alert" className="text-xs text-state-error">
                    Enter a positive ZAR municipal valuation from your GV2025 or SV01 notice.
                  </p>
                )}
                {municipalTouched && municipalSanity.suspicious && municipalSanity.suggestedZar && (
                  <button
                    type="button"
                    onClick={() => setMunicipalInput(String(municipalSanity.suggestedZar))}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-primary-500/40 bg-muted px-3 py-1.5 text-xs font-semibold text-primary-400 hover:bg-primary-500/15 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Did you mean {formatZar(municipalSanity.suggestedZar, WHOLE_ZAR_OPTIONS)}?
                  </button>
                )}
              </div>

              {/* Estimated Market Value (ZAR) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="screener-market-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Your Estimated Market Value (ZAR)
                </label>
                <input
                  id="screener-market-input"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step={50000}
                  value={estimatedInput}
                  onChange={(e) => setEstimatedInput(e.target.value)}
                  onBlur={() => setEstimatedTouched(true)}
                  placeholder="e.g. 3000000"
                  aria-invalid={estimatedTouched && estimatedMarketValueZar === null}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 font-mono text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {estimatedTouched && estimatedMarketValueZar === null && (
                  <p role="alert" className="text-xs text-state-error">
                    Enter a positive ZAR estimated open-market value for your property.
                  </p>
                )}
                {estimatedTouched && estimatedSanity.suspicious && estimatedSanity.suggestedZar && (
                  <button
                    type="button"
                    onClick={() => setEstimatedInput(String(estimatedSanity.suggestedZar))}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-primary-500/40 bg-muted px-3 py-1.5 text-xs font-semibold text-primary-400 hover:bg-primary-500/15 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Did you mean {formatZar(estimatedSanity.suggestedZar, WHOLE_ZAR_OPTIONS)}?
                  </button>
                )}
              </div>

              {/* Optional GV2022 Roll Valuation (ZAR) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="screener-gv2022-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Previous GV2022 Roll Value (ZAR, Optional)
                </label>
                <input
                  id="screener-gv2022-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={50000}
                  value={gv2022Input}
                  onChange={(e) => setGv2022Input(e.target.value)}
                  placeholder="Optional — compares jump vs 21.5% metro median"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 font-mono text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <p className="text-[11px] text-fg-secondary">
                  Adding your prior GV2022 value checks whether your roll jump exceeded the{' '}
                  {COCT_GV2025_METRO_MEDIAN_GROWTH_PCT}% Cape Town metro benchmark.
                </p>
              </div>
            </section>
          </div>

          {/* Right Column: Verdict, Savings & Conversion Actions */}
          <div className="lg:col-span-6 space-y-6">
            {screeningResult ? (
              <>
                {/* Verdict Card */}
                <section
                  aria-labelledby="verdict-heading"
                  className={`rounded-2xl border bg-elevated p-5 sm:p-6 space-y-5 ${getVerdictCardBorderClasses(
                    screeningResult.verdict
                  )}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <span className="block text-xs font-mono uppercase tracking-wider text-fg-secondary">
                        Objection Strength Verdict
                      </span>
                      <h2
                        id="verdict-heading"
                        className="text-xl sm:text-2xl font-extrabold text-fg-primary font-display"
                      >
                        {screeningResult.verdictLabel} Objection Case
                      </h2>
                    </div>
                    <span
                      data-testid="objection-verdict-badge"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider ${getVerdictBadgeClasses(
                        screeningResult.verdict
                      )}`}
                    >
                      {screeningResult.verdict === 'STRONG' ? (
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      ) : screeningResult.verdict === 'MODERATE' ? (
                        <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Info className="w-4 h-4" aria-hidden="true" />
                      )}
                      {screeningResult.verdictLabel}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-fg-primary">
                    {screeningResult.verdictHeadline}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {screeningResult.verdictRationale}
                  </p>

                  {/* Savings KPI Grid */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-border-default bg-muted p-3.5 space-y-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Monthly Savings
                      </span>
                      <span className="block font-mono text-lg sm:text-xl font-bold text-fg-primary">
                        {formatZar(screeningResult.monthlySavingsZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                      <span className="block text-[11px] text-fg-secondary">Post-SAPOA FY2026/27</span>
                    </div>

                    <div className="rounded-xl border border-border-default bg-muted p-3.5 space-y-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Annual Savings
                      </span>
                      <span className="block font-mono text-lg sm:text-xl font-bold text-primary-400">
                        {formatZar(screeningResult.annualSavingsZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                      <span className="block text-[11px] text-fg-secondary">Per municipal tax year</span>
                    </div>

                    <div className="rounded-xl border border-border-default bg-muted p-3.5 space-y-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        5-Year Cycle Savings
                      </span>
                      <span className="block font-mono text-lg sm:text-xl font-bold text-state-success">
                        {formatZar(screeningResult.fiveYearSavingsZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                      <span className="block text-[11px] text-fg-secondary">Across 5-year roll</span>
                    </div>

                    <div className="rounded-xl border border-border-default bg-muted p-3.5 space-y-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Overvaluation Variance
                      </span>
                      <span className="block font-mono text-lg sm:text-xl font-bold text-fg-primary">
                        {screeningResult.variancePct >= 0 ? '+' : ''}
                        {screeningResult.variancePct.toFixed(1)}%
                      </span>
                      <span className="block text-[11px] text-fg-secondary">
                        {formatZar(screeningResult.overvaluationAmountZar, WHOLE_ZAR_OPTIONS)} gap
                      </span>
                    </div>
                  </div>

                  {/* Conversion Actions */}
                  <div className="rounded-xl border border-border-default bg-muted p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                      {showPrimaryConversionCtas
                        ? 'Recommended Next Steps'
                        : 'Optional Verification & Dossier Tools'}
                    </h3>
                    <p className="text-xs text-fg-secondary">
                      {showPrimaryConversionCtas
                        ? 'Lock in your parcel verification record with a sealed dossier or continue into the guided MPRA Section 49 Objection Evidence Pack workflow.'
                        : 'Even with a weak savings case, you can order a sealed cadastral snapshot or review formal MPRA Section 49 grounds if you suspect a factual roll error.'}
                    </p>

                    <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleOpenCheckout('TIER_1_FACTUAL')}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-700 px-4 py-2.5 text-xs font-bold text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <FileCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Order Sealed Dossier (R199 / R450)</span>
                      </button>

                      <Link
                        to={appealsHandoffPath}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-primary-400/60 bg-elevated hover:bg-primary-500/15 px-4 py-2.5 text-xs font-bold text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <span>MPRA Section 49 Objection Pack</span>
                        <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                      </Link>
                    </div>

                    {showPrimaryConversionCtas && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-fg-secondary">
                        <span>
                          Need full feasibility &amp; zoning envelope analysis?{' '}
                          <button
                            type="button"
                            onClick={() => handleOpenCheckout('TIER_2_FEASIBILITY')}
                            className="inline-flex min-h-[44px] items-center font-semibold text-primary-400 hover:text-primary-300 underline underline-offset-4 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                          >
                            Select Profile B (R450)
                          </button>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Share Screening Link */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-3">
                    <span className="text-xs text-fg-secondary">
                      Your inputs are encoded in the URL for bookmarking or sharing.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyShareLink()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 py-1.5 text-xs font-semibold text-fg-primary hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {copiedShareLink ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-state-success" aria-hidden="true" />
                          <span>Link Copied</span>
                        </>
                      ) : (
                        <>
                          <Share2 className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                          <span>Copy Shareable Link</span>
                        </>
                      )}
                    </button>
                  </div>
                </section>

                {/* Transparent Formula Breakdown */}
                <section
                  aria-labelledby="formula-breakdown-heading"
                  className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
                >
                  <div className="space-y-1">
                    <h2
                      id="formula-breakdown-heading"
                      className="text-base font-bold text-fg-primary"
                    >
                      Transparent Formula Breakdown
                    </h2>
                    <p className="text-xs text-fg-secondary">
                      Every figure below is computed directly from City of Cape Town FY2026/27
                      post-SAPOA uniform rating factors. No comparable sales are fabricated.
                    </p>
                  </div>

                  <dl className="divide-y divide-border-default text-xs">
                    {screeningResult.formulaBreakdown.map((row) => (
                      <div key={row.label} className="py-3 first:pt-0 last:pb-0 space-y-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <dt className="font-semibold text-fg-primary">{row.label}</dt>
                          <dd className="font-mono font-bold text-primary-400">{row.value}</dd>
                        </div>
                        <p className="text-[11px] text-fg-secondary">{row.detail}</p>
                      </div>
                    ))}
                  </dl>

                  <ul className="space-y-1.5 border-t border-border-default pt-3 text-[11px] text-fg-secondary leading-relaxed">
                    {screeningResult.disclaimers.map((line, index) => (
                      <li key={index} className="flex items-start gap-1.5">
                        <span aria-hidden="true">•</span>
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            ) : (
              <section
                aria-labelledby="empty-screening-heading"
                className="rounded-2xl border border-border-default bg-elevated p-6 space-y-2"
              >
                <h2 id="empty-screening-heading" className="text-base font-bold text-fg-primary">
                  Enter valid ZAR valuations to calculate savings
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  Provide both your GV2025/SV01 municipal valuation and your estimated market value
                  in ZAR to compute monthly, annual, and 5-year post-SAPOA rates savings and an
                  Objection Strength verdict.
                </p>
              </section>
            )}
          </div>
        </div>

        {/* Statutory Advisory Footer */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Advisory only: estimates do not replace official City of Cape Town municipal valuation
            notices, registered valuer opinions, or legal advice.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to={ratesCalculatorPath}
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {/* Commercial Snapshot Checkout Modal (Profile A R199 / Profile B R450) */}
      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={checkoutErfNumber}
            suburb={checkoutSuburb}
            user={auth?.user ?? null}
            initialProfile={checkoutProfile}
          />
        </Suspense>
      )}
    </div>
  );
};
