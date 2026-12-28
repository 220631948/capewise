/**
 * ============================================================
 * FILE: src/components/transfer/TransferCostsCalculatorPanel.tsx
 * PURPOSE:
 *   Interactive South African Transfer Duty, Bond Registration,
 *   Conveyancing Fee, and City of Cape Town FY2026/27 Holding-Cost
 *   Calculator panel for the public /transfer-costs route.
 *
 * RESPONSIBILITIES:
 *   - Compute SARS transfer duty (2025/26 & 2026/27 effective 1 April 2025),
 *     indicative conveyancing/bond fees, Deeds Office levies, monthly bond
 *     amortization, and CoCT FY2026/27 monthly rates at 0ms
 *   - Support cash buyers (100% deposit hides bond fees and sets bond repayment to R0)
 *     and VAT-inclusive developer sales (R0 transfer duty with statutory note)
 *   - Validate numeric inputs onBlur without premature role="alert" while typing
 *   - Provide optional Erf + suburb lookup via GET /api/commercial/lookup/erf
 *     with 200 prefill, 409 suburb disambiguation, 404 manual fallback, and 503 offline fallback
 *   - Sync clean URL query params and expose one-click copy-link action
 *   - Render pre-offer Sealed Due-Diligence Dossier upsell card wired to DOSSIER_TIERS,
 *     SAMPLE_SEA_POINT_PDF_HREF, getPopiaWarrantyNotice(), and lazy CommercialSnapshotCheckoutModal
 *
 * ARCHITECTURE ROLE:
 *   Primary calculator UI mounted by src/pages/TransferCostsPage.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - TransferCostsCalculatorPanel
 *   - TransferCostsStateSnapshot
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/utils/transferCostCalculator
 *   - @/utils/transferCostUrl
 *   - @/utils/ratesCalculatorUrl (inferRatesCategoryFromZoning)
 *   - @/services/SpatialComputationService (checkValuationSanityZar, CoctRatesCategory)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED, COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, SAMPLE_SEA_POINT_PDF_HREF, getPopiaWarrantyNotice)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: initial query params from TransferCostsPage + live user edits + optional Erf lookup
 *   Output: 0ms closing-cash & monthly holding-cost schedule + onStateChange URL sync + checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /transfer-costs buyer closing & holding cost calculator.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens (bg-canvas, bg-elevated, bg-muted, text-fg-primary,
 *     text-fg-secondary, border-border-default, primary-*, state-*, var(--focus-ring)) only.
 *   - Never use raw hex, slate-*, zinc-*, or surface-950 inside this component.
 *   - Never include internal governance markers or engineering jargon in user-facing copy.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  FileDown,
  Info,
  Link2,
  MapPin,
  Search,
  Shield,
} from 'lucide-react';
import {
  checkValuationSanityZar,
  type CoctRatesCategory,
} from '@/services/SpatialComputationService';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
} from '@/config/complianceFlags';
import {
  computeTransferAndHoldingCosts,
  SARS_TRANSFER_DUTY_EFFECTIVE_LABEL,
} from '@/utils/transferCostCalculator';
import {
  buildTransferCostPath,
  DEFAULT_TRANSFER_COST_INPUTS,
  MAX_BOND_TERM_YEARS,
  MAX_INTEREST_RATE_PCT,
  MIN_BOND_TERM_YEARS,
  MIN_INTEREST_RATE_PCT,
} from '@/utils/transferCostUrl';
import { inferRatesCategoryFromZoning } from '@/utils/ratesCalculatorUrl';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  SAMPLE_SEA_POINT_PDF_HREF,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { useAuth } from '@/contexts/AuthContext';
import { formatZar } from '@/utils/formatters';
import { Switch } from '@/components/ui/Switch';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const DEPOSIT_PRESET_PCTS = [0, 10, 20, 100] as const;
const BOND_TERM_PRESETS = [10, 15, 20, 25, 30] as const;
const RATES_CATEGORIES: readonly { value: CoctRatesCategory; label: string }[] = [
  { value: 'residential', label: 'Residential' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'industrial', label: 'Industrial' },
] as const;

export interface TransferCostsStateSnapshot {
  purchasePriceZar: number;
  depositZar: number;
  annualInterestRatePct: number;
  bondTermYears: number;
  isVatInclusive: boolean;
  ratesCategory: CoctRatesCategory;
  erfNumber?: string;
  suburb?: string;
}

export interface TransferCostsCalculatorPanelProps {
  initialPriceZar?: number;
  initialDepositZar?: number;
  initialInterestRatePct?: number;
  initialBondTermYears?: number;
  initialVatInclusive?: boolean;
  initialCategory?: CoctRatesCategory;
  initialErf?: string;
  initialSuburb?: string;
  onStateChange?: (state: TransferCostsStateSnapshot) => void;
}

interface ResolvedErfParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

export const TransferCostsCalculatorPanel: React.FC<TransferCostsCalculatorPanelProps> = ({
  initialPriceZar,
  initialDepositZar,
  initialInterestRatePct,
  initialBondTermYears,
  initialVatInclusive,
  initialCategory,
  initialErf,
  initialSuburb,
  onStateChange,
}) => {
  const { user } = useAuth();

  const resolvedInitialPrice = initialPriceZar ?? DEFAULT_TRANSFER_COST_INPUTS.price;
  const resolvedInitialDeposit = initialDepositZar ?? DEFAULT_TRANSFER_COST_INPUTS.deposit;
  const resolvedInitialRate = initialInterestRatePct ?? DEFAULT_TRANSFER_COST_INPUTS.rate;
  const resolvedInitialTerm = initialBondTermYears ?? DEFAULT_TRANSFER_COST_INPUTS.term;
  const resolvedInitialVat = initialVatInclusive ?? DEFAULT_TRANSFER_COST_INPUTS.vat;
  const resolvedInitialCat = initialCategory ?? DEFAULT_TRANSFER_COST_INPUTS.cat;

  // Numeric form state (raw strings for clean typing + onBlur validation)
  const [priceInput, setPriceInput] = useState<string>(String(resolvedInitialPrice));
  const [purchasePriceZar, setPurchasePriceZar] = useState<number>(resolvedInitialPrice);
  const [priceTouched, setPriceTouched] = useState(false);

  const [depositInput, setDepositInput] = useState<string>(String(resolvedInitialDeposit));
  const [depositZar, setDepositZar] = useState<number>(resolvedInitialDeposit);
  const [depositTouched, setDepositTouched] = useState(false);

  const [rateInput, setRateInput] = useState<string>(String(resolvedInitialRate));
  const [annualInterestRatePct, setAnnualInterestRatePct] = useState<number>(resolvedInitialRate);
  const [rateTouched, setRateTouched] = useState(false);

  const [termInput, setTermInput] = useState<string>(String(resolvedInitialTerm));
  const [bondTermYears, setBondTermYears] = useState<number>(resolvedInitialTerm);
  const [termTouched, setTermTouched] = useState(false);

  const [isVatInclusive, setIsVatInclusive] = useState<boolean>(resolvedInitialVat);
  const [ratesCategory, setRatesCategory] = useState<CoctRatesCategory>(resolvedInitialCat);

  // Erf lookup state
  const [erfInput, setErfInput] = useState<string>(initialErf ?? '');
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb ?? '');
  const [activeErf, setActiveErf] = useState<string>(initialErf ?? '');
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb ?? '');
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedErfParcel | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [isLookingUpErf, setIsLookingUpErf] = useState(false);
  const [erfLookupMessage, setErfLookupMessage] = useState<string | null>(null);
  const [erfLookupSeverity, setErfLookupSeverity] = useState<'warning' | 'error' | null>(null);
  const lookupRequestIdRef = useRef(0);

  // Share link state
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dossier checkout modal state
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('TIER_1_FACTUAL');

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Validation (evaluated onBlur — never emit role="alert" mid-typing)
  const priceError = useMemo(() => {
    if (!priceTouched) return null;
    if (priceInput.trim() === '') return 'Enter a purchase price in South African Rand (ZAR).';
    const num = Number(priceInput);
    if (!Number.isFinite(num) || num < 0) {
      return 'Purchase price must be a non-negative Rand amount.';
    }
    return null;
  }, [priceInput, priceTouched]);

  const priceSanity = useMemo(() => {
    if (!priceTouched || priceError) return null;
    const num = Number(priceInput);
    if (!Number.isFinite(num) || num <= 0) return null;
    const check = checkValuationSanityZar(num);
    return check.suspicious && check.suggestedZar ? check : null;
  }, [priceInput, priceTouched, priceError]);

  const depositError = useMemo(() => {
    if (!depositTouched) return null;
    if (depositInput.trim() === '') return null;
    const num = Number(depositInput);
    if (!Number.isFinite(num) || num < 0) {
      return 'Deposit must be R0 or a positive Rand amount.';
    }
    if (purchasePriceZar > 0 && num > purchasePriceZar) {
      return 'Deposit exceeds the purchase price; calculations cap the deposit at 100% of the purchase price.';
    }
    return null;
  }, [depositInput, depositTouched, purchasePriceZar]);

  const rateError = useMemo(() => {
    if (!rateTouched) return null;
    const num = Number(rateInput);
    if (!Number.isFinite(num) || num < MIN_INTEREST_RATE_PCT || num > MAX_INTEREST_RATE_PCT) {
      return `Enter an annual interest rate between ${MIN_INTEREST_RATE_PCT}% and ${MAX_INTEREST_RATE_PCT}%.`;
    }
    return null;
  }, [rateInput, rateTouched]);

  const termError = useMemo(() => {
    if (!termTouched) return null;
    const num = Number(termInput);
    if (!Number.isFinite(num) || num < MIN_BOND_TERM_YEARS || num > MAX_BOND_TERM_YEARS) {
      return `Enter a bond term between ${MIN_BOND_TERM_YEARS} and ${MAX_BOND_TERM_YEARS} years.`;
    }
    return null;
  }, [termInput, termTouched]);

  // Core 0ms calculation
  const result = useMemo(
    () =>
      computeTransferAndHoldingCosts({
        purchasePriceZar,
        depositZar,
        annualInterestRatePct,
        bondTermYears,
        isVatInclusive,
        ratesCategory,
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
      }),
    [
      purchasePriceZar,
      depositZar,
      annualInterestRatePct,
      bondTermYears,
      isVatInclusive,
      ratesCategory,
    ]
  );

  // Sync URL query params
  useEffect(() => {
    if (!onStateChange) return;
    onStateChange({
      purchasePriceZar,
      depositZar,
      annualInterestRatePct,
      bondTermYears,
      isVatInclusive,
      ratesCategory,
      erfNumber: activeErf || undefined,
      suburb: activeSuburb || undefined,
    });
  }, [
    onStateChange,
    purchasePriceZar,
    depositZar,
    annualInterestRatePct,
    bondTermYears,
    isVatInclusive,
    ratesCategory,
    activeErf,
    activeSuburb,
  ]);

  const handlePriceChange = (raw: string) => {
    setPriceInput(raw);
    const parsed = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
      setPurchasePriceZar(Math.round(parsed));
    }
  };

  const handleDepositChange = (raw: string) => {
    setDepositInput(raw);
    if (raw.trim() === '') {
      setDepositZar(0);
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      setDepositZar(Math.round(parsed));
    }
  };

  const handleDepositPreset = (pct: number) => {
    const nextDeposit = Math.round((purchasePriceZar * pct) / 100);
    setDepositZar(nextDeposit);
    setDepositInput(String(nextDeposit));
    setDepositTouched(false);
  };

  const handleRateChange = (raw: string) => {
    setRateInput(raw);
    const parsed = Number(raw);
    if (
      raw.trim() !== '' &&
      Number.isFinite(parsed) &&
      parsed >= MIN_INTEREST_RATE_PCT &&
      parsed <= MAX_INTEREST_RATE_PCT
    ) {
      setAnnualInterestRatePct(parsed);
    }
  };

  const handleTermChange = (raw: string) => {
    setTermInput(raw);
    const parsed = Number(raw);
    if (
      raw.trim() !== '' &&
      Number.isFinite(parsed) &&
      parsed >= MIN_BOND_TERM_YEARS &&
      parsed <= MAX_BOND_TERM_YEARS
    ) {
      setBondTermYears(Math.round(parsed));
    }
  };

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupMessage('Enter a City of Cape Town Erf number to look up parcel context.');
        setErfLookupSeverity('warning');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupMessage(
          'Live Erf lookup is unavailable in this environment. You can still enter your purchase price and category manually below.'
        );
        setErfLookupSeverity('warning');
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupMessage(null);
      setErfLookupSeverity(null);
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
            setErfLookupMessage(
              `Erf ${erfQuery} appears in multiple Cape Town suburbs. Select the matching suburb below.`
            );
            setErfLookupSeverity('warning');
          } else {
            setErfLookupMessage(
              'Multiple suburbs match this Erf number. Specify a suburb and try again, or enter your valuation manually.'
            );
            setErfLookupSeverity('warning');
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupMessage(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can continue with manual inputs below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or continue with manual inputs below.`
          );
          setErfLookupSeverity('warning');
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupMessage(
            'City of Cape Town cadastre lookup is temporarily offline. You can still calculate transfer duty and holding costs manually below.'
          );
          setErfLookupSeverity('error');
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
        setActiveErf(nextErf);
        setActiveSuburb(nextSuburb);
        setErfInput(nextErf);
        setSuburbInput(nextSuburb);

        if (nextZoning) {
          setRatesCategory(inferRatesCategoryFromZoning(nextZoning));
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupMessage(
          'Unable to reach City of Cape Town cadastre lookup right now. You can still calculate transfer duty and holding costs manually below.'
        );
        setErfLookupSeverity('error');
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput]
  );

  const handleCopyShareLink = async () => {
    const relativePath = buildTransferCostPath({
      price: purchasePriceZar,
      deposit: depositZar,
      rate: annualInterestRatePct,
      term: bondTermYears,
      vat: isVatInclusive,
      erf: activeErf || undefined,
      suburb: activeSuburb || undefined,
      cat: ratesCategory,
    });
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${relativePath}`
        : relativePath;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopyStatus('copied');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopyStatus('idle'), 3000);
    } catch {
      setCopyStatus('error');
    }
  };

  const openDossierCheckout = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  };

  const popiaNotice = getPopiaWarrantyNotice();
  const tier1 = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  return (
    <div className="space-y-8">
      {/* 1. Optional Erf & Suburb Lookup */}
      <section
        aria-labelledby="erf-lookup-heading"
        className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2
              id="erf-lookup-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Optional: Prefill Cape Town Erf Context
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Look up a City of Cape Town parcel to auto-map zoning to municipal rates category and
              attach the Erf to your shareable breakdown.
            </p>
          </div>
          {!COCT_COMMERCIAL_CLEARANCE_APPROVED && (
            <span className="inline-flex items-center rounded-full border border-border-default bg-muted px-2.5 py-1 text-[11px] font-medium text-fg-secondary">
              Public open-data cadastre lookup
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleErfLookup();
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
        >
          <div className="sm:col-span-4 space-y-1.5">
            <label
              htmlFor="transfer-erf-input"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Erf number
            </label>
            <input
              id="transfer-erf-input"
              type="text"
              value={erfInput}
              onChange={(e) => setErfInput(e.target.value)}
              placeholder="e.g. 1234"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
          <div className="sm:col-span-5 space-y-1.5">
            <label
              htmlFor="transfer-suburb-input"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Suburb (optional)
            </label>
            <input
              id="transfer-suburb-input"
              type="text"
              value={suburbInput}
              onChange={(e) => setSuburbInput(e.target.value)}
              placeholder="e.g. SEA POINT"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={isLookingUpErf}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-bold text-sm px-4 py-2 transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isLookingUpErf ? 'Looking up…' : 'Lookup Erf'}
            </button>
          </div>
        </form>

        {/* 409 Ambiguous Suburb Disambiguation */}
        {ambiguousSuburbs.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-state-warning-border bg-state-warning-bg p-4 space-y-3"
          >
            <p className="text-xs font-semibold text-state-warning flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              {erfLookupMessage}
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
                  className="min-h-[44px] rounded-lg border border-state-warning-border bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {suburbOption}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 404 / 503 / Validation Feedback */}
        {erfLookupMessage && ambiguousSuburbs.length === 0 && (
          <div
            role={erfLookupSeverity === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={
              erfLookupSeverity === 'error'
                ? 'rounded-xl border border-state-error-border bg-state-error-bg p-3.5 text-xs text-state-error flex items-start gap-2'
                : 'rounded-xl border border-state-warning-border bg-state-warning-bg p-3.5 text-xs text-state-warning flex items-start gap-2'
            }
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{erfLookupMessage}</span>
          </div>
        )}

        {/* 200 Resolved Parcel Context */}
        {resolvedParcel && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-state-success-border bg-state-success-bg p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="space-y-1">
              <p className="text-xs font-bold text-state-success flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                Parcel matched: Erf {resolvedParcel.erfNumber}
                {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
              </p>
              <p className="text-xs text-fg-secondary">
                {resolvedParcel.zoning ? `Zoning: ${resolvedParcel.zoning}` : 'Zoning not listed'}
                {resolvedParcel.extentM2 !== null
                  ? ` · Extent: ${resolvedParcel.extentM2.toLocaleString('en-ZA')} m²`
                  : ''}
                {resolvedParcel.address ? ` · ${resolvedParcel.address}` : ''}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-elevated px-3 py-1 text-xs font-semibold text-fg-primary">
              <Building2 className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
              Rates category: {ratesCategory}
            </span>
          </div>
        )}
      </section>

      {/* 2. Inputs & Results Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Transaction & Bond Inputs */}
        <section
          aria-labelledby="transaction-inputs-heading"
          className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <h2 id="transaction-inputs-heading" className="text-base font-bold text-fg-primary">
            Purchase &amp; Bond Inputs
          </h2>

          {/* Purchase Price */}
          <div className="space-y-1.5">
            <label
              htmlFor="transfer-price-input"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Purchase price (ZAR)
            </label>
            <input
              id="transfer-price-input"
              type="number"
              inputMode="decimal"
              min={0}
              step={50000}
              value={priceInput}
              onChange={(e) => handlePriceChange(e.target.value)}
              onBlur={() => setPriceTouched(true)}
              aria-invalid={Boolean(priceError)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            {priceError && (
              <p role="alert" className="text-xs text-state-error flex items-center gap-1.5 mt-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {priceError}
              </p>
            )}
            {priceSanity && priceSanity.suggestedZar && (
              <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 flex flex-wrap items-center justify-between gap-2 mt-1">
                <span className="text-xs text-state-warning">
                  Looks like millions shorthand.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = priceSanity.suggestedZar!;
                    setPurchasePriceZar(nextVal);
                    setPriceInput(String(nextVal));
                  }}
                  className="min-h-[44px] rounded-md border border-state-warning-border bg-elevated px-3 py-1.5 text-xs font-bold text-fg-primary hover:bg-muted cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Did you mean {formatZar(priceSanity.suggestedZar, WHOLE_ZAR_OPTIONS)}?
                </button>
              </div>
            )}
          </div>

          {/* Deposit Amount + Quick Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="transfer-deposit-input"
                className="block text-xs font-semibold text-fg-secondary"
              >
                Deposit (ZAR)
              </label>
              <span className="text-xs font-mono text-fg-secondary">
                {result.depositPercent}% of price
              </span>
            </div>
            <input
              id="transfer-deposit-input"
              type="number"
              inputMode="decimal"
              min={0}
              step={25000}
              value={depositInput}
              onChange={(e) => handleDepositChange(e.target.value)}
              onBlur={() => setDepositTouched(true)}
              aria-invalid={Boolean(depositError)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Deposit percentage presets">
              {DEPOSIT_PRESET_PCTS.map((pct) => {
                const isActive =
                  purchasePriceZar > 0 && Math.abs(result.depositPercent - pct) < 0.2;
                return (
                  <button
                    key={pct}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleDepositPreset(pct)}
                    className={
                      isActive
                        ? 'min-h-[44px] rounded-lg border border-primary-500 bg-primary-600/20 text-xs font-bold text-fg-primary px-2 py-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
                        : 'min-h-[44px] rounded-lg border border-border-default bg-muted text-xs font-semibold text-fg-secondary hover:text-fg-primary px-2 py-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
                    }
                  >
                    {pct === 100 ? '100% Cash' : `${pct}%`}
                  </button>
                );
              })}
            </div>
            {depositError && (
              <p role="alert" className="text-xs text-state-error flex items-center gap-1.5 mt-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {depositError}
              </p>
            )}
          </div>

          {/* Interest Rate & Bond Term */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="transfer-rate-input"
                className="block text-xs font-semibold text-fg-secondary"
              >
                Interest rate (% p.a.)
              </label>
              <input
                id="transfer-rate-input"
                type="number"
                inputMode="decimal"
                min={MIN_INTEREST_RATE_PCT}
                max={MAX_INTEREST_RATE_PCT}
                step={0.25}
                value={rateInput}
                onChange={(e) => handleRateChange(e.target.value)}
                onBlur={() => setRateTouched(true)}
                aria-invalid={Boolean(rateError)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              {rateError && (
                <p role="alert" className="text-xs text-state-error mt-1">
                  {rateError}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="transfer-term-input"
                className="block text-xs font-semibold text-fg-secondary"
              >
                Bond term (years)
              </label>
              <select
                id="transfer-term-input"
                value={bondTermYears}
                onChange={(e) => handleTermChange(e.target.value)}
                onBlur={() => setTermTouched(true)}
                aria-invalid={Boolean(termError)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {BOND_TERM_PRESETS.map((years) => (
                  <option key={years} value={years}>
                    {years} years
                  </option>
                ))}
              </select>
              {termError && (
                <p role="alert" className="text-xs text-state-error mt-1">
                  {termError}
                </p>
              )}
            </div>
          </div>

          {/* VAT-Inclusive Developer Sale Toggle */}
          <div className="rounded-xl border border-border-default bg-muted/60 p-3.5 space-y-2">
            <label
              htmlFor="vat-inclusive-switch"
              className="flex min-h-[44px] items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <span className="block text-xs font-bold text-fg-primary">
                  VAT-inclusive developer / vendor sale
                </span>
                <span className="block text-[11px] text-fg-secondary mt-0.5">
                  Toggle on when VAT is included in the purchase price (SARS Transfer Duty = R0).
                </span>
              </div>
              <Switch
                id="vat-inclusive-switch"
                checked={isVatInclusive}
                onCheckedChange={(checked) => setIsVatInclusive(Boolean(checked))}
              />
            </label>
            {result.transferDuty.statutoryNote && (
              <p
                role="status"
                aria-live="polite"
                className="rounded-lg border border-state-info-border bg-state-info-bg p-2.5 text-xs text-state-info flex items-start gap-2"
              >
                <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{result.transferDuty.statutoryNote}</span>
              </p>
            )}
          </div>

          {/* CoCT Municipal Rates Category */}
          <div className="space-y-1.5">
            <label
              htmlFor="transfer-category-select"
              className="block text-xs font-semibold text-fg-secondary"
            >
              City of Cape Town rates category (FY2026/27)
            </label>
            <select
              id="transfer-category-select"
              value={ratesCategory}
              onChange={(e) => setRatesCategory(e.target.value as CoctRatesCategory)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {RATES_CATEGORIES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {/* Copy Shareable Link */}
          <div className="pt-2 border-t border-border-default flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-border-control bg-muted hover:bg-canvas px-4 py-2 text-xs font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {copyStatus === 'copied' ? (
                <>
                  <Check className="w-4 h-4 text-state-success" aria-hidden="true" />
                  Shareable link copied
                </>
              ) : (
                <>
                  <Link2 className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  Copy shareable breakdown link
                </>
              )}
            </button>
            <span className="sr-only" role="status" aria-live="polite">
              {copyStatus === 'copied'
                ? 'Shareable transfer cost link copied to clipboard.'
                : copyStatus === 'error'
                  ? 'Could not access clipboard.'
                  : ''}
            </span>
          </div>
        </section>

        {/* Right: Cost Summary & Breakdown */}
        <section
          aria-labelledby="cost-summary-heading"
          className="lg:col-span-7 space-y-5"
        >
          <h2 id="cost-summary-heading" className="sr-only">
            Upfront Cash and Monthly Holding Cost Breakdown
          </h2>

          {/* Top KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-primary-500/40 bg-elevated p-5 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                Total Upfront Cash Needed
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold font-mono text-fg-primary">
                {formatZar(result.totalUpfrontCashNeededZar, WHOLE_ZAR_OPTIONS)}
              </p>
              <p className="text-xs text-fg-secondary">
                Deposit ({formatZar(result.depositZar, WHOLE_ZAR_OPTIONS)}) + closing costs (
                {formatZar(result.totalClosingCostsExDepositZar, WHOLE_ZAR_OPTIONS)})
              </p>
            </div>

            <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                Est. Monthly Holding Cost
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold font-mono text-primary-400">
                {formatZar(result.totalMonthlyHoldingCostZar, WHOLE_ZAR_OPTIONS)}
                <span className="text-sm font-normal text-fg-secondary"> / mo</span>
              </p>
              <p className="text-xs text-fg-secondary">
                Bond ({formatZar(result.bondAmortization.monthlyRepaymentZar, WHOLE_ZAR_OPTIONS)}) +
                CoCT FY2026/27 rates (
                {formatZar(result.coctRates.monthlyRatesZar, WHOLE_ZAR_OPTIONS)})
              </p>
            </div>
          </div>

          {/* Itemized Upfront Closing Costs */}
          <div className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-primary">
                Upfront Closing &amp; Transfer Costs
              </h3>
              <span className="text-[11px] font-mono text-fg-secondary">
                {SARS_TRANSFER_DUTY_EFFECTIVE_LABEL}
              </span>
            </div>

            <dl className="divide-y divide-border-default text-sm">
              <div className="py-2.5 flex items-baseline justify-between gap-3">
                <div>
                  <dt className="font-semibold text-fg-primary">SARS Transfer Duty</dt>
                  <dd className="text-xs text-fg-secondary">{result.transferDuty.bracketLabel}</dd>
                </div>
                <dd className="font-mono font-bold text-fg-primary shrink-0">
                  {formatZar(result.transferDuty.dutyZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>

              <div className="py-2.5 flex items-baseline justify-between gap-3">
                <div>
                  <dt className="font-semibold text-fg-primary">
                    Transfer Conveyancing Fee (est., incl. VAT &amp; disbursements)
                  </dt>
                  <dd className="text-xs text-fg-secondary">
                    Fee {formatZar(result.transferConveyancing.professionalFeeExVatZar, WHOLE_ZAR_OPTIONS)}{' '}
                    + VAT {formatZar(result.transferConveyancing.vatZar, WHOLE_ZAR_OPTIONS)} +
                    disbursements{' '}
                    {formatZar(result.transferConveyancing.disbursementsInclVatZar, WHOLE_ZAR_OPTIONS)}
                  </dd>
                </div>
                <dd className="font-mono font-semibold text-fg-primary shrink-0">
                  {formatZar(result.transferConveyancing.totalInclVatZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>

              <div className="py-2.5 flex items-baseline justify-between gap-3">
                <div>
                  <dt className="font-semibold text-fg-primary">
                    Deeds Office Transfer Levy (est.)
                  </dt>
                  <dd className="text-xs text-fg-secondary">
                    Prescribed Deeds Registries Act schedule (zero-rated)
                  </dd>
                </div>
                <dd className="font-mono font-semibold text-fg-primary shrink-0">
                  {formatZar(result.transferDeedsOfficeLevyZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>

              {result.isCashPurchase ? (
                <div className="py-3">
                  <div className="rounded-lg border border-state-success-border bg-state-success-bg px-3 py-2 text-xs text-state-success font-medium">
                    Cash purchase (100% deposit): Bond registration attorney fees, Deeds Office
                    bond levy, and monthly bond repayments are R 0.
                  </div>
                </div>
              ) : (
                <>
                  <div className="py-2.5 flex items-baseline justify-between gap-3">
                    <div>
                      <dt className="font-semibold text-fg-primary">
                        Bond Registration Attorney Fee (est., incl. VAT &amp; disbursements)
                      </dt>
                      <dd className="text-xs text-fg-secondary">
                        Loan amount {formatZar(result.loanAmountZar, WHOLE_ZAR_OPTIONS)} · Fee{' '}
                        {formatZar(result.bondRegistration.professionalFeeExVatZar, WHOLE_ZAR_OPTIONS)}{' '}
                        + VAT {formatZar(result.bondRegistration.vatZar, WHOLE_ZAR_OPTIONS)} +
                        disbursements{' '}
                        {formatZar(
                          result.bondRegistration.disbursementsInclVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </dd>
                    </div>
                    <dd className="font-mono font-semibold text-fg-primary shrink-0">
                      {formatZar(
                        result.bondRegistration.professionalFeeExVatZar +
                          result.bondRegistration.vatZar +
                          result.bondRegistration.disbursementsInclVatZar,
                        WHOLE_ZAR_OPTIONS
                      )}
                    </dd>
                  </div>

                  <div className="py-2.5 flex items-baseline justify-between gap-3">
                    <div>
                      <dt className="font-semibold text-fg-primary">
                        Deeds Office Bond Levy &amp; Bank Initiation Fee (est.)
                      </dt>
                      <dd className="text-xs text-fg-secondary">
                        Deeds levy {formatZar(result.bondRegistration.deedsOfficeLevyZar, WHOLE_ZAR_OPTIONS)}{' '}
                        + NCR max initiation{' '}
                        {formatZar(
                          result.bondRegistration.bankInitiationFeeInclVatZar,
                          WHOLE_ZAR_OPTIONS
                        )}
                      </dd>
                    </div>
                    <dd className="font-mono font-semibold text-fg-primary shrink-0">
                      {formatZar(
                        result.bondRegistration.deedsOfficeLevyZar +
                          result.bondRegistration.bankInitiationFeeInclVatZar,
                        WHOLE_ZAR_OPTIONS
                      )}
                    </dd>
                  </div>
                </>
              )}

              <div className="pt-3 flex items-baseline justify-between gap-3">
                <dt className="text-sm font-bold text-fg-primary">
                  Total Closing Costs (excl. deposit)
                </dt>
                <dd className="text-base font-mono font-extrabold text-primary-400 shrink-0">
                  {formatZar(result.totalClosingCostsExDepositZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Monthly Holding Cost Breakdown */}
          <div className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg-primary">
                Monthly Ownership &amp; Municipal Holding Costs
              </h3>
              <span className="text-[11px] font-mono text-fg-secondary">
                CoCT FY2026/27 post-SAPOA
              </span>
            </div>

            <dl className="divide-y divide-border-default text-sm">
              <div className="py-2.5 flex items-baseline justify-between gap-3">
                <div>
                  <dt className="font-semibold text-fg-primary">Monthly Bond Repayment</dt>
                  <dd className="text-xs text-fg-secondary">
                    {result.isCashPurchase
                      ? 'No home loan (100% cash purchase)'
                      : `${formatZar(result.loanAmountZar, WHOLE_ZAR_OPTIONS)} over ${result.bondAmortization.termYears} yrs at ${result.bondAmortization.annualInterestRatePct}% p.a.`}
                  </dd>
                </div>
                <dd className="font-mono font-bold text-fg-primary shrink-0">
                  {formatZar(result.bondAmortization.monthlyRepaymentZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>

              <div className="py-2.5 flex items-baseline justify-between gap-3">
                <div>
                  <dt className="font-semibold text-fg-primary">
                    City of Cape Town Property Rates ({ratesCategory})
                  </dt>
                  <dd className="text-xs text-fg-secondary">
                    Rate factor {result.coctRates.rateFactor.toFixed(6)} · Exempt value{' '}
                    {formatZar(result.coctRates.exemptValueZar, WHOLE_ZAR_OPTIONS)} · Annual{' '}
                    {formatZar(result.coctRates.annualRatesZar, WHOLE_ZAR_OPTIONS)}
                  </dd>
                </div>
                <dd className="font-mono font-bold text-fg-primary shrink-0">
                  {formatZar(result.coctRates.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>

              {!ANNEXURE6_FIXED_UTILITIES_VERIFIED && (
                <div className="py-2.5 flex items-baseline justify-between gap-3">
                  <div>
                    <dt className="font-semibold text-fg-secondary">
                      Fixed Water, Sanitation &amp; Refuse Charges
                    </dt>
                    <dd className="text-xs text-fg-secondary">
                      Excluded pending primary CoCT Annexure 6 tariff verification.
                    </dd>
                  </div>
                  <dd className="text-xs font-mono text-fg-secondary shrink-0">Excluded</dd>
                </div>
              )}

              <div className="pt-3 flex items-baseline justify-between gap-3">
                <dt className="text-sm font-bold text-fg-primary">
                  Combined Monthly Holding Cost
                </dt>
                <dd className="text-base font-mono font-extrabold text-primary-400 shrink-0">
                  {formatZar(result.totalMonthlyHoldingCostZar, WHOLE_ZAR_OPTIONS)} / mo
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>

      {/* 3. Pre-Offer Sealed Due-Diligence Dossier Upsell Card */}
      <section
        aria-labelledby="dossier-upsell-heading"
        className="rounded-2xl border border-primary-500/40 bg-elevated p-6 sm:p-7 space-y-5"
      >
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-muted px-3 py-1 text-xs font-semibold text-primary-400">
            <Shield className="w-3.5 h-3.5" aria-hidden="true" />
            Pre-Offer Due Diligence
          </div>
          <h2
            id="dossier-upsell-heading"
            className="text-xl sm:text-2xl font-extrabold tracking-tight text-fg-primary"
          >
            Before you sign the Offer to Purchase, run a R{tier1.priceZar} or R{tier2.priceZar}{' '}
            Sealed Due-Diligence Dossier on this Erf
          </h2>
          <p className="text-sm text-fg-secondary max-w-3xl leading-relaxed">
            Transfer duty and bond costs are only half the picture. Verify official City of Cape
            Town zoning rules, municipal valuation context, environmental hazards, and buildable
            development rights
            {activeErf
              ? ` for Erf ${activeErf}${activeSuburb ? ` (${activeSuburb})` : ''}`
              : ' for your target Cape Town parcel'}{' '}
            before committing to an Offer to Purchase.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[tier1, tier2].map((tier) => (
            <div
              key={tier.id}
              className="rounded-xl border border-border-default bg-canvas p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-bold text-fg-primary">{tier.title}</h3>
                  <span className="shrink-0 rounded-lg border border-primary-500/40 bg-muted px-2.5 py-1 text-sm font-mono font-extrabold text-primary-400">
                    R{tier.priceZar}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">{tier.summary}</p>
                <p className="text-[11px] font-medium text-primary-400">{tier.statutoryBasis}</p>
              </div>
              <button
                type="button"
                onClick={() => openDossierCheckout(tier.id)}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-bold px-4 py-2.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Order {tier.shortLabel} Dossier
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-default">
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={SAMPLE_SEA_POINT_PDF_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted hover:bg-canvas px-4 py-2 text-xs font-bold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <FileDown className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              View Sample PDF (Sea Point Example)
            </a>
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-default bg-canvas hover:bg-muted px-4 py-2 text-xs font-semibold text-fg-secondary hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Explore Parcel on Live Map
            </Link>
          </div>
        </div>

        <p className="text-[11px] text-fg-secondary leading-relaxed flex items-start gap-2">
          <Shield className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{popiaNotice}</span>
        </p>
      </section>

      {/* 4. Statutory & Advisory Disclaimers */}
      <section
        aria-label="Advisory disclaimers"
        className="rounded-xl border border-border-default bg-elevated p-5 space-y-2 text-xs text-fg-secondary"
      >
        <p className="font-semibold text-fg-primary">Advisory Notice &amp; Fee Boundaries</p>
        <ul className="list-disc pl-5 space-y-1">
          {result.disclaimers.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={activeErf}
            suburb={activeSuburb}
            initialProfile={checkoutProfile}
          />
        </Suspense>
      )}
    </div>
  );
};
