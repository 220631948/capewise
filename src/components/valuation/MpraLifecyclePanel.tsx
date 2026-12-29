/**
 * ============================================================
 * FILE: src/components/valuation/MpraLifecyclePanel.tsx
 * PURPOSE:
 *   MPRA statutory appeal lifecycle tracker for /app/appeals dossiers.
 *   Tracks Section 49 objection lodgement, Section 53 Municipal Valuer
 *   decision, live Section 54 30-day Valuation Appeal Board (VAB) appeal
 *   window countdown, and Section 78 supplementary valuation roll review.
 *
 * RESPONSIBILITIES:
 *   - Allow selecting and updating MPRA case stage and statutory dates/refs
 *   - Compute and highlight the live 30-day Section 54 VAB countdown
 *   - Persist cleanly inside Firestore `statutory_dossiers` via parent page
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside ValuationAppealsPage (/app/appeals).
 * ============================================================
 */

import React, { useId, useMemo } from 'react';
import { Clock, Gavel, FileText, AlertTriangle } from 'lucide-react';
import {
  computeSection54Countdown,
  type MpraLifecycleStage,
  type MpraLifecycleState,
  type Section53DecisionOutcome,
} from '@/types/statutoryDossier';

export interface MpraLifecyclePanelProps {
  value: MpraLifecycleState;
  onChange: (next: MpraLifecycleState) => void;
}

const STAGE_OPTIONS: Array<{ value: MpraLifecycleStage; label: string }> = [
  { value: 'DRAFT', label: 'Draft Preparation' },
  { value: 'SECTION_49_LODGED', label: 'Section 49 Objection Lodged' },
  { value: 'SECTION_53_DECIDED', label: 'Section 53 Decision Recorded' },
  { value: 'SECTION_54_VAB_APPEAL', label: 'Section 54 VAB Appeal' },
  { value: 'SECTION_78_SUPPLEMENTARY', label: 'Section 78 Supplementary Review' },
  { value: 'CLOSED', label: 'Closed / Resolved' },
];

const OUTCOME_OPTIONS: Array<{ value: Section53DecisionOutcome; label: string }> = [
  { value: 'PENDING', label: 'Pending Notice' },
  { value: 'UPHELD', label: 'Objection Upheld' },
  { value: 'PARTIALLY_UPHELD', label: 'Partially Upheld' },
  { value: 'DISMISSED', label: 'Dismissed (Appealable to VAB)' },
];

export const MpraLifecyclePanel: React.FC<MpraLifecyclePanelProps> = ({
  value,
  onChange,
}) => {
  const stageId = useId();
  const s49DateId = useId();
  const s49RefId = useId();
  const s53DateId = useId();
  const s53OutcomeId = useId();
  const s53ValueId = useId();
  const s53RefId = useId();
  const s54DateId = useId();
  const s54CaseId = useId();
  const s78DateId = useId();
  const s78ReasonId = useId();
  const notesId = useId();

  const countdown = useMemo(
    () => computeSection54Countdown(value.section53DecisionDate),
    [value.section53DecisionDate]
  );

  const patch = (partial: Partial<MpraLifecycleState>) => {
    const merged: MpraLifecycleState = { ...value, ...partial };
    if ('section53DecisionDate' in partial) {
      merged.section54AppealDeadline = computeSection54Countdown(
        partial.section53DecisionDate
      ).deadlineIso;
    }
    onChange(merged);
  };

  return (
    <section
      aria-labelledby="mpra-lifecycle-heading"
      className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gavel className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <h2 id="mpra-lifecycle-heading" className="text-base font-semibold text-surface-900">
            MPRA Case Lifecycle &amp; VAB Appeal Tracker
          </h2>
        </div>

        {/* Section 54 30-day VAB Countdown Pill */}
        {countdown.deadlineIso && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              countdown.urgency === 'EXPIRED' || countdown.urgency === 'CRITICAL'
                ? 'bg-state-error/15 text-state-error'
                : countdown.urgency === 'WARNING'
                  ? 'bg-state-warning/15 text-state-warning'
                  : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {countdown.isExpired
              ? `Section 54 VAB window expired (${countdown.deadlineIso})`
              : `Section 54 VAB deadline: ${countdown.deadlineIso} (${countdown.daysRemaining}d left)`}
          </span>
        )}
      </div>

      <p className="text-xs text-surface-600 dark:text-surface-400">
        Track statutory milestones from Section 49 objection lodgement through Section 53 Municipal Valuer decision, the 30-day Section 54 Valuation Appeal Board (VAB) appeal window, and Section 78 supplementary roll reviews.
      </p>

      {/* Stage Selector */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={stageId} className="block text-xs font-medium text-surface-700 mb-1">
            Current MPRA Case Stage
          </label>
          <select
            id={stageId}
            value={value.stage}
            onChange={(e) => patch({ stage: e.target.value as MpraLifecycleStage })}
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[36px]"
          >
            {STAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={s49RefId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 49 Objection Reference
          </label>
          <input
            id={s49RefId}
            type="text"
            value={value.section49ObjectionNumber ?? ''}
            onChange={(e) => patch({ section49ObjectionNumber: e.target.value || null })}
            placeholder="e.g. COCT-OB-2025-1029-412"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      </div>

      {/* Section 49 & Section 53 Milestones */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={s49DateId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 49 Lodgement Date
          </label>
          <input
            id={s49DateId}
            type="date"
            value={value.section49LodgedDate ?? ''}
            onChange={(e) => patch({ section49LodgedDate: e.target.value || null })}
            placeholder="YYYY-MM-DD"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s53DateId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 53 Decision Notice Date (starts 30-day VAB clock)
          </label>
          <input
            id={s53DateId}
            type="date"
            value={value.section53DecisionDate ?? ''}
            onChange={(e) => patch({ section53DecisionDate: e.target.value || null })}
            placeholder="YYYY-MM-DD"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s53OutcomeId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 53 Municipal Valuer Outcome
          </label>
          <select
            id={s53OutcomeId}
            value={value.section53Outcome ?? ''}
            onChange={(e) =>
              patch({
                section53Outcome: e.target.value
                  ? (e.target.value as Section53DecisionOutcome)
                  : null,
              })
            }
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[36px]"
          >
            <option value="">Not recorded</option>
            {OUTCOME_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={s53ValueId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 53 Decided Value (ZAR)
          </label>
          <input
            id={s53ValueId}
            type="number"
            min={0}
            step={10000}
            value={value.section53AdjustedValueZar ?? ''}
            onChange={(e) => {
              const num = Number(e.target.value);
              patch({
                section53AdjustedValueZar:
                  e.target.value !== '' && Number.isFinite(num) && num >= 0
                    ? Math.round(num)
                    : null,
              });
            }}
            placeholder="e.g. 3850000"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s53RefId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 53 Decision Reference
          </label>
          <input
            id={s53RefId}
            type="text"
            value={value.section53DecisionRef ?? ''}
            onChange={(e) => patch({ section53DecisionRef: e.target.value || null })}
            placeholder="e.g. MV-DEC-2025-8821"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s54CaseId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 54 VAB Appeal Case Number
          </label>
          <input
            id={s54CaseId}
            type="text"
            value={value.section54VabCaseNumber ?? ''}
            onChange={(e) => patch({ section54VabCaseNumber: e.target.value || null })}
            placeholder="e.g. VAB-CPT-2025-114"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s54DateId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 54 VAB Appeal Lodged Date
          </label>
          <input
            id={s54DateId}
            type="date"
            value={value.section54LodgedDate ?? ''}
            onChange={(e) => patch({ section54LodgedDate: e.target.value || null })}
            placeholder="YYYY-MM-DD"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div>
          <label htmlFor={s78DateId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 78 Supplementary Roll Review Date
          </label>
          <input
            id={s78DateId}
            type="date"
            value={value.section78ReviewRequestedDate ?? ''}
            onChange={(e) => patch({ section78ReviewRequestedDate: e.target.value || null })}
            placeholder="YYYY-MM-DD"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      </div>

      {/* Section 78 Trigger & Notes */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={s78ReasonId} className="block text-xs font-medium text-surface-700 mb-1">
            Section 78 Trigger Reason (subdivision / rezoning / clerical error)
          </label>
          <input
            id={s78ReasonId}
            type="text"
            value={value.section78TriggerReason ?? ''}
            onChange={(e) => patch({ section78TriggerReason: e.target.value || null })}
            placeholder="e.g. Rezoning approval or physical damage"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
        <div>
          <label htmlFor={notesId} className="block text-xs font-medium text-surface-700 mb-1">
            Case Notes
          </label>
          <input
            id={notesId}
            type="text"
            value={value.notes ?? ''}
            onChange={(e) => patch({ notes: e.target.value || null })}
            placeholder="Hearing date, valuer contact, or submission remarks"
            className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-2 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
      </div>

      {countdown.urgency === 'CRITICAL' && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Urgent: Only {countdown.daysRemaining} day(s) remain to lodge your Section 54 VAB appeal before {countdown.deadlineIso}.
          </span>
        </div>
      )}

      {value.stage === 'SECTION_54_VAB_APPEAL' && (
        <div className="flex items-start gap-2 rounded-xl border border-primary-500/25 bg-primary-500/5 p-3 text-xs text-surface-700">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
          <span>
            Exporting the PDF while in <strong>Section 54 VAB Appeal</strong> stage automatically generates a sealed Valuation Appeal Board (VAB) appeal packet with full evidence provenance.
          </span>
        </div>
      )}
    </section>
  );
};
