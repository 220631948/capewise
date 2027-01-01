/**
 * ============================================================
 * FILE: src/components/agent/cards/ValuationEstimateCard.tsx
 * PURPOSE:
 *   Structured underwriting summary card rendered inside
 *   UnifiedIntelligenceRail when the valuation_estimate tool returns a
 *   ValuationEstimateOutput payload.
 *
 * RESPONSIBILITIES:
 *   - Render indicative property valuation estimate, range, method, and confidence
 *   - Surface comparable sales summary (filtered vs total, median ZAR/m², roll variance)
 *   - Render explicit needs_market_value guidance alert when inputs are absent
 *   - Display indicative modeling disclaimer using semantic Tailwind v4 tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'valuation_estimate'.
 *
 * KEY ELEMENTS:
 *   - ValuationEstimateCard (React.FC<ValuationEstimateCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn), @/utils/formatters (formatZar, formatNumberZa)
 *   - @/agent-core/tools/valuationEstimate (ValuationEstimateOutput)
 *
 * DATA FLOW:
 *   Input: ValuationEstimateOutput
 *   Output: Accessible semantic-token underwriting valuation card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for typed underwriting cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Keep all copy >= 11px and clearly state indicative modeling disclaimer.
 * ============================================================
 */

import React from 'react';
import { Scale, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import type { ValuationEstimateOutput } from '@/agent-core/tools/valuationEstimate';

export interface ValuationEstimateCardProps {
  payload: ValuationEstimateOutput;
  className?: string;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

function confidenceBadgeVariant(
  category: 'High' | 'Moderate' | 'Low' | null
): 'success' | 'warning' | 'secondary' {
  if (category === 'High') return 'success';
  if (category === 'Moderate') return 'warning';
  return 'secondary';
}

export const ValuationEstimateCard: React.FC<ValuationEstimateCardProps> = ({
  payload,
  className,
}) => {
  const {
    status,
    parcelAreaSqm,
    zoning,
    valuation,
    comparableAnalysis,
    promptForMarketValue,
  } = payload;

  const primaryEstimate =
    comparableAnalysis.distanceWeightedValuationZar ?? valuation.estimatedValue;
  const confidenceCategory =
    comparableAnalysis.filteredCount > 0
      ? comparableAnalysis.confidenceCategory
      : valuation.confidenceCategory;

  return (
    <section
      aria-label="Indicative Property Valuation Estimate"
      data-testid="valuation-estimate-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Scale className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Indicative Valuation Estimate
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {parcelAreaSqm !== null
                ? `Extent: ${formatNumberZa(Math.round(parcelAreaSqm))} m²`
                : 'Extent: Unspecified'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {zoning && (
            <Badge
              variant="outline"
              className="text-[11px] border-primary-tint bg-primary-tint text-fg-primary-tint"
            >
              {zoning}
            </Badge>
          )}
          {confidenceCategory && status === 'estimated' && (
            <Badge
              variant={confidenceBadgeVariant(confidenceCategory)}
              className="text-[11px]"
            >
              {confidenceCategory} Confidence
            </Badge>
          )}
        </div>
      </div>

      {/* Missing Market Value / Comparables Prompt */}
      {status === 'needs_market_value' && (
        <InlineAlert
          variant="info"
          title="Market Value or Comparables Needed"
          data-testid="valuation-needs-market-value-alert"
        >
          <p className="text-[11px] leading-relaxed">
            {promptForMarketValue ??
              'Please provide a ZAR municipal valuation or comparable sale records to compute an indicative market valuation estimate.'}
          </p>
        </InlineAlert>
      )}

      {/* Estimated Valuation Figures */}
      {status === 'estimated' && primaryEstimate !== null && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-primary-tint bg-primary-tint p-2.5">
              <p className="text-[11px] font-medium text-fg-secondary">
                Indicative Market Value
              </p>
              <p
                data-testid="valuation-primary-estimate"
                className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
              >
                {formatZar(Math.round(primaryEstimate), WHOLE_ZAR_OPTIONS)}
              </p>
              <p className="text-[11px] text-fg-secondary mt-0.5 truncate">
                {valuation.valuationMethod}
              </p>
            </div>

            <div className="rounded-lg border border-border-default bg-muted p-2.5">
              <p className="text-[11px] font-medium text-fg-secondary">
                Comparable Sales
              </p>
              <p className="text-sm font-bold text-fg-primary mt-0.5 font-mono">
                {comparableAnalysis.filteredCount} / {comparableAnalysis.totalAvailable}
              </p>
              <p className="text-[11px] text-fg-secondary mt-0.5">
                {comparableAnalysis.medianPricePerSqm !== null
                  ? `Median ${formatZar(Math.round(comparableAnalysis.medianPricePerSqm), WHOLE_ZAR_OPTIONS)}/m²`
                  : 'No comparable median'}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-2 text-[11px]">
            {comparableAnalysis.valuationRange && (
              <div className="rounded bg-canvas px-2 py-1.5 border border-border-default col-span-2">
                <dt className="text-fg-secondary">Indicative Value Range</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(Math.round(comparableAnalysis.valuationRange.lowZar), WHOLE_ZAR_OPTIONS)}
                  {' – '}
                  {formatZar(Math.round(comparableAnalysis.valuationRange.highZar), WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>
            )}
            {comparableAnalysis.municipalValuationZar !== null && (
              <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                <dt className="text-fg-secondary">Municipal Roll Value</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {formatZar(Math.round(comparableAnalysis.municipalValuationZar), WHOLE_ZAR_OPTIONS)}
                </dd>
              </div>
            )}
            {comparableAnalysis.valuationVariancePercent !== null && (
              <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                <dt className="text-fg-secondary">Variance vs Roll</dt>
                <dd className="font-mono font-semibold text-fg-primary">
                  {comparableAnalysis.valuationVariancePercent > 0 ? '+' : ''}
                  {comparableAnalysis.valuationVariancePercent}%
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}

      {/* Statutory / Advisory Disclaimer */}
      <div className="pt-2 border-t border-border-default flex items-start gap-1.5 text-[11px] text-fg-secondary leading-relaxed">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          Indicative market modeling only, not a formal property valuation certificate. Verify with a registered South African professional valuer before transacting.
        </p>
      </div>
    </section>
  );
};
