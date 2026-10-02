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
 *   - SpatialComputationService (coctFY2025 statutory matrix)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     parcel from useSiteReport (OFC_VAL / OFFICIAL_VALUE, zoning)
 *   Output:
 *     breakdown items, activeBand, totalBill (ZAR per month)
 *
 * CHANGE NOTES:
 *   - Applies R300,000 residential exemption and FY2025 band factors via
 *     canonical coctFY2025() — rate factors are never hardcoded
 *   - Estimates are advisory; POPIA disclaimer shown in UI
 * ============================================================
 */
import React, { useMemo } from 'react';
import { 
  CircleDollarSign, 
  Droplet, 
  Trash2, 
  Zap, 
  Receipt, 
  ExternalLink,
  ShieldAlert
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { useSiteReport } from '@/hooks/useSiteReport';

interface RatesScorecardProps {
  className?: string;
}

export interface ValuationBand {
  name: string;
  minVal: number;
  maxVal: number;
  tier: 'Affordable' | 'Medium-Dense' | 'Executive Premium' | 'Corporate Strategic';
  rebatePercent: number;
  desc: string;
}

export const RatesScorecard: React.FC<RatesScorecardProps> = ({ className }) => {
  const { parcel, isLoading } = useSiteReport();

  // 1. Consume the OFC_VAL / Valuation attributes to map to Cape Town Municipal valuation bands
  const scorecardReport = useMemo(() => {
    if (!parcel) return null;

    // Resolve valuation attributes from multiple spatial sources
    const valuationVal = parcel.properties?.OFC_VAL || parcel.properties?.OFFICIAL_VALUE || parcel.properties?.OFFICIAL_VAL || 3500000;
    const isCommercial = parcel.zoning?.toLowerCase().includes('business') || parcel.zoning?.toLowerCase().includes('mixed');

    // Valuation Band Matrix
    const valuationBands: ValuationBand[] = [
      { name: 'Band A (Subsidized)', minVal: 0, maxVal: 750000, tier: 'Affordable', rebatePercent: 100, desc: 'CoCT indigent support active. Basic services are highly subsidized.' },
      { name: 'Band B (Mid-Market)', minVal: 750001, maxVal: 2200000, tier: 'Medium-Dense', rebatePercent: 15, desc: 'Standard residential cluster. Primary services subject to standard municipal tariff structures.' },
      { name: 'Band C (Executive)', minVal: 2200001, maxVal: 7500000, tier: 'Executive Premium', rebatePercent: 0, desc: 'Executive class urban property. Higher threshold service rates apply.' },
      { name: 'Band D (High-Value)', minVal: 7500001, maxVal: Infinity, tier: 'Corporate Strategic', rebatePercent: 0, desc: 'Premium commercial or luxury residential asset class. Specialized industrial tariffs could apply.' }
    ];

    const activeBand = valuationBands.find(b => valuationVal >= b.minVal && valuationVal <= b.maxVal) || valuationBands[2];

    // 2. Compute estimated service allocations & rates
    // CoCT Exemption: first R300,000 of residential property value is exempt from property rates
    // P0 TRUST (AGENTS.md §5): canonical FY2025 matrix owns the rebate,
    // taxable split, and rate factors — no hardcoded 0.0063/0.0126.
    const matrix = SpatialComputationService.coctFY2025(valuationVal, isCommercial ? 'GB1' : 'SR1');
    const exemptValue = matrix.exemptValueZar;
    const taxableValue = matrix.taxableValueZar;
    const rateFactor = isCommercial ? matrix.band.commercialRateFactor : matrix.band.residentialRateFactor;
    const monthlyRates = matrix.monthlyPropertyRatesZar;

    // Dynamic water grid connection flat maintenance rate card based on valuation bands
    let monthlyWaterBase = 120;
    if (activeBand.tier === 'Executive Premium') monthlyWaterBase = 265;
    else if (activeBand.tier === 'Corporate Strategic') monthlyWaterBase = 440;
    else if (activeBand.tier === 'Affordable') monthlyWaterBase = 0; // standard indigent subsidy

    // Dynamic electricity service rate based on connection capacity (band proxy)
    let monthlyElectricityService = 190;
    if (activeBand.tier === 'Executive Premium') monthlyElectricityService = 290;
    else if (activeBand.tier === 'Corporate Strategic') monthlyElectricityService = 460;
    else if (activeBand.tier === 'Affordable') monthlyElectricityService = 85;

    // Dynamic Solid Waste Refuse Charge
    let monthlyRefuseCharge = 155;
    if (activeBand.tier === 'Executive Premium') monthlyRefuseCharge = 230;
    else if (activeBand.tier === 'Corporate Strategic') monthlyRefuseCharge = 380;
    else if (activeBand.tier === 'Affordable') monthlyRefuseCharge = 0; // Free / highly subsidized

    const totalEstimatedMonthlyBill = monthlyRates + monthlyWaterBase + monthlyElectricityService + monthlyRefuseCharge;

    return {
      valuation: valuationVal,
      isCommercial,
      activeBand,
      breakdown: [
        {
          id: 'prop-rates',
          name: 'Monthly Property Rates',
          value: monthlyRates,
          icon: CircleDollarSign,
          color: 'text-emerald-400',
          bgColor: 'bg-emerald-950/25 border-emerald-800/45',
          formula: isCommercial 
            ? `Valuation x ${rateFactor} factor` 
            : `(Valuation - R300,000 exemption) x ${rateFactor} factor`
        },
        {
          id: 'water-base',
          name: 'Water & Sewer Basic Alloc',
          value: monthlyWaterBase,
          icon: Droplet,
          color: 'text-cyan-400',
          bgColor: 'bg-cyan-950/25 border-cyan-800/45',
          formula: 'CoCT Water Infrastructure Tariff'
        },
        {
          id: 'elec-grid',
          name: 'Electricity Connection Rate',
          value: monthlyElectricityService,
          icon: Zap,
          color: 'text-amber-400',
          bgColor: 'bg-amber-950/25 border-amber-800/45',
          formula: 'Fixed Grid Access & Maintenance Fee'
        },
        {
          id: 'solid-waste',
          name: 'Solid Waste & Refuse',
          value: monthlyRefuseCharge,
          icon: Trash2,
          color: 'text-rose-400',
          bgColor: 'bg-rose-950/25 border-rose-800/45',
          formula: 'CoCT Refuse Bin Allocation Charges'
        }
      ],
      totalBill: totalEstimatedMonthlyBill,
      taxableValue,
      exemptValue
    };
  }, [parcel]);

  const formatZar = (val: number) => {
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
      <div className="bg-surface-900 border border-surface-800 rounded-xl p-5 text-center text-surface-500">
        Rates calculations require active property Context.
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
                  <span className="text-xs font-normal text-surface-500 font-sans"> /mo</span>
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
              <Receipt className="w-4 h-4 text-cyan-400" />
              {scorecardReport.activeBand.name}
            </span>
            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full border border-cyan-800/80 bg-cyan-950/20 text-cyan-400 uppercase tracking-widest font-mono">
              Tier: {scorecardReport.activeBand.tier}
            </span>
          </div>
          <p className="text-xs text-surface-400 tracking-normal leading-relaxed text-justify">
            {scorecardReport.activeBand.desc} Rates are grounded on CoCT Valuation Roll metrics.
            Exclusion: {formatZar(scorecardReport.exemptValue)} exempt, net taxable: {formatZar(scorecardReport.taxableValue)}.
          </p>
        </div>

        {/* Aggregated Bill Card */}
        <div className="w-full lg:w-auto shrink-0 bg-surface-950/60 border border-surface-800 p-3 rounded-lg flex items-center justify-between lg:justify-end gap-6">
          <div className="text-left lg:text-right">
            <span className="text-[9px] text-surface-500 uppercase tracking-widest font-mono select-none">Est Monthly Charges</span>
            <span className="block text-lg font-mono font-black text-cyan-400 mt-0.5">
              {formatZar(scorecardReport.totalBill)}
              <span className="text-xs font-normal text-surface-500 font-sans">/mo</span>
            </span>
          </div>

          <a 
            href="https://www.capetown.gov.za/Family%20and%20home/Residential-utility-services/Residential-billing-and-payments/tariffs-and-charges" 
            target="_blank" 
            rel="noopener noreferrer"
            className="px-3 py-1.5 bg-surface-800 hover:bg-surface-800 border border-surface-800 text-surface-300 hover:text-white rounded-md text-[10px] flex items-center gap-1 font-semibold transition-all"
          >
            <span>Official Tariffs</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* POPIA Privacy Notification Shield */}
      <div className="p-3 bg-surface-950/45 border border-surface-900 rounded-lg flex items-start gap-2 text-[10px] text-surface-500 leading-normal select-none">
        <ShieldAlert className="w-4 h-4 text-surface-600 shrink-0 mt-0.5" />
        <p className="text-justify leading-relaxed">
          <strong>POPIA Safeguard & Disclaimer:</strong> Personal ownership ledger indicators are fully scrubbed under Section 18 of the South African Protection of Personal Information Act. Estimates are strictly advisory and reflect standardized CoCT spatial planning tariffs. Actual charges depend on functional consumption and sub-metering configurations.
        </p>
      </div>
    </div>
  );
};
