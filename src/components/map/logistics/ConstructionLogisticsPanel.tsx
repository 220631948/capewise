/**
 * ============================================================
 * FILE: src/components/map/logistics/ConstructionLogisticsPanel.tsx
 * PURPOSE:
 *   Compact, lazy-loaded construction site logistics and tower crane oversail
 *   screening panel for /app/map. Allows contractors and principal agents to
 *   drop a crane mast pin, adjust jib radius and sidewalk hoarding offset in
 *   meters, review intersecting neighbor erven with overlap area (m²) and an
 *   oversail consent checklist, inspect 6 City of Cape Town open data conflict
 *   layers with fail-closed UNKNOWN_COVERAGE badges, review required CoCT
 *   statutory permits, and export a 2D logistics overlay DXF.
 *
 * RESPONSIBILITIES:
 *   - Trigger click-to-place crane mast picking mode or use selected parcel center.
 *   - Provide instant-feedback jib radius and hoarding offset controls (no debounce).
 *   - Display fail-closed overall status banner that blocks any Clear badge when
 *     any upstream layer returns UNKNOWN_COVERAGE.
 *   - List oversailing neighbor erven with overlap area (m²) and an interactive
 *     neighbor oversail consent checklist.
 *   - Display itemized CONFLICT / CLEAR / UNKNOWN_COVERAGE status for each of
 *     the 6 registered CoCT logistics layers.
 *   - Display triggered City of Cape Town statutory citations from the registry.
 *   - Export projected 2D logistics overlay DXF via POST /api/cad/dxf/logistics/preview.
 *   - Render explicit non-PLS / non-permit advisory disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded contextual tool panel mounted inside MapToolsZone when the
 *   Site Logistics screener is active. Keeps MapPage eager chunk budgets intact.
 *
 * KEY ELEMENTS:
 *   - ConstructionLogisticsPanel component
 *   - ConstructionLogisticsPanelProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/utils/apiConfig (getApiBaseUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/services/logistics/constructionLogisticsService (types & disclaimer)
 *   - @/services/cad/dxfEnvelopeExporter (DxfCoordinateMode type)
 *
 * DATA FLOW:
 *   Input: craneMast, jibRadiusMeters, hoardingOffsetMeters, selectedParcelCenter,
 *          screening result, loading/error state
 *   Output: mast pick/radius/hoarding/rescreen/clear callbacks and 2D DXF download
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation using semantic theme tokens from src/index.css.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens exclusively (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, border-border-control,
 *     primary-*, state-*).
 *   - Never display an UNKNOWN_COVERAGE layer or overall summary as Clear.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Download,
  FileCheck2,
  HardHat,
  HelpCircle,
  Loader2,
  MapPin,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import {
  CONSTRUCTION_LOGISTICS_DISCLAIMER,
  type ConstructionLogisticsScreeningResult,
  type LogisticsLayerCheck,
  type LogisticsLngLat,
} from '@/services/logistics/constructionLogisticsService';
import type { DxfCoordinateMode } from '@/services/cad/dxfEnvelopeExporter';

export interface ConstructionLogisticsPanelProps {
  craneMast: LogisticsLngLat | null;
  selectedParcelCenter: [number, number] | null;
  parcelRing: readonly [number, number][] | null;
  jibRadiusMeters: number;
  onJibRadiusChange: (meters: number) => void;
  hoardingOffsetMeters: number;
  onHoardingOffsetChange: (meters: number) => void;
  isPickingCraneMast: boolean;
  onTogglePickCraneMast: () => void;
  onUseSelectedParcelCenter: () => void;
  isScreening: boolean;
  screeningError: string | null;
  result: ConstructionLogisticsScreeningResult | null;
  onRescreen: () => void;
  onClear: () => void;
  onClose: () => void;
}

const JIB_RADIUS_PRESETS = [20, 30, 40, 50, 65] as const;
const HOARDING_OFFSET_PRESETS = [0, 1.5, 2.5, 4, 6] as const;

function LayerStatusBadge({ layer }: { layer: LogisticsLayerCheck }) {
  if (layer.status === 'UNKNOWN_COVERAGE') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning shrink-0">
        <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Unknown Coverage
      </span>
    );
  }
  if (layer.status === 'CONFLICT') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2 py-0.5 text-[11px] font-semibold text-state-error shrink-0">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Conflict ({layer.overlapCount})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-[11px] font-semibold text-state-success shrink-0">
      <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      Clear
    </span>
  );
}

export const ConstructionLogisticsPanel: React.FC<ConstructionLogisticsPanelProps> = ({
  craneMast,
  selectedParcelCenter,
  parcelRing,
  jibRadiusMeters,
  onJibRadiusChange,
  hoardingOffsetMeters,
  onHoardingOffsetChange,
  isPickingCraneMast,
  onTogglePickCraneMast,
  onUseSelectedParcelCenter,
  isScreening,
  screeningError,
  result,
  onRescreen,
  onClear,
  onClose,
}) => {
  const [coordinateMode, setCoordinateMode] = useState<DxfCoordinateMode>('local_metric');
  const [isExportingDxf, setIsExportingDxf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [consentedParcels, setConsentedParcels] = useState<Record<string, boolean>>({});

  const toggleNeighborConsent = (parcelKey: string) => {
    setConsentedParcels((prev) => ({
      ...prev,
      [parcelKey]: !prev[parcelKey],
    }));
  };

  const handleExportDxf = async () => {
    if (!craneMast) return;
    setIsExportingDxf(true);
    setExportError(null);
    try {
      const apiBase = getApiBaseUrl();
      const endpoint = apiBase
        ? `${apiBase}/api/cad/dxf/logistics/preview`
        : '/api/cad/dxf/logistics/preview';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          craneMast: [craneMast[0], craneMast[1]],
          jibRadiusMeters,
          hoardingOffsetMeters,
          parcelRing: parcelRing ? parcelRing.map(([lng, lat]) => [lng, lat]) : null,
          siteName: result?.siteName ?? 'CapeWise Site Logistics',
          coordinateMode,
          oversailingNeighborCount: result?.neighborOversail.parcels.length ?? null,
          conflicts: (result?.conflictMarkers ?? []).map((m) => ({
            layer: m.layerLabel,
            label: m.label,
            coordinates: m.coordinates,
            distanceMeters: m.distanceFromMastMeters,
          })),
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { dxf?: string };
        message?: string;
      } | null;
      if (!response.ok || !json?.data?.dxf) {
        throw new Error(json?.message || `Logistics DXF export failed (HTTP ${response.status}).`);
      }
      const blob = new Blob([json.data.dxf], { type: 'application/dxf;charset=utf-8' });
      downloadBlob(blob, `capewise-logistics-${coordinateMode}.dxf`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export site logistics DXF.');
    } finally {
      setIsExportingDxf(false);
    }
  };

  const neighborParcels = result?.neighborOversail.parcels ?? [];
  const consentedCount = neighborParcels.filter((p) => Boolean(consentedParcels[p.parcelKey])).length;

  return (
    <section
      aria-label="Construction site logistics and tower crane oversail screener"
      data-testid="construction-logistics-panel"
      className="w-full sm:w-[24rem] rounded-2xl border border-border-default bg-elevated text-fg-primary shadow-xl backdrop-blur-md overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border-default bg-canvas px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400">
            <HardHat className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-bold tracking-tight text-fg-primary truncate">
              Site Logistics &amp; Crane Screener
            </h2>
            <p className="text-[11px] text-fg-secondary truncate">
              Crane jib oversail, hoarding &amp; transit conflicts
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close site logistics screener"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-fg-secondary hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="space-y-3 p-4">
        {/* Crane Mast Placement Bar */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePickCraneMast}
            aria-pressed={isPickingCraneMast}
            className={cn(
              'flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isPickingCraneMast
                ? 'border-primary-500 bg-primary-500/15 text-primary-600 dark:text-primary-400'
                : 'border-border-control bg-canvas text-fg-primary hover:bg-muted',
            )}
          >
            <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isPickingCraneMast ? 'Click map for mast…' : 'Drop crane mast pin'}</span>
          </button>

          {selectedParcelCenter && (
            <button
              type="button"
              onClick={onUseSelectedParcelCenter}
              title="Place crane mast at selected erf center"
              aria-label="Use selected erf center as crane mast"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-secondary hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {craneMast && (
            <>
              <button
                type="button"
                onClick={onRescreen}
                disabled={isScreening}
                aria-label="Re-screen site logistics conflicts"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-secondary hover:bg-muted hover:text-fg-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <RefreshCw
                  className={cn('h-4 w-4', isScreening && 'animate-spin')}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={onClear}
                aria-label="Clear crane mast and logistics overlay"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-secondary hover:bg-muted hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {/* Crane Jib Radius Control (instant feedback, no debounce) */}
        <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="crane-jib-radius-input"
              className="text-xs font-semibold text-fg-primary"
            >
              Crane jib radius
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="crane-jib-radius-input"
                type="number"
                min={5}
                max={200}
                step={1}
                value={jibRadiusMeters}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (Number.isFinite(next) && next >= 5 && next <= 200) {
                    onJibRadiusChange(next);
                  }
                }}
                aria-label="Crane jib radius in meters"
                className="w-16 rounded-lg border border-border-control bg-elevated px-2 py-1 text-right font-mono text-xs tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span className="font-mono text-xs text-fg-secondary">m</span>
            </div>
          </div>

          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={Math.min(100, Math.max(10, jibRadiusMeters))}
            onChange={(e) => onJibRadiusChange(Number(e.target.value))}
            aria-label="Crane jib radius slider in meters"
            className="w-full accent-primary-500 cursor-pointer"
          />

          <div className="flex flex-wrap gap-1.5">
            {JIB_RADIUS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onJibRadiusChange(preset)}
                className={cn(
                  'min-h-7 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  jibRadiusMeters === preset
                    ? 'border-primary-500 bg-primary-500/15 font-semibold text-primary-600 dark:text-primary-400'
                    : 'border-border-control bg-elevated text-fg-secondary hover:bg-muted',
                )}
              >
                {preset}m
              </button>
            ))}
          </div>
        </div>

        {/* Sidewalk Hoarding Offset Control (instant feedback, no debounce) */}
        <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="hoarding-offset-input"
              className="text-xs font-semibold text-fg-primary"
            >
              Sidewalk hoarding offset
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="hoarding-offset-input"
                type="number"
                min={0}
                max={50}
                step={0.5}
                value={hoardingOffsetMeters}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (Number.isFinite(next) && next >= 0 && next <= 50) {
                    onHoardingOffsetChange(next);
                  }
                }}
                aria-label="Sidewalk hoarding offset in meters"
                className="w-16 rounded-lg border border-border-control bg-elevated px-2 py-1 text-right font-mono text-xs tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span className="font-mono text-xs text-fg-secondary">m</span>
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={15}
            step={0.5}
            value={Math.min(15, Math.max(0, hoardingOffsetMeters))}
            onChange={(e) => onHoardingOffsetChange(Number(e.target.value))}
            aria-label="Sidewalk hoarding offset slider in meters"
            className="w-full accent-primary-500 cursor-pointer"
          />

          <div className="flex flex-wrap gap-1.5">
            {HOARDING_OFFSET_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onHoardingOffsetChange(preset)}
                className={cn(
                  'min-h-7 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  hoardingOffsetMeters === preset
                    ? 'border-primary-500 bg-primary-500/15 font-semibold text-primary-600 dark:text-primary-400'
                    : 'border-border-control bg-elevated text-fg-secondary hover:bg-muted',
                )}
              >
                +{preset}m
              </button>
            ))}
          </div>
        </div>

        {/* Error Banner */}
        {screeningError && (
          <div
            role="alert"
            className="rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error flex items-start gap-2"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{screeningError}</span>
          </div>
        )}

        {/* Loading State */}
        {isScreening && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-xl border border-border-default bg-canvas px-3 py-2.5 text-xs text-fg-secondary"
          >
            <Loader2 className="h-4 w-4 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
            <span>Screening crane sweep &amp; hoarding buffer against CoCT feeds…</span>
          </div>
        )}

        {/* Empty State */}
        {!isScreening && !result && !screeningError && (
          <div className="rounded-xl border border-dashed border-border-default bg-canvas p-3 text-xs text-fg-secondary leading-relaxed">
            Click <strong className="text-fg-primary">Drop crane mast pin</strong> and click the
            map (or select an erf first) to screen tower crane oversail across neighbor erven,
            sidewalk hoarding buffers, and transit corridor conflicts.
          </div>
        )}

        {/* Screening Summary */}
        {result && (
          <div className="space-y-3" aria-live="polite">
            {/* Overall Fail-Closed Summary Banner */}
            {result.overallStatus === 'UNKNOWN_COVERAGE' ? (
              <div
                role="status"
                data-testid="logistics-summary-unknown"
                className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-state-warning flex items-start gap-2"
              >
                <HelpCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-semibold">Unknown Coverage — Incomplete GIS Query</div>
                  <p className="text-[11px] text-fg-secondary mt-0.5">
                    One or more City of Cape Town layers timed out, returned an error, or hit record
                    limits. Site cannot be reported as clear.
                  </p>
                </div>
              </div>
            ) : result.overallStatus === 'CONFLICTS_FOUND' ? (
              <div
                role="status"
                data-testid="logistics-summary-conflicts"
                className="rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-semibold">Mobilization Permits &amp; Consents Required</div>
                  <p className="text-[11px] text-fg-secondary mt-0.5">
                    {neighborParcels.length} neighbor erf
                    {neighborParcels.length === 1 ? '' : 's'} oversailed ·{' '}
                    {result.conflicts.filter((c) => c.overlapCount > 0).length} transit/utility
                    layer conflict
                    {result.conflicts.filter((c) => c.overlapCount > 0).length === 1 ? '' : 's'}.
                  </p>
                </div>
              </div>
            ) : (
              <div
                role="status"
                data-testid="logistics-summary-clear"
                className="rounded-xl border border-state-success/30 bg-state-success/10 p-3 text-xs text-state-success flex items-start gap-2"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-semibold">No Screened Spatial Conflicts Detected</div>
                  <p className="text-[11px] text-fg-secondary mt-0.5">
                    All 7 City of Cape Town feeds responded with full coverage. Verify permits
                    before mobilizing.
                  </p>
                </div>
              </div>
            )}

            {/* Key Geometry Metrics */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-border-default bg-canvas p-2.5">
                <div className="text-[11px] font-medium text-fg-secondary">Jib Sweep Area</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fg-primary">
                  {Math.round(result.geometry.jibSweepAreaSqm).toLocaleString()} m²
                </div>
                <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
                  R = {result.geometry.jibRadiusMeters}m
                </div>
              </div>

              <div className="rounded-xl border border-border-default bg-canvas p-2.5">
                <div className="text-[11px] font-medium text-fg-secondary">Hoarding Footprint</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fg-primary">
                  {Math.round(result.geometry.hoardingAreaSqm).toLocaleString()} m²
                </div>
                <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
                  +{result.geometry.hoardingOffsetMeters}m offset
                </div>
              </div>
            </div>

            {/* Oversailing Neighbor Erven & Consent Checklist */}
            <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                  Neighbor Oversail Consent
                </span>
                {result.neighborOversail.status === 'UNKNOWN_COVERAGE' ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[10px] font-semibold text-state-warning">
                    Unknown Coverage
                  </span>
                ) : (
                  <span className="font-mono text-[11px] tabular-nums text-fg-secondary">
                    {consentedCount}/{neighborParcels.length} signed
                  </span>
                )}
              </div>

              {result.neighborOversail.status === 'UNKNOWN_COVERAGE' ? (
                <div className="px-3 py-2 text-[11px] text-state-warning">
                  {result.neighborOversail.errorReason ||
                    'Property parcel feed unavailable; neighbor oversail cannot be verified.'}
                </div>
              ) : neighborParcels.length === 0 ? (
                <div className="px-3 py-2 text-[11px] text-fg-secondary">
                  No adjoining erven intersect the {result.geometry.jibRadiusMeters}m jib sweep.
                </div>
              ) : (
                <div className="max-h-40 overflow-y-auto divide-y divide-border-default">
                  {neighborParcels.map((parcel, idx) => {
                    const checked = Boolean(consentedParcels[parcel.parcelKey]);
                    const checkboxId = `logistics-consent-${idx}`;
                    return (
                      <label
                        key={parcel.parcelKey}
                        htmlFor={checkboxId}
                        className="flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-muted/50"
                      >
                        <input
                          id={checkboxId}
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleNeighborConsent(parcel.parcelKey)}
                          aria-label={`Confirm crane oversail consent for ERF ${parcel.erfNumber}`}
                          className="mt-0.5 h-4 w-4 rounded border-border-control accent-primary-500 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-fg-primary truncate">
                              ERF {parcel.erfNumber}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-state-warning shrink-0">
                              {parcel.overlapAreaSqm.toLocaleString()} m²
                            </span>
                          </div>
                          <div className="text-[11px] text-fg-secondary truncate">
                            {parcel.suburb ?? 'Cape Town'} · {parcel.overlapPct}% of erf
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 6-Layer Conflict Table */}
            <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                  Hoarding &amp; Transit Layers
                </span>
                <span className="font-mono text-[11px] tabular-nums text-fg-secondary">
                  {result.conflicts.filter((c) => c.status === 'CONFLICT').length}/
                  {result.conflicts.length} flagged
                </span>
              </div>
              {result.conflicts.map((layer) => (
                <div
                  key={layer.key}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-fg-primary truncate">{layer.label}</div>
                    <div className="text-[11px] text-fg-secondary truncate">
                      {layer.status === 'UNKNOWN_COVERAGE'
                        ? layer.errorReason || 'Upstream layer unavailable or truncated'
                        : layer.nearestDistanceMeters !== null
                          ? `Nearest: ${layer.nearestDistanceMeters} m`
                          : 'No features in screened footprint'}
                    </div>
                  </div>
                  <LayerStatusBadge layer={layer} />
                </div>
              ))}
            </div>

            {/* Triggered CoCT Statutory Permits */}
            {result.triggeredPermits.length > 0 && (
              <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
                <div className="flex items-center gap-1.5 px-3 py-2">
                  <FileCheck2 className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                    Triggered CoCT Permits &amp; Citations
                  </span>
                </div>
                {result.triggeredPermits.map((item) => (
                  <div key={item.citationKey} className="px-3 py-2 text-xs space-y-0.5">
                    <div className="font-semibold text-fg-primary">
                      {item.citation.checklistLabel}
                    </div>
                    <div className="text-[11px] text-fg-secondary">{item.triggerReason}</div>
                    <div className="text-[10px] font-mono text-primary-600 dark:text-primary-400">
                      {item.citation.sectionRef}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 2D Logistics DXF Export Controls */}
            <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="logistics-dxf-crs"
                  className="text-[11px] font-semibold text-fg-secondary"
                >
                  2D Overlay CAD CRS
                </label>
                <select
                  id="logistics-dxf-crs"
                  value={coordinateMode}
                  onChange={(e) => setCoordinateMode(e.target.value as DxfCoordinateMode)}
                  className="rounded-lg border border-border-control bg-elevated px-2 py-1 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="local_metric">Local Metric (m)</option>
                  <option value="georeferenced_lo19">Lo19 Cape Town (EPSG:2048)</option>
                  <option value="utm_34s">UTM 34S (EPSG:32734)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={handleExportDxf}
                disabled={isExportingDxf}
                className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-3 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-700 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {isExportingDxf ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isExportingDxf ? 'Exporting 2D Logistics DXF…' : 'Export 2D Logistics DXF'}</span>
              </button>

              {exportError && (
                <p role="alert" className="text-[11px] text-state-error">
                  {exportError}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Fail-Closed Advisory Disclaimer */}
        <p className="rounded-xl border border-border-default bg-muted/50 px-3 py-2 text-[11px] leading-snug text-fg-secondary">
          {CONSTRUCTION_LOGISTICS_DISCLAIMER}
        </p>
      </div>
    </section>
  );
};
