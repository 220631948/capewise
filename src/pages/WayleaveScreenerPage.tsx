/**
 * ============================================================
 * FILE: src/pages/WayleaveScreenerPage.tsx
 * PURPOSE:
 *   Public, guest-compatible route (/wayleave-screener) under AppRouteShell
 *   allowing fibre network operators, civil engineers, and infrastructure
 *   planners to screen Cape Town trench corridors without signing in.
 *   Supports three route input modes (curated Cape Town corridor presets,
 *   pasted WGS84 LineString coordinates validated by validateCorridorLineString,
 *   and deep-link to draw on /app/map?tool=corridor), displays a free teaser
 *   card (geodesic trench length, aggregate homes passed, and fail-closed
 *   per-layer status badges for railway, wetlands, heritage, and electricity
 *   substations), gates itemized conflict markers, nearest distances,
 *   homes-passed-per-km BoQ tables, and analytical PDF/CSV exports behind a
 *   blurred preview panel with a single primary checkout CTA, and presents a
 *   secondary B2B workspace upsell panel (PLAN_CATALOG.team & enterprise).
 *
 * RESPONSIBILITIES:
 *   - Render public-editorial wayleave screener using semantic theme tokens
 *   - Support 3 route input modes: presets, pasted WGS84 LineString, /app/map draw link
 *   - Call screenCorridorWayleave and preserve fail-closed 'unverified' badges
 *   - Gate itemized conflicts, nearest distances, BoQ density table, and PDF/CSV
 *     exports behind a blurred preview panel with a single primary checkout CTA
 *   - Lazy-load CorridorCheckoutAdapterModal (PayFast + CREDIT_PACK_CATALOG)
 *   - Lazy-load corridorWayleaveExportService on unlocked PDF/CSV download
 *   - Render CorridorB2BUpsellPanel (PLAN_CATALOG.team & enterprise -> /pilot)
 *   - Display CORRIDOR_WAYLEAVE_DISCLAIMER and POPIA notice without touching
 *     COCT_COMMERCIAL_CLEARANCE_APPROVED or WD_STAT_01_NO_PI_CLEARED
 *
 * ARCHITECTURE ROLE:
 *   Interactive public commercial acquisition route ('/wayleave-screener')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - WayleaveScreenerPage (exported React component)
 *   - Lazy CorridorCheckoutAdapterModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/components/corridor/CorridorB2BUpsellPanel
 *   - @/services/corridor/corridorWayleaveService
 *   - @/services/corridor/wayleaveScreenerPresets
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input: URL query params (preset, halfWidth, name), preset selection, or
 *          pasted WGS84 coordinates -> screenCorridorWayleave()
 *   Output: Free teaser card, blurred gated BoQ/conflict preview, lazy checkout
 *           adapter modal, unlocked analytical PDF/CSV downloads, and B2B CTA
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation of public /wayleave-screener route.
 *
 * AI AGENT NOTES:
 *   - Never hardcode ZAR prices; read all pricing from DOSSIER_TIERS,
 *     CREDIT_PACK_CATALOG, and PLAN_CATALOG.
 *   - Keep CorridorCheckoutAdapterModal and pdf-lib lazy-loaded.
 *   - Never display an 'unverified' layer as 'clear'.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Link2,
  Link as LinkIcon,
  Loader2,
  Lock,
  MapPin,
  PenTool,
  RefreshCw,
  Route as RouteIcon,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CorridorB2BUpsellPanel } from '@/components/corridor/CorridorB2BUpsellPanel';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  WAYLEAVE_CONFLICT_LAYER_SPECS,
  computeCorridorGeometry,
  screenCorridorWayleave,
  type CorridorLngLat,
  type CorridorWayleaveScreeningResult,
  type WayleaveLayerCheck,
} from '@/services/corridor/corridorWayleaveService';
import {
  CAPE_TOWN_CORRIDOR_PRESETS,
  buildWayleaveScreenerPath,
  buildWayleaveScreenerSearchParams,
  formatCorridorCoordinatesText,
  getCorridorPresetById,
  parsePastedCorridorCoordinates,
  parseWayleaveHalfWidth,
} from '@/services/corridor/wayleaveScreenerPresets';
import { downloadBlob } from '@/utils/blobDownload';

const CorridorCheckoutAdapterModal = lazy(() =>
  import('@/components/corridor/CorridorCheckoutAdapterModal').then((m) => ({
    default: m.CorridorCheckoutAdapterModal,
  })),
);

type CorridorInputMode = 'preset' | 'paste' | 'draw';

const HALF_WIDTH_QUICK_STEPS = [5, 10, 15, 25, 50] as const;

function sanitizeUserErrorMessage(message: string): string {
  return message.replace(/Null-Island guardrail:\s*/i, 'Invalid coordinate: ');
}

function LayerStatusBadge({ status }: { status: WayleaveLayerCheck['status'] | 'pending' }) {
  if (status === 'conflict') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-state-error/30 bg-state-error-bg px-2.5 py-0.5 text-xs font-mono font-bold text-state-error">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Conflict
      </span>
    );
  }
  if (status === 'clear') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-state-success/30 bg-state-success-bg px-2.5 py-0.5 text-xs font-mono font-bold text-state-success">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        Clear
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-border-control bg-canvas px-2.5 py-0.5 text-xs font-mono font-semibold text-fg-secondary">
        Screening…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-state-warning/40 bg-state-warning-bg px-2.5 py-0.5 text-xs font-mono font-bold text-state-warning">
      <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      Unverified
    </span>
  );
}

export const WayleaveScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Corridor Wayleave & Trenching Screener — CapeWise GIS',
    description:
      'Screen Cape Town fibre and civil trenching corridors without signing in: geodesic trench length, homes passed, railway, wetlands, heritage, and substation wayleave conflict badges, plus gated BoQ PDF/CSV dossiers.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialPreset =
    getCorridorPresetById(searchParams.get('preset')) ?? CAPE_TOWN_CORRIDOR_PRESETS[0];
  const initialHalfWidth =
    parseWayleaveHalfWidth(searchParams.get('halfWidth')) ??
    initialPreset.halfWidthMeters ??
    DEFAULT_CORRIDOR_HALF_WIDTH_METERS;
  const initialName = searchParams.get('name')?.trim() || initialPreset.name;

  const [inputMode, setInputMode] = useState<CorridorInputMode>('preset');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [corridorName, setCorridorName] = useState<string>(initialName);
  const [halfWidthMeters, setHalfWidthMeters] = useState<number>(initialHalfWidth);
  const [activeCoordinates, setActiveCoordinates] = useState<readonly CorridorLngLat[]>(
    initialPreset.coordinates,
  );
  const [pastedCoordsText, setPastedCoordsText] = useState<string>(() =>
    formatCorridorCoordinatesText(initialPreset.coordinates),
  );
  const [pasteValidationError, setPasteValidationError] = useState<string | null>(null);

  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);
  const [result, setResult] = useState<CorridorWayleaveScreeningResult | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingCsv, setIsExportingCsv] = useState<boolean>(false);

  const screenRunIdRef = useRef<number>(0);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activePreset = useMemo(
    () => getCorridorPresetById(selectedPresetId) ?? CAPE_TOWN_CORRIDOR_PRESETS[0],
    [selectedPresetId],
  );

  // Instant deterministic geometry preview (even before live CoCT layers respond)
  const previewGeometry = useMemo(() => {
    try {
      return computeCorridorGeometry(activeCoordinates, halfWidthMeters);
    } catch {
      return null;
    }
  }, [activeCoordinates, halfWidthMeters]);

  const runScreening = useCallback(
    async (coords: readonly CorridorLngLat[], halfWidth: number, name: string) => {
      if (typeof fetch !== 'function') {
        setScreeningError(
          'Live City of Cape Town layer screening is unavailable in this environment.',
        );
        return;
      }

      const runId = ++screenRunIdRef.current;
      setIsScreening(true);
      setScreeningError(null);

      try {
        const screened = await screenCorridorWayleave({
          coordinates: coords,
          halfWidthMeters: halfWidth,
          corridorName: name,
        });
        if (screenRunIdRef.current !== runId) return;
        setResult(screened);
      } catch (err) {
        if (screenRunIdRef.current !== runId) return;
        setResult(null);
        const rawMsg =
          err instanceof Error ? err.message : 'Unable to screen corridor wayleave layers.';
        setScreeningError(sanitizeUserErrorMessage(rawMsg));
      } finally {
        if (screenRunIdRef.current === runId) {
          setIsScreening(false);
        }
      }
    },
    [],
  );

  // Screen active corridor automatically on mount and when preset/coordinates/halfWidth change
  useEffect(() => {
    if (typeof window === 'undefined') return;
    void runScreening(activeCoordinates, halfWidthMeters, corridorName);
  }, [activeCoordinates, halfWidthMeters, corridorName, runScreening]);

  // Debounced non-PII URL query sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildWayleaveScreenerSearchParams({
        preset: inputMode === 'preset' ? selectedPresetId : null,
        halfWidth: halfWidthMeters,
        name: inputMode === 'preset' && corridorName === activePreset.name ? null : corridorName,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true },
      );
    }, 1200);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [inputMode, selectedPresetId, halfWidthMeters, corridorName, activePreset.name, setSearchParams]);

  const handleSelectPreset = (presetId: string) => {
    const preset = getCorridorPresetById(presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setCorridorName(preset.name);
    setHalfWidthMeters(preset.halfWidthMeters);
    setActiveCoordinates(preset.coordinates);
    setPastedCoordsText(formatCorridorCoordinatesText(preset.coordinates));
    setPasteValidationError(null);
    setIsUnlocked(false);
  };

  const handleApplyPastedCoordinates = (e: React.SyntheticEvent) => {
    e.preventDefault();
    try {
      const validated = parsePastedCorridorCoordinates(pastedCoordsText);
      setPasteValidationError(null);
      setActiveCoordinates(validated);
      setIsUnlocked(false);
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Invalid WGS84 LineString coordinates.';
      setPasteValidationError(sanitizeUserErrorMessage(rawMsg));
    }
  };

  const handleCopyShareableLink = async () => {
    const sharePath = buildWayleaveScreenerPath({
      preset: inputMode === 'preset' ? selectedPresetId : null,
      halfWidth: halfWidthMeters,
      name: corridorName,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard access unavailable.');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Shareable Link Copied',
        description: 'Copied your /wayleave-screener scenario link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this corridor.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadCsv = async () => {
    if (!result || !isUnlocked) return;
    setIsExportingCsv(true);
    try {
      const { buildCorridorBoqCsv, formatWayleaveExportFilename } = await import(
        '@/services/corridor/corridorWayleaveExportService'
      );
      const csv = buildCorridorBoqCsv(result);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      downloadBlob(blob, formatWayleaveExportFilename(result.corridorName, 'csv'));
    } catch {
      toast({
        title: 'CSV Export Failed',
        description: 'Unable to generate the BoQ CSV export. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingCsv(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!result || !isUnlocked) return;
    setIsExportingPdf(true);
    try {
      const { buildCorridorAnalyticalPdf, formatWayleaveExportFilename } = await import(
        '@/services/corridor/corridorWayleaveExportService'
      );
      const pdfBytes = await buildCorridorAnalyticalPdf(result);
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      downloadBlob(blob, formatWayleaveExportFilename(result.corridorName, 'pdf'));
    } catch {
      toast({
        title: 'PDF Export Failed',
        description: 'Unable to generate the analytical PDF dossier. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();
  const displayLengthMeters =
    result?.geometry.trenchLengthMeters ?? previewGeometry?.trenchLengthMeters ?? 0;
  const displayLengthKm =
    result?.geometry.trenchLengthKm ?? previewGeometry?.trenchLengthKm ?? 0;
  const displayHalfWidth =
    result?.geometry.halfWidthMeters ?? previewGeometry?.halfWidthMeters ?? halfWidthMeters;

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Corridor Wayleave Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            <RouteIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Fibre &amp; Civil Trenching Pre-Wayleave Desk Check
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town Corridor Wayleave &amp; Trenching Screener
          </h1>
          <p className="text-base text-fg-secondary max-w-3xl leading-relaxed">
            Screen a proposed Cape Town trench alignment against live City of Cape Town Open Data
            layers without signing in. Get an instant free teaser of geodesic trench length,
            aggregate homes passed, and fail-closed wayleave conflict badges — then unlock itemized
            conflict markers, nearest distances, homes-passed-per-km BoQ tables, and analytical
            PDF &amp; CSV exports.
          </p>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Three Route Input Modes & Buffer Parameters */}
          <div className="lg:col-span-5 space-y-6">
            <section
              aria-labelledby="wayleave-route-input-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-5"
            >
              <div className="space-y-1">
                <h2
                  id="wayleave-route-input-heading"
                  className="text-base font-bold text-fg-primary"
                >
                  1. Corridor Route Input
                </h2>
                <p className="text-xs text-fg-secondary">
                  Select a curated Cape Town corridor, paste WGS84 LineString coordinates, or draw
                  directly on the interactive map.
                </p>
              </div>

              {/* Input Mode Switcher */}
              <div
                role="group"
                aria-label="Corridor route input mode"
                className="grid grid-cols-3 gap-2"
              >
                <button
                  type="button"
                  aria-pressed={inputMode === 'preset'}
                  onClick={() => setInputMode('preset')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    inputMode === 'preset'
                      ? 'border-primary-500 bg-primary-fill text-fg-on-primary shadow-sm'
                      : 'border-border-control bg-canvas text-fg-primary hover:border-primary-500'
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Presets</span>
                </button>
                <button
                  type="button"
                  aria-pressed={inputMode === 'paste'}
                  onClick={() => setInputMode('paste')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    inputMode === 'paste'
                      ? 'border-primary-500 bg-primary-fill text-fg-on-primary shadow-sm'
                      : 'border-border-control bg-canvas text-fg-primary hover:border-primary-500'
                  }`}
                >
                  <ClipboardPaste className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Paste WGS84</span>
                </button>
                <button
                  type="button"
                  aria-pressed={inputMode === 'draw'}
                  onClick={() => setInputMode('draw')}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    inputMode === 'draw'
                      ? 'border-primary-500 bg-primary-fill text-fg-on-primary shadow-sm'
                      : 'border-border-control bg-canvas text-fg-primary hover:border-primary-500'
                  }`}
                >
                  <PenTool className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Draw on Map</span>
                </button>
              </div>

              {/* Mode 1: Curated Cape Town Corridor Presets */}
              {inputMode === 'preset' && (
                <div className="space-y-2.5" data-testid="wayleave-mode-preset">
                  {CAPE_TOWN_CORRIDOR_PRESETS.map((preset) => {
                    const isSelected = selectedPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`w-full min-h-[44px] text-left rounded-xl border p-3.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isSelected
                            ? 'border-primary-500 bg-primary-500/10'
                            : 'border-border-control bg-canvas hover:border-primary-500/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-fg-primary">{preset.name}</span>
                          <span className="font-mono text-[11px] text-fg-secondary shrink-0">
                            ±{preset.halfWidthMeters}m
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary mt-1 leading-relaxed">
                          {preset.summary}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Mode 2: Pasted WGS84 LineString Coordinates */}
              {inputMode === 'paste' && (
                <form
                  onSubmit={handleApplyPastedCoordinates}
                  data-testid="wayleave-mode-paste"
                  className="space-y-3"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="wayleave-corridor-name"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      Corridor Name
                    </label>
                    <input
                      id="wayleave-corridor-name"
                      type="text"
                      value={corridorName}
                      onChange={(e) => setCorridorName(e.target.value)}
                      placeholder="e.g. Bellville Voortrekker Rd Backbone"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="wayleave-coords-textarea"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      WGS84 LineString Coordinates (EPSG:4326 [lng, lat])
                    </label>
                    <textarea
                      id="wayleave-coords-textarea"
                      rows={5}
                      value={pastedCoordsText}
                      onChange={(e) => {
                        setPastedCoordsText(e.target.value);
                        if (pasteValidationError) setPasteValidationError(null);
                      }}
                      placeholder={'[[18.4648, -33.9806], [18.4701, -33.9608]]\nor one "lng, lat" pair per line'}
                      className="w-full rounded-xl border border-border-control bg-canvas p-3 font-mono text-xs text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                    <p className="text-[11px] text-fg-secondary">
                      Accepts JSON coordinate arrays, GeoJSON LineStrings, or newline-separated{' '}
                      <span className="font-mono">lng, lat</span> pairs. Validated strictly in
                      EPSG:4326.
                    </p>
                  </div>

                  {pasteValidationError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-state-error/30 bg-state-error-bg p-3 text-xs text-state-error flex items-start gap-2"
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{pasteValidationError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <RouteIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Validate &amp; Screen Pasted Route</span>
                  </button>
                </form>
              )}

              {/* Mode 3: Deep-Link to Draw a Route on /app/map */}
              {inputMode === 'draw' && (
                <div
                  data-testid="wayleave-mode-draw"
                  className="rounded-xl border border-border-default bg-canvas p-4 space-y-3"
                >
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Need to sketch a custom trench alignment over live City of Cape Town cadastral
                    parcels, road reserves, and aerial imagery? Open the guest-accessible 2D GIS map
                    with the Corridor Wayleave drawer pre-activated.
                  </p>
                  <Link
                    to="/app/map?tool=corridor"
                    data-testid="wayleave-draw-map-link"
                    className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <PenTool className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Open Interactive Map to Draw Route</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              )}

              {/* Corridor Half-Width Control */}
              <div className="pt-3 border-t border-border-subtle space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="wayleave-half-width-input"
                    className="text-xs font-semibold text-fg-secondary"
                  >
                    Corridor Half-Width Buffer (m)
                  </label>
                  <span className="font-mono text-xs font-bold text-fg-primary">
                    ±{halfWidthMeters} m
                  </span>
                </div>
                <input
                  id="wayleave-half-width-input"
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  value={halfWidthMeters}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next) && next >= 1 && next <= 500) {
                      setHalfWidthMeters(Math.round(next));
                    }
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                <div className="flex flex-wrap gap-2">
                  {HALF_WIDTH_QUICK_STEPS.map((meters) => (
                    <button
                      key={meters}
                      type="button"
                      onClick={() => setHalfWidthMeters(meters)}
                      className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        halfWidthMeters === meters
                          ? 'border-primary-500 bg-primary-500/15 text-primary-600 dark:text-primary-400'
                          : 'border-border-control bg-canvas text-fg-secondary hover:text-fg-primary'
                      }`}
                    >
                      ±{meters}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Actions: Re-screen & Shareable Link */}
              <div className="pt-3 border-t border-border-subtle flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isScreening}
                  onClick={() =>
                    void runScreening(activeCoordinates, halfWidthMeters, corridorName)
                  }
                  className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 shrink-0 ${isScreening ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isScreening ? 'Screening…' : 'Re-Screen Corridor'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyShareableLink()}
                  className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Copy Link</span>
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Free Teaser Card + Gated Blurred Preview Panel */}
          <div className="lg:col-span-7 space-y-6">
            {/* Free Teaser Card */}
            <section
              aria-labelledby="wayleave-teaser-heading"
              data-testid="wayleave-free-teaser-card"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Free Pre-Wayleave Teaser · Live CoCT Open Data
                  </p>
                  <h2
                    id="wayleave-teaser-heading"
                    className="text-lg sm:text-xl font-bold text-fg-primary"
                  >
                    {result?.corridorName ?? corridorName}
                  </h2>
                </div>
                {isScreening && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 rounded-full border border-border-control bg-canvas px-3 py-1 text-xs font-mono text-fg-secondary"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" aria-hidden="true" />
                    Screening…
                  </span>
                )}
              </div>

              {screeningError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-3.5 flex items-start gap-2.5 text-xs text-fg-primary"
                >
                  <AlertTriangle
                    className="h-4 w-4 text-state-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{screeningError}</span>
                </div>
              )}

              {/* Teaser Headline Metrics: Geodesic Trench Length & Aggregate Homes Passed */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-1">
                  <p className="text-xs font-mono uppercase text-fg-secondary">
                    Geodesic Trench Length
                  </p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-fg-primary">
                    {Math.round(displayLengthMeters).toLocaleString('en-ZA')} m
                  </p>
                  <p className="text-xs font-mono text-fg-secondary">
                    {displayLengthKm.toFixed(2)} km · ±{displayHalfWidth}m reserve
                  </p>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-1">
                  <p className="text-xs font-mono uppercase text-fg-secondary">
                    Aggregate Homes Passed
                  </p>
                  {result ? (
                    result.homesPassedStatus === 'verified' && result.homesPassedCount !== null ? (
                      <>
                        <p className="text-2xl font-bold font-mono tabular-nums text-fg-primary">
                          {result.homesPassedCount.toLocaleString('en-ZA')}
                        </p>
                        <p className="text-xs text-fg-secondary">
                          Verified CoCT address points in corridor buffer
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="pt-0.5">
                          <LayerStatusBadge status="unverified" />
                        </div>
                        <p className="text-xs text-fg-secondary">
                          {result.homesPassedError || 'CoCT address layer unavailable'}
                        </p>
                      </>
                    )
                  ) : (
                    <>
                      <p className="text-lg font-bold font-mono text-fg-secondary">
                        {isScreening ? 'Calculating…' : 'Pending screen'}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        CoCT Open Data address points layer
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Per-Layer Status Badges (Railway, Wetlands, Heritage, Electricity Substations) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Per-Layer Wayleave Conflict Status
                  </h3>
                  <span className="text-[11px] font-mono text-fg-secondary">
                    Fail-closed verification
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {WAYLEAVE_CONFLICT_LAYER_SPECS.map((spec) => {
                    const checked = result?.conflicts.find((c) => c.key === spec.key) ?? null;
                    const badgeStatus = checked
                      ? checked.status
                      : isScreening
                        ? 'pending'
                        : 'unverified';
                    return (
                      <div
                        key={spec.key}
                        data-testid={`teaser-layer-${spec.key}`}
                        className="rounded-xl border border-border-subtle bg-canvas px-3.5 py-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-fg-primary truncate">
                            {spec.label}
                          </div>
                          <div className="text-[11px] text-fg-secondary truncate">
                            {checked?.status === 'unverified'
                              ? 'Layer unavailable (fail-closed)'
                              : spec.datasetName}
                          </div>
                        </div>
                        <LayerStatusBadge status={badgeStatus} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Gated Analytical Preview Panel (Blurred until Unlocked) */}
            <section
              aria-labelledby="wayleave-gated-heading"
              data-testid="wayleave-gated-preview"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
                    {isUnlocked
                      ? 'Unlocked Analytical Dossier & BoQ'
                      : `Gated Engineering Deliverable · ${tier2Spec.shortLabel}`}
                  </p>
                  <h2
                    id="wayleave-gated-heading"
                    className="text-lg font-bold text-fg-primary"
                  >
                    Itemized Conflicts, Nearest Distances, BoQ Table &amp; Exports
                  </h2>
                </div>
                {isUnlocked && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-state-success/30 bg-state-success-bg px-2.5 py-0.5 text-xs font-mono font-bold text-state-success">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Unlocked
                  </span>
                )}
              </div>

              {!isUnlocked ? (
                <div className="relative rounded-xl border border-border-default bg-canvas overflow-hidden">
                  {/* Blurred Representative Preview Content (never leaks live conflict coordinates/distances) */}
                  <div
                    aria-hidden="true"
                    className="p-4 space-y-4 blur-sm select-none pointer-events-none opacity-65"
                  >
                    <div className="grid grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-lg border border-border-subtle bg-elevated p-3">
                        <div className="text-fg-secondary">Homes / km (BoQ)</div>
                        <div className="font-mono text-base font-bold text-fg-primary mt-1">
                          — / km
                        </div>
                      </div>
                      <div className="rounded-lg border border-border-subtle bg-elevated p-3">
                        <div className="text-fg-secondary">Road Segments</div>
                        <div className="font-mono text-base font-bold text-fg-primary mt-1">
                          — segments
                        </div>
                      </div>
                      <div className="rounded-lg border border-border-subtle bg-elevated p-3">
                        <div className="text-fg-secondary">Nearest Conflict</div>
                        <div className="font-mono text-base font-bold text-fg-primary mt-1">
                          — m
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="font-mono uppercase text-fg-secondary">
                        Itemized Conflict Marker List &amp; Nearest Distances
                      </div>
                      {WAYLEAVE_CONFLICT_LAYER_SPECS.map((spec) => (
                        <div
                          key={spec.key}
                          className="flex items-center justify-between rounded-lg border border-border-subtle bg-elevated px-3 py-2"
                        >
                          <span className="font-medium text-fg-primary">{spec.label}</span>
                          <span className="font-mono text-fg-secondary">
                            Itemized markers · Nearest — m
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-2">
                      <div className="flex-1 rounded-lg border border-border-control bg-elevated px-3 py-2 text-center text-xs font-semibold text-fg-primary">
                        Analytical PDF Dossier
                      </div>
                      <div className="flex-1 rounded-lg border border-border-control bg-elevated px-3 py-2 text-center text-xs font-semibold text-fg-primary">
                        BoQ &amp; Conflicts CSV
                      </div>
                    </div>
                  </div>

                  {/* Centered Lock Overlay with Single Primary Checkout CTA */}
                  <div className="absolute inset-0 flex items-center justify-center p-4 bg-canvas/75 backdrop-blur-[2px]">
                    <div className="max-w-md w-full rounded-2xl border border-border-default bg-elevated p-5 shadow-lg text-center space-y-3">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-primary-500/15 text-primary-600 dark:text-primary-400">
                        <Lock className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <h3 className="text-base font-bold text-fg-primary">
                        Unlock Full Corridor BoQ &amp; Conflict Register
                      </h3>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        Reveal itemized conflict markers, exact nearest distances per layer,
                        homes-passed-per-km BoQ metrics, and downloadable analytical PDF &amp; CSV
                        reports (or save with prepaid credit packs).
                      </p>
                      <button
                        type="button"
                        data-testid="wayleave-primary-checkout-cta"
                        onClick={() => setIsCheckoutOpen(true)}
                        className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-3 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <span>Unlock Corridor Dossier ({tier2Spec.shortLabel})</span>
                        <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4" data-testid="wayleave-unlocked-content">
                  {/* BoQ Density Table */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                      <p className="text-xs font-mono uppercase text-fg-secondary">
                        Homes Passed / km
                      </p>
                      <p className="text-xl font-bold font-mono text-fg-primary">
                        {result?.homesPassedStatus === 'verified' &&
                        result.homesPassedPerKm !== null
                          ? `${result.homesPassedPerKm.toFixed(1)} / km`
                          : 'Unverified'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                      <p className="text-xs font-mono uppercase text-fg-secondary">
                        Road Segments
                      </p>
                      <p className="text-xl font-bold font-mono text-fg-primary">
                        {result?.roadStatus === 'verified' && result.roadSegmentCount !== null
                          ? result.roadSegmentCount.toLocaleString('en-ZA')
                          : 'Unverified'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                      <p className="text-xs font-mono uppercase text-fg-secondary">
                        Itemized Markers
                      </p>
                      <p className="text-xl font-bold font-mono text-fg-primary">
                        {result?.conflictMarkers.length ?? 0}
                      </p>
                    </div>
                  </div>

                  {/* Per-Layer Nearest Distances */}
                  {result && (
                    <div className="rounded-xl border border-border-subtle bg-canvas divide-y divide-border-subtle">
                      {result.conflicts.map((layer) => (
                        <div
                          key={layer.key}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-fg-primary">{layer.label}</div>
                            <div className="text-[11px] text-fg-secondary">
                              {layer.status === 'unverified'
                                ? layer.errorReason || 'Upstream layer unavailable'
                                : layer.nearestDistanceMeters !== null
                                  ? `Nearest distance: ${layer.nearestDistanceMeters} m · ${layer.overlapCount} overlap(s)`
                                  : 'No features detected within corridor bounding box'}
                            </div>
                          </div>
                          <LayerStatusBadge status={layer.status} />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Itemized Conflict Marker List */}
                  {result && result.conflictMarkers.length > 0 && (
                    <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-2">
                      <h3 className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                        Itemized Conflict Markers
                      </h3>
                      <ul className="space-y-1.5 text-xs">
                        {result.conflictMarkers.map((marker, idx) => (
                          <li
                            key={`${marker.layerKey}-${marker.label}-${idx}`}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="text-fg-primary truncate">
                              <strong>[{marker.layerLabel}]</strong> {marker.label}
                            </span>
                            <span className="font-mono text-fg-secondary shrink-0">
                              {marker.distanceMeters} m
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Unlocked Analytical PDF & BoQ CSV Export Buttons */}
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={!result || isExportingPdf}
                      onClick={() => void handleDownloadPdf()}
                      data-testid="wayleave-export-pdf-btn"
                      className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs sm:text-sm font-bold text-fg-on-primary transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isExportingPdf ? 'Generating PDF…' : 'Download Analytical PDF'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!result || isExportingCsv}
                      onClick={() => void handleDownloadCsv()}
                      data-testid="wayleave-export-csv-btn"
                      className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs sm:text-sm font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{isExportingCsv ? 'Generating CSV…' : 'Download BoQ CSV'}</span>
                      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Secondary B2B Upsell Panel (PLAN_CATALOG.team & PLAN_CATALOG.enterprise -> /pilot) */}
        <CorridorB2BUpsellPanel
          source="wayleave_screener"
          corridorName={result?.corridorName ?? corridorName}
        />

        {/* Advisory Disclaimer & Data Attribution */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary space-y-2.5">
          <p className="text-fg-primary font-semibold">Advisory Wayleave Screening Notice</p>
          <p>{CORRIDOR_WAYLEAVE_DISCLAIMER}</p>
          <p>{popiaNotice}</p>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border-subtle">
            <span>
              Data attribution: City of Cape Town Open Data Portal (Address Points, Road
              Centerlines, Railway Network, Wetlands, Heritage, and Electricity Substations). Paid
              exports contain derived analytical summaries only — raw CoCT vector geometries are
              never redistributed.
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to="/app/map?tool=corridor"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Interactive Map
              </Link>
              <Link
                to="/sources"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Data Catalog
              </Link>
              <Link
                to="/terms"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Terms of Use
              </Link>
            </div>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CorridorCheckoutAdapterModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            result={result}
            suburbHint={activePreset.suburb}
            user={user}
            onComplete={() => {
              setIsUnlocked(true);
              setIsCheckoutOpen(false);
              toast({
                title: 'Corridor Dossier Unlocked',
                description:
                  'Itemized conflict markers, nearest distances, BoQ metrics, and PDF/CSV exports are now available.',
                variant: 'default',
              });
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
