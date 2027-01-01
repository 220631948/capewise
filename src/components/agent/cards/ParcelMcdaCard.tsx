/**
 * ============================================================
 * FILE: src/components/agent/cards/ParcelMcdaCard.tsx
 * PURPOSE:
 *   Structured underwriting summary card rendered inside
 *   UnifiedIntelligenceRail when the parcel_mcda_compare tool returns a
 *   ParcelMcdaCompareOutput payload.
 *
 * RESPONSIBILITIES:
 *   - Display active MCDA criteria weights (extent, affordability, evidence)
 *   - Render an accessible ranked comparison table across candidate parcels
 *   - Surface missing criteria indicators when candidate metadata is incomplete
 *   - Display statutory disclaimer using semantic Tailwind v4 tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'parcel_mcda_compare'.
 *
 * KEY ELEMENTS:
 *   - ParcelMcdaCard (React.FC<ParcelMcdaCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge
 *   - @/lib/utils (cn)
 *   - @/agent-core/tools/parcelMcdaCompare (ParcelMcdaCompareOutput)
 *
 * DATA FLOW:
 *   Input: ParcelMcdaCompareOutput
 *   Output: Accessible semantic-token MCDA ranking summary card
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
import { Award, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import type { ParcelMcdaCompareOutput } from '@/agent-core/tools/parcelMcdaCompare';

export interface ParcelMcdaCardProps {
  payload: ParcelMcdaCompareOutput;
  className?: string;
}

function formatScore(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return String(Math.round(value));
}

export const ParcelMcdaCard: React.FC<ParcelMcdaCardProps> = ({
  payload,
  className,
}) => {
  const { dossier, scores } = payload;
  const weights = dossier.weights;
  const entriesWithMissing = scores.filter((s) => s.missing.length > 0);

  return (
    <section
      aria-label="Multi-Parcel MCDA Comparison Ranking"
      data-testid="parcel-mcda-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Award className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Parcel MCDA Comparison
            </h3>
            <p className="text-[11px] text-fg-secondary">
              Weights — Extent {weights.extent} · Affordability {weights.affordability} · Evidence {weights.evidence}
            </p>
          </div>
        </div>

        <Badge variant="secondary" className="text-[11px]">
          {scores.length} Candidate{scores.length === 1 ? '' : 's'}
        </Badge>
      </div>

      {/* Ranked Table */}
      <div className="overflow-x-auto rounded-lg border border-border-default bg-canvas">
        <table
          aria-label="Ranked parcel multi-criteria decision analysis scores"
          className="w-full border-collapse text-[11px]"
        >
          <thead>
            <tr className="border-b border-border-default bg-muted text-fg-secondary">
              <th scope="col" className="text-left font-semibold px-2 py-1.5">
                Rank
              </th>
              <th scope="col" className="text-left font-semibold px-2 py-1.5">
                Candidate
              </th>
              <th scope="col" className="text-right font-semibold px-2 py-1.5">
                Ext
              </th>
              <th scope="col" className="text-right font-semibold px-2 py-1.5">
                Aff
              </th>
              <th scope="col" className="text-right font-semibold px-2 py-1.5">
                Evid
              </th>
              <th scope="col" className="text-right font-semibold px-2 py-1.5">
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {scores.map((row) => (
              <tr
                key={row.id}
                className={cn(row.rank === 1 && 'bg-primary-tint')}
              >
                <td className="px-2 py-1.5 font-mono font-semibold text-fg-primary">
                  #{row.rank}
                </td>
                <th scope="row" className="text-left font-medium text-fg-primary px-2 py-1.5">
                  {row.label}
                </th>
                <td className="text-right font-mono text-fg-secondary px-2 py-1.5">
                  {formatScore(row.extent)}
                </td>
                <td className="text-right font-mono text-fg-secondary px-2 py-1.5">
                  {formatScore(row.affordability)}
                </td>
                <td className="text-right font-mono text-fg-secondary px-2 py-1.5">
                  {formatScore(row.evidence)}
                </td>
                <td className="text-right font-mono font-bold text-fg-primary px-2 py-1.5">
                  {row.total !== null ? `${Math.round(row.total)}/100` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Missing Criteria Notice */}
      {entriesWithMissing.length > 0 && (
        <div className="rounded-lg border border-state-warning-border bg-state-warning-bg px-2.5 py-2 text-[11px] text-state-warning">
          <p className="font-semibold">Partial Scoring Inputs</p>
          <p className="text-fg-primary mt-0.5 leading-relaxed">
            {entriesWithMissing
              .map((entry) => `${entry.label} missing ${entry.missing.join(', ')}`)
              .join('; ')}
            .
          </p>
        </div>
      )}

      {/* Statutory Disclaimer */}
      <div className="pt-2 border-t border-border-default flex items-start gap-1.5 text-[11px] text-fg-secondary leading-relaxed">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          {dossier.statutoryDisclaimer ||
            'Indicative statutory comparison derived from City of Cape Town DMS 2015 and supplied candidate metadata. Verify directly before transacting.'}
        </p>
      </div>
    </section>
  );
};
