/**
 * ============================================================
 * FILE: src/components/environmental/WildfireRiskCard.tsx
 * PURPOSE:
 *   Visual UI card for PBI-052 Wildfire Exposure & Fynbos WUI Screener.
 *   Displays NASA FIRMS active hotspot proximity, 5-year fire history,
 *   SANBI BGIS WUI distance & fuel load class, and Open-Meteo fire-weather
 *   wind conditions.
 *
 * RESPONSIBILITIES:
 *   - Quad-state statutory display (HIGH, MODERATE, LOW, UNAVAILABLE)
 *   - Strictly enforce ZERO false "fire-safe" or "clear" badges under PRAR-X Pattern 2
 *   - Display active hotspots within 10km, distance to nearest detection, and historical count
 *   - Display WUI boundary distance, fynbos fuel load class, and wind conditions with
 *     explicit source attribution and partial unavailability indicators
 *   - Render Cape Peninsula Fynbos Fire Ecology & National Veld and Forest Fire Act notice
 *   - Fully accessible with WCAG AA contrast and surface-50..900 tokens
 *
 * ARCHITECTURE ROLE:
 *   Environmental risk component embedded inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - WildfireRiskCard (exported React.FC)
 *   - WildfireRiskCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Flame, ShieldAlert, AlertTriangle, Info, Clock, Trees, Wind)
 *   - @/lib/utils (cn)
 *   - @/types/environmentalRisk (EnvironmentalRiskResult)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added Phase 2 WUI distance, SANBI fuel-load class, and Open-Meteo
 *     wind exposure metrics with explicit partial-availability handling.
 *   - 2026-11-07: Authored for PBI-052 feature completion (DEC-FEAT-05).
 * ============================================================
 */

import React from 'react';
import { Flame, ShieldAlert, AlertTriangle, Info, Clock, Trees, Wind } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { EnvironmentalRiskResult, WildfireFuelLoadClass } from '@/types/environmentalRisk';

export interface WildfireRiskCardProps {
  assessment: EnvironmentalRiskResult | null;
  isLoading?: boolean;
  className?: string;
}

function formatMeters(meters: number): string {
  if (meters <= 0) return '0 m (Inside WUI)';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

function formatCompassDirection(degrees: number | null): string {
  if (degrees === null || !Number.isFinite(degrees)) return '';
  const sectors = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((degrees % 360) + 360) % 360) / 45) % 8;
  return sectors[idx];
}

function formatFuelClass(fuelClass: WildfireFuelLoadClass | null): string {
  switch (fuelClass) {
    case 'VERY_HIGH':
      return 'Very High';
    case 'HIGH':
      return 'High';
    case 'MODERATE':
      return 'Moderate';
    case 'LOW':
      return 'Low';
    default:
      return 'Unavailable';
  }
}

export const WildfireRiskCard: React.FC<WildfireRiskCardProps> = ({
  assessment,
  isLoading = false,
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
  const historicalCount = assessment?.historicalFiresWithin5km ?? 0;
  const nearestDistanceM = assessment?.nearestFireDistanceMeters;
  const biophysical = assessment?.biophysicalFactors;
  const showBiophysical = Boolean(biophysical) || assessment?.wuiDistanceMeters != null;

  // Format distance
  const formattedDistance = nearestDistanceM != null
    ? nearestDistanceM > 1000
      ? `${(nearestDistanceM / 1000).toFixed(1)} km`
      : `${Math.round(nearestDistanceM)} m`
    : 'None active within 10 km';

  const sanbiAvailable = biophysical
    ? biophysical.availability.sanbiWui.status === 'available'
    : assessment?.wuiDistanceMeters != null;
  const windAvailable = biophysical
    ? biophysical.availability.openMeteoWind.status === 'available'
    : false;

  const formattedWuiDistance = sanbiAvailable
    ? assessment?.wuiDistanceMeters != null
      ? formatMeters(assessment.wuiDistanceMeters)
      : 'Beyond 3 km'
    : 'Unavailable';

  const formattedFuelLoad = sanbiAvailable && biophysical
    ? formatFuelClass(biophysical.fuelLoadClass)
    : 'Unavailable';

  const formattedWind = windAvailable && biophysical && biophysical.windSpeedKmh !== null
    ? `${Math.round(biophysical.windSpeedKmh)} km/h ${formatCompassDirection(biophysical.windDirectionDegrees)}`.trim()
    : 'Unavailable';

  // PRAR-X Pattern 2: Quad-state mapping with ZERO "clear" or "fire-safe" badges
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
              Wildfire & Fynbos WUI Screener
            </h5>
            <p className="text-[11px] text-fg-secondary">
              NASA FIRMS thermal detection & Cape Peninsula WUI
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

      {/* Primary FIRMS Metrics Grid */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            Active (72h)
          </span>
          <p className="text-sm font-mono tabular-nums font-bold text-fg-primary mt-0.5">
            {assessment ? activeCount : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            Nearest Fire
          </span>
          <p className="text-xs font-mono tabular-nums font-semibold text-fg-primary mt-0.5 truncate" title={formattedDistance}>
            {assessment ? formattedDistance : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            5-Yr History
          </span>
          <p className="text-sm font-mono tabular-nums font-bold text-fg-primary mt-0.5">
            {assessment ? `${historicalCount} fires` : '—'}
          </p>
        </div>
      </div>

      {/* Biophysical WUI, Fuel Load & Wind Conditions */}
      {showBiophysical && (
        <div
          data-testid="wildfire-biophysical-section"
          className="space-y-2 pt-0.5"
        >
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
              <span className="text-[10px] uppercase font-bold text-fg-secondary flex items-center justify-center gap-1">
                <Trees className="h-3 w-3 text-surface-500 shrink-0" />
                <span>WUI Distance</span>
              </span>
              <p
                className="text-xs font-mono tabular-nums font-semibold text-fg-primary mt-0.5 truncate"
                title={formattedWuiDistance}
              >
                {formattedWuiDistance}
              </p>
            </div>

            <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
              <span className="text-[10px] uppercase font-bold text-fg-secondary">
                Fuel Load
              </span>
              <p
                className="text-xs font-mono font-semibold text-fg-primary mt-0.5 truncate"
                title={biophysical?.vegetationType || formattedFuelLoad}
              >
                {formattedFuelLoad}
              </p>
              {sanbiAvailable && biophysical?.vegetationType && (
                <p className="text-[10px] text-fg-secondary truncate" title={biophysical.vegetationType}>
                  {biophysical.vegetationType}
                </p>
              )}
            </div>

            <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
              <span className="text-[10px] uppercase font-bold text-fg-secondary flex items-center justify-center gap-1">
                <Wind className="h-3 w-3 text-surface-500 shrink-0" />
                <span>Wind</span>
              </span>
              <p
                className="text-xs font-mono tabular-nums font-semibold text-fg-primary mt-0.5 truncate"
                title={formattedWind}
              >
                {formattedWind}
              </p>
              {windAvailable && biophysical?.windGustsKmh !== null && biophysical?.windGustsKmh !== undefined && (
                <p className="text-[10px] font-mono tabular-nums text-fg-secondary truncate">
                  Gusts {Math.round(biophysical.windGustsKmh)} km/h
                </p>
              )}
              {windAvailable && biophysical?.windBlowingTowardParcel && (
                <p className="text-[10px] font-semibold text-state-error truncate">
                  Toward parcel
                </p>
              )}
            </div>
          </div>

          {biophysical && (
            <p className="text-[10px] text-fg-secondary leading-snug">
              Sources: NASA FIRMS; SANBI BGIS ({sanbiAvailable ? 'available' : 'unavailable'}); Open-Meteo wind ({windAvailable ? 'available' : 'unavailable'}).
            </p>
          )}
        </div>
      )}

      {/* Statutory & Provenance Notice */}
      <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <Clock className="h-3.5 w-3.5 text-surface-500 shrink-0" />
          <span>Fynbos Fire Regime Notice (National Veld & Forest Fire Act 101 of 1998)</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Table Mountain fynbos vegetation has a natural 10–15 year fire cycle. Absence of active thermal anomalies does not guarantee fire immunity. Insurers and developers must verify firebreaks and municipal clearing notices.
        </p>
      </div>
    </div>
  );
};
