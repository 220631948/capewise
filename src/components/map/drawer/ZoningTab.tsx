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
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *
 * AI AGENT NOTES:
 *   - Strictly follow statutory CoCT DMS 2015 parameter names
 *   - Design tokens: surface-*, primary-*, state-* scales only
 * ============================================================
 */

import React from 'react';
import { Scale, ShieldCheck, Waves } from 'lucide-react';
import { PropertyRiskPanel } from '@/components/risk/PropertyRiskPanel';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { DataConfidenceTier } from '@/types/confidence';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

export const ZoningTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  zoningEnvelope,
  heritageStatus,
  isLowLyingCatchment,
  propertyRisk,
  className,
}) => {
  return (
    <div className={cn("space-y-4 animate-in fade-in", className)}>
      {/* DMS 2015 Statutory Development Rights Envelope */}
      <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
              DMS 2015 Development Rights Envelope
            </h4>
          </div>
          <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
            {zoningEnvelope.zoningCode}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center pt-1">
          <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5">Floor Factor</span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">{zoningEnvelope.floorFactor.toFixed(1)}</span>
            <span className="text-[10px] text-surface-400 block truncate">{zoningEnvelope.maxPermissibleBulkM2} m² bulk</span>
          </div>

          <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5">Max Height</span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">{zoningEnvelope.maxHeightM.toFixed(1)}m</span>
            <span className="text-[10px] text-surface-400 block">wall plate</span>
          </div>

          <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5">Coverage</span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">{zoningEnvelope.coveragePct}%</span>
            <span className="text-[10px] text-surface-400 block truncate">{zoningEnvelope.maxFootprintM2} m² base</span>
          </div>

          <div className="bg-surface-100/70 dark:bg-surface-800/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/60">
            <span className="text-[9px] uppercase font-bold text-surface-400 block mb-0.5">2nd Dwelling</span>
            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
              {zoningEnvelope.secondDwellingAllowed ? 'Permitted' : 'Consent'}
            </span>
            <span className="text-[10px] text-surface-400 block">As of right</span>
          </div>
        </div>

        <div className="pt-2 flex flex-col gap-1.5 text-xs text-surface-600 dark:text-surface-400 border-t border-surface-200/60 dark:border-surface-800/60">
          <div className="flex items-center justify-between">
            <span className="text-surface-500">Statutory Setbacks:</span>
            <span className="font-medium text-surface-800 dark:text-surface-200">
              Street: {zoningEnvelope.streetSetbackM}m · Common Boundary: {zoningEnvelope.boundarySetbackM}m
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-surface-500">Primary Permitted Uses:</span>
            <span className="font-medium text-surface-800 dark:text-surface-200 truncate max-w-[240px]" title={zoningEnvelope.primaryUses}>
              {zoningEnvelope.primaryUses}
            </span>
          </div>
        </div>
      </div>

      {/* Heritage Protection Overlay Zone (HPOZ) */}
      <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary-500" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
              Heritage Protection Overlay (HPOZ)
            </h4>
          </div>
          {heritageStatus && (
            <ConfidenceBadge
              tier={heritageStatus.status === 'inside' ? DataConfidenceTier.VERIFIED : DataConfidenceTier.COMPUTED}
              source="CoCT HPOZ Register"
            />
          )}
        </div>

        <p className="text-xs text-surface-700 dark:text-surface-300">
          {heritageStatus?.status === 'inside'
            ? `Within promulgated ${heritageStatus.zoneName} (${heritageStatus.grade}). Statutory NHRA Section 34 permit required for structures older than 60 years.`
            : heritageStatus?.status === 'buffer_50m'
            ? `Within 50m advisory buffer of ${heritageStatus.zoneName}. Visual and heritage impact assessment recommended.`
            : 'Outside formal Heritage Protection Overlay Zone demarcations.'}
        </p>
      </div>

      {/* Cape Flats Stormwater Detention Catchment */}
      {isLowLyingCatchment && (
        <div className="bg-cyan-500/10 dark:bg-cyan-950/40 border border-cyan-500/30 dark:border-cyan-700/50 p-4 rounded-xl flex items-start gap-3">
          <div className="p-2 rounded-lg bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 shrink-0 mt-0.5">
            <Waves className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-cyan-900 dark:text-cyan-100 uppercase tracking-wider">
                Cape Flats Low-Lying Stormwater Catchment
              </span>
              <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-800 dark:text-cyan-200 border border-cyan-500/30">
                Water-Table &lt; 1.5m
              </span>
            </div>
            <p className="text-xs text-cyan-800 dark:text-cyan-200/90 leading-relaxed">
              Keysers River & Sand River low-lying catchment. Subsurface stormwater attenuation and damp-proofing engineering required under City of Cape Town Stormwater By-Law.
            </p>
          </div>
        </div>
      )}

      {/* Property Risk Evaluation Panel */}
      {propertyRisk && <PropertyRiskPanel risk={propertyRisk} />}
    </div>
  );
};
