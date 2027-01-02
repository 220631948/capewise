/**
 * ============================================================
 * FILE: src/pages/WaterResilienceScreenerPage.tsx
 * PURPOSE:
 *   Public route (/water-resilience) under AppRouteShell allowing Cape Town
 *   homeowners, estate buyers, commercial investors, and Western Cape rural
 *   buyers to screen aquifer context, seasonal water-table depth, borehole
 *   legality (City of Cape Town Water By-law Section 14 plumbing CoC and DWS
 *   WARMS / National Water Act Section 21(a)), and FY2024/25 stepped water
 *   and sanitation tariffs with optional borehole capex payback without
 *   signing in, plus lazy-loaded Tier 1 and Tier 2 dossier checkout.
 *
 * RESPONSIBILITIES:
 *   - Render guest-accessible water resilience & borehole screener using
 *     semantic theme tokens from src/index.css
 *   - Compute 0ms client-side screening via screenWaterResilience()
 *   - Support optional live Erf lookup via useCommercialErfLookup
 *     (GET /api/commercial/lookup/erf) with 409 suburb disambiguation,
 *     404 not found, and 503 unavailable graceful handling
 *   - Sync screener inputs (suburb, kl, water, capex, meter, erf, scope)
 *     to shareable URL query parameters with a one-click Copy Share Link action
 *   - Surface explicit provisional notice for FY2026/27 fixed water and
 *     sanitation meter charges while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Render getPopiaWarrantyNotice() verbatim while WD_STAT_01_NO_PI_CLEARED is false
 *   - Lazy-load CommercialSnapshotCheckoutModal for TIER_1_FACTUAL and
 *     TIER_2_FEASIBILITY using DOSSIER_TIERS
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & advisory tool route ('/water-resilience') mounted
 *   under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - WaterResilienceScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/hooks/useCommercialErfLookup
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/waterResilienceScreenerService
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/utils/waterResilienceUrl
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:  URL query params (suburb, kl, water, capex, meter, erf, scope),
 *           interactive form controls, and optional live Erf lookup response
 *   Output: Instant aquifer, drought, compliance, and stepped tariff screening
 *           plus prefilled lazy dossier checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created standalone /water-resilience public screener page.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier prices; read from DOSSIER_TIERS.
 *   - Never duplicate tariff constants; delegate to screenWaterResilience().
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded and avoid @turf/* or
 *     MapLibre imports to preserve public lazy chunk boundaries.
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
  ClipboardCheck,
  Droplets,
  FileCheck2,
  Info,
  Layers,
  Link2,
  Link as LinkIcon,
  Loader2,
  MapPin,
  Search,
  Shield,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  useCommercialErfLookup,
  type CommercialErfLookupMessages,
} from '@/hooks/useCommercialErfLookup';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import {
  DEFAULT_MONTHLY_KL,
  DEFAULT_WATER_METER_SIZE_MM,
  DEFAULT_WATER_SUPPLY_TYPE,
  SUPPORTED_WATER_METER_SIZES_MM,
  detectProvincialWesternCapeMunicipality,
  screenWaterResilience,
  type CoctWaterMeterSizeMm,
  type SellerWaterSupplyType,
  type WaterResilienceScope,
} from '@/services/waterResilienceScreenerService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { formatZar } from '@/utils/formatters';
import {
  buildWaterResiliencePath,
  buildWaterResilienceSearchParams,
  parseWaterResilienceCapex,
  parseWaterResilienceKl,
  parseWaterResilienceMeterSize,
  parseWaterResilienceScope,
  parseWaterResilienceWaterSource,
} from '@/utils/waterResilienceUrl';
import { PublicScreenerHandoffStrip } from '@/components/commercial/PublicScreenerHandoffStrip';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const ZAR_CENTS_OPTIONS = {
  spaceAfterSymbol: true,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const;

const WHOLE_ZAR_OPTIONS = {
  spaceAfterSymbol: true,
} as const;

const QUICK_KL_PRESETS = [6, 10.5, 18, 35, 50] as const;

const SUBURB_PRESETS: ReadonlyArray<{
  label: string;
  suburb: string;
  scope: WaterResilienceScope;
}> = [
  { label: 'Philippi (Cape Flats Aquifer)', suburb: 'Philippi', scope: 'coct' },
  { label: 'Retreat (Keysers Basin)', suburb: 'Retreat', scope: 'coct' },
  { label: 'Claremont (Cape Town)', suburb: 'Claremont', scope: 'coct' },
  { label: 'Sea Point (Atlantic Seaboard)', suburb: 'Sea Point', scope: 'coct' },
  { label: 'Stellenbosch (Provincial)', suburb: 'Stellenbosch', scope: 'provincial' },
];

const WATER_SOURCE_OPTIONS: ReadonlyArray<{
  value: SellerWaterSupplyType;
  label: string;
  hint: string;
}> = [
  {
    value: 'municipal',
    label: 'Municipal Water Only',
    hint: 'Connected to City of Cape Town reticulation only',
  },
  {
    value: 'both',
    label: 'Municipal + Borehole',
    hint: 'Dual supply requiring strict cross-connection separation',
  },
  {
    value: 'borehole',
    label: 'Borehole / Off-Grid Only',
    hint: 'Private groundwater supply; confirm whether a municipal meter remains',
  },
];

const WATER_ERF_LOOKUP_MESSAGES: CommercialErfLookupMessages = {
  missingErf: 'Enter an Erf number to look up your City of Cape Town parcel and suburb.',
  fetchUnavailable:
    'Live parcel lookup is unavailable in this environment. Enter your suburb or town manually below.',
  ambiguousFallback:
    'Multiple suburbs match this Erf number. Select a suburb below or enter your suburb manually.',
  notFound: (erfQuery, suburbQuery) =>
    suburbQuery
      ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can continue screening manually below.`
      : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or continue screening manually below.`,
  serviceUnavailable:
    'City of Cape Town cadastre lookup is temporarily unavailable. You can still enter your suburb and run the water resilience screen below.',
  networkError:
    'Unable to reach City of Cape Town cadastre lookup. You can still enter your suburb and run the water resilience screen below.',
};

function getCocStatusBadgeClasses(status: string): string {
  switch (status) {
    case 'REQUIRED':
      return 'bg-state-warning-bg text-state-warning border-state-warning/30';
    case 'VERIFY_CONNECTION':
      return 'bg-state-info-bg text-state-info border-state-info/30';
    default:
      return 'bg-muted text-fg-secondary border-border-default';
  }
}

function getFloodTierBadgeClasses(tier: string): string {
  switch (tier) {
    case 'Critical':
      return 'bg-state-error-bg text-state-error border-state-error/30';
    case 'High':
      return 'bg-state-warning-bg text-state-warning border-state-warning/30';
    case 'Moderate':
      return 'bg-state-info-bg text-state-info border-state-info/30';
    case 'Low':
      return 'bg-state-success-bg text-state-success border-state-success/30';
    default:
      return 'bg-muted text-fg-secondary border-border-default';
  }
}

export const WaterResilienceScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Water Resilience, Borehole & Tariff Screener — CapeWise GIS',
    description:
      'Screen Cape Town aquifer context, Water By-law Section 14 borehole plumbing compliance, DWS WARMS rules, and FY2024/25 stepped water and sanitation tariffs without signing in.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const publicParcel = useOptionalPublicParcel();

  const initialParcel = resolveInitialPublicParcel(
    {
      erf: searchParams.get('erf'),
      suburb: searchParams.get('suburb'),
    },
    publicParcel?.parcel ?? null
  );
  const initialSuburb = initialParcel.parcel.suburb || 'Claremont';
  const initialErf = initialParcel.parcel.erf || '';
  const initialKl = parseWaterResilienceKl(searchParams.get('kl')) ?? DEFAULT_MONTHLY_KL;
  const initialWater =
    parseWaterResilienceWaterSource(searchParams.get('water')) ?? DEFAULT_WATER_SUPPLY_TYPE;
  const initialCapex = parseWaterResilienceCapex(searchParams.get('capex'));
  const initialMeter =
    parseWaterResilienceMeterSize(searchParams.get('meter')) ?? DEFAULT_WATER_METER_SIZE_MM;
  const initialScope: WaterResilienceScope =
    parseWaterResilienceScope(searchParams.get('scope')) ??
    (detectProvincialWesternCapeMunicipality(initialSuburb) ? 'provincial' : 'coct');

  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [scope, setScope] = useState<WaterResilienceScope>(initialScope);
  const [rawMonthlyKl, setRawMonthlyKl] = useState<string>(String(initialKl));
  const [waterSource, setWaterSource] = useState<SellerWaterSupplyType>(initialWater);
  const [rawCapex, setRawCapex] = useState<string>(
    initialCapex !== undefined && initialCapex > 0 ? String(initialCapex) : ''
  );
  const [meterSizeMm, setMeterSizeMm] = useState<CoctWaterMeterSizeMm>(initialMeter);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [selectedDossierProfile, setSelectedDossierProfile] =
    useState<DossierProfile>('TIER_1_FACTUAL');

  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmedKl = rawMonthlyKl.trim();
  const parsedKl = trimmedKl === '' ? 0 : Number(trimmedKl);
  const isKlValid = Number.isFinite(parsedKl) && parsedKl >= 0 && parsedKl <= 500;
  const effectiveKl = isKlValid ? parsedKl : 0;

  const trimmedCapex = rawCapex.trim();
  const parsedCapex = trimmedCapex === '' ? null : Number(trimmedCapex);
  const isCapexValid =
    parsedCapex === null || (Number.isFinite(parsedCapex) && parsedCapex >= 0);
  const effectiveCapex =
    parsedCapex !== null && isCapexValid && parsedCapex > 0 ? parsedCapex : null;

  const effectiveSuburb = suburbInput.trim() || activeSuburb.trim();

  const screening = useMemo(
    () =>
      screenWaterResilience({
        suburbOrAddress: effectiveSuburb,
        scope,
        monthlyKl: effectiveKl,
        waterSource,
        meterSizeMm,
        boreholeCapexZar: effectiveCapex,
        erfNumber: activeErfNumber || null,
      }),
    [effectiveSuburb, scope, effectiveKl, waterSource, meterSizeMm, effectiveCapex, activeErfNumber]
  );

  const syncUrlParams = useCallback(
    (overrides?: {
      suburb?: string;
      kl?: number;
      water?: SellerWaterSupplyType;
      capex?: number | null;
      meter?: CoctWaterMeterSizeMm;
      erf?: string;
      scope?: WaterResilienceScope;
    }) => {
      const nextParams = buildWaterResilienceSearchParams({
        suburb: overrides?.suburb ?? (effectiveSuburb || null),
        kl: overrides?.kl ?? effectiveKl,
        water: overrides?.water ?? waterSource,
        capex: overrides?.capex !== undefined ? overrides.capex : effectiveCapex,
        meter: overrides?.meter ?? meterSizeMm,
        erf: overrides?.erf ?? (activeErfNumber || null),
        scope: overrides?.scope ?? scope,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    },
    [
      effectiveSuburb,
      effectiveKl,
      waterSource,
      effectiveCapex,
      meterSizeMm,
      activeErfNumber,
      scope,
      setSearchParams,
    ]
  );

  // Debounced URL query synchronization for free-text inputs so 0ms math stays instant
  useEffect(() => {
    if (typeof window === 'undefined' || !isKlValid || !isCapexValid) return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      syncUrlParams();
    }, 400);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [isKlValid, isCapexValid, syncUrlParams]);

  const {
    isLookingUpErf,
    erfLookupError,
    ambiguousSuburbs,
    resolvedParcel,
    handleErfLookup,
  } = useCommercialErfLookup({
    erfInput,
    suburbInput,
    messages: WATER_ERF_LOOKUP_MESSAGES,
    onResolved: (parcel) => {
      setActiveErfNumber(parcel.erfNumber);
      setActiveSuburb(parcel.suburb);
      publicParcel?.setParcel({
        erf: parcel.erfNumber,
        suburb: parcel.suburb || undefined,
        zoning: parcel.zoning || undefined,
        extentM2: parcel.extentM2 ?? undefined,
      });
      if (parcel.suburb) {
        setSuburbInput(parcel.suburb);
        const nextScope: WaterResilienceScope = detectProvincialWesternCapeMunicipality(
          parcel.suburb
        )
          ? 'provincial'
          : 'coct';
        setScope(nextScope);
        syncUrlParams({
          erf: parcel.erfNumber,
          suburb: parcel.suburb,
          scope: nextScope,
        });
      } else {
        syncUrlParams({ erf: parcel.erfNumber });
      }
      toast({
        title: 'Parcel Resolved',
        description: `Erf ${parcel.erfNumber}${parcel.suburb ? ` (${parcel.suburb})` : ''} loaded into the water resilience screener.`,
        variant: 'default',
      });
    },
  });

  const handleSuburbChange = (value: string) => {
    setSuburbInput(value);
    setActiveSuburb(value.trim());
    if (detectProvincialWesternCapeMunicipality(value)) {
      setScope('provincial');
    }
  };

  const handleSelectWaterSource = (nextSource: SellerWaterSupplyType) => {
    setWaterSource(nextSource);
    syncUrlParams({ water: nextSource });
  };

  const handleSelectScope = (nextScope: WaterResilienceScope) => {
    setScope(nextScope);
    syncUrlParams({ scope: nextScope });
  };

  const handleSelectMeterSize = (nextMeter: CoctWaterMeterSizeMm) => {
    setMeterSizeMm(nextMeter);
    syncUrlParams({ meter: nextMeter });
  };

  const handleCopyShareLink = async () => {
    const sharePath = buildWaterResiliencePath({
      suburb: effectiveSuburb || null,
      kl: effectiveKl,
      water: waterSource,
      capex: effectiveCapex,
      meter: meterSizeMm,
      erf: activeErfNumber || null,
      scope,
    });
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      }
      toast({
        title: 'Share Link Copied',
        description: 'Water resilience screening parameters copied to your clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Copy Unavailable',
        description: `Copy this link manually: ${fullUrl}`,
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
  const popiaNotice = getPopiaWarrantyNotice();
  const { aquiferRisk, droughtGuidance, waterCoc, dwsWarmsChecklist, tariffEstimate } = screening;

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-8 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-6 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Water Resilience &amp; Borehole Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
              <Droplets className="w-4 h-4 shrink-0" aria-hidden="true" />
              Free Public Water &amp; Borehole Screener · Cape Town &amp; Western Cape
            </div>
            <button
              type="button"
              onClick={() => {
                void handleCopyShareLink();
              }}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Link2 className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Copy Share Link
            </button>
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Water Resilience, Borehole Compliance &amp; Tariff Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen regional aquifer and seasonal water-table context, City of Cape Town Water
            By-law Section 14 plumbing CoC rules, DWS WARMS / National Water Act Section 21(a)
            abstraction checklists, and indicative FY2024/25 stepped water and sanitation bills
            instantly — no sign-in required.
          </p>
        </header>

        {/* Optional Live Erf Lookup */}
        <section
          aria-labelledby="water-erf-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="space-y-1">
            <h2
              id="water-erf-lookup-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin
                className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Optional: Look Up Your Property by Erf Number
            </h2>
            <p className="text-xs text-fg-secondary">
              Prefill your suburb and parcel details from the City of Cape Town cadastre for
              dossier checkout, or enter any Cape Town suburb or Western Cape town manually below.
            </p>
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
                htmlFor="water-erf-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Erf Number
              </label>
              <input
                id="water-erf-input"
                type="text"
                inputMode="numeric"
                value={erfInput}
                onChange={(e) => {
                  setErfInput(e.target.value);
                  setActiveErfNumber(e.target.value.trim());
                }}
                placeholder="e.g. 4512"
                className="w-full min-h-[42px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="water-suburb-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Suburb or Municipality
              </label>
              <input
                id="water-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => handleSuburbChange(e.target.value)}
                placeholder="e.g. Philippi, Claremont, or Stellenbosch"
                className="w-full min-h-[42px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <button
              type="submit"
              disabled={isLookingUpErf}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-primary-fill px-4 py-2 text-sm font-semibold text-fg-on-primary hover:opacity-95 disabled:opacity-60 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {isLookingUpErf ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Looking up...
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" aria-hidden="true" />
                  Look Up Erf
                </>
              )}
            </button>
          </form>

          {/* Suburb Quick Presets */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-medium text-fg-secondary">Quick presets:</span>
            {SUBURB_PRESETS.map((preset) => (
              <button
                key={preset.suburb}
                type="button"
                onClick={() => {
                  setSuburbInput(preset.suburb);
                  setActiveSuburb(preset.suburb);
                  setScope(preset.scope);
                  syncUrlParams({ suburb: preset.suburb, scope: preset.scope });
                }}
                className="inline-flex min-h-[32px] items-center rounded-full border border-border-control bg-canvas px-3 py-1 text-xs font-medium text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* 409 Suburb Disambiguation */}
          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-4 space-y-2.5"
            >
              <p className="text-xs font-semibold text-state-warning flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Multiple suburbs match Erf {erfInput.trim()}. Choose the correct suburb:
              </p>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    onClick={() => {
                      setSuburbInput(candidate);
                      setActiveSuburb(candidate);
                      void handleErfLookup(erfInput, candidate);
                    }}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-state-warning/40 bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {candidate}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 404 / 503 / Network Lookup Error */}
          {erfLookupError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/30 bg-state-error-bg p-3.5 text-xs text-state-error flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0 whitespace-normal break-words">{erfLookupError}</span>
            </div>
          )}

          {/* 200 Resolved Parcel Badge */}
          {resolvedParcel && (
            <div className="rounded-xl border border-state-success/30 bg-state-success-bg p-3.5 text-xs text-state-success flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-semibold min-w-0 whitespace-normal break-words">
                  Resolved: Erf {resolvedParcel.erfNumber}
                  {resolvedParcel.suburb ? ` (${resolvedParcel.suburb})` : ''}
                  {resolvedParcel.zoning ? ` · Zoning ${resolvedParcel.zoning}` : ''}
                  {resolvedParcel.extentM2 ? ` · ${resolvedParcel.extentM2.toLocaleString('en-ZA')} m²` : ''}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Screening Controls & Live Results Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <section
            aria-labelledby="water-inputs-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-6"
          >
            <h2
              id="water-inputs-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <Calculator
                className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Property Water &amp; Borehole Inputs
            </h2>

            {/* Jurisdiction Mode Toggle */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Screening Jurisdiction
              </span>
              <div
                role="radiogroup"
                aria-label="Screening jurisdiction"
                className="grid grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === 'coct'}
                  onClick={() => handleSelectScope('coct')}
                  className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-semibold text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    scope === 'coct'
                      ? 'border-primary-500 bg-primary-500/10 text-fg-primary'
                      : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted'
                  }`}
                >
                  City of Cape Town Metro
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === 'provincial'}
                  onClick={() => handleSelectScope('provincial')}
                  className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-semibold text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    scope === 'provincial'
                      ? 'border-primary-500 bg-primary-500/10 text-fg-primary'
                      : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted'
                  }`}
                >
                  Provincial Western Cape
                </button>
              </div>
            </div>

            {/* Water Supply Source */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Water Supply Configuration
              </span>
              <div
                role="radiogroup"
                aria-label="Water supply configuration"
                className="space-y-2"
              >
                {WATER_SOURCE_OPTIONS.map((option) => {
                  const isSelected = waterSource === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => handleSelectWaterSource(option.value)}
                      className={`w-full min-h-[48px] rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        isSelected
                          ? 'border-primary-500 bg-primary-500/10 text-fg-primary'
                          : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted'
                      }`}
                    >
                      <span className="block text-sm font-semibold text-fg-primary">
                        {option.label}
                      </span>
                      <span className="block text-xs text-fg-secondary mt-0.5">
                        {option.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Monthly Kiloliters */}
            <div className="space-y-2">
              <label
                htmlFor="water-monthly-kl-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Estimated Monthly Consumption (kl / month)
              </label>
              <input
                id="water-monthly-kl-input"
                type="number"
                min={0}
                max={500}
                step={0.5}
                value={rawMonthlyKl}
                onChange={(e) => setRawMonthlyKl(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              <div className="flex flex-wrap gap-1.5">
                {QUICK_KL_PRESETS.map((klValue) => (
                  <button
                    key={klValue}
                    type="button"
                    onClick={() => {
                      setRawMonthlyKl(String(klValue));
                      syncUrlParams({ kl: klValue });
                    }}
                    className={`min-h-[32px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      effectiveKl === klValue
                        ? 'border-primary-500 bg-primary-500/10 text-fg-primary'
                        : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted'
                    }`}
                  >
                    {klValue} kl
                  </button>
                ))}
              </div>
              {!isKlValid && (
                <p role="alert" className="text-xs text-state-error">
                  Enter a monthly consumption between 0 and 500 kl.
                </p>
              )}
            </div>

            {/* Meter Size Selector */}
            <div className="space-y-1.5">
              <label
                htmlFor="water-meter-size-select"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Municipal Water Meter Size (mm)
              </label>
              <select
                id="water-meter-size-select"
                value={meterSizeMm}
                onChange={(e) =>
                  handleSelectMeterSize(Number(e.target.value) as CoctWaterMeterSizeMm)
                }
                className="w-full min-h-[42px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {SUPPORTED_WATER_METER_SIZES_MM.map((size) => (
                  <option key={size} value={size}>
                    {size} mm domestic connection
                  </option>
                ))}
              </select>
            </div>

            {/* Optional Borehole Capex */}
            <div className="space-y-1.5">
              <label
                htmlFor="water-borehole-capex-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Optional Borehole &amp; Filtration Capex (ZAR)
              </label>
              <input
                id="water-borehole-capex-input"
                type="number"
                min={0}
                max={10000000}
                step={5000}
                value={rawCapex}
                onChange={(e) => setRawCapex(e.target.value)}
                placeholder="e.g. 85000"
                className="w-full min-h-[42px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              <p className="text-xs text-fg-secondary">
                Enter an indicative drilling, pump, and tank budget to estimate simple volumetric
                payback.
              </p>
              {!isCapexValid && (
                <p role="alert" className="text-xs text-state-error">
                  Enter a non-negative Rand amount.
                </p>
              )}
            </div>
          </section>

          {/* Right Column: Live Results */}
          <div className="lg:col-span-7 space-y-6">
            {/* 1. Aquifer & Seasonal Water-Table Screening */}
            <section
              aria-labelledby="aquifer-screening-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <h2
                    id="aquifer-screening-heading"
                    className="text-base font-bold text-fg-primary flex items-center gap-2"
                  >
                    <Waves
                      className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                      aria-hidden="true"
                    />
                    Aquifer &amp; Groundwater Context — {screening.locationLabel}
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    {aquiferRisk.isProvincialScreening
                      ? 'Provincial Western Cape Screening Mode (Fail-Closed Groundwater Handling)'
                      : 'City of Cape Town Regional Aquifer & Stormwater Catchment Model'}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${getFloodTierBadgeClasses(
                    aquiferRisk.floodRiskTier
                  )}`}
                >
                  {aquiferRisk.floodRiskTier} Flood Tier
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border-default bg-muted/60 p-3.5 space-y-1 min-w-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Catchment / Aquifer Basin
                  </span>
                  <span className="block text-sm font-bold text-fg-primary whitespace-normal break-words">
                    {aquiferRisk.catchmentName}
                  </span>
                </div>

                <div className="rounded-xl border border-border-default bg-muted/60 p-3.5 space-y-1 min-w-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Seasonal Water-Table Depth
                  </span>
                  <span className="block text-sm font-bold text-fg-primary whitespace-normal break-words">
                    {aquiferRisk.waterTableDepthEstimate}
                  </span>
                  <span className="block text-xs text-fg-secondary">
                    {aquiferRisk.waterTableDepthM !== null
                      ? `Indicative regional depth ~${aquiferRisk.waterTableDepthM} m below ground level`
                      : 'Site hydrogeological verification required (no regional guess applied)'}
                  </span>
                </div>
              </div>

              {aquiferRisk.statutoryWarning && (
                <div className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-3.5 text-xs text-state-warning flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="min-w-0 whitespace-normal break-words">
                    {aquiferRisk.statutoryWarning}
                  </span>
                </div>
              )}

              {aquiferRisk.waterTableAlert && (
                <div className="rounded-xl border border-state-info/40 bg-state-info-bg p-3.5 text-xs text-state-info flex items-start gap-2.5">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="min-w-0 whitespace-normal break-words">
                    {aquiferRisk.waterTableAlert}
                  </span>
                </div>
              )}

              {aquiferRisk.recommendations.length > 0 && (
                <ul className="space-y-1.5 text-xs text-fg-secondary list-disc pl-5">
                  {aquiferRisk.recommendations.map((rec) => (
                    <li key={rec} className="whitespace-normal break-words">
                      {rec}
                    </li>
                  ))}
                </ul>
              )}

              {/* Drought & Water Strategy Resilience Guidance */}
              <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                    <Layers
                      className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400"
                      aria-hidden="true"
                    />
                    Drought &amp; Bulk Water Stress Guidance
                  </span>
                  <span className="text-[11px] font-semibold text-fg-secondary">
                    {droughtGuidance.exposureRating} Exposure · {droughtGuidance.regulatoryConstraintNote}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {droughtGuidance.mitigationRequirement}
                </p>
              </div>
            </section>

            {/* 2. Stepped FY2024/25 Volumetric Tariff & Borehole Payback */}
            <section
              aria-labelledby="tariff-estimate-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2
                    id="tariff-estimate-heading"
                    className="text-base font-bold text-fg-primary flex items-center gap-2"
                  >
                    <Calculator
                      className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                      aria-hidden="true"
                    />
                    Stepped Volumetric Water &amp; Sanitation Estimate (FY{tariffEstimate.fiscalYear})
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Source: {tariffEstimate.tariffSource} · 70% volumetric sanitation ratio
                  </p>
                </div>
              </div>

              {/* KPI Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Monthly Water ({tariffEstimate.monthlyKl} kl)
                  </span>
                  <span className="block text-xl font-bold text-fg-primary">
                    {formatZar(tariffEstimate.monthlyWaterZar, ZAR_CENTS_OPTIONS)}
                  </span>
                </div>
                <div className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Monthly Sanitation ({tariffEstimate.sanitationKl} kl)
                  </span>
                  <span className="block text-xl font-bold text-fg-primary">
                    {formatZar(tariffEstimate.monthlySanitationZar, ZAR_CENTS_OPTIONS)}
                  </span>
                </div>
                <div className="rounded-xl border border-primary-500/40 bg-primary-500/10 p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Verified Volumetric Total
                  </span>
                  <span className="block text-xl font-bold text-fg-primary">
                    {formatZar(tariffEstimate.verifiedMonthlyVolumetricTotalZar, ZAR_CENTS_OPTIONS)}
                    <span className="text-xs font-normal text-fg-secondary"> / mo</span>
                  </span>
                  <span className="block text-[11px] text-fg-secondary">
                    {formatZar(tariffEstimate.verifiedAnnualVolumetricTotalZar, WHOLE_ZAR_OPTIONS)} / year
                  </span>
                </div>
              </div>

              {/* Step Breakdown Table */}
              <div className="overflow-x-auto rounded-xl border border-border-default">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">
                    City of Cape Town FY{tariffEstimate.fiscalYear} stepped volumetric water and
                    sanitation calculation breakdown
                  </caption>
                  <thead className="bg-muted text-fg-secondary uppercase tracking-wider text-[11px]">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Tariff Step
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Volume (kl)
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Rate (ZAR/kl)
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold text-right">
                        Subtotal
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default bg-canvas">
                    {tariffEstimate.waterSteps.map((step) => (
                      <tr key={`water-${step.id}`}>
                        <td className="px-3 py-2 font-medium text-fg-primary">{step.label}</td>
                        <td className="px-3 py-2 text-right text-fg-secondary">
                          {step.klBilled.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right text-fg-secondary">
                          {formatZar(step.rateZarPerKl, ZAR_CENTS_OPTIONS)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-fg-primary">
                          {formatZar(step.costZar, ZAR_CENTS_OPTIONS)}
                        </td>
                      </tr>
                    ))}
                    {tariffEstimate.sanitationSteps.map((step) => (
                      <tr key={`sanitation-${step.id}`}>
                        <td className="px-3 py-2 font-medium text-fg-primary">{step.label}</td>
                        <td className="px-3 py-2 text-right text-fg-secondary">
                          {step.klBilled.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right text-fg-secondary">
                          {formatZar(step.rateZarPerKl, ZAR_CENTS_OPTIONS)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-fg-primary">
                          {formatZar(step.costZar, ZAR_CENTS_OPTIONS)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {tariffEstimate.step3OverflowNote && (
                <p className="text-xs text-fg-secondary flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  <span>{tariffEstimate.step3OverflowNote}</span>
                </p>
              )}

              {/* FY2026/27 Fixed Meter Charges Provisional Gate */}
              <div className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-state-warning flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                    FY{tariffEstimate.fixedCharges.fiscalYear} Fixed Water &amp; Sanitation Meter Charges ({tariffEstimate.fixedCharges.meterSizeMm} mm)
                  </span>
                  <span className="inline-flex items-center rounded-full border border-state-warning/40 bg-elevated px-2.5 py-0.5 text-[11px] font-semibold text-state-warning">
                    {tariffEstimate.fixedCharges.provisionalExcluded
                      ? 'Provisional — Excluded from Verified Totals'
                      : 'Verified Annexure 6'}
                  </span>
                </div>
                <p className="text-xs text-state-warning leading-relaxed">
                  {tariffEstimate.fixedCharges.notice}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs text-fg-secondary">
                  <div className="rounded-lg border border-border-default bg-elevated px-3 py-2">
                    <span className="block font-semibold text-fg-primary">Water Fixed Meter</span>
                    <span>
                      {tariffEstimate.fixedCharges.waterEntry.inclVat !== null
                        ? `${formatZar(tariffEstimate.fixedCharges.waterEntry.inclVat, ZAR_CENTS_OPTIONS)} incl. VAT (provisional portal reference)`
                        : 'Pending Annexure 6 PDF verification'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-border-default bg-elevated px-3 py-2">
                    <span className="block font-semibold text-fg-primary">Sanitation Fixed Meter</span>
                    <span>
                      {tariffEstimate.fixedCharges.sanitationEntry.inclVat !== null
                        ? `${formatZar(tariffEstimate.fixedCharges.sanitationEntry.inclVat, ZAR_CENTS_OPTIONS)} incl. VAT (provisional portal reference)`
                        : 'Pending Annexure 6 PDF verification'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Borehole Capex Payback */}
              {tariffEstimate.payback && (
                <div className="rounded-xl border border-primary-500/30 bg-canvas p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-fg-primary">
                      Indicative Borehole Volumetric Payback
                    </span>
                    <span className="text-sm font-bold text-primary-600 dark:text-primary-400">
                      ~{tariffEstimate.payback.simplePaybackYears} years (
                      {tariffEstimate.payback.simplePaybackMonths} months)
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">
                    Capex {formatZar(tariffEstimate.payback.capexZar, WHOLE_ZAR_OPTIONS)} against{' '}
                    {formatZar(
                      tariffEstimate.payback.estimatedMonthlyVolumetricSavingsZar,
                      ZAR_CENTS_OPTIONS
                    )}
                    /month ({formatZar(tariffEstimate.payback.estimatedAnnualVolumetricSavingsZar, WHOLE_ZAR_OPTIONS)}
                    /year) in verified volumetric charges.
                  </p>
                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    {tariffEstimate.payback.assumptionNote}
                  </p>
                </div>
              )}
            </section>

            {/* 3. Borehole Legality: Water By-law Section 14 & DWS WARMS */}
            <section
              aria-labelledby="water-compliance-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <h2
                id="water-compliance-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <ClipboardCheck
                  className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                  aria-hidden="true"
                />
                Borehole Plumbing &amp; National Water Act Compliance
              </h2>

              {/* City of Cape Town Water By-law Section 14 Plumbing CoC */}
              <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <h3 className="text-sm font-bold text-fg-primary">{waterCoc.title}</h3>
                    <p className="text-[11px] text-fg-secondary">
                      City of Cape Town Water By-law Section 14 · {waterCoc.citation.sourceRef}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${getCocStatusBadgeClasses(
                      waterCoc.status
                    )}`}
                  >
                    {waterCoc.statusLabel}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">{waterCoc.summary}</p>
                <p className="text-xs font-medium text-fg-primary leading-relaxed">
                  Action: {waterCoc.actionNote}
                </p>
              </div>

              {/* DWS WARMS & National Water Act Section 21(a) Checklist */}
              <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-bold text-fg-primary">
                      DWS WARMS &amp; National Water Act Section 21(a) Checklist
                    </h3>
                    <p className="text-[11px] text-fg-secondary">
                      {dwsWarmsChecklist.statute} · Fail-closed verification checklist
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-state-info/40 bg-state-info-bg px-2.5 py-1 text-[11px] font-semibold text-state-info">
                    {aquiferRisk.isProvincialScreening
                      ? 'Required for Provincial Screening'
                      : 'Verify for Borehole Abstraction'}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {dwsWarmsChecklist.advisoryNotice}
                </p>
                <ul className="space-y-2">
                  {dwsWarmsChecklist.items.slice(0, 4).map((item) => (
                    <li
                      key={item.id}
                      className="rounded-lg border border-border-default bg-elevated p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-fg-primary">
                          {item.section} — {item.title}
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                          {item.status === 'verified' ? 'Verified' : 'Unverified'}
                        </span>
                      </div>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        {item.requirement}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </div>
        </div>

        {/* 4. Dossier Checkout CTA (Tier 1 R199 & Tier 2 R450 from DOSSIER_TIERS) */}
        <section
          aria-labelledby="water-dossier-cta-heading"
          className="rounded-2xl border border-border-default bg-elevated p-6 space-y-5"
        >
          <div className="space-y-1.5">
            <h2
              id="water-dossier-cta-heading"
              className="text-lg font-bold text-fg-primary flex items-center gap-2"
            >
              <FileCheck2
                className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
                aria-hidden="true"
              />
              Order an Official CapeWise Property Dossier
            </h2>
            <p className="text-sm text-fg-secondary max-w-3xl">
              Need a sealed property record with cadastral extent, DMS 2015 zoning, GV2025
              valuation, and environmental hazard screening
              {activeErfNumber ? ` for Erf ${activeErfNumber}` : ''}
              {effectiveSuburb ? ` (${effectiveSuburb})` : ''}? Launch instant self-serve checkout
              below.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Tier 1 Card */}
            <div className="rounded-xl border border-border-default bg-canvas p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                    {tier1Spec.shortLabel}
                  </span>
                  <span className="text-xl font-bold text-fg-primary">
                    {formatZar(tier1Spec.priceZar, WHOLE_ZAR_OPTIONS)}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-fg-primary">{tier1Spec.title}</h3>
                <p className="text-xs text-fg-secondary leading-relaxed">{tier1Spec.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCheckout('TIER_1_FACTUAL')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-border-control bg-elevated px-4 py-2.5 text-sm font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Order {tier1Spec.shortLabel}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Tier 2 Card */}
            <div className="rounded-xl border border-primary-500/50 bg-canvas p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                    {tier2Spec.shortLabel}
                  </span>
                  <span className="text-xl font-bold text-fg-primary">
                    {formatZar(tier2Spec.priceZar, WHOLE_ZAR_OPTIONS)}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-fg-primary">{tier2Spec.title}</h3>
                <p className="text-xs text-fg-secondary leading-relaxed">{tier2Spec.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCheckout('TIER_2_FEASIBILITY')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-primary-fill px-4 py-2.5 text-sm font-semibold text-fg-on-primary hover:opacity-95 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Order {tier2Spec.shortLabel}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* POPIA Warranty Notice (WD_STAT_01_NO_PI_CLEARED) */}
          <div className="rounded-xl border border-border-default bg-muted/60 p-3.5 text-xs text-fg-secondary flex items-start gap-2.5">
            <Shield
              className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400"
              aria-hidden="true"
            />
            <span className="min-w-0 whitespace-normal break-words">{popiaNotice}</span>
          </div>
        </section>

        <PublicScreenerHandoffStrip
          currentRoute="/water-resilience"
          parcelOverride={{
            erf: activeErfNumber || null,
            suburb: effectiveSuburb || null,
          }}
        />

        {/* Disclaimers */}
        <footer className="rounded-2xl border border-border-default bg-elevated/60 p-5 space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            Advisory &amp; Statutory Screening Notices
          </h2>
          <ul className="space-y-1.5 text-xs text-fg-secondary list-disc pl-5">
            {screening.disclaimers.map((disclaimer) => (
              <li key={disclaimer} className="whitespace-normal break-words">
                {disclaimer}
              </li>
            ))}
          </ul>
        </footer>
      </div>

      {/* Lazy-loaded Commercial Snapshot Checkout Modal */}
      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={activeErfNumber}
            suburb={effectiveSuburb}
            user={user}
            initialProfile={selectedDossierProfile}
            metadata={{
              source: 'water_resilience_screener',
              waterSource,
              monthlyKl: effectiveKl,
              jurisdictionMode: screening.jurisdictionMode,
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
