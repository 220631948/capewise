/**
 * ============================================================
 * FILE: src/components/map/drawer/ZoningTab.tsx
 * PURPOSE:
 *   City of Cape Town Development Management Scheme (DMS 2015) statutory
 *   rights, bulk parameters, Heritage Protection Overlay Zone (HPOZ), and
 *   planning risk constraints tab for RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Render DMS 2015 development rights envelope (bulk, height, setbacks)
 *   - Display statutory Heritage Protection Overlay Zone status (CoCT HPOZ)
 *   - Display Cape Flats low-lying stormwater catchment and flood hazard advisories
 *   - Host PropertyRiskPanel with environmental and compliance scoring
 *
 * ARCHITECTURE ROLE:
 *   Statutory planning and zoning tab inside RightDetailDrawer. Extracted in Phase 3.
 *
 * KEY ELEMENTS:
 *   - ZoningTab (exported React.FC component)
 *   - DMS 2015 Development Rights Envelope card
 *   - Heritage Protection Overlay Zone (HPOZ) card
 *   - Stormwater catchment warning
 *   - PropertyRiskPanel integration
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Scale, ShieldCheck, Waves, Info, AlertTriangle)
 *   - @/components/risk/PropertyRiskPanel
 *   - @/components/ui/ConfidenceBadge
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTabComponentProps)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature, zoningEnvelope, heritageStatus, isLowLyingCatchment, propertyRisk)
 *   Output: UI rendering of statutory zoning parameters and constraints
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Integrated FloodWaterTableRiskCard for statutory flood plain & water table engineering controls.
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: purged non-compliant emerald classes
 *     in favor of primary-* and state-success tokens; applied text-[10px] font-bold uppercase
 *     tracking-wider micro-labels; formatted dimensions and bulk with tabular-nums font-mono.
 *   - 2026-11-08: Statutory setbacks and primary-uses rows now stack with
 *     `flex-wrap items-baseline` + `min-w-0` instead of a fixed `justify-between`
 *     pair, so long DMS 2015 use strings and long setback figures wrap inside a narrow
 *     drawer instead of overflowing the panel (the old `truncate max-w-[240px]`
 *     silently hid permitted-use text).
 *   - 2026-11-29 (unslop pass 8): L7 — the DMS 2015 envelope metric grid is no longer
 *     four equal tiles: Floor Factor leads as a full-width row above three compact
 *     tiles, giving the block a hierarchy instead of a flat quartet.
 *
 * AI AGENT NOTES:
 *   - Strictly follow statutory CoCT DMS 2015 parameter names
 *   - Design tokens: surface-*, primary-*, state-* scales only
 * ============================================================
 */

import React from 'react';
import { Scale, ShieldCheck } from 'lucide-react';
import { PropertyRiskPanel } from '@/components/risk/PropertyRiskPanel';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { DataConfidenceTier } from '@/types/confidence';
import { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

export const ZoningTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  zoningEnvelope,
  heritageStatus,
  propertyRisk,
  className,
}) => {
  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* DMS 2015 Statutory Development Rights Envelope */}
      <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
              DMS 2015 Development Rights Envelope
            </h4>
          </div>
          <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20">
            {zoningEnvelope.zoningCode}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center pt-1">
          <div className="col-span-2 sm:col-span-6 bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-0.5">
              Floor Factor
            </span>
            <span className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
              {zoningEnvelope.floorFactor.toFixed(1)}
            </span>
            <span className="tabular-nums font-mono text-[10px] text-surface-500 block truncate">
              {zoningEnvelope.maxPermissibleBulkM2} m² bulk
            </span>
          </div>

          <div className="sm:col-span-2 bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-0.5">
              Max Height
            </span>
            <span className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
              {zoningEnvelope.maxHeightM.toFixed(1)}m
            </span>
            <span className="text-[10px] text-surface-500 block">wall plate</span>
          </div>

          <div className="sm:col-span-2 bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-0.5">
              Coverage
            </span>
            <span className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
              {zoningEnvelope.coveragePct}%
            </span>
            <span className="tabular-nums font-mono text-[10px] text-surface-500 block truncate">
              {zoningEnvelope.maxFootprintM2} m² base
            </span>
          </div>

          <div className="sm:col-span-2 bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block mb-0.5">
              2nd Dwelling
            </span>
            <span className="text-xs font-bold text-state-success block pt-0.5">
              {zoningEnvelope.secondDwellingAllowed ? 'Permitted' : 'Consent'}
            </span>
            <span className="text-[10px] text-surface-500 block">As of right</span>
          </div>
        </div>

        <div className="pt-2 flex flex-col gap-1.5 text-xs text-surface-600 dark:text-surface-400 border-t border-surface-200/60 dark:border-surface-800/60">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">
              Statutory Setbacks:
            </span>
            <span className="tabular-nums font-mono font-medium text-surface-800 dark:text-surface-200">
              Street: {zoningEnvelope.streetSetbackM}m · Boundary: {zoningEnvelope.boundarySetbackM}
              m
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">
              Primary Permitted Uses:
            </span>
            <span
              className="font-medium text-surface-800 dark:text-surface-200 break-words min-w-0"
              title={zoningEnvelope.primaryUses}
            >
              {zoningEnvelope.primaryUses}
            </span>
          </div>
        </div>
      </div>

      {/* Heritage Protection Overlay Zone (HPOZ) */}
      <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-2 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary-500" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
              Heritage Protection Overlay (HPOZ)
            </h4>
          </div>
          {heritageStatus && (
            <ConfidenceBadge
              tier={
                heritageStatus.status === 'inside'
                  ? DataConfidenceTier.VERIFIED
                  : DataConfidenceTier.COMPUTED
              }
              source="CoCT HPOZ Register"
            />
          )}
        </div>

        <p className="text-xs text-surface-700 dark:text-surface-300 leading-relaxed">
          {heritageStatus?.status === 'inside'
            ? `Within promulgated ${heritageStatus.zoneName} (${heritageStatus.grade}). Statutory NHRA Section 34 permit required for structures older than 60 years.`
            : heritageStatus?.status === 'buffer_50m'
              ? `Within 50m advisory buffer of ${heritageStatus.zoneName}. Visual and heritage impact assessment recommended.`
              : 'Outside formal Heritage Protection Overlay Zone demarcations.'}
        </p>
      </div>

      {/* Statutory Flood Risk, Catchment Basin & Groundwater Intelligence */}
      <FloodWaterTableRiskCard feature={feature} elevationM={elevation} />

      {/* Property Risk Evaluation Panel */}
      {propertyRisk && <PropertyRiskPanel risk={propertyRisk} />}
    </div>
  );
};
