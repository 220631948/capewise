/**
 * ============================================================
 * FILE: src/pages/StrScreenerPage.tsx
 * PURPOSE:
 *   Public route (/str-screener) under PublicLayout allowing Cape Town
 *   short-term rental hosts to screen indicative DMS 2015 zoning pathways
 *   and FY2026/27 residential-to-commercial municipal rates shock without
 *   signing in, with a prefilled self-serve checkout path into Tier 2
 *   PermitWise Feasibility Dossiers.
 *
 * RESPONSIBILITIES:
 *   - Render public-editorial STR compliance and rates-shock screener
 *   - Compute 0ms indicative DMS 2015 pathways via screenStrCompliance()
 *   - Compute 0ms FY2026/27 rates shock via computeStrRatesShock()
 *   - Support optional live parcel zoning lookup via GET /api/commercial/lookup/erf
 *     with 409 suburb disambiguation, 404, and 503 graceful handling
 *   - Sync shareable URL query params (val, rooms, resident, zone, erf, suburb)
 *   - Validate valuation on blur and offer checkValuationSanityZar() shorthand fixes
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to TIER_2_FEASIBILITY
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & advisory tool route ('/str-screener') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - StrScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/useToast
 *   - @/services/permitwise/strComplianceScreener
 *   - @/services/SpatialComputationService (checkValuationSanityZar)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/utils/strScreenerUrl
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (val, rooms, resident, zone, erf, suburb)
 *          and optional live erf lookup response
 *   Output: Indicative DMS 2015 pathway, FY2026/27 rates shock, and lazy
 *           Tier 2 dossier checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated all legacy surface-* utility classes to .public-editorial
 *     semantic tokens (bg-canvas, bg-elevated, text-fg-primary, text-fg-secondary,
 *     border-border-default, border-border-control) for ui:tokens gate compliance.
 *   - 2026-12-29: Added Max Paying Guests input, DMS Item 24(a) and 30-consecutive-day
 *     rule guidance, ZONING_UNAVAILABLE styling, and MPBL Section 137 / Section 41 PPA
 *     safe-harbor notice display.
 *   - 2026-12-28: Created dedicated public STR compliance and rates-shock screener.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier prices; read tier copy from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle boundaries.
 *   - Spell out statutory sections in plain English (no raw section symbols).
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  FileCheck2,
  Home,
  Info,
  Link2,
  Link as LinkIcon,
  MapPin,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import { checkValuationSanityZar } from '@/services/SpatialComputationService';
import {
  STR_SUPPORTED_ZONES,
  computeStrRatesShock,
  screenStrCompliance,
} from '@/services/permitwise/strComplianceScreener';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { formatZar } from '@/utils/formatters';
import {
  buildStrScreenerPath,
  buildStrScreenerSearchParams,
  parseStrGuests,
  parseStrResident,
  parseStrRooms,
  parseStrValuation,
  parseStrZone,
} from '@/utils/strScreenerUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEFAULT_VALUATION_ZAR = 5_000_000;
const DEFAULT_GUEST_ROOMS = 4;
const DEFAULT_ZONE_CODE = 'SR1';

interface ResolvedStrParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

export const StrScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Short-Term Rental Compliance & Rates Shock Screener — CapeWise GIS',
    description:
      'Screen indicative City of Cape Town DMS 2015 zoning rules for Airbnb and short-term rentals and estimate your FY2026/27 residential-to-commercial municipal rates shock.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialValuation = parseStrValuation(searchParams.get('val')) ?? DEFAULT_VALUATION_ZAR;
  const initialRooms = parseStrRooms(searchParams.get('rooms')) ?? DEFAULT_GUEST_ROOMS;
  const initialGuests =
    parseStrGuests(searchParams.get('guests')) ?? Math.min(120, Math.max(1, initialRooms * 2));
  const initialResident = parseStrResident(searchParams.get('resident')) ?? true;
  const initialZone = parseStrZone(searchParams.get('zone')) ?? DEFAULT_ZONE_CODE;
  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';

  const [rawValuation, setRawValuation] = useState<string>(String(initialValuation));
  const [valuationTouched, setValuationTouched] = useState<boolean>(false);
  const [guestRooms, setGuestRooms] = useState<number>(initialRooms);
  const [payingGuests, setPayingGuests] = useState<number>(initialGuests);
  const [residentOperator, setResidentOperator] = useState<boolean>(initialResident);
  const [zoneCode, setZoneCode] = useState<string>(initialZone);

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedStrParcel | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const lookupRequestIdRef = useRef<number>(0);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const compliance = useMemo(
    () =>
      screenStrCompliance({
        zoneCode,
        guestRooms,
        payingGuests,
        residentOperator,
      }),
    [zoneCode, guestRooms, payingGuests, residentOperator]
  );

  const ratesShock = useMemo(() => {
    if (isValuationEmpty || isValuationInvalid) return null;
    try {
      return computeStrRatesShock(parsedValuation);
    } catch {
      return null;
    }
  }, [isValuationEmpty, isValuationInvalid, parsedValuation]);

  // Debounced URL query synchronization (>= 2000ms) so 0ms math is never delayed
  useEffect(() => {
    if (typeof window === 'undefined' || !ratesShock) return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildStrScreenerSearchParams({
        val: ratesShock.marketValueZar,
        rooms: guestRooms,
        guests: payingGuests,
        resident: residentOperator,
        zone: zoneCode,
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    }, 2000);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [
    ratesShock,
    guestRooms,
    payingGuests,
    residentOperator,
    zoneCode,
    activeErfNumber,
    activeSuburb,
    setSearchParams,
  ]);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up City of Cape Town base zoning.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupError(
          'Live parcel lookup is unavailable in this environment. Select your base zoning manually below.'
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
              'Multiple suburbs match this Erf number. Enter a suburb and try again, or select your base zoning manually.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still select your base zoning manually below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or select your base zoning manually below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. You can still select your base zoning and enter your municipal roll valuation manually below.'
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

        const parsedZone = parseStrZone(nextZoning);
        if (parsedZone) {
          setZoneCode(parsedZone);
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupError(
          'Unable to reach City of Cape Town cadastre lookup. You can still select your base zoning and calculate your rates shock manually below.'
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
    if (!ratesShock) return;
    const sharePath = buildStrScreenerPath({
      val: ratesShock.marketValueZar,
      rooms: guestRooms,
      guests: payingGuests,
      resident: residentOperator,
      zone: zoneCode,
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
        description: 'Copied your /str-screener scenario link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this screen.',
        variant: 'destructive',
      });
    }
  };

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  const pathwayBadgeClasses =
    compliance.pathway === 'PRIMARY_RIGHT' || compliance.pathway === 'ADDITIONAL_USE'
      ? 'bg-state-success-bg text-state-success border-state-success/30'
      : compliance.pathway === 'CONSENT_REQUIRED' || compliance.pathway === 'ZONING_UNAVAILABLE'
        ? 'bg-state-warning-bg text-state-warning border-state-warning/30'
        : 'bg-state-error-bg text-state-error border-state-error/30';

  const hasCustomZoneInSelect =
    !STR_SUPPORTED_ZONES.some((z) => z.code === zoneCode) && zoneCode.trim().length > 0;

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
        <span className="text-fg-secondary">STR Compliance &amp; Rates Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-control text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Home className="w-4 h-4" aria-hidden="true" />
            Free Public Cape Town Host Tool · DMS 2015 &amp; FY2026/27 Rates
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Short-Term Rental Compliance &amp; Rates Shock Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Check your indicative City of Cape Town DMS 2015 zoning pathway for Airbnb or holiday
            letting and estimate the FY2026/27 residential-to-commercial municipal rates shock in
            under 60 seconds — no sign-in required.
          </p>
        </header>

        {/* Optional Live Parcel Lookup */}
        <section
          aria-labelledby="str-erf-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2
                id="str-erf-lookup-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Optional: Look Up Your Parcel&apos;s Base Zoning by Erf Number
              </h2>
              <p className="text-xs text-fg-secondary">
                Fetch your live City of Cape Town base zoning code automatically, or skip this step
                and choose your zone manually below.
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
                htmlFor="str-erf-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Erf Number
              </label>
              <input
                id="str-erf-input"
                type="text"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 1234"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="str-suburb-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Suburb (optional)
              </label>
              <input
                id="str-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. Sea Point, Camps Bay"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <button
              type="submit"
              disabled={isLookingUpErf}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isLookingUpErf ? 'Looking up...' : 'Look Up Zoning'}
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
                City of Cape Town parcel records do not publish municipal roll valuations. Enter
                your GV2025 municipal valuation roll figure below to calculate your exact rates
                shock.
              </p>
            </div>
          )}
        </section>

        {/* Main Screener Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <section
            aria-labelledby="str-inputs-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-6"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="str-inputs-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <Calculator className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Property &amp; Letting Inputs
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyShareableLink()}
                disabled={!ratesShock}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                Share Link
              </button>
            </div>

            {/* Valuation Roll Input */}
            <div className="space-y-2">
              <label
                htmlFor="str-valuation-input"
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
                  id="str-valuation-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="50000"
                  value={rawValuation}
                  onChange={(e) => setRawValuation(e.target.value)}
                  onBlur={() => setValuationTouched(true)}
                  placeholder="e.g. 5000000"
                  aria-invalid={valuationTouched && (isValuationEmpty || isValuationInvalid)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas pl-9 pr-4 py-2.5 text-base font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
              <p className="text-xs text-fg-secondary">
                Enter your City of Cape Town GV2025 valuation roll figure in rands.
              </p>

              {valuationTouched && isValuationEmpty && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Enter a municipal roll valuation in ZAR to estimate your rates shock.
                </div>
              )}

              {valuationTouched && isValuationInvalid && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Enter a valid non-negative rand valuation (for example 5000000).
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
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 px-3.5 py-2 text-xs font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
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

            {/* Guest Rooms Stepper */}
            <div className="space-y-2">
              <label
                htmlFor="str-rooms-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Guest Bedrooms Let Short-Term
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease guest rooms"
                  onClick={() => setGuestRooms((prev) => Math.max(1, prev - 1))}
                  disabled={guestRooms <= 1}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-primary hover:border-primary-500 disabled:opacity-40 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Minus className="w-4 h-4" aria-hidden="true" />
                </button>
                <input
                  id="str-rooms-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={50}
                  value={guestRooms}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next) && next >= 1 && next <= 50) {
                      setGuestRooms(Math.round(next));
                    }
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-center text-base font-mono font-bold text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <button
                  type="button"
                  aria-label="Increase guest rooms"
                  onClick={() => setGuestRooms((prev) => Math.min(50, prev + 1))}
                  disabled={guestRooms >= 50}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-primary hover:border-primary-500 disabled:opacity-40 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <p className="text-xs text-fg-secondary">
                DMS Item 24(a) caps SR1 Additional Use B&amp;B at 3 guest bedrooms and 6 paying
                guests (transient stays up to 30 consecutive days). Larger or non-resident
                operations require a Section 42(i) Consent Use for a Guest house; DMS Schedule 3
                sets no statutory 6-room ceiling, so larger room counts require town-planner scale
                confirmation.
              </p>
            </div>

            {/* Paying Guests Stepper */}
            <div className="space-y-2">
              <label
                htmlFor="str-guests-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Maximum Paying Guests
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease paying guests"
                  onClick={() => setPayingGuests((prev) => Math.max(1, prev - 1))}
                  disabled={payingGuests <= 1}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-primary hover:border-primary-500 disabled:opacity-40 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Minus className="w-4 h-4" aria-hidden="true" />
                </button>
                <input
                  id="str-guests-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={120}
                  value={payingGuests}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next) && next >= 1 && next <= 120) {
                      setPayingGuests(Math.round(next));
                    }
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-center text-base font-mono font-bold text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <button
                  type="button"
                  aria-label="Increase paying guests"
                  onClick={() => setPayingGuests((prev) => Math.min(120, prev + 1))}
                  disabled={payingGuests >= 120}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-primary hover:border-primary-500 disabled:opacity-40 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <p className="text-xs text-fg-secondary">
                Exceeding 6 paying guests at any one time exceeds DMS Item 24(a) Bed and breakfast
                limits even when letting 3 or fewer bedrooms.
              </p>
            </div>

            {/* Resident Operator Toggle */}
            <fieldset className="space-y-2">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Does the Operator Permanently Reside on the Property?
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={residentOperator}
                  onClick={() => setResidentOperator(true)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    residentOperator
                      ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                      : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500'
                  }`}
                >
                  Yes — Resident Host
                </button>
                <button
                  type="button"
                  aria-pressed={!residentOperator}
                  onClick={() => setResidentOperator(false)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    !residentOperator
                      ? 'border-primary-500 bg-primary-600/20 text-primary-300'
                      : 'border-border-control bg-canvas text-fg-secondary hover:border-primary-500'
                  }`}
                >
                  No — Whole-Home / Off-Site
                </button>
              </div>
            </fieldset>

            {/* Base Zoning Selector */}
            <div className="space-y-2">
              <label
                htmlFor="str-zone-select"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Base Zoning (CoCT DMS 2015)
              </label>
              <select
                id="str-zone-select"
                value={zoneCode}
                onChange={(e) => setZoneCode(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {STR_SUPPORTED_ZONES.map((z) => (
                  <option key={z.code} value={z.code}>
                    {z.label}
                  </option>
                ))}
                {hasCustomZoneInSelect && (
                  <option value={zoneCode}>{zoneCode} (Resolved Parcel Zoning)</option>
                )}
              </select>
            </div>
          </section>

          {/* Right Column: Compliance + Rates Shock + CTA */}
          <div className="lg:col-span-7 space-y-6">
            {/* Indicative DMS 2015 Compliance Pathway Card */}
            <section
              aria-labelledby="str-pathway-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Indicative DMS 2015 Pathway · {compliance.zoneCode}
                  </p>
                  <h2 id="str-pathway-heading" className="text-xl font-extrabold text-fg-primary">
                    {compliance.pathwayLabel}
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${pathwayBadgeClasses}`}
                >
                  {compliance.pathway === 'ADDITIONAL_USE' ||
                  compliance.pathway === 'PRIMARY_RIGHT' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : compliance.pathway === 'CONSENT_REQUIRED' ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {compliance.canonicalUseName}
                </span>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">{compliance.summary}</p>

              <div className="flex flex-wrap gap-2 text-xs font-mono">
                <span className="rounded-lg border border-border-control bg-canvas px-2.5 py-1 text-fg-secondary">
                  Citation: {compliance.statutoryCitation}
                </span>
                {compliance.applicationType && (
                  <span className="rounded-lg border border-border-control bg-canvas px-2.5 py-1 text-primary-300">
                    Pathway: {compliance.applicationType}
                  </span>
                )}
              </div>

              <ul className="space-y-2 text-xs text-fg-secondary pt-1">
                {compliance.conditions.map((condition) => (
                  <li key={condition} className="flex items-start gap-2">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{condition}</span>
                  </li>
                ))}
              </ul>

              <div className="rounded-xl border border-border-default bg-canvas p-3 text-xs text-fg-secondary flex items-start gap-2">
                <Info className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p>Advisory notice: {compliance.disclaimer}</p>
                  <p>{compliance.safeHarborNotice}</p>
                </div>
              </div>
            </section>

            {/* FY2026/27 Residential-to-Commercial Rates Shock Card */}
            <section
              aria-labelledby="str-rates-shock-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    FY2026/27 Post-SAPOA Reclassification Impact
                  </p>
                  <h2
                    id="str-rates-shock-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <TrendingUp className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
                    Residential-to-Commercial Rates Shock
                  </h2>
                </div>
                {ratesShock && (
                  <span className="inline-flex items-center rounded-full border border-state-warning/30 bg-state-warning-bg px-3 py-1 text-xs font-mono font-bold text-state-warning">
                    {ratesShock.baseFactorRatio}x Base Factor Jump
                  </span>
                )}
              </div>

              {ratesShock ? (
                <>
                  {/* Highlighted Shock Summary */}
                  <div className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Annual Rates Shock
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-state-warning mt-1">
                        +{formatZar(ratesShock.annualDeltaZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">additional per year</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Monthly Increase
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        +{formatZar(ratesShock.monthlyDeltaZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">additional per month</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Effective Bill Ratio
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        {ratesShock.effectiveMultiplier !== null
                          ? `${ratesShock.effectiveMultiplier}x`
                          : '—'}
                      </p>
                      <p className="text-xs text-fg-secondary">commercial vs residential</p>
                    </div>
                  </div>

                  {/* Side-by-side Breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
                      <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                        Residential Tariff ({ratesShock.residential.rateFactor.toFixed(6)})
                      </p>
                      <p className="text-xl font-extrabold font-mono text-fg-primary">
                        {formatZar(ratesShock.residential.annualRatesZar, WHOLE_ZAR_OPTIONS)}
                        <span className="text-xs font-normal text-fg-secondary"> / year</span>
                      </p>
                      <p className="text-xs font-mono text-fg-secondary">
                        {formatZar(ratesShock.residential.monthlyRatesZar, WHOLE_ZAR_OPTIONS)} /
                        month
                      </p>
                      <p className="text-xs text-fg-secondary">
                        Residential exemption applied:{' '}
                        <span className="font-mono text-fg-primary">
                          {formatZar(ratesShock.residential.exemptValueZar, WHOLE_ZAR_OPTIONS)}
                        </span>
                      </p>
                    </div>

                    <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
                      <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                        Commercial Tariff ({ratesShock.commercial.rateFactor.toFixed(6)})
                      </p>
                      <p className="text-xl font-extrabold font-mono text-fg-primary">
                        {formatZar(ratesShock.commercial.annualRatesZar, WHOLE_ZAR_OPTIONS)}
                        <span className="text-xs font-normal text-fg-secondary"> / year</span>
                      </p>
                      <p className="text-xs font-mono text-fg-secondary">
                        {formatZar(ratesShock.commercial.monthlyRatesZar, WHOLE_ZAR_OPTIONS)} /
                        month
                      </p>
                      <p className="text-xs text-fg-secondary">
                        Residential exemption applied:{' '}
                        <span className="font-mono text-fg-primary">R 0</span>
                      </p>
                    </div>
                  </div>

                  {/* Residential Exemption Loss Callout */}
                  <div className="rounded-xl border border-border-default bg-canvas p-3.5 text-xs text-fg-secondary space-y-1.5">
                    {ratesShock.residentialExemptionLostZar > 0 ? (
                      <p>
                        <strong className="text-fg-primary">
                          Residential exemption loss:{' '}
                          {formatZar(ratesShock.residentialExemptionLostZar, WHOLE_ZAR_OPTIONS)}
                        </strong>{' '}
                        — Commercial reclassification removes the statutory R 620,000 residential
                        exemption (applicable up to R 8,000,000 roll value) in addition to raising
                        the base rate-in-rand factor from{' '}
                        {ratesShock.residential.rateFactor.toFixed(6)} to{' '}
                        {ratesShock.commercial.rateFactor.toFixed(6)}.
                      </p>
                    ) : (
                      <p>
                        <strong className="text-fg-primary">
                          Above R 8,000,000 residential exemption cap:
                        </strong>{' '}
                        The R 620,000 statutory residential exemption does not apply above R
                        8,000,000, so the reclassification shock is driven directly by the{' '}
                        {ratesShock.baseFactorRatio}x rate-in-rand jump.
                      </p>
                    )}
                    <ul className="space-y-1 text-fg-secondary pt-1">
                      {ratesShock.disclaimers.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-border-default bg-canvas p-4 text-xs text-fg-secondary">
                  Enter a valid municipal roll valuation on the left to calculate your FY2026/27
                  residential-to-commercial rates shock.
                </div>
              )}
            </section>

            {/* Advisory Tier 2 Dossier CTA Card */}
            <section
              aria-labelledby="str-dossier-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Self-Serve Parcel Verification · {tier2Spec.shortLabel}
                </p>
                <h2
                  id="str-dossier-cta-heading"
                  className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                  {tier2Spec.title}
                </h2>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">{tier2Spec.summary}</p>
              <p className="text-xs text-fg-secondary">
                Statutory basis: {tier2Spec.statutoryBasis}. Includes formal parcel extent, DMS
                2015 bulk &amp; setback screening, Section 42 departure indicators, and a
                cryptographically sealed PDF report for your town planner or conveyancer.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsCheckoutOpen(true)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-700 px-5 py-3 text-sm font-bold text-fg-primary shadow-lg shadow-primary-600/20 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Order {tier2Spec.shortLabel} Feasibility Dossier
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
                <Link
                  to={
                    ratesShock
                      ? `/rates?val=${Math.round(ratesShock.marketValueZar)}`
                      : '/rates'
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Open Full Rates Calculator
                </Link>
              </div>
            </section>
          </div>
        </div>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Screening results are indicative advisory estimates only and do not replace formal City
            of Cape Town zoning certificates, town planning advice, or municipal valuation notices.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Rates Calculator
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
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
