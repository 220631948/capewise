/**
 * ============================================================
 * FILE: src/components/valuation/ConfidenceScoreBadge.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
    High: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Moderate: 'bg-amber-50 text-amber-700 border-amber-200',
    Low: 'bg-red-50 text-red-700 border-red-200'
  };

  const Icons = {
    High: ShieldCheck,
    Moderate: Shield,
    Low: ShieldAlert
  };

  const Icon = Icons[category];

  return (
    <div className="group relative">
      <div className={cn("flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase", bgStyles[category])}>
        <Icon className="w-3 h-3" />
        <span>{category} ({score}%)</span>
      </div>
      <div className="absolute top-full right-0 mt-1 w-48 bg-surface-900 text-white text-[10px] p-2 rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity z-10 pointer-events-none">
        This score indicates how reliable the estimated property value is based on available data.
      </div>
    </div>
  );
};
