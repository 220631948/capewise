/**
 * ============================================================
 * FILE: src/components/valuation/ConfidenceScoreBadge.tsx
 * PURPOSE:
 *   Renders a compact confidence badge for an estimated property
 *   value, color-coded by High/Moderate/Low category. Provides a
 *   hover tooltip explaining that the score reflects estimate
 *   reliability based on available data.
 *
 * RESPONSIBILITIES:
 *   - Display the confidence category and percentage score
 *   - Color-code the badge by confidence tier
 *   - Show an explanatory tooltip on hover
 *
 * ARCHITECTURE ROLE:
 *   Presentational component used inside the valuation panels to
 *   communicate estimate reliability at a glance.
 *
 * KEY ELEMENTS:
 *   - ConfidenceScoreBadge (React.FC component)
 *
 * DEPENDENCIES:
 *   - lucide-react icons (ShieldCheck, ShieldAlert, Shield)
 *   - src/types/valuation (ConfidenceCategory)
 *   - src/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     score: number | null, category: ConfidenceCategory | null
 *   Output:
 *     Rendered badge div (or null when score/category are null)
 *
 * CHANGE NOTES:
 *   - Returns null when either prop is null.
 *
 * AI AGENT NOTES:
 *   - Styling is driven by the bgStyles and Icons lookup maps.
 * ============================================================
 */
import React from 'react';
import { ConfidenceCategory } from '../../types/valuation';
import { cn } from '../../lib/utils';
import { ShieldCheck, ShieldAlert, Shield } from 'lucide-react';

interface Props {
  score: number | null;
  category: ConfidenceCategory | null;
}

export const ConfidenceScoreBadge: React.FC<Props> = ({ score, category }) => {
  if (score === null || category === null) return null;

  const bgStyles = {
    High: 'bg-state-success-bg text-state-success border-state-success-border',
    Moderate: 'bg-state-warning-bg text-state-warning border-state-warning-border',
    Low: 'bg-state-error-bg text-state-error border-state-error-border',
  };

  const Icons = {
    High: ShieldCheck,
    Moderate: Shield,
    Low: ShieldAlert,
  };

  const Icon = Icons[category];

  return (
    <div className="group relative">
      <div
        className={cn(
          'flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase',
          bgStyles[category]
        )}
      >
        <Icon className="w-3 h-3" />
        <span>
          {category} ({score}%)
        </span>
      </div>
      <div className="absolute top-full right-0 mt-1 w-48 bg-surface-900 text-white text-[10px] p-2 rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity z-10 pointer-events-none">
        This score indicates how reliable the estimated property value is based on available data.
      </div>
    </div>
  );
};
