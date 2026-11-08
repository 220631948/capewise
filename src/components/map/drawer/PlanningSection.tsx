/**
 * ============================================================
 * FILE: src/components/map/drawer/PlanningSection.tsx | PURPOSE: Planning section of the RightDetailDrawer — urban planning controls, statutory restrictions, 3D volumetric massing envelopes, and site assembly studio. Consumes shared drawer state via useDrawerTab(); owns section-specific 3D envelope scenario computation. | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Created for P2 drawer section split; extracted from PlanningTab.tsx which is now re-exported as an alias for backward compatibility.
 * ============================================================
 */
import React, { Suspense } from 'react';
import { ParcelPlanningTab } from '@/components/planning/ParcelPlanningTab';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import { cn } from '@/lib/utils';
import { useDrawerTab } from './DrawerContext';
import { calculateScenarioBulk } from '@/services/siteAssemblyService';

const SiteAssemblyStudio = React.lazy(() =>
  import('@/components/map/SiteAssemblyStudio').then((m) => ({ default: m.SiteAssemblyStudio })),
);

export interface PlanningSectionProps {
  className?: string;
}

export const PlanningSection: React.FC<PlanningSectionProps> = ({ className }) => {
  const {
    feature,
    assembledParcels,
    onRemoveAssembledParcel,
    onClearAssembly,
    onAddCurrentFeatureToAssembly,
    onToggle3dEnvelope,
    is3dEnvelopeActive,
  } = useDrawerTab();

  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* 3D Volumetric Massing Envelope */}
      <Parcel3DMassingCard
        feature={feature}
        onToggle3dEnvelope={(active) => {
          if (onToggle3dEnvelope) {
            const featAny = feature as unknown as Record<string, any>;
            const rawArea = feature.areaSqm || featAny?.['SHAPE.STArea()'] || featAny?.extentSqm || 500;
            const scenario = calculateScenarioBulk(
              Number(rawArea) > 0 ? Number(rawArea) : 500,
              feature.zoning || 'SR1',
            );
            onToggle3dEnvelope(active, scenario);
          }
        }}
        is3dEnvelopeActive={is3dEnvelopeActive}
      />

      {/* Statutory Planning Controls & Scheme Envelopes */}
      <ParcelPlanningTab feature={feature} />

      {/* Multi-Parcel Site Assembly Studio */}
      {assembledParcels.length > 0 && (
        <Suspense fallback={<div className="p-4 text-xs font-mono text-surface-500">Loading Site Assembly Studio…</div>}>
          <SiteAssemblyStudio
            parcels={assembledParcels}
            onRemoveParcel={onRemoveAssembledParcel || (() => {})}
            onClearAssembly={onClearAssembly || (() => {})}
            onToggle3dEnvelope={onToggle3dEnvelope}
            is3dEnvelopeActive={is3dEnvelopeActive}
          />
        </Suspense>
      )}
    </div>
  );
};
