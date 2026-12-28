/**
 * ============================================================
 * FILE: src/components/property/AccessibilityScorecardCard.tsx
 * PURPOSE:
 *   Visual UI card for the 15-Minute City & Transit Accessibility Engine.
 *   Displays live network-routed walk/drive/transit scores, amenity counts
 *   within 15-minute routed catchment, mode toggles, MapLibre contour
 *   overlay toggle, and explicit unavailable/timeout provenance states.
 *
 * RESPONSIBILITIES:
 *   - Render live walk and transit accessibility scores without hardcoded fallbacks
 *   - Render explicit unavailable or timeout status with provenance metadata
 *   - Provide Walk / Drive / Transit mode toggles and MapLibre contour overlay toggle
 *   - Display categorized amenity counts (schools, clinics, retail, parks, bus, rail)
 *   - Enforce WCAG AA contrast, 44px touch targets, and semantic Tailwind tokens
 *
 * ARCHITECTURE ROLE:
 *   Urban accessibility scorecard embedded in PropertyTab inside RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - AccessibilityScorecardCard (exported React.FC)
 *   - AccessibilityScorecardCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/types/accessibilityScorecard (AccessibilityScorecard, AccessibilityTravelMode)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed hardcoded fallback scores/counts, added explicit
 *     unavailable/timeout UI, travel mode toggles, MapLibre contour toggle,
 *     and live network-routed provenance notice.
 *   - 2026-11-07: Authored for accessibility scorecard display.
 * ============================================================
 */

import React from 'react';
import {
  Compass,
  Footprints,
  Car,
  Bus,
  Train,
  GraduationCap,
  Hospital,
  ShoppingBag,
  Trees,
  AlertCircle,
  Layers,
  RefreshCw,
  Clock,
  Route,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type {
  AccessibilityScorecard,
  AccessibilityTravelMode,
} from '@/types/accessibilityScorecard';

export interface AccessibilityScorecardCardProps {
  scorecard: AccessibilityScorecard | null;
  isLoading?: boolean;
  mode?: AccessibilityTravelMode;
  onModeChange?: (mode: AccessibilityTravelMode) => void;
  showContoursOnMap?: boolean;
  onToggleContoursOnMap?: () => void;
  onRetry?: () => void;
  className?: string;
}

const MODE_OPTIONS: ReadonlyArray<{
  id: AccessibilityTravelMode;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'walking', label: 'Walk', Icon: Footprints },
  { id: 'driving', label: 'Drive', Icon: Car },
  { id: 'transit', label: 'Transit', Icon: Bus },
];

export const AccessibilityScorecardCard: React.FC<AccessibilityScorecardCardProps> = ({
  scorecard,
  isLoading = false,
  mode = scorecard?.mode ?? 'walking',
  onModeChange,
  showContoursOnMap = false,
  onToggleContoursOnMap,
  onRetry,
  className,
}) => {
  if (isLoading) {
    return (
      <div
        data-testid="accessibility-scorecard-loading"
        className={cn(
          'p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3',
          className
        )}
      >
        <div className="h-5 w-48 bg-muted rounded-md" />
        <div className="grid grid-cols-3 gap-2">
          <div className="h-11 bg-muted rounded-lg" />
          <div className="h-11 bg-muted rounded-lg" />
          <div className="h-11 bg-muted rounded-lg" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="h-14 bg-muted rounded-lg" />
          <div className="h-14 bg-muted rounded-lg" />
        </div>
      </div>
    );
  }

  const getScoreColor = (score: number) => {
    if (score >= 70) return 'text-state-success bg-state-success/10 border-state-success/20';
    if (score >= 40) return 'text-state-warning bg-state-warning/10 border-state-warning/20';
    return 'text-state-error bg-state-error/10 border-state-error/20';
  };

  const isAvailable =
    scorecard !== null &&
    scorecard.status === 'available' &&
    scorecard.walkScore15Min !== null &&
    scorecard.transitScore15Min !== null;

  const isTimedOut = scorecard?.status === 'timeout';
  const hasContours = Boolean(isAvailable && scorecard?.isochroneContours);
  const modeLabel = mode === 'driving' ? 'Drive' : mode === 'transit' ? 'Transit' : 'Walk';

  return (
    <div
      data-testid="accessibility-scorecard-card"
      className={cn(
        'p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors',
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
            <Compass className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
              15-Minute City &amp; Transit Scorecard
            </h5>
            <p className="text-[11px] text-fg-secondary">
              Network-routed 5, 10, and 15 min catchment
            </p>
          </div>
        </div>

        <span
          className={cn(
            'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0',
            isAvailable
              ? 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20'
              : isTimedOut
              ? 'bg-state-warning/10 text-state-warning border-state-warning/20'
              : 'bg-muted text-fg-secondary border-border-default'
          )}
        >
          {isAvailable ? `Routed ${modeLabel}` : isTimedOut ? 'Timed Out' : 'Unavailable'}
        </span>
      </div>

      {/* Mode Selector */}
      {onModeChange && (
        <div
          role="group"
          aria-label="Travel mode"
          className="grid grid-cols-3 gap-1.5"
        >
          {MODE_OPTIONS.map(({ id, label, Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onModeChange(id)}
                className={cn(
                  'min-h-[44px] px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  active
                    ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40'
                    : 'bg-muted/50 text-fg-secondary border-border-default hover:bg-muted'
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}

      {!isAvailable ? (
        /* Explicit Unavailable / Timeout State — Zero Fabricated Scores */
        <div
          data-testid="accessibility-scorecard-unavailable"
          className={cn(
            'p-3.5 rounded-xl border space-y-2.5',
            isTimedOut
              ? 'bg-state-warning/10 border-state-warning/25 text-fg-primary'
              : 'bg-muted/50 border-border-default text-fg-primary'
          )}
        >
          <div className="flex items-start gap-2.5">
            {isTimedOut ? (
              <Clock className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-fg-secondary shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-fg-primary">
                {isTimedOut
                  ? 'Routed accessibility request timed out'
                  : 'Routed accessibility analysis unavailable'}
              </p>
              <p className="text-[11px] text-fg-secondary leading-relaxed">
                {scorecard?.unavailableReason ||
                  'No live routing provider is currently available for this parcel. Scores and catchment polygons are omitted rather than estimated.'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-default/60 text-[10px] text-fg-secondary">
            <span className="font-mono truncate">
              Network: {scorecard?.provenance?.networkVersion || 'routing-unconfigured'}
              {' • '}
              Tier: {scorecard?.provenance?.evidenceTier || 'unavailable'}
            </span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[44px] px-3 py-1.5 rounded-lg border border-border-default bg-elevated text-fg-primary font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Scores Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div
              className={cn(
                'p-3 rounded-xl border flex items-center gap-3',
                getScoreColor(scorecard.walkScore15Min!)
              )}
            >
              <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
                <Footprints className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
                  15-Min {modeLabel} Score
                </span>
                <p className="text-xl font-mono font-bold leading-none mt-0.5 tabular-nums">
                  {scorecard.walkScore15Min}
                  <span className="text-xs font-normal opacity-70">/100</span>
                </p>
              </div>
            </div>

            <div
              className={cn(
                'p-3 rounded-xl border flex items-center gap-3',
                getScoreColor(scorecard.transitScore15Min!)
              )}
            >
              <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
                <Bus className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
                  Transit Proximity
                </span>
                <p className="text-xl font-mono font-bold leading-none mt-0.5 tabular-nums">
                  {scorecard.transitScore15Min}
                  <span className="text-xs font-normal opacity-70">/100</span>
                </p>
              </div>
            </div>
          </div>

          {/* MapLibre Isochrone Overlay Toggle */}
          {onToggleContoursOnMap && (
            <button
              type="button"
              aria-pressed={showContoursOnMap}
              disabled={!hasContours}
              onClick={onToggleContoursOnMap}
              className={cn(
                'w-full min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                showContoursOnMap && hasContours
                  ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40'
                  : 'bg-muted/50 text-fg-primary border-border-default hover:bg-muted',
                !hasContours && 'opacity-50 cursor-not-allowed'
              )}
            >
              <span className="flex items-center gap-2">
                <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {showContoursOnMap
                    ? `Hide 5 / 10 / 15 min ${modeLabel.toLowerCase()} contours`
                    : `Show 5 / 10 / 15 min ${modeLabel.toLowerCase()} contours on map`}
                </span>
              </span>
              <span className="text-[10px] font-mono uppercase">
                {showContoursOnMap ? 'Active' : 'Off'}
              </span>
            </button>
          )}

          {/* Amenity Breakdown List */}
          <div className="space-y-1.5 pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary font-mono">
              Accessible Within 15 Min ({modeLabel})
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <GraduationCap className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  Schools
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.schools}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <Hospital className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  Clinics
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.healthcare}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <ShoppingBag className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  Retail
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.groceryRetail}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <Trees className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  Parks
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.publicParks}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <Bus className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  MyCiTi Stops
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.mycitiBusStops}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-fg-secondary">
                  <Train className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  Rail Stations
                </span>
                <span className="font-mono font-bold text-fg-primary tabular-nums">
                  {scorecard.amenitiesWithin15MinWalk.railStations}
                </span>
              </div>
            </div>
          </div>

          {/* Live Routed Provenance Notice */}
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
            <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
              <Route className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
              <span>Network-Routed Catchment Provenance</span>
            </div>
            <p className="leading-relaxed text-[10px] text-fg-secondary">
              Contours reflect live road-network 5, 10, and 15 minute travel-time polygons from{' '}
              <span className="font-mono font-semibold text-fg-primary">
                {scorecard.provenance.networkVersion}
              </span>{' '}
              ({scorecard.provenance.evidenceTier}). Real-world travel time may vary with terrain, crossings, and access gates.
            </p>
          </div>
        </>
      )}
    </div>
  );
};
