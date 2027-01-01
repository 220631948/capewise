/**
 * ============================================================
 * FILE: src/components/map/corridor/CorridorWayleavePanel.tsx
 * PURPOSE:
 *   Compact, lazy-loaded linear corridor trenching and wayleave conflict
 *   screening panel for /app/map. Allows fibre planners and civil engineers
 *   to draw a trench polyline, adjust corridor half-width in meters, inspect
 *   trench length, homes-passed density, and per-layer wayleave conflict
 *   checks (railway, wetlands, heritage, electricity substations), and export
 *   a projected corridor alignment DXF.
 *
 * RESPONSIBILITIES:
 *   - Trigger DrawControl polyline mode ('line') and display active route metrics.
 *   - Provide instant-feedback corridor half-width control in meters.
 *   - Display trench length (m & km), homes passed count & per km, and itemized
 *     conflict / clear / unverified status for each registered CoCT layer.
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
 *   - 2026-12-30: Initial implementation using semantic theme tokens from src/index.css.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens exclusively (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, primary-*, state-*).
 *   - Never display an 'unverified' conflict layer as 'clear'.
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Loader2,
  PenTool,
  RefreshCw,
  Route,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { CorridorB2bUpsellCard } from '@/components/corridor/CorridorB2bUpsellCard';
import type { CorridorDossierEntitlement } from '@/components/commercial/CorridorDossierCheckoutModal';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  type CorridorLngLat,
  type CorridorWayleaveScreeningResult,
  type WayleaveLayerCheck,
} from '@/services/corridor/corridorWayleaveService';
import {
  buildCorridorBoqCsv,
  generateCorridorAnalyticalPdf,
} from '@/services/corridor/corridorWayleaveExport';
import type { DxfCoordinateMode } from '@/services/cad/dxfEnvelopeExporter';

const CorridorDossierCheckoutModal = lazy(() =>
  import('@/components/commercial/CorridorDossierCheckoutModal').then((m) => ({
    default: m.CorridorDossierCheckoutModal,
  })),
);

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
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2 py-0.5 text-[11px] font-semibold text-state-error">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Conflict ({layer.overlapCount})
      </span>
    );
  }
  if (layer.status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning">
        <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Unverified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-[11px] font-semibold text-state-success">
      <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      Clear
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
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [coordinateMode, setCoordinateMode] = useState<DxfCoordinateMode>('local_metric');
  const [isExportingDxf, setIsExportingDxf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [entitlement, setEntitlement] = useState<CorridorDossierEntitlement | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const singleDossierTier = DOSSIER_TIERS.TIER_1_FACTUAL;

  const handleDownloadAnalyticalPdf = async () => {
    if (!result || !entitlement) return;
    setIsExportingPdf(true);
    setExportError(null);
    try {
      const pdfBytes = await generateCorridorAnalyticalPdf(result, {
        buyerEmail: entitlement.buyerEmail || null,
        sealShortCode: entitlement.shortCode,
      });
      const copy = new Uint8Array(pdfBytes);
      const blob = new Blob([copy.buffer], { type: 'application/pdf' });
      downloadBlob(blob, `capewise-wayleave-${entitlement.shortCode.toLowerCase()}.pdf`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export analytical PDF.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleDownloadBoqCsv = () => {
    if (!result || !entitlement) return;
    setExportError(null);
    try {
      const csv = buildCorridorBoqCsv(result, { sealShortCode: entitlement.shortCode });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      downloadBlob(blob, `capewise-wayleave-boq-${entitlement.shortCode.toLowerCase()}.csv`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export BoQ CSV.');
    }
  };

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

            {/* Per-Layer Wayleave Conflict Table */}
            <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                  Wayleave Conflict Layers
                </span>
                <span className="font-mono text-[11px] text-fg-secondary">
                  {result.conflicts.filter((c) => c.status === 'conflict').length}/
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
                      {layer.status === 'unverified'
                        ? layer.errorReason || 'Upstream layer did not respond'
                        : layer.nearestDistanceMeters !== null
                          ? `Nearest: ${layer.nearestDistanceMeters} m`
                          : 'No features in corridor bbox'}
                    </div>
                  </div>
                  <StatusBadge layer={layer} />
                </div>
              ))}
            </div>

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

            {/* Paid Analytical Dossier Checkout (PDF + BoQ CSV) */}
            <div className="rounded-xl border border-primary-500/40 bg-canvas p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg-primary">
                  Analytical Wayleave Dossier
                </span>
                <span className="font-mono text-[11px] font-bold text-primary-600 dark:text-primary-400">
                  {singleDossierTier.shortLabel}
                </span>
              </div>
              <p className="text-[11px] text-fg-secondary leading-snug">
                Clean analytical PDF conflict report &amp; homes-passed BoQ CSV for tender packs (no
                raw municipal vectors).
              </p>
              {entitlement ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void handleDownloadAnalyticalPdf();
                    }}
                    disabled={isExportingPdf}
                    data-testid="corridor-panel-download-pdf"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-primary-fill px-2.5 py-2 text-[11px] font-semibold text-fg-on-primary hover:bg-primary-fill-hover disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{isExportingPdf ? 'PDF…' : 'PDF Report'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadBoqCsv}
                    data-testid="corridor-panel-download-csv"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-[11px] font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>BoQ CSV</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsCheckoutOpen(true)}
                  data-testid="corridor-panel-checkout-cta"
                  className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill px-3 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Buy Analytical Dossier ({singleDossierTier.shortLabel})</span>
                </button>
              )}
            </div>

            {/* Secondary B2B Team & Enterprise Upsell */}
            <CorridorB2bUpsellCard
              source="corridor_map_panel"
              result={result}
              variant="compact"
            />
          </div>
        )}

        {/* Fail-Closed Advisory Disclaimer */}
        <p className="rounded-xl border border-border-default bg-muted/50 px-3 py-2 text-[11px] leading-snug text-fg-secondary">
          {CORRIDOR_WAYLEAVE_DISCLAIMER}
        </p>
      </div>

      {isCheckoutOpen && result && (
        <Suspense fallback={null}>
          <CorridorDossierCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            result={result}
            source="corridor_map_panel"
            user={user}
            existingEntitlement={entitlement}
            onEntitlementVerified={(verified) => setEntitlement(verified)}
          />
        </Suspense>
      )}
    </section>
  );
};
