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
 *   - lucide-react icons (Layers, Building2, Ruler, ShieldAlert, Info, Maximize2, Compass, CheckCircle2, AlertTriangle)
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
 *   - 2026-09-10: Created for 3D Massing & Statutory Zoning Envelope visualizer
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint coverage analysis.
 *     Enforced strict design token compliance (surface-* tokens, zero raw white/black).
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     buildable-footprint header with Ruler; removed the decorative animate-spin-slow
 *     from the header Compass (a static heading icon is never live); off-system
 *     emerald/amber/rose classes migrated to state-success / state-warning /
 *     state-error so the advisory boxes flip with the theme.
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
  Download,
  Box
} from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
  calculateBuildableFootprint,
  type BuildableFootprintResult,
  DMS_STATUTORY_DISCLAIMER
} from '@/services/ZoningEnvelopeMassingService';
import { downloadBlob } from '@/utils/blobDownload';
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
  const [internalApplySetbacks, setInternalApplySetbacks] = useState<boolean>(false);
  const [exportCrs, setExportCrs] = useState<'local' | 'lo19'>('local');
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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

  const parcelGeometry = useMemo<GeoJSON.Polygon | GeoJSON.MultiPolygon | null>(() => {
    const featAny = feature as unknown as Record<string, unknown>;
    const geom = featAny?.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined;
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) return null;
    return geom;
  }, [feature]);

  // Calculate statutory setback envelope & buildable footprint polygon
  const buildableFootprint = useMemo<BuildableFootprintResult | null>(() => {
    if (!parcelGeometry) return null;
    try {
      return calculateBuildableFootprint(parcelGeometry, zoningCode, parcelAreaSqm);
    } catch {
      return null;
    }
  }, [parcelGeometry, zoningCode, parcelAreaSqm]);

  const activeHeightMeters =
    heightMode === 'roof'
      ? bulkEnvelope.maxPermissibleHeightRoofMeters
      : bulkEnvelope.maxPermissibleHeightMeters;

  const handleExport3d = async (format: 'dxf3d' | 'gltf' | 'obj') => {
    if (!parcelGeometry) {
      setExportError('Parcel polygon geometry is required for 3D export.');
      return;
    }
    setExportError(null);
    setExportStatus(null);

    try {
      const { convertGeoJsonToDxf, convertGeoJsonToGltf, convertGeoJsonToObj } = await import('@/utils/geoExport');
      const erfSlug = String(feature.erfNumber || feature.id || 'parcel')
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, '-');
      const massingGeometry =
        effectiveApplySetbacks && buildableFootprint?.buildablePolygon
          ? buildableFootprint.buildablePolygon
          : parcelGeometry;

      if (format === 'dxf3d') {
        const dxfFeatures: GeoJSON.Feature[] = [
          {
            type: 'Feature',
            id: `${erfSlug}-boundary`,
            geometry: parcelGeometry,
            properties: {
              dxfLayer: 'ERF_BOUNDARY',
              erfNumber: feature.erfNumber ?? erfSlug,
              areaSqm: parcelAreaSqm,
              zoningCode,
              baseHeight: 0,
              height: 0,
            },
          },
        ];

        if (buildableFootprint?.buildablePolygon) {
          dxfFeatures.push({
            type: 'Feature',
            id: `${erfSlug}-setback`,
            geometry: buildableFootprint.buildablePolygon,
            properties: {
              dxfLayer: 'SETBACK_LINE',
              erfNumber: feature.erfNumber ?? erfSlug,
              zoningCode,
              baseHeight: 0,
              height: 0,
            },
          });
          dxfFeatures.push({
            type: 'Feature',
            id: `${erfSlug}-buildable`,
            geometry: buildableFootprint.buildablePolygon,
            properties: {
              dxfLayer: 'BUILDABLE_FOOTPRINT',
              erfNumber: feature.erfNumber ?? erfSlug,
              zoningCode,
              baseHeight: 0,
              height: 0,
            },
          });
        }

        dxfFeatures.push({
          type: 'Feature',
          id: `${erfSlug}-massing`,
          geometry: massingGeometry,
          properties: {
            dxfLayer: 'MASSING_ENVELOPE_3D',
            erfNumber: feature.erfNumber ?? erfSlug,
            areaSqm: parcelAreaSqm,
            zoningCode,
            baseHeight: 0,
            height: activeHeightMeters,
          },
        });

        const dxfText = convertGeoJsonToDxf(
          { type: 'FeatureCollection', features: dxfFeatures },
          {
            crs: exportCrs,
            mode: '3d',
            defaultLayer: 'MASSING_ENVELOPE_3D',
            includeLabels: true,
            title: `CapeWise 3D Massing — ERF ${feature.erfNumber ?? erfSlug} (${zoningCode})`,
          },
        );
        const filename = `capewise-erf-${erfSlug}-3d.dxf`;
        downloadBlob(new Blob([dxfText], { type: 'application/dxf;charset=utf-8;' }), filename);
        setExportStatus(`Downloaded ${filename}`);
        return;
      }

      const meshFc: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: `${erfSlug}-massing`,
            geometry: massingGeometry,
            properties: {
              dxfLayer: 'MASSING_ENVELOPE_3D',
              erfNumber: feature.erfNumber ?? erfSlug,
              areaSqm: parcelAreaSqm,
              zoningCode,
              baseHeight: 0,
              height: activeHeightMeters,
            },
          },
        ],
      };

      if (format === 'gltf') {
        const gltfText = convertGeoJsonToGltf(meshFc, {
          crs: exportCrs,
          title: `CapeWise 3D Massing — ERF ${feature.erfNumber ?? erfSlug} (${zoningCode})`,
        });
        const filename = `capewise-erf-${erfSlug}-3d.gltf`;
        downloadBlob(new Blob([gltfText], { type: 'model/gltf+json;charset=utf-8;' }), filename);
        setExportStatus(`Downloaded ${filename}`);
      } else {
        const objText = convertGeoJsonToObj(meshFc, {
          crs: exportCrs,
          title: `CapeWise 3D Massing — ERF ${feature.erfNumber ?? erfSlug} (${zoningCode})`,
        });
        const filename = `capewise-erf-${erfSlug}-3d.obj`;
        downloadBlob(new Blob([objText], { type: 'text/plain;charset=utf-8;' }), filename);
        setExportStatus(`Downloaded ${filename}`);
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to generate 3D export.');
    }
  };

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
    <div className={cn('space-y-4 text-surface-800', className)}>
      {/* Header & Scheme Identity */}
      <div className="p-4 bg-primary-50 dark:bg-primary-950/30 border border-primary-200/80 dark:border-primary-800/50 rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-600 text-surface-50 tracking-wide uppercase">
              <Layers className="h-3 w-3" />
              <span>City of Cape Town DMS (2015)</span>
            </div>
            <h3 className="font-bold text-base text-surface-900 flex items-center gap-2">
              <span>{baseZoneParams.baseZone}</span>
            </h3>
            <p className="text-xs text-surface-600">
              {baseZoneParams.name}
            </p>
          </div>
          <div className="flex flex-col items-end shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-surface-900 text-primary-400 font-mono text-sm font-bold shadow-xs">
              {baseZoneParams.code}
            </span>
          </div>
        </div>

        {/* 3D Massing Status & Camera Perspective Indicator */}
        <div className="mt-3 pt-3 border-t border-primary-200/60 dark:border-primary-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-primary-700 dark:text-primary-300 font-medium">
            <Compass className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <span>3D Perspective (45° Pitch Tilt)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleToggleSetbacks(!effectiveApplySetbacks)}
              className={cn(
                'px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer min-h-[32px]',
                effectiveApplySetbacks
                  ? 'bg-state-success-solid text-state-success-on-solid border-state-success-border shadow-xs'
                  : 'bg-surface-100 text-surface-700 border-surface-300 hover:bg-surface-200'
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
                    : 'bg-surface-100 text-surface-700 border-surface-300 hover:bg-surface-200'
                )}
              >
                {is3dEnvelopeActive ? '3D Envelope Active' : 'Enable 3D Massing'}
              </button>
            )}
          </div>
        </div>

        {/* 3D CAD & Mesh Export Action Bar */}
        <div className="mt-3 pt-3 border-t border-primary-200/60 dark:border-primary-800/40 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-surface-700 flex items-center gap-1.5">
              <Box className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <span>3D CAD &amp; Mesh Export</span>
            </span>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="3D export coordinate mode">
              {([
                { id: 'local', label: 'Local [0,0]' },
                { id: 'lo19', label: 'Lo19 (m)' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={exportCrs === opt.id}
                  onClick={() => setExportCrs(opt.id)}
                  className={cn(
                    'min-h-[44px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer',
                    exportCrs === opt.id
                      ? 'bg-primary-600 text-surface-50 border-primary-600'
                      : 'bg-surface-50 text-surface-700 border-surface-300 hover:bg-surface-200'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!parcelGeometry}
              onClick={() => { void handleExport3d('dxf3d'); }}
              aria-label="Export 3D DXF"
              className="min-h-[44px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold bg-surface-50 text-surface-800 border border-surface-300 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>3D DXF</span>
            </button>
            <button
              type="button"
              disabled={!parcelGeometry}
              onClick={() => { void handleExport3d('gltf'); }}
              aria-label="Export glTF 2.0"
              className="min-h-[44px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold bg-surface-50 text-surface-800 border border-surface-300 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>glTF</span>
            </button>
            <button
              type="button"
              disabled={!parcelGeometry}
              onClick={() => { void handleExport3d('obj'); }}
              aria-label="Export Wavefront OBJ"
              className="min-h-[44px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold bg-surface-50 text-surface-800 border border-surface-300 hover:bg-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>OBJ</span>
            </button>
          </div>

          {exportStatus && (
            <p className="text-[11px] font-medium text-state-success" role="status">
              {exportStatus}
            </p>
          )}
          {exportError && (
            <p className="text-[11px] font-medium text-state-error" role="alert">
              {exportError}
            </p>
          )}
        </div>
      </div>

      {/* Height Mode Switcher */}
      <div className="flex items-center justify-between p-2 bg-surface-100 rounded-lg text-xs">
        <span className="text-surface-600 dark:text-surface-400 font-medium">Height Metric:</span>
        <div className="flex items-center gap-1 bg-surface-200 p-0.5 rounded-md">
          <button
            type="button"
            onClick={() => setHeightMode('wallPlate')}
            className={cn(
              'min-h-6 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors',
              heightMode === 'wallPlate'
                ? 'bg-surface-50 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900'
            )}
          >
            Wall Plate ({baseZoneParams.maxPermissibleHeightMeters}m)
          </button>
          <button
            type="button"
            onClick={() => setHeightMode('roof')}
            className={cn(
              'min-h-6 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors',
              heightMode === 'roof'
                ? 'bg-surface-50 text-primary-600 dark:text-primary-300 shadow-2xs'
                : 'text-surface-600 dark:text-surface-400 hover:text-surface-900'
            )}
          >
            Top of Roof ({baseZoneParams.maxPermissibleHeightRoofMeters}m)
          </button>
        </div>
      </div>

      {/* 4 Core Statutory Bulk Metrics Grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Metric 1: Building Height */}
        <div className="p-3 bg-surface-50 border border-surface-200 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Permissible Height</span>
            <Building2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 font-mono">
              {heightMode === 'roof'
                ? bulkEnvelope.maxPermissibleHeightRoofMeters.toFixed(1)
                : bulkEnvelope.maxPermissibleHeightMeters.toFixed(1)}
              m
            </span>
          </div>
          <p className="text-[11px] font-medium text-state-success dark:text-state-success mt-1 flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3" />
            <span>~{bulkEnvelope.estimatedStoreys} Storeys Estimated</span>
          </p>
        </div>

        {/* Metric 2: Floor Factor & GFA */}
        <div className="p-3 bg-surface-50 border border-surface-200 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Floor Factor (FAR)</span>
            <Maximize2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 font-mono">
              {bulkEnvelope.floorFactor.toFixed(1)}
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 mt-1">
            Max GFA: <strong className="text-surface-900">{bulkEnvelope.gfaM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 3: Site Coverage */}
        <div className="p-3 bg-surface-50 border border-surface-200 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Max Site Coverage</span>
            <Ruler className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 font-mono">
              {bulkEnvelope.maxCoveragePercent}%
            </span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 mt-1">
            Footprint: <strong className="text-surface-900">{bulkEnvelope.maxCoverageFootprintM2.toLocaleString()} m²</strong>
          </p>
        </div>

        {/* Metric 4: Parcel Extent */}
        <div className="p-3 bg-surface-50 border border-surface-200 rounded-xl shadow-2xs">
          <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider">Erf Area</span>
            <Layers className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-surface-900 font-mono">
              {bulkEnvelope.parcelAreaM2.toLocaleString()}
            </span>
            <span className="text-xs text-surface-500 dark:text-surface-400 font-medium">m²</span>
          </div>
          <p className="text-[11px] font-medium text-surface-600 mt-1">
            Footprint ratio: {(bulkEnvelope.maxCoverageFootprintM2 / Math.max(1, bulkEnvelope.parcelAreaM2) * 100).toFixed(0)}%
          </p>
        </div>
      </div>

      {/* Statutory Capping Alert (e.g. SR1 1500m² cap) */}
      {bulkEnvelope.isFloorSpaceCapped && (
        <div className="p-3 bg-state-warning/10 border border-state-warning/30 rounded-xl flex items-start gap-2.5 text-xs text-state-warning dark:text-state-warning">
          <AlertTriangle className="h-4 w-4 shrink-0 text-state-warning dark:text-state-warning mt-0.5" />
          <div>
            <span className="font-bold">Statutory DMS Ceiling Enforced:</span> Gross Floor Area is capped at{' '}
            <strong>{bulkEnvelope.maxFloorSpaceCapM2} m²</strong> under {bulkEnvelope.zoningCode} scheme regulations
            (uncapped formula yield: {bulkEnvelope.uncappedGfaM2.toLocaleString()} m²).
          </div>
        </div>
      )}

      {/* Statutory Setbacks & Building Lines Panel */}
      <div className="p-4 bg-surface-50 border border-surface-200 rounded-xl space-y-3 shadow-2xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700 flex items-center gap-1.5">
            <Ruler className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
            <span>Statutory Building Lines & Setbacks</span>
          </h4>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-surface-100 text-surface-600 dark:text-surface-400">
            DMS Section 22
          </span>
        </div>

        <div className="space-y-2 text-xs">
          {/* Street Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 border border-surface-200/60">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-primary-500" />
              <span className="font-medium text-surface-800">Street Building Line</span>
            </div>
            <span className="font-mono font-bold text-surface-900 px-2 py-0.5 rounded bg-surface-50 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.street}
            </span>
          </div>

          {/* Common Boundary Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 border border-surface-200/60">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-state-success" />
              <span className="font-medium text-surface-800">Common Boundary (Side)</span>
            </div>
            <span className="font-mono font-bold text-surface-900 px-2 py-0.5 rounded bg-surface-50 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.commonBoundary}
            </span>
          </div>

          {/* Rear Setback */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-100/70 border border-surface-200/60">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-primary-500" />
              <span className="font-medium text-surface-800">Rear Boundary Setback</span>
            </div>
            <span className="font-mono font-bold text-surface-900 px-2 py-0.5 rounded bg-surface-50 border border-surface-200 dark:border-surface-600">
              {bulkEnvelope.setbacks.rear}
            </span>
          </div>
        </div>

        {/* Buildable Footprint & Coverage Analysis Sub-panel */}
        {buildableFootprint && (
          <div className="mt-3 pt-3 border-t border-surface-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Ruler className="h-3.5 w-3.5 text-primary-500" />
                <span className="text-[11px] font-bold text-surface-900">
                  Buildable Footprint Analysis
                </span>
              </div>
              <span className="text-[10px] text-surface-500 dark:text-surface-400">
                {effectiveApplySetbacks ? 'Extruding Buildable Footprint' : 'Full Cadastre Extrusion'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-surface-100/80 border border-surface-200/60">
                <span className="block text-[11px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Buildable
                </span>
                <span className="text-xs font-bold font-mono text-surface-900">
                  {Math.round(buildableFootprint.buildableAreaSqm).toLocaleString()} m²
                </span>
              </div>
              <div className="p-2 rounded-lg bg-surface-100/80 border border-surface-200/60">
                <span className="block text-[11px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Max Coverage
                </span>
                <span className="text-xs font-bold font-mono text-surface-900">
                  {Math.round(buildableFootprint.coveragePermittedSqm).toLocaleString()} m²
                </span>
              </div>
              <div className="p-2 rounded-lg bg-surface-100/80 border border-surface-200/60">
                <span className="block text-[11px] uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Sterilized
                </span>
                <span className="text-xs font-bold font-mono text-surface-900">
                  {buildableFootprint.sterilizedPct}%
                </span>
              </div>
            </div>

            {buildableFootprint.isConstrained && (
              <div className="p-2.5 bg-state-error/10 border border-state-error/30 rounded-xl flex items-start gap-2 text-xs text-state-error dark:text-state-error">
                <AlertTriangle className="h-4 w-4 shrink-0 text-state-error dark:text-state-error mt-0.5" />
                <div>
                  <span className="font-bold">Severe Setback Constraint:</span> Statutory boundary clearances sterilize{' '}
                  <strong>{buildableFootprint.sterilizedPct}%</strong> of this erf (leaving only{' '}
                  <strong>{Math.round(buildableFootprint.buildableAreaSqm).toLocaleString()} m²</strong> buildable footprint).
                </div>
              </div>
            )}
          </div>
        )}

        <div className="p-2 bg-surface-100/70 rounded-lg text-[11px] text-surface-500 dark:text-surface-400 flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
          <span>
            Setback clearances define mandatory envelope offsets from cadastral boundaries before vertical massing extrusion.
          </span>
        </div>
      </div>

      {/* Primary & Consent Uses Summary */}
      <div className="p-4 bg-surface-50 border border-surface-200 rounded-xl space-y-2.5 shadow-2xs">
        <h4 className="text-xs font-bold uppercase tracking-wider text-surface-700">
          Permitted Land Uses
        </h4>
        <div className="space-y-1.5 text-xs">
          <div>
            <span className="font-semibold text-state-success dark:text-state-success text-[11px] uppercase tracking-wide">
              Primary Rights:
            </span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {baseZoneParams.primaryUses.map((use, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded text-[11px] bg-state-success/10 dark:bg-state-success/10 text-state-success dark:text-state-success border border-state-success/30 dark:border-state-success/30"
                >
                  {use}
                </span>
              ))}
            </div>
          </div>
          <div className="pt-2">
            <span className="font-semibold text-state-warning dark:text-state-warning text-[11px] uppercase tracking-wide">
              Consent Uses:
            </span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {baseZoneParams.consentUses.map((use, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded text-[11px] bg-state-warning/10 dark:bg-state-warning/20/40 text-state-warning dark:text-state-warning border border-state-warning/30 dark:border-state-warning/30"
                >
                  {use}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Statutory Disclaimer Notice */}
      <div className="p-3.5 bg-surface-100 border border-surface-200 rounded-xl text-xs text-surface-600 flex items-start gap-2.5">
        <Info className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
        <p className="leading-relaxed text-[11px]">
          {DMS_STATUTORY_DISCLAIMER}
        </p>
      </div>
    </div>
  );
};
