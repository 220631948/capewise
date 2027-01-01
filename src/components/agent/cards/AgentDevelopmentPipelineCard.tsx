/**
 * ============================================================
 * FILE: src/components/agent/cards/AgentDevelopmentPipelineCard.tsx
 * PURPOSE:
 *   Structured due-diligence summary card rendered inside
 *   UnifiedIntelligenceRail when the development_pipeline tool returns a
 *   DevelopmentPipelineResult payload.
 *
 * RESPONSIBILITIES:
 *   - Display BDM (building plans) and LUM (land use) counts for parcel and nearby radius
 *   - Surface UPSTREAM_UNAVAILABLE, NO_ACTIVE_CASES_RECORDED, and partial-coverage states
 *   - Preserve strict parcel-vs-nearby separation and in-circulation count
 *   - Display statutory notice and DATA-031 attribution using semantic tokens only
 *
 * ARCHITECTURE ROLE:
 *   Registered in AgentToolCardRegistry.tsx for 'development_pipeline'.
 *
 * KEY ELEMENTS:
 *   - AgentDevelopmentPipelineCard (React.FC<AgentDevelopmentPipelineCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge, @/components/ui/InlineAlert
 *   - @/lib/utils (cn), @/utils/formatters (formatNumberZa)
 *   - @/types/developmentPipeline (DevelopmentPipelineResult, DevelopmentPipelineEvidenceTier)
 *
 * DATA FLOW:
 *   Input: DevelopmentPipelineResult
 *   Output: Accessible semantic-token development pipeline summary card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for due-diligence cards in UnifiedIntelligenceRail.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css. Never raw hex or surface-* classes.
 *   - Never equate NO_ACTIVE_CASES_RECORDED with planning clearance or approval.
 * ============================================================
 */

import React from 'react';
import { Building2, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import { formatNumberZa } from '@/utils/formatters';
import type {
  DevelopmentPipelineEvidenceTier,
  DevelopmentPipelineResult,
} from '@/types/developmentPipeline';

export interface AgentDevelopmentPipelineCardProps {
  payload: DevelopmentPipelineResult;
  className?: string;
}

function tierBadgeVariant(
  tier: DevelopmentPipelineEvidenceTier
): 'success' | 'info' | 'destructive' {
  if (tier === 'TIER_1_OFFICIAL_REGISTER') return 'success';
  if (tier === 'NO_ACTIVE_CASES_RECORDED') return 'info';
  return 'destructive';
}

function tierBadgeLabel(tier: DevelopmentPipelineEvidenceTier): string {
  if (tier === 'TIER_1_OFFICIAL_REGISTER') return 'Official Register';
  if (tier === 'NO_ACTIVE_CASES_RECORDED') return 'No Active Cases';
  return 'Upstream Unavailable';
}

export const AgentDevelopmentPipelineCard: React.FC<
  AgentDevelopmentPipelineCardProps
> = ({ payload, className }) => {
  const {
    evidenceTier,
    radiusMeters,
    summary,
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
      aria-label="Development Pipeline Summary"
      data-testid="development-pipeline-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Building2 className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight">
              Development Pipeline (BDM &amp; LUM)
            </h3>
            <p className="text-[11px] text-fg-secondary">
              Search radius: {formatNumberZa(radiusMeters)} m
              {summary.latestUpdateDate ? ` · Latest update: ${summary.latestUpdateDate}` : ''}
            </p>
          </div>
        </div>

        <Badge
          variant={tierBadgeVariant(evidenceTier)}
          data-testid="pipeline-evidence-tier-badge"
          className="text-[11px]"
        >
          {tierBadgeLabel(evidenceTier)}
        </Badge>
      </div>

      {/* Upstream Unavailable */}
      {evidenceTier === 'UPSTREAM_UNAVAILABLE' && (
        <InlineAlert
          variant="error"
          title="Development Pipeline Register Unavailable"
          data-testid="pipeline-upstream-unavailable-alert"
        >
          <p className="text-[11px] leading-relaxed">
            Upstream register unavailable ({unavailableReason ?? 'upstream_error'}). No submitted BDM or LUM application counts were estimated.
          </p>
        </InlineAlert>
      )}

      {/* Partial Coverage Warning */}
      {hasPartialCoverage && evidenceTier !== 'UPSTREAM_UNAVAILABLE' && (
        <InlineAlert
          variant="warning"
          title="Partial Register Coverage"
          data-testid="pipeline-partial-coverage-alert"
        >
          <p className="text-[11px] leading-relaxed">
            {provenance.partialWarning ??
              'Results reflect partial or truncated municipal pipeline register coverage.'}
          </p>
        </InlineAlert>
      )}

      {/* Case Counts */}
      {evidenceTier !== 'UPSTREAM_UNAVAILABLE' && (
        <dl className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-primary-tint bg-primary-tint p-2.5">
            <dt className="text-fg-secondary font-medium">Parcel BDM / LUM</dt>
            <dd
              data-testid="pipeline-parcel-counts"
              className="text-sm font-bold text-fg-primary font-mono mt-0.5"
            >
              {summary.parcelBdmCount} BDM · {summary.parcelLumCount} LUM
            </dd>
          </div>
          <div className="rounded-lg border border-border-default bg-muted p-2.5">
            <dt className="text-fg-secondary font-medium">
              Nearby ({formatNumberZa(radiusMeters)}m)
            </dt>
            <dd
              data-testid="pipeline-nearby-counts"
              className="text-sm font-bold text-fg-primary font-mono mt-0.5"
            >
              {summary.nearbyBdmCount} BDM · {summary.nearbyLumCount} LUM
            </dd>
          </div>
          <div className="rounded bg-canvas px-2.5 py-1.5 border border-border-default col-span-2 flex items-center justify-between">
            <dt className="text-fg-secondary">Cases In Circulation</dt>
            <dd className="font-mono font-semibold text-fg-primary">
              {summary.inCirculationCount}
            </dd>
          </div>
        </dl>
      )}

      {evidenceTier === 'NO_ACTIVE_CASES_RECORDED' && (
        <div
          data-testid="pipeline-no-active-cases-note"
          className="rounded-lg border border-border-default bg-muted px-2.5 py-2 text-[11px] text-fg-secondary leading-relaxed"
        >
          No submitted BDM or LUM applications were recorded within {formatNumberZa(radiusMeters)} m in this open-data snapshot. Absence of a record does not constitute planning clearance.
        </div>
      )}

      {/* Statutory Notice & Provenance */}
      <div className="pt-2 border-t border-border-default space-y-1 text-[11px] text-fg-secondary leading-relaxed">
        <p data-testid="pipeline-statutory-notice" className="flex items-start gap-1.5">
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
