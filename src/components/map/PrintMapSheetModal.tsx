/**
 * ============================================================
 * FILE: src/components/map/PrintMapSheetModal.tsx
 * PURPOSE:
 *   Interactive cartographic print sheet configuration modal for /app/map.
 *   Allows planners, surveyors, and valuers to configure A4/A3 portrait or
 *   landscape PDF map sheets with title block, active-layer legend, north
 *   arrow, geodesic scale bar, and EPSG:4326 / Lo19 coordinate stamp.
 *
 * RESPONSIBILITIES:
 *   - Let users configure paper size (A4 / A3), orientation (landscape /
 *     portrait), map title, optional subtitle or notes, and cartographic
 *     element toggles
 *   - Preview resolved sheet dimensions, active layer count, bearing,
 *     coordinate stamp, and active tenant branding
 *   - Handle loading, empty, offline, partial-warning, and error/retry
 *     states without blocking PDF export
 *   - Invoke composeCartographicMapPdf (dynamically loading pdf-lib) and
 *     download the generated PDF via downloadBlob
 *   - Comply strictly with WCAG 2.2 AA (44px touch targets, semantic labels,
 *     focus-ring) and Tailwind CSS 4 semantic tokens
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded export dialog opened from MapWorkbenchActions ("Print Map
 *   Sheet") on /app/map.
 *
 * KEY ELEMENTS:
 *   - PrintMapSheetModal (React.FC)
 *   - PrintMapViewportMetrics, PrintMapSheetModalProps
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Dialog, @/components/ui/Button, @/components/ui/useToast
 *   - @/services/cartographicPrintService
 *   - @/services/branding/clientBranding (useTenantBranding)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/services/legendService (type-only: LegendDescriptor)
 *
 * DATA FLOW:
 *   Input: Active map viewport metrics, snapshot capture callback, active
 *     layer IDs, optional legend descriptors, and parcel/suburb context.
 *   Output: Downloads an A4/A3 cartographic PDF via downloadBlob and emits
 *     toast/inline feedback.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation of cartographic print configuration modal.
 *
 * AI AGENT NOTES:
 *   - Use semantic tokens only (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never use raw hex, white/black/slate/zinc, or surface-950.
 *   - Keep this component lazy-loaded via mapLazyChrome.ts.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Download,
  FileText,
  Layers,
  Loader2,
  MapPin,
  Printer,
  RefreshCw,
  Ruler,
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
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import { useTenantBranding } from '@/services/branding/clientBranding';
import type { LegendDescriptor } from '@/services/legendService';
import {
  composeCartographicMapPdf,
  formatCoordinateStamp,
  getSheetDimensions,
  type PrintOrientation,
  type PrintPaperSize,
} from '@/services/cartographicPrintService';

export interface PrintMapViewportMetrics {
  center: [number, number];
  zoom: number;
  bearing: number;
  canvasWidthPx?: number;
  canvasHeightPx?: number;
}

export interface PrintMapSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  captureMapSnapshot: () => string | null;
  getViewportMetrics: () => PrintMapViewportMetrics;
  activeLayers: string[];
  legendDescriptors?: LegendDescriptor[];
  contextLabel?: string;
}

const DEFAULT_MAP_TITLE = 'Cape Town Cadastral Map Sheet';

export const PrintMapSheetModal: React.FC<PrintMapSheetModalProps> = ({
  isOpen,
  onClose,
  captureMapSnapshot,
  getViewportMetrics,
  activeLayers,
  legendDescriptors,
  contextLabel,
}) => {
  const { toast } = useToast();
  const branding = useTenantBranding();

  const [paperSize, setPaperSize] = useState<PrintPaperSize>('A4');
  const [orientation, setOrientation] = useState<PrintOrientation>('landscape');
  const [title, setTitle] = useState<string>(
    contextLabel ? `${contextLabel} — Map Sheet` : DEFAULT_MAP_TITLE
  );
  const [subtitle, setSubtitle] = useState<string>('');
  const [showLegend, setShowLegend] = useState<boolean>(true);
  const [showScaleBar, setShowScaleBar] = useState<boolean>(true);
  const [showNorthArrow, setShowNorthArrow] = useState<boolean>(true);
  const [showCoordinateStamp, setShowCoordinateStamp] = useState<boolean>(true);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportWarnings, setExportWarnings] = useState<string[]>([]);
  const [exportSuccessFilename, setExportSuccessFilename] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );

  // Sync offline status while modal is open
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    setIsOffline(typeof navigator !== 'undefined' ? navigator.onLine === false : false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isOpen]);

  // Reset transient feedback when opening
  useEffect(() => {
    if (!isOpen) return;
    setExportError(null);
    setExportWarnings([]);
    setExportSuccessFilename(null);
    if (contextLabel) {
      setTitle(`${contextLabel} — Map Sheet`);
    }
  }, [isOpen, contextLabel]);

  const metrics = useMemo<PrintMapViewportMetrics>(() => {
    if (!isOpen) {
      return { center: [18.4241, -33.9249], zoom: 13, bearing: 0 };
    }
    return getViewportMetrics();
  }, [isOpen, getViewportMetrics]);

  const sheetDims = useMemo(
    () => getSheetDimensions(paperSize, orientation),
    [paperSize, orientation]
  );

  const coordinatePreview = useMemo(() => {
    try {
      return formatCoordinateStamp(metrics.center);
    } catch {
      return null;
    }
  }, [metrics.center]);

  const handleExportPdf = useCallback(async () => {
    setIsExporting(true);
    setExportError(null);
    setExportWarnings([]);
    setExportSuccessFilename(null);

    try {
      const liveMetrics = getViewportMetrics();
      const snapshotDataUrl = captureMapSnapshot();

      const result = await composeCartographicMapPdf({
        paperSize,
        orientation,
        title: title.trim() || DEFAULT_MAP_TITLE,
        subtitle: subtitle.trim() || undefined,
        contextLabel,
        mapSnapshotDataUrl: snapshotDataUrl,
        center: liveMetrics.center,
        zoom: liveMetrics.zoom,
        bearing: liveMetrics.bearing,
        canvasWidthPx: liveMetrics.canvasWidthPx,
        canvasHeightPx: liveMetrics.canvasHeightPx,
        activeLayers,
        legendDescriptors,
        showLegend,
        showScaleBar,
        showNorthArrow,
        showCoordinateStamp,
        branding,
      });

      const blob = new Blob([result.bytes.slice().buffer], { type: 'application/pdf' });
      downloadBlob(blob, result.filename);

      setExportWarnings(result.warnings);
      setExportSuccessFilename(result.filename);
      toast({
        title: 'Map sheet exported',
        description:
          result.warnings.length > 0
            ? `Downloaded ${result.filename} with ${result.warnings.length} fallback notice(s).`
            : `Downloaded ${result.filename} (${paperSize} ${orientation}).`,
        variant: 'success',
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to compose the cartographic PDF sheet. Please try again.';
      setExportError(message);
      toast({
        title: 'Print sheet export failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsExporting(false);
    }
  }, [
    activeLayers,
    branding,
    captureMapSnapshot,
    contextLabel,
    getViewportMetrics,
    legendDescriptors,
    orientation,
    paperSize,
    showCoordinateStamp,
    showLegend,
    showNorthArrow,
    showScaleBar,
    subtitle,
    title,
    toast,
  ]);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-900 dark:text-surface-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-surface-900 dark:text-surface-100">
            <Printer className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
            <span>Print Map Sheet (PDF)</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-surface-600 dark:text-surface-400">
            Compose a submission-ready A4 or A3 cartographic PDF with title block, active-layer legend, north arrow, geodesic scale bar, and coordinate reference stamp.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1 max-h-[70vh] overflow-y-auto pr-1">
          {/* Offline notice (non-blocking) */}
          {isOffline && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-state-warning/40 bg-state-warning-bg px-3.5 py-2.5 text-xs text-state-warning"
            >
              <WifiOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">Offline mode detected</p>
                <p className="mt-0.5 opacity-90">
                  Client-side PDF composition remains available offline. Remote organisation logos fall back to a text badge until connectivity returns.
                </p>
              </div>
            </div>
          )}

          {/* Paper Size & Orientation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Paper Size
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(['A4', 'A3'] as const).map((size) => {
                  const active = paperSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPaperSize(size)}
                      className={cn(
                        'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                        active
                          ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                          : 'border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 hover:bg-surface-200/70 dark:hover:bg-surface-700/70'
                      )}
                    >
                      {size}
                      <span className="block text-[10px] font-mono font-normal opacity-80">
                        {size === 'A4' ? '210 x 297 mm' : '297 x 420 mm'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Orientation
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(['landscape', 'portrait'] as const).map((orient) => {
                  const active = orientation === orient;
                  return (
                    <button
                      key={orient}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setOrientation(orient)}
                      className={cn(
                        'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                        active
                          ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                          : 'border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 hover:bg-surface-200/70 dark:hover:bg-surface-700/70'
                      )}
                    >
                      {orient}
                      <span className="block text-[10px] font-mono font-normal opacity-80">
                        {orient === 'landscape' ? 'Wide map' : 'Tall brief'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </div>

          {/* Sheet Title & Subtitle/Notes */}
          <div className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="print-sheet-title"
                className="block text-xs font-semibold text-surface-700 dark:text-surface-300"
              >
                Map Sheet Title
              </label>
              <input
                id="print-sheet-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                placeholder={DEFAULT_MAP_TITLE}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="print-sheet-subtitle"
                className="block text-xs font-semibold text-surface-700 dark:text-surface-300"
              >
                Subtitle or Notes <span className="font-normal text-surface-500">(optional)</span>
              </label>
              <input
                id="print-sheet-subtitle"
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                maxLength={180}
                placeholder="e.g. Client brief — zoning and heritage overlay annexure"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-900 dark:text-surface-100 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          {/* Cartographic Chrome Toggles */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-surface-700 dark:text-surface-300">
              Cartographic Elements
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label
                htmlFor="print-toggle-legend"
                className="flex items-center gap-2.5 min-h-[44px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-800 dark:text-surface-200 cursor-pointer"
              >
                <input
                  id="print-toggle-legend"
                  type="checkbox"
                  checked={showLegend}
                  onChange={(e) => setShowLegend(e.target.checked)}
                  className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <Layers className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="font-medium">Active-layer legend</span>
              </label>

              <label
                htmlFor="print-toggle-scale"
                className="flex items-center gap-2.5 min-h-[44px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-800 dark:text-surface-200 cursor-pointer"
              >
                <input
                  id="print-toggle-scale"
                  type="checkbox"
                  checked={showScaleBar}
                  onChange={(e) => setShowScaleBar(e.target.checked)}
                  className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <Ruler className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="font-medium">Geodesic scale bar</span>
              </label>

              <label
                htmlFor="print-toggle-north"
                className="flex items-center gap-2.5 min-h-[44px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-800 dark:text-surface-200 cursor-pointer"
              >
                <input
                  id="print-toggle-north"
                  type="checkbox"
                  checked={showNorthArrow}
                  onChange={(e) => setShowNorthArrow(e.target.checked)}
                  className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <Compass className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="font-medium">North arrow ({Math.round(metrics.bearing)}°)</span>
              </label>

              <label
                htmlFor="print-toggle-coords"
                className="flex items-center gap-2.5 min-h-[44px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-3 py-2 text-xs text-surface-800 dark:text-surface-200 cursor-pointer"
              >
                <input
                  id="print-toggle-coords"
                  type="checkbox"
                  checked={showCoordinateStamp}
                  onChange={(e) => setShowCoordinateStamp(e.target.checked)}
                  className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <MapPin className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="font-medium">EPSG:4326 &amp; Lo19 stamp</span>
              </label>
            </div>
          </fieldset>

          {/* Sheet Summary Strip */}
          <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/80 dark:bg-surface-800/60 p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-surface-800 dark:text-surface-200 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
                {paperSize} {orientation} ({sheetDims.widthMm} x {sheetDims.heightMm} mm)
              </span>
              <span className="font-mono text-[11px] text-surface-600 dark:text-surface-400">
                Branding: {branding.displayName}
              </span>
            </div>
            <div className="text-[11px] font-mono text-surface-600 dark:text-surface-400">
              {coordinatePreview ? (
                <>
                  <div>{coordinatePreview.wgs84Label}</div>
                  <div>{coordinatePreview.lo19Label}</div>
                </>
              ) : (
                <span className="text-state-warning">
                  Viewport centre coordinates are invalid and will not be stamped.
                </span>
              )}
            </div>
            {activeLayers.length === 0 && showLegend && (
              <p className="text-[11px] text-surface-500 pt-1">
                No thematic overlays are currently active — the legend panel will display a basemap-only note.
              </p>
            )}
          </div>

          {/* Partial-degradation warnings */}
          {exportWarnings.length > 0 && (
            <div
              role="status"
              className="rounded-xl border border-state-warning/40 bg-state-warning-bg px-3.5 py-2.5 text-xs text-state-warning space-y-1"
            >
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Exported with fallback notice</span>
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                {exportWarnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Success banner */}
          {exportSuccessFilename && !exportError && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-state-success/40 bg-state-success-bg px-3.5 py-2.5 text-xs text-state-success"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                Downloaded {exportSuccessFilename}
              </span>
            </div>
          )}

          {/* Error + Retry state */}
          {exportError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error-bg px-3.5 py-3 text-xs text-state-error space-y-2"
            >
              <p className="font-semibold">PDF export failed</p>
              <p>{exportError}</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleExportPdf}
                disabled={isExporting}
                className="min-h-[44px] text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Retry Export
              </Button>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={isExporting}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleExportPdf}
            disabled={isExporting}
            className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />
                <span>Composing PDF...</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
                <span>Export PDF</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
