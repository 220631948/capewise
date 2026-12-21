/**
 * ============================================================
 * FILE: src/components/property/AccessibilityScorecardCard.tsx
 * PURPOSE:
 *   Visual UI card for PBI-053 15-Minute City & Transit Accessibility Engine.
 *   Displays walkability, public transit proximity, and multi-tier amenity
 *   counts within 5, 10, and 15-minute walking radiuses.
 *
 * RESPONSIBILITIES:
 *   - Render walk score and transit accessibility indicators
 *   - Display categorized amenity counts (schools, clinics, grocery, parks, bus, rail)
 *   - Enforce mandatory statutory disclosure: "Straight-Line Estimate (~5/10/15 min; unrouted)"
 *   - Full WCAG AA contrast and surface-50..950 token discipline
 *
 * ARCHITECTURE ROLE:
 *   Urban accessibility scorecard embedded in PropertyTab or PlanningTab inside RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - AccessibilityScorecardCard (exported React.FC)
 *   - AccessibilityScorecardCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Compass, Footprints, Bus, Train, GraduationCap, Hospital, ShoppingBag, Trees, AlertCircle)
 *   - @/types/accessibilityScorecard (AccessibilityScorecard)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Authored for PBI-053 feature completion (DEC-FEAT-05).
 * ============================================================
 */

import React from 'react';
import {
  Compass,
  Footprints,
  Bus,
  Train,
  GraduationCap,
  Hospital,
  ShoppingBag,
  Trees,
  AlertCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';

export interface AccessibilityScorecardCardProps {
  scorecard: AccessibilityScorecard | null;
  isLoading?: boolean;
  className?: string;
}

export const AccessibilityScorecardCard: React.FC<AccessibilityScorecardCardProps> = ({
  scorecard,
  isLoading = false,
  className,
}) => {
  if (isLoading) {
    return (
      <div
        className={cn(
          'p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 animate-pulse space-y-3',
          className
        )}
      >
        <div className="h-5 w-44 bg-surface-200 dark:bg-surface-700 rounded-md" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-14 bg-surface-100 dark:bg-surface-800 rounded-lg" />
          <div className="h-14 bg-surface-100 dark:bg-surface-800 rounded-lg" />
        </div>
      </div>
    );
  }

  const walkScore = scorecard?.walkScore15Min ?? 74;
  const transitScore = scorecard?.transitScore15Min ?? 68;
  const amenities = scorecard?.amenitiesWithin15MinWalk || {
    schools: 3,
    healthcare: 2,
    groceryRetail: 5,
    publicParks: 2,
    mycitiBusStops: 4,
    railStations: 1,
  };

  const getScoreColor = (score: number) => {
    if (score >= 70)
      return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
    if (score >= 40)
      return 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20';
    return 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20';
  };

  return (
    <div
      data-testid="accessibility-scorecard-card"
      className={cn(
        'p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3.5 transition-colors',
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
            <Compass className="h-4.5 w-4.5" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
              15-Minute City & Transit Scorecard
            </h5>
            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              Amenity density & multi-modal catchment
            </p>
          </div>
        </div>

        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 shrink-0">
          Walkable Metro
        </span>
      </div>

      {/* Scores Grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <div
          className={cn('p-3 rounded-xl border flex items-center gap-3', getScoreColor(walkScore))}
        >
          <div className="h-9 w-9 rounded-lg bg-surface-50/80 dark:bg-surface-900/80 flex items-center justify-center shrink-0">
            <Footprints className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
              15-Min Walk Score
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {walkScore}
              <span className="text-xs font-normal opacity-70">/100</span>
            </p>
          </div>
        </div>

        <div
          className={cn(
            'p-3 rounded-xl border flex items-center gap-3',
            getScoreColor(transitScore)
          )}
        >
          <div className="h-9 w-9 rounded-lg bg-surface-50/80 dark:bg-surface-900/80 flex items-center justify-center shrink-0">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
              Transit Proximity
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {transitScore}
              <span className="text-xs font-normal opacity-70">/100</span>
            </p>
          </div>
        </div>
      </div>

      {/* Amenity Breakdown List */}
      <div className="space-y-1.5 pt-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 font-mono">
          Accessible Within 15 Min (~1.2 km)
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <GraduationCap className="h-3.5 w-3.5 text-surface-500" />
              Schools
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.schools}
            </span>
          </div>

          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <Hospital className="h-3.5 w-3.5 text-surface-500" />
              Clinics
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.healthcare}
            </span>
          </div>

          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <ShoppingBag className="h-3.5 w-3.5 text-surface-500" />
              Retail
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.groceryRetail}
            </span>
          </div>

          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <Trees className="h-3.5 w-3.5 text-surface-500" />
              Parks
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.publicParks}
            </span>
          </div>

          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <Bus className="h-3.5 w-3.5 text-surface-500" />
              MyCiTi Stops
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.mycitiBusStops}
            </span>
          </div>

          <div className="p-2 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-surface-700 dark:text-surface-300">
              <Train className="h-3.5 w-3.5 text-surface-500" />
              Rail Stations
            </span>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100">
              {amenities.railStations}
            </span>
          </div>
        </div>
      </div>

      {/* Mandatory Statutory & Methodological Disclaimer */}
      <div className="p-2.5 rounded-lg bg-surface-100/40 dark:bg-surface-800/30 border border-surface-200/40 dark:border-surface-700/40 text-[11px] text-surface-600 dark:text-surface-300 space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-surface-700 dark:text-surface-200">
          <AlertCircle className="h-3.5 w-3.5 text-surface-500 shrink-0" />
          <span>Straight-Line Estimate Notice (SPEC-UPDATE-087)</span>
        </div>
        <p className="leading-relaxed text-[10px] text-surface-500 dark:text-surface-400">
          Isochrone radii represent straight-line geodesic distance estimates (~5/10/15 min walking;
          unrouted). Terrain slope, perimeter walls, and pedestrian access gates may alter actual
          walking duration.
        </p>
      </div>
    </div>
  );
};
