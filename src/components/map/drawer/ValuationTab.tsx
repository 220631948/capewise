/**
 * ============================================================
 * FILE: src/components/map/drawer/ValuationTab.tsx
 * PURPOSE:
 *   Statutory municipal valuation, AVM estimates, CoCT rates computation,
 *   comparable sales CMA, and UDZ tax depreciation tab for RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Display statutory CoCT rates (coctFY2025) and fixed utility breakdown
 *   - Host ValuationExplainPanel with AVM confidence tiers
 *   - Render ValuationTrendChart and TransactionTimeline
 *   - Render RentalEstimatePanel, MarketSegmentsPanel, and ForecastPanel
 *   - Integrate UdzTaxSimulatorStudio (SARS Section 13quat tax depreciation)
 *   - Provide interactive Comparable Sales CMA filter controls
 *
 * ARCHITECTURE ROLE:
 *   Core analytical tab inside RightDetailDrawer. Extracted during Phase 3.
 *
 * KEY ELEMENTS:
 *   - ValuationTab (exported React.FC component)
 *   - Statutory Rates & Services Scorecard
 *   - UDZ Tax Simulator Studio integration
 *   - ValuationExplainPanel & CMA studio
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Info, Filter, Calculator)
 *   - @/components/ui/Button
 *   - @/components/valuation/ValuationExplainPanel
 *   - @/components/valuation/EstimatedValuePanel
 *   - @/components/rentals/RentalEstimatePanel
 *   - @/components/charts/ValuationTrendChart
 *   - @/components/history/TransactionTimeline
 *   - @/components/transactions/TransactionAnomalyPanel
 *   - @/components/segments/MarketSegmentsPanel
 *   - @/components/forecast/ForecastPanel
 *   - @/components/tax/UdzTaxSimulatorStudio
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTabComponentProps)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature, valuationResult, coctRatesResult, udzEligibility, comp states)
 *   Output: UI rendering and CMA filter state adjustments
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: replaced non-compliant emerald/purple
 *     tokens with state-success and primary-*; formatted currency and figures with
 *     tabular-nums font-mono text-xs font-semibold; applied text-[10px] font-bold uppercase
 *     tracking-wider micro-labels; ensured min-44px touch targets on CMA select dropdowns with focus-ring.
 *   - 2026-11-08: CMA filter toolbar stacks to a single column below the `sm` breakpoint
 *     (was a fixed 3-up `grid-cols-3` that cramped the selects in a narrow drawer) and
 *     every wrapper is `min-w-0` so the option text cannot force horizontal overflow.
 *     Each select is now labelled once via `<label htmlFor>` + `id` — the duplicate
 *     `aria-label` that competed with the visible label was removed, so screen readers
 *     announce a single programmatic name (WCAG 3.3.2 / 4.1.2).
 *   - 2026-11-27 (CAPE-004): Added `whitespace-nowrap` + `min-w-0` to the statutory
 *     rates & fixed utility tariff value spans so the `/ mo` suffix no longer wraps
 *     onto its own line and large ZAR figures do not clip inside the narrow drawer.
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     UDZ Tax Studio header with Calculator; L7 — the CMA filter row is no longer
 *     three equal selects: Radius leads at half width with Zoning Match and Window
 *     compact beside it; L18 raised the FY roll badge from 9px to 11px.
 *
 * AI AGENT NOTES:
 *   - Respect coctFY2025() rules from AGENTS.md §5: never hardcode rate factors!
 *   - Design tokens: surface-* / primary-* / state-* only
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { Info, Filter, Calculator } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ValuationExplainPanel } from '@/components/valuation/ValuationExplainPanel';
import { EstimatedValuePanel } from '@/components/valuation/EstimatedValuePanel';
import { RentalEstimatePanel } from '@/components/rentals/RentalEstimatePanel';
import { ValuationTrendChart } from '@/components/charts/ValuationTrendChart';
import { TransactionTimeline } from '@/components/history/TransactionTimeline';
import { TransactionAnomalyPanel } from '@/components/transactions/TransactionAnomalyPanel';
import { MarketSegmentsPanel } from '@/components/segments/MarketSegmentsPanel';
import { ForecastPanel } from '@/components/forecast/ForecastPanel';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import { computeCoctRates, type CoctRatesCategory } from '@/services/SpatialComputationService';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

function resolveCategoryFromZoning(zoning?: string): CoctRatesCategory {
  const z = String(zoning || '').toUpperCase();
  if (/(?:^|[\s\-_/])(GI|IND)|INDUSTRIAL/i.test(z)) return 'industrial';
  if (
    /(?:^|[\s\-_/])(GB|MU|LB|CI|BUS|COM)|COMMERCIAL|BUSINESS/i.test(z) &&
    !/SINGLE RESIDENTIAL/i.test(z)
  ) {
    return 'commercial';
  }
  return 'residential';
}

export const ValuationTab: React.FC<DrawerTabComponentProps> = ({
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
  onOpenRatesCalculator,
  className,
}) => {
  const rawValuationZar =
    feature.lastValuation ?? feature.landValue ?? valuationResult.estimatedValue ?? null;
  const hasVerifiedValuation =
    valuationResult.estimatedValue != null &&
    valuationResult.valuationMethod !== 'Pending Calibration';
  const ratesCategory = resolveCategoryFromZoning(feature.zoning);
  const postSapoaRates = React.useMemo(() => {
    if (
      typeof rawValuationZar !== 'number' ||
      !Number.isFinite(rawValuationZar) ||
      rawValuationZar <= 0
    ) {
      return null;
    }
    try {
      return computeCoctRates({
        marketValueZar: rawValuationZar,
        category: ratesCategory,
        includeFixedUtilities: true,
      });
    } catch {
      return null;
    }
  }, [rawValuationZar, ratesCategory]);

  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* Statutory Valuation & Rates Summary Banner */}
      <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 p-4 dark:bg-primary-500/10 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
            <Info className="h-4 w-4 shrink-0" aria-hidden /> Valuation & Statutory Rates
          </p>
          <span className="rounded-full border border-state-success/30 bg-state-success/10 px-2.5 py-0.5 text-[11px] font-bold uppercase text-state-success">
            {postSapoaRates ? 'FY2026/27 Post-SAPOA' : 'GV2025 Roll'}
          </span>
        </div>

        <div className="flex flex-wrap items-baseline gap-2 pt-1">
          <span className="tabular-nums font-mono text-base font-bold text-surface-900 dark:text-surface-50">
            Municipal:{' '}
            {feature.lastValuation || feature.landValue
              ? `R ${(feature.lastValuation ?? feature.landValue ?? 0).toLocaleString()}`
              : '—'}
          </span>
          <span className="text-surface-400">·</span>
          <span className="tabular-nums font-mono text-base font-bold text-state-success">
            AVM:{' '}
            {hasVerifiedValuation && valuationResult.estimatedValue != null
              ? `R ${valuationResult.estimatedValue.toLocaleString()}`
              : '—'}
          </span>
          {hasVerifiedValuation && valuationResult.confidenceCategory && (
            <span className="text-xs text-surface-500 tabular-nums">
              ({valuationResult.confidenceCategory} · {valuationResult.confidenceScore}%)
            </span>
          )}
        </div>

        {(postSapoaRates || coctRatesResult) && (
          <div className="pt-2 border-t border-primary-500/15 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="min-w-0">
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">
                FY2026/27 Post-SAPOA Monthly Rates:
              </span>
              <span className="tabular-nums font-mono font-bold text-primary-700 dark:text-primary-300 text-sm whitespace-nowrap">
                R{' '}
                {Math.round(
                  postSapoaRates
                    ? postSapoaRates.monthlyRatesZar
                    : coctRatesResult.monthlyPropertyRatesZar
                ).toLocaleString()}{' '}
                / mo
              </span>
              <span className="text-[10px] text-surface-500 block">
                {postSapoaRates
                  ? `Factor ${postSapoaRates.rateFactor.toFixed(6)} · Exempt R ${postSapoaRates.exemptValueZar.toLocaleString()}${coctRatesResult ? ` (Legacy FY2025: R ${Math.round(coctRatesResult.monthlyPropertyRatesZar).toLocaleString()}/mo)` : ''}`
                  : 'Legacy FY2025 Roll tariff'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">
                Fixed Utility Tariffs:
              </span>
              <span className="tabular-nums font-mono font-bold text-surface-800 dark:text-surface-200 text-sm whitespace-nowrap">
                {postSapoaRates?.totalFixedUtilitiesInclVatZar != null
                  ? `R ${postSapoaRates.totalFixedUtilitiesInclVatZar.toLocaleString()} / mo`
                  : 'Pending Annexure 6 PDF'}
              </span>
              <span className="text-[10px] text-surface-500 block">
                {postSapoaRates?.utilitiesStatus === 'VERIFIED'
                  ? 'Water, sanitation & refuse verified'
                  : 'Excluded until primary CoCT Annexure 6 verification'}
              </span>
            </div>
          </div>
        )}

        <div className="pt-1">
          {onOpenRatesCalculator ? (
            <button
              type="button"
              onClick={() =>
                onOpenRatesCalculator({
                  valuationZar:
                    typeof rawValuationZar === 'number' && rawValuationZar > 0
                      ? rawValuationZar
                      : undefined,
                  category: ratesCategory,
                  label: feature.erfNumber ? `ERF ${feature.erfNumber}` : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-primary-500/30 bg-primary-600 text-surface-50 hover:bg-primary-700 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Calculator className="h-3.5 w-3.5" aria-hidden />
              <span>Open Rates Calculator</span>
            </button>
          ) : (
            <Link
              to="/rates"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-primary-500/30 bg-primary-600 text-surface-50 hover:bg-primary-700 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Calculator className="h-3.5 w-3.5" aria-hidden />
              <span>Open Rates Calculator</span>
            </Link>
          )}
        </div>

        {/* Statutory MPRA Lifecycle & Rates Policy Disclosure */}
        <div className="mt-2 pt-2 border-t border-primary-500/15 text-[11px] text-surface-600 dark:text-surface-400 space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
            <span>
              Valuation Date: <strong>1 July 2025 (GV2025)</strong>
            </span>
            <span>
              Rates Period: <strong>1 July 2026 – 30 June 2027</strong>
            </span>
          </div>
          <p className="text-[10px] text-surface-500 leading-relaxed">
            <strong>MPRA Statutory Lifecycle (Act 6 of 2004):</strong> Under s49/50, objections are
            submitted to the municipal valuer. Under s53, owners have <strong>30 days</strong> to
            request written reasons. Under s54, appeals to the Valuation Appeal Board (VAB) must be
            lodged within <strong>30 days</strong> of decision, or <strong>21 days</strong> of
            receipt of written reasons.
          </p>
        </div>
      </div>

      {hasVerifiedValuation ? (
        <>
          {/* Valuation Explain Panel */}
          <ValuationExplainPanel parcel={feature as unknown as Record<string, unknown>} />

          {/* Estimated Value & Rental Analysis */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <EstimatedValuePanel valuation={valuationResult as any} />
            {rentalEstimate && <RentalEstimatePanel estimate={rentalEstimate} />}
          </div>
        </>
      ) : (
        <EmptyState
          title="Insufficient Verified Market Data"
          description="No verified municipal roll value or calibrated AVM figure is attached to this parcel yet. Run the standalone CoCT FY2026/27 Rates Calculator to model a custom valuation."
          action={
            onOpenRatesCalculator
              ? {
                  label: 'Open Rates Calculator',
                  onClick: () =>
                    onOpenRatesCalculator({
                      category: ratesCategory,
                      label: feature.erfNumber ? `ERF ${feature.erfNumber}` : undefined,
                    }),
                }
              : undefined
          }
        />
      )}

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
      {hasVerifiedValuation && marketSegment && (
        <MarketSegmentsPanel segmentation={marketSegment} />
      )}
      {hasVerifiedValuation && priceForecast && <ForecastPanel forecast={priceForecast} />}

      {/* Comparable Sales CMA Filter Toolbar */}
      <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-primary-500" />
            Comparable Sales (CMA Studio)
          </h4>
          <span className="text-[10px] tabular-nums font-mono text-surface-500 font-semibold">
            Radius: {compRadiusKm} km
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
          <div className="sm:col-span-2 min-w-0">
            <label
              htmlFor="cma-radius-km"
              className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1"
            >
              Radius (km)
            </label>
            <select
              id="cma-radius-km"
              value={compRadiusKm}
              onChange={(e) => setCompRadiusKm(Number(e.target.value))}
              className="w-full min-w-0 text-xs tabular-nums font-mono bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value={0.5}>0.5 km</option>
              <option value={1.0}>1.0 km</option>
              <option value={2.0}>2.0 km</option>
              <option value={5.0}>5.0 km</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="cma-zoning-match"
              className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1"
            >
              Zoning Match
            </label>
            <select
              id="cma-zoning-match"
              value={compZoningMatchOnly ? 'exact' : 'any'}
              onChange={(e) => setCompZoningMatchOnly(e.target.value === 'exact')}
              className="w-full min-w-0 text-xs font-sans bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value="any">Any Zoning</option>
              <option value="exact">Exact Zoning</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="cma-date-window"
              className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1"
            >
              Window
            </label>
            <select
              id="cma-date-window"
              value={compDateWindowMonths}
              onChange={(e) => setCompDateWindowMonths(Number(e.target.value))}
              className="w-full min-w-0 text-xs tabular-nums font-mono bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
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
            <Calculator className="h-4 w-4 text-primary-600 dark:text-primary-400" />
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
