'use client';
/**
 * ============================================================
 * FILE: src/components/property/RatesServicesScorecard.tsx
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
 * FILE: src/components/property/RatesServicesScorecard.tsx
 * PURPOSE:
 *   Year-aware municipal rates and services scorecard for the active
 *   parcel. Delegates statutory tariff math to
 *   SpatialComputationService.computeValuationMatrix for a selectable
 *   financial year and renders the resulting utility breakdown.
 *
 * RESPONSIBILITIES:
 *   - Allow selecting an assessment year (2024/2025/2026)
 *   - Compute the valuation matrix via SpatialComputationService
 *   - Render 4-tile service breakdown and aggregate monthly bill
 *
 * ARCHITECTURE ROLE:
 *   Client surface for the shared spatial computation service; keeps
 *   tariff formulas in the service layer and presentation in the card.
 *
 * KEY ELEMENTS:
 *   - RatesServicesScorecard component (props: className)
 *   - ratesMatrix useMemo: computeValuationMatrix(valuation, zoning, year)
 *   - breakdownBlocks: display metadata for each service tile
 *
 * DEPENDENCIES:
 *   - SpatialComputationService (../../services/SpatialComputationService)
 *   - useSiteReport hook, lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     parcel from useSiteReport; selectedYear state
 *   Output:
 *     monthlyPropertyRatesZar, water/electricity/refuse bases,
 *     totalMonthlyUtilityEstimateZar
 *
 * CHANGE NOTES:
 *   - Tariffs shift dynamically on July 1st annually per CoCT
 *   - Estimates are advisory with POPIA disclaimer
 * ============================================================
 */
import React, { useMemo, useState } from 'react';
import { 
  CircleDollarSign, 
  Droplet, 
  Trash2, 
  Zap, 
  Receipt, 
  ExternalLink,
  ShieldAlert,
  Loader2,
  CalendarCheck
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSiteReport } from '@/hooks/useSiteReport';
import { SpatialComputationService } from '../../services/SpatialComputationService';

interface RatesServicesScorecardProps {
  className?: string;
}

export const RatesServicesScorecard: React.FC<RatesServicesScorecardProps> = ({ className }) => {
  const { parcel, isLoading } = useSiteReport();
  const [selectedYear, setSelectedYear] = useState<string>('2025');

  // Compute standard dynamic utility allocations using our SpatialComputationService
  const ratesMatrix = useMemo(() => {
    if (!parcel) return null;

    const baseZoning = parcel.zoning || 'Single Residential 1';
    const valuationVal = parcel.properties?.OFC_VAL || parcel.properties?.OFFICIAL_VALUE || parcel.properties?.OFFICIAL_VAL || 3500000;

    return SpatialComputationService.computeValuationMatrix(valuationVal, baseZoning, selectedYear);
  }, [parcel, selectedYear]);

  const formatZar = (val: number) => {
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      maximumFractionDigits: 0
    }).format(val);
  };

  if (isLoading) {
    return (
      <div className={cn("space-y-4", className)}>
        {/* Loading tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div 
              key={i} 
              className="bg-surface-950/45 border border-surface-900 rounded-2xl p-5 h-32 flex flex-col justify-between items-start animate-pulse"
            >
              <div className="flex justify-between w-full">
                <div className="h-3 bg-surface-800 rounded w-1/2"></div>
                <Loader2 className="w-4 h-4 text-cyan-500 animate-spin" />
              </div>
              <div className="h-6 bg-surface-800 rounded w-2/3 mt-4"></div>
              <div className="h-2 bg-surface-800 rounded w-1/3 mt-2"></div>
            </div>
          ))}
        </div>
        <div className="bg-surface-950/45 border border-surface-900 rounded-xl p-5 h-20 animate-pulse"></div>
      </div>
    );
  }

  if (!parcel || !ratesMatrix) {
    return (
      <div className="p-6 border border-surface-800 bg-surface-950/60 rounded-2xl text-center text-surface-500 max-w-lg mx-auto">
        <Receipt className="w-6 h-6 text-surface-600 mx-auto mb-2 animate-bounce" />
        <p className="text-xs font-semibold">Rates calculations depend on an active spatial property Context.</p>
        <p className="text-[10px] text-surface-500 mt-1">Select a cadastral ERF on the map viewport to generate a municipal service scorecard.</p>
      </div>
    );
  }

  // Cards layout metadata mapping
  const breakdownBlocks = [
    {
      id: 'rates',
      name: 'Monthly Property Rates',
      value: ratesMatrix.monthlyPropertyRatesZar,
      icon: CircleDollarSign,
      color: 'text-emerald-400',
      bgColor: 'bg-emerald-950/20 border-emerald-900/40 hover:border-emerald-500/50',
      formula: ratesMatrix.isCommercial 
        ? `Valuation x ${ratesMatrix.band.commercialRateFactor} factor` 
        : `(Valuation - ${formatZar(ratesMatrix.exemptValueZar)} exemption) x ${ratesMatrix.band.residentialRateFactor} factor`
    },
    {
      id: 'water',
      name: 'Water & Sewerage Service',
      value: ratesMatrix.monthlyWaterBaseZar,
      icon: Droplet,
      color: 'text-cyan-400',
      bgColor: 'bg-cyan-950/20 border-cyan-900/40 hover:border-cyan-500/50',
      formula: 'City of Cape Town Water Base Infrastructure Tariff'
    },
    {
      id: 'electricity',
      name: 'Grid Connection Maintenance',
      value: ratesMatrix.monthlyElectricityBaseZar,
      icon: Zap,
      color: 'text-amber-400',
      bgColor: 'bg-amber-950/20 border-amber-900/40 hover:border-amber-500/50',
      formula: 'Fixed Standard Grid Access & Service Fee'
    },
    {
      id: 'solid-waste',
      name: 'Solid Waste & Refuse Charge',
      value: ratesMatrix.monthlyRefuseBaseZar,
      icon: Trash2,
      color: 'text-rose-400',
      bgColor: 'bg-rose-950/20 border-rose-900/40 hover:border-rose-500/50',
      formula: 'Standard CoCT Refuse Bin Allocation Charges'
    }
  ];

  return (
    <div className={cn("space-y-4", className)}>
      
      {/* Assessment Year selection headers */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-surface-950/40 p-3.5 border border-surface-900 rounded-2xl select-none">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 bg-cyan-950/40 border border-cyan-900/50 rounded-lg text-cyan-400">
            <CalendarCheck className="w-3.5 h-3.5" />
          </div>
          <div className="text-left">
            <h4 className="text-[11px] font-bold uppercase text-surface-300 tracking-wide">CoCT Statutory Tariffs</h4>
            <p className="text-[9px] text-surface-500">Tariffs shift dynamically on July 1st annually</p>
          </div>
        </div>
        
        <div className="flex items-center gap-1 self-stretch sm:self-auto bg-surface-900/60 p-0.5 border border-surface-800 rounded-lg">
          {['2024', '2025', '2026'].map((yr) => (
            <button
              key={yr}
              onClick={() => setSelectedYear(yr)}
              className={cn(
                "flex-1 sm:flex-initial px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-wider rounded transition-all cursor-pointer",
                selectedYear === yr
                  ? "bg-cyan-500 text-surface-950 font-bold shadow-sm"
                  : "text-surface-400 hover:text-surface-200 hover:bg-surface-800/40"
              )}
            >
              FY{yr}
            </button>
          ))}
        </div>
      </div>
      
      {/* 4-Tile Responsive Grid Layout */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {breakdownBlocks.map((item) => {
          const Icon = item.icon;
          return (
            <div 
              key={item.id} 
              className={cn(
                "p-4.5 border rounded-2xl flex flex-col justify-between transition-all duration-300 bg-surface-950/70 shadow-lg hover:translate-y-[-2px] hover:shadow-cyan-950/10",
                item.bgColor
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black text-surface-400 uppercase tracking-widest leading-none">{item.name}</span>
                <Icon className={cn("w-4 h-4 shrink-0", item.color)} />
              </div>
              
              <div className="mt-5 space-y-1 select-none">
                <span className="text-xl md:text-2xl font-mono font-black tracking-tight text-surface-100 block">
                  {formatZar(item.value)}
                  <span className="text-xs font-normal text-surface-500 font-sans"> /mo</span>
                </span>
                <span className="text-[8px] font-mono text-surface-500 block truncate" title={item.formula}>
                  {item.formula}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Aggregate valuation band summary matrix info card */}
      <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        <div className="space-y-1.5 flex-1 select-none">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-surface-100 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-cyan-400" />
              {ratesMatrix.band.name}
            </span>
            <span className="text-[9px] font-black px-2 py-0.5 rounded-full border border-cyan-800 bg-cyan-950/50 text-cyan-400 uppercase tracking-wider font-mono">
              Tier: {ratesMatrix.band.tier}
            </span>
          </div>
          <p className="text-[11px] text-surface-400 tracking-normal leading-relaxed text-left">
            {ratesMatrix.band.description} 
            {ratesMatrix.exemptValueZar > 0 && ` Exemption offset applies on the initial ${formatZar(ratesMatrix.exemptValueZar)} value (Net Taxable: ${formatZar(ratesMatrix.taxableValueZar)}).`}
          </p>
        </div>

        {/* Aggregated Bill Card */}
        <div className="bg-surface-900/30 border border-surface-800 p-3.5 rounded-xl flex items-center justify-between lg:justify-end gap-6 w-full lg:w-auto shrink-0">
          <div className="text-left lg:text-right font-mono">
            <span className="text-[8px] text-surface-500 uppercase tracking-widest font-bold">Aggregate Monthly Bill</span>
            <span className="block text-lg font-black text-cyan-400 mt-0.5">
              {formatZar(ratesMatrix.totalMonthlyUtilityEstimateZar)}
              <span className="text-xs font-normal text-surface-500 font-sans"> /mo</span>
            </span>
          </div>

          <a 
            href="https://www.capetown.gov.za/Family%20and%20home/Residential-utility-services/Residential-billing-and-payments/tariffs-and-charges" 
            target="_blank" 
            rel="noopener noreferrer"
            className="px-3 py-1.5 bg-surface-800 hover:bg-surface-800 border border-surface-800 hover:border-surface-500 text-surface-300 hover:text-white rounded-lg text-[10px] flex items-center gap-1.5 font-bold transition-all shrink-0 cursor-pointer"
          >
            <span>City Tariffs</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* South Africa POPIA Privacy Shield */}
      <div className="p-3 bg-surface-950/30 border border-surface-900 rounded-xl flex items-start gap-2.5 text-[9px] text-surface-500 leading-normal select-none">
        <ShieldAlert className="w-4 h-4 text-surface-600 shrink-0 mt-0.5" />
        <p className="text-justify leading-relaxed">
          <strong>POPIA Safeguard & Disclaimer:</strong> Personal ownership structures are fully scrubbed in alignment with Section 18 of the South African Protection of Personal Information Act. Rates estimates are strictly advisory, computed on typical municipal tariff schedules for standard utility footprints in CCT. Consumption variables may affect billing.
        </p>
      </div>

    </div>
  );
};
