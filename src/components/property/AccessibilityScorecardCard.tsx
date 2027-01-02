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
 *   - Display provenance-driven routed street-network dataset notice when available
 *   - Surface explicit unavailable or error notices when routing data cannot be loaded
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
 *   - 2026-12-28: Removed fabricated Walk Score/Transit/amenity fallbacks and static
 *     "Walkable Metro" badge; gated scorecard rendering on live available status.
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
  Info,
  RefreshCw,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';

export interface AccessibilityScorecardCardProps {
  scorecard: AccessibilityScorecard | null;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
}

export const AccessibilityScorecardCard: React.FC<AccessibilityScorecardCardProps> = ({
  scorecard,
  isLoading = false,
  error = null,
  onRetry,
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

  const isAvailable = scorecard !== null && scorecard.status === 'available';

  if (!isAvailable) {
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

          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-surface-500/15 text-fg-secondary border border-surface-500/30 flex items-center gap-1 shrink-0">
            <Info className="h-3 w-3" aria-hidden="true" />
            <span>Data unavailable</span>
          </span>
        </div>

        {/* Unavailable Notice */}
        <div className="p-3 rounded-lg bg-muted/50 border border-border-default/60 text-xs text-fg-secondary space-y-2">
          <div className="space-y-1">
            <p className="font-medium text-fg-primary">
              Accessibility data unavailable for this parcel
            </p>
            <p className="text-[11px] leading-relaxed text-fg-secondary">
              {error ||
                scorecard?.unavailableReason ||
                'Live walkability, transit proximity, and 15-minute amenity counts are not currently connected for this parcel.'}
            </p>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated hover:bg-muted text-xs font-semibold text-primary-600 dark:text-primary-400 inline-flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry routing lookup</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const walkScore =
    typeof scorecard.walkScore15Min === 'number' && Number.isFinite(scorecard.walkScore15Min)
      ? scorecard.walkScore15Min
      : null;
  const transitScore =
    typeof scorecard.transitScore15Min === 'number' && Number.isFinite(scorecard.transitScore15Min)
      ? scorecard.transitScore15Min
      : null;
  const amenities = scorecard.amenitiesWithin15MinWalk;

  const getScoreColor = (score: number | null) => {
    if (score === null) return 'text-fg-secondary bg-muted/60 border-border-default/50';
    if (score >= 70) return 'text-state-success bg-state-success-bg border-state-success-border';
    if (score >= 40) return 'text-state-warning bg-state-warning-bg border-state-warning-border';
    return 'text-state-error bg-state-error-bg border-state-error-border';
  };

  const statusBadgeLabel =
    walkScore === null
      ? 'Available'
      : walkScore >= 70
        ? 'High Walkability'
        : walkScore >= 40
          ? 'Moderate Walkability'
          : 'Low Walkability';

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
          {statusBadgeLabel}
        </span>
      </div>

      {/* Scores Grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={cn("p-3 rounded-xl border flex items-center gap-3", getScoreColor(walkScore))}>
          <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Footprints className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider">
              15-Min Walk Score
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {walkScore !== null ? (
                <>
                  {walkScore}<span className="text-xs font-normal">/100</span>
                </>
              ) : (
                '—'
              )}
            </p>
          </div>
        </div>

        <div className={cn("p-3 rounded-xl border flex items-center gap-3", getScoreColor(transitScore))}>
          <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider">
              Transit Proximity
            </span>
            <p className="text-xl font-mono font-bold leading-none mt-0.5">
              {transitScore !== null ? (
                <>
                  {transitScore}<span className="text-xs font-normal">/100</span>
                </>
              ) : (
                '—'
              )}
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

      {/* Provenance-Based Routing Notice */}
      {(() => {
        const isNetworkRouted = Boolean(scorecard.isochroneContours);
        const networkVersion =
          scorecard.isochroneContours?.networkVersion || scorecard.provenance.networkVersion;
        return (
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
            <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
              <AlertCircle className="h-3.5 w-3.5 text-fg-secondary shrink-0" />
              <span>
                {isNetworkRouted
                  ? `Network-Routed Catchment (${networkVersion})`
                  : 'Straight-Line Estimate Notice'}
              </span>
            </div>
            <p className="leading-relaxed text-[10px] text-fg-secondary">
              {isNetworkRouted
                ? `Walking contours and 15-minute amenity counts are computed along the pedestrian street network (${networkVersion}). Terrain slope, perimeter walls, and pedestrian access gates may still affect actual walking duration.`
                : 'Isochrone radii represent straight-line geodesic distance estimates (~5/10/15 min walking; unrouted). Terrain slope, perimeter walls, and pedestrian access gates may alter actual walking duration.'}
            </p>
          </div>
        );
      })()}
    </div>
  );
};
