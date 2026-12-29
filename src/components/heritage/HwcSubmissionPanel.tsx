/**
 * ============================================================
 * FILE: src/components/heritage/HwcSubmissionPanel.tsx
 * PURPOSE:
 *   Interactive Heritage Western Cape (HWC) submission preparation panel
 *   supporting NHRA Section 38 Notice of Intent to Develop (NID) and
 *   Section 34 Alteration / Demolition Permit checklists, registered
 *   conservation-body 30-day consultation tracking, project persistence,
 *   and structured Heritage Impact Brief PDF export.
 *
 * RESPONSIBILITIES:
 *   - Toggle between NID (Section 38) and Section 34 submission checklists.
 *   - Track checklist completion, status, and notes per item.
 *   - Record registered conservation-body consultations with automatic
 *     30-day statutory comment deadline calculation and response status.
 *   - Persist and reload versioned submission packages scoped to the active
 *     project via `/api/projects/:projectId/heritage-submissions`.
 *   - Trigger structured Heritage Impact Brief PDF export via callback.
 *
 * ARCHITECTURE ROLE:
 *   Workbench sub-panel rendered inside src/pages/app/HeritagePage.tsx.
 * ============================================================
 */

import React, { useState, useId } from 'react';
import {
  ClipboardCheck,
  Users,
  Plus,
  Trash2,
  Save,
  RefreshCw,
  FileText,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import {
  computeThirtyDayCommentDeadline,
  type ConservationBodyConsultation,
  type ConservationConsultationStatus,
  type HwcChecklistItem,
  type HwcSubmissionRecord,
  type HwcSubmissionStatus,
  type HwcSubmissionType,
} from '@/types/heritageSubmission';

export interface HwcSubmissionPanelProps {
  erfNumber: string;
  suburb: string;
  projectId: string;
  submissionId: string | null;
  submissionVersion: number;
  submissionType: HwcSubmissionType;
  submissionStatus: HwcSubmissionStatus;
  checklist: HwcChecklistItem[];
  consultations: ConservationBodyConsultation[];
  savedSubmissions: HwcSubmissionRecord[];
  saving: boolean;
  loadingList: boolean;
  exportingBrief: boolean;
  errorMessage: string | null;
  onChangeType: (nextType: HwcSubmissionType) => void;
  onChangeStatus: (nextStatus: HwcSubmissionStatus) => void;
  onToggleChecklistItem: (itemId: string) => void;
  onUpdateChecklistNotes: (itemId: string, notes: string) => void;
  onAddConsultation: (entry: ConservationBodyConsultation) => void;
  onUpdateConsultationStatus: (id: string, status: ConservationConsultationStatus, summary: string) => void;
  onRemoveConsultation: (id: string) => void;
  onSaveSubmission: () => void;
  onLoadSubmission: (record: HwcSubmissionRecord) => void;
  onRefreshSaved: () => void;
  onExportBriefPdf: () => void;
}

const RESPONSE_STATUS_LABELS: Record<ConservationConsultationStatus, string> = {
  pending: 'Awaiting Comment (30-Day Window)',
  comment_received: 'Comment Received',
  no_objection: 'No Objection / Supported',
  objection: 'Objection Raised',
  lapsed: '30-Day Window Lapsed (No Response)',
};

export const HwcSubmissionPanel: React.FC<HwcSubmissionPanelProps> = ({
  erfNumber,
  suburb,
  projectId,
  submissionId,
  submissionVersion,
  submissionType,
  submissionStatus,
  checklist,
  consultations,
  savedSubmissions,
  saving,
  loadingList,
  exportingBrief,
  errorMessage,
  onChangeType,
  onChangeStatus,
  onToggleChecklistItem,
  onUpdateChecklistNotes,
  onAddConsultation,
  onUpdateConsultationStatus,
  onRemoveConsultation,
  onSaveSubmission,
  onLoadSubmission,
  onRefreshSaved,
  onExportBriefPdf,
}) => {
  const statusSelectId = useId();
  const bodyNameId = useId();
  const contactEmailId = useId();
  const noticeDateId = useId();
  const responseStatusId = useId();
  const responseSummaryId = useId();

  const [bodyName, setBodyName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [noticeDate, setNoticeDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [responseStatus, setResponseStatus] = useState<ConservationConsultationStatus>('pending');
  const [responseSummary, setResponseSummary] = useState('');

  const completedRequired = checklist.filter((i) => i.required && i.completed).length;
  const totalRequired = checklist.filter((i) => i.required).length;
  const computedDeadline = computeThirtyDayCommentDeadline(noticeDate);

  const handleAddConsultation = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedName = bodyName.trim();
    if (!trimmedName) return;
    const entry: ConservationBodyConsultation = {
      id: `consult-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bodyName: trimmedName,
      contactEmail: contactEmail.trim(),
      noticeDate: noticeDate.trim(),
      commentDeadlineDate: computedDeadline,
      responseStatus,
      responseSummary: responseSummary.trim(),
    };
    onAddConsultation(entry);
    setBodyName('');
    setContactEmail('');
    setResponseStatus('pending');
    setResponseSummary('');
  };

  return (
    <section
      aria-label="HWC Submission Workflow"
      className="p-5 rounded-2xl border border-border-default bg-elevated space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border-default pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-primary-600" aria-hidden="true" />
            <h3 className="text-base font-bold text-fg-primary">
              HWC Submission Package &amp; Conservation-Body Workflow
            </h3>
          </div>
          <p className="text-xs text-fg-secondary">
            Prepare Heritage Western Cape NID (Section 38) or Section 34 permit packages for Erf {erfNumber} ({suburb}). Direct electronic filing is not exposed by HWC; export the structured brief for formal lodgement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={loadingList}
            onClick={onRefreshSaved}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{loadingList ? 'Loading...' : 'Load Saved'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onSaveSubmission}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {saving
                ? 'Saving...'
                : submissionId
                  ? `Save HWC Package v${submissionVersion + 1}`
                  : 'Save HWC Package'}
            </span>
          </Button>
          <Button
            type="button"
            disabled={exportingBrief}
            onClick={onExportBriefPdf}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exportingBrief ? 'Building Brief...' : 'Export Heritage Impact Brief'}</span>
          </Button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="p-3 rounded-xl border border-state-error/30 bg-state-error/10 text-xs text-state-error"
        >
          {errorMessage}
        </div>
      )}

      {/* Package Type, Status & Saved Packages */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-5 space-y-1.5">
          <span className="text-xs font-semibold text-fg-secondary block">
            HWC Application Track
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant={submissionType === 'nid' ? 'default' : 'outline'}
              onClick={() => onChangeType('nid')}
              className="min-h-[44px] flex-1 text-xs font-semibold cursor-pointer"
            >
              NID (NHRA Section 38)
            </Button>
            <Button
              type="button"
              variant={submissionType === 'section_34' ? 'default' : 'outline'}
              onClick={() => onChangeType('section_34')}
              className="min-h-[44px] flex-1 text-xs font-semibold cursor-pointer"
            >
              Section 34 Permit (&gt;=60 yrs)
            </Button>
          </div>
        </div>

        <div className="md:col-span-4 space-y-1.5">
          <label htmlFor={statusSelectId} className="text-xs font-semibold text-fg-secondary block">
            Workflow Status
          </label>
          <select
            id={statusSelectId}
            value={submissionStatus}
            onChange={(e) => onChangeStatus(e.target.value as HwcSubmissionStatus)}
            className="w-full rounded-xl border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary min-h-[44px] focus:outline-none focus:ring-2 focus:ring-focus-ring"
          >
            <option value="draft">Draft</option>
            <option value="in_review">In Consultant / Conservation Review</option>
            <option value="ready_for_hwc">Ready for HWC Lodgement</option>
            <option value="submitted_offline">Submitted to HWC (Offline Package)</option>
          </select>
        </div>

        <div className="md:col-span-3 flex flex-col justify-end text-xs text-fg-secondary space-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold text-fg-primary">
            <CheckCircle2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
            Required Items: {completedRequired} / {totalRequired}
          </span>
          <span className="text-[11px] text-surface-500">
            Project: <span className="font-mono">{projectId}</span>
            {submissionId ? ` · v${submissionVersion}` : ' · Unsaved'}
          </span>
        </div>
      </div>

      {/* Saved Submissions Quick Selector */}
      {savedSubmissions.length > 0 && (
        <div className="p-3 rounded-xl border border-border-default bg-muted/50 space-y-2">
          <span className="text-xs font-semibold text-fg-primary block">
            Saved Project HWC Packages ({savedSubmissions.length})
          </span>
          <div className="flex flex-wrap gap-2">
            {savedSubmissions.map((pkg) => (
              <button
                key={pkg.id}
                type="button"
                onClick={() => onLoadSubmission(pkg)}
                className={`px-3 py-2 rounded-lg border text-xs font-medium min-h-[36px] cursor-pointer transition-colors ${
                  submissionId === pkg.id
                    ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                    : 'border-border-default bg-elevated text-fg-primary hover:bg-muted'
                }`}
              >
                {pkg.submissionType === 'nid' ? 'NID' : 'Section 34'} · Erf {pkg.erfNumber} (v{pkg.version})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Checklist Items */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-surface-500">
          {submissionType === 'nid'
            ? 'HWC Notice of Intent to Develop (NID) Document Checklist'
            : 'HWC Section 34 Alteration / Demolition Permit Checklist'}
        </h4>
        <div className="space-y-2">
          {checklist.map((item) => (
            <div
              key={item.id}
              className="p-3 rounded-xl border border-border-default bg-muted/30 flex flex-col md:flex-row md:items-center gap-3"
            >
              <div className="flex items-start gap-2.5 flex-1 min-h-[28px]">
                <Checkbox
                  id={`hwc-check-${item.id}`}
                  checked={item.completed}
                  onCheckedChange={() => onToggleChecklistItem(item.id)}
                  className="mt-0.5 cursor-pointer"
                />
                <div className="text-xs text-fg-primary space-y-0.5">
                  <label
                    htmlFor={`hwc-check-${item.id}`}
                    className={
                      item.completed
                        ? 'line-through opacity-75 font-medium block cursor-pointer'
                        : 'font-semibold block cursor-pointer'
                    }
                  >
                    {item.label}
                  </label>
                  <span className="text-[11px] text-surface-500 block">
                    {item.statutoryRef} · {item.required ? 'Required' : 'Optional / Conditional'}
                  </span>
                </div>
              </div>
              <div className="md:w-64">
                <input
                  type="text"
                  aria-label={`Notes for ${item.label}`}
                  value={item.notes}
                  onChange={(e) => onUpdateChecklistNotes(item.id, e.target.value)}
                  placeholder="Document ref or status note..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Conservation-Body Consultation Tracker */}
      <div className="space-y-3 pt-2 border-t border-border-default">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-primary-600" aria-hidden="true" />
          <h4 className="text-sm font-bold text-fg-primary">
            Registered Conservation-Body Consultations (30-Day Statutory Window)
          </h4>
        </div>

        <form onSubmit={handleAddConsultation} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-3 space-y-1">
            <label htmlFor={bodyNameId} className="text-xs font-semibold text-fg-secondary block">
              Conservation Body Name
            </label>
            <input
              id={bodyNameId}
              type="text"
              value={bodyName}
              onChange={(e) => setBodyName(e.target.value)}
              placeholder="e.g. Bo-Kaap Civic Association"
              className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor={contactEmailId} className="text-xs font-semibold text-fg-secondary block">
              Contact / Ref
            </label>
            <input
              id={contactEmailId}
              type="text"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="heritage@org.za"
              className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor={noticeDateId} className="text-xs font-semibold text-fg-secondary block">
              Notice Date
            </label>
            <input
              id={noticeDateId}
              type="date"
              value={noticeDate}
              onChange={(e) => setNoticeDate(e.target.value)}
              className="w-full px-2.5 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor={responseStatusId} className="text-xs font-semibold text-fg-secondary block">
              Response Status
            </label>
            <select
              id={responseStatusId}
              value={responseStatus}
              onChange={(e) => setResponseStatus(e.target.value as ConservationConsultationStatus)}
              className="w-full px-2.5 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
            >
              <option value="pending">Pending</option>
              <option value="comment_received">Comment Received</option>
              <option value="no_objection">No Objection</option>
              <option value="objection">Objection</option>
              <option value="lapsed">Lapsed (30 Days)</option>
            </select>
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor={responseSummaryId} className="text-xs font-semibold text-fg-secondary block">
              Comment Summary
            </label>
            <input
              id={responseSummaryId}
              type="text"
              value={responseSummary}
              onChange={(e) => setResponseSummary(e.target.value)}
              placeholder="Summary of response..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
            />
          </div>

          <div className="md:col-span-1">
            <Button
              type="submit"
              variant="outline"
              disabled={!bodyName.trim()}
              aria-label="Add conservation-body consultation"
              className="w-full min-h-[40px] text-xs font-semibold cursor-pointer flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add</span>
            </Button>
          </div>
        </form>

        {computedDeadline && (
          <p className="text-[11px] text-surface-500 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            30-day statutory comment deadline for notice date {noticeDate}: <strong className="font-mono text-fg-primary">{computedDeadline}</strong>
          </p>
        )}

        {consultations.length === 0 ? (
          <p className="text-xs text-surface-500 italic">
            No registered conservation-body consultations logged yet. Record all interested and affected conservation bodies notified for HWC submission compliance.
          </p>
        ) : (
          <div className="space-y-2">
            {consultations.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-xl border border-border-default bg-muted/30 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-fg-primary">{c.bodyName}</span>
                    {c.contactEmail && <span className="text-surface-500 font-mono text-[11px]">{c.contactEmail}</span>}
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        c.responseStatus === 'no_objection'
                          ? 'bg-state-success/15 text-state-success'
                          : c.responseStatus === 'objection'
                            ? 'bg-state-error/15 text-state-error'
                            : 'bg-state-warning/15 text-state-warning'
                      }`}
                    >
                      {RESPONSE_STATUS_LABELS[c.responseStatus]}
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500">
                    Notice: <span className="font-mono">{c.noticeDate || 'N/A'}</span> · 30-Day Deadline:{' '}
                    <span className="font-mono">{c.commentDeadlineDate || 'N/A'}</span>
                    {c.responseSummary ? ` · ${c.responseSummary}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    aria-label={`Update response status for ${c.bodyName}`}
                    value={c.responseStatus}
                    onChange={(e) =>
                      onUpdateConsultationStatus(
                        c.id,
                        e.target.value as ConservationConsultationStatus,
                        c.responseSummary
                      )
                    }
                    className="rounded-lg border border-border-control bg-elevated px-2 py-1.5 text-xs text-fg-primary min-h-[36px]"
                  >
                    <option value="pending">Pending</option>
                    <option value="comment_received">Comment Received</option>
                    <option value="no_objection">No Objection</option>
                    <option value="objection">Objection</option>
                    <option value="lapsed">Lapsed</option>
                  </select>
                  <button
                    type="button"
                    aria-label={`Remove consultation ${c.bodyName}`}
                    onClick={() => onRemoveConsultation(c.id)}
                    className="p-2 rounded-lg border border-border-default bg-elevated text-fg-secondary hover:bg-muted min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
