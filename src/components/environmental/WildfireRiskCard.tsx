/**
 * ============================================================
 * FILE: src/components/environmental/WildfireRiskCard.tsx
 * PURPOSE:
 *   Visual UI card for PBI-052 Wildfire Exposure & Fynbos WUI Screener.
 *   Displays NASA FIRMS active hotspot proximity, 5-year fire history,
 *   and Table Mountain National Park Wildland-Urban Interface (WUI) exposure.
 *
 * RESPONSIBILITIES:
 *   - Quad-state statutory display (HIGH, MODERATE, LOW, UNAVAILABLE)
 *   - Strictly enforce ZERO false "fire-safe" or "clear" badges under PRAR-X Pattern 2
 *   - Display active hotspots within 10km, distance to nearest detection, and historical count
 *   - Render Cape Peninsula Fynbos Fire Ecology & Disaster Management Act §53 statutory disclosure
 *   - Fully accessible with WCAG AA contrast and surface-50..950 tokens
 *
 * ARCHITECTURE ROLE:
 *   Environmental risk component embedded inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - WildfireRiskCard (exported React.FC)
 *   - WildfireRiskCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Flame, ShieldAlert, AlertTriangle, Info, Clock, MapPin)
 *   - @/components/ui/Badge, @/lib/utils (cn)
 *   - @/types/environmentalRisk (EnvironmentalRiskResult)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Render "Unavailable" in 5-Yr History cell when historicalFiresWithin5km
 *     is null or historicalBurnStatus is "unavailable" instead of defaulting to 0 fires.
 *   - 2026-11-07: Authored for PBI-052 feature completion (DEC-FEAT-05).
 * ============================================================
 */

import React from 'react';
import { Flame, ShieldAlert, AlertTriangle, Info, Clock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';

export interface WildfireRiskCardProps {
  assessment: EnvironmentalRiskResult | null;
  isLoading?: boolean;
  isProvincialFarm?: boolean;
  onRetry?: () => void;
  className?: string;
}

export const WildfireRiskCard: React.FC<WildfireRiskCardProps> = ({
  assessment,
  isLoading = false,
  isProvincialFarm = false,
  onRetry,
  className,
}) => {
  if (isLoading) {
    return (
      <div className={cn("p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3", className)}>
        <div className="h-5 w-48 bg-muted rounded-md" />
        <div className="h-10 w-full bg-muted rounded-lg" />
        <div className="h-4 w-3/4 bg-muted rounded-md" />
      </div>
    );
  }

  const tier = assessment?.riskTier || 'UNAVAILABLE';
  const activeCount = assessment?.activeFiresWithin10km ?? 0;
  const historicalCount = assessment?.historicalFiresWithin5km ?? null;
  const isHistoricalUnavailable =
    historicalCount === null || assessment?.historicalBurnStatus === 'unavailable';
  const nearestDistanceM = assessment?.nearestFireDistanceMeters;
  const wuiDistanceM = assessment?.wuiDistanceMeters ?? null;

  // Format distance
  const formattedDistance = nearestDistanceM != null
    ? nearestDistanceM > 1000
      ? `${(nearestDistanceM / 1000).toFixed(1)} km`
      : `${Math.round(nearestDistanceM)} m`
    : 'None active within 10 km';

  // Quad-state mapping with ZERO "clear" or "fire-safe" badges
  const getBadgeConfig = () => {
    switch (tier) {
      case 'EXTREME':
      case 'HIGH':
        return {
          label: 'ELEVATED WILDFIRE EXPOSURE',
          icon: ShieldAlert,
          bgClass: 'bg-state-error/15 text-state-error border-state-error/30',
        };
      case 'MODERATE':
        return {
          label: 'BUFFER PROXIMITY',
          icon: AlertTriangle,
          bgClass: 'bg-state-warning/15 text-state-warning border-state-warning/30',
        };
      case 'LOW':
        return {
          label: 'NO ACTIVE MAPPED INCIDENTS',
          icon: Info,
          bgClass: 'bg-state-success/15 text-state-success border-state-success/30',
        };
      default:
        return {
          label: 'DATA CURRENTLY UNAVAILABLE',
          icon: Info,
          bgClass: 'bg-surface-500/15 text-fg-secondary border-surface-500/30',
        };
    }
  };

  const badge = getBadgeConfig();
  const BadgeIcon = badge.icon;

  return (
    <div
      data-testid="wildfire-risk-card"
      className={cn(
        "p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-state-warning/10 text-state-warning flex items-center justify-center shrink-0">
            <Flame className="h-4.5 w-4.5" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
              {isProvincialFarm
                ? 'Rural Wildfire & Veld Exposure Screener'
                : 'Wildfire & Fynbos WUI Screener'}
            </h5>
            <p className="text-[11px] text-fg-secondary">
              NASA FIRMS NRT thermal detection &amp; Western Cape veld interface
            </p>
          </div>
        </div>

        {/* Status Badge */}
        <span
          className={cn(
            "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border flex items-center gap-1 shrink-0",
            badge.bgClass
          )}
        >
          <BadgeIcon className="h-3 w-3" />
          <span>{badge.label}</span>
        </span>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            Active (72h)
          </span>
          <p className="text-sm font-mono font-bold text-fg-primary mt-0.5">
            {assessment && tier !== 'UNAVAILABLE' ? activeCount : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            Nearest Fire
          </span>
          <p className="text-xs font-mono font-semibold text-fg-primary mt-0.5 truncate" title={formattedDistance}>
            {assessment && tier !== 'UNAVAILABLE' ? formattedDistance : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            5-Yr History
          </span>
          <p
            className={cn(
              "font-mono mt-0.5",
              assessment && tier !== 'UNAVAILABLE' && !isHistoricalUnavailable
                ? "text-sm font-bold text-fg-primary"
                : "text-xs font-semibold text-fg-secondary"
            )}
          >
            {assessment && tier !== 'UNAVAILABLE'
              ? isHistoricalUnavailable
                ? 'Unavailable'
                : `${historicalCount} fires`
              : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            WUI Distance
          </span>
          <p className="text-xs font-mono font-semibold text-fg-secondary mt-0.5">
            {wuiDistanceM != null ? `${Math.round(wuiDistanceM)} m` : 'Unavailable'}
          </p>
        </div>
      </div>

      {/* Explicit unavailable retry bar */}
      {tier === 'UNAVAILABLE' && onRetry && (
        <div className="p-2.5 rounded-lg bg-state-warning/10 border border-state-warning/25 flex items-center justify-between gap-2 text-[11px] text-fg-secondary">
          <span>NASA FIRMS feed unavailable. Retry to refresh active hotspot proximity.</span>
          <Button
            variant="outline"
            size="sm"
            className="min-h-[44px] px-3 text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            onClick={onRetry}
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      )}

      {/* Statutory & Provenance Notice */}
      <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center justify-between gap-1.5 font-medium text-fg-secondary">
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-surface-500 shrink-0" />
            <span>Western Cape Fire Regime Notice (National Veld &amp; Forest Fire Act 101 of 1998)</span>
          </span>
          {assessment?.provenance?.queriedAt && (
            <span className="font-mono text-[10px] text-fg-secondary shrink-0">
              {assessment.provenance.queriedAt.slice(0, 10)}
            </span>
          )}
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Western Cape fynbos, renosterveld, and agricultural veld carry recurring seasonal wildfire risk. WUI boundary distance is reported as unavailable until verified against regional fire-protection association maps. Absence of active thermal anomalies does not guarantee fire immunity; confirm statutory firebreaks and FPA membership.
        </p>
      </div>
    </div>
  );
};
