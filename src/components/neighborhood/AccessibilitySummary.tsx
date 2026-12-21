/**
 * ============================================================
 * FILE: src/components/neighborhood/AccessibilitySummary.tsx
 * PURPOSE:
 *   Accessibility summary indicator card for CapeWise Neighborhood
 *   Profile & Accessibility Intelligence. Presents nearest proximity
 *   indicators across canonical categories, strict route unavailability
 *   notices, and Cape Town transit reality caveats.
 *
 * RESPONSIBILITIES:
 *   - Render nearest proximity indicator per category (distance in meters)
 *   - Display explicit route unavailability reason (no fabricated routes)
 *   - Render Cape Town public transit reality caveats (minibus taxi notes)
 *   - Comply with dark-mode surfaces and Tailwind v4 design tokens
 *
 * ARCHITECTURE ROLE:
 *   Sub-component rendered inside NeighborhoodProfile.tsx.
 *
 * KEY ELEMENTS:
 *   - AccessibilitySummary component
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - src/types/neighborhood (NearestCategoryIndicator, CategorySummary)
 *   - src/services/neighborhood/categoryMap (CATEGORY_LABELS)
 *
 * DATA FLOW:
 *   Input: nearestIndicators array, categorySummaries array
 *   Output: Rendered UI card
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation per Slice 3 requirements.
 *     Zero composite scores; raw proximity indicators only.
 *
 * AI AGENT NOTES:
 *   - Follows AGENTS.md §9 design tokens (surface-*, primary-*, state-*).
 * ============================================================
 */

import React from 'react';
import {
  ShieldAlert,
  GraduationCap,
  Stethoscope,
  Train,
  Trees,
  ShoppingBag,
  Utensils,
  Landmark,
  Dumbbell,
  AlertTriangle,
  Info,
  Route,
} from 'lucide-react';
import { NearestCategoryIndicator, CategorySummary } from '../../types/neighborhood';
import { AmenityCategory } from '../../services/neighborhood/categoryMap';

interface AccessibilitySummaryProps {
  indicators: NearestCategoryIndicator[];
  summaries: CategorySummary[];
  className?: string;
}

const CATEGORY_ICONS: Record<AmenityCategory, React.ComponentType<{ className?: string }>> = {
  education: GraduationCap,
  healthcare: Stethoscope,
  public_transport: Train,
  parks: Trees,
  shopping: ShoppingBag,
  food: Utensils,
  government: Landmark,
  recreation: Dumbbell,
  emergency_services: AlertTriangle,
};

export const AccessibilitySummary: React.FC<AccessibilitySummaryProps> = ({
  indicators,
  summaries,
  className = '',
}) => {
  const transitSummary = summaries.find((s) => s.category === 'public_transport');

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Category Proximity Grid */}
      <div className="bg-surface-50 dark:bg-surface-900/60 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
        <div className="flex items-center gap-2 mb-3">
          <ShieldAlert className="w-4 h-4 text-primary-500" />
          <h5 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-widest leading-none">
            Proximity & Accessibility Indicators
          </h5>
        </div>
        <p className="text-xs text-surface-500 dark:text-surface-400 mb-3 leading-relaxed">
          Straight-line geodesic distance computed via Turf.js on WGS84 coordinates. No weighted
          composite score is computed in v1 to ensure transparent, audit-ready indicators.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {indicators.map((ind) => {
            const Icon = CATEGORY_ICONS[ind.category] || Info;
            return (
              <div
                key={ind.category}
                className="flex items-center justify-between p-2.5 rounded-lg bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200/50 dark:border-surface-700/50"
              >
                <div className="flex items-center gap-2 min-w-0 pr-2">
                  <Icon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-surface-800 dark:text-surface-200 truncate">
                      {ind.label}
                    </p>
                    <p className="text-[10px] text-surface-500 dark:text-surface-400 truncate">
                      {ind.nearestPlaceName || 'None within buffer'}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[11px] font-mono font-medium text-surface-900 dark:text-surface-100">
                    {ind.straightLineDistanceMeters !== null
                      ? `${ind.straightLineDistanceMeters}m`
                      : '—'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Routes API Notice */}
      <div className="flex items-start gap-2.5 p-3 rounded-lg bg-surface-100 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-300">
        <Route className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" />
        <div className="text-xs leading-relaxed">
          <span className="font-semibold text-surface-800 dark:text-surface-200">
            Route Distance:
          </span>{' '}
          Turn-by-turn route calculations are currently unconfigured on this environment (
          <code className="px-1 py-0.5 bg-surface-200 dark:bg-surface-700 rounded text-[10px]">
            routes_api_unconfigured
          </code>
          ). Distances represent exact straight-line geodesic measurements.
        </div>
      </div>

      {/* Cape Town Transit Reality Caveat */}
      {transitSummary?.caveat && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300">
          <Info className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <span className="font-semibold">Cape Town Transit Coverage Note:</span>{' '}
            {transitSummary.caveat}
          </div>
        </div>
      )}
    </div>
  );
};
