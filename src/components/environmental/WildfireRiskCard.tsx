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
 *   - 2026-11-07: Authored for PBI-052 feature completion (DEC-FEAT-05).
 * ============================================================
 */

import React from 'react';
import {
  Flame,
  ShieldAlert,
  AlertTriangle,
  Info,
  Clock,
  RefreshCw,
  Wind,
  Building2,
  Trees,
} from 'lucide-react';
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

function formatMetricDistance(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return 'UNKNOWN_COVERAGE';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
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
  const historicalCount = assessment?.historicalFiresWithin5km ?? 0;
  const nearestDistanceM = assessment?.nearestFireDistanceMeters;
  const wuiDistanceM = assessment?.wuiDistanceMeters ?? null;
  const wuiAvailable = assessment?.wuiBoundaryStatus === 'available' && wuiDistanceM != null;
  const fireStation = assessment?.nearestFireStation;
  const fireWeather = assessment?.fireWeather;
  const vegetationFuel = assessment?.vegetationFuel;
  const nvffa = assessment?.nvffaObligations;

  const unavailableSources: string[] = [];
  if (assessment && !wuiAvailable) {
    unavailableSources.push(
      `WUI boundary (${assessment.wuiUnavailableReason ?? 'upstream_unavailable'})`,
    );
  }
  if (fireStation && fireStation.status === 'unavailable') {
    unavailableSources.push(
      `Nearest fire station (${fireStation.unavailableReason ?? 'upstream_unavailable'})`,
    );
  }
  if (fireWeather && fireWeather.status === 'unavailable') {
    unavailableSources.push(
      `Fire weather (${fireWeather.unavailableReason ?? 'upstream_unavailable'})`,
    );
  }
  if (vegetationFuel && vegetationFuel.status === 'unavailable') {
    unavailableSources.push(
      `Sentinel-2 NDVI (${vegetationFuel.unavailableReason ?? 'upstream_unavailable'})`,
    );
  }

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
          bgClass: 'bg-state-error-bg text-state-error border-state-error-border',
        };
      case 'MODERATE':
        return {
          label: 'BUFFER PROXIMITY',
          icon: AlertTriangle,
          bgClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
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
          icon: AlertTriangle,
          bgClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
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
          <div className="h-8 w-8 rounded-lg bg-state-warning-bg text-state-warning flex items-center justify-center shrink-0">
            <Flame className="h-4.5 w-4.5" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
              {isProvincialFarm
                ? 'Rural Wildfire & Veld Exposure Screener'
                : 'Wildfire & Fynbos WUI Screener'}
            </h5>
            <p className="text-[11px] text-fg-secondary">
              NASA FIRMS NRT thermal detection, WCG WUI interface &amp; live fire telemetry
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

      {/* Primary Metrics Grid */}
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
          <p className="text-sm font-mono font-bold text-fg-primary mt-0.5">
            {assessment && tier !== 'UNAVAILABLE' ? `${historicalCount} fires` : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary">
            WUI Distance
          </span>
          <p
            className={cn(
              "text-xs font-mono font-semibold mt-0.5",
              wuiAvailable ? "text-fg-primary" : "text-state-warning"
            )}
          >
            {wuiAvailable ? formatMetricDistance(wuiDistanceM) : 'UNKNOWN_COVERAGE'}
          </p>
        </div>
      </div>

      {/* Live Underwriting Telemetry Row (Fire Station, Fire Weather, Sentinel-2 NDVI) */}
      {(fireStation || fireWeather || vegetationFuel) && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          {fireStation && (
            <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default/60 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-fg-secondary">
                <Building2 className="h-3 w-3 shrink-0" />
                <span>Nearest Fire Station</span>
              </div>
              {fireStation.status === 'available' && fireStation.distanceMeters != null ? (
                <>
                  <p className="font-mono font-semibold text-fg-primary">
                    {formatMetricDistance(fireStation.distanceMeters)}
                  </p>
                  <p className="text-[11px] text-fg-secondary truncate" title={fireStation.name ?? undefined}>
                    {fireStation.name ?? 'CoCT Fire Station'}
                  </p>
                </>
              ) : (
                <p className="font-mono text-[11px] font-semibold text-state-warning">
                  UNKNOWN_COVERAGE
                </p>
              )}
            </div>
          )}

          {fireWeather && (
            <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default/60 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-fg-secondary">
                <Wind className="h-3 w-3 shrink-0" />
                <span>Fire Weather</span>
              </div>
              {fireWeather.status === 'available' ? (
                <>
                  <p className="font-mono font-semibold text-fg-primary">
                    {Math.round(fireWeather.windSpeedKmh ?? 0)} km/h • {Math.round(fireWeather.relativeHumidityPercent ?? 0)}% RH
                  </p>
                  <p className="text-[11px] text-fg-secondary">
                    {Math.round(fireWeather.temperatureC ?? 0)}°C ({fireWeather.fireWeatherSeverity}) • Open-Meteo (CC BY 4.0)
                  </p>
                </>
              ) : (
                <p className="font-mono text-[11px] font-semibold text-state-warning">
                  UNKNOWN_COVERAGE
                </p>
              )}
            </div>
          )}

          {vegetationFuel && (
            <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default/60 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-fg-secondary">
                <Trees className="h-3 w-3 shrink-0" />
                <span>Sentinel-2 Fuel Scene</span>
              </div>
              {vegetationFuel.status === 'available' && vegetationFuel.acquisitionDate ? (
                <>
                  <p className="font-mono font-semibold text-fg-primary">
                    {vegetationFuel.acquisitionDate.slice(0, 10)}
                  </p>
                  <p className="text-[11px] text-fg-secondary">
                    Cloud {Math.round(vegetationFuel.cloudCoverPercent ?? 0)}% • Copernicus Sentinel-2
                  </p>
                </>
              ) : (
                <p className="font-mono text-[11px] font-semibold text-state-warning">
                  UNKNOWN_COVERAGE
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Fail-closed UNKNOWN_COVERAGE warning banner when any upstream source is unavailable */}
      {(tier === 'UNAVAILABLE' || unavailableSources.length > 0) && (
        <div
          data-testid="wildfire-unknown-coverage-banner"
          className="p-2.5 rounded-lg bg-state-warning-bg border border-state-warning-border flex items-start justify-between gap-2 text-[11px] text-state-warning"
        >
          <div className="space-y-0.5">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Partial or Unavailable Peril Coverage (UNKNOWN_COVERAGE)</span>
            </p>
            <p className="text-fg-secondary">
              {tier === 'UNAVAILABLE'
                ? `NASA FIRMS feed unavailable (${assessment?.unavailableReason ?? 'upstream_error'}). No wildfire exposure score was inferred.`
                : `Unverified telemetry: ${unavailableSources.join('; ')}. Missing sources are never treated as low risk.`}
            </p>
          </div>
          {tier === 'UNAVAILABLE' && onRetry && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-[44px] px-3 text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={onRetry}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </Button>
          )}
        </div>
      )}

      {/* NVFFA (Act 101 of 1998) Statutory Firebreak Obligations */}
      {nvffa && (
        <div
          data-testid="wildfire-nvffa-obligations"
          className="p-2.5 rounded-lg bg-muted/50 border border-border-default text-[11px] space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-fg-primary">
              NVFFA Firebreak &amp; FPA Obligations ({nvffa.status})
            </span>
            {nvffa.defensibleSpaceRequiredMeters != null && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-elevated border border-border-default text-fg-primary shrink-0">
                Defensible Space: {nvffa.defensibleSpaceRequiredMeters} m
              </span>
            )}
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-fg-secondary">
            {nvffa.obligations.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Statutory & Provenance Notice */}
      <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center justify-between gap-1.5 font-medium text-fg-secondary">
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-fg-secondary shrink-0" />
            <span>Western Cape Fire Regime Notice (National Veld &amp; Forest Fire Act 101 of 1998)</span>
          </span>
          {assessment?.provenance?.queriedAt && (
            <span className="font-mono text-[10px] text-fg-secondary shrink-0">
              {assessment.provenance.queriedAt.slice(0, 10)}
            </span>
          )}
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          {nvffa?.advisoryNotice ??
            'Western Cape fynbos, renosterveld, and agricultural veld carry recurring seasonal wildfire risk. Absence of active thermal anomalies does not guarantee fire immunity; confirm statutory firebreaks and Fire Protection Association membership. Screening intelligence only — not formal legal or actuarial certification.'}
        </p>
      </div>
    </div>
  );
};
