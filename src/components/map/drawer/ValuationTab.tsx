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
 *   - 2026-12-24: Wired useCadastreComparables into CMA Studio card so Radius,
 *     Zoning Match, and Window controls drive live cadastre-backed comparable
 *     results, median ZAR/m², municipal roll variance, provenance badges
 *     (COMPUTED / UNAVAILABLE), empty states, and map:center-on-feature fly-to.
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
import { Info, Filter, Calculator, MapPin, Building2, ChevronRight, AlertCircle } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import {
  useCadastreComparables,
  extractParcelLngLat,
  dispatchCenterOnComparable,
  type CadastreComparable,
} from '@/hooks/useCadastreComparables';
import { ValuationExplainPanel } from '@/components/valuation/ValuationExplainPanel';
import { EstimatedValuePanel } from '@/components/valuation/EstimatedValuePanel';
import { RentalEstimatePanel } from '@/components/rentals/RentalEstimatePanel';
import { ValuationTrendChart } from '@/components/charts/ValuationTrendChart';
import { TransactionTimeline } from '@/components/history/TransactionTimeline';
import { TransactionAnomalyPanel } from '@/components/transactions/TransactionAnomalyPanel';
import { MarketSegmentsPanel } from '@/components/segments/MarketSegmentsPanel';
import { ForecastPanel } from '@/components/forecast/ForecastPanel';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import {
  computeMunicipalRatesSafe,
  type MunicipalRatesSafeCategory,
} from '@/services/SpatialComputationService';
import { isProvincialFarmProperties } from '@/services/provincialFarmService';
import { cn } from '@/lib/utils';
import { formatZar } from '@/utils/formatters';
import { buildRatesCalculatorPath } from '@/utils/ratesCalculatorUrl';
import type { DrawerTabComponentProps } from './types';

function resolveCategoryFromZoning(zoning?: string): MunicipalRatesSafeCategory {
  const z = String(zoning || '').toUpperCase();
  if (/(?:^|[\s\-_/])(AG|AG1|AG2)|AGRICULTURAL|RURAL|FARM/i.test(z)) return 'agricultural';
  if (/(?:^|[\s\-_/])(GI|IND)|INDUSTRIAL/i.test(z)) return 'industrial';
  if (/(?:^|[\s\-_/])(GB|MU|LB|CI|BUS|COM)|COMMERCIAL|BUSINESS/i.test(z) && !/SINGLE RESIDENTIAL/i.test(z)) {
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
  isActive = true,
  className,
}) => {
  const rawValuationZar = feature.lastValuation ?? feature.landValue ?? valuationResult.estimatedValue ?? null;
  const hasVerifiedValuation =
    valuationResult.estimatedValue != null &&
    valuationResult.valuationMethod !== 'Pending Calibration';
  const isProvincialFarm = React.useMemo(() => isProvincialFarmProperties(feature), [feature]);
  const ratesCategory = resolveCategoryFromZoning(feature.zoning);
  const featureExt = feature as unknown as {
    municipality?: string;
    suburb?: string;
    areaSqm?: number;
    extentSqm?: number;
    properties?: Record<string, unknown>;
  };
  const safeRatesOutcome = React.useMemo(() => {
    if (isProvincialFarm || ratesCategory === 'agricultural') {
      const municipalityValue =
        typeof featureExt.municipality === 'string'
          ? featureExt.municipality
          : typeof featureExt.properties?.MUNICNAME === 'string'
          ? featureExt.properties.MUNICNAME
          : null;
      return computeMunicipalRatesSafe({
        marketValueZar: rawValuationZar,
        category: 'agricultural',
        municipality: municipalityValue,
        isProvincialFarm,
      });
    }
    if (typeof rawValuationZar !== 'number' || !Number.isFinite(rawValuationZar) || rawValuationZar <= 0) {
      return null;
    }
    try {
      return computeMunicipalRatesSafe({
        marketValueZar: rawValuationZar,
        category: ratesCategory,
        includeFixedUtilities: true,
      });
    } catch {
      return null;
    }
  }, [rawValuationZar, ratesCategory, isProvincialFarm, featureExt.municipality, featureExt.properties]);
  const postSapoaRates =
    safeRatesOutcome?.status === 'computed' ? safeRatesOutcome.result : null;
  const agriculturalRatesPending =
    safeRatesOutcome?.status === 'pending_verification' ? safeRatesOutcome : null;

  const subjectCoordinates = React.useMemo(() => extractParcelLngLat(feature), [feature]);
  const subjectAreaSqm = React.useMemo(() => {
    const raw =
      featureExt.areaSqm ??
      featureExt.extentSqm ??
      featureExt.properties?.['SHAPE.STArea()'] ??
      featureExt.properties?.SHAPE_Area ??
      featureExt.properties?.OFC_AREA;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [featureExt.areaSqm, featureExt.extentSqm, featureExt.properties]);

  const subjectParcelInput = React.useMemo(
    () => ({
      id: feature.id,
      erfNumber: feature.erfNumber,
      coordinates: subjectCoordinates,
      areaSqm: subjectAreaSqm,
      zoning: feature.zoning,
      suburb: featureExt.suburb || feature.allotmentArea || null,
      municipalValuationZar:
        typeof rawValuationZar === 'number' && Number.isFinite(rawValuationZar) && rawValuationZar > 0
          ? rawValuationZar
          : null,
    }),
    [feature.id, feature.erfNumber, feature.zoning, feature.allotmentArea, featureExt.suburb, subjectCoordinates, subjectAreaSqm, rawValuationZar]
  );

  const {
    comparables,
    summary: compSummary,
    hasVerifiedTransferDates,
    isLoadingOffline: isLoadingComparables,
    isHydratingRemote: isHydratingRemoteComparables,
    hasValidLocation: hasValidComparableCoords,
  } = useCadastreComparables({
    subject: subjectParcelInput,
    radiusKm: compRadiusKm,
    zoningMatchOnly: compZoningMatchOnly,
    dateWindowMonths: compDateWindowMonths,
    disabled: !isActive,
  });

  const handleSelectComparable = React.useCallback((comp: CadastreComparable) => {
    dispatchCenterOnComparable(comp);
  }, []);

  const handleWidenFilters = React.useCallback(() => {
    setCompRadiusKm(compRadiusKm < 2.0 ? 2.0 : 5.0);
    setCompZoningMatchOnly(false);
  }, [compRadiusKm, setCompRadiusKm, setCompZoningMatchOnly]);

  return (
    <div className={cn("space-y-4", className)}>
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
          <span className="tabular-nums font-mono text-base font-bold text-fg-primary">
            Municipal: {feature.lastValuation || feature.landValue ? `R ${(feature.lastValuation ?? feature.landValue ?? 0).toLocaleString()}` : '—'}
          </span>
          <span className="text-surface-400">·</span>
          <span className="tabular-nums font-mono text-base font-bold text-state-success">
            AVM: {hasVerifiedValuation && valuationResult.estimatedValue != null ? `R ${valuationResult.estimatedValue.toLocaleString()}` : '—'}
          </span>
          {hasVerifiedValuation && valuationResult.confidenceCategory && (
            <span className="text-xs text-surface-500 tabular-nums">
              ({valuationResult.confidenceCategory} · {valuationResult.confidenceScore}%)
            </span>
          )}
        </div>

        {agriculturalRatesPending ? (
          <div className="pt-2 border-t border-state-warning/25 text-xs space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-state-warning block">
              Agricultural Tariff Pending Verification
            </span>
            <p className="text-fg-primary leading-relaxed">
              {agriculturalRatesPending.message}
            </p>
            <p className="text-[10px] text-fg-secondary leading-relaxed">
              {agriculturalRatesPending.disclaimer}
            </p>
          </div>
        ) : (postSapoaRates || coctRatesResult) && (
          <div className="pt-2 border-t border-primary-500/15 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="min-w-0">
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">FY2026/27 Post-SAPOA Monthly Rates:</span>
              <span className="tabular-nums font-mono font-bold text-primary-700 dark:text-primary-300 text-sm whitespace-nowrap">
                R {Math.round(postSapoaRates ? postSapoaRates.monthlyRatesZar : coctRatesResult.monthlyPropertyRatesZar).toLocaleString()} / mo
              </span>
              <span className="text-[10px] text-surface-500 block">
                {postSapoaRates
                  ? `Factor ${postSapoaRates.rateFactor.toFixed(6)} · Exempt R ${postSapoaRates.exemptValueZar.toLocaleString()}${coctRatesResult ? ` (Legacy FY2025: R ${Math.round(coctRatesResult.monthlyPropertyRatesZar).toLocaleString()}/mo)` : ''}`
                  : 'Legacy FY2025 Roll tariff'}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-surface-500 block text-[10px] font-bold uppercase tracking-wider">Fixed Utility Tariffs:</span>
              <span className="tabular-nums font-mono font-bold text-fg-primary text-sm whitespace-nowrap">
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

        {ratesCategory !== 'agricultural' && (
          <div className="pt-1">
            {onOpenRatesCalculator ? (
              <button
                type="button"
                onClick={() =>
                  onOpenRatesCalculator({
                    valuationZar: typeof rawValuationZar === 'number' && rawValuationZar > 0 ? rawValuationZar : undefined,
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
                to={buildRatesCalculatorPath({
                  val:
                    typeof rawValuationZar === 'number' &&
                    Number.isFinite(rawValuationZar) &&
                    rawValuationZar > 0
                      ? rawValuationZar
                      : null,
                  cat: ratesCategory,
                  erf: feature.erfNumber ?? null,
                  suburb: subjectParcelInput.suburb ?? null,
                })}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-primary-500/30 bg-primary-600 text-surface-50 hover:bg-primary-700 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Calculator className="h-3.5 w-3.5" aria-hidden />
                <span>Open Rates Calculator</span>
              </Link>
            )}
          </div>
        )}

        {/* Statutory MPRA Lifecycle & Rates Policy Disclosure */}
        <div className="mt-2 pt-2 border-t border-primary-500/15 text-[11px] text-fg-secondary space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
            <span>Valuation Date: <strong>1 July 2025 (GV2025)</strong></span>
            <span>Rates Period: <strong>1 July 2026 – 30 June 2027</strong></span>
          </div>
          <p className="text-[10px] text-surface-500 leading-relaxed">
            <strong>MPRA Statutory Lifecycle (Act 6 of 2004):</strong> Under s49/50, objections are submitted to the municipal valuer. Under s53, owners have <strong>30 days</strong> to request written reasons. Under s54, appeals to the Valuation Appeal Board (VAB) must be lodged within <strong>30 days</strong> of decision, or <strong>21 days</strong> of receipt of written reasons.
          </p>
        </div>
      </div>

      {hasVerifiedValuation ? (
        <>
          {/* Valuation Explain Panel */}
          <ValuationExplainPanel parcel={feature as unknown as Record<string, unknown>} />

          {/* Estimated Value & Rental Analysis */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <EstimatedValuePanel
              valuation={valuationResult as unknown as React.ComponentProps<typeof EstimatedValuePanel>['valuation']}
            />
            {rentalEstimate && <RentalEstimatePanel estimate={rentalEstimate} />}
          </div>
        </>
      ) : (
        <EmptyState
          title="Insufficient Verified Market Data"
          description={
            ratesCategory === 'agricultural'
              ? 'No verified municipal roll value is attached to this agricultural parcel. Confirm the local municipality tariff schedule and agricultural valuation roll before quoting rates.'
              : 'No verified municipal roll value or calibrated AVM figure is attached to this parcel yet. Run the standalone CoCT FY2026/27 Rates Calculator to model a custom valuation.'
          }
          action={
            onOpenRatesCalculator && ratesCategory !== 'agricultural'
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
        <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-2 shadow-xs">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            Valuation History & Trends
          </h4>
          <ValuationTrendChart data={memoizedValuationTrends} />
        </div>
      )}

      {/* Transaction Timeline & Anomalies */}
      {memoizedTransactionHistory && memoizedTransactionHistory.length > 0 && (
        <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-3 shadow-xs">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            Transaction History
          </h4>
          <TransactionTimeline transactions={memoizedTransactionHistory} />
          {anomalyResult && <TransactionAnomalyPanel anomaly={anomalyResult} />}
        </div>
      )}

      {/* Market Segments & Price Forecast */}
      {hasVerifiedValuation && marketSegment && <MarketSegmentsPanel segmentation={marketSegment} />}
      {hasVerifiedValuation && priceForecast && <ForecastPanel forecast={priceForecast} />}

      {/* Comparable Sales CMA Filter Toolbar & Live Cadastre Results */}
      <div
        className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-3 shadow-xs"
        data-testid="cma-studio-card"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
            Comparable Sales (CMA Studio)
          </h4>
          <div className="flex items-center gap-2">
            <span className="text-[10px] tabular-nums font-mono text-primary-700 dark:text-primary-300 bg-primary-500/10 border border-primary-500/20 px-2 py-0.5 rounded-full font-semibold">
              {compSummary.comparableCount} {compSummary.comparableCount === 1 ? 'match' : 'matches'}
            </span>
            <span className="text-[10px] tabular-nums font-mono text-surface-500 font-semibold">
              Radius: {compRadiusKm} km
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
          <div className="sm:col-span-2 min-w-0">
            <label htmlFor="cma-radius-km" className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1">Radius (km)</label>
            <select
              id="cma-radius-km"
              value={compRadiusKm}
              onChange={(e) => setCompRadiusKm(Number(e.target.value))}
              className="w-full min-w-0 text-xs tabular-nums font-mono bg-muted border border-border-control rounded-lg px-2.5 py-1.5 min-h-[44px] text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value={0.5}>0.5 km</option>
              <option value={1.0}>1.0 km</option>
              <option value={2.0}>2.0 km</option>
              <option value={5.0}>5.0 km</option>
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="cma-zoning-match" className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1">Zoning Match</label>
            <select
              id="cma-zoning-match"
              value={compZoningMatchOnly ? 'exact' : 'any'}
              onChange={(e) => setCompZoningMatchOnly(e.target.value === 'exact')}
              className="w-full min-w-0 text-xs font-sans bg-muted border border-border-control rounded-lg px-2.5 py-1.5 min-h-[44px] text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value="any">Any Zoning</option>
              <option value="exact">Exact Zoning</option>
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="cma-date-window" className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-1">Window</label>
            <select
              id="cma-date-window"
              value={compDateWindowMonths}
              onChange={(e) => setCompDateWindowMonths(Number(e.target.value))}
              disabled={!hasVerifiedTransferDates}
              title={
                hasVerifiedTransferDates
                  ? 'Filter comparables by Deeds Office transfer recency'
                  : 'Date window disabled: verified Deeds Office transfer dates are not yet available for cadastre comparables'
              }
              aria-describedby={!hasVerifiedTransferDates ? 'cma-date-window-hint' : undefined}
              className={cn(
                'w-full min-w-0 text-xs tabular-nums font-mono bg-muted border border-border-control rounded-lg px-2.5 py-1.5 min-h-[44px] text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                hasVerifiedTransferDates ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
              )}
            >
              <option value={12}>12 Months</option>
              <option value={24}>24 Months</option>
              <option value={36}>36 Months</option>
            </select>
          </div>
        </div>

        {!hasVerifiedTransferDates && (
          <p id="cma-date-window-hint" className="text-[10px] text-fg-secondary">
            Date window is disabled until verified Deeds Office transfer dates are available.
          </p>
        )}

        {/* CMA Summary Metrics */}
        {hasValidComparableCoords && (
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="rounded-lg bg-muted/80 border border-border-default/80 p-2.5 min-w-0">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Comparables</span>
              <span className="tabular-nums font-mono text-sm font-bold text-fg-primary">
                {compSummary.comparableCount}
              </span>
            </div>
            <div className="rounded-lg bg-muted/80 border border-border-default/80 p-2.5 min-w-0">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Median ZAR/m²</span>
              <span className="tabular-nums font-mono text-sm font-bold text-primary-700 dark:text-primary-300 whitespace-nowrap">
                {compSummary.medianPricePerSqm != null ? `R ${compSummary.medianPricePerSqm.toLocaleString()}` : '—'}
              </span>
            </div>
            <div className="rounded-lg bg-muted/80 border border-border-default/80 p-2.5 min-w-0">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">Roll Variance</span>
              <span
                className={cn(
                  'tabular-nums font-mono text-sm font-bold whitespace-nowrap',
                  compSummary.municipalValuationVariancePct == null
                    ? 'text-surface-500'
                    : compSummary.municipalValuationVariancePct >= 0
                      ? 'text-state-success'
                      : 'text-state-warning'
                )}
              >
                {compSummary.municipalValuationVariancePct != null
                  ? `${compSummary.municipalValuationVariancePct >= 0 ? '+' : ''}${compSummary.municipalValuationVariancePct}%`
                  : '—'}
              </span>
            </div>
          </div>
        )}

        {/* Ranked Comparable Parcels List */}
        {!hasValidComparableCoords ? (
          <div className="rounded-lg bg-muted/60 border border-border-default p-3 text-xs text-fg-secondary flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>Valid parcel coordinates are required to locate nearby cadastre comparables.</span>
          </div>
        ) : comparables.length === 0 ? (
          <div className="rounded-lg bg-muted/60 border border-border-default p-4 text-center space-y-2">
            <AlertCircle className="h-4 w-4 text-state-warning mx-auto" aria-hidden="true" />
            <p className="text-xs font-medium text-fg-secondary">
              {isLoadingComparables || isHydratingRemoteComparables
                ? 'Searching nearby cadastre parcels...'
                : 'No comparable parcels matched the current radius and zoning filters.'}
            </p>
            {!isLoadingComparables && (
              <button
                type="button"
                onClick={handleWidenFilters}
                className="inline-flex items-center justify-center min-h-[44px] px-3 py-1.5 rounded-lg border border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Widen filters ({compRadiusKm < 2.0 ? '2.0 km' : '5.0 km'}, Any Zoning)
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1" role="list" aria-label="Ranked comparable parcels">
            {comparables.map((comp) => (
              <div key={comp.id} role="listitem">
              <button
                type="button"
                onClick={() => handleSelectComparable(comp)}
                aria-label={`Focus map on ERF ${comp.erfNumber} (${comp.displayLabel})`}
                className="w-full min-h-[44px] p-3 rounded-lg bg-muted/90 border border-border-default/80 hover:border-primary-500/50 hover:bg-muted text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-fg-primary truncate">
                        ERF {comp.erfNumber}
                      </span>
                      <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-muted text-fg-secondary">
                        {comp.zoningCode || comp.zoning}
                      </span>
                      <span className="text-[10px] font-mono text-primary-700 dark:text-primary-300 font-semibold">
                        {comp.score}% match
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary truncate mt-0.5">
                      {comp.displayLabel}
                    </p>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="flex items-center justify-end gap-1">
                      <span className="tabular-nums font-mono text-xs font-bold text-fg-primary whitespace-nowrap">
                        {formatZar(comp.valuationZar)}
                      </span>
                      <ConfidenceBadge
                        tier={comp.valuationProvenance.tier}
                        source={comp.valuationProvenance.source}
                        size="sm"
                      />
                    </div>
                    <div className="text-[10px] tabular-nums font-mono text-surface-500">
                      {comp.pricePerSqm != null ? `R ${comp.pricePerSqm.toLocaleString()}/m²` : 'Rate/m² unavailable'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-border-default/60 text-[10px] text-fg-secondary">
                  <div className="flex items-center gap-2.5 flex-wrap tabular-nums font-mono">
                    <span className="inline-flex items-center gap-0.5">
                      <MapPin className="h-3 w-3 text-primary-500" aria-hidden="true" />
                      {comp.distanceMeter >= 1000
                        ? `${(comp.distanceMeter / 1000).toFixed(2)} km`
                        : `${comp.distanceMeter} m`}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Building2 className="h-3 w-3" aria-hidden="true" />
                      {comp.areaSqm != null ? `${comp.areaSqm.toLocaleString()} m²` : 'Area N/A'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span>Deeds Sale:</span>
                      <ConfidenceBadge
                        tier={comp.deedsProvenance.tier}
                        source={comp.deedsProvenance.source}
                        size="sm"
                      />
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-0.5 text-primary-600 dark:text-primary-400 font-semibold">
                    Fly to
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </div>
              </button>
              </div>
            ))}
          </div>
        )}

        {isHydratingRemoteComparables && (
          <p className="text-[10px] font-mono text-fg-secondary">
            Hydrating additional CoCT spatial neighbors...
          </p>
        )}
      </div>

      {/* SARS Section 13quat UDZ Tax Depreciation Studio */}
      {udzEligibility && (
        <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              SARS Section 13quat UDZ Tax Studio
            </h4>
          </div>
          <UdzTaxSimulatorStudio
            feature={feature}
            coord={
              feature?.center
                ? (Array.isArray(feature.center)
                    ? [feature.center[0], feature.center[1]]
                    : [feature.center.lng, feature.center.lat])
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
};
