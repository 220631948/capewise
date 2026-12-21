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
import { Flame, ShieldAlert, AlertTriangle, Info, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';

export interface WildfireRiskCardProps {
  assessment: EnvironmentalRiskResult | null;
  isLoading?: boolean;
  className?: string;
}

export const WildfireRiskCard: React.FC<WildfireRiskCardProps> = ({
  assessment,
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
        <div className="h-5 w-48 bg-surface-200 dark:bg-surface-700 rounded-md" />
        <div className="h-10 w-full bg-surface-100 dark:bg-surface-800 rounded-lg" />
        <div className="h-4 w-3/4 bg-surface-200 dark:bg-surface-700 rounded-md" />
      </div>
    );
  }

  const tier = assessment?.riskTier || 'UNAVAILABLE';
  const activeCount = assessment?.activeFiresWithin10km ?? 0;
  const historicalCount = assessment?.historicalFiresWithin5km ?? 0;
  const nearestDistanceM = assessment?.nearestFireDistanceMeters;

  // Format distance
  const formattedDistance =
    nearestDistanceM != null
      ? nearestDistanceM > 1000
        ? `${(nearestDistanceM / 1000).toFixed(1)} km`
        : `${Math.round(nearestDistanceM)} m`
      : 'None active within 10 km';

  // PRAR-X Pattern 2: Quad-state mapping with ZERO "clear" or "fire-safe" badges
  const getBadgeConfig = () => {
    switch (tier) {
      case 'EXTREME':
      case 'HIGH':
        return {
          label: 'ELEVATED WILDFIRE EXPOSURE',
          icon: ShieldAlert,
          bgClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30',
        };
      case 'MODERATE':
        return {
          label: 'BUFFER PROXIMITY',
          icon: AlertTriangle,
          bgClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30',
        };
      case 'LOW':
        return {
          label: 'NO ACTIVE MAPPED INCIDENTS',
          icon: Info,
          bgClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
        };
      default:
        return {
          label: 'DATA CURRENTLY UNAVAILABLE',
          icon: Info,
          bgClass: 'bg-surface-500/15 text-surface-700 dark:text-surface-400 border-surface-500/30',
        };
    }
  };

  const badge = getBadgeConfig();
  const BadgeIcon = badge.icon;

  return (
    <div
      data-testid="wildfire-risk-card"
      className={cn(
        'p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3.5 transition-colors',
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
            <Flame className="h-4.5 w-4.5" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
              Wildfire & Fynbos WUI Screener
            </h5>
            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              NASA FIRMS NRT thermal detection & TMNP interface
            </p>
          </div>
        </div>

        {/* Status Badge */}
        <span
          className={cn(
            'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border flex items-center gap-1 shrink-0',
            badge.bgClass
          )}
        >
          <BadgeIcon className="h-3 w-3" />
          <span>{badge.label}</span>
        </span>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="p-2.5 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50">
          <span className="text-[10px] uppercase font-bold text-surface-500 dark:text-surface-400">
            Active (72h)
          </span>
          <p className="text-sm font-mono font-bold text-surface-900 dark:text-surface-100 mt-0.5">
            {assessment ? activeCount : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50">
          <span className="text-[10px] uppercase font-bold text-surface-500 dark:text-surface-400">
            Nearest Fire
          </span>
          <p
            className="text-xs font-mono font-semibold text-surface-900 dark:text-surface-100 mt-0.5 truncate"
            title={formattedDistance}
          >
            {assessment ? formattedDistance : '—'}
          </p>
        </div>

        <div className="p-2.5 rounded-lg bg-surface-100/60 dark:bg-surface-800/50 border border-surface-200/50 dark:border-surface-700/50">
          <span className="text-[10px] uppercase font-bold text-surface-500 dark:text-surface-400">
            5-Yr History
          </span>
          <p className="text-sm font-mono font-bold text-surface-900 dark:text-surface-100 mt-0.5">
            {assessment ? `${historicalCount} fires` : '—'}
          </p>
        </div>
      </div>

      {/* Statutory & Provenance Notice */}
      <div className="p-2.5 rounded-lg bg-surface-100/40 dark:bg-surface-800/30 border border-surface-200/40 dark:border-surface-700/40 text-[11px] text-surface-600 dark:text-surface-300 space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-surface-700 dark:text-surface-200">
          <Clock className="h-3.5 w-3.5 text-surface-500 shrink-0" />
          <span>Fynbos Fire Regime Notice (National Veld & Forest Fire Act 101 of 1998)</span>
        </div>
        <p className="leading-relaxed text-[10px] text-surface-500 dark:text-surface-400">
          Table Mountain fynbos vegetation has a natural 10–15 year fire cycle. Absence of active
          thermal anomalies does not guarantee fire immunity. Insurers and developers must verify
          firebreaks and municipal clearing notices.
        </p>
      </div>
    </div>
  );
};
