/**
 * ============================================================
 * FILE: src/components/agent/MunicipalRatesCard.tsx
 * PURPOSE:
 *   Structured City of Cape Town (CoCT) municipal rates summary card
 *   rendered inside UnifiedIntelligenceRail and GisAgentPanel when the
 *   coct_municipal_rates tool returns a CoctMunicipalRatesPayload.
 *
 * RESPONSIBILITIES:
 *   - Render FY2026/27 post-SAPOA monthly and annual property rates
 *   - Render FY2025 vs FY2026/27 comparison totals and exact ZAR deltas
 *   - Surface residential rebateCapExceeded (> R 8,000,000) badge
 *   - Surface checkValuationSanityZar() warnings (millions shorthand / low ZAR)
 *   - Surface utilitiesStatus (including PENDING_PRIMARY_ANNEXURE6_PDF notice)
 *   - Render prompt-for-market-value state when parcel lookup lacks valuation
 *   - Display all statutory disclaimers using semantic Tailwind v4 tokens only
 *
 * ARCHITECTURE ROLE:
 *   Shared agent presentation card consumed by UnifiedIntelligenceRail.tsx
 *   (from SSE step_complete JSON payloads) and GisAgentPanel.tsx (from
 *   structured GisReport.ratesData).
 *
 * KEY ELEMENTS:
 *   - MunicipalRatesCard (React.FC<MunicipalRatesCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn)
 *   - @/agent-core/tools/coctMunicipalRates (CoctMunicipalRatesPayload)
 *
 * DATA FLOW:
 *   Input: CoctMunicipalRatesPayload
 *   Output: Accessible semantic-token summary card
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for chained parcel-to-rates workflow.
 *   - 2026-12-30: Migrated legacy surface-* classes to semantic theme tokens
 *     (bg-elevated, bg-canvas, bg-muted, text-fg-primary, text-fg-secondary,
 *     border-border-default) to stay within the ui:tokens legacy ceiling.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css (bg-canvas/elevated/muted,
 *     text-fg-primary/secondary, border-border-default, primary-*, state-*,
 *     focus-ring). Never raw hex, white/black/slate/zinc/indigo, or surface-950.
 *   - Keep all copy >= 11px and free of internal governance markers.
 * ============================================================
 */

import React from 'react';
import {
  Calculator,
  AlertTriangle,
  Info,
  TrendingUp,
  TrendingDown,
  FileWarning,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import type { CoctMunicipalRatesPayload } from '@/agent-core/tools/coctMunicipalRates';

export interface MunicipalRatesCardProps {
  payload: CoctMunicipalRatesPayload;
  className?: string;
}

function formatZarWhole(amount: number): string {
  const abs = Math.abs(Math.round(amount)).toLocaleString('en-US');
  return amount < 0 ? `-R ${abs}` : `R ${abs}`;
}

function formatSignedZar(delta: number): string {
  const rounded = Math.round(delta);
  const abs = Math.abs(rounded).toLocaleString('en-US');
  if (rounded > 0) return `+R ${abs}`;
  if (rounded < 0) return `-R ${abs}`;
  return 'R 0';
}

function formatCategoryLabel(category: CoctMunicipalRatesPayload['category']): string {
  if (category === 'industrial') return 'Industrial';
  if (category === 'commercial') return 'Commercial';
  return 'Residential';
}

export const MunicipalRatesCard: React.FC<MunicipalRatesCardProps> = ({
  payload,
  className,
}) => {
  const {
    status,
    marketValueZar,
    category,
    categorySource,
    zoningCode,
    fy2025,
    fy2026PostSapoa,
    monthlyDeltaZar,
    annualDeltaZar,
    rebateCapExceeded,
    sanityCheck,
    utilitiesStatus,
    disclaimers,
    promptForMarketValue,
  } = payload;

  return (
    <section
      aria-label="City of Cape Town Municipal Rates Estimate"
      data-testid="municipal-rates-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Calculator className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              CoCT Municipal Rates Summary
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {marketValueZar !== null
                ? `Market Value: ${formatZarWhole(marketValueZar)}`
                : 'Market Value Required'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px]">
            {formatCategoryLabel(category)}
          </Badge>
          {zoningCode && (
            <Badge variant="outline" className="text-[11px] border-primary-tint bg-primary-tint text-fg-primary-tint">
              {zoningCode}
              {categorySource === 'zoning_inferred' ? ' (inferred)' : ''}
            </Badge>
          )}
          {rebateCapExceeded && (
            <Badge
              variant="outline"
              data-testid="rebate-cap-exceeded-badge"
              className="text-[11px] bg-state-warning-bg border-state-warning-border text-state-warning font-semibold"
            >
              Rebate Cap Exceeded (&gt; R 8,000,000)
            </Badge>
          )}
        </div>
      </div>

      {/* Missing Market Value Prompt */}
      {status === 'needs_market_value' && (
        <InlineAlert
          variant="info"
          title="Market Value Needed"
          data-testid="rates-needs-valuation-alert"
        >
          <p className="text-[11px] leading-relaxed">
            {promptForMarketValue ??
              'Please provide a ZAR market value to compute estimated municipal rates. The City of Cape Town Property FeatureServer does not publish statutory valuation figures.'}
          </p>
        </InlineAlert>
      )}

      {/* Valuation Sanity Warning */}
      {sanityCheck?.suspicious && (
        <InlineAlert
          variant="warning"
          title="Valuation Sanity Warning"
          data-testid="valuation-sanity-warning"
        >
          <p className="text-[11px] leading-relaxed">
            {sanityCheck.reason === 'MILLIONS_SHORTHAND' && sanityCheck.suggestedZar !== null
              ? `The entered valuation (${marketValueZar !== null ? formatZarWhole(marketValueZar) : '—'}) looks like millions shorthand. Did you mean ${formatZarWhole(sanityCheck.suggestedZar)}?`
              : 'The entered ZAR valuation is unusually low for Cape Town property rates. Please double-check the market value.'}
          </p>
        </InlineAlert>
      )}

      {/* Calculated Rates Grid */}
      {status === 'calculated' && fy2026PostSapoa && (
        <div className="space-y-2.5">
          {/* FY2026/27 Post-SAPOA Primary Figures */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-primary-tint bg-primary-tint p-2.5">
              <p className="text-[11px] font-medium text-fg-secondary">
                FY2026/27 Monthly Rates
              </p>
              <p
                data-testid="fy2026-monthly-rates"
                className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
              >
                {formatZarWhole(fy2026PostSapoa.monthlyRatesZar)}
              </p>
              <p className="text-[11px] text-fg-secondary mt-0.5">
                Post-SAPOA (0% VAT)
              </p>
            </div>
            <div className="rounded-lg border border-border-default bg-muted p-2.5">
              <p className="text-[11px] font-medium text-fg-secondary">
                FY2026/27 Annual Rates
              </p>
              <p
                data-testid="fy2026-annual-rates"
                className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
              >
                {formatZarWhole(fy2026PostSapoa.annualRatesZar)}
              </p>
              <p className="text-[11px] text-fg-secondary mt-0.5">
                Exempt: {formatZarWhole(fy2026PostSapoa.exemptValueZar)}
              </p>
            </div>
          </div>

          {/* FY2025 vs FY2026/27 Comparison & Delta */}
          {fy2025 && monthlyDeltaZar !== null && annualDeltaZar !== null && (
            <div
              data-testid="fy2025-comparison-block"
              className="rounded-lg border border-border-default bg-muted p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-fg-primary">
                  FY2025 vs FY2026/27 Post-SAPOA Impact
                </span>
                <span
                  data-testid="monthly-delta-badge"
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold font-mono',
                    monthlyDeltaZar > 0
                      ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                      : 'bg-state-success-bg text-state-success border border-state-success-border'
                  )}
                >
                  {monthlyDeltaZar > 0 ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  {formatSignedZar(monthlyDeltaZar)}/mo
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                  <dt className="text-fg-secondary">FY2025 Monthly</dt>
                  <dd className="font-mono font-semibold text-fg-primary">
                    {formatZarWhole(fy2025.monthlyRatesZar)}
                  </dd>
                </div>
                <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                  <dt className="text-fg-secondary">FY2025 Annual</dt>
                  <dd className="font-mono font-semibold text-fg-primary">
                    {formatZarWhole(fy2025.annualRatesZar)}
                  </dd>
                </div>
                <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                  <dt className="text-fg-secondary">Monthly Delta</dt>
                  <dd
                    data-testid="monthly-delta-value"
                    className="font-mono font-semibold text-fg-primary"
                  >
                    {formatSignedZar(monthlyDeltaZar)}
                  </dd>
                </div>
                <div className="rounded bg-canvas px-2 py-1.5 border border-border-default">
                  <dt className="text-fg-secondary">Annual Delta</dt>
                  <dd
                    data-testid="annual-delta-value"
                    className="font-mono font-semibold text-fg-primary"
                  >
                    {formatSignedZar(annualDeltaZar)}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      )}

      {/* Utilities Status Notice */}
      {utilitiesStatus === 'PENDING_PRIMARY_ANNEXURE6_PDF' ? (
        <div
          data-testid="annexure6-pending-notice"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 flex items-start gap-2"
        >
          <FileWarning
            className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-state-warning">
                Fixed Utilities Excluded
              </span>
              <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-canvas border border-state-warning-border text-state-warning">
                PENDING_PRIMARY_ANNEXURE6_PDF
              </code>
            </div>
            <p className="text-[11px] text-fg-primary leading-relaxed">
              Fixed water, sanitation, and refuse availability charges await primary City of Cape Town FY2026/27 Annexure 6 tariff PDF verification and are excluded from numeric totals.
            </p>
          </div>
        </div>
      ) : utilitiesStatus === 'EXCLUDED' ? (
        <div className="rounded-lg border border-border-default bg-muted px-2.5 py-2 flex items-center gap-2 text-[11px] text-fg-secondary">
          <Info className="w-3.5 h-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
          <span>Fixed utility availability charges excluded (property rates only).</span>
        </div>
      ) : null}

      {/* Statutory Disclaimers */}
      {disclaimers.length > 0 && (
        <div className="pt-2 border-t border-border-default space-y-1">
          <p className="text-[11px] font-semibold text-fg-primary flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
            <span>Statutory Disclaimers</span>
          </p>
          <ul
            data-testid="rates-disclaimers"
            className="space-y-1 pl-4 list-disc text-[11px] text-fg-secondary leading-relaxed"
          >
            {disclaimers.map((disclaimer, idx) => (
              <li key={idx}>{disclaimer}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
