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
  const transitSummary = summaries.find(s => s.category === 'public_transport');
  const hasAnyRoutedMetrics = indicators.some(
    ind => ind.routeDistanceMeters !== null && ind.routeDurationMinutes !== null
  );
  const firstUnavailableReason =
    indicators.find(ind => ind.routeUnavailableReason)?.routeUnavailableReason ??
    'routes_api_unconfigured';

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Category Proximity Grid */}
      <div className="bg-elevated/60 p-4 rounded-xl border border-border-default">
        <div className="flex items-center gap-2 mb-3">
          <ShieldAlert className="w-4 h-4 text-primary-500" />
          <h5 className="text-xs font-bold text-fg-primary uppercase tracking-widest leading-none">
            Proximity & Accessibility Indicators
          </h5>
        </div>
        <p className="text-xs text-fg-secondary mb-3 leading-relaxed">
          {hasAnyRoutedMetrics
            ? 'Shows routed travel distance and duration alongside straight-line geodesic distance.'
            : 'Straight-line geodesic distance computed via Turf.js on WGS84 coordinates. No weighted composite score is computed in v1 to ensure transparent, audit-ready indicators.'}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {indicators.map(ind => {
            const Icon = CATEGORY_ICONS[ind.category] || Info;
            const hasRoute =
              ind.routeDistanceMeters !== null && ind.routeDurationMinutes !== null;
            return (
              <div
                key={ind.category}
                className="flex items-center justify-between p-2.5 rounded-lg bg-muted/70 border border-border-default/50"
              >
                <div className="flex items-center gap-2 min-w-0 pr-2">
                  <Icon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-fg-primary truncate">
                      {ind.label}
                    </p>
                    <p className="text-[10px] text-fg-secondary truncate">
                      {ind.nearestPlaceName || 'None within buffer'}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {hasRoute ? (
                    <div className="space-y-0.5">
                      <span className="block text-[11px] font-mono font-semibold text-primary-700 dark:text-primary-300 tabular-nums">
                        {ind.routeDurationMinutes} min • {ind.routeDistanceMeters}m
                      </span>
                      <span className="block text-[10px] font-mono text-fg-secondary tabular-nums">
                        {ind.straightLineDistanceMeters !== null
                          ? `${ind.straightLineDistanceMeters}m direct`
                          : '—'}
                      </span>
                    </div>
                  ) : (
                    <span className="text-[11px] font-mono font-medium text-fg-primary tabular-nums">
                      {ind.straightLineDistanceMeters !== null
                        ? `${ind.straightLineDistanceMeters}m`
                        : '—'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Routes API Notice — shown only when routing is unavailable */}
      {!hasAnyRoutedMetrics && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-muted/40 border border-border-default text-fg-secondary">
          <Route className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <span className="font-semibold text-fg-primary">Route Distance:</span>{' '}
            Turn-by-turn route calculations are currently unavailable (
            <code className="px-1 py-0.5 bg-muted rounded text-[10px]">
              {firstUnavailableReason}
            </code>
            ). Distances represent straight-line geodesic measurements.
          </div>
        </div>
      )}

      {/* Cape Town Transit Reality Caveat */}
      {transitSummary?.caveat && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-state-warning/10 border border-state-warning/20 text-state-warning">
          <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <span className="font-semibold">Cape Town Transit Coverage Note:</span>{' '}
            {transitSummary.caveat}
          </div>
        </div>
      )}
    </div>
  );
};
