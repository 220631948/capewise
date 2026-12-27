/**
 * ============================================================
 * FILE: src/components/map/PrintMapSheetModal.tsx
 * PURPOSE:
 *   Accessible modal dialog on /app/map for configuring and downloading
 *   server-composed A4 or A3 cartographic PDF sheets via POST /api/map/print-sheet.
 *   Supports portrait and landscape orientations, fixed print DPI, active
 *   layer legends, optional statutory verification seals, and full UI state
 *   handling (loading, slow network, offline, unauthorized, forbidden,
 *   partial layer failure, retry, and success).
 *
 * RESPONSIBILITIES:
 *   - Collect print sheet title, paper size (A4/A3), orientation, print DPI,
 *     and statutory verification seal preference
 *   - Preview current map extent, zoom, bearing, and active layers
 *   - Submit authenticated requests via requestCartographicPrintSheet
 *   - Handle cancellation, slow-network notices, offline alerts, and
 *     partial-failure recovery (retry or continue without unavailable layers)
 *   - Enforce semantic design tokens (surface-*, primary-*, state-*, focus-ring)
 *     and 44px minimum touch targets
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded export surface opened from MapWorkbenchActions on /app/map.
 *
 * KEY ELEMENTS:
 *   - PrintMapSheetModal (React.FC<PrintMapSheetModalProps>)
 *   - PrintMapSheetModalProps
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Dialog, Button, useToast
 *   - @/services/mapPrintClient
 *   - @/registry/mapLayerRegistry (getLayer)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Download,
  FileCheck2,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { getLayer } from '@/registry/mapLayerRegistry';
import { downloadBlob } from '@/utils/blobDownload';
import {
  MapPrintSheetError,
  requestCartographicPrintSheet,
  type MapPrintClientOptions,
  type MapPrintSheetResult,
  type PrintDpi,
  type PrintOrientation,
  type PrintPaperSize,
} from '@/services/mapPrintClient';

export interface PrintViewportContext {
  bounds: [number, number, number, number];
  zoom: number;
  bearing: number;
}

export interface PrintMapSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  viewport: PrintViewportContext;
  activeLayers: string[];
  defaultTitle?: string;
  erfNumber?: string;
  suburb?: string;
  captureMapSnapshot?: () => string | null;
  clientOptions?: Pick<
    MapPrintClientOptions,
    'fetchImpl' | 'getToken' | 'downloadImpl' | 'isOnline' | 'slowThresholdMs'
  >;
}

export const PrintMapSheetModal: React.FC<PrintMapSheetModalProps> = ({
  isOpen,
  onClose,
  viewport,
  activeLayers,
  defaultTitle = 'Cape Town Spatial Map Sheet',
  erfNumber,
  suburb,
  captureMapSnapshot,
  clientOptions,
}) => {
  const { toast } = useToast();
  const [title, setTitle] = useState(defaultTitle);
  const [paperSize, setPaperSize] = useState<PrintPaperSize>('A3');
  const [orientation, setOrientation] = useState<PrintOrientation>('landscape');
  const [dpi, setDpi] = useState<PrintDpi>(300);
  const [attestation, setAttestation] = useState<boolean>(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const [errorState, setErrorState] = useState<MapPrintSheetError | null>(null);
  const [lastResult, setLastResult] = useState<MapPrintSheetResult | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(defaultTitle);
    setErrorState(null);
    setLastResult(null);
    setIsSlowNetwork(false);
  }, [isOpen, defaultTitle]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const resolvedLayers = useMemo(
    () =>
      activeLayers.map((id) => {
        const def = getLayer(id);
        return {
          id,
          name: def?.name ?? id.replace(/[_-]+/g, ' '),
        };
      }),
    [activeLayers],
  );

  const centerLng = (viewport.bounds[0] + viewport.bounds[2]) / 2;
  const centerLat = (viewport.bounds[1] + viewport.bounds[3]) / 2;

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsSubmitting(false);
    setIsSlowNetwork(false);
  };

  const handleSubmit = async (allowPartialRender = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsSubmitting(true);
    setIsSlowNetwork(false);
    setErrorState(null);
    setLastResult(null);

    try {
      const result = await requestCartographicPrintSheet(
        {
          bounds: viewport.bounds,
          zoom: viewport.zoom,
          bearing: viewport.bearing,
          activeLayerIds: activeLayers,
          title: title.trim() || defaultTitle,
          paperSize,
          orientation,
          dpi,
          attestation,
          allowPartialRender,
          erfNumber,
          suburb,
        },
        {
          ...clientOptions,
          signal: controller.signal,
          onSlowNetwork: () => setIsSlowNetwork(true),
        },
      );

      setLastResult(result);
      toast({
        title: 'Map sheet ready',
        description: result.sealShortCode
          ? `Downloaded ${result.filename} with verification code ${result.sealShortCode}.`
          : `Downloaded ${result.filename}.`,
        variant: 'success',
      });
    } catch (err) {
      if (err instanceof MapPrintSheetError) {
        if (err.kind !== 'cancelled') {
          setErrorState(err);
        }
      } else {
        setErrorState(
          new MapPrintSheetError({
            message: err instanceof Error ? err.message : 'Unable to generate map sheet.',
            kind: 'error',
            code: 'UNKNOWN_ERROR',
            retryable: true,
          }),
        );
      }
    } finally {
      setIsSubmitting(false);
      setIsSlowNetwork(false);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  };

  const handleOfflineDraftExport = async () => {
    setIsSubmitting(true);
    setErrorState(null);
    setLastResult(null);
    try {
      const { composeCartographicMapPdf } = await import('@/services/cartographicPrintService');
      const [minLng, minLat, maxLng, maxLat] = viewport.bounds;
      const center: [number, number] = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
      const mapSnapshotDataUrl = captureMapSnapshot?.() ?? null;
      const composed = await composeCartographicMapPdf({
        paperSize,
        orientation,
        title: title.trim() || defaultTitle,
        contextLabel: [erfNumber ? `Erf ${erfNumber}` : null, suburb || null].filter(Boolean).join(' — ') || undefined,
        mapSnapshotDataUrl,
        center,
        zoom: viewport.zoom,
        bearing: viewport.bearing,
        activeLayers,
      });
      const blob = new Blob([composed.bytes.slice().buffer], { type: 'application/pdf' });
      const downloadImpl = clientOptions?.downloadImpl ?? downloadBlob;
      downloadImpl(blob, composed.filename);
      setLastResult({
        filename: composed.filename,
        blob,
        sealShortCode: null,
        sha256Digest: null,
        unavailableLayers: [],
      });
      toast({
        title: 'Offline draft ready',
        description: `Downloaded ${composed.filename} (local draft without statutory seal).`,
        variant: 'success',
      });
    } catch (err) {
      setErrorState(
        new MapPrintSheetError({
          message: err instanceof Error ? err.message : 'Unable to generate offline map draft.',
          kind: 'error',
          code: 'OFFLINE_DRAFT_FAILED',
          retryable: true,
        }),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) { handleCancel(); onClose(); } }}>
      <DialogContent className="sm:max-w-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-900 dark:text-surface-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-surface-900 dark:text-surface-100">
            <Printer className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
            <span>Print Map Sheet (PDF)</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-surface-500">
            Generate a print-resolution A4 or A3 cartographic sheet with title block, active layer legend,
            north arrow, geodesic scale bar, and WGS84 / Lo19 coordinates.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Sheet Title */}
          <div className="space-y-1.5">
            <label
              htmlFor="print-sheet-title"
              className="block text-xs font-semibold text-surface-700 dark:text-surface-300"
            >
              Sheet Title
            </label>
            <input
              id="print-sheet-title"
              type="text"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Claremont Rezoning Annexure — Sheet 1"
              className="w-full min-h-[44px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-sm text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          {/* Paper Size & Orientation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-surface-700 dark:text-surface-300">
                Paper Size
              </span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Paper Size">
                {(['A4', 'A3'] as PrintPaperSize[]).map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={paperSize === size}
                    onClick={() => setPaperSize(size)}
                    className={cn(
                      'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      paperSize === size
                        ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                        : 'border-surface-200 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700',
                    )}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-surface-700 dark:text-surface-300">
                Orientation
              </span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Orientation">
                {(['landscape', 'portrait'] as PrintOrientation[]).map((orient) => (
                  <button
                    key={orient}
                    type="button"
                    aria-pressed={orientation === orient}
                    onClick={() => setOrientation(orient)}
                    className={cn(
                      'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      orientation === orient
                        ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                        : 'border-surface-200 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700',
                    )}
                  >
                    {orient}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Print Resolution */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-surface-700 dark:text-surface-300">
              Print Resolution
            </span>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Print Resolution">
              {([150, 300] as PrintDpi[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={dpi === value}
                  onClick={() => setDpi(value)}
                  className={cn(
                    'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    dpi === value
                      ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                      : 'border-surface-200 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700',
                  )}
                >
                  {value === 300 ? '300 DPI (Submission Quality)' : '150 DPI (Standard Draft)'}
                </button>
              ))}
            </div>
          </div>

          {/* Statutory Verification Seal Toggle */}
          <div className="flex items-start gap-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800/70 p-3 min-h-[44px]">
            <Checkbox
              id="print-sheet-attestation"
              checked={attestation}
              onCheckedChange={(checked) => setAttestation(checked === true)}
              className="mt-0.5 cursor-pointer"
            />
            <label
              htmlFor="print-sheet-attestation"
              className="flex-1 space-y-0.5 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold text-surface-900 dark:text-surface-100">
                <ShieldCheck className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                Attach statutory verification seal
              </span>
              <span className="block text-[11px] text-surface-500">
                Records a tamper-evident SHA-256 verification code in the CapeWise ledger and prints
                the short code in the sheet footer.
              </span>
            </label>
          </div>

          {/* Extent & Active Layers Summary */}
          <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/50 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between text-surface-700 dark:text-surface-300">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Compass className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                Map Frame Extent
              </span>
              <span className="font-mono text-[11px] text-surface-500">
                {centerLng.toFixed(4)}E, {centerLat.toFixed(4)}N · Z{viewport.zoom.toFixed(1)} · {Math.round(viewport.bearing)}°
              </span>
            </div>
            <div className="flex items-start justify-between gap-2 text-surface-700 dark:text-surface-300">
              <span className="inline-flex items-center gap-1.5 font-semibold shrink-0">
                <Layers className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                Legend Layers ({resolvedLayers.length})
              </span>
              <span className="text-[11px] text-surface-500 text-right truncate">
                {resolvedLayers.length > 0
                  ? resolvedLayers.slice(0, 4).map((l) => l.name).join(', ') +
                    (resolvedLayers.length > 4 ? ` +${resolvedLayers.length - 4} more` : '')
                  : 'Base cartographic grid only'}
              </span>
            </div>
          </div>

          {/* Loading & Slow Network State */}
          {isSubmitting && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-primary-500/30 bg-primary-500/10 p-3 text-xs space-y-1.5"
            >
              <div className="flex items-center gap-2 font-semibold text-primary-700 dark:text-primary-300">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Composing {paperSize} {orientation} print sheet ({dpi} DPI)…</span>
              </div>
              {isSlowNetwork && (
                <p className="text-[11px] text-surface-600 dark:text-surface-300">
                  Upstream map layers are taking longer than usual. You may wait or cancel and retry.
                </p>
              )}
            </div>
          )}

          {/* Error / Offline / Unauthorized / Partial Failure States */}
          {errorState && !isSubmitting && (
            <div
              role="alert"
              className={cn(
                'rounded-xl border p-3 text-xs space-y-2',
                errorState.kind === 'offline' || errorState.kind === 'partial_failure'
                  ? 'border-state-warning/40 bg-state-warning/10 text-surface-900 dark:text-surface-100'
                  : 'border-state-error/40 bg-state-error/10 text-surface-900 dark:text-surface-100',
              )}
            >
              <div className="flex items-start gap-2">
                {errorState.kind === 'offline' ? (
                  <WifiOff className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle
                    className={cn(
                      'w-4 h-4 shrink-0 mt-0.5',
                      errorState.kind === 'partial_failure' ? 'text-state-warning' : 'text-state-error',
                    )}
                    aria-hidden="true"
                  />
                )}
                <div className="space-y-1 flex-1">
                  <p className="font-semibold">{errorState.message}</p>
                  {errorState.unavailableLayers.length > 0 && (
                    <ul className="list-disc pl-4 text-[11px] text-surface-600 dark:text-surface-300 space-y-0.5">
                      {errorState.unavailableLayers.map((layer) => (
                        <li key={layer.layerId}>
                          <span className="font-semibold">{layer.layerName}</span>: {layer.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {errorState.retryable && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => handleSubmit(false)}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Retry
                  </Button>
                )}
                {errorState.kind === 'offline' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleOfflineDraftExport}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Export Offline Draft (No Seal)
                  </Button>
                )}
                {errorState.kind === 'partial_failure' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleSubmit(true)}
                    className="min-h-[44px] text-xs font-semibold cursor-pointer"
                  >
                    Print without unavailable layers
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Success State */}
          {lastResult && !isSubmitting && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-success/40 bg-state-success/10 p-3 text-xs space-y-1"
            >
              <div className="flex items-center gap-2 font-semibold text-state-success">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Downloaded {lastResult.filename}</span>
              </div>
              {lastResult.sealShortCode && (
                <div className="flex items-center gap-1.5 text-[11px] text-surface-700 dark:text-surface-300 font-mono">
                  <FileCheck2 className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                  <span>Verification Code: {lastResult.sealShortCode}</span>
                </div>
              )}
              {lastResult.unavailableLayers.length > 0 && (
                <p className="text-[11px] text-surface-600 dark:text-surface-300">
                  Omitted unavailable layers: {lastResult.unavailableLayers.join(', ')}.
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          {isSubmitting ? (
            <Button
              type="button"
              variant="secondary"
              onClick={handleCancel}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              Close
            </Button>
          )}
          <Button
            type="button"
            disabled={isSubmitting}
            onClick={() => handleSubmit(false)}
            className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            <span>{isSubmitting ? 'Generating PDF…' : `Download ${paperSize} PDF`}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PrintMapSheetModal;
