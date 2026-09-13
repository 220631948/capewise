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
 *
 * ARCHITECTURE ROLE:
 *   Sub-component of RightDetailDrawer.tsx, rendered within the dedicated
 *   '3D Massing' tab. Consumes calculation models from ZoningEnvelopeMassingService.
 *
 * KEY ELEMENTS:
 *   - Parcel3DMassingCard component
 *   - Statutory metrics summary cards (Height, Floor Factor, GFA, Coverage)
 *   - Setbacks inspection panel with distance badges
 *   - Statutory advisory callout box
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons (Layers, Building2, Ruler, ShieldAlert, Info, Maximize2, Compass)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, getDmsZoningParams)
 *   - @/types/property (ErfRecord)
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord (selected parcel properties, area, zoning, center)
 *     is3dEnvelopeActive?: boolean
 *     onToggle3dEnvelope?: (active: boolean) => void
 *   Output:
 *     Interactive 3D Massing card with statutory figures and status badges
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for 3D Massing & Statutory Zoning Envelope visualizer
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
  AlertTriangle
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
  DMS_STATUTORY_DISCLAIMER
} from '@/services/ZoningEnvelopeMassingService';

interface Parcel3DMassingCardProps {
  feature: ErfRecord;
  is3dEnvelopeActive?: boolean;
  onToggle3dEnvelope?: (active: boolean) => void;
  className?: string;
}

export const Parcel3DMassingCard: React.FC<Parcel3DMassingCardProps> = ({
  feature,
  is3dEnvelopeActive = true,
  onToggle3dEnvelope,
  className = ''
}) => {
  const [heightMode, setHeightMode] = useState<'wallPlate' | 'roof'>('wallPlate');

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

  return (
    <div className={`space-y-4 text-surface-800 dark:text-surface-100 ${className}`}>
      {/* Header & Scheme Identity */}
      <div className="p-4 bg-gradient-to-br from-primary-50 to-primary-100/50 dark:from-primary-950/40 dark:to-surface-900 border border-primary-200/80 dark:border-primary-800/50 rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-600 text-white tracking-wide uppercase">
              <Layers className="h-3 w-3" />
              <span>City of Cape Town DMS (2015)</span>
            </div>
            <h3 className="font-bold text-base text-surface-900 dark:text-white flex items-center gap-2">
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
        <div className="mt-3 pt-3 border-t border-primary-200/60 dark:border-primary-800/40 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-primary-700 dark:text-primary-300 font-medium">
            <Compass className="h-4 w-4 animate-spin-slow text-primary-600" />
            <span>3D Perspective (45° Pitch Tilt)</span>
          </div>
          {onToggle3dEnvelope && (
            <button
              type="button"
              onClick={() => onToggle3dEnvelope(!is3dEnvelopeActive)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                is3dEnvelopeActive
                  ? 'bg-primary-600 text-white border-primary-600 shadow-xs'
                  : 'bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-300 dark:border-surface-700 hover:bg-surface-200'
              }`}
            >
              {is3dEnvelopeActive ? '3D Envelope Active' : 'Enable 3D Massing'}
            </button>
          )}
        </div>
      </div>

      {/* Height Mode Switcher */}
      <div className="flex items-center justify-between p-2 bg-surface-100 dark:bg-surface-900 rounded-lg text-xs">
        <span className="text-surface-600 dark:text-surface-400 font-medium">Height Metric:</span>
        <div className="flex items-center gap-1 bg-surface-200 dark:bg-surface-800 p-0.5 rounded-md">
          <button
            type="button"
            onClick={() => setHeightMode('wallPlate')}
            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
              heightMode === 'wallPlate'
                ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900'
            }`}
          >
            Wall Plate ({baseZoneParams.maxPermissibleHeightMeters}m)
          </button>
          <button
            type="button"
            onClick={() => setHeightMode('roof')}
            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
              heightMode === 'roof'
                ? 'bg-white dark:bg-surface-700 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900'
            }`}
          >
            Top of Roof ({baseZoneParams.maxPermissibleHeightRoofMeters}m)
          </button>
        </div>
      </div>

      {/* 4 Core Statutory Bulk Metrics Grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Metric 1: Building Height */}
        <div className="p-3 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Permissible Height</span>
            <Building2 className="h-4 w-4 text-primary-600" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-white font-mono">
              {heightMode === 'roof'
                ? bulkEnvelope.maxPermissibleHeightRoofMeters.toFixed(1)
                : bulkEnvelope.maxPermissibleHeightMeters.toFixed(1)}
              m
            </span>
          </div>
          <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3" />
            <span>~{bulkEnvelope.estimatedStoreys} Storeys Estimated</span>
          </p>
        </div>

        {/* Metric 2: Floor Factor & GFA */}
        <div className="p-3 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Floor Factor (FAR)</span>
            <Maximize2 className="h-4 w-4 text-primary-600" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-white font-mono">
              {bulkEnvelope.floorFactor.toFixed(1)}
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 dark:text-surface-300 mt-1">
            Max GFA: <strong className="text-surface-900 dark:text-white">{bulkEnvelope.gfaM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 3: Site Coverage */}
        <div className="p-3 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Max Site Coverage</span>
            <Ruler className="h-4 w-4 text-primary-600" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-white font-mono">
              {bulkEnvelope.maxCoveragePercent}%
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 dark:text-surface-300 mt-1">
            Footprint: <strong className="text-surface-900 dark:text-white">{bulkEnvelope.maxCoverageFootprintM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 4: Parcel Extent */}
        <div className="p-3 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Erf Area</span>
            <Layers className="h-4 w-4 text-primary-600" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 dark:text-white font-mono">
              {bulkEnvelope.parcelAreaM2.toLocaleString()}
            </span>
            <span className="text-xs text-surface-500 font-medium">m²</span>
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
      <div className="p-4 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl space-y-3 shadow-2xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-200 flex items-center gap-1.5">
            <Ruler className="h-3.5 w-3.5 text-primary-600" />
            <span>Statutory Building Lines & Setbacks</span>
          </h4>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400">
            DMS Section 22
          </span>
        </div>

        <div className="space-y-2 text-xs">
          {/* Street Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-50 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Street Building Line</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-white px-2 py-0.5 rounded bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.street}
            </span>
          </div>

          {/* Common Boundary Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-50 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Common Boundary (Side)</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-white px-2 py-0.5 rounded bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.commonBoundary}
            </span>
          </div>

          {/* Rear Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-50 dark:bg-surface-800/50 border border-surface-200/60 dark:border-surface-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-purple-500" />
              <span className="font-medium text-surface-800 dark:text-surface-200">Rear Boundary Setback</span>
            </div>
            <span className="font-mono font-bold text-surface-900 dark:text-white px-2 py-0.5 rounded bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.rear}
            </span>
          </div>
        </div>

        <div className="p-2 bg-surface-50 dark:bg-surface-800/40 rounded-lg text-[11px] text-surface-500 dark:text-surface-400 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-primary-600 mt-0.5" />
          <span>
            Setback clearances define the mandatory envelope offsets from cadastral plot boundaries before vertical extrusion.
          </span>
        </div>
      </div>

      {/* Primary & Consent Uses Summary */}
      <div className="p-4 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl space-y-2.5 shadow-2xs">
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
