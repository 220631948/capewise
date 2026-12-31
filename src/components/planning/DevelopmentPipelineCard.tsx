/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPipelineCard.tsx
 * PURPOSE:
 *   Pure presentation card for live City of Cape Town Submitted BDM & LUM
 * development pipeline cases (DATA-031). Strictly separates exact-parcel
 * cases from surrounding context cases and exposes an interactive radius
 * selector (100m / 250m / 500m).
 *
 * RESPONSIBILITIES:
 * - Render TIER_1_OFFICIAL_REGISTER, NO_ACTIVE_CASES_RECORDED, and
 *     UPSTREAM_UNAVAILABLE states with provenance and statutory notice.
 * - Provide 100m / 250m / 500m nearby-context radius selector (>=44px targets).
 * - Never display planning clearance or approval-to-build badges.
 *
 * ARCHITECTURE ROLE:
 *   Pure presenter mounted by DevelopmentPipelineSection inside ParcelPlanningTab.
 *
 * KEY ELEMENTS:
 * - DevelopmentPipelineCard
 * - DevelopmentPipelineCardProps
 *
 * DEPENDENCIES:
 * - react, lucide-react
 * - @/types/developmentPipeline
 * - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: DevelopmentPipelineResult, radiusMeters, onRadiusChange callback
 *   Output: WCAG AA accessible card using surface-50..900 / primary-* / state-* tokens
 *
 * CHANGE NOTES:
 * - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-031).
 * ============================================================
 */

import React from 'react';
import { FileClock, Info, MapPin, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import type {
  DevelopmentPipelineCase,
  DevelopmentPipelineResult,
  PipelineRadiusOption,
} from '@/types/developmentPipeline';

const RADIUS_OPTIONS: readonly PipelineRadiusOption[] = [100, 250, 500];

export interface DevelopmentPipelineCardProps {
 result: DevelopmentPipelineResult;
 radiusMeters?: PipelineRadiusOption;
 onRadiusChange?: (radius: PipelineRadiusOption) => void;
 className?: string;
}

const CaseRow: React.FC<{ item: DevelopmentPipelineCase; showDistance: boolean }> = ({
 item,
 showDistance,
}) => (
  <li className="rounded-lg border border-border-default bg-muted p-3 space-y-1.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span
 className={cn(
            'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider shrink-0',
 item.category === 'BDM'
              ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 border-primary-200 dark:border-primary-800'
 : 'bg-muted text-fg-primary border-border-control ',
          )}
        >
          {item.category}
        </span>
        <span className="text-xs font-semibold text-fg-primary truncate">
          {item.caseType ?? 'Submitted application'}
        </span>
      </div>
      <span className="text-[11px] font-medium text-fg-primary rounded-full border border-border-default px-2 py-0.5">
        {item.status ?? 'Status not recorded'}
      </span>
    </div>

    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-fg-secondary">
      <div>
        <dt className="sr-only">Case Key</dt>
        <dd className="font-mono">Case {item.caseKey}</dd>
      </div>
      <div>
        <dt className="sr-only">Updated</dt>
        <dd>{item.updatedAt ? `Updated ${item.updatedAt}` : 'Date not recorded'}</dd>
      </div>
      {showDistance && item.distanceMeters !== null && (
        <div className="flex items-center gap-1 font-mono">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{item.distanceMeters} m</span>
        </div>
      )}
    </dl>
  </li>
);

export const DevelopmentPipelineCard: React.FC<DevelopmentPipelineCardProps> = ({
 result,
 radiusMeters,
 onRadiusChange,
 className = '',
}) => {
 const activeRadius = radiusMeters ?? (result.radiusMeters as PipelineRadiusOption);
 const isOfficial = result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER';
 const isUnavailable = result.evidenceTier === 'UPSTREAM_UNAVAILABLE';
 const failedSources = result.provenance.failedSources ?? [];
 const exactLookupFailed = failedSources.some((src) => src.includes(':exact'));
 const hasIncompleteCoverage = Boolean(
   result.provenance.partialWarning ||
   result.provenance.truncated ||
   failedSources.length > 0,
 );
 const coverageWarningText =
   result.provenance.partialWarning ??
   (result.provenance.truncated
     ? 'Upstream municipal register results exceeded the pagination limit; returned cases may be truncated.'
     : failedSources.length > 0
       ? 'One or more municipal register queries could not be reached; coverage may be incomplete.'
       : undefined);

 const statusConfig = isUnavailable
    ? {
 badgeText: 'Pipeline register unavailable',
 badgeClass:
          'bg-muted text-fg-primary border-border-default',
 icon: Info,
 iconColor: 'text-fg-secondary',
 description:
          'The City of Cape Town submitted-case register could not be reached. No pipeline activity was inferred for this parcel.',
      }
 : isOfficial
      ? {
 badgeText: `${result.parcelCases.length} parcel · ${result.nearbyCases.length} nearby`,
 badgeClass:
            'bg-primary-50 text-primary-800 dark:bg-primary-950/40 dark:text-primary-300 border-primary-200 dark:border-primary-800',
 icon: FileClock,
 iconColor: 'text-primary-600 dark:text-primary-400',
 description:
            'Active and recently updated Building Development Management (BDM) and Land Use Management (LUM) applications recorded on the City open-data register.',
        }
 : hasIncompleteCoverage
      ? {
 badgeText: 'Partial register coverage',
 badgeClass:
            'bg-state-warning/10 text-fg-primary border-state-warning/40',
 icon: Info,
 iconColor: 'text-state-warning',
 description:
            'One or more City of Cape Town pipeline register queries failed or were truncated, so empty parcel or nearby results could not be fully verified.',
        }
 : {
 badgeText: 'No active cases recorded',
 badgeClass:
            'bg-muted text-fg-primary border-border-default',
 icon: Info,
 iconColor: 'text-fg-secondary',
 description: `No submitted BDM or LUM cases matched this parcel or its ${result.radiusMeters} m radius. The absence of a record is not a planning refusal or permission.`,
        };

 const StatusIcon = statusConfig.icon;

 return (
    <section
 aria-labelledby="development-pipeline-heading"
 data-testid="development-pipeline-card"
 data-evidence-tier={result.evidenceTier}
 className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-4',
 className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <StatusIcon className={cn('h-5 w-5', statusConfig.iconColor)} aria-hidden="true" />
          <h3
 id="development-pipeline-heading"
 className="text-base font-semibold text-fg-primary tracking-tight"
          >
            Development Pipeline (BDM &amp; Land Use)
          </h3>
        </div>
        <span
 className={cn(
            'inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold',
 statusConfig.badgeClass,
          )}
        >
          {statusConfig.badgeText}
        </span>
      </div>

      <p className="text-sm text-fg-primary">{statusConfig.description}</p>

      {onRadiusChange && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Nearby pipeline radius">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary mr-1">
            Nearby radius:
          </span>
          {RADIUS_OPTIONS.map((opt) => {
 const active = activeRadius === opt;
 return (
              <button
 key={opt}
 type="button"
 aria-pressed={active}
 onClick={() => onRadiusChange(opt)}
 className={cn(
                  'min-h-[44px] min-w-[56px] rounded-lg border px-3 text-xs font-semibold transition-colors focus-ring cursor-pointer',
 active
                    ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300'
 : 'border-border-default bg-muted text-fg-primary hover:bg-muted',
                )}
              >
                {opt}m
              </button>
            );
          })}
        </div>
      )}

      {coverageWarningText && (
        <p className="rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-fg-primary">
          {coverageWarningText}
        </p>
      )}

      {isOfficial && (
        <div className="space-y-4">
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              On this parcel ({result.parcelCases.length})
            </h4>
            {result.parcelCases.length > 0 ? (
              <ul className="space-y-2">
                {result.parcelCases.map((item) => (
                  <CaseRow key={`parcel-${item.category}-${item.caseKey}`} item={item} showDistance={false} />
                ))}
              </ul>
            ) : exactLookupFailed || hasIncompleteCoverage ? (
              <p className="text-xs text-fg-primary">
                Exact parcel lookup was incomplete because one or more municipal register queries failed or were truncated; absence of on-parcel cases is not verified.
              </p>
            ) : (
              <p className="text-xs text-fg-secondary">
                No submitted cases matched this exact parcel record.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Nearby pipeline within {result.radiusMeters} m ({result.nearbyCases.length})
            </h4>
            {result.nearbyCases.length > 0 ? (
              <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {result.nearbyCases.map((item) => (
                  <CaseRow key={`nearby-${item.category}-${item.caseKey}`} item={item} showDistance />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-fg-secondary">
                No neighboring cases recorded inside {result.radiusMeters} m.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="border-t border-border-default pt-3 space-y-1.5">
        <p className="flex items-start gap-2 text-xs text-fg-secondary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{result.statutoryNotice}</span>
        </p>
        <p className="text-xs text-fg-secondary ">
          Source: {result.provenance.dataset} — {result.provenance.attribution}. Retrieved{' '}
          {result.provenance.retrievedAt}.
        </p>
      </div>
    </section>
  );
};
