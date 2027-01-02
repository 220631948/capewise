/**
 * ============================================================
 * FILE: src/components/map/corridor/CorridorWayleavePanel.tsx
 * PURPOSE:
 *   Compact, lazy-loaded linear corridor trenching and wayleave conflict
 *   screening panel for /app/map. Allows fibre planners and civil engineers
 *   to draw a trench polyline, adjust corridor half-width in meters, inspect
 *   trench length, homes-passed density, deterministic NHRA/NEMA/NWA statutory
 *   triggers, per-layer wayleave conflict checks (railway, mapped wetlands,
 *   flood lines & risk areas, heritage overlay, electricity substations), and
 *   explicit unscreened utility / road-authority coverage gaps, and export a
 *   projected corridor alignment DXF.
 *
 * RESPONSIBILITIES:
 *   - Trigger DrawControl polyline mode ('line') and display active route metrics.
 *   - Provide instant-feedback corridor half-width control in meters.
 *   - Display trench length (m & km), homes passed count & per km, and itemized
 *     conflict / clear / truncated / unverified status for each registered CoCT layer.
 *   - Export projected corridor DXF via POST /api/cad/dxf/corridor/preview.
 *   - Render explicit fail-closed advisory wayleave disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded contextual tool panel mounted inside MapToolsZone when the
 *   corridor screener is active. Keeps MapPage eager bundle budgets intact.
 *
 * KEY ELEMENTS:
 *   - CorridorWayleavePanel component
 *   - CorridorWayleavePanelProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/utils/apiConfig (getApiBaseUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/services/corridor/corridorWayleaveService (types & disclaimer)
 *
 * DATA FLOW:
 *   Input: corridor coordinates, halfWidthMeters, screening result, loading/error state
 *   Output: draw/rescreen/clear callbacks and projected DXF file download
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added statutory triggers block (NHRA 300 m, province-wide
 *     NHRA, NEMA 32 m, NWA 500 m), non-clear heritage advisory badge,
 *     unscreened utility/road-authority disclosure block, and unified
 *     incompleteLayerCount display.
 *   - 2026-12-31: Added CorridorB2BUpgradeCard showing Team, Enterprise, and
 *     prepaid credit packs from planCatalog.ts linking to /pilot and /pricing.
 *   - 2026-12-31: Added 'truncated' warning badge, partial-coverage conflict indicator,
 *     and minimum-count Homes Passed truncation warning.
 *   - 2026-12-30: Initial implementation using semantic theme tokens from src/index.css.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens exclusively (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, primary-*, state-*).
 *   - Never display an 'unverified' or 'truncated' conflict layer as 'clear'.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  EyeOff,
  HelpCircle,
  Info,
  Loader2,
  PenTool,
  RefreshCw,
  Route,
  Scale,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  type CorridorLngLat,
  type CorridorStatutoryTrigger,
  type CorridorWayleaveScreeningResult,
  type WayleaveLayerCheck,
} from '@/services/corridor/corridorWayleaveService';
import type { DxfCoordinateMode } from '@/services/cad/dxfEnvelopeExporter';
import { CorridorB2BUpgradeCard } from './CorridorB2BUpgradeCard';

export interface CorridorWayleavePanelProps {
  coordinates: readonly CorridorLngLat[] | null;
  halfWidthMeters: number;
  onHalfWidthChange: (meters: number) => void;
  isDrawingLine: boolean;
  onStartDrawLine: () => void;
  isScreening: boolean;
  screeningError: string | null;
  result: CorridorWayleaveScreeningResult | null;
  onRescreen: () => void;
  onClear: () => void;
  onClose: () => void;
}

const HALF_WIDTH_PRESETS = [5, 10, 15, 25, 50] as const;

function StatusBadge({ layer }: { layer: WayleaveLayerCheck }) {
  if (layer.status === 'conflict') {
    const conflictBadge = (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2 py-0.5 text-[11px] font-semibold text-state-error">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Conflict ({layer.overlapCount}
        {layer.truncated ? '+' : ''})
      </span>
    );
    if (layer.truncated) {
      return (
        <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
          {conflictBadge}
          <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-warning">
            Partial
          </span>
        </div>
      );
    }
    return conflictBadge;
  }
  if (layer.status === 'truncated') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning shrink-0">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Partial (truncated)
      </span>
    );
  }
  if (layer.status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning shrink-0">
        <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Unverified
      </span>
    );
  }
  if (layer.status === 'advisory') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-info/40 bg-state-info/10 px-2 py-0.5 text-[11px] font-semibold text-state-info shrink-0">
        <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
        No mapped overlap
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

function PanelTriggerBadge({ status }: { status: CorridorStatutoryTrigger['status'] }) {
  if (status === 'triggered') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-state-error/30 bg-state-error/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-error shrink-0">
        Triggered
      </span>
    );
  }
  if (status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-state-warning/40 bg-state-warning/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-warning shrink-0">
        Unverified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-state-info/40 bg-state-info/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-info shrink-0">
      Advisory
    </span>
  );
}

export const CorridorWayleavePanel: React.FC<CorridorWayleavePanelProps> = ({
  coordinates,
  halfWidthMeters,
  onHalfWidthChange,
  isDrawingLine,
  onStartDrawLine,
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

  const handleExportDxf = async () => {
    if (!coordinates || coordinates.length < 2) return;
    setIsExportingDxf(true);
    setExportError(null);
    try {
      const apiBase = getApiBaseUrl();
      const endpoint = apiBase
        ? `${apiBase}/api/cad/dxf/corridor/preview`
        : '/api/cad/dxf/corridor/preview';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinates: coordinates.map(([lng, lat]) => [lng, lat]),
          halfWidthMeters,
          corridorName: result?.corridorName ?? 'CapeWise Trench Corridor',
          coordinateMode,
          homesPassedCount: result?.homesPassedCount ?? null,
          homesPassedPerKm: result?.homesPassedPerKm ?? null,
          conflicts: (result?.conflictMarkers ?? []).map((m) => ({
            layer: m.layerLabel,
            label: m.label,
            coordinates: m.coordinates,
            distanceMeters: m.distanceMeters,
          })),
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { dxf?: string };
        message?: string;
      } | null;
      if (!response.ok || !json?.data?.dxf) {
        throw new Error(json?.message || `Corridor DXF export failed (HTTP ${response.status}).`);
      }
      const blob = new Blob([json.data.dxf], { type: 'application/dxf;charset=utf-8' });
      downloadBlob(blob, `capewise-corridor-${coordinateMode}.dxf`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export corridor DXF.');
    } finally {
      setIsExportingDxf(false);
    }
  };

  return (
    <section
      aria-label="Linear corridor trenching and wayleave conflict screener"
      data-testid="corridor-wayleave-panel"
      className="w-full sm:w-[23rem] rounded-2xl border border-border-default bg-elevated text-fg-primary shadow-xl backdrop-blur-md overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border-default bg-canvas px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400">
            <Route className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-bold tracking-tight text-fg-primary truncate">
              Corridor Wayleave Screener
            </h2>
            <p className="text-[11px] text-fg-secondary truncate">
              Linear trench length, density &amp; conflict check
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close corridor wayleave screener"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-fg-secondary hover:bg-muted hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="space-y-3 p-4">
        {/* Draw + Action Bar */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onStartDrawLine}
            className={cn(
              'flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isDrawingLine
                ? 'border-primary-500 bg-primary-500/15 text-primary-600 dark:text-primary-400'
                : 'border-border-control bg-canvas text-fg-primary hover:bg-muted',
            )}
          >
            <PenTool className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isDrawingLine ? 'Drawing polyline…' : 'Draw trench route'}</span>
          </button>

          {coordinates && coordinates.length >= 2 && (
            <>
              <button
                type="button"
                onClick={onRescreen}
                disabled={isScreening}
                aria-label="Re-screen corridor wayleave conflicts"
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
                aria-label="Clear corridor route"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-canvas text-fg-secondary hover:bg-muted hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {/* Corridor Half-Width Control (instant feedback, no debounce) */}
        <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="corridor-half-width-input"
              className="text-xs font-semibold text-fg-primary"
            >
              Corridor half-width
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="corridor-half-width-input"
                type="number"
                min={1}
                max={500}
                step={1}
                value={halfWidthMeters}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (Number.isFinite(next) && next >= 1 && next <= 500) {
                    onHalfWidthChange(next);
                  }
                }}
                aria-label="Corridor half-width in meters"
                className="w-16 rounded-lg border border-border-control bg-elevated px-2 py-1 text-right font-mono text-xs tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span className="font-mono text-xs text-fg-secondary">m</span>
            </div>
          </div>

          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={Math.min(100, Math.max(5, halfWidthMeters))}
            onChange={(e) => onHalfWidthChange(Number(e.target.value))}
            aria-label="Corridor half-width slider in meters"
            className="w-full accent-primary-500 cursor-pointer"
          />

          <div className="flex flex-wrap gap-1.5">
            {HALF_WIDTH_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onHalfWidthChange(preset)}
                className={cn(
                  'min-h-7 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  halfWidthMeters === preset
                    ? 'border-primary-500 bg-primary-500/15 font-semibold text-primary-600 dark:text-primary-400'
                    : 'border-border-control bg-elevated text-fg-secondary hover:bg-muted',
                )}
              >
                ±{preset}m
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
            <span>Screening trench corridor against CoCT address &amp; wayleave layers…</span>
          </div>
        )}

        {/* Empty State */}
        {!isScreening && !result && !screeningError && (
          <div className="rounded-xl border border-dashed border-border-default bg-canvas p-3 text-xs text-fg-secondary leading-relaxed">
            Click <strong className="text-fg-primary">Draw trench route</strong> and sketch a
            polyline along the street alignment (double-click to finish) to compute trench length,
            homes passed per kilometer, and wayleave conflicts.
          </div>
        )}

        {/* Screening Summary */}
        {result && (
          <div className="space-y-3" aria-live="polite">
            {/* Key Metrics Grid */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-border-default bg-canvas p-2.5">
                <div className="text-[11px] font-medium text-fg-secondary">Trench Length</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fg-primary">
                  {Math.round(result.geometry.trenchLengthMeters).toLocaleString()} m
                </div>
                <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
                  {result.geometry.trenchLengthKm.toFixed(2)} km · ±{result.geometry.halfWidthMeters}m
                </div>
              </div>

              <div className="rounded-xl border border-border-default bg-canvas p-2.5">
                <div className="text-[11px] font-medium text-fg-secondary">Homes Passed</div>
                {result.homesPassedStatus === 'verified' && result.homesPassedCount !== null ? (
                  <>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fg-primary">
                      {result.homesPassedCount.toLocaleString()}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
                      {result.homesPassedPerKm?.toFixed(1) ?? '0.0'} / km
                    </div>
                  </>
                ) : result.homesPassedStatus === 'truncated' && result.homesPassedCount !== null ? (
                  <>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-state-warning">
                      {result.homesPassedCount.toLocaleString()}+
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-fg-secondary">
                      &ge; {result.homesPassedPerKm?.toFixed(1) ?? '0.0'} / km
                    </div>
                    <div className="text-[10px] font-semibold text-state-warning truncate">
                      Partial (truncated)
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mt-0.5 text-xs font-semibold text-state-warning">
                      Unverified
                    </div>
                    <div className="text-[11px] text-fg-secondary truncate">
                      {result.homesPassedError || 'Address layer unavailable'}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Partial Verification Banner */}
            {result.hasUnverifiedLayers && (
              <div
                data-testid="panel-partial-verification"
                className="flex items-start gap-2 rounded-xl border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-[11px] text-state-warning"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {result.incompleteLayerCount > 0
                    ? `Partial verification: ${result.incompleteLayerCount} conflict layer${result.incompleteLayerCount === 1 ? '' : 's'} incomplete (${[result.truncatedLayerCount > 0 ? `${result.truncatedLayerCount} truncated` : null, result.unverifiedLayerCount > 0 ? `${result.unverifiedLayerCount} unverified` : null].filter(Boolean).join(', ')}).`
                    : 'Partial verification: address or road density layer incomplete.'}
                </span>
              </div>
            )}

            {/* Per-Layer Wayleave Conflict Table */}
            <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                  Wayleave Conflict Layers
                </span>
                <span className="font-mono text-[11px] text-fg-secondary">
                  {result.conflicts.filter((c) => c.status === 'conflict').length}/
                  {result.conflicts.length} flagged
                  {result.incompleteLayerCount > 0
                    ? ` · ${result.incompleteLayerCount} incomplete`
                    : ''}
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
                      {layer.status === 'unverified'
                        ? layer.errorReason || 'Upstream layer did not respond'
                        : layer.status === 'truncated'
                          ? layer.nearestDistanceMeters !== null
                            ? `Nearest: ${layer.nearestDistanceMeters} m · Partial (truncated)`
                            : 'Partial (truncated) — record limit reached'
                          : layer.status === 'conflict' && layer.truncated
                            ? layer.nearestDistanceMeters !== null
                              ? `Nearest: ${layer.nearestDistanceMeters} m · Partial coverage`
                              : 'Partial coverage — minimum count'
                            : layer.status === 'advisory' && layer.advisoryNote
                              ? layer.advisoryNote
                              : layer.nearestDistanceMeters !== null
                                ? `Nearest: ${layer.nearestDistanceMeters} m`
                                : 'No mapped features in corridor'}
                    </div>
                  </div>
                  <StatusBadge layer={layer} />
                </div>
              ))}
            </div>

            {/* Statutory Triggers (NHRA / NEMA / NWA) */}
            {result.statutoryTriggers.length > 0 && (
              <div
                data-testid="panel-statutory-triggers"
                className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default"
              >
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                    <Scale className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    Statutory Triggers
                  </span>
                  <span className="font-mono text-[11px] text-fg-secondary">
                    {result.statutoryTriggers.filter((t) => t.status === 'triggered').length} active
                  </span>
                </div>
                {result.statutoryTriggers.map((trigger) => (
                  <div key={trigger.id} className="px-3 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-fg-primary">
                        {trigger.statute}
                      </span>
                      <PanelTriggerBadge status={trigger.status} />
                    </div>
                    <p className="text-[11px] text-fg-secondary leading-snug">
                      {trigger.summary}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Explicit Unscreened Coverage Gaps */}
            {result.unscreenedCoverage.length > 0 && (
              <div
                data-testid="panel-unscreened-coverage"
                className="rounded-xl border border-state-warning/40 bg-state-warning/5 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-primary">
                    <EyeOff className="h-3.5 w-3.5 text-state-warning shrink-0" aria-hidden="true" />
                    Not Screened
                  </span>
                  <span className="rounded border border-state-warning/40 bg-state-warning/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-warning">
                    Off-platform required
                  </span>
                </div>
                <div className="space-y-1.5">
                  {result.unscreenedCoverage.map((gap) => (
                    <div key={gap.key} className="text-[11px] leading-snug text-fg-secondary">
                      <strong className="text-fg-primary">{gap.label}:</strong> {gap.scope}.
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* DXF Export Controls */}
            <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="corridor-dxf-crs"
                  className="text-[11px] font-semibold text-fg-secondary"
                >
                  CAD Export CRS
                </label>
                <select
                  id="corridor-dxf-crs"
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
                <span>{isExportingDxf ? 'Exporting Corridor DXF…' : 'Export Corridor DXF'}</span>
              </button>

              {exportError && (
                <p role="alert" className="text-[11px] text-state-error">
                  {exportError}
                </p>
              )}
            </div>
          </div>
        )}

        {/* B2B Workspace & Credit Pack Upgrade Card */}
        <CorridorB2BUpgradeCard
          source="map-corridor-panel"
          corridorName={result?.corridorName ?? null}
          trenchLengthMeters={result?.geometry.trenchLengthMeters ?? null}
          conflictCount={
            result ? result.conflicts.filter((c) => c.status === 'conflict').length : null
          }
          variant="compact"
        />

        {/* Fail-Closed Advisory Disclaimer */}
        <p className="rounded-xl border border-border-default bg-muted/50 px-3 py-2 text-[11px] leading-snug text-fg-secondary">
          {CORRIDOR_WAYLEAVE_DISCLAIMER}
        </p>
      </div>
    </section>
  );
};
