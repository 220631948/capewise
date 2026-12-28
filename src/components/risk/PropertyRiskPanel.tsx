/**
 * ============================================================
 * FILE: src/components/risk/PropertyRiskPanel.tsx
 * PURPOSE:
 *   Renders a risk intelligence profile for a property from a
 *   computed PropertyRiskResult. Visualizes the total score as a
 *   semicircle gauge, lists sub-scores and factors, and flags
 *   missing data and elevated-risk warnings.
 *
 * RESPONSIBILITIES:
 *   - Render score gauge with band-colored styling
 *   - List per-category sub-scores and contributing factors
 *   - Surface missing-data gaps and high/critical risk warnings
 *
 * ARCHITECTURE ROLE:
 *   Presentational panel in the property insight stack; consumes
 *   risk scoring results produced by the risk analysis layer.
 *
 * KEY ELEMENTS:
 *   - PropertyRiskPanel component (props: risk, className)
 *   - formatRiskSubScoreDisplay(sub): maps score === null to 'Unknown / Not Assessed'
 *   - getBandStyles / getBandColor helpers for RiskBand mapping
 *   - Deterministic SVG semicircle gauge (zero-overhead, no ResizeObserver)
 *
 * DEPENDENCIES:
 *   - PropertyRiskResult, RiskBand, RiskSubScore types (../../types/risk)
 *   - ConfidenceScoreBadge (../valuation/ConfidenceScoreBadge)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     PropertyRiskResult (totalScore, band, subScores, missingData)
 *   Output:
 *     Rendered gauge, sub-score list, and warnings
 *
 * CHANGE NOTES:
 *   - 2026-11-11 (Priority 1B Truth Hygiene): Added formatRiskSubScoreDisplay helper for
 *     null/Unknown sub-scores (Services Risk) and migrated light/dark text token off white.
 *   - Replaced Recharts PieChart/ResponsiveContainer with native SVG semicircle
 *     gauge to eliminate React error #185 layout loops inside drawers and modals
 *   - Automated score based on available spatial data; not a
 *     substitute for professional assessments
 *   - 2026-12-26: Wrapped native SVG risk gauge in AccessibleChartContainer (w-48 h-28) with aria-hidden="true" on inner SVG.
 * ============================================================
 */
import React from 'react';
import { PropertyRiskResult, RiskBand, RiskSubScore } from '../../types/risk';
import { ShieldAlert, Info, AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { ConfidenceScoreBadge } from '../valuation/ConfidenceScoreBadge';
import { AccessibleChartContainer } from '../ui/AccessibleChartContainer';

export interface FormattedRiskSubScoreDisplay {
  labelText: string;
  scoreText: string;
  badgeClass: string;
  barClass: string;
}

/**
 * Formats a risk sub-score uniformly for panels and detail views.
 * Uses base surface-* tokens without inverted dark overrides because
 * src/index.css automatically inverts surface-* tokens under .dark.
 */
export function formatRiskSubScoreDisplay(sub: RiskSubScore): FormattedRiskSubScoreDisplay {
  if (sub.label === 'Unknown' || sub.score === null) {
    return {
      labelText: 'Unknown / Not Assessed',
      scoreText: 'Unknown / Not Assessed',
      badgeClass: 'bg-surface-100 text-surface-700 border-surface-300',
      barClass: 'bg-surface-400',
    };
  }

  switch (sub.label) {
    case 'Critical':
      return {
        labelText: sub.label,
        scoreText: `${sub.score}/100`,
        badgeClass: 'bg-state-error-bg text-state-error border-state-error-border',
        barClass: 'bg-state-error',
      };
    case 'High':
      return {
        labelText: sub.label,
        scoreText: `${sub.score}/100`,
        badgeClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
        barClass: 'bg-state-error',
      };
    case 'Moderate':
      return {
        labelText: sub.label,
        scoreText: `${sub.score}/100`,
        badgeClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
        barClass: 'bg-state-warning',
      };
    case 'Low':
    default:
      return {
        labelText: sub.label,
        scoreText: `${sub.score}/100`,
        badgeClass: 'bg-state-success-bg text-state-success border-state-success-border',
        barClass: 'bg-state-success',
      };
  }
}

interface Props {
  risk: PropertyRiskResult;
  className?: string;
}

export const PropertyRiskPanel: React.FC<Props> = ({ risk, className }) => {
  const getBandStyles = (band: RiskBand | 'Unknown') => {
    switch (band) {
      case 'Critical': return 'bg-state-error-bg text-state-error border-state-error-border';
      case 'High': return 'bg-state-warning-bg text-state-warning border-state-warning-border';
      case 'Moderate': return 'bg-state-warning-bg text-state-warning border-state-warning-border';
      case 'Low': return 'bg-state-success-bg text-state-success border-state-success-border';
      case 'Unknown': return 'bg-surface-100 text-surface-700 border-surface-300';
    }
  };

  const getBandColor = (band: RiskBand) => {
    switch (band) {
      case 'Critical': return '#dc2626';
      case 'High': return '#ea580c';
      case 'Moderate': return '#d97706';
      case 'Low': return '#059669';
      default: return '#cbd5e1';
    }
  };

  // Setup gauge data (0-100 mapping)
  const score = Math.max(0, Math.min(100, risk.totalScore));
  const arcLength = 235.62; // Math.PI * 75 radius
  const strokeOffset = arcLength * (1 - score / 100);

  return (
    <div className={cn("bg-surface-50 p-6 rounded-xl border border-surface-200 shadow-sm transition-all hover:shadow-md", className)}>
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-caption uppercase font-black text-surface-600 tracking-[0.15em] flex items-center gap-2">
          <ShieldAlert className="h-3.5 w-3.5 text-primary-500" /> 
          Risk Intelligence Profile
        </h3>
        <ConfidenceScoreBadge 
          score={risk.confidenceScore} 
          category={risk.confidenceBand} 
        />
      </div>

      <div className="flex flex-col items-center mb-6 relative">
        <div className="w-48 h-28 relative flex items-end justify-center">
          <AccessibleChartContainer
            label="Property risk score gauge"
            summary={`Score ${risk.totalScore} out of 100, ${risk.band} Risk.`}
            className="w-48 h-28"
          >
            <svg viewBox="0 0 200 115" className="w-full h-full overflow-visible" aria-hidden="true">
              {/* Background Arc */}
              <path
                d="M 25 105 A 75 75 0 0 1 175 105"
                fill="none"
                stroke="currentColor"
                className="text-surface-200 dark:text-surface-700"
                strokeWidth="16"
                strokeLinecap="round"
              />
              {/* Progress Arc */}
              <path
                d="M 25 105 A 75 75 0 0 1 175 105"
                fill="none"
                stroke={getBandColor(risk.band)}
                strokeWidth="16"
                strokeLinecap="round"
                strokeDasharray={arcLength}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-700 ease-out"
              />
            </svg>
          </AccessibleChartContainer>
          
          <div className="absolute bottom-0 text-center flex flex-col items-center">
            <div className="text-3xl font-black text-surface-900 leading-none font-mono">{risk.totalScore}</div>
            <div className={cn("px-2 py-0.5 mt-1 rounded border text-caption font-bold uppercase tracking-wider", getBandStyles(risk.band))}>
              {risk.band} Risk
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-3 mt-6">
        {risk.subScores.map(sub => {
          const display = formatRiskSubScoreDisplay(sub);
          return (
            <div key={sub.category} className="bg-surface-50 border border-surface-100 rounded p-2">
              <div className="flex justify-between items-center mb-1 gap-2">
                <span className="text-xs font-semibold text-surface-800">{sub.category}</span>
                <span className={cn("text-caption px-1.5 py-0.5 rounded border font-bold uppercase shrink-0", display.badgeClass)}>
                  {display.labelText}
                </span>
              </div>
              {sub.factors.map((f, i) => (
                <p key={i} className="text-caption text-surface-500 flex items-start gap-1 mt-0.5">
                  <span className="text-surface-300 mt-0.5">•</span> {f}
                </p>
              ))}
            </div>
          );
        })}
      </div>

      {risk.missingData.length > 0 && (
         <div className="mt-4 p-3 bg-surface-50 border border-surface-100 rounded-lg flex gap-3">
           <Info className="w-4 h-4 text-surface-400 mt-0.5 shrink-0" />
           <div>
             <p className="text-caption font-black text-surface-500 uppercase tracking-wider mb-0.5">Observation Gaps</p>
             <p className="text-caption text-surface-400 leading-tight">
               Primary metrics for <span className="font-medium text-surface-600">{risk.missingData.join(', ')}</span> are currently unverified for this precinct.
             </p>
           </div>
         </div>
      )}

      {risk.band === 'High' || risk.band === 'Critical' ? (
         <div className="mt-3 p-2 bg-state-error-bg border border-state-error-border rounded flex gap-2">
           <AlertTriangle className="w-3.5 h-3.5 text-state-error mt-0.5 shrink-0" />
           <p className="text-caption text-state-error">
             This property exhibits elevated risk factors. Comprehensive professional assessment is advised before development or transaction.
           </p>
         </div>
      ) : null}
      
      <p className="text-caption text-surface-400 mt-3 pt-3 border-t border-surface-200">
        This is an automated scoring based on available spatial data (e.g. flood areas, zoning). It does not substitute professional environmental or engineering assessments.
      </p>
    </div>
  );
};
