/**
 * ============================================================
 * FILE: src/components/map/Parcel3DMassingCard.tsx
 * PURPOSE:
 *   Interactive 3D Massing and Statutory Zoning Envelope inspection card
 *   for the RightDetailDrawer. Displays City of Cape Town Development
 *   Management Scheme (DMS) statutory parameters including permissible
 *   height, floor factor, gross floor area (GFA), site coverage footprint,
 *   statutory setback lines, and storeys estimation.
 *
 * RESPONSIBILITIES:
 *   - Display statutory zoning scheme classification and base zone
 *   - Present maximum permissible building height and storeys estimate
 *   - Present permissible floor factor (FAR) and maximum Gross Floor Area (GFA)
 *   - Highlight statutory caps (e.g. SR1 1500m² cap) with advisory badges
 *   - Display maximum site coverage footprint percentage and square meterage
 *   - Render street building line and common boundary setback requirements
 *   - Render City of Cape Town statutory advisory disclaimer
 *   - Provide interactive 3D massing toggle and camera tilt coordination feedback
 *   - Provide interactive statutory setback offset toggle for buildable footprint extrusion
 *
 * ARCHITECTURE ROLE:
 *   Sub-component of RightDetailDrawer.tsx, rendered within the dedicated
 *   '3D Massing' tab. Consumes calculation models from ZoningEnvelopeMassingService.
 *
 * KEY ELEMENTS:
 *   - Parcel3DMassingCard component
 *   - Statutory metrics summary cards (Height, Floor Factor, GFA, Coverage)
 *   - Setbacks inspection panel with distance badges
 *   - Buildable footprint vs cadastral extent comparison
 *   - Statutory advisory callout box
 *
 * DEPENDENCIES:
 *   - React (useState, useMemo)
 *   - lucide-react icons (Layers, Building2, Ruler, ShieldAlert, Info, Maximize2, Compass, CheckCircle2, AlertTriangle, Sparkles)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, getDmsZoningParams, calculateBuildableFootprint, DMS_STATUTORY_DISCLAIMER)
 *   - @/types/spatial (ErfRecord)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord (selected parcel properties, area, zoning, geometry)
 *     is3dEnvelopeActive?: boolean
 *     onToggle3dEnvelope?: (active: boolean) => void
 *     applySetbacks?: boolean
 *     onToggleSetbacks?: (active: boolean) => void
 *   Output:
 *     Interactive 3D Massing card with statutory figures, setback offsets, and status badges
 *
 * CHANGE NOTES:
 *   - 2026-09-29 (Swarm P1-A / Decision D12): Added Envelope Massing Mode switcher ('estimated' vs 'dms2015') with 44px touch buttons, map:massing-mode camera pitch sync (55° tilt), and dynamic Metric 1 height display.
 *   - 2026-09-10: Created for 3D Massing & Statutory Zoning Envelope visualizer
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint coverage analysis.
 *     Enforced strict design token compliance (surface-* tokens, zero raw white/black).
 *
 * AI AGENT NOTES:
 *   - Coordinates must remain strictly WGS84 EPSG:4326 [lng, lat]
 *   - Statutory disclaimer must state figures are advisory per CoCT DMS rules
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  Layers,
  Building2,
  Ruler,
  ShieldAlert,
  Info,
  Maximize2,
  Compass,
  CheckCircle2,
  AlertTriangle,
  Sparkles
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
  calculateBuildableFootprint,
  type BuildableFootprintResult,
  DMS_STATUTORY_DISCLAIMER
} from '@/services/ZoningEnvelopeMassingService';
import { cn } from '@/lib/utils';

export interface Parcel3DMassingCardProps {
  feature: ErfRecord;
  is3dEnvelopeActive?: boolean;
  onToggle3dEnvelope?: (active: boolean) => void;
  applySetbacks?: boolean;
  onToggleSetbacks?: (active: boolean) => void;
  className?: string;
}

export const Parcel3DMassingCard: React.FC<Parcel3DMassingCardProps> = ({
  feature,
  is3dEnvelopeActive = true,
  onToggle3dEnvelope,
  applySetbacks: propApplySetbacks,
  onToggleSetbacks,
  className = ''
}) => {
  const [heightMode, setHeightMode] = useState<'wallPlate' | 'roof'>('wallPlate');
  const [viewMode, setViewMode] = useState<'estimated' | 'dms2015'>('estimated');
  const [internalApplySetbacks, setInternalApplySetbacks] = useState<boolean>(false);
  const effectiveApplySetbacks = propApplySetbacks ?? internalApplySetbacks;

  // Extract parcel area safely
  const parcelAreaSqm = useMemo(() => {
    const featAny = feature as unknown as Record<string, unknown>;
    const rawArea =
      feature.areaSqm ||
      (feature.properties as Record<string, unknown>)?.[`SHAPE.STArea()`] ||
      featAny?.extentSqm ||
      500;
    const num = Number(rawArea);
    return !isNaN(num) && num > 0 ? Math.round(num) : 500;
  }, [feature]);

  const zoningCode = useMemo(() => {
    return feature.zoning || 'SR1';
  }, [feature.zoning]);

  const bulkEnvelope = useMemo(() => {
    return calculateStatutoryBulk({
      parcelAreaM2: parcelAreaSqm,
      zoningCode,
      heightOption: heightMode
    });
  }, [parcelAreaSqm, zoningCode, heightMode]);

  const baseZoneParams = useMemo(() => {
    return getDmsZoningParams(zoningCode);
  }, [zoningCode]);

  // Calculate statutory setback envelope & buildable footprint polygon
  const buildableFootprint = useMemo<BuildableFootprintResult | null>(() => {
    const featAny = feature as unknown as Record<string, unknown>;
    const geom = featAny?.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined;
    if (!geom) return null;
    try {
      return calculateBuildableFootprint(geom, zoningCode, parcelAreaSqm);
    } catch {
      return null;
    }
  }, [feature, zoningCode, parcelAreaSqm]);

  const handleToggleSetbacks = (apply: boolean) => {
    setInternalApplySetbacks(apply);
    onToggleSetbacks?.(apply);
    window.dispatchEvent(
      new CustomEvent('capewise:3d-envelope-setbacks-toggle', {
        detail: { applySetbacks: apply }
      })
    );
  };

  return (
    <div className={cn('space-y-4 text-surface-800 dark:text-surface-100', className)}>
      {/* Header & Scheme Identity */}
      <div className="p-4 bg-gradient-to-br from-primary-50 to-primary-100/50 dark:from-primary-950/40 dark:to-surface-900 border border-primary-200/80 dark:border-primary-800/50 rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-600 text-surface-50 tracking-wide uppercase">
              <Layers className="h-3 w-3" />
              <span>City of Cape Town DMS (2015)</span>
            </div>
            <h3 className="font-bold text-base text-surface-900 dark:text-surface-50 flex items-center gap-2">
              <span>{baseZoneParams.baseZone}</span>
            </h3>
            <p className="text-xs text-surface-600 dark:text-surface-300">
              {baseZoneParams.name}
            </p>
          </div>
          <div className="flex flex-col items-end shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-surface-900 dark:bg-surface-800 text-primary-400 font-mono text-sm font-bold shadow-xs">
              {baseZoneParams.code}
            </span>
          </div>
        </div>

        {/* 3D Massing Status & Camera Perspective Indicator */}
        <div className="mt-3 pt-3 border-t border-primary-200/60 dark:border-primary-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-primary-700 dark:text-primary-300 font-medium">
            <Compass className="h-4 w-4 animate-spin-slow text-primary-600 dark:text-primary-400" />
            <span>3D Perspective (45° Pitch Tilt)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleToggleSetbacks(!effectiveApplySetbacks)}
              className={cn(
                'px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer min-h-[32px]',
                effectiveApplySetbacks
                  ? 'bg-emerald-600 text-surface-50 border-emerald-600 shadow-xs'
                  : 'bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-300 dark:border-surface-700 hover:bg-surface-200 dark:hover:bg-surface-700'
              )}
            >
              {effectiveApplySetbacks ? 'Setbacks Applied' : 'Apply Setbacks'}
            </button>
            {onToggle3dEnvelope && (
              <button
                type="button"
                onClick={() => onToggle3dEnvelope(!is3dEnvelopeActive)}
                className={cn(
                  'px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer min-h-[32px]',
                  is3dEnvelopeActive
                    ? 'bg-primary-600 text-surface-50 border-primary-600 shadow-xs'
                    : 'bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-300 dark:border-surface-700 hover:bg-surface-200 dark:hover:bg-surface-700'
                )}
              >
                {is3dEnvelopeActive ? '3D Envelope Active' : 'Enable 3D Massing'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 3D Massing Mode Switcher: Current Footprint Estimate vs DMS 2015 Permitted Max (P1-A / Decision D12) */}
      <div className="p-3 bg-surface-100 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
            <Maximize2 className="w-3.5 h-3.5 text-primary-500" />
            Envelope Massing Mode
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-800 text-surface-600 dark:text-surface-400">
            {viewMode === 'estimated' ? 'Built Footprint' : 'DMS 2015 Statutory Ceiling'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-surface-200/80 dark:bg-surface-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setViewMode('estimated');
              window.dispatchEvent(new CustomEvent('map:massing-mode', {
                detail: {
                  mode: 'estimated',
                  height: bulkEnvelope.estimatedStoreys * 3.0,
                  pitch: 45,
                  bearing: 0
                }
              }));
            }}
            className={cn(
              "min-h-[44px] py-2 px-3 rounded-md text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer",
              viewMode === 'estimated'
                ? "bg-white dark:bg-surface-700 text-primary-700 dark:text-primary-300 shadow-xs border border-surface-200 dark:border-surface-600"
                : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-200"
            )}
            aria-pressed={viewMode === 'estimated'}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Current Estimate</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('dms2015');
              window.dispatchEvent(new CustomEvent('map:massing-mode', {
                detail: {
                  mode: 'dms2015',
                  height: heightMode === 'roof' ? bulkEnvelope.maxPermissibleHeightRoofMeters : bulkEnvelope.maxPermissibleHeightMeters,
                  pitch: 55,
                  bearing: 25
                }
              }));
            }}
            className={cn(
              "min-h-[44px] py-2 px-3 rounded-md text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer",
              viewMode === 'dms2015'
                ? "bg-primary-600 text-white shadow-xs border border-primary-700"
                : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-200"
            )}
            aria-pressed={viewMode === 'dms2015'}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>DMS 2015 Max ({baseZoneParams.maxPermissibleHeightMeters}m)</span>
          </button>
        </div>
      </div>

      {/* Height Mode Switcher */}
      <div className="flex items-center justify-between p-2 bg-surface-100 dark:bg-surface-900 rounded-lg text-xs">
        <span className="text-surface-600 dark:text-surface-400 font-medium">Height Metric:</span>
        <div className="flex items-center gap-1 bg-surface-200 dark:bg-surface-800 p-0.5 rounded-md">
          <button
            type="button"
            onClick={() => setHeightMode('wallPlate')}
            className={cn(
              'px-2.5 py-1 rounded text-[11px] font-semibold transition-colors',
              heightMode === 'wallPlate'
                ? 'bg-surface-50 dark:bg-surface-700 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
            )}
          >
            Wall Plate ({baseZoneParams.maxPermissibleHeightMeters}m)
          </button>
          <button
            type="button"
            onClick={() => setHeightMode('roof')}
            className={cn(
              'px-2.5 py-1 rounded text-[11px] font-semibold transition-colors',
              heightMode === 'roof'
                ? 'bg-surface-50 dark:bg-surface-700 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
            )}
          >
            Top of Roof ({baseZoneParams.maxPermissibleHeightRoofMeters}m)
          </button>
        </div>
      </div>

      {/* 4 Core Statutory Bulk Metrics Grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Metric 1: Building Height */}
        <div className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">
              {viewMode === 'estimated' ? 'Estimated Height' : 'Permissible Height'}
            </span>
            <Building2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-surface-50 font-mono">
              {viewMode === 'estimated'
                ? (bulkEnvelope.estimatedStoreys * 3.0).toFixed(1)
                : (heightMode === 'roof'
                    ? bulkEnvelope.maxPermissibleHeightRoofMeters.toFixed(1)
                    : bulkEnvelope.maxPermissibleHeightMeters.toFixed(1))}
              m
            </span>
          </div>
          <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3" />
            <span>
              {viewMode === 'estimated'
                ? `~${bulkEnvelope.estimatedStoreys} Storeys Estimated`
                : `${baseZoneParams.code} Statutory Ceiling`}
            </span>
          </p>
        </div>

        {/* Metric 2: Floor Factor & GFA */}
        <div className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Floor Factor (FAR)</span>
            <Maximize2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-surface-50 font-mono">
              {bulkEnvelope.floorFactor.toFixed(1)}
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 dark:text-surface-300 mt-1">
            Max GFA: <strong className="text-surface-900 dark:text-surface-50">{bulkEnvelope.gfaM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 3: Site Coverage */}
        <div className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Max Site Coverage</span>
            <Ruler className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-surface-50 font-mono">
              {bulkEnvelope.maxCoveragePercent}%
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 dark:text-surface-300 mt-1">
            Footprint: <strong className="text-surface-900 dark:text-surface-50">{bulkEnvelope.maxCoverageFootprintM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 4: Parcel Extent */}
        <div className="p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Erf Area</span>
            <Layers className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-surface-50 font-mono">
              {bulkEnvelope.parcelAreaM2.toLocaleString()}
            </span>
            <span className="text-xs text-surface-500 dark:text-surface-400 font-medium">m²</span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 dark:text-surface-300 mt-1">
            Footprint ratio: {(bulkEnvelope.maxCoverageFootprintM2 / Math.max(1, bulkEnvelope.parcelAreaM2) * 100).toFixed(0)}%
          </p>
        </div>
      </div>

      {/* Statutory Capping Alert (e.g. SR1 1500m² cap) */}
      {bulkEnvelope.isFloorSpaceCapped && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
          <div>
            <span className="font-bold">Statutory DMS Ceiling Enforced:</span> Gross Floor Area is capped at{' '}
            <strong>{bulkEnvelope.maxFloorSpaceCapM2} m²</strong> under {bulkEnvelope.zoningCode} scheme regulations
            (uncapped formula yield: {bulkEnvelope.uncappedGfaM2.toLocaleString()} m²).
          </div>
        </div>
      )}

      {/* Statutory Setbacks & Building Lines Panel */}
      <div className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl space-y-3 shadow-2xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-200 flex items-center gap-1.5">
            <Ruler className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
            <span>Statutory Building Lines & Setbacks</span>
          </h4>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400">
            DMS Section 22
          </span>
        </div>

        <div className="space-y-2 text-xs">
          {/* Street Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Street Building Line</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100 px-2 py-0.5 rounded bg-surface-50 dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.street}
            </span>
          </div>

          {/* Common Boundary Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Common Boundary (Side)</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100 px-2 py-0.5 rounded bg-surface-50 dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.commonBoundary}
            </span>
          </div>

          {/* Rear Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-purple-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Rear Boundary Setback</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-surface-100 px-2 py-0.5 rounded bg-surface-50 dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.rear}
            </span>
          </div>
        </div>

        {/* Buildable Footprint & Coverage Analysis Sub-panel */}
        {buildableFootprint && (
          <div className="mt-3 pt-3 border-t border-surface-200 dark:border-surface-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary-500" />
                <span className="text-[11px] font-bold text-surface-900 dark:text-surface-100">
                  Buildable Footprint Analysis
                </span>
              </div>
              <span className="text-[10px] text-surface-500 dark:text-surface-400">
                {effectiveApplySetbacks ? 'Extruding Buildable Footprint' : 'Full Cadastre Extrusion'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-surface-100/80 dark:bg-surface-800/60 border border-surface-200/60 dark:border-surface-700">
                <span className="block text-[9px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Buildable
                </span>
                <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
                  {Math.round(buildableFootprint.buildableAreaSqm).toLocaleString()} m²
                </span>
              </div>
              <div className="p-2 rounded-lg bg-surface-100/80 dark:bg-surface-800/60 border border-surface-200/60 dark:border-surface-700">
                <span className="block text-[9px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Max Coverage
                </span>
                <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
                  {Math.round(buildableFootprint.coveragePermittedSqm).toLocaleString()} m²
                </span>
              </div>
              <div className="p-2 rounded-lg bg-surface-100/80 dark:bg-surface-800/60 border border-surface-200/60 dark:border-surface-700">
                <span className="block text-[9px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Sterilized
                </span>
                <span className="text-xs font-bold font-mono text-surface-900 dark:text-surface-100">
                  {buildableFootprint.sterilizedPct}%
                </span>
              </div>
            </div>

            {buildableFootprint.isConstrained && (
              <div className="p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                <div>
                  <span className="font-bold">Severe Setback Constraint:</span> Statutory boundary clearances sterilize{' '}
                  <strong>{buildableFootprint.sterilizedPct}%</strong> of this erf (leaving only{' '}
                  <strong>{Math.round(buildableFootprint.buildableAreaSqm).toLocaleString()} m²</strong> buildable footprint).
                </div>
              </div>
            )}
          </div>
        )}

        <div className="p-2 bg-surface-100/70 dark:bg-surface-800/40 rounded-lg text-[11px] text-surface-500 dark:text-surface-400 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
          <span>
            Setback clearances define mandatory envelope offsets from cadastral boundaries before vertical massing extrusion.
          </span>
        </div>
      </div>

      {/* Primary & Consent Uses Summary */}
      <div className="p-4 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl space-y-2.5 shadow-2xs">
        <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-200">
          Permitted Land Uses
        </h4>
        <div className="space-y-1.5 text-xs">
          <div>
            <span className="font-semibold text-emerald-700 dark:text-emerald-400 text-[11px] uppercase tracking-wide">
              Primary Rights:
            </span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {baseZoneParams.primaryUses.map((use, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded text-[11px] bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50"
                >
                  {use}
                </span>
              ))}
            </div>
          </div>
          <div className="pt-2">
            <span className="font-semibold text-amber-700 dark:text-amber-400 text-[11px] uppercase tracking-wide">
              Consent Uses:
            </span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {baseZoneParams.consentUses.map((use, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded text-[11px] bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50"
                >
                  {use}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Statutory Disclaimer Notice */}
      <div className="p-3.5 bg-surface-100 dark:bg-surface-800/70 border border-surface-200 dark:border-surface-700 rounded-xl text-xs text-surface-600 dark:text-surface-300 flex items-start gap-2.5">
        <Info className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
        <p className="leading-relaxed text-[11px]">
          {DMS_STATUTORY_DISCLAIMER}
        </p>
      </div>
    </div>
  );
};
