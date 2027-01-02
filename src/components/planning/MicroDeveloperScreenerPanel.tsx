/**
 * ============================================================
 * FILE: src/components/planning/MicroDeveloperScreenerPanel.tsx
 * PURPOSE:
 *   Interactive public City of Cape Town Small-Scale Rental Unit (SSRU)
 *   and PT1/PT2 micro-developer yield screener panel supporting optional
 *   guest Erf/Suburb lookup, SR1/SR2/GR1-GR6 bulk capacity screening,
 *   DMS Table 13 PT1/PT2 parking relief, six-service FY 2025/26 MPBL
 *   Item 139 Development Charges with SSRU rebate toggle, editable
 *   client-side rental yield pro-forma, R450 Tier 2 Feasibility Dossier
 *   checkout, and canonical credit-pack / Pro workspace CTAs.
 *
 * RESPONSIBILITIES:
 *   - Evaluate SR1, SR2, and GR1-GR6 inputs via evaluateMicroDeveloperYield()
 *   - Support optional guest parcel prefill via useCommercialErfLookup
 *     (GET /api/commercial/lookup/erf with 409 suburb disambiguation)
 *   - Render itemized six-service MPBL Item 139 DC table with interactive
 *     ssruOrAffordableExemption toggle
 *   - Render editable rental yield pro-forma excluding unverified Annexure 6
 *     fixed utility charges while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Open lazy-loaded CommercialSnapshotCheckoutModal preselected to
 *     TIER_2_FEASIBILITY with micro-developer workflow metadata
 *   - Render canonical credit-pack and Pro workspace CTAs sourced from
 *     listCreditPacks() and listPublicPlans() via @/services/billing/pricingCta helpers
 *   - Keep prominent indicative statutory disclaimers and WD-STAT-01 POPIA notice visible
 *
 * ARCHITECTURE ROLE:
 *   Shared interactive screener panel mounted inside MicroDeveloperScreenerPage
 *   (/micro-developer).
 *
 * KEY ELEMENTS:
 *   - MicroDeveloperScreenerPanel (exported React.FC)
 *   - MicroDeveloperStateSnapshot (interface)
 *   - MicroDeveloperScreenerPanelProps (interface)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/services/planning/microDeveloperYieldScreener
 *   - @/utils/microDeveloperScreenerUrl
 *   - @/utils/secondDwellingScreenerUrl (buildScreenerMapHref)
 *   - @/utils/formatters (formatZar)
 *   - @/hooks/useCommercialErfLookup
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/roles (canManageBilling)
 *   - @/services/billing/planCatalog (listCreditPacks, listPublicPlans)
 *   - @/services/billing/pricingCta (formatMonthlyZar, resolveCreditPackCta, resolveSubscriptionPlanCta)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, SAMPLE_SEA_POINT_PDF_HREF, getPopiaWarrantyNotice)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy-loaded)
 *
 * DATA FLOW:
 *   Input: initial query params (zone, area, gfa, parking, unitSize, sg26, erf, suburb)
 *          + onStateChange callback + optional authOverride for unit tests
 *   Output: Real-time indicative SSRU capacity, parking relief, DC breakdown,
 *           yield payback, URL sync, Tier 2 checkout modal, and workspace CTAs
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Switched pricing CTA helper imports from PricingSection to
 *     @/services/billing/pricingCta and ParkingZone type import to
 *     @/services/permitwise/dmsParkingRequirement to eliminate unused
 *     vendor-motion chunks from /micro-developer.
 *   - 2026-12-31: Created for public /micro-developer SSRU & PT1/PT2 yield screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve chunk boundaries.
 *   - Never hardcode subscription plan, credit-pack, or dossier prices.
 *   - Keep surface-950, white, black, slate-*, zinc-*, indigo-*, and raw hex out of this file.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  Car,
  CheckCircle2,
  Copy,
  FileDown,
  Info,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { ParkingZone } from '@/services/permitwise/dmsParkingRequirement';
import {
  DEFAULT_MICRO_DEVELOPER_INPUT,
  ESTIMATED_PARKING_BAY_CAPEX_ZAR,
  SSRU_NET_TO_GROSS_EFFICIENCY,
  evaluateMicroDeveloperYield,
} from '@/services/planning/microDeveloperYieldScreener';
import {
  MICRO_DEVELOPER_SUPPORTED_ZONES,
  buildMicroDeveloperPath,
  isGeneralResidentialZone,
  isMicroDeveloperSupportedZone,
  type MicroDeveloperZone,
} from '@/utils/microDeveloperScreenerUrl';
import { buildScreenerMapHref } from '@/utils/secondDwellingScreenerUrl';
import { formatZar } from '@/utils/formatters';
import {
  useCommercialErfLookup,
  type CommercialErfLookupMessages,
  type NormalizedCommercialErfParcel,
} from '@/hooks/useCommercialErfLookup';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { canManageBilling } from '@/lib/roles';
import { listCreditPacks, listPublicPlans } from '@/services/billing/planCatalog';
import {
  formatMonthlyZar,
  resolveCreditPackCta,
  resolveSubscriptionPlanCta,
} from '@/services/billing/pricingCta';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface MicroDeveloperStateSnapshot {
  zone: MicroDeveloperZone;
  area: number;
  gfa: number | null;
  parking: ParkingZone;
  unitSize: number;
  sg26?: string;
  erf?: string;
  suburb?: string;
}

export interface MicroDeveloperScreenerPanelProps {
  initialZone?: MicroDeveloperZone;
  initialErfAreaSqm?: number;
  initialExistingGfaSqm?: number;
  initialParkingZone?: ParkingZone;
  initialUnitSizeSqm?: number;
  initialSg26?: string;
  initialErf?: string;
  initialSuburb?: string;
  onStateChange?: (state: MicroDeveloperStateSnapshot) => void;
  /** Optional auth override for isolated unit testing of guest vs billing-admin CTAs. */
  authOverride?: {
    user: { email?: string | null } | null;
    role: string | null;
    hasPermission?: (permission: string) => boolean;
  };
}

const PARKING_ZONE_OPTIONS: ReadonlyArray<{
  value: ParkingZone;
  label: string;
  summary: string;
}> = [
  { value: 'STANDARD', label: 'Standard Area', summary: 'Full DMS Table 13 bay ratio' },
  { value: 'PT1', label: 'PT1 Transit Area', summary: 'Reduced transit-corridor quota' },
  { value: 'PT2', label: 'PT2 High-Access', summary: '0 off-street bays required' },
];

const MICRO_DEV_ERF_LOOKUP_MESSAGES: CommercialErfLookupMessages = {
  missingErf: 'Enter a Cape Town Erf number to prefill site extent and zoning.',
  fetchUnavailable:
    'Live parcel lookup is unavailable in this environment. Select your zoning and erf area manually below.',
  ambiguousFallback: 'Multiple suburbs match this Erf number. Select the correct suburb below.',
  notFound: (erfQuery, suburbQuery) =>
    suburbQuery
      ? `No indexed parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still model your site manually below.`
      : `No indexed parcel found for Erf ${erfQuery}. Try adding a suburb or model your site manually below.`,
  serviceUnavailable:
    'Live City of Cape Town parcel lookup is temporarily unavailable. Manual screening below remains fully active.',
  networkError:
    'Could not reach the parcel lookup service. Manual screening below remains fully active.',
};

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

export const MicroDeveloperScreenerPanel: React.FC<MicroDeveloperScreenerPanelProps> = ({
  initialZone,
  initialErfAreaSqm,
  initialExistingGfaSqm,
  initialParkingZone,
  initialUnitSizeSqm,
  initialSg26,
  initialErf,
  initialSuburb,
  onStateChange,
  authOverride,
}) => {
  const contextAuth = useOptionalAuth();
  const activeUser = authOverride ? authOverride.user : (contextAuth?.user ?? null);
  const activeRole = authOverride ? authOverride.role : (contextAuth?.role ?? null);
  const hasPermission = authOverride?.hasPermission ?? contextAuth?.hasPermission;

  const isAuthenticated = Boolean(activeUser);
  const isBillingAdmin =
    isAuthenticated &&
    (canManageBilling(activeRole) || Boolean(hasPermission?.('billing:manage')));

  const resolvedInitialZone = initialZone ?? DEFAULT_MICRO_DEVELOPER_INPUT.zoningCode;

  // Site & zoning parameters
  const [zoningCode, setZoningCode] = useState<MicroDeveloperZone>(resolvedInitialZone);
  const [erfAreaInput, setErfAreaInput] = useState<string>(
    String(initialErfAreaSqm ?? DEFAULT_MICRO_DEVELOPER_INPUT.erfAreaSqm)
  );
  const [existingGfaInput, setExistingGfaInput] = useState<string>(
    initialExistingGfaSqm !== undefined ? String(initialExistingGfaSqm) : ''
  );
  const [existingUnitsInput, setExistingUnitsInput] = useState<string>(
    isGeneralResidentialZone(resolvedInitialZone) ? '0' : '1'
  );
  const [parkingZone, setParkingZone] = useState<ParkingZone>(
    initialParkingZone ?? DEFAULT_MICRO_DEVELOPER_INPUT.parkingZone
  );
  const [unitSizeInput, setUnitSizeInput] = useState<string>(
    String(initialUnitSizeSqm ?? DEFAULT_MICRO_DEVELOPER_INPUT.averageUnitSizeSqm)
  );

  // Editable pro-forma & DC rebate parameters
  const [buildCostInput, setBuildCostInput] = useState<string>(
    String(DEFAULT_MICRO_DEVELOPER_INPUT.buildCostPerSqmZar)
  );
  const [monthlyRentInput, setMonthlyRentInput] = useState<string>(
    String(DEFAULT_MICRO_DEVELOPER_INPUT.monthlyRentPerUnitZar)
  );
  const [opexRatioInput, setOpexRatioInput] = useState<string>(
    String(DEFAULT_MICRO_DEVELOPER_INPUT.operatingExpenseRatioPct)
  );
  const [ssruExemptionEnabled, setSsruExemptionEnabled] = useState<boolean>(
    DEFAULT_MICRO_DEVELOPER_INPUT.ssruOrAffordableExemption
  );

  // Optional parcel lookup inputs & active parcel context
  const [erfInput, setErfInput] = useState<string>(initialErf ?? '');
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb ?? '');
  const activeSg26 = initialSg26;
  const [activeErf, setActiveErf] = useState<string | undefined>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string | undefined>(initialSuburb);
  const [unsupportedZoneNotice, setUnsupportedZoneNotice] = useState<string | null>(null);

  // Share link & checkout modal state
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const handleParcelResolved = useCallback((parcel: NormalizedCommercialErfParcel) => {
    setActiveErf(parcel.erfNumber || undefined);
    setActiveSuburb(parcel.suburb || undefined);
    if (parcel.erfNumber) setErfInput(parcel.erfNumber);
    if (parcel.suburb) setSuburbInput(parcel.suburb);
    if (typeof parcel.extentM2 === 'number' && parcel.extentM2 > 0) {
      setErfAreaInput(String(Math.round(parcel.extentM2)));
    }
    if (parcel.zoning && isMicroDeveloperSupportedZone(parcel.zoning)) {
      const normalized = parcel.zoning.trim().toUpperCase() as MicroDeveloperZone;
      setZoningCode(normalized);
      setExistingUnitsInput(isGeneralResidentialZone(normalized) ? '0' : '1');
      setUnsupportedZoneNotice(null);
    } else if (parcel.zoning) {
      setUnsupportedZoneNotice(
        `Parcel lookup returned zoning "${parcel.zoning}", which is outside SR1/SR2/GR1-GR6 residential zones. Review the selected residential scenario below or inspect on the Live Map.`
      );
    } else {
      setUnsupportedZoneNotice(
        'Parcel lookup did not return an indexed zoning code. Select your parcel zoning manually below.'
      );
    }
  }, []);

  const {
    isLookingUpErf,
    erfLookupError,
    ambiguousSuburbs,
    resolvedParcel,
    handleErfLookup,
  } = useCommercialErfLookup({
    erfInput,
    suburbInput,
    messages: MICRO_DEV_ERF_LOOKUP_MESSAGES,
    onResolved: handleParcelResolved,
    useResolvedApiUrl: true,
  });

  // Parsed numeric values
  const parsedErfArea = useMemo(() => {
    const n = Number(erfAreaInput.trim());
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }, [erfAreaInput]);

  const parsedExistingGfa = useMemo(() => {
    const trimmed = existingGfaInput.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }, [existingGfaInput]);

  const parsedExistingUnits = useMemo(() => {
    const trimmed = existingUnitsInput.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  }, [existingUnitsInput]);

  const parsedUnitSize = useMemo(() => {
    const n = Number(unitSizeInput.trim());
    return Number.isFinite(n) && n > 0
      ? Math.round(n)
      : DEFAULT_MICRO_DEVELOPER_INPUT.averageUnitSizeSqm;
  }, [unitSizeInput]);

  const parsedBuildCost = useMemo(() => {
    const n = Number(buildCostInput.trim());
    return Number.isFinite(n) && n >= 0
      ? Math.round(n)
      : DEFAULT_MICRO_DEVELOPER_INPUT.buildCostPerSqmZar;
  }, [buildCostInput]);

  const parsedMonthlyRent = useMemo(() => {
    const n = Number(monthlyRentInput.trim());
    return Number.isFinite(n) && n >= 0
      ? Math.round(n)
      : DEFAULT_MICRO_DEVELOPER_INPUT.monthlyRentPerUnitZar;
  }, [monthlyRentInput]);

  const parsedOpexRatio = useMemo(() => {
    const n = Number(opexRatioInput.trim());
    return Number.isFinite(n) && n >= 0
      ? Math.min(100, n)
      : DEFAULT_MICRO_DEVELOPER_INPUT.operatingExpenseRatioPct;
  }, [opexRatioInput]);

  const result = useMemo(
    () =>
      evaluateMicroDeveloperYield({
        zoningCode,
        erfAreaSqm: parsedErfArea,
        existingGfaSqm: parsedExistingGfa,
        existingUnits: parsedExistingUnits,
        parkingZone,
        averageUnitSizeSqm: parsedUnitSize,
        buildCostPerSqmZar: parsedBuildCost,
        monthlyRentPerUnitZar: parsedMonthlyRent,
        operatingExpenseRatioPct: parsedOpexRatio,
        ssruOrAffordableExemption: ssruExemptionEnabled,
      }),
    [
      zoningCode,
      parsedErfArea,
      parsedExistingGfa,
      parsedExistingUnits,
      parkingZone,
      parsedUnitSize,
      parsedBuildCost,
      parsedMonthlyRent,
      parsedOpexRatio,
      ssruExemptionEnabled,
    ]
  );

  // Sync URL query params gently
  useEffect(() => {
    if (!onStateChange) return;
    const timer = setTimeout(() => {
      onStateChange({
        zone: zoningCode,
        area: parsedErfArea > 0 ? parsedErfArea : DEFAULT_MICRO_DEVELOPER_INPUT.erfAreaSqm,
        gfa: parsedExistingGfa > 0 ? parsedExistingGfa : null,
        parking: parkingZone,
        unitSize: parsedUnitSize,
        sg26: activeSg26,
        erf: activeErf,
        suburb: activeSuburb,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [
    onStateChange,
    zoningCode,
    parsedErfArea,
    parsedExistingGfa,
    parkingZone,
    parsedUnitSize,
    activeSg26,
    activeErf,
    activeSuburb,
  ]);

  const mapHref = useMemo(
    () =>
      buildScreenerMapHref({
        erf: activeErf,
        suburb: activeSuburb,
        sg26: activeSg26,
      }),
    [activeErf, activeSuburb, activeSg26]
  );

  const sharePath = useMemo(
    () =>
      buildMicroDeveloperPath({
        zone: zoningCode,
        area: parsedErfArea > 0 ? parsedErfArea : DEFAULT_MICRO_DEVELOPER_INPUT.erfAreaSqm,
        gfa: parsedExistingGfa > 0 ? parsedExistingGfa : null,
        parking: parkingZone,
        unitSize: parsedUnitSize,
        sg26: activeSg26,
        erf: activeErf,
        suburb: activeSuburb,
      }),
    [
      zoningCode,
      parsedErfArea,
      parsedExistingGfa,
      parkingZone,
      parsedUnitSize,
      activeSg26,
      activeErf,
      activeSuburb,
    ]
  );

  const handleCopyShareLink = useCallback(async () => {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const fullUrl = `${origin}${sharePath}`;
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        setCopyStatus('copied');
        setTimeout(() => setCopyStatus('idle'), 2500);
      } else {
        setCopyStatus('error');
      }
    } catch {
      setCopyStatus('error');
    }
  }, [sharePath]);

  const handleLookupSubmit = useCallback(
    (e: React.SyntheticEvent<HTMLFormElement>) => {
      e.preventDefault();
      void handleErfLookup();
    },
    [handleErfLookup]
  );

  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();
  const creditPacks = useMemo(() => listCreditPacks(), []);
  const proPlan = useMemo(
    () => listPublicPlans().find((plan) => plan.id === 'pro') ?? null,
    []
  );
  const proPlanCta = useMemo(
    () =>
      proPlan
        ? resolveSubscriptionPlanCta(proPlan, {
            isAuthenticated,
            isBillingAdmin,
          })
        : null,
    [proPlan, isAuthenticated, isBillingAdmin]
  );

  const checkoutMetadata = useMemo(
    () => ({
      workflow: 'micro_developer_ssru_screener',
      zoningCode: result.capacity.zoningCode,
      erfAreaSqm: result.capacity.erfAreaSqm,
      parkingZone: result.parking.parkingZone,
      averageUnitSizeSqm: result.capacity.averageUnitSizeSqm,
      indicativeNewUnits: result.capacity.indicativeNewUnits,
      ssruOrAffordableExemption: result.dcEstimate.ssruOrAffordableExemption,
    }),
    [result]
  );

  return (
    <div className="space-y-6">
      {/* 1. Optional Guest Erf + Suburb Lookup */}
      <section
        aria-labelledby="micro-dev-lookup-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="micro-dev-lookup-heading" className="text-base font-bold text-fg-primary">
              Optional Parcel Lookup (Erf + Suburb)
            </h2>
            <p className="text-xs text-fg-secondary">
              Prefill site extent and City of Cape Town base zoning from an Erf number, or adjust
              the residential parameters directly below without signing in.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyShareLink}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {copyStatus === 'copied'
              ? 'Scenario link copied'
              : copyStatus === 'error'
              ? 'Copy unavailable'
              : 'Copy share link'}
          </button>
        </div>

        <form onSubmit={handleLookupSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4 space-y-1.5">
            <label htmlFor="micro-dev-erf" className="block text-xs font-semibold text-fg-secondary">
              Erf Number
            </label>
            <input
              id="micro-dev-erf"
              name="erf"
              type="text"
              autoComplete="off"
              placeholder="e.g. 1029"
              value={erfInput}
              onChange={(e) => {
                setErfInput(e.target.value);
                setActiveErf(e.target.value.trim() || undefined);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="sm:col-span-5 space-y-1.5">
            <label htmlFor="micro-dev-suburb" className="block text-xs font-semibold text-fg-secondary">
              Suburb (optional)
            </label>
            <input
              id="micro-dev-suburb"
              name="suburb"
              type="text"
              autoComplete="address-level2"
              placeholder="e.g. Salt River, Woodstock, Retreat"
              value={suburbInput}
              onChange={(e) => {
                setSuburbInput(e.target.value);
                setActiveSuburb(e.target.value.trim() || undefined);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={isLookingUpErf}
              className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover disabled:opacity-60 px-4 py-2 text-sm font-semibold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {isLookingUpErf ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              {isLookingUpErf ? 'Looking up…' : 'Lookup Erf'}
            </button>
          </div>
        </form>

        {erfLookupError && (
          <div
            role="alert"
            className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <span>{erfLookupError}</span>
          </div>
        )}

        {ambiguousSuburbs.length > 0 && (
          <div className="rounded-lg border border-border-default bg-muted/60 p-3 space-y-2">
            <p className="text-xs font-semibold text-fg-primary">
              Select matching suburb for Erf {erfInput.trim()}:
            </p>
            <div className="flex flex-wrap gap-2">
              {ambiguousSuburbs.map((suburbOption) => (
                <button
                  key={suburbOption}
                  type="button"
                  onClick={() => {
                    setSuburbInput(suburbOption);
                    void handleErfLookup(erfInput, suburbOption);
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {suburbOption}
                </button>
              ))}
            </div>
          </div>
        )}

        {resolvedParcel && !unsupportedZoneNotice && (
          <div
            role="status"
            className="rounded-lg border border-state-success/40 bg-state-success/10 p-3 text-xs text-fg-primary flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
              Prefilled Erf {resolvedParcel.erfNumber}
              {resolvedParcel.suburb ? ` (${resolvedParcel.suburb})` : ''}
              {resolvedParcel.zoning ? ` · Zoning ${resolvedParcel.zoning}` : ''}
              {resolvedParcel.extentM2 ? ` · ${Math.round(resolvedParcel.extentM2)}m²` : ''}
            </span>
            <Link
              to={mapHref}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-primary-600 dark:text-primary-400 hover:underline font-semibold"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              View on Live Map
            </Link>
          </div>
        )}

        {unsupportedZoneNotice && (
          <div
            role="status"
            className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary flex items-start gap-2"
          >
            <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <span>{unsupportedZoneNotice}</span>
          </div>
        )}
      </section>

      {/* 2. Zoning, Site & Parking Zone Controls */}
      <section
        aria-labelledby="micro-dev-params-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="space-y-1">
          <h2 id="micro-dev-params-heading" className="text-base font-bold text-fg-primary">
            Site Envelope &amp; SSRU Configuration
          </h2>
          <p className="text-xs text-fg-secondary">
            Model SR1, SR2, or GR1–GR6 bulk envelopes with DMS Table 13 PT1/PT2 transit parking
            relief and customizable average unit sizes.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="micro-dev-zone" className="block text-xs font-semibold text-fg-secondary">
              DMS 2015 Zoning
            </label>
            <select
              id="micro-dev-zone"
              value={zoningCode}
              onChange={(e) => {
                const nextZone = e.target.value as MicroDeveloperZone;
                setZoningCode(nextZone);
                setUnsupportedZoneNotice(null);
              }}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono font-semibold text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {MICRO_DEVELOPER_SUPPORTED_ZONES.map((zoneOpt) => (
                <option key={zoneOpt} value={zoneOpt}>
                  {zoneOpt} {zoneOpt.startsWith('SR') ? '— Single Residential' : '— General Residential'}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="micro-dev-area" className="block text-xs font-semibold text-fg-secondary">
              Erf Area (m²)
            </label>
            <input
              id="micro-dev-area"
              type="number"
              min={50}
              max={100000}
              step={10}
              value={erfAreaInput}
              onChange={(e) => setErfAreaInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="micro-dev-gfa" className="block text-xs font-semibold text-fg-secondary">
              Existing GFA (m², optional)
            </label>
            <input
              id="micro-dev-gfa"
              type="number"
              min={0}
              max={50000}
              step={10}
              placeholder="0"
              value={existingGfaInput}
              onChange={(e) => setExistingGfaInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="micro-dev-unit-size" className="block text-xs font-semibold text-fg-secondary">
              Target Unit Size (m²)
            </label>
            <input
              id="micro-dev-unit-size"
              type="number"
              min={18}
              max={120}
              step={1}
              value={unitSizeInput}
              onChange={(e) => setUnitSizeInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-3 space-y-1.5">
            <label
              htmlFor="micro-dev-existing-units"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Existing Dwelling Units
            </label>
            <input
              id="micro-dev-existing-units"
              type="number"
              min={0}
              max={100}
              step={1}
              value={existingUnitsInput}
              onChange={(e) => setExistingUnitsInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <fieldset className="lg:col-span-9 space-y-1.5">
            <legend className="text-xs font-semibold text-fg-secondary">
              Public Transport Parking Zone (DMS Table 13 · Item 137)
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {PARKING_ZONE_OPTIONS.map((opt) => {
                const selected = parkingZone === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setParkingZone(opt.value)}
                    className={`min-h-[44px] rounded-lg border px-3.5 py-2 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      selected
                        ? 'border-primary-500 bg-primary-600/15 text-fg-primary'
                        : 'border-border-control bg-muted text-fg-secondary hover:border-primary-500/60'
                    }`}
                  >
                    <span className="block text-xs font-bold font-mono text-fg-primary">
                      {opt.value}
                    </span>
                    <span className="block text-xs text-fg-secondary truncate">{opt.summary}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>
      </section>

      {/* 3. Indicative Capacity & DMS Table 13 Parking Results */}
      <section
        aria-labelledby="micro-dev-capacity-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="micro-dev-capacity-heading" className="text-lg font-extrabold text-fg-primary">
              Indicative SSRU Capacity &amp; Parking Relief ({result.capacity.zoningCode} ·{' '}
              {result.capacity.erfAreaSqm.toLocaleString('en-ZA')}m² Erf)
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              {result.capacity.pathwayAdvisory}
            </p>
          </div>
          <Link
            to={mapHref}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Inspect on Live Map
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Layers className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
              Indicative New SSRUs
            </div>
            <p className="text-2xl font-extrabold font-mono text-fg-primary">
              {result.capacity.indicativeNewUnits}{' '}
              {result.capacity.indicativeNewUnits === 1 ? 'unit' : 'units'}
            </p>
            <p className="text-xs text-fg-secondary">
              {result.capacity.totalProposedUnits} total units @ {result.capacity.averageUnitSizeSqm}
              m² ({Math.round(SSRU_NET_TO_GROSS_EFFICIENCY * 100)}% net efficiency)
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Maximize2 className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
              Permissible / Available GFA
            </div>
            <p className="text-2xl font-extrabold font-mono text-fg-primary">
              {result.capacity.availableAdditionalGfaSqm.toLocaleString('en-ZA')}m²
            </p>
            <p className="text-xs text-fg-secondary">
              Max {result.capacity.maxPermissibleGfaSqm.toLocaleString('en-ZA')}m² · Coverage{' '}
              {result.capacity.coveragePct}% ({result.capacity.maxCoverageSqm.toLocaleString('en-ZA')}
              m²)
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Car className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
              Parking Required ({result.parking.parkingZone})
            </div>
            <p className="text-2xl font-extrabold font-mono text-fg-primary">
              {result.parking.effectiveBayRequirement}{' '}
              {result.parking.effectiveBayRequirement === 1 ? 'bay' : 'bays'}
            </p>
            <p className="text-xs text-fg-secondary">
              vs {result.parking.standardBayRequirement} standard{' '}
              {result.parking.baysSaved > 0
                ? `(${result.parking.baysSaved} bays saved)`
                : '(no PT relief)'}
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Building2 className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
              Indicative Parking Relief
            </div>
            <p className="text-2xl font-extrabold font-mono text-state-success">
              {formatZar(result.parking.estimatedParkingCapexSavedZar, WHOLE_ZAR_OPTIONS)}
            </p>
            <p className="text-xs text-fg-secondary">
              @ {formatZar(ESTIMATED_PARKING_BAY_CAPEX_ZAR, WHOLE_ZAR_OPTIONS)} / bay allowance
            </p>
          </div>
        </div>

        {/* Setbacks & Table 13 citation */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-lg border border-border-default bg-muted/40 p-3.5 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              DMS Building Line Setbacks ({result.capacity.zoningCode})
            </h3>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-md border border-border-default bg-elevated px-2.5 py-2 flex items-center justify-between">
                <span className="text-fg-secondary">Street</span>
                <span className="font-mono font-bold text-fg-primary">
                  {result.capacity.setbacks.streetSetbackM.toFixed(1)}m
                </span>
              </div>
              <div className="rounded-md border border-border-default bg-elevated px-2.5 py-2 flex items-center justify-between">
                <span className="text-fg-secondary">Common</span>
                <span className="font-mono font-bold text-fg-primary">
                  {result.capacity.setbacks.commonSetbackM.toFixed(1)}m
                </span>
              </div>
              <div className="rounded-md border border-border-default bg-elevated px-2.5 py-2 flex items-center justify-between">
                <span className="text-fg-secondary">Rear</span>
                <span className="font-mono font-bold text-fg-primary">
                  {result.capacity.setbacks.rearSetbackM.toFixed(1)}m
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/40 p-3.5 space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              DMS Table 13 Parking Basis
            </h3>
            <p className="text-xs text-fg-secondary leading-relaxed">{result.parking.citation}</p>
          </div>
        </div>
      </section>

      {/* 4. Six-Service FY 2025/26 MPBL Item 139 Development Charges & SSRU Exemption */}
      <section
        aria-labelledby="micro-dev-dc-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 id="micro-dev-dc-heading" className="text-lg font-extrabold text-fg-primary">
              Six-Service Development Charges ({result.dcEstimate.financialYear} · MPBL Item 139)
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Indicative bulk engineering capital contributions for{' '}
              <span className="font-mono font-semibold text-fg-primary">
                {result.dcEstimate.netAdditionalUnits}
              </span>{' '}
              net additional residential units under schedule{' '}
              <span className="font-mono">{result.dcEstimate.tariffScheduleVersion}</span> (effective{' '}
              {result.dcEstimate.tariffEffectiveDate}).
            </p>
          </div>

          <label
            htmlFor="micro-dev-ssru-rebate-toggle"
            className="inline-flex min-h-[44px] items-center gap-2.5 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary cursor-pointer"
          >
            <input
              id="micro-dev-ssru-rebate-toggle"
              type="checkbox"
              checked={ssruExemptionEnabled}
              onChange={(e) => setSsruExemptionEnabled(e.target.checked)}
              className="h-4 w-4 accent-primary-600 cursor-pointer"
            />
            Apply SSRU / Affordable DC Rebate
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-border-default bg-muted/60 p-3.5 space-y-0.5">
            <span className="text-xs font-semibold text-fg-secondary block">Gross DC (Excl. VAT)</span>
            <span className="text-lg font-bold font-mono text-fg-primary">
              {formatZar(result.dcEstimate.grossTotalZar, WHOLE_ZAR_OPTIONS)}
            </span>
          </div>
          <div className="rounded-lg border border-border-default bg-muted/60 p-3.5 space-y-0.5">
            <span className="text-xs font-semibold text-fg-secondary block">
              SSRU Exemption Savings (Excl. VAT)
            </span>
            <span className="text-lg font-bold font-mono text-state-success">
              -{formatZar(result.dcEstimate.exemptionDiscountZar, WHOLE_ZAR_OPTIONS)}
            </span>
          </div>
          <div className="rounded-lg border border-border-default bg-muted/60 p-3.5 space-y-0.5">
            <span className="text-xs font-semibold text-fg-secondary block">
              Net Payable (Incl. {result.dcEstimate.vatRatePct}% VAT)
            </span>
            <span className="text-lg font-bold font-mono text-primary-600 dark:text-primary-400">
              {formatZar(result.dcEstimate.netPayableInclVatZar, WHOLE_ZAR_OPTIONS)}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border-default">
          <table className="w-full text-left text-xs border-collapse">
            <caption className="sr-only">
              Itemized six-service City of Cape Town FY 2025/26 MPBL Item 139 Development Charges
            </caption>
            <thead className="bg-muted text-fg-secondary uppercase tracking-wider">
              <tr>
                <th scope="col" className="px-3.5 py-2.5 font-semibold">
                  Engineering Service
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                  Unit Rate
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                  Gross (ZAR)
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                  SSRU Rebate
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                  Net Payable
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default bg-elevated">
              {result.dcEstimate.items.map((item) => (
                <tr key={item.serviceId}>
                  <td className="px-3.5 py-2.5">
                    <span className="block font-semibold text-fg-primary">{item.serviceLabel}</span>
                    <span className="block text-fg-secondary">{item.demandDriver}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-fg-secondary">
                    {formatZar(item.unitRateZar, WHOLE_ZAR_OPTIONS)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-fg-primary">
                    {formatZar(item.grossChargeZar, WHOLE_ZAR_OPTIONS)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-state-success">
                    {item.exemptionDiscountZar > 0
                      ? `-${formatZar(item.exemptionDiscountZar, WHOLE_ZAR_OPTIONS)}`
                      : 'R 0'}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-fg-primary">
                    {formatZar(item.netChargeZar, WHOLE_ZAR_OPTIONS)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-fg-secondary leading-relaxed">{result.dcEstimate.disclaimer}</p>
      </section>

      {/* 5. Editable Client-Side Rental Yield Pro-Forma */}
      <section
        aria-labelledby="micro-dev-yield-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400">
            <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Deterministic Client-Side Pro-Forma
          </div>
          <h2 id="micro-dev-yield-heading" className="text-lg font-extrabold text-fg-primary">
            Editable Rental Yield &amp; Payback Model
          </h2>
          <p className="text-xs text-fg-secondary">
            Adjust construction cost, monthly rent, and operating expense ratio to inspect
            real-time indicative gross yield, net yield, and payback years.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="micro-dev-build-cost"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Build Cost per m² (ZAR)
            </label>
            <input
              id="micro-dev-build-cost"
              type="number"
              min={1000}
              max={100000}
              step={500}
              value={buildCostInput}
              onChange={(e) => setBuildCostInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="micro-dev-monthly-rent"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Monthly Rent per Unit (ZAR)
            </label>
            <input
              id="micro-dev-monthly-rent"
              type="number"
              min={0}
              max={100000}
              step={250}
              value={monthlyRentInput}
              onChange={(e) => setMonthlyRentInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="micro-dev-opex-ratio"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Operating Expense Ratio (%)
            </label>
            <input
              id="micro-dev-opex-ratio"
              type="number"
              min={0}
              max={100}
              step={1}
              value={opexRatioInput}
              onChange={(e) => setOpexRatioInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <span className="text-xs font-semibold text-fg-secondary block">
              Total Project Capex
            </span>
            <p className="text-xl font-extrabold font-mono text-fg-primary">
              {formatZar(result.proForma.totalProjectCapexZar, WHOLE_ZAR_OPTIONS)}
            </p>
            <p className="text-xs text-fg-secondary">
              Build {formatZar(result.proForma.constructionCostZar, WHOLE_ZAR_OPTIONS)} + Net DC{' '}
              {formatZar(result.proForma.netDevelopmentChargesInclVatZar, WHOLE_ZAR_OPTIONS)}
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <span className="text-xs font-semibold text-fg-secondary block">
              Indicative Gross Yield
            </span>
            <p className="text-xl font-extrabold font-mono text-fg-primary">
              {result.proForma.grossYieldPct.toFixed(2)}%
            </p>
            <p className="text-xs text-fg-secondary">
              {formatZar(result.proForma.grossAnnualRentZar, WHOLE_ZAR_OPTIONS)} / yr gross rent
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <TrendingUp className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
              Indicative Net Yield
            </div>
            <p className="text-xl font-extrabold font-mono text-state-success">
              {result.proForma.netYieldPct.toFixed(2)}%
            </p>
            <p className="text-xs text-fg-secondary">
              {formatZar(result.proForma.netAnnualOperatingIncomeZar, WHOLE_ZAR_OPTIONS)} / yr NOI
            </p>
          </div>

          <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
            <span className="text-xs font-semibold text-fg-secondary block">
              Indicative Payback Period
            </span>
            <p className="text-xl font-extrabold font-mono text-primary-600 dark:text-primary-400">
              {result.proForma.paybackYears !== null
                ? `${result.proForma.paybackYears.toFixed(1)} yrs`
                : '—'}
            </p>
            <p className="text-xs text-fg-secondary">
              {result.proForma.ssruDcSavingsInclVatZar > 0 &&
              result.proForma.paybackYearsWithoutSsruRebate !== null
                ? `${result.proForma.paybackYearsWithoutSsruRebate.toFixed(1)} yrs without SSRU DC rebate`
                : 'Excludes land purchase & financing'}
            </p>
          </div>
        </div>

        {/* Annexure 6 Exclusion Notice */}
        {!result.compliance.annexure6FixedUtilitiesVerified && (
          <div className="rounded-lg border border-border-default bg-muted/50 p-3.5 text-xs text-fg-secondary flex items-start gap-2">
            <Info className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{result.compliance.annexure6ExclusionNotice}</span>
          </div>
        )}
      </section>

      {/* 6. Eddy-Style Tier 2 Feasibility Dossier Conversion Section */}
      <section
        aria-labelledby="micro-dev-tier2-heading"
        className="rounded-xl border border-primary-500/40 bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/40 bg-primary-600/20 px-3 py-1 text-xs font-semibold text-primary-600 dark:text-primary-400">
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Before You Commit Capital · Full Parcel Feasibility Dossier
            </div>
            <h2 id="micro-dev-tier2-heading" className="text-xl font-extrabold text-fg-primary">
              {tier2.title}
            </h2>
            <p className="text-sm text-fg-secondary leading-relaxed">
              Validate whether your infill parcel clears heritage protection overlays, flood-line
              hard blockers, and Section 42 departure thresholds before paying architectural or
              civil engineering fees. {tier2.summary}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-muted p-4 text-left md:text-right shrink-0 space-y-1">
            <span className="block text-xs font-mono uppercase tracking-wider text-fg-secondary">
              One-time parcel pack
            </span>
            <span className="block text-3xl font-extrabold font-mono text-fg-primary">
              R{tier2.priceZar}
            </span>
            <span className="block text-xs text-fg-secondary">{tier2.statutoryBasis}</span>
          </div>
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-fg-secondary">
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>DMS 2015 bulk envelope, coverage ceiling, and setback screening</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Environmental hazard &amp; statutory hard-blocker checks (flood, heritage)</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Section 42 departure delta analysis before municipal plan submission</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Cryptographic verification seal publicly verifiable at /verify/:sealId</span>
          </li>
        </ul>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setCheckoutOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-5 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Buy {tier2.shortLabel} Feasibility Dossier
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
          <a
            href={SAMPLE_SEA_POINT_PDF_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            View Sample PDF (Sea Point)
          </a>
        </div>

        {/* POPIA & Indicative Statutory Disclaimer */}
        <div className="rounded-lg border border-border-default bg-muted/50 p-3.5 text-xs text-fg-secondary space-y-2">
          <p className="flex items-start gap-2">
            <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{popiaNotice}</span>
          </p>
          <p className="leading-relaxed">{result.compliance.indicativeStatutoryDisclaimer}</p>
        </div>
      </section>

      {/* 7. Secondary Multi-Parcel Credit-Pack & Pro Workspace CTAs */}
      <section
        aria-labelledby="micro-dev-multi-parcel-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
      >
        <div className="space-y-1">
          <h2 id="micro-dev-multi-parcel-heading" className="text-lg font-extrabold text-fg-primary">
            Screening Multiple Cape Town Infill Erven?
          </h2>
          <p className="text-xs text-fg-secondary">
            Save per dossier with prepaid multi-parcel credit packs or move into a Pro workspace
            with saved watchlists, spatial buffers, and 3D massing exports.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {creditPacks.map((pack) => {
            const cta = resolveCreditPackCta(pack, { isAuthenticated, isBillingAdmin });
            return (
              <div
                key={pack.id}
                className="rounded-lg border border-border-default bg-muted/60 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400 block">
                    Prepaid Credit Pack
                  </span>
                  <h3 className="text-sm font-bold text-fg-primary">{pack.name}</h3>
                  <p className="text-xl font-extrabold font-mono text-fg-primary">
                    {formatMonthlyZar(pack.priceZar)}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {pack.credits} dossier credits ({formatMonthlyZar(pack.pricePerCreditZar)} /
                    dossier)
                  </p>
                </div>
                <Link
                  to={cta.to}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {cta.label}
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </Link>
              </div>
            );
          })}

          {proPlan && proPlanCta && (
            <div className="rounded-lg border border-primary-500/40 bg-primary-600/10 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400 block">
                  Workspace Plan
                </span>
                <h3 className="text-sm font-bold text-fg-primary">{proPlan.name} Workspace</h3>
                <p className="text-xl font-extrabold font-mono text-fg-primary">
                  {formatMonthlyZar(proPlan.monthlyPriceZar)}
                  <span className="text-xs font-normal text-fg-secondary"> / mo</span>
                </p>
                <p className="text-xs text-fg-secondary">
                  {proPlan.exportQuota} monthly exports · {proPlan.maxUsers} seats · 3D massing DXF
                </p>
              </div>
              <Link
                to={proPlanCta.to}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-3 py-2 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {proPlanCta.label}
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>
      </section>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={activeErf ?? ''}
            suburb={activeSuburb ?? ''}
            user={activeUser}
            initialProfile="TIER_2_FEASIBILITY"
            metadata={checkoutMetadata}
          />
        </Suspense>
      )}
    </div>
  );
};
