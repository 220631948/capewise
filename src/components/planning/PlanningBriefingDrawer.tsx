/**
 * ============================================================
 * FILE: src/components/planning/PlanningBriefingDrawer.tsx
 * PURPOSE:
 *   Slide-over advisory briefing drawer for /app/planning. Displays live
 *   compilation progress, cancellation, error recovery with retry,
 *   compiled executive summary, spatial findings, evidence citations,
 *   direct PDF export, and a handoff to the full Automated Reports studio
 *   without forcing planners to leave their current studio context.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible slide-over dialog (role="dialog", aria-modal="true")
 *     with focus trapping, Escape key dismissal, and focus restoration
 *   - Display live compilation progress with Cancel action while generating
 *   - Display compilation errors with a Retry action when generation fails
 *   - Render compiled AutomatedPlanningReport sections and evidence citations
 *   - Provide Print / Export PDF action and a link to open Automated Reports
 *   - Remain responsive and overflow-safe on narrow viewports
 *
 * ARCHITECTURE ROLE:
 *   Contextual slide-over drawer mounted by src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - PlanningBriefingDrawer (exported React.FC<PlanningBriefingDrawerProps>)
 *   - PlanningBriefingDrawerProps
 *
 * DEPENDENCIES:
 *   - react (useRef)
 *   - @/components/ui/Sheet (Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter)
 *   - @/components/ui/Button (Button)
 *   - @/types/planning (AutomatedPlanningReport)
 *   - lucide-react (Download, ExternalLink, FileSpreadsheet, RefreshCw, AlertCircle)
 *
 * DATA FLOW:
 *   Input: isOpen, report, isGenerating, progressPct, error, pdfError, isExportingPdf,
 *     suburb, erfNumber, and callbacks (onClose, onCancel, onRetry, onExportPdf, onOpenFullStudio)
 *   Output: Accessible slide-over dialog JSX and user action callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for inline briefing workflow on /app/planning.
 * ============================================================
 */

import React, { useEffect, useRef } from 'react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import type { AutomatedPlanningReport } from '@/types/planning';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
} from 'lucide-react';

export interface PlanningBriefingDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  suburb: string;
  erfNumber?: string | null;
  report: AutomatedPlanningReport | null;
  isGenerating: boolean;
  progressPct: number;
  error: string | null;
  isExportingPdf: boolean;
  pdfError: string | null;
  onCancel: () => void;
  onRetry: () => void;
  onExportPdf: () => void;
  onOpenFullStudio: () => void;
}

export const PlanningBriefingDrawer: React.FC<PlanningBriefingDrawerProps> = ({
  isOpen,
  onClose,
  suburb,
  erfNumber,
  report,
  isGenerating,
  progressPct,
  error,
  isExportingPdf,
  pdfError,
  onCancel,
  onRetry,
  onExportPdf,
  onOpenFullStudio,
}) => {
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen && typeof document !== 'undefined') {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body) {
        triggerRef.current = active;
      }
    }
  }, [isOpen]);

  const contextLabel = erfNumber ? `${suburb} • Erf ${erfNumber}` : suburb;

  return (
    <Sheet
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <SheetContent
        side="right"
        aria-modal="true"
        onCloseAutoFocus={(event) => {
          const target = triggerRef.current;
          if (target && target.isConnected && !target.hasAttribute('disabled')) {
            event.preventDefault();
            target.focus();
          }
        }}
        className="w-full sm:w-[540px] sm:max-w-[92vw] p-0 flex flex-col overflow-hidden"
      >
        <SheetHeader className="px-5 py-4 pr-14 border-b border-border-default bg-elevated text-left shrink-0 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 font-mono">
            Advisory Planning Dossier — Not Statutory Approval
          </span>
          <SheetTitle className="text-base font-bold text-fg-primary leading-snug">
            {report && !isGenerating ? report.title : 'Advisory Planning Briefing'}
          </SheetTitle>
          <SheetDescription className="text-xs text-fg-secondary">
            {report && !isGenerating
              ? `${contextLabel} • Compiled ${report.createdAt}`
              : `Context: ${contextLabel}`}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {isGenerating && (
            <div
              role="status"
              aria-live="polite"
              className="p-4 rounded-xl border border-border-default bg-muted/40 text-xs space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-fg-primary">
                  Compiling advisory briefing for {suburb}…
                </span>
                <span className="font-mono text-fg-secondary">{progressPct}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Briefing compilation progress"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 rounded-full bg-muted overflow-hidden"
              >
                <div
                  className="h-full bg-primary-500 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={onCancel}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {error && !isGenerating && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-state-error/40 bg-state-error/5 text-xs space-y-3"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-state-error shrink-0 mt-0.5" aria-hidden />
                <div className="space-y-1">
                  <p className="font-bold text-fg-primary">Briefing failed</p>
                  <p className="text-fg-secondary">{error}</p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onRetry}
                className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                Retry compilation
              </Button>
            </div>
          )}

          {pdfError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/5 px-3.5 py-2.5 text-xs text-state-error"
            >
              PDF export failed: {pdfError}
            </div>
          )}

          {!isGenerating && !error && !report && (
            <div
              role="status"
              className="p-4 rounded-xl border border-dashed border-border-default text-xs text-fg-secondary space-y-3"
            >
              <p>
                No compiled advisory briefing is currently open for {suburb}.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={onRetry}
                className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                Compile Advisory Brief
              </Button>
            </div>
          )}

          {report && !isGenerating && (
            <div className="space-y-4">
              <section className="space-y-2 text-xs leading-relaxed">
                <h3 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                  Executive Planning Summary (Advisory)
                </h3>
                <p className="text-fg-secondary bg-muted/40 p-3.5 rounded-xl border border-border-default">
                  {report.executiveSummary}
                </p>
              </section>

              <section className="space-y-2 text-xs">
                <h3 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                  Spatial Findings & Policy Recommendations
                </h3>
                <ul className="list-disc pl-5 space-y-1.5 text-fg-secondary">
                  {report.spatialFindings.map((finding, idx) => (
                    <li key={idx}>{finding}</li>
                  ))}
                </ul>
              </section>

              {report.statutoryRuleSummary && (
                <section className="space-y-2 text-xs leading-relaxed">
                  <h3 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                    Statutory Rule Summary
                  </h3>
                  <p className="text-fg-secondary bg-muted/40 p-3.5 rounded-xl border border-border-default">
                    {report.statutoryRuleSummary}
                  </p>
                </section>
              )}

              <details className="rounded-xl border border-border-default bg-elevated p-3.5 text-xs">
                <summary className="cursor-pointer font-bold text-fg-primary min-h-[44px] flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
                  Evidence citations: sources, custodians, dates ({report.evidenceCitations.length})
                </summary>
                <ul className="mt-2 space-y-1.5 text-[11px] text-fg-secondary">
                  {report.evidenceCitations.map((cit, idx) => (
                    <li key={idx}>
                      Source: {cit.sourceName} • Custodian: {cit.custodian} • Date: {cit.date} • License: {cit.license}
                    </li>
                  ))}
                  <li className="text-surface-400">
                    Compiled: {report.createdAt} • Advisory dossier only, not statutory approval.
                  </li>
                </ul>
              </details>
            </div>
          )}
        </div>

        <SheetFooter className="px-5 py-3.5 border-t border-border-default bg-elevated flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onOpenFullStudio}
            className="min-h-[44px] text-xs font-semibold text-primary-600 dark:text-primary-400 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <ExternalLink className="w-3.5 h-3.5 mr-1.5" aria-hidden />
            Open Automated Reports Studio
          </Button>

          {report && !isGenerating && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={isExportingPdf}
              onClick={onExportPdf}
              className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden />
              {isExportingPdf ? 'Exporting PDF…' : 'Print / Export PDF'}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
};
