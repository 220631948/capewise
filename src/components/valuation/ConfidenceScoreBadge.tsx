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
 *   - 2026-12-24: Converted badge trigger to a keyboard-focusable button wrapped in
 *     Radix Tooltip (WCAG 2.2 SC 1.4.13, SC 2.1.1).
 *
 * AI AGENT NOTES:
 *   - Styling is driven by the bgStyles and Icons lookup maps.
 * ============================================================
 */
import React from 'react';
import { ConfidenceCategory } from '../../types/valuation';
import { cn } from '../../lib/utils';
import { ShieldCheck, ShieldAlert, Shield } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/Tooltip';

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
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            bgStyles[category]
          )}
        >
          <Icon className="w-3 h-3" aria-hidden="true" />
          <span>
            {category} ({score}%)
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="max-w-48 text-[10px]">
        This score indicates how reliable the estimated property value is based on available data.
      </TooltipContent>
    </Tooltip>
  );
};
