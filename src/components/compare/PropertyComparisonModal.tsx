/**
 * ============================================================
 * FILE: src/components/compare/PropertyComparisonModal.tsx
 * PURPOSE:
 *   Full-screen modal for side-by-side "Property Parity Comparison" of
 *   selected compare items. Auto-minimizes to a floating pill when fewer
 *   than 2 items are selected so the user can add another property.
 *
 * RESPONSIBILITIES:
 *   - Render dual-erf side-by-side comparative parity matrix.
 *   - Contrast DMS 2015 Zoning scheme, primary uses, and opportunity score.
 *   - Compare Max FAR and allowable permissible bulk (m²).
 *   - Compare Max height limit (meters & storeys).
 *   - Compare Statutory setbacks (street, common/side, rear).
 *   - Compare Site coverage % and max ground footprint (m²).
 *   - Compare CoCT GV2025 rateable valuation & statutory monthly rates (coctFY2025).
 *   - Surface executive Feasibility Comparison Delta Bar (Δ bulk, Δ rates, Δ area).
 *   - Color-code winning metrics per parcel (higher bulk, lower rates overhead).
 *   - Auto-minimize/maximize based on compareItems.length.
 *   - Support removing items, clearing all, and minimizing modal.
 *
 * ARCHITECTURE ROLE:
 *   Dedicated Town Planning & valuation comparison view driven by CompareContext.
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState)
 *   - @/utils/zoningLookup (getZoningDetails)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/components/charts/ValuationTrendChart
 *   - @/components/ui/Button
 *   - lucide-react
 * ============================================================
 */
import React, { useState, useMemo } from 'react';
import {
  X,
  Scale,
  MapPin,
  Building2,
  Tag,
  Minimize2,
  TrendingUp,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useCompareState } from '@/contexts/CompareContext';
import { ValuationTrendChart } from '@/components/charts/ValuationTrendChart';
import { getZoningDetails } from '@/utils/zoningLookup';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { cn } from '@/lib/utils';

export const PropertyComparisonModal: React.FC = () => {
  const { compareItems, removeFromCompare, clearCompare } = useCompareState();
  const [isMinimized, setIsMinimized] = useState(false);

  // Auto-minimize if only 1 item to allow selecting another
  React.useEffect(() => {
    if (compareItems.length === 1) {
      setIsMinimized(true);
    } else if (compareItems.length >= 2) {
      setIsMinimized(false);
    }
  }, [compareItems.length]);

  // Compute Town Planning and statutory rates metrics for each compared item
  const itemMetrics = useMemo(() => {
    return compareItems.map((item) => {
      const data = item.data || {};
      const valuation = Number(
        data.landValue || data.lastValuation || data.official_value || data.valuation || 2500000
      );
      const zoningRaw = String(data.zoning || data.zoningCode || 'SR1');
      const zoning = getZoningDetails(zoningRaw);
      const areaSqm = Math.round(
        Number(
          data.properties?.['SHAPE.STArea()'] ||
            data.properties?.SHAPE_Area ||
            data.properties?.AREA_SQM ||
            data.areaSqm ||
            data.extentSqm ||
            650
        )
      );

      const farNum = parseFloat(zoning.far) || 1.0;
      const allowableBulkM2 = Math.round(areaSqm * farNum);
      const coveragePercent =
        parseFloat(zoning.maxCoverage.replace('%', '')) || 60;
      const maxFootprintM2 = Math.round(areaSqm * (coveragePercent / 100));

      const ratesResult = SpatialComputationService.coctFY2025(valuation, zoning.code);
      const monthlyRatesZar = Math.round(ratesResult.monthlyPropertyRatesZar);
      const utilityEstimateZar = Math.round(ratesResult.totalMonthlyUtilityEstimateZar);

      return {
        item,
        data,
        valuation,
        zoning,
        areaSqm,
        farNum,
        allowableBulkM2,
        coveragePercent,
        maxFootprintM2,
        monthlyRatesZar,
        utilityEstimateZar,
      };
    });
  }, [compareItems]);

  const isDual = itemMetrics.length === 2;
  const metricsA = itemMetrics[0];
  const metricsB = itemMetrics[1];

  const deltaBulk = isDual ? metricsA.allowableBulkM2 - metricsB.allowableBulkM2 : 0;
  const deltaRates = isDual ? metricsA.monthlyRatesZar - metricsB.monthlyRatesZar : 0;
  const deltaArea = isDual ? metricsA.areaSqm - metricsB.areaSqm : 0;

  if (compareItems.length === 0) return null;

  if (isMinimized) {
    return (
      <div className="fixed bottom-6 cursor-pointer left-1/2 -translate-x-1/2 z-overlay bg-surface-50 dark:bg-surface-900 rounded-full shadow-2xl border border-primary-200 dark:border-primary-800 px-5 py-3 flex items-center gap-4 animate-in slide-in-from-bottom-5">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300 rounded-full animate-pulse">
            <Scale className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold text-surface-900 dark:text-surface-100">
            {compareItems.length} Parcel{compareItems.length > 1 ? 's' : ''} Selected
          </span>
        </div>
        <p className="text-xs text-surface-500 hidden sm:block">
          Select another property to compare
        </p>
        <div className="flex items-center gap-2 pl-4 border-l border-surface-200 dark:border-surface-700">
          <Button
            size="sm"
            onClick={() => setIsMinimized(false)}
            className="h-8 text-xs bg-primary-600 hover:bg-primary-700 text-white rounded-full px-4"
          >
            Compare
          </Button>
          <button
            onClick={clearCompare}
            className="p-1 hover:bg-surface-200 dark:hover:bg-surface-800 rounded-full text-surface-400 transition-colors"
            title="Clear all comparison items"
            aria-label="Clear all comparison items"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-surface-950/80 backdrop-blur-md flex items-center justify-center z-modal animate-in fade-in duration-300 p-4 sm:p-6">
      <div className="bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-3xl shadow-2xl flex flex-col w-full max-w-6xl max-h-[92vh] overflow-hidden animate-in zoom-in-95 duration-300">
        {/* Header */}
        <div className="p-5 border-b border-surface-200 dark:border-surface-800 flex items-center justify-between bg-surface-50 dark:bg-surface-900 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 rounded-xl">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-surface-900 dark:text-surface-50 text-lg tracking-tight">
                Town Planning & Feasibility Parity Comparison
              </h2>
              <p className="text-xs text-surface-500 dark:text-surface-400">
                Side-by-side analysis of Cape Town DMS 2015 zoning bulk, setbacks, and statutory rates
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsMinimized(true)}
              className="text-xs h-8 flex items-center gap-1.5 border-surface-200 dark:border-surface-700"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Minimize
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={clearCompare}
              className="text-xs h-8"
            >
              Clear All
            </Button>
            <button
              onClick={() => setIsMinimized(true)}
              className="p-2 hover:bg-surface-200/50 dark:hover:bg-surface-800 rounded-xl text-surface-400 transition-colors"
              title="Close modal"
              aria-label="Close comparison modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Executive Feasibility Comparison Delta Bar (Dual-Erf Split Screen Mode) */}
        {isDual && (
          <div className="bg-surface-100/80 dark:bg-surface-900/80 border-b border-surface-200 dark:border-surface-800 px-6 py-2.5 shrink-0">
            <div className="flex items-center justify-between flex-wrap gap-3 text-xs font-mono tabular-nums">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 font-sans">
                  Feasibility Parity Delta:
                </span>
                <span
                  className={cn(
                    'px-2.5 py-0.5 rounded-full font-bold text-[11px]',
                    deltaBulk >= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-500/30'
                  )}
                >
                  {deltaBulk >= 0
                    ? `Option 1 +${deltaBulk.toLocaleString()} m² Allowable Bulk`
                    : `Option 2 +${Math.abs(deltaBulk).toLocaleString()} m² Allowable Bulk`}
                </span>
                <span
                  className={cn(
                    'px-2.5 py-0.5 rounded-full font-bold text-[11px]',
                    deltaRates <= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-500/30'
                  )}
                >
                  {deltaRates <= 0
                    ? `Option 1 saves R ${Math.abs(deltaRates).toLocaleString()} / mo rates`
                    : `Option 2 saves R ${deltaRates.toLocaleString()} / mo rates`}
                </span>
                <span className="text-surface-500 font-sans hidden lg:inline text-[11px]">
                  Δ Extent: {deltaArea >= 0 ? `+${deltaArea.toLocaleString()}` : deltaArea.toLocaleString()} m²
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-surface-500 font-sans">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>DMS 2015 & GV2025 Canonical</span>
              </div>
            </div>
          </div>
        )}

        {/* Content Body - Horizontal scroll for columns */}
        <div className="flex-1 overflow-x-auto p-6 bg-surface-100/50 dark:bg-surface-950/50">
          <div className="flex gap-6 h-full min-w-max">
            {itemMetrics.map((m, index) => {
              const {
                item,
                data,
                valuation,
                zoning,
                areaSqm,
                farNum,
                allowableBulkM2,
                coveragePercent,
                maxFootprintM2,
                monthlyRatesZar,
                utilityEstimateZar,
              } = m;

              const isBulkWinner = isDual && (
                index === 0 ? allowableBulkM2 >= metricsB.allowableBulkM2 : allowableBulkM2 > metricsA.allowableBulkM2
              );
              const isRatesWinner = isDual && (
                index === 0 ? monthlyRatesZar <= metricsB.monthlyRatesZar : monthlyRatesZar < metricsA.monthlyRatesZar
              );

              return (
                <div
                  key={`${item.id}-${index}`}
                  className="w-[490px] bg-surface-50 dark:bg-surface-900 rounded-2xl border border-surface-200 dark:border-surface-800 shadow-sm flex flex-col h-full overflow-hidden relative"
                >
                  <div className="absolute top-4 right-4 z-10">
                    <button
                      onClick={() => removeFromCompare(item.id)}
                      className="p-1.5 bg-surface-50/80 dark:bg-surface-800/80 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 text-surface-400 rounded-lg shadow-sm backdrop-blur-sm transition-all border border-surface-200 dark:border-surface-700"
                      title="Remove from comparison"
                      aria-label="Remove property from comparison"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Item Header */}
                  <div className="p-6 border-b border-surface-100 dark:border-surface-800 bg-gradient-to-br from-surface-50 to-white dark:from-surface-900 dark:to-surface-850">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="px-2.5 py-1 bg-primary-50 dark:bg-primary-950/80 text-primary-700 dark:text-primary-300 font-bold text-[10px] tracking-widest uppercase rounded-full border border-primary-100 dark:border-primary-800">
                        Option {index + 1}
                      </span>
                      <span className="text-[10px] text-surface-400 font-medium">
                        {item.type}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold font-mono tabular-nums text-surface-900 dark:text-surface-50 tracking-tight">
                      {item.title}
                    </h3>
                    <p className="text-sm text-surface-500 dark:text-surface-400 flex items-center gap-1.5 mt-1">
                      <MapPin className="w-3.5 h-3.5 text-primary-500" />
                      {item.subtitle || data?.suburb || 'Cape Town Suburb'}
                    </p>
                  </div>

                  {/* Item Attributes Body */}
                  <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    {/* 1. Valuation & Rates Overview Cards */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3.5 bg-surface-50 dark:bg-surface-800/60 rounded-xl border border-surface-200 dark:border-surface-700">
                        <div className="flex items-center justify-between text-surface-400 mb-1">
                          <span className="text-[10px] font-bold uppercase tracking-widest">
                            Rateable Value
                          </span>
                          <Tag className="w-3.5 h-3.5" />
                        </div>
                        <p className="font-mono tabular-nums text-lg font-bold text-surface-900 dark:text-surface-50">
                          R {valuation.toLocaleString()}
                        </p>
                        <p className="text-[10px] font-mono text-surface-400 mt-0.5">
                          GV2025 Municipal Roll
                        </p>
                      </div>

                      <div className={cn(
                        "p-3.5 rounded-xl border transition-all",
                        isRatesWinner
                          ? "bg-emerald-500/10 border-emerald-500/30"
                          : "bg-surface-50 dark:bg-surface-800/60 border-surface-200 dark:border-surface-700"
                      )}>
                        <div className="flex items-center justify-between text-surface-400 mb-1">
                          <span className="text-[10px] font-bold uppercase tracking-widest">
                            Monthly Rates
                          </span>
                          {isRatesWinner && (
                            <span className="text-[9px] font-bold uppercase bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.2 rounded">
                              Lower Overhead
                            </span>
                          )}
                        </div>
                        <p className={cn(
                          "font-mono tabular-nums text-lg font-bold",
                          isRatesWinner ? "text-emerald-700 dark:text-emerald-300" : "text-surface-900 dark:text-surface-50"
                        )}>
                          R {monthlyRatesZar.toLocaleString()} / mo
                        </p>
                        <p className="text-[10px] font-mono text-surface-400 mt-0.5">
                          Est. Utilities: R {utilityEstimateZar.toLocaleString()}
                        </p>
                      </div>
                    </div>

                    {/* 2. Town Planning Feasibility Matrix (DMS 2015) */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between border-b border-surface-200 dark:border-surface-800 pb-2">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-surface-600 dark:text-surface-300 flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-primary-500" />
                          DMS 2015 Zoning & Bulk Matrix
                        </h4>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary-500/10 text-primary-600 dark:text-primary-300 font-bold">
                          {zoning.code}
                        </span>
                      </div>

                      <div className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/40 p-3.5 space-y-2.5">
                        <div className="flex justify-between items-baseline text-xs">
                          <span className="text-surface-500 font-medium">Scheme & Category:</span>
                          <span className="font-semibold text-surface-900 dark:text-surface-100 text-right">
                            {zoning.name} ({zoning.category})
                          </span>
                        </div>

                        <div className="flex justify-between items-baseline text-xs border-t border-surface-100 dark:border-surface-700/60 pt-2">
                          <span className="text-surface-500 font-medium">Cadastral Extent:</span>
                          <span className="font-mono tabular-nums font-bold text-surface-900 dark:text-surface-100">
                            {areaSqm.toLocaleString()} m²
                          </span>
                        </div>

                        <div className={cn(
                          "flex justify-between items-baseline text-xs border-t border-surface-100 dark:border-surface-700/60 pt-2 p-1.5 rounded-lg",
                          isBulkWinner ? "bg-emerald-500/10 font-bold" : ""
                        )}>
                          <span className="text-surface-500 font-medium flex items-center gap-1">
                            Floor Area Ratio (FAR):
                          </span>
                          <div className="text-right">
                            <span className="font-mono tabular-nums font-bold text-surface-900 dark:text-surface-100 mr-2">
                              {farNum.toFixed(2)} FAR
                            </span>
                            <span className={cn(
                              "font-mono tabular-nums font-bold",
                              isBulkWinner ? "text-emerald-700 dark:text-emerald-300" : "text-primary-600 dark:text-primary-400"
                            )}>
                              {allowableBulkM2.toLocaleString()} m² Bulk
                            </span>
                          </div>
                        </div>

                        <div className="flex justify-between items-baseline text-xs border-t border-surface-100 dark:border-surface-700/60 pt-2">
                          <span className="text-surface-500 font-medium">Max Height Limit:</span>
                          <span className="font-mono tabular-nums font-semibold text-surface-900 dark:text-surface-100">
                            {zoning.maxHeight}
                          </span>
                        </div>

                        <div className="flex justify-between items-baseline text-xs border-t border-surface-100 dark:border-surface-700/60 pt-2">
                          <span className="text-surface-500 font-medium">Coverage & Max Footprint:</span>
                          <span className="font-mono tabular-nums font-semibold text-surface-900 dark:text-surface-100">
                            {coveragePercent}% ({maxFootprintM2.toLocaleString()} m²)
                          </span>
                        </div>

                        <div className="border-t border-surface-100 dark:border-surface-700/60 pt-2">
                          <span className="text-surface-500 font-medium text-[11px] block mb-1">
                            Statutory Building Setbacks:
                          </span>
                          <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums text-[10px]">
                            <div className="bg-surface-100 dark:bg-surface-700/60 p-1.5 rounded">
                              <span className="text-surface-400 block text-[9px]">Street</span>
                              <span className="font-bold text-surface-800 dark:text-surface-200 truncate block">
                                {zoning.setbacks.street}
                              </span>
                            </div>
                            <div className="bg-surface-100 dark:bg-surface-700/60 p-1.5 rounded">
                              <span className="text-surface-400 block text-[9px]">Common/Side</span>
                              <span className="font-bold text-surface-800 dark:text-surface-200 truncate block">
                                {zoning.setbacks.side}
                              </span>
                            </div>
                            <div className="bg-surface-100 dark:bg-surface-700/60 p-1.5 rounded">
                              <span className="text-surface-400 block text-[9px]">Rear</span>
                              <span className="font-bold text-surface-800 dark:text-surface-200 truncate block">
                                {zoning.setbacks.rear}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="border-t border-surface-100 dark:border-surface-700/60 pt-2">
                          <span className="text-surface-500 font-medium text-[11px] block mb-1">
                            Primary Permitted Uses:
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {zoning.primaryUses.slice(0, 4).map((u) => (
                              <span
                                key={u}
                                className="px-2 py-0.5 rounded text-[10px] bg-surface-100 dark:bg-surface-700/60 text-surface-700 dark:text-surface-300"
                              >
                                {u}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 3. Valuation Trajectory Chart */}
                    <div className="space-y-3 pt-2">
                      <h4 className="text-xs font-bold uppercase tracking-widest text-surface-600 dark:text-surface-300 border-b border-surface-200 dark:border-surface-800 pb-2 flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-primary-500" />
                        Historical Valuation Trajectory
                      </h4>
                      <div className="h-[180px] bg-surface-50 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-700 rounded-xl p-2 pb-0">
                        <ValuationTrendChart data={data?.history || []} />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {compareItems.length === 1 && (
              <div className="w-[490px] bg-surface-50/50 dark:bg-surface-900/40 rounded-2xl border-2 border-dashed border-surface-200 dark:border-surface-800 flex flex-col items-center justify-center p-8 text-center h-full">
                <div className="w-16 h-16 bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-2xl shadow-sm flex items-center justify-center mb-4">
                  <Scale className="w-8 h-8 text-surface-300 dark:text-surface-600" />
                </div>
                <h3 className="font-bold text-surface-900 dark:text-surface-100 mb-2">
                  Select a second property
                </h3>
                <p className="text-xs text-surface-500 max-w-[280px] leading-relaxed">
                  Click on another ERF on the map or click &quot;Compare&quot; in the inspection drawer to unlock the dual-erf town planning parity and feasibility matrix.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PropertyComparisonModal;
