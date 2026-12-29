/**
 * ============================================================
 * FILE: src/components/valuation/TariffRegimeComparisonPanel.tsx
 * PURPOSE:
 *   Collapsible tariff regime comparison panel contrasting active
 *   City of Cape Town FY2026/27 post-SAPOA rates (effective 1 July 2026)
 *   against legacy FY2025 roll tariffs (historical reference only), plus
 *   fail-closed agricultural verification banner when Form C Agricultural
 *   is active.
 *
 * RESPONSIBILITIES:
 *   - Render an explicit fail-closed pending-verification banner when
 *     isAgriculturalGated is true (never displaying fabricated rates)
 *   - Provide a collapsible historical FY2025 comparison drawer/accordion
 *     that clearly labels FY2026/27 as active and FY2025 as historical
 *     reference only
 *   - Display rate factor, statutory exemption, monthly/annual roll rates,
 *     and regime delta without overriding primary savings totals
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation UI component consumed by ValuationAppealsPage and
 *   ValuationAppealStudioDrawer.
 *
 * KEY ELEMENTS:
 *   - TariffRegimeComparisonPanel
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/types/valuationAppeal (TariffRegimeComparison)
 *
 * DATA FLOW:
 *   Input: currentComparison, proposedComparison, density
 *   Output: Accessible collapsible comparison UI or agricultural gate banner
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for GV2025 dual-year tariff comparator workflow.
 *
 * AI AGENT NOTES:
 *   - Never use surface-950, raw hex colors, or section-symbol governance markers.
 * ============================================================
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Scale } from 'lucide-react';
import type { TariffRegimeComparison } from '@/types/valuationAppeal';

interface TariffRegimeComparisonPanelProps {
  currentComparison: TariffRegimeComparison | null | undefined;
  proposedComparison?: TariffRegimeComparison | null;
  isAgriculturalGated?: boolean;
  agriculturalGateNotice?: string | null;
  density?: 'standard' | 'compact';
  defaultExpanded?: boolean;
}

function formatZarWhole(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return 'Pending verification';
  }
  return `R ${Math.round(amount).toLocaleString('en-ZA')}`;
}

function formatDeltaZar(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return 'N/A';
  }
  const rounded = Math.round(delta);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}R ${Math.abs(rounded).toLocaleString('en-ZA')}`;
}

export const TariffRegimeComparisonPanel: React.FC<TariffRegimeComparisonPanelProps> = ({
  currentComparison,
  proposedComparison,
  isAgriculturalGated = false,
  agriculturalGateNotice,
  density = 'standard',
  defaultExpanded = false,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const contentId = useId();

  const gated = isAgriculturalGated || Boolean(currentComparison?.isAgriculturalGated);
  const gateNotice =
    agriculturalGateNotice ||
    currentComparison?.agriculturalGateNotice ||
    'Agricultural rating category is gated pending official City of Cape Town FY2026/27 tariff verification. No agricultural rate factor or savings figure is computed.';

  const isCompact = density === 'compact';

  if (gated) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-xl border border-state-warning-border bg-state-warning-bg text-state-warning ${
          isCompact ? 'p-3 text-[11px]' : 'p-4 text-xs'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-bold text-fg-primary">
              Agricultural Form C Tariff Calculation Pending Verification
            </p>
            <p className="leading-relaxed text-fg-secondary">{gateNotice}</p>
            <p className="text-[11px] text-fg-secondary">
              Primary and historical rates are intentionally withheld (zero fabricated factors) until official agricultural tariff confirmation is loaded.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!currentComparison) return null;

  const activeProposedMonthly = proposedComparison?.activeMonthlyRatesZar ?? null;
  const historicalProposedMonthly = proposedComparison?.historicalMonthlyRatesZar ?? null;
  const activeMonthlySavings =
    currentComparison.activeMonthlyRatesZar !== null && activeProposedMonthly !== null
      ? Math.max(0, currentComparison.activeMonthlyRatesZar - activeProposedMonthly)
      : null;
  const historicalMonthlySavings =
    currentComparison.historicalMonthlyRatesZar !== null && historicalProposedMonthly !== null
      ? Math.max(0, currentComparison.historicalMonthlyRatesZar - historicalProposedMonthly)
      : null;

  return (
    <div
      className={`rounded-xl border border-border-default bg-surface-100/60 ${
        isCompact ? 'text-[11px]' : 'text-xs'
      }`}
    >
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={contentId}
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 text-left font-semibold text-fg-primary transition-colors hover:bg-surface-200/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xl min-h-[36px] ${
          isCompact ? 'px-3 py-2' : 'px-4 py-2.5'
        }`}
      >
        <span className="flex items-center gap-2">
          <Scale className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <span>Compare FY2026/27 Active vs. Legacy FY2025 Reference</span>
        </span>
        <span className="flex items-center gap-1.5 text-[10px] font-medium text-fg-secondary">
          <span>{isExpanded ? 'Hide reference' : 'Inspect delta'}</span>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {isExpanded && (
        <div
          id={contentId}
          className={`border-t border-border-default space-y-3 ${
            isCompact ? 'p-3' : 'p-4'
          }`}
        >
          <div className={`grid gap-2.5 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
            {/* Active FY2026/27 Post-SAPOA Column */}
            <div className="rounded-lg border border-primary-500/30 bg-primary-500/5 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-primary-700 dark:text-primary-300">
                  FY2026/27 Post-SAPOA
                </span>
                <span className="rounded-full bg-primary-500/15 px-2 py-0.5 text-[10px] font-bold text-primary-700 dark:text-primary-300">
                  ACTIVE BILLING
                </span>
              </div>
              <p className="text-[10px] text-fg-secondary">
                Effective {currentComparison.activeEffectiveDate} · Uniform post-SAPOA tariff
              </p>
              <div className="space-y-1 pt-1">
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Rate Factor:</span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {currentComparison.activeRateFactor?.toFixed(6) ?? 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Statutory Exemption:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZarWhole(currentComparison.activeExemptValueZar)}
                    {currentComparison.rebateCapExceeded ? ' (Cap exceeded)' : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Roll Monthly Rates:</span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {formatZarWhole(currentComparison.activeMonthlyRatesZar)} / mo
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Roll Annual Rates:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZarWhole(currentComparison.activeAnnualRatesZar)} / yr
                  </span>
                </div>
                {activeMonthlySavings !== null && (
                  <div className="flex justify-between border-t border-primary-500/20 pt-1 font-semibold text-primary-700 dark:text-primary-300">
                    <span>Active Monthly Relief:</span>
                    <span className="font-mono">{formatZarWhole(activeMonthlySavings)} / mo</span>
                  </div>
                )}
              </div>
            </div>

            {/* Historical FY2025 Reference Column */}
            <div className="rounded-lg border border-border-default bg-surface-50 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-fg-primary">FY2025 Legacy Roll</span>
                <span className="rounded-full bg-surface-200 px-2 py-0.5 text-[10px] font-bold text-fg-secondary">
                  HISTORICAL REFERENCE ONLY
                </span>
              </div>
              <p className="text-[10px] text-fg-secondary">
                Effective {currentComparison.historicalEffectiveDate} · Not active billing
              </p>
              <div className="space-y-1 pt-1">
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Legacy Factor:</span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {currentComparison.historicalRateFactor?.toFixed(4) ?? 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Legacy Exemption:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZarWhole(currentComparison.historicalExemptValueZar)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Reference Monthly:</span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {formatZarWhole(currentComparison.historicalMonthlyRatesZar)} / mo
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-secondary">Reference Annual:</span>
                  <span className="font-mono text-fg-primary">
                    {formatZarWhole(currentComparison.historicalAnnualRatesZar)} / yr
                  </span>
                </div>
                {historicalMonthlySavings !== null && (
                  <div className="flex justify-between border-t border-border-default pt-1 text-fg-secondary">
                    <span>Legacy Reference Relief:</span>
                    <span className="font-mono">{formatZarWhole(historicalMonthlySavings)} / mo</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Regime Shift Delta Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-surface-50 px-3 py-2 text-[11px]">
            <span className="font-medium text-fg-secondary">
              Tariff Regime Shift (FY2026/27 Active vs. FY2025 Reference):
            </span>
            <span className="font-mono font-semibold text-fg-primary">
              {formatDeltaZar(currentComparison.monthlyDeltaZar)} / mo ({formatDeltaZar(currentComparison.annualDeltaZar)} / yr)
            </span>
          </div>

          <p className="text-[10px] leading-relaxed text-fg-secondary">
            Historical FY2025 figures are shown strictly for roll-to-roll comparison and never override active FY2026/27 post-SAPOA savings totals.
          </p>
        </div>
      )}
    </div>
  );
};
