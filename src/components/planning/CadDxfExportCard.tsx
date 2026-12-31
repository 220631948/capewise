/**
 * ============================================================
 * FILE: src/components/planning/CadDxfExportCard.tsx
 * PURPOSE:
 *   Quiet, semantic-token Architect CAD / DXF export card mounted in the
 *   Planning drawer. Renders a live inline SVG 2D setback schematic preview,
 *   coordinate-system selector (Local Metric / Lo19 EPSG:2048 / UTM 34S),
 *   separate 2D DXF download from cached preview, and authenticated 3D Massing DXF download.
 *
 * RESPONSIBILITIES:
 *   - Extract a valid EPSG:4326 polygon ring from ErfRecord.
 *   - Fetch POST /api/cad/dxf/preview to render schematic preview without unsolicited downloads.
 *   - Download cached 2D DXF or authenticated 3D Massing DXF with coordinate projection slug in filename.
 *   - Reset stale preview state and abort/ignore late responses on projection, geometry, or height changes.
 *   - Gate 3D massing DXF download behind authenticated session token.
 *   - Display explicit PPA §41 non-Professional Land Surveyor disclaimer.
 *   - Strictly use semantic design tokens (zero legacy surface-* classes).
 *
 * ARCHITECTURE ROLE:
 *   Presentational + fetch card consumed by Planning3DMassingView.tsx.
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/types/spatial (ErfRecord)
 *   - @/components/ui/Button
 *   - @/utils/apiConfig (getApiBaseUrl)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Split pure 2D preview from 2D DXF download, add projection slug to
 *     filenames, reset stale preview state with request abort/guard on mode/Lo19/geometry/
 *     height/zoning changes, add Lo19 axis orientation selector, and enforce strict DMS zoning.
 *   - 2026-12-31: Fixed stale `zoningCode` reference in progressive auth gate
 *     teaser metrics to use `resolvedZoningCode`.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, Lock, Compass, AlertTriangle } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import {
  DMS_ZONING_DATABASE,
  resolveExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';

type CoordinateMode = 'local_metric' | 'georeferenced_lo19' | 'utm_34s';
type Lo19AxisOrientation = 'south_oriented' | 'cad_right_handed';

interface PreviewPayload {
  dxf: string;
  summary: {
    parcelAreaM2: number;
    buildableAreaM2: number;
    maxHeightM: number;
    streetSetbackM: number;
    commonBoundarySetbackM: number;
    setbackDegenerate: boolean;
    disclaimer: string;
    layers: string[];
    crsConvention?: string;
    lo19AxisOrientation?: Lo19AxisOrientation | null;
  };
  previewSvgPaths: {
    boundary: string;
    setback: string | null;
    viewBox: string;
  };
}

export interface CadDxfExportCardProps {
  feature: ErfRecord;
  proposedHeightM?: number;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  className?: string;
}

function extractParcelRing(feature: ErfRecord): {
  ring: [number, number][] | null;
  hasExtraRingsOrParts: boolean;
} {
  const geom = (feature as ErfRecord & { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (!geom?.type || !Array.isArray(geom.coordinates)) {
    return { ring: null, hasExtraRingsOrParts: false };
  }
  const hasExtraRingsOrParts =
    geom.type === 'Polygon'
      ? geom.coordinates.length > 1
      : geom.type === 'MultiPolygon'
        ? geom.coordinates.length > 1 ||
          (Array.isArray(geom.coordinates[0]) && geom.coordinates[0].length > 1)
        : false;
  const rawRing =
    geom.type === 'Polygon'
      ? (geom.coordinates[0] as unknown)
      : geom.type === 'MultiPolygon'
        ? ((geom.coordinates[0] as unknown[])?.[0] as unknown)
        : null;
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    return { ring: null, hasExtraRingsOrParts };
  }
  const cleaned: [number, number][] = [];
  for (const pt of rawRing) {
    if (
      Array.isArray(pt) &&
      typeof pt[0] === 'number' &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]) &&
      !(Math.abs(pt[0]) < 1e-4 && Math.abs(pt[1]) < 1e-4)
    ) {
      cleaned.push([pt[0], pt[1]]);
    }
  }
  return {
    ring: cleaned.length >= 3 ? cleaned : null,
    hasExtraRingsOrParts,
  };
}

function triggerDxfDownload(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/dxf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MODE_LABELS: ReadonlyArray<{ id: CoordinateMode; label: string; slug: string }> = [
  { id: 'local_metric', label: 'Local (m)', slug: 'local-metric' },
  { id: 'georeferenced_lo19', label: 'Lo19', slug: 'lo19' },
  { id: 'utm_34s', label: 'UTM 34S', slug: 'utm-34s' },
];

const LO19_ORIENTATION_LABELS: ReadonlyArray<{ id: Lo19AxisOrientation; label: string }> = [
  { id: 'south_oriented', label: 'EPSG:2048 (+Y/+X)' },
  { id: 'cad_right_handed', label: 'CAD North-Up (-Y/-X)' },
];

export const CadDxfExportCard: React.FC<CadDxfExportCardProps> = ({
  feature,
  proposedHeightM,
  onSignIn,
  onSignUp,
  onExportDossier,
  className,
}) => {
  const [mode, setMode] = useState<CoordinateMode>('local_metric');
  const [lo19AxisOrientation, setLo19AxisOrientation] =
    useState<Lo19AxisOrientation>('south_oriented');
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'auth_required' | 'forbidden'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewRequestIdRef = useRef<number>(0);

  const { ring, hasExtraRingsOrParts } = useMemo(() => extractParcelRing(feature), [feature]);
  const ringKey = useMemo(() => (ring ? JSON.stringify(ring) : ''), [ring]);
  const rawZoning = typeof feature.zoning === 'string' ? feature.zoning.trim() : '';
  const resolvedZoningCode = useMemo(() => {
    if (!rawZoning) return null;
    const matched = resolveExactDmsZoningParams(rawZoning);
    if (!matched || !DMS_ZONING_DATABASE[matched.code]) return null;
    return matched.code;
  }, [rawZoning]);
  const erfSlug = (feature.erfNumber || feature.id || 'parcel').replace(/[^a-zA-Z0-9_-]+/g, '-');
  const activeMode = useMemo(
    () => MODE_LABELS.find((item) => item.id === mode) ?? MODE_LABELS[0],
    [mode],
  );

  // Reset stale preview state and cancel in-flight preview requests when projection, geometry, height, zoning, or parcel identity changes
  useEffect(() => {
    previewRequestIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreview(null);
    setStatus('idle');
    setErrorMsg(null);
  }, [mode, lo19AxisOrientation, ringKey, proposedHeightM, resolvedZoningCode, rawZoning, feature.id, feature.erfNumber]);

  // Abort any in-flight preview request on unmount
  useEffect(() => {
    return () => {
      previewRequestIdRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
    };
  }, []);

  const requestBody = useMemo(
    () => ({
      ring,
      zoningCode: resolvedZoningCode,
      erfNumber: feature.erfNumber ?? null,
      sg26Code: (feature.properties as Record<string, unknown> | undefined)?.SG26_CODE as string ?? null,
      suburb: feature.suburb ?? null,
      coordinateMode: mode,
      lo19AxisOrientation,
      proposedHeightM: proposedHeightM ?? null,
    }),
    [feature, lo19AxisOrientation, mode, proposedHeightM, resolvedZoningCode, ring],
  );

  const fetchPreview2D = useCallback(async (): Promise<PreviewPayload | null> => {
    if (!ring || !resolvedZoningCode) return null;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const requestId = ++previewRequestIdRef.current;
    setStatus('loading');
    setErrorMsg(null);
    try {
      const base = getApiBaseUrl();
      const res = await fetch(`${base}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      const json = (await res.json()) as { data?: PreviewPayload; message?: string };
      if (requestId !== previewRequestIdRef.current || controller.signal.aborted) {
        return null;
      }
      if (!res.ok || !json.data) {
        setStatus('error');
        setErrorMsg(json.message ?? 'DXF preview could not be generated.');
        return null;
      }
      setPreview(json.data);
      setStatus('idle');
      return json.data;
    } catch (err) {
      if (
        requestId !== previewRequestIdRef.current ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return null;
      }
      setStatus('error');
      setErrorMsg('Network error while generating 2D DXF preview.');
      return null;
    }
  }, [requestBody, resolvedZoningCode, ring]);

  const handlePreview2D = useCallback(async () => {
    await fetchPreview2D();
  }, [fetchPreview2D]);

  const handleDownload2D = useCallback(async () => {
    if (!ring || !resolvedZoningCode) return;
    if (preview) {
      triggerDxfDownload(preview.dxf, `capewise-erf-${erfSlug}-${activeMode.slug}-2d-preview.dxf`);
      return;
    }
    const data = await fetchPreview2D();
    if (data) {
      triggerDxfDownload(data.dxf, `capewise-erf-${erfSlug}-${activeMode.slug}-2d-preview.dxf`);
    }
  }, [activeMode.slug, erfSlug, fetchPreview2D, preview, resolvedZoningCode, ring]);

  const handleExport3D = useCallback(async () => {
    if (!ring || !resolvedZoningCode) return;
    setErrorMsg(null);
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      setStatus('auth_required');
      return;
    }
    setStatus('loading');
    try {
      const token = await currentUser.getIdToken();
      const base = getApiBaseUrl();
      const res = await fetch(`${base}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(requestBody),
      });
      if (res.status === 401) {
        setStatus('auth_required');
        return;
      }
      if (res.status === 403) {
        setStatus('forbidden');
        return;
      }
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { message?: string };
        setStatus('error');
        setErrorMsg(json.message ?? '3D massing DXF export failed.');
        return;
      }
      const dxfText = await res.text();
      setStatus('idle');
      triggerDxfDownload(dxfText, `capewise-erf-${erfSlug}-${activeMode.slug}-3d-massing.dxf`);
    } catch {
      setStatus('error');
      setErrorMsg('Network error while exporting 3D massing DXF.');
    }
  }, [activeMode.slug, erfSlug, requestBody, resolvedZoningCode, ring]);

  const actionsDisabled = !ring || !resolvedZoningCode || status === 'loading';

  return (
    <section
      data-testid="cad-dxf-export-card"
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-4 space-y-3 transition-colors duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-muted border border-border-default flex items-center justify-center shrink-0 text-fg-primary">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h5 className="text-xs font-semibold uppercase tracking-wider text-fg-primary">
              CAD / DXF Export
            </h5>
            <p className="text-[11px] text-fg-secondary">
              4-layer AutoCAD R2000 envelope ({resolvedZoningCode ?? 'Zoning required'})
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-muted text-fg-secondary border border-border-control shrink-0">
          $INSUNITS=6
        </span>
      </div>

      {/* Coordinate System Selector */}
      <div
        className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-muted border border-border-default"
        role="group"
        aria-label="DXF coordinate projection"
      >
        {MODE_LABELS.map((item) => {
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                setPreview(null);
              }}
              aria-pressed={active}
              className={cn(
                'min-h-[32px] rounded-md text-[11px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
                active
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {mode === 'georeferenced_lo19' && (
        <div
          className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-muted border border-border-default"
          role="group"
          aria-label="Lo19 axis orientation"
        >
          {LO19_ORIENTATION_LABELS.map((item) => {
            const active = lo19AxisOrientation === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setLo19AxisOrientation(item.id);
                  setPreview(null);
                }}
                aria-pressed={active}
                className={cn(
                  'min-h-[28px] rounded-md text-[10px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer',
                  active
                    ? 'bg-primary-fill text-fg-on-primary'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Missing or Unrecognized Zoning Guard */}
      {!resolvedZoningCode && (
        <div
          role="alert"
          data-testid="cad-dxf-zoning-warning"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 text-[11px] text-state-warning flex items-center gap-2"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {rawZoning
              ? `Zoning code "${rawZoning}" is not a recognized DMS 2015 zone. A valid DMS 2015 zoning code is required before exporting DXF.`
              : 'Zoning is missing for this parcel. A valid DMS 2015 zoning code is required before exporting DXF.'}
          </span>
        </div>
      )}

      {/* Inline 2D Setback Schematic Preview */}
      {preview ? (
        <div
          data-testid="cad-dxf-preview-panel"
          className="rounded-lg border border-border-default bg-canvas p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-default pb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
              2D Setback Schematic
            </span>
            <span
              data-testid="cad-dxf-preview-projection"
              className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-muted text-fg-primary border border-border-control"
            >
              {activeMode.label}
            </span>
          </div>
          <svg
            viewBox={preview.previewSvgPaths.viewBox}
            className="w-full h-32 block"
            role="img"
            aria-label="2D parcel boundary and setback schematic"
          >
            <path
              d={preview.previewSvgPaths.boundary}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-fg-primary"
            />
            {preview.previewSvgPaths.setback && (
              <path
                d={preview.previewSvgPaths.setback}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="5 3"
                className="text-primary-600 dark:text-primary-400"
              />
            )}
          </svg>
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-fg-secondary border-t border-border-default pt-2">
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Erf</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.parcelAreaM2.toFixed(0)} m²
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Setback</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.setbackDegenerate
                  ? 'Narrow'
                  : `${preview.summary.buildableAreaM2.toFixed(0)} m²`}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider">Max H</span>
              <span className="text-fg-primary font-semibold">
                {preview.summary.maxHeightM.toFixed(1)} m
              </span>
            </div>
          </div>
        </div>
      ) : !ring ? (
        <div className="rounded-lg border border-border-default bg-muted p-3 text-[11px] text-fg-secondary">
          Valid parcel boundary geometry is required before generating a DXF export.
        </div>
      ) : null}

      {hasExtraRingsOrParts && ring && (
        <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2 text-[11px] text-state-warning flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Multi-part or interior-hole parcel detected; preview exports primary exterior ring only.</span>
        </div>
      )}

      {status === 'auth_required' && (
        <ProgressiveAuthGateCard
          compact
          title="3D Massing DXF Export"
          description="Sign in to download the full 4-layer 3D Massing DXF with parcel boundary, setbacks, and volumetric envelope."
          teaserMetrics={
            [
              { label: 'Layers', value: '4 CAD layers', tone: 'info' },
              { label: 'Zoning', value: resolvedZoningCode ?? 'Zoning required', tone: 'neutral' },
              ...(preview
                ? [{ label: 'Max H', value: `${preview.summary.maxHeightM.toFixed(1)} m`, tone: 'neutral' as const }]
                : []),
            ] satisfies ProgressiveAuthGateMetric[]
          }
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          onExportDossier={onExportDossier}
          testId="cad-dxf-auth-gate"
        />
      )}

      {status === 'forbidden' && (
        <div className="rounded-lg border border-border-default bg-muted p-2.5 text-[11px] text-fg-secondary flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Your account does not have permission to export the 3D Massing DXF.</span>
        </div>
      )}

      {status === 'error' && errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-state-error-border bg-state-error-bg p-2.5 text-[11px] text-state-error flex items-center gap-2"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          onClick={handlePreview2D}
          className="min-h-[40px] text-[11px] font-semibold cursor-pointer"
        >
          <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Preview 2D
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsDisabled}
          onClick={handleDownload2D}
          className="min-h-[40px] text-[11px] font-semibold cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Download 2D DXF
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={actionsDisabled}
          onClick={handleExport3D}
          className="col-span-2 min-h-[40px] text-[11px] font-semibold cursor-pointer bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover"
        >
          <Lock className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          3D Massing DXF
        </Button>
      </div>

      {/* Statutory Advisory Disclaimer */}
      <p className="text-[10px] leading-relaxed text-fg-secondary border-t border-border-default pt-2">
        Advisory only (Planning Profession Act Section 41): derived from open cadastral boundaries and DMS 2015 schedule parameters. Not surveyed or certified by a Professional Land Surveyor.
      </p>
    </section>
  );
};
