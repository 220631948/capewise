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
 *   - 2026-11-08: Tokenised every remaining non-contract color to the canonical
 *     state-* scale — tier chips (Critical/High -> state-error, Moderate ->
 *     state-warning, default -> state-success), water-table/floodline status text,
 *     and both statutory banners (rose -> state-error, cyan -> state-info).
 *     No raw hex, no deprecated palette shades.
 *   - 2026-10-07 (OPT-016): Dark-mode shallow water-table depth tokenised from raw
 *     `dark:text-cyan-300` to `dark:text-state-info`; light branch (`text-cyan-700`) untouched.
 *   - 2026-09-22: Initial implementation for Swarm P0 Flood Risk Surface Visibility.
 *   - 2026-11-29 (unslop pass 8): L7 — the three-metric grid is no longer equal:
 *     Stormwater Basin leads full width with Water Table and Floodline Status
 *     compact beside it; M12 — the shallow-water-table indicator's decorative
 *     animate-ping ring is gone (a static estimate, not live data), leaving one
 *     static dot; L18 raised the 9px metric labels to 11px.
 *
 * AI AGENT NOTES:
 *   - Design tokens ONLY: surface-*, primary-*, state-* scales.
 *   - Never hardcode statutory municipal assumptions; source from riskService.
 *   - Minimum 44px touch targets on any interactive triggers.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { SectionHeading } from '@/components/ui/SectionHeading';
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
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import { isProvincialFarmProperties } from '@/services/provincialFarmService';
import { cn } from '@/lib/utils';

export interface FloodWaterTableRiskCardProps {
  /** Pre-evaluated flood & water table risk result */
  risk?: FloodAndWaterTableRiskResult | null;
  /** Canonical statutory hazard verdict from EnvironmentalHazardService */
  hazardAssessment?: EnvironmentalHazardResult | null;
  /** Selected property feature (used if risk is not directly passed) */
  feature?: any;
  /** Elevation in metres above sea level */
  elevationM?: number | null;
  /** Additional CSS container classes */
  className?: string;
}

export const FloodWaterTableRiskCard: React.FC<FloodWaterTableRiskCardProps> = ({
  risk: propRisk,
  hazardAssessment,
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

    const props = (featAny.properties as Record<string, unknown> | undefined) ?? {};
    const isProvincialFarm = isProvincialFarmProperties(feature);
    const municipality = String(
      featAny.municipality ?? props.MUNICNAME ?? props.MUNICIPALITY ?? ''
    ).trim() || null;
    const district = String(
      featAny.district ?? props.DISTRICT ?? props.DISTRICT_N ?? ''
    ).trim() || null;

    return evaluateFloodAndWaterTableRisk(sub, elevation, isFlood, coords, {
      isProvincialFarm,
      municipality,
      district,
      hazardAssessment: hazardAssessment ?? null,
    });
  }, [propRisk, hazardAssessment, feature, elevationM]);

  if (!risk) return null;

  const canonicalVerdict = hazardAssessment?.verdict ?? risk.hazardVerdict;

  const getTierColor = (tier: string) => {
    switch (tier) {
      case 'Critical':
        return 'bg-state-error/15 text-state-error border-state-error/30';
      case 'High':
        return 'bg-state-error/10 text-state-error border-state-error/25';
      case 'Moderate':
        return 'bg-state-warning/15 text-state-warning border-state-warning/30';
      case 'Unverified':
        return 'bg-surface-500/15 text-fg-secondary border-surface-500/30';
      default:
        return 'bg-muted text-fg-primary border-border-default';
    }
  };

  const statutoryStatus = (() => {
    if (risk.isProvincialScreening) {
      if (risk.isFloodHazardArea) {
        return {
          label: '1:50 / 1:100yr Line',
          tone: 'text-state-error',
          detail: 'Statutory attenuation active',
        };
      }
      return {
        label: 'Screening Required',
        tone: 'text-fg-secondary',
        detail: 'Confirm with local municipality / CMA',
      };
    }

    if (canonicalVerdict === 'HAZARD_INTERSECTS' || risk.isFloodHazardArea) {
      return {
        label: 'Hazard Intersects',
        tone: 'text-state-error',
        detail: 'Statutory attenuation active',
      };
    }

    if (canonicalVerdict === 'BUFFER_PROXIMITY') {
      return {
        label: '100m Buffer Proximity',
        tone: 'text-state-warning',
        detail: 'Heightened stormwater review',
      };
    }

    if (canonicalVerdict === 'NO_MAPPED_INTERSECTION') {
      return {
        label: 'No Mapped Intersection',
        tone: 'text-fg-primary',
        detail: 'Caveat applies — verify on site',
      };
    }

    return {
      label: 'Unverified',
      tone: 'text-fg-secondary',
      detail: 'Manual engineering verification required',
    };
  })();

  return (
    <div
      className={cn(
        'bg-elevated rounded-xl border border-border-default p-4 space-y-3.5',
        className
      )}
      role="region"
      aria-label="Statutory flood risk and groundwater intelligence"
    >
      {/* Header with Title and Tier Badge */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-state-info/15 text-state-info shrink-0">
            <Waves className="w-4 h-4" />
          </div>
          <div>
            <SectionHeading className="text-xs font-bold text-fg-primary uppercase tracking-wider leading-tight">
              {risk.isProvincialScreening
                ? 'Provincial Catchment & Groundwater'
                : 'Stormwater Basin & Groundwater'}
            </SectionHeading>
            <p className="text-[10px] text-fg-secondary">
              {risk.isProvincialScreening
                ? 'Western Cape Provincial Catchment & DWS Screening'
                : 'CoCT Catchment Basin & Seasonal Water Table Intelligence'}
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
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
        {/* Metric 1: Stormwater Basin */}
        <div className="sm:col-span-2 bg-muted/70 p-2.5 rounded-lg border border-border-default/60">
          <span className="text-[11px] uppercase font-bold text-fg-secondary block mb-0.5 tracking-wider">
            Stormwater Basin
          </span>
          <span className="text-xs font-bold text-fg-primary block truncate" title={risk.catchmentName}>
            {risk.catchmentName}
          </span>
          <span className="text-[10px] text-fg-secondary block mt-0.5">
            {risk.isProvincialScreening
              ? 'Outside Cape Flats aquifer model — CMA screening required'
              : risk.isLowLyingCatchment
                ? 'Low-lying detention zone'
                : 'Standard regional basin'}
          </span>
        </div>

        {/* Metric 2: Seasonal Water Table */}
        <div className="bg-muted/70 p-2.5 rounded-lg border border-border-default/60">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[11px] uppercase font-bold text-fg-secondary tracking-wider">
              Water Table
            </span>
            {risk.waterTableDepthEstimate === '< 1.5m (Shallow)' && (
              <span className="inline-flex h-2 w-2 rounded-full bg-state-info" />
            )}
          </div>
          <span className={cn(
            'text-xs font-bold block',
            risk.waterTableDepthEstimate === '< 1.5m (Shallow)'
              ? 'text-state-info'
              : 'text-fg-primary'
          )}>
            {risk.waterTableDepthEstimate}
          </span>
          <span className="text-[10px] text-fg-secondary block mt-0.5">
            {risk.waterTableDepthM != null
              ? `~${risk.waterTableDepthM}m below ground level`
              : 'Site hydrogeological verification required'}
          </span>
        </div>

        {/* Metric 3: Statutory Floodline Verdict */}
        <div className="bg-muted/70 p-2.5 rounded-lg border border-border-default/60">
          <span className="text-[11px] uppercase font-bold text-fg-secondary block mb-0.5 tracking-wider">
            Statutory Verdict
          </span>
          <span className={cn('text-xs font-bold block', statutoryStatus.tone)}>
            {statutoryStatus.label}
          </span>
          <span className="text-[10px] text-fg-secondary block mt-0.5">
            {statutoryStatus.detail}
          </span>
        </div>
      </div>

      {/* Statutory Warning Banner */}
      {risk.hasStatutoryWarning && risk.statutoryWarning && (
        <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-3 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-state-error shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold text-state-error uppercase tracking-wider block">
              Statutory Flood Line Notice
            </span>
            <p className="text-xs text-state-error leading-relaxed">
              {risk.statutoryWarning}
            </p>
          </div>
        </div>
      )}

      {/* Shallow Groundwater Alert */}
      {risk.hasWaterTableAlert && risk.waterTableAlert && (
        <div className="bg-state-info/10 border border-state-info/30 rounded-xl p-3 flex items-start gap-2.5">
          <Droplets className="w-4 h-4 text-state-info shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold text-state-info uppercase tracking-wider block">
              Seasonal Shallow Water Table Alert
            </span>
            <p className="text-xs text-state-info leading-relaxed">
              {risk.waterTableAlert}
            </p>
          </div>
        </div>
      )}

      {/* Civil Engineering Recommendations */}
      <div className="space-y-2 pt-1 border-t border-border-default/60">
        <span className="text-[10px] font-bold text-fg-secondary uppercase tracking-wider block">
          Civil Engineering & Planning Controls
        </span>
        <ul className="space-y-1.5">
          {risk.recommendations.map((rec, idx) => (
            <li key={idx} className="flex items-start gap-2 text-xs text-fg-secondary leading-snug">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary-500 shrink-0 mt-0.5" />
              <span>{rec}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Statutory By-Law Citation Footer */}
      <div className="pt-2 border-t border-border-default/60 flex items-center gap-1.5 text-[10px] text-fg-secondary dark:text-surface-500">
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span>
          Statutory Authority: City of Cape Town Stormwater Management By-Law (2005) & Management of Urban Stormwater Impacts Policy.
        </span>
      </div>
    </div>
  );
};
