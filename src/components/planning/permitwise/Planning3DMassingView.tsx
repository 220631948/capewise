/**
 * ============================================================
 * FILE: src/components/planning/permitwise/Planning3DMassingView.tsx
 * PURPOSE:
 *   Dedicated 3D Building Envelope and Massing Preview component for
 *   the PermitWise planning drawer. Connects the DMS 2015 massing
 *   calculator with Section 42 departure deltas to visualize permitted
 *   versus proposed building volumes in real time.
 *
 * RESPONSIBILITIES:
 *   - Render 3D massing building envelope simulator for selected parcel
 *   - Display statutory bulk parameters (permissible height, GFA, coverage, setbacks)
 *   - Highlight dimensional variances when proposal exceeds statutory envelope
 *   - Provide 1-click trigger to inspect Section 42 departures or export dossier
 *
 * ARCHITECTURE ROLE:
 *   Sub-view component mounted in ParcelPlanningTab.tsx under 'massing_3d'.
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/components/3d/MassingSimulator
 *   - @/services/ZoningEnvelopeMassingService
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Forwarded proposedHeightM and onProposedHeightChange between MassingSimulator and CadDxfExportCard.
 * ============================================================
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router';
import { ErfRecord } from '@/types/spatial';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import { MassingSimulator } from '@/components/3d/MassingSimulator';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { CadDxfExportCard, type CadDxfExportCardProps } from '@/components/planning/CadDxfExportCard';
import { Building2, Box, ShieldAlert, ArrowUpRight, CheckCircle2 } from 'lucide-react';

const RouterBoundCadDxfExportCard: React.FC<CadDxfExportCardProps> = ({
  onSignIn,
  onSignUp,
  ...props
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const handleSignIn = useCallback(() => {
    if (onSignIn) {
      onSignIn();
      return;
    }
    navigate(buildAuthRouteUrl('/sign-in', { returnTo: location, source: 'cad_dxf_massing' }), {
      state: { from: location },
    });
  }, [location, navigate, onSignIn]);

  const handleSignUp = useCallback(() => {
    if (onSignUp) {
      onSignUp();
      return;
    }
    navigate(buildAuthRouteUrl('/sign-up', { returnTo: location, source: 'cad_dxf_massing' }), {
      state: { from: location },
    });
  }, [location, navigate, onSignUp]);

  return <CadDxfExportCard {...props} onSignIn={handleSignIn} onSignUp={handleSignUp} />;
};

export interface Planning3DMassingViewProps {
  feature: ErfRecord;
  proposedHeightM?: number;
  onProposedHeightChange?: (heightM: number | undefined) => void;
  proposedGfaM2?: number;
  onNavigateToDepartures?: () => void;
  onNavigateToDossier?: () => void;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
}

export const Planning3DMassingView: React.FC<Planning3DMassingViewProps> = ({
  feature,
  proposedHeightM,
  onProposedHeightChange,
  proposedGfaM2,
  onNavigateToDepartures,
  onNavigateToDossier,
  onSignIn,
  onSignUp,
  onExportDossier,
}) => {
  const [localProposedHeightM, setLocalProposedHeightM] = useState<number | undefined>(proposedHeightM);
  const effectiveProposedHeightM = onProposedHeightChange ? proposedHeightM : localProposedHeightM;
  const handleProposedHeightChange = onProposedHeightChange ?? setLocalProposedHeightM;
  const inRouterContext = useInRouterContext();
  const parcelAreaM2 = useMemo(() => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const featAny = feature as unknown as Record<string, unknown>;
    const raw = Number(
      feature.areaSqm ||
      props['SHAPE.STArea()'] ||
      props.SHAPE_Area ||
      props.Shape_Area ||
      props.AREA_SQM ||
      props.areaSqm ||
      featAny.extentSqm ||
      featAny.extentM2 ||
      500
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 500;
  }, [feature]);

  const zoningCode = feature.zoning || 'SR1';
  const baseParams = useMemo(() => getDmsZoningParams(zoningCode), [zoningCode]);
  const statutoryBulk = useMemo(() => calculateStatutoryBulk({ parcelAreaM2, zoningCode }), [parcelAreaM2, zoningCode]);

  const hasHeightDeparture =
    effectiveProposedHeightM !== undefined && effectiveProposedHeightM > statutoryBulk.maxPermissibleHeightMeters;
  const heightDelta = hasHeightDeparture
    ? (effectiveProposedHeightM - statutoryBulk.maxPermissibleHeightMeters).toFixed(1)
    : '0';

  const hasGfaDeparture = proposedGfaM2 !== undefined && proposedGfaM2 > statutoryBulk.gfaM2;
  const gfaDelta = hasGfaDeparture ? (proposedGfaM2! - statutoryBulk.gfaM2).toFixed(0) : '0';

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-elevated border border-border-default rounded-xl p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary-500/10 dark:bg-primary-500/20 text-primary-600 dark:text-primary-400 flex items-center justify-center">
              <Box className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                DMS 2015 3D Building Envelope
              </h4>
              <p className="text-[11px] text-surface-500">
                Statutory volumetric limits for {zoningCode} • Erf {feature.erfNumber || feature.id}
              </p>
            </div>
          </div>
          <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
            {baseParams.category}
          </span>
        </div>
      </div>

      {/* 3D Massing Canvas Simulator */}
      <div className="rounded-xl overflow-hidden border border-border-default bg-surface-900 p-2">
        <MassingSimulator
          parcelAreaM2={parcelAreaM2}
          zoningCode={zoningCode}
          erfNumber={String(feature.erfNumber || feature.id || '1029')}
          proposedHeightM={effectiveProposedHeightM}
          onProposedHeightChange={handleProposedHeightChange}
        />
      </div>

      {/* Statutory Parameters vs Proposal Matrix */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="p-3 rounded-lg border border-border-default bg-elevated/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary block mb-0.5">Permissible Height</span>
          <span className="text-sm font-extrabold font-mono text-fg-primary">
            {statutoryBulk.maxPermissibleHeightMeters.toFixed(1)}m
          </span>
          <span className="text-[10px] text-surface-500 block">
            ~{statutoryBulk.estimatedStoreys} Storeys max
          </span>
          {hasHeightDeparture ? (
            <span className="inline-flex items-center gap-1 text-[10px] text-state-warning font-semibold mt-1">
              <ShieldAlert className="w-3 h-3" /> +{heightDelta}m departure
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] text-state-success font-semibold mt-1">
              <CheckCircle2 className="w-3 h-3" /> Envelope compliant
            </span>
          )}
        </div>

        <div className="p-3 rounded-lg border border-border-default bg-elevated/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary block mb-0.5">Permissible Floor Area</span>
          <span className="text-sm font-extrabold font-mono text-fg-primary">
            {statutoryBulk.gfaM2.toLocaleString()} m²
          </span>
          <span className="text-[10px] text-surface-500 block">
            FAR {statutoryBulk.floorFactor} {statutoryBulk.isFloorSpaceCapped ? '(Capped)' : ''}
          </span>
          {hasGfaDeparture ? (
            <span className="inline-flex items-center gap-1 text-[10px] text-state-warning font-semibold mt-1">
              <ShieldAlert className="w-3 h-3" /> +{gfaDelta}m² departure
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] text-state-success font-semibold mt-1">
              <CheckCircle2 className="w-3 h-3" /> Within statutory GFA
            </span>
          )}
        </div>

        <div className="p-3 rounded-lg border border-border-default bg-elevated/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary block mb-0.5">Max Ground Coverage</span>
          <span className="text-sm font-extrabold font-mono text-fg-primary">
            {statutoryBulk.maxCoveragePercent !== null ? `${statutoryBulk.maxCoveragePercent}%` : 'N/a'}
          </span>
          <span className="text-[10px] text-surface-500 block">
            {statutoryBulk.maxCoverageFootprintM2 !== null
              ? `${statutoryBulk.maxCoverageFootprintM2.toLocaleString()} m² footprint`
              : 'No statutory cap'}
          </span>
        </div>

        <div className="p-3 rounded-lg border border-border-default bg-elevated/50">
          <span className="text-[10px] uppercase font-bold text-fg-secondary block mb-0.5">Building Setbacks</span>
          <span className="text-sm font-extrabold font-mono text-fg-primary">
            {baseParams.setbacks.streetMeters}m / {baseParams.setbacks.commonBoundaryMeters}m
          </span>
          <span className="text-[10px] text-surface-500 block">
            Street / Common lines
          </span>
        </div>
      </div>

      {/* Architect 4-layer CAD / DXF Export */}
      {inRouterContext ? (
        <RouterBoundCadDxfExportCard
          feature={feature}
          proposedHeightM={effectiveProposedHeightM}
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          onExportDossier={onExportDossier}
        />
      ) : (
        <CadDxfExportCard
          feature={feature}
          proposedHeightM={effectiveProposedHeightM}
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          onExportDossier={onExportDossier}
        />
      )}

      {/* Action Row */}
      <div className="flex items-center gap-2 pt-2">
        {onNavigateToDepartures && (
          <button
            type="button"
            onClick={onNavigateToDepartures}
            className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-muted hover:bg-muted text-fg-primary font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Simulate Departures</span>
          </button>
        )}

        {onNavigateToDossier && (
          <button
            type="button"
            onClick={onNavigateToDossier}
            className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-sm"
          >
            <span>Generate Dossier</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Statutory Disclaimer */}
      <p className="text-[10px] text-fg-secondary leading-tight">
        * Statutory envelope derived from City of Cape Town Development Management Scheme (DMS 2015). Indicative spatial modeling; does not replace formal municipal land use approval under Act 36 of 2002.
      </p>
    </div>
  );
};
