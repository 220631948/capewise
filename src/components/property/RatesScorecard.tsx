'use client';
/**
 * ============================================================
 * FILE: src/components/property/RatesScorecard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - FY2025 property rates delegate to the canonical coctFY2025 entry point.
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/property/RatesScorecard.tsx
 * PURPOSE:
 *   Computes an estimated monthly municipal rates and services
 *   scorecard for the active parcel. Maps the property valuation to
 *   a Cape Town valuation band and applies residential/commercial
 *   rate factors plus fixed water, electricity, and refuse charges.
 *
 * RESPONSIBILITIES:
 *   - Resolve valuation and commercial status from the parcel
 *   - Map valuation to a ValuationBand (A-D) and compute monthly rates
 *   - Render 4-tile breakdown, band summary, and aggregate bill
 *
 * ARCHITECTURE ROLE:
 *   Client-side CoCT tariff estimator in the property report stack;
 *   produces advisory monthly cost breakdowns from parcel attributes.
 *
 * KEY ELEMENTS:
 *   - ValuationBand interface
 *   - RatesScorecard component (props: className)
 *   - scorecardReport useMemo: band lookup + rate/service math
 *
 * DEPENDENCIES:
 *   - useSiteReport hook for the active parcel
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     parcel from useSiteReport (OFC_VAL / OFFICIAL_VALUE, zoning)
 *   Output:
 *     breakdown items, activeBand, totalBill (ZAR per month)
 *
 * CHANGE NOTES:
 *   - Applies R300,000 residential exemption and standard rate factors
 *     (0.0063 residential, 0.0126 commercial)
 *   - Estimates are advisory; POPIA disclaimer shown in UI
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
  Calculator
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSiteReport } from '@/hooks/useSiteReport';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  SpatialComputationService,
  computeCoctRates,
} from '@/services/SpatialComputationService';

interface RatesScorecardProps {
  className?: string;
  onOpenRatesCalculator?: () => void;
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
}) => {
  const { parcel, isLoading } = useSiteReport();

  // 1. Consume verified OFC_VAL / OFFICIAL_VALUE without fabricating defaults
  const scorecardReport = useMemo(() => {
    if (!parcel) return null;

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
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      maximumFractionDigits: 0
    }).format(val);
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
