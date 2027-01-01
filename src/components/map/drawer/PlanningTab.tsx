/**
 * ============================================================
 * FILE: src/components/map/drawer/PlanningTab.tsx
 * PURPOSE:
 *   Urban planning controls, statutory restrictions, 3D volumetric
 *   massing envelopes, and site assembly studio tab for RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Render ParcelPlanningTab (scheme restrictions, consents, departures)
 *   - Host Parcel3DMassingCard (volumetric building envelope modeling)
 *   - Host SiteAssemblyStudio (multi-parcel assembly & bulk consolidation)
 *
 * ARCHITECTURE ROLE:
 *   Planning and design tab inside RightDetailDrawer. Extracted in Phase 3.
 *
 * KEY ELEMENTS:
 *   - PlanningTab (exported React.FC component)
 *   - ParcelPlanningTab integration
 *   - Parcel3DMassingCard integration
 *   - SiteAssemblyStudio lazy integration
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Layers, Box, Building, Sparkles)
 *   - @/components/planning/ParcelPlanningTab
 *   - @/components/map/Parcel3DMassingCard
 *   - @/components/map/SiteAssemblyStudio
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTabComponentProps)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature, assembledParcels, 3D envelope handlers)
 *   Output: 3D envelope toggle events, assembly parcel mutations
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: standardized micro-labels,
 *     tabular-nums font-mono values, and token safety compliance.
 *
 * AI AGENT NOTES:
 *   - SiteAssemblyStudio is lazy-loaded with Suspense boundary
 *   - Design tokens: surface-* and primary-* scales only
 * ============================================================
 */

import React, { Suspense } from 'react';
import { ParcelPlanningTab } from '@/components/planning/ParcelPlanningTab';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

import { calculateScenarioBulk } from '@/services/siteAssemblyService';

const SiteAssemblyStudio = React.lazy(() =>
  import('@/components/map/SiteAssemblyStudio').then((m) => ({ default: m.SiteAssemblyStudio }))
);

export const PlanningTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  assembledParcels,
  onRemoveAssembledParcel,
  onClearAssembly,
  onAddCurrentFeatureToAssembly,
  onLoadAssembledParcels,
  onToggle3dEnvelope,
  is3dEnvelopeActive,
  onOpenCommercialCheckout,
  className,
}) => {
  return (
    <div className={cn("space-y-4", className)}>
      {/* 3D Volumetric Massing Envelope */}
      <Parcel3DMassingCard
        feature={feature}
        onToggle3dEnvelope={(active) => {
          if (onToggle3dEnvelope) {
            const featAny = feature as unknown as Record<string, any>;
            const rawArea = feature.areaSqm || featAny?.['SHAPE.STArea()'] || featAny?.extentSqm || 500;
            const scenario = calculateScenarioBulk(
              Number(rawArea) > 0 ? Number(rawArea) : 500,
              feature.zoning || 'SR1'
            );
            onToggle3dEnvelope(active, scenario);
          }
        }}
        is3dEnvelopeActive={is3dEnvelopeActive}
      />

      {/* Statutory Planning Controls & Scheme Envelopes */}
      <ParcelPlanningTab
        feature={feature}
        elevation={elevation}
        onOpenCommercialCheckout={onOpenCommercialCheckout}
      />

      {/* Multi-Parcel Site Assembly Studio */}
      {assembledParcels.length > 0 && (
        <Suspense fallback={<div className="p-4 text-xs font-mono text-surface-500">Loading Site Assembly Studio…</div>}>
          <SiteAssemblyStudio
            parcels={assembledParcels}
            onRemoveParcel={onRemoveAssembledParcel || (() => {})}
            onClearAssembly={onClearAssembly || (() => {})}
            onLoadParcels={onLoadAssembledParcels}
            onToggle3dEnvelope={onToggle3dEnvelope}
            is3dEnvelopeActive={is3dEnvelopeActive}
          />
        </Suspense>
      )}
    </div>
  );
};
