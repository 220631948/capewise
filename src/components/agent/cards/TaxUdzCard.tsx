/**
 * ============================================================
 * FILE: src/components/agent/cards/TaxUdzCard.tsx
 * PURPOSE:
 *   Structured underwriting summary card rendered inside
 *   UnifiedIntelligenceRail when the tax_udz_simulator tool returns
 *   { amortization, eligibility }.
 *
 * RESPONSIBILITIES:
 *   - Display SARS Section 13quad qualifying capex, tax savings, and NPV
 *   - Display spatial UDZ eligibility status with indicative boundary caveat
 *   - Render an accessible annual accelerated depreciation schedule table
 *   - Surface statutory reference and advisory disclaimer using semantic tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'tax_udz_simulator'.
 *
 * KEY ELEMENTS:
 *   - TaxUdzSimulatorPayload
 *   - TaxUdzCard (React.FC<TaxUdzCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn), @/utils/formatters (formatZar, formatNumberZa)
 *   - @/types/tax (UdzAmortizationResult, UdzEligibilityResult)
 *
 * DATA FLOW:
 *   Input: TaxUdzSimulatorPayload ({ amortization, eligibility })
 *   Output: Accessible semantic-token SARS Section 13quad UDZ summary card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for typed underwriting cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Keep all copy >= 11px and display statutory disclaimer explicitly.
 * ============================================================
 */

import React from 'react';
import { Landmark, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import type { UdzAmortizationResult, UdzEligibilityResult } from '@/types/tax';

export interface TaxUdzSimulatorPayload {
  amortization: UdzAmortizationResult;
  eligibility: UdzEligibilityResult | null;
}

export interface TaxUdzCardProps {
  payload: TaxUdzSimulatorPayload;
  className?: string;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

function formatProjectTypeLabel(
  projectType: UdzAmortizationResult['projectType']
): string {
  if (projectType === 'new_erection') return 'New Erection';
  if (projectType === 'low_cost_residential') return 'Low-Cost Residential';
  return 'Refurbishment';
}

export const TaxUdzCard: React.FC<TaxUdzCardProps> = ({ payload, className }) => {
  const { amortization, eligibility } = payload;

  return (
    <section
      aria-label="SARS Section 13quad UDZ Tax Simulation"
      data-testid="tax-udz-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Landmark className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              SARS Section 13quad UDZ Simulator
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {amortization.annualSchedule.length}-year schedule ·{' '}
              {amortization.marginalTaxRatePercent}% tax rate ·{' '}
              {amortization.discountRatePercent}% discount
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px]">
            {formatProjectTypeLabel(amortization.projectType)}
          </Badge>
          {eligibility ? (
            <Badge
              variant={eligibility.isEligible ? 'success' : 'warning'}
              data-testid="udz-eligibility-badge"
              className="text-[11px]"
            >
              {eligibility.isEligible ? 'Within UDZ' : 'Outside UDZ'}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[11px]">
              No Coordinates
            </Badge>
          )}
        </div>
      </div>

      {/* Spatial Eligibility Block */}
      {eligibility && (
        <InlineAlert
          variant={eligibility.isEligible ? 'success' : 'warning'}
          title={
            eligibility.isEligible
              ? `Indicative Match: ${eligibility.zoneName ?? eligibility.nearestZoneName}`
              : `Outside Demarcated UDZ (${formatNumberZa(Math.round(eligibility.distanceMeters))} m to ${eligibility.nearestZoneName})`
          }
          data-testid="udz-eligibility-alert"
        >
          <p className="text-[11px] leading-relaxed">
            {eligibility.provenanceNote}
          </p>
        </InlineAlert>
      )}

      {/* Key Financial KPIs */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-primary-tint bg-primary-tint p-2.5">
          <p className="text-[11px] font-medium text-fg-secondary">
            Total Tax Cash Savings
          </p>
          <p
            data-testid="udz-total-tax-savings"
            className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
          >
            {formatZar(Math.round(amortization.totalTaxSavingsZar), WHOLE_ZAR_OPTIONS)}
          </p>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            Qualifying: {formatZar(Math.round(amortization.totalQualifyingCapexZar), WHOLE_ZAR_OPTIONS)}
          </p>
        </div>

        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <p className="text-[11px] font-medium text-fg-secondary">
            NPV of Tax Shelter
          </p>
          <p
            data-testid="udz-npv-savings"
            className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
          >
            {formatZar(Math.round(amortization.npvTaxSavingsZar), WHOLE_ZAR_OPTIONS)}
          </p>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            Deemed cost: {amortization.deemedQualifyingPercent}%
          </p>
        </div>
      </div>

      {/* Annual Schedule Table */}
      {amortization.annualSchedule.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border-default bg-canvas">
          <table
            aria-label="Annual SARS Section 13quad UDZ amortization schedule"
            className="w-full border-collapse text-[11px]"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary">
                <th scope="col" className="text-left font-semibold px-2 py-1.5">
                  Year
                </th>
                <th scope="col" className="text-right font-semibold px-2 py-1.5">
                  Rate
                </th>
                <th scope="col" className="text-right font-semibold px-2 py-1.5">
                  Write-Off
                </th>
                <th scope="col" className="text-right font-semibold px-2 py-1.5">
                  Tax Saving
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {amortization.annualSchedule.map((row) => (
                <tr key={row.year}>
                  <th scope="row" className="text-left font-mono font-medium px-2 py-1">
                    Y{row.year}
                  </th>
                  <td className="text-right font-mono text-fg-secondary px-2 py-1">
                    {row.ratePercent}%
                  </td>
                  <td className="text-right font-mono px-2 py-1">
                    {formatZar(Math.round(row.writeOffZar), WHOLE_ZAR_OPTIONS)}
                  </td>
                  <td className="text-right font-mono font-semibold px-2 py-1">
                    {formatZar(Math.round(row.taxSavingsZar), WHOLE_ZAR_OPTIONS)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Statutory Reference & Disclaimer */}
      <div className="pt-2 border-t border-border-default space-y-1 text-[11px] text-fg-secondary leading-relaxed">
        <p className="font-semibold text-fg-primary flex items-center gap-1">
          <AlertTriangle className="w-3.5 h-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
          <span>{amortization.statutoryReference}</span>
        </p>
        <p data-testid="udz-disclaimer">{amortization.disclaimer}</p>
      </div>
    </section>
  );
};
