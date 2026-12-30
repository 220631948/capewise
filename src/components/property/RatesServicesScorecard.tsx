'use client';
/**
 * ============================================================
 * FILE: src/components/property/RatesServicesScorecard.tsx
 * PURPOSE:
 *   Year-aware municipal rates and services scorecard for the active
 *   parcel. Resolves commercial category via SpatialComputationService,
 *   computes FY2026/27 post-SAPOA property rates via computeCoctRates(),
 *   and gates fixed utilities behind ANNEXURE6_FIXED_UTILITIES_VERIFIED.
 *
 * RESPONSIBILITIES:
 *   - Allow selecting an assessment year (2024/2025/2026)
 *   - Compute legacy band context via computeValuationMatrix and FY2026/27
 *     rates via computeCoctRates()
 *   - Render service breakdown tiles, "Pending PDF" utility status when
 *     unverified, and Rates Calculator trigger
 *
 * ARCHITECTURE ROLE:
 *   Client surface for SpatialComputationService; keeps tariff formulas in
 *   the service layer and presentation in the scorecard.
 *
 * KEY ELEMENTS:
 *   - RatesServicesScorecard component (props: className, onOpenRatesCalculator, optional standalone parcel/isLoading/error)
 *   - computation useMemo: computeValuationMatrix + computeCoctRates
 *
 * DEPENDENCIES:
 *   - SpatialComputationService, computeCoctRates (../../services/SpatialComputationService)
 *   - ANNEXURE6_FIXED_UTILITIES_VERIFIED (@/config/complianceFlags)
 *   - useOptionalParcelDetail (@/contexts/ParcelDetailContext), react-router (Link), lucide-react, cn
 *
 * DATA FLOW:
 *   Input:
 *     parcel, isLoading, error from ParcelDetailContext (or optional standalone props); selectedYear state
 *   Output:
 *     FY2026/27 monthly rates and gated fixed-utility tiles (ZAR/month)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated from useSiteReport() to ParcelDetailContext (with optional
 *     standalone prop overrides), added active parcel ERF/suburb identification in the
 *     header, and added explicit fail-closed error and insufficient-valuation states.
 *   - 2026-11-11 (Slice 1A): Integrated computeCoctRates() FY2026/27 post-SAPOA
 *     rates and ANNEXURE6_FIXED_UTILITIES_VERIFIED gating; collapsed duplicate
 *     FILE: header blocks.
 *
 * AI AGENT NOTES:
 *   - Never hardcode property-rate factors or unverified utility charges.
 *   - Estimates are advisory only; legal disclaimer is rendered in UI.
 * ============================================================
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  CircleDollarSign,
  Droplet,
  Trash2,
  Zap,
  Receipt,
  ExternalLink,
  ShieldAlert,
  Loader2,
  CalendarCheck,
  Calculator,
  AlertTriangle
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ToggleButton, ToggleGroup } from '@/components/ui';
import { formatZar } from '@/utils/formatters';
import {
  buildRatesCalculatorPath,
  inferRatesCategoryFromZoning,
} from '@/utils/ratesCalculatorUrl';
import {
  useOptionalParcelDetail,
  type ParcelDetailRecord,
} from '@/contexts/ParcelDetailContext';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  SpatialComputationService,
  computeMunicipalRatesSafe,
} from '../../services/SpatialComputationService';
import { isProvincialFarmProperties } from '@/services/provincialFarmService';

export interface RatesServicesScorecardProps {
  className?: string;
  onOpenRatesCalculator?: () => void;
  /** Optional standalone overrides when mounted outside ParcelDetailProvider */
  parcel?: ParcelDetailRecord | null;
  isLoading?: boolean;
  error?: string | null;
}

export const RatesServicesScorecard: React.FC<RatesServicesScorecardProps> = ({
  className,
  onOpenRatesCalculator,
  parcel: propParcel,
  isLoading: propIsLoading,
  error: propError,
}) => {
  const detailContext = useOptionalParcelDetail();
  const parcel = propParcel !== undefined ? propParcel : (detailContext?.parcel ?? null);
  const isLoading = propIsLoading !== undefined ? propIsLoading : (detailContext?.isLoading ?? false);
  const error = propError !== undefined ? propError : (detailContext?.error ?? null);
  const [selectedYear, setSelectedYear] = useState<string>('2026');

  const erfLabel = parcel?.erfNumber ? `ERF ${parcel.erfNumber}` : null;
  const suburbLabel =
    parcel?.allotmentArea || parcel?.suburb || parcel?.properties?.Town_name || null;
  const parcelContextLabel = [erfLabel, suburbLabel].filter(Boolean).join(' · ');
  const inferredRatesCategory = parcel?.zoning
    ? inferRatesCategoryFromZoning(parcel.zoning)
    : null;

  const isProvincialFarm = useMemo(
    () => Boolean(parcel && isProvincialFarmProperties(parcel)),
    [parcel]
  );

  const agriculturalRatesNotice = useMemo(() => {
    if (!parcel) return null;
    const isAgZoning = /\b(ag|ag1|ag2|agricultural|rural|farm)\b/i.test(String(parcel.zoning || ''));
    if (!isProvincialFarm && !isAgZoning) return null;
    const safeResult = computeMunicipalRatesSafe({
      marketValueZar: null,
      category: 'agricultural',
      municipality: parcel.municipality || String(parcel.properties?.MUNICNAME ?? ''),
      isProvincialFarm,
    });
    return safeResult.status === 'pending_verification' ? safeResult : null;
  }, [parcel, isProvincialFarm]);

  // Compute statutory CoCT rates without synthetic valuation fallbacks
  const computation = useMemo(() => {
    if (!parcel || agriculturalRatesNotice) return null;

    const rawVal =
      parcel.properties?.OFC_VAL ??
      parcel.properties?.OFFICIAL_VALUE ??
      parcel.properties?.OFFICIAL_VAL ??
      null;
    const valuationVal = typeof rawVal === 'number' ? rawVal : Number(rawVal);
    if (!Number.isFinite(valuationVal) || valuationVal <= 0) {
      return null;
    }

    const baseZoning = parcel.zoning || 'Single Residential 1';
    const legacyMatrix = SpatialComputationService.computeValuationMatrix(
      valuationVal,
      baseZoning,
      selectedYear === '2026' ? '2025' : selectedYear
    );
    const safeRates = computeMunicipalRatesSafe({
      marketValueZar: valuationVal,
      category: legacyMatrix.isCommercial ? 'commercial' : 'residential',
      municipality: parcel.municipality || String(parcel.properties?.MUNICNAME ?? ''),
      isProvincialFarm,
      includeFixedUtilities: true,
    });
    if (safeRates.status !== 'computed') {
      return null;
    }

    return {
      valuationVal,
      legacyMatrix,
      postSapoa: safeRates.result,
    };
  }, [parcel, selectedYear, agriculturalRatesNotice, isProvincialFarm]);

  const pendingPdfOptions = { fallback: 'Pending PDF' } as const;

  const ratesFallbackPath = buildRatesCalculatorPath({
    val: computation?.valuationVal ?? null,
    cat: computation
      ? inferRatesCategoryFromZoning(parcel?.zoning)
      : inferredRatesCategory,
    erf: parcel?.erfNumber ?? null,
    suburb: typeof suburbLabel === 'string' ? suburbLabel : null,
  });

  if (isLoading) {
    return (
      <div className={cn("space-y-4", className)}>
        {/* Loading tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div 
              key={i} 
              className="bg-muted/60 border border-border-default rounded-2xl p-5 h-32 flex flex-col justify-between items-start animate-pulse"
            >
              <div className="flex justify-between w-full">
                <div className="h-3 bg-muted rounded w-1/2"></div>
                <Loader2 className="w-4 h-4 text-primary-600 dark:text-primary-400 animate-spin" />
              </div>
              <div className="h-6 bg-muted rounded w-2/3 mt-4"></div>
              <div className="h-2 bg-muted rounded w-1/3 mt-2"></div>
            </div>
          ))}
        </div>
        <div className="bg-muted/60 border border-border-default rounded-xl p-5 h-20 animate-pulse"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className={cn(
          'p-6 border border-state-error-border bg-elevated rounded-2xl text-center text-fg-secondary max-w-lg mx-auto space-y-3',
          className
        )}
      >
        <AlertTriangle className="w-6 h-6 text-state-error mx-auto" aria-hidden="true" />
        <p className="text-xs font-semibold text-fg-primary">Rates Scorecard Unavailable</p>
        <p className="text-[11px] text-fg-secondary">{error}</p>
        {onOpenRatesCalculator ? (
          <button
            type="button"
            onClick={onOpenRatesCalculator}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </button>
        ) : (
          <Link
            to={ratesFallbackPath}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </Link>
        )}
      </div>
    );
  }

  if (agriculturalRatesNotice) {
    return (
      <div
        role="status"
        data-testid="agricultural-rates-pending"
        className={cn(
          'p-6 border border-state-warning/30 bg-state-warning/10 rounded-2xl text-left max-w-2xl mx-auto space-y-2.5',
          className
        )}
      >
        <div className="flex items-center gap-2 text-state-warning">
          <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
          <p className="text-xs font-bold uppercase tracking-wider">
            Agricultural Tariff — Manual Municipal Confirmation Required
          </p>
        </div>
        {parcelContextLabel && (
          <p
            data-testid="rates-scorecard-parcel-id"
            className="text-[11px] font-mono font-semibold text-fg-primary"
          >
            {parcelContextLabel}
          </p>
        )}
        <p className="text-xs text-fg-primary leading-relaxed">
          {agriculturalRatesNotice.message}
        </p>
        <p className="text-[11px] text-fg-secondary leading-relaxed">
          {agriculturalRatesNotice.disclaimer}
        </p>
      </div>
    );
  }

  if (!parcel || !computation) {
    return (
      <div
        className={cn(
          'p-6 border border-border-default bg-elevated rounded-2xl text-center text-fg-secondary max-w-lg mx-auto space-y-3',
          className
        )}
      >
        <Receipt className="w-6 h-6 text-fg-muted mx-auto" aria-hidden="true" />
        <p className="text-xs font-semibold text-fg-primary">Insufficient Verified Valuation for Rates Scorecard</p>
        {parcelContextLabel && (
          <p
            data-testid="rates-scorecard-parcel-id"
            className="text-[11px] font-mono font-semibold text-primary-600 dark:text-primary-400"
          >
            {parcelContextLabel}
          </p>
        )}
        <p className="text-[11px] text-fg-secondary">
          Select a parcel with a verified GV2025 municipal value or model a custom valuation in the Rates Calculator.
        </p>
        {onOpenRatesCalculator ? (
          <button
            type="button"
            onClick={onOpenRatesCalculator}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </button>
        ) : (
          <Link
            to={ratesFallbackPath}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </Link>
        )}
      </div>
    );
  }

  const { legacyMatrix: ratesMatrix, postSapoa } = computation;
  const utilitiesVerified =
    ANNEXURE6_FIXED_UTILITIES_VERIFIED && postSapoa.utilitiesStatus === 'VERIFIED';
  const activeMonthlyRates =
    selectedYear === '2026' ? postSapoa.monthlyRatesZar : ratesMatrix.monthlyPropertyRatesZar;
  const activeExemptZar =
    selectedYear === '2026' ? postSapoa.exemptValueZar : ratesMatrix.exemptValueZar;
  const activeTaxableZar =
    selectedYear === '2026' ? postSapoa.rateableValueZar : ratesMatrix.taxableValueZar;
  const activeRateFactor =
    selectedYear === '2026'
      ? postSapoa.rateFactor
      : ratesMatrix.isCommercial
        ? ratesMatrix.band.commercialRateFactor
        : ratesMatrix.band.residentialRateFactor;

  // Cards layout metadata mapping
  const breakdownBlocks = [
    {
      id: 'rates',
      name: selectedYear === '2026' ? 'Monthly Rates (Post-SAPOA)' : 'Monthly Property Rates',
      value: activeMonthlyRates,
      icon: CircleDollarSign,
      color: 'text-state-success',
      bgColor: 'bg-elevated border-border-default hover:border-primary-500/50',
      formula: ratesMatrix.isCommercial
        ? `Valuation x ${activeRateFactor} factor`
        : `(Valuation - ${formatZar(activeExemptZar, pendingPdfOptions)} exemption) x ${activeRateFactor} factor`
    },
    {
      id: 'water',
      name: 'Water Fixed Service',
      value: utilitiesVerified ? postSapoa.utilities.waterFixedInclVatZar : null,
      icon: Droplet,
      color: 'text-primary-600 dark:text-primary-400',
      bgColor: 'bg-elevated border-border-default',
      formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
    },
    {
      id: 'electricity',
      name: 'Sanitation Availability',
      value: utilitiesVerified ? postSapoa.utilities.sanitationFixedInclVatZar : null,
      icon: Zap,
      color: 'text-state-warning',
      bgColor: 'bg-elevated border-border-default',
      formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
    },
    {
      id: 'solid-waste',
      name: 'Solid Waste & Refuse',
      value: utilitiesVerified ? postSapoa.utilities.refuseInclVatZar : null,
      icon: Trash2,
      color: 'text-state-error',
      bgColor: 'bg-elevated border-border-default',
      formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
    }
  ];

  return (
    <div className={cn("space-y-4", className)}>
      
      {/* Assessment Year selection headers */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-muted/60 p-3.5 border border-border-default rounded-2xl select-none">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 bg-primary-500/10 border border-primary-500/30 rounded-lg text-primary-600 dark:text-primary-400">
            <CalendarCheck className="w-3.5 h-3.5" />
          </div>
          <div className="text-left">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-[11px] font-bold uppercase text-fg-primary tracking-wide">
                CoCT Statutory Tariffs
              </h4>
              {parcelContextLabel && (
                <span
                  data-testid="rates-scorecard-parcel-id"
                  className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-300"
                >
                  {parcelContextLabel}
                </span>
              )}
            </div>
            <p className="text-caption text-fg-muted">Tariffs shift dynamically on July 1st annually</p>
          </div>
        </div>
        
        <ToggleGroup
          label="Tariff financial year"
          className="flex items-center gap-1 self-stretch sm:self-auto bg-canvas p-0.5 border border-border-default rounded-lg"
        >
          {['2024', '2025', '2026'].map((yr) => (
            <ToggleButton
              key={yr}
              pressed={selectedYear === yr}
              onClick={() => setSelectedYear(yr)}
              className={cn(
                "min-h-6 flex-1 sm:flex-initial px-2.5 py-0.5 text-caption font-bold uppercase tracking-wider rounded transition-all cursor-pointer",
                selectedYear === yr
                  ? "bg-primary-fill text-fg-on-primary font-bold shadow-sm"
                  : "text-fg-secondary hover:text-fg-primary hover:bg-muted"
              )}
            >
              FY{yr}
            </ToggleButton>
          ))}
        </ToggleGroup>
      </div>
      
      {/* 4-Tile Responsive Grid Layout */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {breakdownBlocks.map((item) => {
          const Icon = item.icon;
          return (
            <div 
              key={item.id} 
              className={cn(
                "p-4.5 border rounded-2xl flex flex-col justify-between transition-all duration-300 shadow-sm hover:translate-y-[-2px]",
                item.bgColor
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-fg-secondary uppercase tracking-widest leading-none">{item.name}</span>
                <Icon className={cn("w-4 h-4 shrink-0", item.color)} />
              </div>
              
              <div className="mt-5 space-y-1">
                <span className="text-xl md:text-2xl font-mono font-black tracking-tight text-fg-primary block">
                  {formatZar(item.value, pendingPdfOptions)}
                  {item.value !== null && (
                    <span className="text-xs font-normal text-fg-muted font-sans"> /mo</span>
                  )}
                </span>
                <span className="text-caption font-mono text-fg-muted block truncate" title={item.formula}>
                  {item.formula}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Aggregate valuation band summary matrix info card */}
      <div className="bg-elevated border border-border-default rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        <div className="space-y-1.5 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-primary-600 dark:text-primary-400" />
              {selectedYear === '2026' ? 'FY2026/27 Post-SAPOA Uniform Tariff' : ratesMatrix.band.name}
            </span>
            <span className="text-caption font-black px-2 py-0.5 rounded-full border border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-300 uppercase tracking-wider font-mono">
              {selectedYear === '2026' ? 'Uniform Rate' : `Tier: ${ratesMatrix.band.tier}`}
            </span>
          </div>
          <p className="text-[11px] text-fg-secondary tracking-normal leading-relaxed text-left">
            {selectedYear === '2026'
              ? 'Post-SAPOA FY2026/27 uniform property rates schedule.'
              : ratesMatrix.band.description}
            {activeExemptZar > 0 && ` Exemption offset applies on the initial ${formatZar(activeExemptZar, pendingPdfOptions)} value (Net Taxable: ${formatZar(activeTaxableZar, pendingPdfOptions)}).`}
          </p>
        </div>

        {/* Aggregated Bill Card */}
        <div className="bg-muted/60 border border-border-default p-3.5 rounded-xl flex items-center justify-between lg:justify-end gap-4 w-full lg:w-auto shrink-0 flex-wrap">
          <div className="text-left lg:text-right font-mono">
            <span className="text-caption text-fg-muted uppercase tracking-widest font-bold">
              {utilitiesVerified ? 'Aggregate Monthly Bill' : 'Rates Only (Utilities Pending PDF)'}
            </span>
            <span className="block text-lg font-black text-primary-600 dark:text-primary-400 mt-0.5">
              {formatZar(selectedYear === '2026' ? postSapoa.totalMonthlyInclVatZar : activeMonthlyRates, pendingPdfOptions)}
              <span className="text-xs font-normal text-fg-muted font-sans"> /mo</span>
            </span>
          </div>

          {onOpenRatesCalculator ? (
            <button
              type="button"
              onClick={onOpenRatesCalculator}
              className="px-3 py-2 min-h-[44px] bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary rounded-lg text-[10px] flex items-center gap-1.5 font-bold shrink-0 cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5" aria-hidden />
              <span>Calculator</span>
            </button>
          ) : (
            <Link
              to={ratesFallbackPath}
              className="px-3 py-2 min-h-[44px] bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary rounded-lg text-[10px] flex items-center gap-1.5 font-bold shrink-0"
            >
              <Calculator className="w-3.5 h-3.5" aria-hidden />
              <span>Calculator</span>
            </Link>
          )}

          <a 
            href="https://www.capetown.gov.za/Family%20and%20home/Residential-utility-services/Residential-billing-and-payments/tariffs-and-charges" 
            target="_blank" 
            rel="noopener noreferrer"
            className="px-3 py-2 min-h-[44px] bg-elevated hover:bg-muted border border-border-default text-fg-secondary hover:text-fg-primary rounded-lg text-[10px] flex items-center gap-1.5 font-bold transition-all shrink-0 cursor-pointer"
          >
            <span>City Tariffs</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* South Africa POPIA Privacy Shield */}
      <div className="p-3 bg-surface-900/30 border border-surface-900 rounded-xl flex items-start gap-2.5 text-caption text-surface-500 leading-normal">
        <ShieldAlert className="w-4 h-4 text-surface-600 shrink-0 mt-0.5" />
        <p className="text-justify leading-relaxed">
          <strong>POPIA Safeguard & Disclaimer:</strong> Personal ownership structures are fully scrubbed in alignment with Section 18 of the South African Protection of Personal Information Act. Rates estimates are strictly advisory, computed on typical municipal tariff schedules for standard utility footprints in CCT. Consumption variables may affect billing.
        </p>
      </div>

    </div>
  );
};
