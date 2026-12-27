'use client';
/**
 * ============================================================
 * FILE: src/components/property/RatesScorecard.tsx
 * PURPOSE:
 *   Computes an estimated monthly municipal rates and services
 *   scorecard for the active parcel using the Slice 1A FY2026/27
 *   post-SAPOA rates engine (computeCoctRates) and gates Annexure 6
 *   fixed utility charges behind ANNEXURE6_FIXED_UTILITIES_VERIFIED.
 *
 * RESPONSIBILITIES:
 *   - Resolve official valuation and zoning-derived commercial status
 *   - Compute FY2026/27 post-SAPOA rates via computeCoctRates()
 *   - Gate water, sanitation, and refuse fixed tariffs behind
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED (showing "Pending PDF" until verified)
 *   - Render breakdown tiles, valuation band context, and Rates Calculator trigger
 *
 * ARCHITECTURE ROLE:
 *   Client-side CoCT rates scorecard in the parcel report stack;
 *   consumes SpatialComputationService and complianceFlags.
 *
 * KEY ELEMENTS:
 *   - ValuationBand interface
 *   - RatesScorecard component (props: className, onOpenRatesCalculator, parcel, isLoading, error)
 *   - scorecardReport useMemo: CoCT FY2026/27 rates + gated utility math
 *
 * DEPENDENCIES:
 *   - useSiteReport hook (@/hooks/useSiteReport)
 *   - SpatialComputationService, computeCoctRates (@/services/SpatialComputationService)
 *   - ANNEXURE6_FIXED_UTILITIES_VERIFIED (@/config/complianceFlags)
 *   - react-router (Link), lucide-react icons, cn (@/lib/utils)
 *
 * DATA FLOW:
 *   Input:
 *     hydrated parcel/isLoading/error props or standalone useSiteReport (OFC_VAL / OFFICIAL_VALUE / OFFICIAL_VAL, zoning)
 *   Output:
 *     breakdown items, activeBand, postSapoa result, Rates Calculator link/trigger
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Aligned with RatesServicesScorecard fail-closed parcel/isLoading/error
 *     props, disabled duplicate useSiteReport fetches when parent props are supplied,
 *     and rejected synthetic demo-unverified records.
 *   - 2026-11-11 (Slice 1A): Migrated property rates to computeCoctRates()
 *     FY2026/27 post-SAPOA factors and gated Annexure 6 fixed utilities behind
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED; collapsed duplicate FILE: header blocks.
 *
 * AI AGENT NOTES:
 *   - Never hardcode rate factors or unverified utility tariffs; delegate to
 *     computeCoctRates() / coctFY2025().
 *   - Estimates are advisory only; statutory disclaimer is rendered in UI.
 * ============================================================
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router';
import {
  CircleDollarSign,
  Droplet,
  Trash2,
  Zap,
  Receipt,
  ExternalLink,
  ShieldAlert,
  AlertCircle,
  Calculator
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSiteReport, type SiteReportParcel } from '@/hooks/useSiteReport';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  SpatialComputationService,
  computeCoctRates,
} from '@/services/SpatialComputationService';
import { formatZar as formatZarCached } from '@/utils/formatters';

export interface RatesScorecardProps {
  className?: string;
  onOpenRatesCalculator?: () => void;
  parcel?: SiteReportParcel | null;
  isLoading?: boolean;
  error?: string | null;
}

export interface ValuationBand {
  name: string;
  minVal: number;
  maxVal: number;
  tier: 'Affordable' | 'Medium-Dense' | 'Executive Premium' | 'Corporate Strategic';
  rebatePercent: number;
  desc: string;
}

export const RatesScorecard: React.FC<RatesScorecardProps> = ({
  className,
  onOpenRatesCalculator,
  parcel: propParcel,
  isLoading: propIsLoading,
  error: propError,
}) => {
  const hasParentParcelProp =
    propParcel !== undefined || propIsLoading !== undefined || propError !== undefined;
  const siteReport = useSiteReport({ enabled: !hasParentParcelProp });
  const parcel = hasParentParcelProp ? (propParcel ?? null) : siteReport.parcel;
  const isLoading = hasParentParcelProp ? Boolean(propIsLoading) : siteReport.isLoading;
  const error = hasParentParcelProp ? (propError ?? null) : siteReport.error;

  // 1. Consume verified OFC_VAL / OFFICIAL_VALUE without fabricating defaults or accepting demo fixtures
  const scorecardReport = useMemo(() => {
    if (
      !parcel ||
      parcel.provenance?.verificationStatus === 'demo-unverified' ||
      parcel.provenance?.displayMode === 'demo-geometry'
    ) {
      return null;
    }

    const rawVal =
      parcel.properties?.OFC_VAL ??
      parcel.properties?.OFFICIAL_VALUE ??
      parcel.properties?.OFFICIAL_VAL ??
      null;
    const valuationVal = typeof rawVal === 'number' ? rawVal : Number(rawVal);
    if (!Number.isFinite(valuationVal) || valuationVal <= 0) {
      return null;
    }

    // Valuation Band Matrix
    const valuationBands: ValuationBand[] = [
      { name: 'Band A (Subsidized)', minVal: 0, maxVal: 750000, tier: 'Affordable', rebatePercent: 100, desc: 'CoCT indigent support active. Basic services are highly subsidized.' },
      { name: 'Band B (Mid-Market)', minVal: 750001, maxVal: 2200000, tier: 'Medium-Dense', rebatePercent: 15, desc: 'Standard residential cluster. Primary services subject to standard municipal tariff structures.' },
      { name: 'Band C (Executive)', minVal: 2200001, maxVal: 7500000, tier: 'Executive Premium', rebatePercent: 0, desc: 'Executive class urban property. Higher threshold service rates apply.' },
      { name: 'Band D (High-Value)', minVal: 7500001, maxVal: Infinity, tier: 'Corporate Strategic', rebatePercent: 0, desc: 'Premium commercial or luxury residential asset class. Specialized industrial tariffs could apply.' }
    ];

    const activeBand = valuationBands.find(b => valuationVal >= b.minVal && valuationVal <= b.maxVal) || valuationBands[2];

    const ratesMatrix = SpatialComputationService.coctFY2025(
      valuationVal,
      parcel.zoning || 'Single Residential 1'
    );
    const isCommercial = ratesMatrix.isCommercial;
    const postSapoa = computeCoctRates({
      marketValueZar: valuationVal,
      category: isCommercial ? 'commercial' : 'residential',
      includeFixedUtilities: true,
    });

    const utilitiesVerified =
      ANNEXURE6_FIXED_UTILITIES_VERIFIED && postSapoa.utilitiesStatus === 'VERIFIED';

    const monthlyRates = postSapoa.monthlyRatesZar;
    const monthlyWaterBase = utilitiesVerified ? postSapoa.utilities.waterFixedInclVatZar : null;
    const monthlySanitationBase = utilitiesVerified ? postSapoa.utilities.sanitationFixedInclVatZar : null;
    const monthlyRefuseCharge = utilitiesVerified ? postSapoa.utilities.refuseInclVatZar : null;

    return {
      valuation: valuationVal,
      isCommercial,
      activeBand,
      postSapoa,
      legacyMonthlyRates: ratesMatrix.monthlyPropertyRatesZar,
      breakdown: [
        {
          id: 'prop-rates',
          name: 'Monthly Property Rates (FY2026/27)',
          value: monthlyRates,
          icon: CircleDollarSign,
          color: 'text-state-success',
          bgColor: 'bg-surface-900/60 border-surface-800',
          formula: isCommercial
            ? `Post-SAPOA Valuation x ${postSapoa.rateFactor.toFixed(6)}`
            : `(Valuation - R${postSapoa.exemptValueZar.toLocaleString()} exempt) x ${postSapoa.rateFactor.toFixed(6)}`
        },
        {
          id: 'water-base',
          name: 'Water Fixed Service',
          value: monthlyWaterBase,
          icon: Droplet,
          color: 'text-primary-400',
          bgColor: 'bg-surface-900/60 border-surface-800',
          formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
        },
        {
          id: 'elec-grid',
          name: 'Sanitation Availability',
          value: monthlySanitationBase,
          icon: Zap,
          color: 'text-state-warning',
          bgColor: 'bg-surface-900/60 border-surface-800',
          formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
        },
        {
          id: 'solid-waste',
          name: 'Solid Waste & Refuse',
          value: monthlyRefuseCharge,
          icon: Trash2,
          color: 'text-state-error',
          bgColor: 'bg-surface-900/60 border-surface-800',
          formula: utilitiesVerified ? 'Annexure 6 Verified Tariff' : 'Pending Primary Annexure 6 PDF'
        }
      ],
      totalBill: postSapoa.totalMonthlyInclVatZar,
      taxableValue: postSapoa.rateableValueZar,
      exemptValue: postSapoa.exemptValueZar
    };
  }, [parcel]);

  const formatZar = (val: number | null) => {
    if (val === null) return 'Pending PDF';
    return formatZarCached(val);
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="bg-surface-900 border border-surface-800 rounded-xl p-4 h-32"></div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className={cn(
          "bg-surface-900 border border-state-error/40 rounded-xl p-5 text-center text-surface-300 space-y-3",
          className
        )}
      >
        <AlertCircle className="w-5 h-5 text-state-error mx-auto" aria-hidden />
        <p className="text-xs font-semibold text-surface-100">Unable to Load Verified Rates Scorecard</p>
        <p className="text-[11px] text-surface-400">{error}</p>
        {onOpenRatesCalculator ? (
          <button
            type="button"
            onClick={onOpenRatesCalculator}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </button>
        ) : (
          <Link
            to="/rates"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </Link>
        )}
      </div>
    );
  }

  if (!scorecardReport) {
    return (
      <div className="bg-surface-900 border border-surface-800 rounded-xl p-5 text-center text-surface-300 space-y-3">
        <p className="text-xs font-semibold">Insufficient Verified Valuation for Rates Calculation</p>
        <p className="text-[11px] text-surface-400">
          Select a parcel with a verified GV2025 valuation or run a custom calculation.
        </p>
        {onOpenRatesCalculator ? (
          <button
            type="button"
            onClick={onOpenRatesCalculator}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </button>
        ) : (
          <Link
            to="/rates"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden />
            <span>Open Rates Calculator</span>
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className={cn("space-y-4", className)}>
      {/* 4-Tile Grid Layout - Desktop-First & Mobile-First Breakpoints */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {scorecardReport.breakdown.map((item) => {
          const IconComponent = item.icon;
          return (
            <div 
              key={item.id} 
              className={cn(
                "p-4 border rounded-xl flex flex-col justify-between transition-all duration-300 bg-surface-900/60 shadow-lg hover:translate-y-[-2px]",
                item.bgColor
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-surface-400 tracking-tight">{item.name}</span>
                <IconComponent className={cn("w-4 h-4", item.color)} />
              </div>
              
              <div className="mt-4 space-y-1">
                <span className="text-xl md:text-2xl font-mono font-bold tracking-tight text-surface-100">
                  {formatZar(item.value)}
                  {item.value !== null && (
                    <span className="text-xs font-normal text-surface-500 font-sans"> /mo</span>
                  )}
                </span>
                <span className="block text-[8px] font-mono text-surface-500 truncate" title={item.formula}>
                  {item.formula}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Aggregate Valuation Band Summary Panel */}
      <div className="bg-surface-900 border border-surface-800 rounded-xl p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="space-y-1.5 flex-1 select-none">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-surface-100 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-primary-400" />
              {scorecardReport.activeBand.name}
            </span>
            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full border border-primary-700/80 bg-primary-950/20 text-primary-300 uppercase tracking-widest font-mono">
              FY2026/27 Post-SAPOA
            </span>
          </div>
          <p className="text-xs text-surface-400 tracking-normal leading-relaxed text-justify">
            {scorecardReport.activeBand.desc} Rates reflect FY2026/27 post-SAPOA uniform factor (legacy FY2025: {formatZar(scorecardReport.legacyMonthlyRates)}/mo).
            Exclusion: {formatZar(scorecardReport.exemptValue)} exempt, net rateable: {formatZar(scorecardReport.taxableValue)}.
          </p>
        </div>

        {/* Aggregated Bill Card */}
        <div className="w-full lg:w-auto shrink-0 bg-surface-900/60 border border-surface-800 p-3 rounded-lg flex items-center justify-between lg:justify-end gap-4 flex-wrap">
          <div className="text-left lg:text-right">
            <span className="text-[9px] text-surface-500 uppercase tracking-widest font-mono select-none">Rates Only (Excl. Pending Utilities)</span>
            <span className="block text-lg font-mono font-black text-primary-400 mt-0.5">
              {formatZar(scorecardReport.totalBill)}
              <span className="text-xs font-normal text-surface-500 font-sans">/mo</span>
            </span>
          </div>

          {onOpenRatesCalculator ? (
            <button
              type="button"
              onClick={onOpenRatesCalculator}
              className="px-3 py-2 min-h-[44px] bg-primary-600 hover:bg-primary-700 text-surface-50 rounded-md text-[11px] flex items-center gap-1 font-semibold cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5" aria-hidden />
              <span>Calculator</span>
            </button>
          ) : (
            <Link
              to="/rates"
              className="px-3 py-2 min-h-[44px] bg-primary-600 hover:bg-primary-700 text-surface-50 rounded-md text-[11px] flex items-center gap-1 font-semibold"
            >
              <Calculator className="w-3.5 h-3.5" aria-hidden />
              <span>Calculator</span>
            </Link>
          )}

          <a 
            href="https://www.capetown.gov.za/Family%20and%20home/Residential-utility-services/Residential-billing-and-payments/tariffs-and-charges" 
            target="_blank" 
            rel="noopener noreferrer"
            className="px-3 py-2 min-h-[44px] bg-surface-800 hover:bg-surface-700 border border-surface-700 text-surface-200 hover:text-surface-50 rounded-md text-[10px] flex items-center gap-1 font-semibold transition-all"
          >
            <span>Official Tariffs</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* POPIA Privacy Notification Shield */}
      <div className="p-3 bg-surface-900/45 border border-surface-900 rounded-lg flex items-start gap-2 text-[10px] text-surface-500 leading-normal select-none">
        <ShieldAlert className="w-4 h-4 text-surface-600 shrink-0 mt-0.5" />
        <p className="text-justify leading-relaxed">
          <strong>POPIA Safeguard & Disclaimer:</strong> Personal ownership ledger indicators are fully scrubbed under Section 18 of the South African Protection of Personal Information Act. Estimates are strictly advisory and reflect standardized CoCT spatial planning tariffs. Actual charges depend on functional consumption and sub-metering configurations.
        </p>
      </div>
    </div>
  );
};
