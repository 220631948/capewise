/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentPrecedentCard.tsx
 * PURPOSE: Presentation card for statutory development precedent — the
 *          official City of Cape Town building-plan approval history of a
 *          parcel.
 * RESPONSIBILITIES:
 *   - Render the three evidence states the service can return:
 *       TIER_1_OFFICIAL_REGISTER — the City's own approval records
 *       NO_RECORD_ON_REGISTER     — no approval history on record
 *       UPSTREAM_UNAVAILABLE     — the register could not be read
 *   - Summarise recorded approvals, recorded new-work area and recorded value
 *   - Show each recorded case with its own case identifier and dates
 *   - Carry the provenance line and the statutory notice on every render
 *   - Adhere to the surface-50..900 token contract and WCAG AA contrast
 * ARCHITECTURE ROLE:
 *   Presentation component consumed by the parcel detail drawer and the
 *   planning tab. Holds no authority — it renders what the service returned.
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentCard
 *   - stageLabel() helper
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/types/developmentPrecedent
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release for the development-precedent vertical.
 * AI AGENT NOTES:
 *   - There is deliberately no "approved" / "cleared" / "compliant" badge.
 *     A recorded approval is a record of what the City approved, not a
 *     statement about what may be built now.
 *   - A parcel with no record must not read as a refusal or a permission.
 * ============================================================
 */

import React, { useState } from 'react';
import { Building2, Info, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import type {
  DevelopmentPrecedentRecord,
  DevelopmentPrecedentResult,
  DevelopmentPrecedentStage,
} from '@/types/developmentPrecedent';

export interface DevelopmentPrecedentCardProps {
  result: DevelopmentPrecedentResult;
  className?: string;
}

const STAGE_LABELS: Record<DevelopmentPrecedentStage, string> = {
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  COMMENCED: 'Commenced',
  COMPLETED: 'Completed',
  UNKNOWN_STAGE: 'Stage not recorded',
};

function stageLabel(stage: DevelopmentPrecedentStage): string {
  return STAGE_LABELS[stage] ?? STAGE_LABELS.UNKNOWN_STAGE;
}

function formatArea(value: number | null): string {
  if (value === null) return 'Not recorded';
  return `${value.toLocaleString('en-ZA')} m²`;
}

function formatValue(value: number | null): string {
  if (value === null) return 'Not recorded';
  return `R ${value.toLocaleString('en-ZA')}`;
}

function formatDate(value: string | null): string {
  if (!value) return 'Not recorded';
  return value;
}

export const DevelopmentPrecedentCard: React.FC<DevelopmentPrecedentCardProps> = ({
  result,
  className = '',
}) => {
  const [showCases, setShowCases] = useState(false);

  const isOfficial = result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER';
  const isUnavailable = result.evidenceTier === 'UPSTREAM_UNAVAILABLE';
  const isTruncatedIncomplete = result.evidenceTier === 'TRUNCATED_INCOMPLETE';
  const summary = result.summary;

  const statusConfig = isUnavailable
    ? {
        badgeText: 'Building-plan register unavailable',
        badgeClass:
          'bg-muted text-fg-secondary border-border-default',
        icon: Info,
        iconColor: 'text-fg-secondary',
        title: 'Approval history not retrieved',
        description:
          'The City of Cape Town building-plan register could not be reached, so no approval history is shown. Nothing has been inferred about this parcel.',
      }
    : isTruncatedIncomplete
      ? {
          badgeText: 'Register query truncated',
          badgeClass:
            'bg-state-warning/10 text-state-warning border-state-warning/30',
          icon: Info,
          iconColor: 'text-state-warning',
          title: 'Incomplete register page (200-row limit reached)',
          description:
            result.truncationWarning ??
            'The City building-plan register query exceeded the 200-row transfer limit across Cape Town suburbs, so absence of matching rows in this page does not indicate no approvals exist.',
        }
      : isOfficial
      ? {
          badgeText: `${summary?.approvalCount ?? 0} approval${(summary?.approvalCount ?? 0) === 1 ? '' : 's'} on record`,
          badgeClass:
            'bg-primary-50 text-primary-800 dark:bg-primary-950/40 dark:text-primary-300 border-primary-200 dark:border-primary-800',
          icon: Building2,
          iconColor: 'text-primary-600 dark:text-primary-400',
          title: 'Statutory development precedent on record',
          description:
            'These are building plans the City of Cape Town approved for this parcel. They show what was approved, not what may be built today.',
        }
      : {
          badgeText: 'No approval history on record',
          badgeClass:
            'bg-muted text-fg-primary border-border-default',
          icon: Info,
          iconColor: 'text-fg-secondary',
          title: 'No building-plan approval on record',
          description:
            'The City building-plan register holds no approval for this parcel. That is an absence of record, not a refusal of consent and not a statement that development is permitted.',
        };

  const StatusIcon = statusConfig.icon;

  return (
    <section
      aria-labelledby="development-precedent-heading"
      data-testid="development-precedent-card"
      data-evidence-tier={result.evidenceTier}
      className={`rounded-xl border border-border-default bg-elevated p-5 shadow-sm transition-all ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <StatusIcon className={`h-5 w-5 ${statusConfig.iconColor}`} aria-hidden="true" />
          <h3
            id="development-precedent-heading"
            className="text-base font-semibold text-fg-primary tracking-tight"
          >
            Statutory Development Precedent
          </h3>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${statusConfig.badgeClass}`}
        >
          {statusConfig.badgeText}
        </span>
      </div>

      <div className="pt-4">
        <p className="text-sm font-medium text-fg-primary">
          {statusConfig.title}
        </p>
        <p className="mt-1 text-sm text-fg-secondary">{statusConfig.description}</p>

        {isOfficial && result.truncated && result.truncationWarning && (
          <p className="mt-2 rounded-lg border border-state-warning/30 bg-state-warning/10 px-3 py-2 text-xs text-state-warning">
            {result.truncationWarning}
          </p>
        )}

        {isOfficial && summary ? (
          <>
            <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <dt className="text-xs text-fg-secondary">Approved plans</dt>
                <dd className="mt-1 text-lg font-semibold text-fg-primary">
                  {summary.approvedCount}
                </dd>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <dt className="text-xs text-fg-secondary">Completed</dt>
                <dd className="mt-1 text-lg font-semibold text-fg-primary">
                  {summary.completedCount}
                </dd>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <dt className="text-xs text-fg-secondary">Recorded new work</dt>
                <dd className="mt-1 text-sm font-semibold text-fg-primary">
                  {formatArea(summary.totalRecordedAreaM2)}
                </dd>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <dt className="text-xs text-fg-secondary">Recorded value</dt>
                <dd className="mt-1 text-sm font-semibold text-fg-primary">
                  {formatValue(summary.totalRecordedValueZar)}
                </dd>
              </div>
            </dl>

            {summary.earliestSubmissionDate && (
              <p className="mt-3 text-xs text-fg-secondary">
                Submissions on record from {formatDate(summary.earliestSubmissionDate)}
                {summary.latestSubmissionDate &&
                summary.latestSubmissionDate !== summary.earliestSubmissionDate
                  ? ` to ${formatDate(summary.latestSubmissionDate)}`
                  : ''}
                .
              </p>
            )}

            {result.records.length > 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setShowCases((open) => !open)}
                  aria-expanded={showCases}
                  aria-controls="development-precedent-cases"
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-primary-700 dark:text-primary-300 hover:bg-muted focus-ring"
                >
                  {showCases ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                  {showCases ? 'Hide' : 'Show'} {result.records.length} recorded case
                  {result.records.length === 1 ? '' : 's'}
                </button>

                {showCases && (
                  <ul
                    id="development-precedent-cases"
                    className="mt-3 space-y-2"
                  >
                    {result.records.map((record: DevelopmentPrecedentRecord) => (
                      <li
                        key={record.caseId}
                        className="rounded-lg border border-border-default bg-muted p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-fg-primary">
                            {record.typeOfWorkDescription ?? record.caseType ?? 'Building plan'}
                          </span>
                          <span className="rounded-full border border-border-default px-2 py-0.5 text-xs text-fg-secondary">
                            {stageLabel(record.stage)}
                          </span>
                        </div>
                        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-fg-secondary sm:grid-cols-3">
                          <div>
                            <dt className="text-fg-secondary">Case</dt>
                            <dd>{record.caseId}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-secondary">Submitted</dt>
                            <dd>{formatDate(record.submissionDate)}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-secondary">Approved</dt>
                            <dd>{formatDate(record.approvalDate)}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-secondary">New work</dt>
                            <dd>{formatArea(record.areaOfNewWorkM2)}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-secondary">Units</dt>
                            <dd>{record.numberOfUnits ?? 'Not recorded'}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-secondary">Value</dt>
                            <dd>{formatValue(record.buildingWorkValueZar)}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        ) : null}

        <div className="mt-4 border-t border-border-default pt-3">
          <p className="flex items-start gap-2 text-xs text-fg-secondary">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{result.statutoryNotice}</span>
          </p>
          <p className="mt-2 text-xs text-surface-500 dark:text-surface-500">
            Source: {result.provenance.dataset} — {result.provenance.attribution}. Retrieved{' '}
            {result.provenance.retrievedAt}. {result.provenance.registerCoverage}.
          </p>
        </div>
      </div>
    </section>
  );
};
