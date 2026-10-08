/**
 * ============================================================
 * FILE: src/components/map/drawer/FloodWaterTableRiskCard.tsx
 * PURPOSE:
 *   Comprehensive statutory flood hazard, Cape Flats stormwater catchment,
 *   and seasonal shallow water table risk intelligence card for CapeWise.
 *   Provides property analysts and planning consultants with immediate,
 *   actionable statutory warnings and civil engineering compliance controls.
 *
 * RESPONSIBILITIES:
 *   - Display statutory flood plain (1:50 / 1:100-year) hazard exposure tier.
 *   - Identify designated regional stormwater catchment and aquifer basins
 *     (e.g., Keysers/Sand River, Cape Flats Aquifer, Kuils River, Salt River).
 *   - Estimate seasonal groundwater water-table depth (<1.5m shallow alert).
 *   - Present civil engineering recommendations including Finished Floor Level (FFL)
 *     and Stormwater Management Plan (SWMP) requirements under CoCT By-Law.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in RightDetailDrawer tabs (EnvironmentTab and ZoningTab)
 *   to ensure flood risk surface visibility across planning and climate workflows.
 *
 * KEY ELEMENTS:
 *   - FloodWaterTableRiskCard (exported React.FC component)
 *   - FloodWaterTableRiskCardProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Waves, Droplets, ShieldAlert, CheckCircle2, FileText)
 *   - @/services/riskService (evaluateFloodAndWaterTableRisk, FloodAndWaterTableRiskResult)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     risk (pre-computed FloodAndWaterTableRiskResult) OR feature (ErfRecord) + elevationM.
 *   Output:
 *     Statutory flood risk card UI with badges, warnings, and engineering recommendations.
 *
 * CHANGE NOTES:
 *   - 2026-10-07 (OPT-016): Dark-mode shallow water-table depth tokenised from raw
 *     `dark:text-cyan-300` to `dark:text-state-info`; light branch (`text-cyan-700`) untouched.
 *   - 2026-09-22: Initial implementation for Swarm P0 Flood Risk Surface Visibility.
 *
 * AI AGENT NOTES:
 *   - Design tokens ONLY: surface-*, primary-*, state-* scales.
 *   - Never hardcode statutory municipal assumptions; source from riskService.
 *   - Minimum 44px touch targets on any interactive triggers.
 * ============================================================
 */

import React, { useMemo } from 'react';
import {
  Waves,
  Droplets,
  ShieldAlert,
  CheckCircle2,
  FileText
} from 'lucide-react';
import {
  evaluateFloodAndWaterTableRisk,
  type FloodAndWaterTableRiskResult
} from '@/services/riskService';
import { cn } from '@/lib/utils';

export interface FloodWaterTableRiskCardProps {
  /** Pre-evaluated flood & water table risk result */
  risk?: FloodAndWaterTableRiskResult | null;
  /** Selected property feature (used if risk is not directly passed) */
  feature?: any;
  /** Elevation in metres above sea level */
  elevationM?: number | null;
  /** Additional CSS container classes */
  className?: string;
}

export const FloodWaterTableRiskCard: React.FC<FloodWaterTableRiskCardProps> = ({
  risk: propRisk,
  feature,
  elevationM,
  className
}) => {
  const risk = useMemo(() => {
    if (propRisk) return propRisk;
    if (!feature) return null;

    const sub = String(feature.suburb || feature.allotmentArea || feature.address || '');
    const featAny = feature as Record<string, unknown>;
    const elevation = typeof elevationM === 'number' && !isNaN(elevationM)
      ? elevationM
      : (typeof featAny.elevationM === 'number' ? featAny.elevationM : null);

    const isFlood = Boolean(
      feature.floodHazardArea ||
      featAny.floodHazardArea ||
      (featAny.properties as Record<string, unknown> | undefined)?.FLOOD_HAZARD
    );

    const lng = feature.center?.lng ?? (featAny.centroidLng as number | undefined) ?? (Array.isArray(featAny.lngLat) ? featAny.lngLat[0] : undefined);
    const lat = feature.center?.lat ?? (featAny.centroidLat as number | undefined) ?? (Array.isArray(featAny.lngLat) ? featAny.lngLat[1] : undefined);
    const coords: [number, number] | null = (typeof lng === 'number' && typeof lat === 'number' && Number.isFinite(lng) && Number.isFinite(lat))
      ? [lng, lat]
      : null;

    return evaluateFloodAndWaterTableRisk(sub, elevation, isFlood, coords);
  }, [propRisk, feature, elevationM]);

  if (!risk) return null;

  const getTierColor = (tier: string) => {
    switch (tier) {
      case 'Critical':
        return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
      case 'High':
        return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30';
      case 'Moderate':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
      default:
        return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    }
  };

  return (
    <div
      className={cn(
        'bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-4 space-y-3.5',
        className
      )}
      role="region"
      aria-label="Statutory flood risk and groundwater intelligence"
    >
      {/* Header with Title and Tier Badge */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 shrink-0">
            <Waves className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider leading-tight">
              Flood Risk & Groundwater
            </h4>
            <p className="text-[10px] text-surface-500 dark:text-surface-400">
              CoCT Catchment & Stormwater By-Law Compliance
            </p>
          </div>
        </div>

        <span
          className={cn(
            'text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border',
            getTierColor(risk.floodRiskTier)
          )}
        >
          {risk.floodRiskTier} Risk Tier
        </span>
      </div>

      {/* 3-Column Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-left">
        {/* Metric 1: Stormwater Basin */}
        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
          <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5 tracking-wider">
            Stormwater Basin
          </span>
          <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block truncate" title={risk.catchmentName}>
            {risk.catchmentName}
          </span>
          <span className="text-[10px] text-surface-400 block mt-0.5">
            {risk.isLowLyingCatchment ? 'Low-lying detention zone' : 'Standard regional basin'}
          </span>
        </div>

        {/* Metric 2: Seasonal Water Table */}
        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[9px] uppercase font-bold text-surface-400 tracking-wider">
              Water Table
            </span>
            {risk.waterTableDepthEstimate === '< 1.5m (Shallow)' && (
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-500" />
              </span>
            )}
          </div>
          <span className={cn(
            'text-xs font-bold block',
            risk.waterTableDepthEstimate === '< 1.5m (Shallow)'
              ? 'text-cyan-700 dark:text-state-info'
              : 'text-surface-900 dark:text-surface-100'
          )}>
            {risk.waterTableDepthEstimate}
          </span>
          <span className="text-[10px] text-surface-400 block mt-0.5">
            ~{risk.waterTableDepthM}m below ground level
          </span>
        </div>

        {/* Metric 3: Floodline Exposure */}
        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
          <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5 tracking-wider">
            Floodline Status
          </span>
          <span className={cn(
            'text-xs font-bold block',
            risk.isFloodHazardArea
              ? 'text-rose-700 dark:text-rose-400'
              : 'text-emerald-700 dark:text-emerald-400'
          )}>
            {risk.isFloodHazardArea ? '1:50 / 1:100yr Line' : 'Outside Floodline'}
          </span>
          <span className="text-[10px] text-surface-400 block mt-0.5">
            {risk.isFloodHazardArea ? 'Statutory attenuation active' : 'Standard drainage profile'}
          </span>
        </div>
      </div>

      {/* Statutory Warning Banner */}
      {risk.hasStatutoryWarning && risk.statutoryWarning && (
        <div className="bg-rose-500/10 dark:bg-rose-950/40 border border-rose-500/30 rounded-xl p-3 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold text-rose-800 dark:text-rose-200 uppercase tracking-wider block">
              Statutory Flood Line Notice
            </span>
            <p className="text-xs text-rose-800 dark:text-rose-200/90 leading-relaxed">
              {risk.statutoryWarning}
            </p>
          </div>
        </div>
      )}

      {/* Shallow Groundwater Alert */}
      {risk.hasWaterTableAlert && risk.waterTableAlert && (
        <div className="bg-cyan-500/10 dark:bg-cyan-950/40 border border-cyan-500/30 rounded-xl p-3 flex items-start gap-2.5">
          <Droplets className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold text-cyan-800 dark:text-cyan-200 uppercase tracking-wider block">
              Seasonal Shallow Water Table Alert
            </span>
            <p className="text-xs text-cyan-800 dark:text-cyan-200/90 leading-relaxed">
              {risk.waterTableAlert}
            </p>
          </div>
        </div>
      )}

      {/* Civil Engineering Recommendations */}
      <div className="space-y-2 pt-1 border-t border-surface-200/60 dark:border-surface-800/60">
        <span className="text-[10px] font-bold text-surface-500 dark:text-surface-400 uppercase tracking-wider block">
          Civil Engineering & Planning Controls
        </span>
        <ul className="space-y-1.5">
          {risk.recommendations.map((rec, idx) => (
            <li key={idx} className="flex items-start gap-2 text-xs text-surface-700 dark:text-surface-300 leading-snug">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary-500 shrink-0 mt-0.5" />
              <span>{rec}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Statutory By-Law Citation Footer */}
      <div className="pt-2 border-t border-surface-200/60 dark:border-surface-800/60 flex items-center gap-1.5 text-[10px] text-surface-400 dark:text-surface-500">
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span>
          Statutory Authority: City of Cape Town Stormwater Management By-Law (2005) & Management of Urban Stormwater Impacts Policy.
        </span>
      </div>
    </div>
  );
};
