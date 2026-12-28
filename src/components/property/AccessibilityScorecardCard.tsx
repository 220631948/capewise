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
      <div className={cn("p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3", className)}>
        <div className="h-5 w-44 bg-muted rounded-md" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-14 bg-muted rounded-lg" />
          <div className="h-14 bg-muted rounded-lg" />
        </div>
      </div>
    );
  }

  const isAvailable =
    scorecard !== null &&
    scorecard.status === 'available' &&
    typeof scorecard.walkScore15Min === 'number' &&
    Number.isFinite(scorecard.walkScore15Min) &&
    typeof scorecard.transitScore15Min === 'number' &&
    Number.isFinite(scorecard.transitScore15Min);

  if (!isAvailable) {
    const unavailableMessage =
      scorecard?.unavailableReason?.trim() ||
      'Live walking and transit accessibility data is currently unavailable for this parcel.';

    return (
      <div
        data-testid="accessibility-scorecard-card"
        className={cn(
          "p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors",
          className
        )}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-surface-500/10 text-fg-secondary flex items-center justify-center shrink-0">
              <Compass className="h-4.5 w-4.5" />
            </div>
            <div>
              <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
                15-Minute City & Transit Scorecard
              </h5>
              <p className="text-[11px] text-fg-secondary">
                Amenity density & multi-modal catchment
              </p>
            </div>
          </div>

          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-surface-500/15 text-fg-secondary border border-surface-500/30 shrink-0">
            Unavailable
          </span>
        </div>

        {/* Unavailable Notice */}
        <div className="p-3 rounded-xl border border-border-default bg-muted/50 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
            <AlertCircle className="h-4 w-4 text-surface-500 shrink-0" />
            <span>Accessibility data unavailable</span>
          </div>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {unavailableMessage}
          </p>
        </div>
      </div>
    );
  }

  const walkScore = scorecard.walkScore15Min as number;
  const transitScore = scorecard.transitScore15Min as number;
  const amenities = scorecard.amenitiesWithin15MinWalk;

  const getScoreColor = (score: number) => {
    if (score >= 70) return 'text-state-success bg-state-success/10 border-state-success/20';
    if (score >= 40) return 'text-state-warning bg-state-warning/10 border-state-warning/20';
    return 'text-state-error bg-state-error/10 border-state-error/20';
  };

  const walkabilityBadge =
    walkScore >= 70
      ? 'Walkable Metro'
      : walkScore >= 40
        ? 'Moderate Access'
        : 'Car-Dependent';

  return (
    <div
      data-testid="accessibility-scorecard-card"
      className={cn(
        "p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors",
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
            <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
              15-Minute City & Transit Scorecard
            </h5>
            <p className="text-[11px] text-fg-secondary">
              Amenity density & multi-modal catchment
            </p>
          </div>
        </div>

        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 shrink-0">
          {walkabilityBadge}
        </span>
      </div>

      {/* Scores Grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={cn("p-3 rounded-xl border flex items-center gap-3", getScoreColor(walkScore))}>
          <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Footprints className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
              15-Min Walk Score
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {walkScore}<span className="text-xs font-normal opacity-70">/100</span>
            </p>
          </div>
        </div>

        <div className={cn("p-3 rounded-xl border flex items-center gap-3", getScoreColor(transitScore))}>
          <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
              Transit Proximity
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {transitScore}<span className="text-xs font-normal opacity-70">/100</span>
            </p>
          </div>
        </div>
      </div>

      {/* Amenity Breakdown List */}
      <div className="space-y-1.5 pt-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary font-mono">
          Accessible Within 15 Min (~1.2 km)
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <GraduationCap className="h-3.5 w-3.5 text-surface-500" />
              Schools
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.schools}</span>
          </div>

          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <Hospital className="h-3.5 w-3.5 text-surface-500" />
              Clinics
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.healthcare}</span>
          </div>

          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <ShoppingBag className="h-3.5 w-3.5 text-surface-500" />
              Retail
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.groceryRetail}</span>
          </div>

          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <Trees className="h-3.5 w-3.5 text-surface-500" />
              Parks
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.publicParks}</span>
          </div>

          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <Bus className="h-3.5 w-3.5 text-surface-500" />
              MyCiTi Stops
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.mycitiBusStops}</span>
          </div>

          <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-fg-secondary">
              <Train className="h-3.5 w-3.5 text-surface-500" />
              Rail Stations
            </span>
            <span className="font-mono font-bold text-fg-primary">{amenities.railStations}</span>
          </div>
        </div>
      </div>

      {/* Mandatory Statutory & Methodological Disclaimer */}
      <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <AlertCircle className="h-3.5 w-3.5 text-surface-500 shrink-0" />
          <span>Straight-Line Estimate Notice</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Isochrone radii represent straight-line geodesic distance estimates (~5/10/15 min walking; unrouted). Terrain slope, perimeter walls, and pedestrian access gates may alter actual walking duration.
        </p>
      </div>
    </div>
  );
};
