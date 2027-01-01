/**
 * ============================================================
 * FILE: src/components/agent/cards/AgentGridCapacityCard.tsx
 * PURPOSE:
 *   Structured due-diligence summary card rendered inside
 *   UnifiedIntelligenceRail when the grid_capacity tool returns a
 *   GridCapacityResult payload.
 *
 * RESPONSIBILITIES:
 *   - Display electrical grid capacity evidence tier and supply authority
 *   - Explicitly surface UPSTREAM_UNAVAILABLE and NO_MAPPED_CAPACITY_ZONE states
 *   - Display partial-coverage or truncation warnings from provenance
 *   - Summarize intersecting transmission (132kV/66kV) and distribution zones
 *   - Display statutory notice and DATA-032 attribution using semantic tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'grid_capacity'.
 *
 * KEY ELEMENTS:
 *   - AgentGridCapacityCard (React.FC<AgentGridCapacityCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn)
 *   - @/types/gridCapacity (GridCapacityResult, GridCapacityEvidenceTier)
 *
 * DATA FLOW:
 *   Input: GridCapacityResult
 *   Output: Accessible semantic-token electrical grid capacity card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for due-diligence cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Never treat NO_MAPPED_CAPACITY_ZONE as Eskom-verified or spare-capacity-clear.
 * ============================================================
 */

import React from 'react';
import { Zap, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import type {
  GridCapacityEvidenceTier,
  GridCapacityResult,
} from '@/types/gridCapacity';

export interface AgentGridCapacityCardProps {
  payload: GridCapacityResult;
  className?: string;
}

function tierBadgeVariant(
  tier: GridCapacityEvidenceTier
): 'success' | 'warning' | 'destructive' {
  if (tier === 'TIER_1_OFFICIAL_GRID_CAPACITY') return 'success';
  if (tier === 'NO_MAPPED_CAPACITY_ZONE') return 'warning';
  return 'destructive';
}

function tierBadgeLabel(tier: GridCapacityEvidenceTier): string {
  if (tier === 'TIER_1_OFFICIAL_GRID_CAPACITY') return 'Official Grid Layer';
  if (tier === 'NO_MAPPED_CAPACITY_ZONE') return 'No Mapped Capacity Zone';
  return 'Upstream Unavailable';
}

export const AgentGridCapacityCard: React.FC<AgentGridCapacityCardProps> = ({
  payload,
  className,
}) => {
  const {
    evidenceTier,
    supplyAuthority,
    transmissionZones,
    distributionZones,
    supplyAreaNote,
    statutoryNotice,
    provenance,
    unavailableReason,
  } = payload;

  const hasPartialCoverage = Boolean(
    provenance.partialWarning ||
      provenance.truncated ||
      (provenance.failedSources && provenance.failedSources.length > 0)
  );

  return (
    <section
      aria-label="Electrical Grid Capacity Summary"
      data-testid="grid-capacity-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Zap className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Electrical Grid Capacity
            </h3>
            <p className="text-[11px] text-fg-secondary">
              {transmissionZones.length} transmission · {distributionZones.length} distribution zone
              {distributionZones.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={tierBadgeVariant(evidenceTier)}
            data-testid="grid-evidence-tier-badge"
            className="text-[11px]"
          >
            {tierBadgeLabel(evidenceTier)}
          </Badge>
          {supplyAuthority && (
            <Badge variant="outline" className="text-[11px] font-mono">
              {supplyAuthority}
            </Badge>
          )}
        </div>
      </div>

      {/* Degraded / Unmapped States */}
      {evidenceTier === 'UPSTREAM_UNAVAILABLE' && (
        <InlineAlert
          variant="error"
          title="Grid Capacity Register Unavailable"
          data-testid="grid-upstream-unavailable-alert"
        >
          <p className="text-[11px] leading-relaxed">
            Upstream register unavailable ({unavailableReason ?? 'upstream_error'}). No substation MVA or spare breaker figures were estimated.
          </p>
        </InlineAlert>
      )}

      {evidenceTier === 'NO_MAPPED_CAPACITY_ZONE' && (
        <InlineAlert
          variant="warning"
          title="No Mapped CoCT Capacity Zone"
          data-testid="grid-no-mapped-zone-alert"
        >
          <p className="text-[11px] leading-relaxed">{supplyAreaNote}</p>
        </InlineAlert>
      )}

      {hasPartialCoverage && evidenceTier !== 'UPSTREAM_UNAVAILABLE' && (
        <InlineAlert
          variant="warning"
          title="Partial Register Coverage"
          data-testid="grid-partial-coverage-alert"
        >
          <p className="text-[11px] leading-relaxed">
            {provenance.partialWarning ??
              'Results reflect partial or truncated municipal electricity register coverage.'}
          </p>
        </InlineAlert>
      )}

      {/* Distribution Zones */}
      {distributionZones.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-fg-primary">
            Distribution Substations ({distributionZones.length})
          </p>
          <div className="space-y-1.5">
            {distributionZones.map((zone) => (
              <div
                key={zone.objectId}
                className="rounded-lg border border-border-default bg-muted p-2.5 space-y-1 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-fg-primary">
                    {zone.mainSubstation ?? 'Unnamed Main Substation'}
                  </span>
                  <span className="font-mono text-fg-secondary">
                    {zone.voltageLabel ?? (zone.voltageKv !== null ? `${zone.voltageKv} kV` : 'n/a')}
                  </span>
                </div>
                <dl className="grid grid-cols-3 gap-1.5">
                  <div className="rounded bg-canvas px-2 py-1 border border-border-default">
                    <dt className="text-fg-secondary">Installed</dt>
                    <dd className="font-mono font-semibold text-fg-primary">
                      {zone.installedMva !== null ? `${zone.installedMva} MVA` : '—'}
                    </dd>
                  </div>
                  <div className="rounded bg-canvas px-2 py-1 border border-border-default">
                    <dt className="text-fg-secondary">Firm</dt>
                    <dd className="font-mono font-semibold text-fg-primary">
                      {zone.firmMva !== null ? `${zone.firmMva} MVA` : '—'}
                    </dd>
                  </div>
                  <div className="rounded bg-canvas px-2 py-1 border border-border-default">
                    <dt className="text-fg-secondary">Spare Bkrs</dt>
                    <dd className="font-mono font-semibold text-fg-primary">
                      {zone.spareBreakers !== null ? zone.spareBreakers : '—'}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transmission Zones */}
      {transmissionZones.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-fg-primary">
            Transmission Switching Zones ({transmissionZones.length})
          </p>
          <ul className="space-y-1">
            {transmissionZones.map((zone) => (
              <li
                key={zone.objectId}
                className="rounded-lg border border-border-default bg-canvas px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <span className="font-medium text-fg-primary">
                  {zone.substation ?? 'Unnamed Switching Station'}
                </span>
                <span className="font-mono text-fg-secondary">
                  {zone.voltageKv !== null ? `${zone.voltageKv} kV` : 'n/a'} ·{' '}
                  {zone.installedMva !== null ? `${zone.installedMva} MVA` : '—'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Statutory Notice & Provenance */}
      <div className="pt-2 border-t border-border-default space-y-1 text-[11px] text-fg-secondary leading-relaxed">
        <p data-testid="grid-statutory-notice" className="flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statutoryNotice}</span>
        </p>
        <p className="text-fg-secondary">
          Source: {provenance.attribution} ({provenance.datasetId})
        </p>
      </div>
    </section>
  );
};
