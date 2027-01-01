/**
 * ============================================================
 * FILE: src/components/agent/cards/FloodRiskCard.tsx
 * PURPOSE:
 *   Structured due-diligence summary card rendered inside
 *   UnifiedIntelligenceRail when the flood_risk tool returns a
 *   FloodRiskOutput payload.
 *
 * RESPONSIBILITIES:
 *   - Display quad-state flood & coastal hazard verdict and vulnerability index
 *   - Surface degraded UNKNOWN, HAZARD_INTERSECTS, and BUFFER_PROXIMITY alerts
 *   - List intersecting/proximal hazards, statutory citations, and recommendations
 *   - Always display the mandatory statutory notice without false clearance claims
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'flood_risk'.
 *
 * KEY ELEMENTS:
 *   - FloodRiskCard (React.FC<FloodRiskCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn), @/utils/formatters (formatNumberZa)
 *   - @/agent-core/tools/floodRisk (FloodRiskOutput)
 *
 * DATA FLOW:
 *   Input: FloodRiskOutput
 *   Output: Accessible semantic-token flood hazard summary card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for due-diligence cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Never describe a parcel as "clear", "flood-clear", or "climate-safe".
 * ============================================================
 */

import React from 'react';
import { Waves, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import { formatNumberZa } from '@/utils/formatters';
import type { FloodRiskOutput, FloodVerdict } from '@/agent-core/tools/floodRisk';

export interface FloodRiskCardProps {
  payload: FloodRiskOutput;
  className?: string;
}

function verdictBadgeVariant(
  verdict: FloodVerdict
): 'destructive' | 'warning' | 'info' {
  if (verdict === 'HAZARD_INTERSECTS') return 'destructive';
  if (verdict === 'BUFFER_PROXIMITY' || verdict === 'UNKNOWN') return 'warning';
  return 'info';
}

function verdictLabel(verdict: FloodVerdict): string {
  switch (verdict) {
    case 'HAZARD_INTERSECTS':
      return 'Hazard Intersects';
    case 'BUFFER_PROXIMITY':
      return 'Within 100m Buffer';
    case 'NO_MAPPED_INTERSECTION':
      return 'No Mapped Intersection';
    case 'UNKNOWN':
      return 'Evaluation Degraded (Unknown)';
  }
}

export const FloodRiskCard: React.FC<FloodRiskCardProps> = ({
  payload,
  className,
}) => {
  const {
    verdict,
    floodVulnerabilityIndex,
    nearestDistanceMeters,
    allHazards,
    statutoryNotice,
    citations,
    recommendations,
    advisory,
  } = payload;

  return (
    <section
      aria-label="Flood and Coastal Hazard Pre-Screen"
      data-testid="flood-risk-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Waves className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Flood &amp; Coastal Hazard Pre-Screen
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {nearestDistanceMeters >= 0
                ? `Nearest mapped hazard: ${formatNumberZa(Math.round(nearestDistanceMeters))} m`
                : 'Distance unavailable'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={verdictBadgeVariant(verdict)}
            data-testid="flood-verdict-badge"
            className="text-[11px]"
          >
            {verdictLabel(verdict)}
          </Badge>
          <Badge variant="outline" className="text-[11px] font-mono">
            {floodVulnerabilityIndex}
          </Badge>
        </div>
      </div>

      {/* Verdict Alert for Intersecting / Buffer / Degraded UNKNOWN */}
      {verdict === 'HAZARD_INTERSECTS' && (
        <InlineAlert
          variant="error"
          title="Mapped Flood or Coastal Hazard Intersects"
          data-testid="flood-hazard-intersects-alert"
        >
          <p className="text-[11px] leading-relaxed">{advisory}</p>
        </InlineAlert>
      )}
      {verdict === 'BUFFER_PROXIMITY' && (
        <InlineAlert
          variant="warning"
          title="Within 100m Hazard Screening Buffer"
          data-testid="flood-buffer-proximity-alert"
        >
          <p className="text-[11px] leading-relaxed">{advisory}</p>
        </InlineAlert>
      )}
      {verdict === 'UNKNOWN' && (
        <InlineAlert
          variant="warning"
          title="Degraded Hazard Pre-Screen (UNKNOWN)"
          data-testid="flood-unknown-alert"
        >
          <p className="text-[11px] leading-relaxed">{advisory}</p>
        </InlineAlert>
      )}

      {/* Mapped Hazards List */}
      {allHazards.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-fg-primary">
            Matched Hazard Polygons ({allHazards.length})
          </p>
          <ul className="space-y-1.5">
            {allHazards.map((hazard) => (
              <li
                key={hazard.hazardId}
                className="rounded-lg border border-border-default bg-muted px-2.5 py-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-fg-primary">
                    {hazard.watercourseOrReach}
                  </span>
                  <span className="text-fg-secondary">
                    {' · '}
                    {hazard.hazardType}
                  </span>
                </div>
                <span className="font-mono text-fg-secondary shrink-0">
                  {hazard.distanceMeters === 0
                    ? 'Intersects (0 m)'
                    : `${formatNumberZa(Math.round(hazard.distanceMeters))} m`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-fg-primary">
            Due-Diligence Actions
          </p>
          <ul className="space-y-1 pl-4 list-disc text-[11px] text-fg-secondary leading-relaxed">
            {recommendations.map((rec, idx) => (
              <li key={idx}>{rec}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Statutory Citations & Notice */}
      <div className="pt-2 border-t border-border-default space-y-1.5 text-[11px] text-fg-secondary leading-relaxed">
        {citations.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {citations.map((citation, idx) => (
              <Badge key={idx} variant="outline" className="text-[11px]">
                {citation.authority}: {citation.section}
              </Badge>
            ))}
          </div>
        )}
        <p data-testid="flood-statutory-notice" className="flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statutoryNotice}</span>
        </p>
      </div>
    </section>
  );
};
