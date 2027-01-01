/**
 * ============================================================
 * FILE: src/components/agent/cards/SiteAssemblyCard.tsx
 * PURPOSE:
 *   Structured underwriting summary card rendered inside
 *   UnifiedIntelligenceRail when the site_assembly_evaluate tool returns a
 *   SiteAssemblyEvaluateOutput payload.
 *
 * RESPONSIBILITIES:
 *   - Display assembled parcel count, combined area (m²), and perimeter (m)
 *   - Highlight As-Is vs Proposed bulk lift deltas (GLA, GDV, units, parking)
 *   - Render an accessible As-Is vs Proposed comparison table
 *   - Display indicative DMS 2015 bulk modeling disclaimer using semantic tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'site_assembly_evaluate'.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyCard (React.FC<SiteAssemblyCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge
 *   - @/lib/utils (cn), @/utils/formatters (formatNumberZa, formatSignedZar, formatZar)
 *   - @/agent-core/tools/siteAssemblyEvaluate (SiteAssemblyEvaluateOutput)
 *
 * DATA FLOW:
 *   Input: SiteAssemblyEvaluateOutput
 *   Output: Accessible semantic-token site assembly bulk lift card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for typed underwriting cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Keep all copy >= 11px and ensure accessible table headers with scope="col".
 * ============================================================
 */

import React from 'react';
import { Layers, TrendingUp, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { formatNumberZa, formatSignedZar, formatZar } from '@/utils/formatters';
import type { SiteAssemblyEvaluateOutput } from '@/agent-core/tools/siteAssemblyEvaluate';

export interface SiteAssemblyCardProps {
  payload: SiteAssemblyEvaluateOutput;
  className?: string;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

function formatSignedInt(value: number, suffix = ''): string {
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${formatNumberZa(rounded)}${suffix}`;
}

export const SiteAssemblyCard: React.FC<SiteAssemblyCardProps> = ({
  payload,
  className,
}) => {
  const {
    parcelCount,
    combinedAreaSqm,
    combinedPerimeterMeters,
    asIsScenario,
    proposedScenario,
    comparison,
  } = payload;

  return (
    <section
      aria-label="Site Assembly and Bulk Lift Summary"
      data-testid="site-assembly-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Layers className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Site Assembly &amp; Bulk Lift
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {parcelCount} parcel{parcelCount === 1 ? '' : 's'} ·{' '}
              {formatNumberZa(Math.round(combinedAreaSqm))} m² ·{' '}
              {formatNumberZa(Math.round(combinedPerimeterMeters))} m perimeter
            </p>
          </div>
        </div>

        <Badge
          variant="outline"
          className="text-[11px] border-primary-tint bg-primary-tint text-fg-primary-tint font-semibold"
        >
          {asIsScenario.zoningCode} → {proposedScenario.zoningCode}
        </Badge>
      </div>

      {/* Primary Lift KPIs */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-primary-tint bg-primary-tint p-2.5">
          <p className="text-[11px] font-medium text-fg-secondary flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-fg-primary-tint shrink-0" aria-hidden="true" />
            <span>Permissible GLA Lift</span>
          </p>
          <p
            data-testid="site-assembly-gla-delta"
            className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
          >
            {formatSignedInt(comparison.glaDeltaSqm, ' m²')}
          </p>
          <p className="text-[11px] text-fg-secondary mt-0.5 font-mono">
            {comparison.glaPercentageLift >= 0 ? '+' : ''}
            {comparison.glaPercentageLift}% vs As-Is
          </p>
        </div>

        <div className="rounded-lg border border-border-default bg-muted p-2.5">
          <p className="text-[11px] font-medium text-fg-secondary">
            Indicative GDV Lift
          </p>
          <p
            data-testid="site-assembly-gdv-delta"
            className="text-sm font-bold text-fg-primary mt-0.5 font-mono"
          >
            {formatSignedZar(comparison.gdvDeltaZar)}
          </p>
          <p className="text-[11px] text-fg-secondary mt-0.5 font-mono">
            Units: {formatSignedInt(comparison.unitsDelta)} · Bays:{' '}
            {formatSignedInt(comparison.parkingDeltaBays)}
          </p>
        </div>
      </div>

      {/* As-Is vs Proposed Bulk Table */}
      <div className="overflow-x-auto rounded-lg border border-border-default bg-canvas">
        <table
          aria-label="As-Is versus Proposed bulk envelope comparison"
          className="w-full border-collapse text-[11px]"
        >
          <thead>
            <tr className="border-b border-border-default bg-muted text-fg-secondary">
              <th scope="col" className="text-left font-semibold px-2.5 py-1.5">
                Metric
              </th>
              <th scope="col" className="text-right font-semibold px-2.5 py-1.5">
                As-Is ({asIsScenario.zoningCode})
              </th>
              <th scope="col" className="text-right font-semibold px-2.5 py-1.5">
                Proposed ({proposedScenario.zoningCode})
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            <tr>
              <th scope="row" className="text-left font-medium text-fg-secondary px-2.5 py-1.5">
                Floor Factor (FAR)
              </th>
              <td className="text-right font-mono px-2.5 py-1.5">{asIsScenario.far}</td>
              <td className="text-right font-mono font-semibold px-2.5 py-1.5">
                {proposedScenario.far}
              </td>
            </tr>
            <tr>
              <th scope="row" className="text-left font-medium text-fg-secondary px-2.5 py-1.5">
                Max Height
              </th>
              <td className="text-right font-mono px-2.5 py-1.5">
                {asIsScenario.maxHeightMeters} m
              </td>
              <td className="text-right font-mono font-semibold px-2.5 py-1.5">
                {proposedScenario.maxHeightMeters} m
              </td>
            </tr>
            <tr>
              <th scope="row" className="text-left font-medium text-fg-secondary px-2.5 py-1.5">
                Permissible GLA
              </th>
              <td className="text-right font-mono px-2.5 py-1.5">
                {formatNumberZa(Math.round(asIsScenario.permissibleGlaSqm))} m²
              </td>
              <td className="text-right font-mono font-semibold px-2.5 py-1.5">
                {formatNumberZa(Math.round(proposedScenario.permissibleGlaSqm))} m²
              </td>
            </tr>
            <tr>
              <th scope="row" className="text-left font-medium text-fg-secondary px-2.5 py-1.5">
                Est. Units
              </th>
              <td className="text-right font-mono px-2.5 py-1.5">
                {formatNumberZa(asIsScenario.estimatedResidentialUnits)}
              </td>
              <td className="text-right font-mono font-semibold px-2.5 py-1.5">
                {formatNumberZa(proposedScenario.estimatedResidentialUnits)}
              </td>
            </tr>
            <tr>
              <th scope="row" className="text-left font-medium text-fg-secondary px-2.5 py-1.5">
                Est. GDV
              </th>
              <td className="text-right font-mono px-2.5 py-1.5">
                {formatZar(Math.round(asIsScenario.estimatedGdvZar), WHOLE_ZAR_OPTIONS)}
              </td>
              <td className="text-right font-mono font-semibold px-2.5 py-1.5">
                {formatZar(Math.round(proposedScenario.estimatedGdvZar), WHOLE_ZAR_OPTIONS)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Statutory Disclaimer */}
      <div className="pt-2 border-t border-border-default flex items-start gap-1.5 text-[11px] text-fg-secondary leading-relaxed">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          Indicative City of Cape Town DMS 2015 bulk envelope model. Rezoning, consolidation, and departure rights require formal Municipal Planning By-Law approval.
        </p>
      </div>
    </section>
  );
};
