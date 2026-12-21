/**
 * ============================================================
 * FILE: src/components/transactions/TransactionAnomalyPanel.tsx
 * PURPOSE:
 *   Displays an automated transaction-screening result for a
 *   property from a TransactionAnomalyResult. Renders severity,
 *   flagged reasons, confidence, and a manual-review disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Render anomaly severity with icon and styling
 *   - List flagged reasons with codes and descriptions
 *   - Show confidence badge, score, and evaluation timestamp
 *
 * ARCHITECTURE ROLE:
 *   Presentational panel in the property insight stack; surfaces
 *   statistical/temporal anomaly flags for manual file review.
 *
 * KEY ELEMENTS:
 *   - TransactionAnomalyPanel component (props: anomaly, className)
 *   - getSeverityStyles / getSeverityIcon helpers for AnomalySeverity
 *
 * DEPENDENCIES:
 *   - TransactionAnomalyResult, AnomalySeverity types (../../types/anomaly)
 *   - ConfidenceScoreBadge (../valuation/ConfidenceScoreBadge)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     TransactionAnomalyResult (severity, reasons, confidence, score, evaluatedAt)
 *   Output:
 *     Rendered screening card with flags and metadata
 *
 * CHANGE NOTES:
 *   - Flags indicate anomalies only; they do not prove irregularity
 *     or fraud
 * ============================================================
 */
import React from 'react';
import { TransactionAnomalyResult, AnomalySeverity } from '../../types/anomaly';
import { ActivitySquare, AlertOctagon, HelpCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { ConfidenceScoreBadge } from '../valuation/ConfidenceScoreBadge';

interface Props {
  anomaly: TransactionAnomalyResult;
  className?: string;
}

export const TransactionAnomalyPanel: React.FC<Props> = ({ anomaly, className }) => {
  const getSeverityStyles = (severity: AnomalySeverity) => {
    switch (severity) {
      case 'Critical':
        return 'bg-state-error-bg text-state-error border-state-error-border';
      case 'High':
        return 'bg-state-warning-bg text-state-warning border-state-warning-border';
      case 'Medium':
        return 'bg-state-warning-bg text-state-warning border-state-warning-border';
      case 'Low':
        return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    }
  };

  const getSeverityIcon = (severity: AnomalySeverity) => {
    if (severity === 'Critical' || severity === 'High') {
      return <AlertOctagon className="w-5 h-5 text-state-error" />;
    }
    return <ActivitySquare className="w-5 h-5 text-state-warning" />;
  };

  return (
    <div className={cn('bg-surface-50 p-4 rounded-lg border border-surface-200 mt-4', className)}>
      <div className="flex items-start justify-between mb-3">
        <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider flex items-center gap-1.5">
          <ActivitySquare className="h-3 w-3" /> Transaction Screening
        </span>
        <ConfidenceScoreBadge
          score={anomaly.confidence}
          category={
            anomaly.confidence >= 80 ? 'High' : anomaly.confidence >= 50 ? 'Moderate' : 'Low'
          }
        />
      </div>

      <div className="flex items-center gap-3 mb-4">
        {getSeverityIcon(anomaly.severity)}
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-surface-900 leading-none">
              Unusual Pattern Detected
            </span>
          </div>
          <p className="text-[10px] text-surface-500 mt-0.5">
            Automated algorithmic flag based on record history.
          </p>
        </div>
        <div
          className={cn(
            'ml-auto px-2 py-1 rounded border text-[10px] font-bold uppercase',
            getSeverityStyles(anomaly.severity)
          )}
        >
          {anomaly.severity} Priority
        </div>
      </div>

      <div className="space-y-2 mb-3">
        {anomaly.reasons.map((r) => (
          <div
            key={r.code}
            className="bg-surface-50 border border-surface-200 rounded p-2.5 flex items-start gap-2 shadow-sm"
          >
            <div className="mt-0.5">
              <div className="h-2 w-2 rounded-full bg-state-warning" />
            </div>
            <div>
              <p className="text-xs font-semibold text-surface-800">{r.code.replace(/_/g, ' ')}</p>
              <p className="text-[10px] text-surface-500 mt-0.5 leading-relaxed">{r.description}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 p-2.5 bg-surface-50 border border-surface-200 rounded flex gap-2">
        <HelpCircle className="w-3.5 h-3.5 text-surface-400 mt-0.5 shrink-0" />
        <p className="text-[10px] text-surface-500 leading-relaxed">
          <strong className="block text-surface-600 mb-0.5">
            Automated Screening Notification
          </strong>
          These flags indicate statistical or temporal anomalies in the cadastral/transaction
          dataset. They do not constitute proof of irregularity or fraud, and are intended solely to
          assist in prioritizing manual file reviews.
        </p>
      </div>

      <div className="mt-3 pt-2 pl-1 border-t border-surface-200 flex justify-between items-center">
        <span className="text-[9px] text-surface-400">Score: {anomaly.score}/100</span>
        <span className="text-[9px] text-surface-400">
          {new Date(anomaly.evaluatedAt).toLocaleString()}
        </span>
      </div>
    </div>
  );
};
