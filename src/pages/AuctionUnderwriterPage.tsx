/**
 * ============================================================
 * FILE: src/pages/AuctionUnderwriterPage.tsx
 * PURPOSE:
 *   Public route (/auction-underwriter) under PublicLayout allowing Cape Town
 *   distressed property investors and conveyancers to underwrite High Court
 *   Sheriff Sales-in-Execution without signing in.
 *
 * RESPONSIBILITIES:
 *   - Render public-editorial distressed auction underwriting screener under
 *     PublicLayout using only semantic design tokens from src/index.css
 *   - Compute deterministic maximum safe auction bid ceiling via
 *     evaluateDistressedAuctionUnderwriting() (delegating FY2026/27 rates to
 *     computeCoctRates() and preserving ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - Separate Section 118(1) two-year clearance + 2-5 month advance buffer
 *     from Section 118(3) historical municipal debt with Jordaan precedent
 *     and Sheriff Conditions of Sale notices
 *   - Display Uniform Rule 46A Sheriff commission sliding-scale tiers,
 *     mandatory 10 percent auction deposit, and PIE Act Section 4 eviction
 *     carry breakdowns
 *   - Support optional live Erf lookup via useCommercialErfLookup
 *     (GET /api/commercial/lookup/erf handling 200, 409, 404, 503) and
 *     validate any returned [lng, lat] coordinates via
 *     validateAuctionParcelCoordinates()
 *   - Surface fail-closed UNKNOWN_COVERAGE notices for unverified parcel
 *     municipal arrears and spatial hazard layers
 *   - Sync shareable URL query parameters and lazy-load
 *     CommercialSnapshotCheckoutModal (DOSSIER_TIERS) and PLAN_CATALOG.team CTA
 *
 * ARCHITECTURE ROLE:
 *   Public distressed-asset acquisition & conveyancing underwriting route
 *   ('/auction-underwriter') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - AuctionUnderwriterPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/hooks/useCommercialErfLookup
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/components/ui/Switch
 *   - @/services/municipalRatesService (checkValuationSanityZar, classifyCoctZoningToCategory)
 *   - @/services/permitwise/distressedAuctionUnderwriter
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/utils/auctionUnderwriterUrl
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params and optional live erf lookup response
 *   Output: Maximum safe bid ceiling, Rule 46A / Section 118(1) / Section
 *           118(3) / PIE Act breakdowns, UNKNOWN_COVERAGE notices, lazy
 *           dossier checkout modal, and Team plan CTA
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created public /auction-underwriter screener page.
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rate factors or dossier/plan prices.
 *   - Never import @turf/*, MapLibre, or SpatialComputationService.
 *   - Spell out statutory sections in plain English (no raw section symbols).
 *   - Resolve every statutory notice via getStatutoryCitation().
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  FileCheck2,
  Gavel,
  Home,
  Info,
  Link2,
  Link as LinkIcon,
  MapPin,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  useCommercialErfLookup,
  type CommercialErfLookupMessages,
} from '@/hooks/useCommercialErfLookup';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import { Switch } from '@/components/ui/Switch';
import {
  checkValuationSanityZar,
  classifyCoctZoningToCategory,
  type CoctRatesCategory,
} from '@/services/municipalRatesService';
import {
  AUCTION_ADVANCE_MONTH_OPTIONS,
  AUCTION_DEFAULT_ADVANCE_MONTHS,
  evaluateDistressedAuctionUnderwriting,
  validateAuctionParcelCoordinates,
  type AuctionAdvanceMonths,
} from '@/services/permitwise/distressedAuctionUnderwriter';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import {
  buildAuctionUnderwriterPath,
  buildAuctionUnderwriterSearchParams,
  parseAuctionAdvanceMonths,
  parseAuctionBoolean,
  parseAuctionCategory,
  parseAuctionMarginPct,
  parseAuctionNonNegativeNumber,
} from '@/utils/auctionUnderwriterUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

const DEFAULT_TARGET_MARKET_VALUE_ZAR = 3_200_000;
const DEFAULT_MUNICIPAL_VALUATION_ZAR = 2_800_000;
const DEFAULT_CATEGORY: CoctRatesCategory = 'residential';
const DEFAULT_REHAB_BUDGET_ZAR = 350_000;
const DEFAULT_TARGET_MARGIN_PCT = 15;
const DEFAULT_RESERVE_PRICE_ZAR = 1_800_000;
const DEFAULT_HOLDING_PERIOD_MONTHS = 9;
const DEFAULT_SECTION_118_ONE_ARREARS_ZAR = 85_000;
const DEFAULT_SECTION_118_THREE_HISTORICAL_ZAR = 140_000;
const DEFAULT_LEVIES_ZAR = 25_000;
const DEFAULT_TRANSFER_COSTS_ZAR = 110_000;
const DEFAULT_EVICTION_MONTHS = 6;
const DEFAULT_EVICTION_LEGAL_FEE_ZAR = 45_000;
const DEFAULT_MONTHLY_FINANCE_ZAR = 18_000;

const RATING_CATEGORY_OPTIONS: ReadonlyArray<{ value: CoctRatesCategory; label: string }> = [
  { value: 'residential', label: 'Residential' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'industrial', label: 'Industrial' },
];

const ERF_LOOKUP_MESSAGES: CommercialErfLookupMessages = {
  missingErf: 'Enter an Erf number to look up the City of Cape Town parcel record.',
  fetchUnavailable:
    'Live parcel lookup is unavailable in this environment. Enter your valuation and underwriting assumptions manually below.',
  ambiguousFallback:
    'Multiple suburbs match this Erf number. Enter a suburb and try again, or continue manually below.',
  notFound: (erfQuery, suburbQuery) =>
    suburbQuery
      ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still underwrite the auction manually below.`
      : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or continue manually below.`,
  serviceUnavailable:
    'City of Cape Town cadastre lookup is temporarily unavailable. You can still enter your valuation and auction inputs manually below.',
  networkError:
    'Unable to reach City of Cape Town cadastre lookup. You can still complete your distressed auction underwriting manually below.',
};

function parseRawNonNegative(raw: string): {
  empty: boolean;
  invalid: boolean;
  value: number;
} {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { empty: true, invalid: false, value: Number.NaN };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { empty: false, invalid: true, value: Number.NaN };
  }
  return { empty: false, invalid: false, value: parsed };
}

function extractRawCoordinateCandidate(
  payload: Record<string, unknown>
): [number, number] | null {
  const coords = payload.coordinates;
  if (Array.isArray(coords) && coords.length === 2) {
    return [Number(coords[0]), Number(coords[1])];
  }
  const centroid = payload.centroid;
  if (Array.isArray(centroid) && centroid.length === 2) {
    return [Number(centroid[0]), Number(centroid[1])];
  }
  if (
    typeof payload.lng === 'number' &&
    typeof payload.lat === 'number'
  ) {
    return [payload.lng, payload.lat];
  }
  if (
    centroid &&
    typeof centroid === 'object' &&
    !Array.isArray(centroid) &&
    'lng' in centroid &&
    'lat' in centroid
  ) {
    const obj = centroid as { lng: unknown; lat: unknown };
    return [Number(obj.lng), Number(obj.lat)];
  }
  return null;
}

export const AuctionUnderwriterPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Distressed Auction & Uniform Rule 46A Bid-Ceiling Underwriter — CapeWise GIS',
    description:
      'Calculate your maximum safe High Court Sheriff auction bid with Uniform Rule 46A commission tiers, separated Section 118(1) and Section 118(3) municipal debt, and PIE Act eviction carry costs.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [rawArv, setRawArv] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('arv')) ?? DEFAULT_TARGET_MARKET_VALUE_ZAR)
  );
  const [rawMunicipalVal, setRawMunicipalVal] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('val')) ?? DEFAULT_MUNICIPAL_VALUATION_ZAR)
  );
  const [valuationTouched, setValuationTouched] = useState<boolean>(false);
  const [category, setCategory] = useState<CoctRatesCategory>(
    parseAuctionCategory(searchParams.get('cat')) ?? DEFAULT_CATEGORY
  );
  const [rawRehab, setRawRehab] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('rehab')) ?? DEFAULT_REHAB_BUDGET_ZAR)
  );
  const [rawMarginPct, setRawMarginPct] = useState<string>(
    String(parseAuctionMarginPct(searchParams.get('margin')) ?? DEFAULT_TARGET_MARGIN_PCT)
  );
  const [rawReservePrice, setRawReservePrice] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('reserve')) ?? DEFAULT_RESERVE_PRICE_ZAR)
  );
  const [rawHoldingMonths, setRawHoldingMonths] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('hold')) ?? DEFAULT_HOLDING_PERIOD_MONTHS)
  );
  const [advanceMonths, setAdvanceMonths] = useState<AuctionAdvanceMonths>(
    parseAuctionAdvanceMonths(searchParams.get('adv')) ?? AUCTION_DEFAULT_ADVANCE_MONTHS
  );
  const [rawSection118One, setRawSection118One] = useState<string>(
    String(
      parseAuctionNonNegativeNumber(searchParams.get('s118_1')) ??
        DEFAULT_SECTION_118_ONE_ARREARS_ZAR
    )
  );
  const [rawSection118Three, setRawSection118Three] = useState<string>(
    String(
      parseAuctionNonNegativeNumber(searchParams.get('s118_3')) ??
        DEFAULT_SECTION_118_THREE_HISTORICAL_ZAR
    )
  );
  const [rawLevies, setRawLevies] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('levies')) ?? DEFAULT_LEVIES_ZAR)
  );
  const [rawTransferCosts, setRawTransferCosts] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('transfer')) ?? DEFAULT_TRANSFER_COSTS_ZAR)
  );
  const [rawEvictionMonths, setRawEvictionMonths] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('evict_mo')) ?? DEFAULT_EVICTION_MONTHS)
  );
  const [rawEvictionLegalFee, setRawEvictionLegalFee] = useState<string>(
    String(
      parseAuctionNonNegativeNumber(searchParams.get('evict_fee')) ??
        DEFAULT_EVICTION_LEGAL_FEE_ZAR
    )
  );
  const [rawMonthlyFinance, setRawMonthlyFinance] = useState<string>(
    String(parseAuctionNonNegativeNumber(searchParams.get('finance')) ?? DEFAULT_MONTHLY_FINANCE_ZAR)
  );
  const [sheriffVatRegistered, setSheriffVatRegistered] = useState<boolean>(
    parseAuctionBoolean(searchParams.get('vat')) ?? true
  );
  const [includeSection118ThreeStressReserve, setIncludeSection118ThreeStressReserve] =
    useState<boolean>(parseAuctionBoolean(searchParams.get('stress118_3')) ?? false);

  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';
  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedCoordinates, setResolvedCoordinates] = useState<[number, number] | null>(null);
  const [coordinateWarning, setCoordinateWarning] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [selectedDossierProfile, setSelectedDossierProfile] =
    useState<DossierProfile>('TIER_2_FEASIBILITY');

  const handleLookupStart = useCallback(() => {
    setCoordinateWarning(null);
  }, []);

  const handleParcelResolved = useCallback(
    (
      parcel: { erfNumber: string; suburb: string; zoning: string },
      _requestId: number,
      payload: Record<string, unknown>
    ) => {
      setActiveErfNumber(parcel.erfNumber);
      setActiveSuburb(parcel.suburb);
      setErfInput(parcel.erfNumber);
      setSuburbInput(parcel.suburb);

      if (parcel.zoning) {
        const inferred = classifyCoctZoningToCategory(parcel.zoning);
        if (inferred) {
          setCategory(inferred);
        }
      }

      const rawCoords = extractRawCoordinateCandidate(payload);
      if (rawCoords) {
        try {
          const valid = validateAuctionParcelCoordinates(rawCoords);
          setResolvedCoordinates(valid);
          setCoordinateWarning(null);
        } catch {
          setResolvedCoordinates(null);
          setCoordinateWarning(
            'The parcel coordinates returned by the lookup service were invalid and were discarded.'
          );
        }
      } else {
        setResolvedCoordinates(null);
        setCoordinateWarning(null);
      }
    },
    []
  );

  const {
    isLookingUpErf,
    erfLookupError,
    ambiguousSuburbs,
    resolvedParcel,
    handleErfLookup,
  } = useCommercialErfLookup({
    erfInput,
    suburbInput,
    messages: ERF_LOOKUP_MESSAGES,
    onLookupStart: handleLookupStart,
    onResolved: handleParcelResolved,
  });

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const arvParsed = parseRawNonNegative(rawArv);
  const municipalValParsed = parseRawNonNegative(rawMunicipalVal);
  const rehabParsed = parseRawNonNegative(rawRehab);
  const marginParsed = parseRawNonNegative(rawMarginPct);
  const isMarginOutOfRange = !marginParsed.empty && !marginParsed.invalid && marginParsed.value >= 100;
  const reserveParsed = parseRawNonNegative(rawReservePrice);
  const holdingParsed = parseRawNonNegative(rawHoldingMonths);
  const s118OneParsed = parseRawNonNegative(rawSection118One);
  const s118ThreeParsed = parseRawNonNegative(rawSection118Three);
  const leviesParsed = parseRawNonNegative(rawLevies);
  const transferParsed = parseRawNonNegative(rawTransferCosts);
  const evictMonthsParsed = parseRawNonNegative(rawEvictionMonths);
  const evictFeeParsed = parseRawNonNegative(rawEvictionLegalFee);
  const financeParsed = parseRawNonNegative(rawMonthlyFinance);

  const hasInvalidNumericInput =
    arvParsed.empty ||
    arvParsed.invalid ||
    municipalValParsed.empty ||
    municipalValParsed.invalid ||
    rehabParsed.empty ||
    rehabParsed.invalid ||
    marginParsed.empty ||
    marginParsed.invalid ||
    isMarginOutOfRange ||
    reserveParsed.empty ||
    reserveParsed.invalid ||
    holdingParsed.empty ||
    holdingParsed.invalid ||
    s118OneParsed.empty ||
    s118OneParsed.invalid ||
    s118ThreeParsed.empty ||
    s118ThreeParsed.invalid ||
    leviesParsed.empty ||
    leviesParsed.invalid ||
    transferParsed.empty ||
    transferParsed.invalid ||
    evictMonthsParsed.empty ||
    evictMonthsParsed.invalid ||
    evictFeeParsed.empty ||
    evictFeeParsed.invalid ||
    financeParsed.empty ||
    financeParsed.invalid;

  const sanityCheck = useMemo(() => {
    if (municipalValParsed.empty || municipalValParsed.invalid) return null;
    try {
      return checkValuationSanityZar(municipalValParsed.value);
    } catch {
      return null;
    }
  }, [municipalValParsed.empty, municipalValParsed.invalid, municipalValParsed.value]);

  const underwriting = useMemo(() => {
    if (hasInvalidNumericInput) return null;
    try {
      return evaluateDistressedAuctionUnderwriting({
        targetMarketValueZar: arvParsed.value,
        municipalValuationZar: municipalValParsed.value,
        category,
        rehabBudgetZar: rehabParsed.value,
        targetMarginPct: marginParsed.value,
        rule46aReservePriceZar: reserveParsed.value,
        holdingPeriodMonths: holdingParsed.value,
        advanceClearanceMonths: advanceMonths,
        section118OneArrearsZar: s118OneParsed.value,
        section118ThreeHistoricalArrearsZar: s118ThreeParsed.value,
        bodyCorporateOrSraLeviesZar: leviesParsed.value,
        estimatedTransferCostsZar: transferParsed.value,
        evictionMonths: evictMonthsParsed.value,
        evictionLegalFeeZar: evictFeeParsed.value,
        monthlyHoldingFinanceZar: financeParsed.value,
        sheriffVatRegistered,
        includeSection118ThreeStressReserve,
        parcelCoordinates: resolvedCoordinates,
        parcelArrearsVerified: false,
        spatialHazardsVerified: false,
      });
    } catch {
      return null;
    }
  }, [
    hasInvalidNumericInput,
    arvParsed.value,
    municipalValParsed.value,
    category,
    rehabParsed.value,
    marginParsed.value,
    reserveParsed.value,
    holdingParsed.value,
    advanceMonths,
    s118OneParsed.value,
    s118ThreeParsed.value,
    leviesParsed.value,
    transferParsed.value,
    evictMonthsParsed.value,
    evictFeeParsed.value,
    financeParsed.value,
    sheriffVatRegistered,
    includeSection118ThreeStressReserve,
    resolvedCoordinates,
  ]);

  // Sync shareable URL query parameters whenever valid underwriting state updates
  useEffect(() => {
    if (!underwriting) return;
    const nextParams = buildAuctionUnderwriterSearchParams({
      arv: underwriting.targetMarketValueZar,
      val: underwriting.municipalValuationZar,
      cat: category,
      rehab: underwriting.rehabBudgetZar,
      margin: underwriting.targetMarginPct,
      reserve: underwriting.rule46aReservePriceZar,
      hold: underwriting.holdingPeriodMonths,
      adv: advanceMonths,
      s118_1: underwriting.section118One.twoYearArrearsEstimateZar,
      s118_3: underwriting.section118Three.historicalArrearsEstimateZar,
      levies: underwriting.bodyCorporateOrSraLeviesZar,
      transfer: underwriting.estimatedTransferCostsZar,
      evict_mo: underwriting.pieEvictionCarry.evictionMonths,
      evict_fee: underwriting.pieEvictionCarry.evictionLegalFeeZar,
      finance: underwriting.pieEvictionCarry.monthlyHoldingFinanceZar,
      vat: sheriffVatRegistered,
      stress118_3: includeSection118ThreeStressReserve,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    setSearchParams(
      (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
      { replace: true }
    );
  }, [
    underwriting,
    category,
    advanceMonths,
    sheriffVatRegistered,
    includeSection118ThreeStressReserve,
    activeErfNumber,
    activeSuburb,
    setSearchParams,
  ]);

  const handleApplySuggestedZar = (suggestedZar: number) => {
    setRawMunicipalVal(String(suggestedZar));
    setValuationTouched(false);
  };

  const handleCopyShareableLink = async () => {
    if (!underwriting) return;
    const sharePath = buildAuctionUnderwriterPath({
      arv: underwriting.targetMarketValueZar,
      val: underwriting.municipalValuationZar,
      cat: category,
      rehab: underwriting.rehabBudgetZar,
      margin: underwriting.targetMarginPct,
      reserve: underwriting.rule46aReservePriceZar,
      hold: underwriting.holdingPeriodMonths,
      adv: advanceMonths,
      s118_1: underwriting.section118One.twoYearArrearsEstimateZar,
      s118_3: underwriting.section118Three.historicalArrearsEstimateZar,
      levies: underwriting.bodyCorporateOrSraLeviesZar,
      transfer: underwriting.estimatedTransferCostsZar,
      evict_mo: underwriting.pieEvictionCarry.evictionMonths,
      evict_fee: underwriting.pieEvictionCarry.evictionLegalFeeZar,
      finance: underwriting.pieEvictionCarry.monthlyHoldingFinanceZar,
      vat: sheriffVatRegistered,
      stress118_3: includeSection118ThreeStressReserve,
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
        description: 'Copied your /auction-underwriter bid-ceiling summary link to the clipboard.',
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
  const popiaNotice = getPopiaWarrantyNotice();

  const checkoutMetadata = useMemo(
    () => ({
      workflow: 'distressed_auction_underwriting',
      category,
      advanceMonths,
      maxBidCeilingZar: underwriting?.maxBidCeilingZar ?? 0,
      reservePriceVerdict: underwriting?.reservePriceVerdict ?? 'NO_RESERVE_SET',
    }),
    [category, advanceMonths, underwriting?.maxBidCeilingZar, underwriting?.reservePriceVerdict]
  );

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Distressed Auction Underwriter</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Gavel className="w-4 h-4" aria-hidden="true" />
            Free Public Investor &amp; Conveyancer Tool · Uniform Rule 46A · Section 118 · PIE Act
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Distressed Auction &amp; Uniform Rule 46A Bid-Ceiling Underwriter
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Underwrite High Court Sheriff Sales-in-Execution before auction day. Model Uniform Rule
            46A Sheriff commission tiers, separate Section 118(1) clearance obligations from
            Section 118(3) historical municipal debt, and factor in PIE Act Section 4 eviction carry
            costs — no sign-in required.
          </p>
        </header>

        {/* Optional Live Erf Lookup */}
        <section
          aria-labelledby="auction-erf-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="space-y-1">
            <h2
              id="auction-erf-lookup-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Optional: Look Up Auction Property by Erf Number
            </h2>
            <p className="text-xs text-fg-secondary">
              Prefill Erf, suburb, and municipal rating category from the City of Cape Town
              cadastre, or skip this step and enter your underwriting figures directly below.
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
                htmlFor="auction-erf-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Erf Number
              </label>
              <input
                id="auction-erf-input"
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
                htmlFor="auction-suburb-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Suburb (optional)
              </label>
              <input
                id="auction-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => {
                  setSuburbInput(e.target.value);
                  setActiveSuburb(e.target.value.trim());
                }}
                placeholder="e.g. Woodstock, Claremont"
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
                Multiple suburbs match Erf {erfInput.trim()}. Select a suburb to continue:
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

          {coordinateWarning && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 text-xs text-state-warning flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{coordinateWarning}</span>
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
                Confirm your GV2025 municipal valuation roll figure, Uniform Rule 46A reserve price,
                and arrears estimates below.
              </p>
            </div>
          )}
        </section>

        {/* Main Two-Column Underwriting Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <section
            aria-labelledby="auction-inputs-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                id="auction-inputs-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <Calculator className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                Auction &amp; Carry Assumptions
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyShareableLink()}
                disabled={!underwriting}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                Share Link
              </button>
            </div>

            {/* Target Resale Value (ARV) */}
            <div className="space-y-1.5">
              <label
                htmlFor="auction-arv-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Target Resale Market Value (ARV, ZAR)
              </label>
              <input
                id="auction-arv-input"
                type="number"
                inputMode="decimal"
                min={0}
                step="50000"
                value={rawArv}
                onChange={(e) => setRawArv(e.target.value)}
                aria-invalid={arvParsed.empty || arvParsed.invalid}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            {/* GV2025 Municipal Valuation */}
            <div className="space-y-1.5">
              <label
                htmlFor="auction-valuation-input"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                GV2025 Municipal Roll Valuation (ZAR)
              </label>
              <input
                id="auction-valuation-input"
                type="number"
                inputMode="decimal"
                min={0}
                step="50000"
                value={rawMunicipalVal}
                onChange={(e) => setRawMunicipalVal(e.target.value)}
                onBlur={() => setValuationTouched(true)}
                aria-invalid={valuationTouched && (municipalValParsed.empty || municipalValParsed.invalid)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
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
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-3.5 py-2 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer"
                    >
                      Did you mean {formatZar(sanityCheck.suggestedZar, WHOLE_ZAR_OPTIONS)}?
                    </button>
                  </div>
                )}
            </div>

            {/* Municipal Rating Category */}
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

            {/* Rule 46A Reserve Price & Target Margin */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="auction-reserve-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Uniform Rule 46A Reserve (ZAR)
                </label>
                <input
                  id="auction-reserve-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="50000"
                  value={rawReservePrice}
                  onChange={(e) => setRawReservePrice(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-margin-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Target Margin (%)
                </label>
                <input
                  id="auction-margin-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={99}
                  step="1"
                  value={rawMarginPct}
                  onChange={(e) => setRawMarginPct(e.target.value)}
                  aria-invalid={marginParsed.empty || marginParsed.invalid || isMarginOutOfRange}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Rehab Budget & Holding Period */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="auction-rehab-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Rehab Budget (ZAR)
                </label>
                <input
                  id="auction-rehab-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="25000"
                  value={rawRehab}
                  onChange={(e) => setRawRehab(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-holding-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Total Holding (Months)
                </label>
                <input
                  id="auction-holding-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step="1"
                  value={rawHoldingMonths}
                  onChange={(e) => setRawHoldingMonths(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Section 118(1) Advance Window */}
            <fieldset className="space-y-2">
              <legend className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Section 118(1) Advance Clearance Window
              </legend>
              <div className="grid grid-cols-4 gap-2">
                {AUCTION_ADVANCE_MONTH_OPTIONS.map((months) => (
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
            </fieldset>

            {/* Section 118(1) vs Section 118(3) Arrears */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="auction-s118-1-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Section 118(1) 2-Yr Arrears
                </label>
                <input
                  id="auction-s118-1-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="5000"
                  value={rawSection118One}
                  onChange={(e) => setRawSection118One(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-s118-3-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Section 118(3) Historical Debt
                </label>
                <input
                  id="auction-s118-3-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="5000"
                  value={rawSection118Three}
                  onChange={(e) => setRawSection118Three(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Body-Corporate / SRA Levies & Transfer Costs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="auction-levies-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Body-Corp / SRA Levies (ZAR)
                </label>
                <input
                  id="auction-levies-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="5000"
                  value={rawLevies}
                  onChange={(e) => setRawLevies(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-transfer-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Est. Transfer Costs (ZAR)
                </label>
                <input
                  id="auction-transfer-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="5000"
                  value={rawTransferCosts}
                  onChange={(e) => setRawTransferCosts(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* PIE Act Section 4 Eviction Carry Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="auction-evict-months-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  PIE Eviction (Mo)
                </label>
                <input
                  id="auction-evict-months-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step="1"
                  value={rawEvictionMonths}
                  onChange={(e) => setRawEvictionMonths(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-evict-fee-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Eviction Legal (ZAR)
                </label>
                <input
                  id="auction-evict-fee-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="5000"
                  value={rawEvictionLegalFee}
                  onChange={(e) => setRawEvictionLegalFee(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auction-finance-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Finance / Mo (ZAR)
                </label>
                <input
                  id="auction-finance-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="1000"
                  value={rawMonthlyFinance}
                  onChange={(e) => setRawMonthlyFinance(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-2.5 pt-1">
              <label
                htmlFor="auction-sheriff-vat-switch"
                className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl border border-border-default bg-canvas px-3.5 py-2.5 text-left cursor-pointer"
              >
                <span className="text-xs font-semibold text-fg-primary">
                  Sheriff VAT-Registered (15% VAT on Commission)
                </span>
                <Switch
                  id="auction-sheriff-vat-switch"
                  aria-label="Sheriff VAT-Registered (15% VAT on Commission)"
                  checked={sheriffVatRegistered}
                  onCheckedChange={setSheriffVatRegistered}
                />
              </label>

              <label
                htmlFor="auction-s118-3-stress-switch"
                className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl border border-border-default bg-canvas px-3.5 py-2.5 text-left cursor-pointer"
              >
                <span className="text-xs font-semibold text-fg-primary">
                  Stress-Test Section 118(3) Debt in Bid Ceiling
                </span>
                <Switch
                  id="auction-s118-3-stress-switch"
                  aria-label="Stress-Test Section 118(3) Debt in Bid Ceiling"
                  checked={includeSection118ThreeStressReserve}
                  onCheckedChange={setIncludeSection118ThreeStressReserve}
                />
              </label>
            </div>

            {hasInvalidNumericInput && (
              <div
                role="alert"
                className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Enter valid non-negative numeric values (with target margin below 100%) to
                  compute your maximum bid ceiling.
                </span>
              </div>
            )}
          </section>

          {/* Right Column: Results & Statutory Breakdowns */}
          <div className="lg:col-span-7 space-y-6">
            {/* Primary Maximum Bid Ceiling & Rule 46A Verdict Card */}
            <section
              aria-labelledby="auction-ceiling-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Deterministic Maximum Safe Auction Bid
                  </p>
                  <h2
                    id="auction-ceiling-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <Gavel className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    Maximum Bid Ceiling &amp; Auction-Day Cash
                  </h2>
                </div>
                {underwriting && (
                  <span
                    className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-mono font-bold ${
                      underwriting.reservePriceVerdict === 'VIABLE_ABOVE_RESERVE'
                        ? 'border-state-success/40 bg-state-success-bg text-state-success'
                        : underwriting.reservePriceVerdict === 'BELOW_RESERVE_UNVIABLE'
                          ? 'border-state-error/40 bg-state-error-bg text-state-error'
                          : 'border-border-default bg-canvas text-fg-secondary'
                    }`}
                  >
                    {underwriting.reservePriceVerdict === 'VIABLE_ABOVE_RESERVE'
                      ? 'Viable vs Uniform Rule 46A Reserve'
                      : underwriting.reservePriceVerdict === 'BELOW_RESERVE_UNVIABLE'
                        ? 'Below Uniform Rule 46A Reserve'
                        : 'No Reserve Set'}
                  </span>
                )}
              </div>

              {underwriting ? (
                <>
                  <div className="rounded-xl border border-primary-500/30 bg-canvas p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Max Safe Bid Ceiling
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-primary-400 mt-1">
                        {formatZar(underwriting.maxBidCeilingZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        Target margin: {formatZar(underwriting.targetMarginZar, WHOLE_ZAR_OPTIONS)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        10% Auction Deposit
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        {formatZar(
                          underwriting.sheriffCommission.mandatoryDepositZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </p>
                      <p className="text-xs text-fg-secondary">Payable on fall of hammer</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                        Auction-Day Cash Total
                      </p>
                      <p className="text-2xl font-extrabold font-mono text-fg-primary mt-1">
                        {formatZar(
                          underwriting.sheriffCommission.auctionDayCashRequiredZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </p>
                      <p className="text-xs text-fg-secondary">10% deposit + Sheriff commission</p>
                    </div>
                  </div>

                  {underwriting.reserveSpreadZar !== null && (
                    <div
                      className={`rounded-xl border p-3.5 text-xs flex items-start gap-2.5 ${
                        underwriting.reservePriceVerdict === 'VIABLE_ABOVE_RESERVE'
                          ? 'border-state-success/30 bg-state-success-bg text-fg-primary'
                          : 'border-state-error/30 bg-state-error-bg text-fg-primary'
                      }`}
                    >
                      <Scale className="w-4 h-4 shrink-0 mt-0.5 text-primary-400" aria-hidden="true" />
                      <span>
                        Uniform Rule 46A Reserve Price:{' '}
                        <strong className="font-mono">
                          {formatZar(underwriting.rule46aReservePriceZar, WHOLE_ZAR_OPTIONS)}
                        </strong>{' '}
                        (Spread:{' '}
                        <strong className="font-mono">
                          {underwriting.reserveSpreadZar >= 0 ? '+' : ''}
                          {formatZar(underwriting.reserveSpreadZar, WHOLE_ZAR_OPTIONS)}
                        </strong>
                        ).
                      </span>
                    </div>
                  )}

                  {/* Uniform Rule 46A Sheriff Commission Sliding Scale */}
                  <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-fg-primary">
                        Uniform Rule 46A Sheriff Commission Sliding Scale
                      </h3>
                      <span className="font-mono font-bold text-primary-300">
                        {formatZar(
                          underwriting.sheriffCommission.totalCommissionInclVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}{' '}
                        {underwriting.sheriffCommission.sheriffVatRegistered
                          ? '(incl. 15% VAT)'
                          : '(excl. VAT)'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-fg-secondary">
                      <div>
                        Tier 1 (6% first R100k):{' '}
                        {formatZar(
                          underwriting.sheriffCommission.tier1CommissionExVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </div>
                      <div>
                        Tier 2 (3.5% next R300k):{' '}
                        {formatZar(
                          underwriting.sheriffCommission.tier2CommissionExVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </div>
                      <div>
                        Tier 3 (1.5% balance):{' '}
                        {formatZar(
                          underwriting.sheriffCommission.tier3CommissionExVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </div>
                    </div>
                    <p className="font-mono text-primary-300 pt-1">
                      Statutory Basis: {underwriting.citations.rule46a.fullCitation}
                    </p>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-border-default bg-canvas p-4 text-xs text-fg-secondary">
                  Enter valid underwriting inputs on the left to compute your maximum safe bid
                  ceiling.
                </div>
              )}
            </section>

            {/* Section 118(1) vs Section 118(3) Municipal Debt Separation */}
            {underwriting && (
              <section
                aria-labelledby="auction-section118-heading"
                className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
              >
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    FY2026/27 Post-SAPOA Property Rates · Municipal Clearance vs Historical Debt
                  </p>
                  <h2
                    id="auction-section118-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <ShieldCheck className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    Section 118(1) Clearance vs Section 118(3) Historical Debt
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Section 118(1) Card */}
                  <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-fg-primary">
                        Section 118(1) Mandatory Clearance
                      </h3>
                      <span className="font-mono font-bold text-primary-400">
                        {formatZar(
                          underwriting.section118One.totalSection118OneLiabilityZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </span>
                    </div>
                    <p className="text-fg-secondary">
                      Two-year municipal arrears estimate:{' '}
                      <strong className="font-mono text-fg-primary">
                        {formatZar(
                          underwriting.section118One.twoYearArrearsEstimateZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </strong>
                    </p>
                    <p className="text-fg-secondary">
                      {underwriting.section118One.advanceMonths}-month advance rates buffer (
                      {formatZar(underwriting.section118One.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}
                      /mo):{' '}
                      <strong className="font-mono text-fg-primary">
                        {formatZar(
                          underwriting.section118One.verifiedAdvanceBufferZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </strong>
                    </p>
                    <p className="font-mono text-primary-300 pt-1">
                      Citation: {underwriting.citations.section118One.fullCitation}
                    </p>
                  </div>

                  {/* Section 118(3) Card */}
                  <div className="rounded-xl border border-state-warning/30 bg-canvas p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-fg-primary">
                        Section 118(3) Historical Debt (&gt;2 Yrs)
                      </h3>
                      <span className="font-mono font-bold text-state-warning">
                        {formatZar(
                          underwriting.section118Three.historicalArrearsEstimateZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </span>
                    </div>
                    <p className="text-fg-secondary">
                      Bid-ceiling deduction:{' '}
                      <strong className="font-mono text-fg-primary">
                        {underwriting.section118Three.includedInBidCeilingStressTest
                          ? formatZar(
                              underwriting.section118Three.stressTestAllocationZar,
                              WHOLE_ZAR_OPTIONS
                            )
                          : 'R 0 (excluded per Jordaan precedent)'}
                      </strong>
                    </p>
                    <p className="text-fg-secondary leading-relaxed">
                      {underwriting.section118Three.jordaanPrecedentNotice}
                    </p>
                    <p className="text-state-warning leading-relaxed">
                      {underwriting.section118Three.conditionsOfSaleWarning}
                    </p>
                    <p className="font-mono text-primary-300 pt-1">
                      Citation: {underwriting.citations.section118Three.fullCitation}
                    </p>
                  </div>
                </div>

                {/* Provisional Annexure 6 Fixed Utilities Gate */}
                <div
                  className={`rounded-xl border p-4 text-xs flex items-start gap-2.5 ${
                    underwriting.section118One.fixedUtilitiesProvisional
                      ? 'border-state-warning/30 bg-state-warning-bg text-fg-primary'
                      : 'border-state-success/30 bg-state-success-bg text-fg-primary'
                  }`}
                >
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      underwriting.section118One.fixedUtilitiesProvisional
                        ? 'text-state-warning'
                        : 'text-state-success'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-bold text-fg-primary">
                      Annexure 6 Fixed Utility Tariffs:{' '}
                      {underwriting.section118One.fixedUtilitiesProvisional
                        ? 'Provisional — Excluded from Verified Totals'
                        : 'Verified'}
                    </p>
                    <p className="text-fg-secondary leading-relaxed">
                      {underwriting.section118One.utilityScheduleNotice}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* PIE Act Section 4 Eviction Carry & Acquisition Cost Summary */}
            {underwriting && (
              <section
                aria-labelledby="auction-pie-heading"
                className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                      Occupancy Risk &amp; Total Non-Bid Acquisition Costs
                    </p>
                    <h2
                      id="auction-pie-heading"
                      className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                    >
                      <Home className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                      PIE Act Eviction Carry &amp; Holding Costs
                    </h2>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold text-primary-300">
                    {underwriting.pieEvictionCarry.evictionMonths} mo eviction carry
                  </span>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <p className="font-semibold text-fg-secondary uppercase tracking-wider">
                      PIE Eviction Carry Total
                    </p>
                    <p className="text-lg font-extrabold font-mono text-fg-primary mt-1">
                      {formatZar(
                        underwriting.pieEvictionCarry.totalEvictionCarryZar,
                        WHOLE_ZAR_OPTIONS
                      )}
                    </p>
                    <p className="text-fg-secondary">
                      Legal {formatZar(underwriting.pieEvictionCarry.evictionLegalFeeZar, WHOLE_ZAR_OPTIONS)} + finance{' '}
                      {formatZar(underwriting.pieEvictionCarry.holdingFinanceCarryZar, WHOLE_ZAR_OPTIONS)} + rates{' '}
                      {formatZar(underwriting.pieEvictionCarry.municipalRatesCarryZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-fg-secondary uppercase tracking-wider">
                      Post-Eviction Carry ({underwriting.postEvictionHoldingMonths} mo)
                    </p>
                    <p className="text-lg font-extrabold font-mono text-fg-primary mt-1">
                      {formatZar(underwriting.postEvictionHoldingCarryZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                    <p className="text-fg-secondary">
                      Levies {formatZar(underwriting.bodyCorporateOrSraLeviesZar, WHOLE_ZAR_OPTIONS)} · Transfer{' '}
                      {formatZar(underwriting.estimatedTransferCostsZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-fg-secondary uppercase tracking-wider">
                      Total Non-Bid Costs
                    </p>
                    <p className="text-lg font-extrabold font-mono text-primary-400 mt-1">
                      {formatZar(underwriting.totalNonBidCostsZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                    <p className="text-fg-secondary">
                      Includes rehab {formatZar(underwriting.rehabBudgetZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                  </div>
                </div>

                <p className="text-xs font-mono text-primary-300">
                  Statutory Basis: {underwriting.citations.pieActSection4.fullCitation}
                </p>
              </section>
            )}

            {/* Fail-Closed Coverage Notices (UNKNOWN_COVERAGE) */}
            {underwriting && (
              <section
                aria-labelledby="auction-coverage-heading"
                className="rounded-2xl border border-state-warning/30 bg-elevated p-5 sm:p-6 space-y-3"
              >
                <h2
                  id="auction-coverage-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <ShieldAlert className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
                  Data Coverage &amp; Fail-Closed Verification Status
                </h2>

                <div className="space-y-2.5 text-xs">
                  {[
                    underwriting.coverage.parcelMunicipalArrears,
                    underwriting.coverage.spatialHazardLayers,
                  ].map((record) => (
                    <div
                      key={record.key}
                      className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-fg-primary">{record.label}</span>
                        <span className="rounded-full border border-state-warning/40 bg-elevated px-2.5 py-0.5 font-mono font-bold text-state-warning">
                          {record.status}
                        </span>
                      </div>
                      <p className="text-fg-secondary leading-relaxed">{record.notice}</p>
                    </div>
                  ))}
                </div>

                <ul className="space-y-1 text-xs text-fg-secondary pt-1">
                  {underwriting.disclaimers.map((note) => (
                    <li key={note} className="flex items-start gap-2">
                      <Info
                        className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Feasibility Dossier CTA Card (DOSSIER_TIERS) */}
            <section
              aria-labelledby="auction-dossier-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Pre-Auction Verification Dossier
                </p>
                <h2
                  id="auction-dossier-cta-heading"
                  className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                  Verify Zoning, Floodlines &amp; Blockers Before Bidding
                </h2>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                Order a sealed City of Cape Town parcel fact pack or full PermitWise feasibility
                dossier before committing your 10% Sheriff deposit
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
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-primary-500/60 bg-primary-600/15 hover:bg-primary-600/25 px-4 py-2.5 text-xs font-bold text-primary-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier1Spec.shortLabel} Fact Pack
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
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier2Spec.shortLabel} Feasibility Dossier
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-border-default bg-canvas p-3 text-xs text-fg-secondary flex items-start gap-2">
                <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{popiaNotice}</span>
              </div>
            </section>

            {/* Distressed Acquisition & Conveyancing Team Plan CTA */}
            <section
              aria-labelledby="auction-team-cta-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-primary-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                    For Distressed Funds &amp; Conveyancers · {teamPlan.name} Plan
                  </p>
                  <h2
                    id="auction-team-cta-heading"
                    className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <Users className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    Coordinate Auction Diligence Across Your Acquisition Team
                  </h2>
                </div>
                <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold text-primary-300">
                  {formatZar(teamPlan.monthlyPriceZar, WHOLE_ZAR_OPTIONS)} / month
                </span>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                {teamPlan.tagline} Equip up to{' '}
                <strong className="text-fg-primary">{teamPlan.maxUsers} workspace seats</strong>{' '}
                with{' '}
                <strong className="text-fg-primary">
                  {teamPlan.exportQuota} monthly dossier &amp; CSV exports
                </strong>{' '}
                for your acquisitions analysts, conveyancers, and auction bidders.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/register-tenant"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-2.5 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Start {teamPlan.name} Workspace (
                  {formatZar(teamPlan.monthlyPriceZar, WHOLE_ZAR_OPTIONS)}/mo)
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </Link>
                <Link
                  to="/#pricing"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-default bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Compare All Workspace Plans
                </Link>
              </div>
            </section>
          </div>
        </div>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Auction bid ceilings, Sheriff commission estimates, and Section 118 breakdowns are
            advisory underwriting aids only and do not replace legal advice or Sheriff Conditions
            of Sale.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/sell-ready"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Sell-Ready Screener
            </Link>
            <Link
              to={
                underwriting
                  ? `/rates?val=${Math.round(underwriting.municipalValuationZar)}&cat=${category}`
                  : '/rates'
              }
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
