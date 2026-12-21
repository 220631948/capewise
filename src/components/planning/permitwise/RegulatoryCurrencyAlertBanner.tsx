/**
 * ============================================================
 * FILE: src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx
 * PURPOSE:
 *   Visual alert banner for PBI-035 (Regulatory Scheme Amendment Detection).
 *   Displays by-law currency status, summary of statutory changes, and
 *   discounted reassessment CTA (R99 vs R450).
 *
 * DESIGN TOKENS:
 *   - Strictly uses surface-50..900 tokens and WCAG AA contrast.
 *
 * CHANGE NOTES:
 *   - 2026-11-29 Wave 3 token sweep (case 2): the superseded-state action button
 *     moved from bg-white to bg-surface-50 with hover:bg-surface-100, because a
 *     hover that resolves to the same value as the rest state reads as a dead
 *     control. Classification artifact:
 *     .antigravity/waves/PALETTE-CLASSIFICATION-2026-11-29.md
 * ============================================================
 */

import React, { useState } from 'react';
import type { RegulatoryCurrencyReport } from '../../../services/permitwise/StatutoryCurrencyService';
import {
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
  ExternalLink,
  Info,
  Clock,
  ArrowRight,
} from 'lucide-react';

export interface RegulatoryCurrencyAlertBannerProps {
  report: RegulatoryCurrencyReport;
  onTriggerReassessment?: (sealId?: string) => Promise<void> | void;
  onViewSupersedingReport?: (supersededBySealId: string) => void;
  className?: string;
}

export const RegulatoryCurrencyAlertBanner: React.FC<RegulatoryCurrencyAlertBannerProps> = ({
  report,
  onTriggerReassessment,
  onViewSupersedingReport,
  className = '',
}) => {
  const [reassessing, setReassessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!report) return null;

  const handleReassess = async () => {
    if (!onTriggerReassessment) return;
    setReassessing(true);
    setErrorMsg(null);
    try {
      await onTriggerReassessment(report.sealId);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to trigger reassessment. Please try again.');
    } finally {
      setReassessing(false);
    }
  };

  // Case 1: Already superseded report
  if (report.supersededBySealId) {
    return (
      <div
        className={`rounded-xl border border-surface-300 dark:border-surface-600 bg-surface-50 dark:bg-surface-900 p-4 shadow-sm text-surface-900 dark:text-surface-50 ${className}`}
        data-testid="regulatory-currency-superseded"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-200 shrink-0 mt-0.5">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-surface-900 dark:text-surface-50">Historical Superseded Baseline</span>
                <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-200">
                  SUPERSEDED
                </span>
              </div>
              <p className="text-xs text-surface-600 dark:text-surface-300 mt-1 leading-relaxed">
                This feasibility assessment was sealed under scheme version{' '}
                <strong className="text-surface-800 dark:text-surface-100">{report.assessedSchemeVersion}</strong> and has been superseded
                by newer report <strong className="text-surface-800 dark:text-surface-100">{report.supersededBySealId}</strong>.
              </p>
            </div>
          </div>

          {onViewSupersedingReport && (
            <button
              type="button"
              onClick={() => onViewSupersedingReport(report.supersededBySealId!)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-300 dark:border-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-900 dark:text-surface-50 text-xs font-semibold shadow-sm transition-colors"
            >
              <span>View Latest Report</span>
              <ExternalLink className="w-3.5 h-3.5 text-surface-600 dark:text-surface-300" />
            </button>
          )}
        </div>
      </div>
    );
  }

  // Case 2: Statutorily Current Report
  if (report.isCurrent) {
    return (
      <div
        className={`rounded-xl border border-state-success-border bg-state-success/50 p-3.5 text-state-success ${className}`}
        data-testid="regulatory-currency-current"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-state-success shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-xs text-state-success">Statutorily Current</span>
                <span className="text-[11px] text-state-success">· {report.currentSchemeVersion}</span>
              </div>
              <p className="text-[11px] text-state-success mt-0.5">
                Evaluated against the active City of Cape Town Development Management Scheme.
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-state-success-bg text-state-success border border-state-success-border">
            VERIFIED
          </span>
        </div>
      </div>
    );
  }

  // Case 3: Amendment Detected (Needs Reassessment)
  return (
    <div
      className={`rounded-xl border border-state-warning-border bg-state-warning/60 p-4 shadow-sm text-surface-900 dark:text-surface-50 ${className}`}
      data-testid="regulatory-currency-amended"
    >
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-state-warning-bg text-state-warning shrink-0 mt-0.5">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-state-warning">By-Law Updated Since Assessment</span>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-state-warning-bg text-state-warning">
                ACTION REQUIRED
              </span>
            </div>
            <p className="text-xs text-state-warning mt-1 leading-relaxed">
              {report.amendmentTitle || 'A municipal by-law amendment has been promulgated'} (
              <span className="font-medium text-state-warning">{report.currentSchemeVersion}</span>).
            </p>
            {report.summaryOfChanges && (
              <div className="mt-1.5 flex items-start gap-1.5 text-xs text-state-warning">
                <Info className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" />
                <span>{report.summaryOfChanges}</span>
              </div>
            )}
            {errorMsg && <p className="text-xs text-state-error font-medium mt-2">{errorMsg}</p>}
          </div>
        </div>

        {onTriggerReassessment && (
          <div className="shrink-0 w-full sm:w-auto">
            <button
              type="button"
              disabled={reassessing}
              onClick={handleReassess}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-state-success-solid hover:bg-state-success-solid/90 text-white font-semibold text-xs shadow-sm transition-colors disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${reassessing ? 'animate-spin' : ''}`} />
              <span>{reassessing ? 'Enqueuing Reassessment...' : `Reassess Dossier (R${report.discountedPriceZar})`}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <p className="text-[10px] text-surface-500 text-center sm:text-right mt-1">
              Discounted from standard R450 rate
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
