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
import React, { useEffect, useId, useState } from 'react';
import { ConfidenceCategory } from '../../types/valuation';
import { cn } from '../../lib/utils';
import { ShieldCheck, ShieldAlert, Shield } from 'lucide-react';

interface Props {
  score: number | null;
  category: ConfidenceCategory | null;
}

export const ConfidenceScoreBadge: React.FC<Props> = ({ score, category }) => {
  const tooltipId = useId();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);

  const isTooltipOpen = (isHovered || isFocused) && !isDismissed;

  useEffect(() => {
    if (!isTooltipOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDismissed(true);
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isTooltipOpen]);

  if (score === null || category === null) return null;

  const bgStyles = {
    High: 'bg-state-success-bg text-state-success border-state-success-border',
    Moderate: 'bg-state-warning-bg text-state-warning border-state-warning-border',
    Low: 'bg-state-error-bg text-state-error border-state-error-border'
  };

  const Icons = {
    High: ShieldCheck,
    Moderate: Shield,
    Low: ShieldAlert
  };

  const Icon = Icons[category];

  return (
    <div
      className="group relative inline-block"
      onMouseEnter={() => {
        setIsHovered(true);
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        if (!isFocused) {
          setIsDismissed(false);
        }
      }}
      onFocus={() => {
        setIsFocused(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
          if (!isHovered) {
            setIsDismissed(false);
          }
        }
      }}
    >
      <button
        type="button"
        aria-describedby={tooltipId}
        className={cn(
          "flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
          bgStyles[category]
        )}
      >
        <Icon className="w-3 h-3" />
        <span>{category} ({score}%)</span>
      </button>
      <div
        id={tooltipId}
        role="tooltip"
        className={cn(
          "absolute top-full right-0 pt-1 w-48 z-10 transition-opacity",
          isDismissed
            ? "opacity-0 invisible pointer-events-none"
            : "opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible pointer-events-auto"
        )}
      >
        <div className="bg-surface-900 text-white text-[10px] p-2 rounded shadow-lg">
          This score indicates how reliable the estimated property value is based on available data.
        </div>
      </div>
    </div>
  );
};
