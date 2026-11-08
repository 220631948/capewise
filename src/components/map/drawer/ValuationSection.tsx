/**
 * ============================================================
 * FILE: src/components/map/drawer/ValuationSection.tsx | PURPOSE: Valuation section of the RightDetailDrawer — statutory municipal valuation, AVM estimates, CoCT rates computation, comparable sales CMA, and UDZ tax depreciation. Consumes shared drawer state via useDrawerTab(); owns no section-specific state. | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Created for P2 drawer section split; extracted from ValuationTab.tsx which is now re-exported as an alias for backward compatibility.
 * ============================================================
 */
import React from 'react';
import { Info, Sparkles, Filter } from 'lucide-react';
import { ValuationExplainPanel } from '@/components/valuation/ValuationExplainPanel';
import { EstimatedValuePanel } from '@/components/valuation/EstimatedValuePanel';
import { RentalEstimatePanel } from '@/components/rentals/RentalEstimatePanel';
import { ValuationTrendChart } from '@/components/charts/ValuationTrendChart';
import { TransactionTimeline } from '@/components/history/TransactionTimeline';
import { TransactionAnomalyPanel } from '@/components/transactions/TransactionAnomalyPanel';
import { MarketSegmentsPanel } from '@/components/segments/MarketSegmentsPanel';
import { ForecastPanel } from '@/components/forecast/ForecastPanel';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import { cn } from '@/lib/utils';
import { useDrawerTab } from './DrawerContext';

export interface ValuationSectionProps {
  className?: string;
}

export const ValuationSection: React.FC<ValuationSectionProps> = ({ className }) => {
  const {
    feature,
    valuationResult,
    coctRatesResult,
    udzEligibility,
    rentalEstimate,
    anomalyResult,
    marketSegment,
    priceForecast,
    memoizedValuationTrends,
    memoizedTransactionHistory,
    compRadiusKm,
    setCompRadiusKm,
    compZoningMatchOnly,
    setCompZoningMatchOnly,
    compDateWindowMonths,
    setCompDateWindowMonths,
  } = useDrawerTab();

  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* Statutory Valuation & Rates Summary Banner */}
      <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 p-4 dark:bg-primary-500/10 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
            <Info className="h-4 w-4 shrink-0" aria-hidden /> Valuation & Statutory Rates
          </p>
          <span className="rounded-full border border-state-success/30 bg-state-success/10 px-2.5 py-0.5 text-[9px] font-bold uppercase text-state-success">
            GV2025 Roll
          </span>
        </div>

        <div className="flex flex-wrap items-baseline gap-2 pt-1">
          <span className="tabular-nums font-mono text-base font-bold text-surface-900 dark:text-surface-50">
            Municipal: {feature.lastValuation || feature.landValue ? `R ${(feature.lastValuation ?? feature.landValue ?? 0).toLocaleString()}` : '—'}
          </span>
          <span className="text-surface-400">·</span>
          <span className="tabular-nums font-mono text-base font-bold text-state-success">
            AVM: {valuationResult.estimatedValue != null ? `R ${valuationResult.estimatedValue.toLocaleString()}` : '—'}
          </span>
          {valuationResult.confidenceCategory && (
            <span className="text-xs text-surface-500 tabular-nums">
              ({valuationResult.confidenceCategory} · {valuationResult.confidenceScore}%)
            </span>
          )}
        </div>

        {coctRatesResult && (
          <div className="pt-2 border-t border-primary-500/15 grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">Est. Monthly Rates:</span>
              <span className="tabular-nums font-mono font-bold text-primary-700 dark:text-primary-300 text-sm">
                R {Math.round(coctRatesResult.monthlyPropertyRatesZar).toLocaleString()} / mo
              </span>
              <span className="text-[10px] text-surface-400 block">coctFY2025() · R300k statutory rebate</span>
            </div>
            <div>
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">Total Utilities Est.:</span>
              <span className="tabular-nums font-mono font-bold text-surface-800 dark:text-surface-200 text-sm">
                R {Math.round(coctRatesResult.totalMonthlyUtilityEstimateZar).toLocaleString()} / mo
              </span>
              <span className="text-[10px] text-surface-400 block">Water / grid / refuse fixed tariffs</span>
            </div>
          </div>
        )}

        {/* Statutory MPRA Lifecycle & Rates Policy Disclosure */}
        <div className="mt-2 pt-2 border-t border-primary-500/15 text-[11px] text-surface-600 dark:text-surface-400 space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
            <span>Valuation Date: <strong>1 July 2025 (GV2025)</strong></span>
            <span>Rates Period: <strong>1 July 2026 – 30 June 2027</strong></span>
          </div>
          <p className="text-[10px] text-surface-500 leading-relaxed">
            <strong>MPRA Statutory Lifecycle (Act 6 of 2004):</strong> Under s49/50, objections are submitted to the municipal valuer. Under s53, owners have <strong>30 days</strong> to request written reasons. Under s54, appeals to the Valuation Appeal Board (VAB) must be lodged within <strong>30 days</strong> of decision, or <strong>21 days</strong> of receipt of written reasons.
          </p>
        </div>
      </div>

      {/* Valuation Explain Panel */}
      <ValuationExplainPanel parcel={feature as unknown as Record<string, unknown>} />

      {/* Estimated Value & Rental Analysis */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <EstimatedValuePanel valuation={valuationResult as any} />
        {rentalEstimate && <RentalEstimatePanel estimate={rentalEstimate} />}
      </div>

      {/* Historical Valuation Trend Chart */}
      {memoizedValuationTrends && memoizedValuationTrends.length > 0 && (
        <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-2 shadow-xs">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
            Valuation History & Trends
          </h4>
          <ValuationTrendChart data={memoizedValuationTrends} />
        </div>
      )}

      {/* Transaction Timeline & Anomalies */}
      {memoizedTransactionHistory && memoizedTransactionHistory.length > 0 && (
        <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
            Transaction History
          </h4>
          <TransactionTimeline transactions={memoizedTransactionHistory} />
          {anomalyResult && <TransactionAnomalyPanel anomaly={anomalyResult} />}
        </div>
      )}

      {/* Market Segments & Price Forecast */}
      {marketSegment && <MarketSegmentsPanel segmentation={marketSegment} />}
      {priceForecast && <ForecastPanel forecast={priceForecast} />}

      {/* Comparable Sales CMA Filter Toolbar */}
      <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-primary-500" />
            Comparable Sales (CMA Studio)
          </h4>
          <span className="text-[10px] tabular-nums font-mono text-surface-500 font-semibold">Radius: {compRadiusKm} km</span>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1">
          <div>
            <label className="text-xs uppercase font-bold text-surface-500 tracking-wider block mb-1">Radius (km)</label>
            <select
              value={compRadiusKm}
              onChange={(e) => setCompRadiusKm(Number(e.target.value))}
              aria-label="Comparable sales radius in kilometers"
              className="w-full text-xs tabular-nums font-mono bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value={0.5}>0.5 km</option>
              <option value={1.0}>1.0 km</option>
              <option value={2.0}>2.0 km</option>
              <option value={5.0}>5.0 km</option>
            </select>
          </div>

          <div>
            <label className="text-xs uppercase font-bold text-surface-500 tracking-wider block mb-1">Zoning Match</label>
            <select
              value={compZoningMatchOnly ? 'exact' : 'any'}
              onChange={(e) => setCompZoningMatchOnly(e.target.value === 'exact')}
              aria-label="Filter comparables by zoning match"
              className="w-full text-xs font-sans bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value="any">Any Zoning</option>
              <option value="exact">Exact Zoning</option>
            </select>
          </div>

          <div>
            <label className="text-xs uppercase font-bold text-surface-500 tracking-wider block mb-1">Window</label>
            <select
              value={compDateWindowMonths}
              onChange={(e) => setCompDateWindowMonths(Number(e.target.value))}
              aria-label="Filter comparables by transaction time window"
              className="w-full text-xs tabular-nums font-mono bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value={12}>12 Months</option>
              <option value={24}>24 Months</option>
              <option value={36}>36 Months</option>
            </select>
          </div>
        </div>
      </div>

      {/* SARS Section 13quat UDZ Tax Depreciation Studio */}
      {udzEligibility && (
        <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
              SARS Section 13quat UDZ Tax Studio
            </h4>
          </div>
          <UdzTaxSimulatorStudio
            feature={feature}
            coord={
              feature?.center
                ? Array.isArray(feature.center)
                  ? [feature.center[0], feature.center[1]]
                  : [feature.center.lng, feature.center.lat]
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
};
