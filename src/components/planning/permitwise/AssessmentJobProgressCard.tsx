/**
 * ============================================================
 * FILE: src/components/planning/permitwise/AssessmentJobProgressCard.tsx
 * PURPOSE:
 *   Visual progress card component for asynchronous PermitWise feasibility
 *   evaluations (PBI-034 / FEAT-PERM-001). Renders a multi-stage execution
 *   pipeline with live telemetry, progress bar, and WCAG AA contrast.
 *
 * ARCHITECTURE ROLE:
 *   UI telemetry component rendered inside the Planning Drawer, Parcel Details
 *   page, and site assembly tools while multi-second GIS calculations run in
 *   the background.
 *
 * DESIGN TOKENS:
 *   Adheres strictly to surface-50..900 tokens (no surface-950 in authenticated views).
 *
 * CHANGE NOTES:
 *   - 2026-10-31: Authored for PBI-034 under QDR-107.
 * ============================================================
 */

import React from 'react';
import {
  Loader2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Layers,
  FileText,
  ShieldCheck,
  Scale,
  Sparkles,
} from 'lucide-react';
import type {
  PermitwiseJobStatus,
  PermitwiseJobStage,
} from '@/services/permitwise/PermitwiseJobService';

export interface AssessmentJobProgressCardProps {
  status: PermitwiseJobStatus | 'IDLE';
  currentStage: PermitwiseJobStage | 'IDLE';
  progressPercent: number;
  jobId?: string | null;
  error?: string | null;
  onCancel?: () => void;
  onRetry?: () => void;
  className?: string;
}

interface StageStep {
  key: PermitwiseJobStage;
  label: string;
  icon: React.ReactNode;
}

const STAGES: StageStep[] = [
  { key: 'CADASTRE_LOOKUP', label: 'Cadastre Lookup', icon: <Layers className="w-3.5 h-3.5" /> },
  { key: 'ZONING_RULES', label: 'DMS 2015 Zoning', icon: <FileText className="w-3.5 h-3.5" /> },
  { key: 'STATUTORY_BLOCKERS', label: 'Statutory Gates', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  { key: 'DEPARTURE_EVAL', label: 'Section 42 Variances', icon: <Scale className="w-3.5 h-3.5" /> },
  { key: 'SYNTHESIS', label: 'Score Synthesis', icon: <Sparkles className="w-3.5 h-3.5" /> },
];

export const AssessmentJobProgressCard: React.FC<AssessmentJobProgressCardProps> = ({
  status,
  currentStage,
  progressPercent,
  jobId,
  error,
  onCancel,
  onRetry,
  className = '',
}) => {
  if (status === 'IDLE') return null;

  const isRunning = status === 'RUNNING' || status === 'QUEUED';
  const isCompleted = status === 'COMPLETED';
  const isFailed = status === 'FAILED';

  const getStageIndex = (stage: PermitwiseJobStage | 'IDLE') => {
    return STAGES.findIndex((s) => s.key === stage);
  };

  const currentStageIndex = getStageIndex(currentStage);

  return (
    <div
      className={`rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 p-4 shadow-sm transition-all ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          {isRunning && <Loader2 className="w-4 h-4 text-brand-600 dark:text-brand-400 animate-spin" />}
          {isCompleted && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          {isFailed && <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
          <div>
            <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100 uppercase tracking-wide">
              {isRunning && 'Calculating Permitting Feasibility...'}
              {isCompleted && 'Feasibility Assessment Complete'}
              {isFailed && 'Assessment Failed'}
            </h4>
            {jobId && (
              <p className="text-[10px] text-surface-500 dark:text-surface-400 font-mono">
                Job ID: {jobId}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
              <Clock className="w-3 h-3" />
              Processing
            </span>
          )}
          {isRunning && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="text-[11px] text-surface-500 hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200 transition-colors"
            >
              Cancel
            </button>
          )}
          {isFailed && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-2 py-1 rounded bg-brand-600 text-white text-[11px] font-medium hover:bg-brand-700 transition-colors"
            >
              Retry
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full bg-surface-200 dark:bg-surface-700 rounded-full h-1.5 mb-3 overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            isFailed
              ? 'bg-rose-500'
              : isCompleted
              ? 'bg-emerald-500'
              : 'bg-brand-600 dark:bg-brand-400'
          }`}
          style={{ width: `${Math.max(5, Math.min(100, progressPercent))}%` }}
        />
      </div>

      {/* Multi-Stage Pipeline Telemetry */}
      <div className="grid grid-cols-5 gap-1 pt-1">
        {STAGES.map((stage, idx) => {
          const isPast = isCompleted || (isRunning && idx < currentStageIndex);
          const isCurrent = isRunning && idx === currentStageIndex;

          return (
            <div
              key={stage.key}
              className={`flex flex-col items-center text-center p-1 rounded-md transition-colors ${
                isCurrent
                  ? 'bg-surface-200/70 dark:bg-surface-700/70 text-brand-700 dark:text-brand-300 font-semibold'
                  : isPast
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-surface-400 dark:text-surface-500'
              }`}
            >
              <div className="mb-1">
                {isPast ? <CheckCircle2 className="w-3.5 h-3.5" /> : stage.icon}
              </div>
              <span className="text-[9px] leading-tight line-clamp-1">{stage.label}</span>
            </div>
          );
        })}
      </div>

      {/* Error Message if failed */}
      {isFailed && error && (
        <div className="mt-3 p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-xs">
          {error}
        </div>
      )}
    </div>
  );
};
