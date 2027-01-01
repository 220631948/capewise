/**
 * ============================================================
 * FILE: src/pages/WayleaveScreenerPage.tsx
 * PURPOSE:
 *   Public route (/wayleave-screener) under AppRouteShell allowing fibre
 *   operators, civil contractors, and infrastructure planners in Cape Town to
 *   run an instant pre-trenching corridor wayleave screen without signing in.
 *   Displays a free aggregate route summary (trench length, homes passed, and
 *   four fail-closed conflict layer badges), gates itemized conflict markers,
 *   nearest distances, homes-passed-per-km BoQ tables, and analytical PDF/CSV
 *   exports behind a blurred preview + lazy-loaded checkout modal, and presents
 *   a B2B Team & Enterprise workspace CTA routing to /pilot.
 *
 * RESPONSIBILITIES:
 *   - Support three route input modes: curated Cape Town corridor presets,
 *     pasted WGS84 LineString coordinates validated by validateCorridorLineString,
 *     and a deep-link to draw a corridor on /app/map?tool=corridor
 *   - Reject invalid coordinates or Null Island [0, 0] with a clear validation
 *     error before calling any upstream GIS endpoint
 *   - Call screenCorridorWayleave against registered CoCT ODP/AGOL layers
 *   - Render a free teaser card with geodesic trench length, aggregate homes
 *     passed, and fail-closed per-layer status badges (railway, wetlands,
 *     heritage, electricity substations — never displaying unverified as clear)
 *   - Gate itemized conflict markers, nearest distances, homes-passed-per-km
 *     BoQ breakdown, and analytical PDF/CSV exports behind a blurred preview
 *     panel with a single primary checkout CTA opening lazy-loaded
 *     CorridorDossierCheckoutModal
 *   - Render secondary CorridorB2bUpsellCard reading PLAN_CATALOG.team and
 *     PLAN_CATALOG.enterprise from planCatalog.ts and routing to /pilot
 *   - Display CORRIDOR_WAYLEAVE_DISCLAIMER prominently on the page
 *
 * ARCHITECTURE ROLE:
 *   Public B2B acquisition & self-serve analytical dossier route
 *   ('/wayleave-screener') under guest-compatible AppRouteShell.
 *
 * KEY ELEMENTS:
 *   - WayleaveScreenerPage (exported React component)
 *   - Lazy CorridorDossierCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/corridor/CorridorB2bUpsellCard
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/services/corridor/corridorWayleaveService (screenCorridorWayleave, CORRIDOR_WAYLEAVE_DISCLAIMER, types)
 *   - @/services/corridor/corridorWayleaveExport (presets, coordinate parser, CSV/PDF exporters, URL helpers)
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input: Preset selection, pasted WGS84 coordinates, half-width meters, URL query params
 *   Output: Free aggregate corridor summary, blurred/unlocked conflict & BoQ tables,
 *           lazy checkout modal, analytical PDF & BoQ CSV downloads, /pilot B2B CTA
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation of public /wayleave-screener route.
 *
 * AI AGENT NOTES:
 *   - Keep CorridorDossierCheckoutModal lazy-loaded and pdf-lib dynamically imported.
 *   - Never hardcode ZAR prices; read all pricing from planCatalog.ts / DOSSIER_TIERS.
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED and WD_STAT_01_NO_PI_CLEARED false.
 *   - Preserve fail-closed 'unverified' badges and display CORRIDOR_WAYLEAVE_DISCLAIMER.
 *   - Use semantic theme tokens only (bg-canvas, bg-elevated, bg-muted, text-fg-*,
 *     border-border-*, bg-primary-fill, state-*); h1 uses font-display (no font-extrabold).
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
  Loader2,
  Lock,
  Map as MapIcon,
  PenTool,
  Play,
  Route as RouteIcon,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { CorridorB2bUpsellCard } from '@/components/corridor/CorridorB2bUpsellCard';
import type { CorridorDossierEntitlement } from '@/components/commercial/CorridorDossierCheckoutModal';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  screenCorridorWayleave,
  type CorridorLngLat,
  type CorridorWayleaveScreeningResult,
  type WayleaveLayerCheck,
} from '@/services/corridor/corridorWayleaveService';
import {
  WAYLEAVE_CORRIDOR_PRESETS,
  buildCorridorBoqCsv,
  buildWayleaveScreenerSearchParams,
  formatCorridorCoordinatesText,
  generateCorridorAnalyticalPdf,
  parseCorridorCoordinatesInput,
  parseWayleaveHalfWidth,
  parseWayleavePresetId,
} from '@/services/corridor/corridorWayleaveExport';
import { downloadBlob } from '@/utils/blobDownload';

const CorridorDossierCheckoutModal = lazy(() =>
  import('@/components/commercial/CorridorDossierCheckoutModal').then((m) => ({
    default: m.CorridorDossierCheckoutModal,
  })),
);

type InputMode = 'preset' | 'paste' | 'map';

const HALF_WIDTH_OPTIONS = [5, 10, 15, 25, 50] as const;

function LayerStatusBadge({ layer }: { layer: WayleaveLayerCheck }) {
  if (layer.status === 'conflict') {
    return (
      <span
        data-testid={`wayleave-layer-badge-${layer.key}`}
        className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2.5 py-1 text-xs font-semibold text-state-error"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Conflict ({layer.overlapCount})
      </span>
    );
  }
  if (layer.status === 'unverified') {
    return (
      <span
        data-testid={`wayleave-layer-badge-${layer.key}`}
        className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2.5 py-1 text-xs font-semibold text-state-warning"
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Unverified
      </span>
    );
  }
  return (
    <span
      data-testid={`wayleave-layer-badge-${layer.key}`}
      className="inline-flex items-center gap-1 rounded-md border border-state-success/30 bg-state-success/10 px-2.5 py-1 text-xs font-semibold text-state-success"
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Clear
    </span>
  );
}

export const WayleaveScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Corridor Wayleave & Fibre Trench Screener — CapeWise GIS',
    description:
      'Screen Cape Town fibre and civil trenching corridors for geodesic trench length, homes passed, and railway, wetlands, heritage, and electricity substation wayleave conflicts.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [searchParams, setSearchParams] = useSearchParams();

  const initialPresetId =
    parseWayleavePresetId(searchParams.get('preset')) ?? WAYLEAVE_CORRIDOR_PRESETS[0].id;
  const initialPreset =
    WAYLEAVE_CORRIDOR_PRESETS.find((p) => p.id === initialPresetId) ??
    WAYLEAVE_CORRIDOR_PRESETS[0];
  const initialHalfWidth = parseWayleaveHalfWidth(searchParams.get('width'));

  const [inputMode, setInputMode] = useState<InputMode>('preset');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [customCorridorName, setCustomCorridorName] = useState<string>(
    'Custom Cape Town Fibre Route',
  );
  const [pastedCoordinates, setPastedCoordinates] = useState<string>(() =>
    formatCorridorCoordinatesText(initialPreset.coordinates),
  );
  const [halfWidthMeters, setHalfWidthMeters] = useState<number>(
    searchParams.get('width') ? initialHalfWidth : initialPreset.halfWidthMeters,
  );

  const [validationError, setValidationError] = useState<string | null>(null);
  const [screeningError, setScreeningError] = useState<string | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [result, setResult] = useState<CorridorWayleaveScreeningResult | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [entitlement, setEntitlement] = useState<CorridorDossierEntitlement | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const runIdRef = useRef<number>(0);

  const activePreset = useMemo(
    () =>
      WAYLEAVE_CORRIDOR_PRESETS.find((preset) => preset.id === selectedPresetId) ??
      WAYLEAVE_CORRIDOR_PRESETS[0],
    [selectedPresetId],
  );

  const singleDossierTier = DOSSIER_TIERS.TIER_1_FACTUAL;

  // Sync non-PII preset & half-width params to URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nextParams = buildWayleaveScreenerSearchParams({
      presetId: inputMode === 'preset' ? selectedPresetId : null,
      halfWidthMeters,
    });
    setSearchParams(
      (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
      { replace: true },
    );
  }, [inputMode, selectedPresetId, halfWidthMeters, setSearchParams]);

  // Hydrate return-URL entitlement params after PayFast redirect
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const token = searchParams.get('token');
    const sealId = searchParams.get('sealId');
    const shortCode = searchParams.get('shortCode');
    if (token && sealId && shortCode) {
      setEntitlement({
        sealId,
        shortCode,
        entitlementToken: token,
        buyerEmail: user?.email?.trim() ?? '',
        verifiedAt: new Date().toISOString(),
      });
    }
  }, [searchParams, user?.email]);

  const executeScreen = useCallback(
    async (
      coords: readonly CorridorLngLat[],
      widthMeters: number,
      corridorName: string,
    ) => {
      const runId = ++runIdRef.current;
      setValidationError(null);
      setScreeningError(null);
      setExportError(null);
      setIsScreening(true);

      try {
        const screened = await screenCorridorWayleave({
          coordinates: coords,
          halfWidthMeters: widthMeters,
          corridorName,
        });
        if (runIdRef.current !== runId) return;
        setResult(screened);
      } catch (err) {
        if (runIdRef.current !== runId) return;
        setResult(null);
        setScreeningError(
          err instanceof Error ? err.message : 'Unable to complete corridor wayleave screening.',
        );
      } finally {
        if (runIdRef.current === runId) {
          setIsScreening(false);
        }
      }
    },
    [],
  );

  const handleRunScreen = useCallback(
    (event?: React.SubmitEvent<HTMLFormElement>) => {
      event?.preventDefault();
      setValidationError(null);
      setScreeningError(null);

      if (inputMode === 'preset') {
        void executeScreen(activePreset.coordinates, halfWidthMeters, activePreset.name);
        return;
      }

      if (inputMode === 'paste') {
        let validatedCoords: [number, number][];
        try {
          validatedCoords = parseCorridorCoordinatesInput(pastedCoordinates);
        } catch (err) {
          setValidationError(
            err instanceof Error
              ? err.message
              : 'Invalid WGS84 LineString coordinates.',
          );
          return;
        }
        void executeScreen(
          validatedCoords,
          halfWidthMeters,
          customCorridorName.trim() || 'Custom Cape Town Corridor',
        );
      }
    },
    [
      inputMode,
      activePreset,
      halfWidthMeters,
      pastedCoordinates,
      customCorridorName,
      executeScreen,
    ],
  );

  const handleDownloadUnlockedPdf = useCallback(async () => {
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
  }, [result, entitlement]);

  const handleDownloadUnlockedCsv = useCallback(() => {
    if (!result || !entitlement) return;
    setExportError(null);
    try {
      const csv = buildCorridorBoqCsv(result, { sealShortCode: entitlement.shortCode });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      downloadBlob(blob, `capewise-wayleave-boq-${entitlement.shortCode.toLowerCase()}.csv`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export BoQ CSV.');
    }
  }, [result, entitlement]);

  const flaggedLayerCount = result
    ? result.conflicts.filter((layer) => layer.status === 'conflict').length
    : 0;
  const unverifiedLayerCount = result
    ? result.conflicts.filter((layer) => layer.status === 'unverified').length
    : 0;
  const isUnlocked = Boolean(entitlement);

  return (
    <div className="min-h-screen bg-canvas text-fg-primary">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
        {/* Hero Header */}
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-border-default bg-elevated px-3 py-1 text-xs font-semibold text-primary-600 dark:text-primary-400">
            <RouteIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Public Corridor Wayleave &amp; Fibre Trench Screener</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary min-w-0 whitespace-normal break-words">
            Cape Town Corridor Wayleave &amp; Homes-Passed Screener
          </h1>
          <p className="max-w-3xl text-sm sm:text-base text-fg-secondary leading-relaxed">
            Run an instant pre-trenching corridor check without signing in. Measure geodesic trench
            length, estimate homes passed, and screen against City of Cape Town railway, wetlands,
            heritage, and electricity substation open datasets.
          </p>
        </header>

        {/* Main 2-Column Screener Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Corridor Input Form */}
          <section
            aria-labelledby="wayleave-input-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 space-y-5"
          >
            <div className="space-y-1">
              <h2 id="wayleave-input-heading" className="text-base font-bold text-fg-primary">
                1. Choose Corridor Alignment
              </h2>
              <p className="text-xs text-fg-secondary">
                Select a Cape Town preset, paste WGS84 LineString coordinates, or draw interactively
                on the map.
              </p>
            </div>

            {/* 3 Input Mode Tabs */}
            <div
              role="tablist"
              aria-label="Corridor route input mode"
              className="grid grid-cols-3 gap-1.5 rounded-xl border border-border-default bg-canvas p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === 'preset'}
                data-testid="wayleave-mode-preset"
                onClick={() => {
                  setInputMode('preset');
                  setValidationError(null);
                }}
                className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  inputMode === 'preset'
                    ? 'bg-primary-fill text-fg-on-primary'
                    : 'text-fg-secondary hover:text-fg-primary hover:bg-muted'
                }`}
              >
                Presets
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === 'paste'}
                data-testid="wayleave-mode-paste"
                onClick={() => {
                  setInputMode('paste');
                  setValidationError(null);
                }}
                className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  inputMode === 'paste'
                    ? 'bg-primary-fill text-fg-on-primary'
                    : 'text-fg-secondary hover:text-fg-primary hover:bg-muted'
                }`}
              >
                Paste WGS84
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === 'map'}
                data-testid="wayleave-mode-map"
                onClick={() => {
                  setInputMode('map');
                  setValidationError(null);
                }}
                className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  inputMode === 'map'
                    ? 'bg-primary-fill text-fg-on-primary'
                    : 'text-fg-secondary hover:text-fg-primary hover:bg-muted'
                }`}
              >
                Draw on Map
              </button>
            </div>

            {inputMode === 'map' ? (
              <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <MapIcon className="h-5 w-5 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-fg-primary">
                      Sketch a live trench polyline on CapeWise Map
                    </p>
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      Open the guest-compatible interactive map with the Corridor Wayleave Screener
                      panel active to trace street alignments directly over Cape Town cadastre and
                      satellite imagery.
                    </p>
                  </div>
                </div>
                <Link
                  to="/app/map?tool=corridor"
                  data-testid="wayleave-draw-on-map-link"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <PenTool className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Draw Route on /app/map</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <form onSubmit={handleRunScreen} noValidate className="space-y-4">
                {inputMode === 'preset' ? (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-fg-primary">
                      Curated Cape Town Corridor Presets
                    </p>
                    <div className="space-y-2">
                      {WAYLEAVE_CORRIDOR_PRESETS.map((preset) => {
                        const isSelected = preset.id === selectedPresetId;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            data-testid={`wayleave-preset-${preset.id}`}
                            aria-pressed={isSelected}
                            onClick={() => {
                              setSelectedPresetId(preset.id);
                              setHalfWidthMeters(preset.halfWidthMeters);
                              setPastedCoordinates(formatCorridorCoordinatesText(preset.coordinates));
                              setValidationError(null);
                            }}
                            className={`w-full min-h-[44px] rounded-xl border p-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                              isSelected
                                ? 'border-primary-500 bg-primary-500/10'
                                : 'border-border-control bg-canvas hover:bg-muted'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-fg-primary">
                                {preset.name}
                              </span>
                              <span className="shrink-0 rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">
                                ±{preset.halfWidthMeters}m
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-fg-secondary leading-snug">
                              {preset.summary}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="wayleave-corridor-name"
                        className="block text-xs font-semibold text-fg-primary"
                      >
                        Corridor label
                      </label>
                      <input
                        id="wayleave-corridor-name"
                        type="text"
                        value={customCorridorName}
                        onChange={(e) => setCustomCorridorName(e.target.value)}
                        placeholder="e.g. Montague Gardens — Koeberg Rd Duct"
                        className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="wayleave-coordinates-input"
                        className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary"
                      >
                        <ClipboardPaste className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
                        <span>WGS84 LineString Coordinates ([longitude, latitude])</span>
                      </label>
                      <textarea
                        id="wayleave-coordinates-input"
                        data-testid="wayleave-coordinates-input"
                        rows={5}
                        value={pastedCoordinates}
                        onChange={(e) => {
                          setPastedCoordinates(e.target.value);
                          if (validationError) setValidationError(null);
                        }}
                        placeholder={'[[18.5042, -33.8898], [18.5116, -33.8924]]'}
                        className="w-full rounded-lg border border-border-control bg-canvas p-3 font-mono text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <p className="text-[11px] text-fg-secondary">
                        Accepts JSON <code>[[lng, lat], ...]</code>, GeoJSON LineString, or one{' '}
                        <code>lng, lat</code> pair per line (EPSG:4326).
                      </p>
                    </div>
                  </div>
                )}

                {/* Corridor Half-Width Selector */}
                <div className="rounded-xl border border-border-default bg-canvas p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="wayleave-half-width"
                      className="text-xs font-semibold text-fg-primary"
                    >
                      Corridor reserve half-width
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="wayleave-half-width"
                        type="number"
                        min={1}
                        max={500}
                        step={1}
                        value={halfWidthMeters}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          if (Number.isFinite(next) && next >= 1 && next <= 500) {
                            setHalfWidthMeters(next);
                          }
                        }}
                        className="w-20 min-h-[44px] rounded-lg border border-border-control bg-elevated px-2 text-right font-mono text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <span className="font-mono text-xs text-fg-secondary">m</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {HALF_WIDTH_OPTIONS.map((presetWidth) => (
                      <button
                        key={presetWidth}
                        type="button"
                        onClick={() => setHalfWidthMeters(presetWidth)}
                        className={`min-h-[36px] rounded-lg border px-2.5 py-1 font-mono text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          halfWidthMeters === presetWidth
                            ? 'border-primary-500 bg-primary-500/15 font-semibold text-primary-600 dark:text-primary-400'
                            : 'border-border-control bg-elevated text-fg-secondary hover:bg-muted'
                        }`}
                      >
                        ±{presetWidth}m
                      </button>
                    ))}
                  </div>
                </div>

                {/* Coordinate Validation Error */}
                {validationError && (
                  <div
                    role="alert"
                    data-testid="wayleave-validation-error"
                    className="flex items-start gap-2 rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 whitespace-normal break-words">{validationError}</span>
                  </div>
                )}

                {/* Run Screening Submit Button */}
                <button
                  type="submit"
                  disabled={isScreening}
                  data-testid="wayleave-run-screen-btn"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-3 text-sm font-bold text-fg-on-primary shadow-sm disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {isScreening ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{isScreening ? 'Screening Corridor…' : 'Run Wayleave Screen'}</span>
                </button>
              </form>
            )}
          </section>

          {/* Right Column: Free Teaser + Gated Dossier Preview */}
          <div className="lg:col-span-7 space-y-6">
            {screeningError && (
              <div
                role="alert"
                data-testid="wayleave-screening-error"
                className="flex items-start gap-2.5 rounded-2xl border border-state-error/30 bg-state-error/10 p-4 text-sm text-state-error"
              >
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{screeningError}</span>
              </div>
            )}

            {!result && !isScreening && (
              <section
                aria-label="Wayleave screening instructions"
                className="rounded-2xl border border-dashed border-border-default bg-elevated p-6 space-y-3"
              >
                <h2 className="text-base font-bold text-fg-primary">
                  Ready to screen your Cape Town trench corridor
                </h2>
                <p className="text-sm text-fg-secondary leading-relaxed">
                  Click <strong className="text-fg-primary">Run Wayleave Screen</strong> to measure
                  geodesic trench length, estimate homes passed, and check four municipal wayleave
                  conflict layers (Railway Reserve, Wetlands &amp; Watercourses, Heritage
                  Protection, and Electricity Substations).
                </p>
                <p className="text-xs text-fg-secondary">
                  Aggregate route summary and layer status badges are free. Itemized conflict
                  markers, nearest distances, homes-passed-per-km BoQ tables, and analytical PDF +
                  CSV exports unlock via single-dossier checkout or prepaid workspace credit packs.
                </p>
              </section>
            )}

            {isScreening && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-3 rounded-2xl border border-border-default bg-elevated p-6 text-sm text-fg-secondary"
              >
                <Loader2 className="h-5 w-5 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
                <span>
                  Querying City of Cape Town open datasets for homes passed and wayleave conflict
                  layers…
                </span>
              </div>
            )}

            {result && (
              <>
                {/* Free Teaser Card */}
                <section
                  aria-labelledby="wayleave-summary-heading"
                  data-testid="wayleave-free-teaser"
                  className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-mono uppercase tracking-wider text-primary-500">
                        Free Route Summary
                      </p>
                      <h2
                        id="wayleave-summary-heading"
                        className="text-lg font-bold text-fg-primary min-w-0 whitespace-normal break-words"
                      >
                        {result.corridorName}
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-fg-secondary">
                      Screened {new Date(result.retrievedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC
                    </span>
                  </div>

                  {/* Aggregate Metrics */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-border-default bg-canvas p-3.5">
                      <p className="text-xs text-fg-secondary">Geodesic Trench Length</p>
                      <p
                        data-testid="wayleave-trench-length"
                        className="mt-1 font-mono text-xl font-bold tabular-nums text-fg-primary"
                      >
                        {result.geometry.trenchLengthKm.toFixed(2)} km
                      </p>
                      <p className="font-mono text-xs text-fg-secondary">
                        {Math.round(result.geometry.trenchLengthMeters).toLocaleString('en-ZA')} m ·
                        ±{result.geometry.halfWidthMeters}m
                      </p>
                    </div>

                    <div className="rounded-xl border border-border-default bg-canvas p-3.5">
                      <p className="text-xs text-fg-secondary">Aggregate Homes Passed</p>
                      {result.homesPassedStatus === 'verified' &&
                      result.homesPassedCount !== null ? (
                        <>
                          <p
                            data-testid="wayleave-homes-passed"
                            className="mt-1 font-mono text-xl font-bold tabular-nums text-fg-primary"
                          >
                            {result.homesPassedCount.toLocaleString('en-ZA')}
                          </p>
                          <p className="text-xs text-fg-secondary">Verified address points</p>
                        </>
                      ) : (
                        <>
                          <p
                            data-testid="wayleave-homes-passed-unverified"
                            className="mt-1 text-base font-bold text-state-warning"
                          >
                            Unverified
                          </p>
                          <p className="text-xs text-fg-secondary">
                            {result.homesPassedError || 'CoCT address layer unavailable'}
                          </p>
                        </>
                      )}
                    </div>

                    <div className="rounded-xl border border-border-default bg-canvas p-3.5">
                      <p className="text-xs text-fg-secondary">Conflict Layer Status</p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-fg-primary">
                        {flaggedLayerCount} / {result.conflicts.length}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        {unverifiedLayerCount > 0
                          ? `${unverifiedLayerCount} layer(s) unverified`
                          : 'All 4 layers responded'}
                      </p>
                    </div>
                  </div>

                  {/* Per-Layer Status Badges (Fail-Closed) */}
                  <div className="rounded-xl border border-border-default bg-canvas divide-y divide-border-default">
                    <div className="px-4 py-2.5 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                      <span>Wayleave Conflict Layers</span>
                      <span>Status</span>
                    </div>
                    {result.conflicts.map((layer) => (
                      <div
                        key={layer.key}
                        data-testid={`wayleave-layer-row-${layer.key}`}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-fg-primary">{layer.label}</p>
                          <p className="text-xs text-fg-secondary">
                            {layer.status === 'unverified'
                              ? layer.errorReason || 'Upstream GIS layer timed out or failed'
                              : layer.datasetName}
                          </p>
                        </div>
                        <LayerStatusBadge layer={layer} />
                      </div>
                    ))}
                  </div>
                </section>

                {/* Gated Analytical Dossier Preview (Blurred until entitlement verified) */}
                <section
                  aria-labelledby="wayleave-gated-dossier-heading"
                  data-testid="wayleave-gated-section"
                  className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-xs font-mono uppercase tracking-wider text-primary-500">
                        {isUnlocked
                          ? `Unlocked Analytical Dossier · Ref ${entitlement?.shortCode}`
                          : `Paid Analytical Dossier · ${singleDossierTier.shortLabel}`}
                      </p>
                      <h2
                        id="wayleave-gated-dossier-heading"
                        className="text-lg font-bold text-fg-primary flex items-center gap-2"
                      >
                        {isUnlocked ? (
                          <Unlock className="h-5 w-5 text-state-success shrink-0" aria-hidden="true" />
                        ) : (
                          <Lock className="h-5 w-5 text-primary-500 shrink-0" aria-hidden="true" />
                        )}
                        <span>Itemized Conflict Distances, Homes-Passed BoQ &amp; Exports</span>
                      </h2>
                    </div>

                    {isUnlocked && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void handleDownloadUnlockedPdf();
                          }}
                          disabled={isExportingPdf}
                          data-testid="wayleave-download-pdf-btn"
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2 text-xs font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{isExportingPdf ? 'Generating PDF…' : 'Download Analytical PDF'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadUnlockedCsv}
                          data-testid="wayleave-download-csv-btn"
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-control bg-canvas px-4 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Download BoQ CSV</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {exportError && (
                    <p role="alert" className="text-xs text-state-error">
                      {exportError}
                    </p>
                  )}

                  {/* Blurred / Unlocked Container */}
                  <div className="relative overflow-hidden rounded-xl border border-border-default bg-canvas">
                    <div
                      data-testid="wayleave-gated-content"
                      aria-hidden={!isUnlocked ? 'true' : undefined}
                      className={
                        isUnlocked
                          ? 'p-4 space-y-4'
                          : 'p-4 space-y-4 blur-sm select-none pointer-events-none'
                      }
                    >
                      {/* Homes-Passed BoQ Breakdown */}
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-fg-secondary">
                          Homes-Passed &amp; Trench BoQ Breakdown
                        </h3>
                        <div className="overflow-x-auto">
                          <table
                            aria-label="Homes-passed and trench BoQ breakdown"
                            className="w-full text-left text-xs"
                          >
                            <thead>
                              <tr className="border-b border-border-default text-fg-secondary">
                                <th scope="col" className="py-2 pr-3 font-semibold">
                                  Metric
                                </th>
                                <th scope="col" className="py-2 px-3 font-semibold">
                                  Value
                                </th>
                                <th scope="col" className="py-2 pl-3 font-semibold">
                                  Status
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              <tr>
                                <td className="py-2 pr-3 text-fg-primary">Homes Passed per km</td>
                                <td className="py-2 px-3 font-mono font-semibold text-fg-primary">
                                  {result.homesPassedStatus === 'verified' &&
                                  result.homesPassedPerKm !== null
                                    ? `${result.homesPassedPerKm.toFixed(1)} homes/km`
                                    : 'Unverified'}
                                </td>
                                <td className="py-2 pl-3 text-fg-secondary">
                                  {result.homesPassedStatus}
                                </td>
                              </tr>
                              <tr>
                                <td className="py-2 pr-3 text-fg-primary">
                                  Road Alignment Segments
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-fg-primary">
                                  {result.roadStatus === 'verified' &&
                                  result.roadSegmentCount !== null
                                    ? result.roadSegmentCount
                                    : 'Unverified'}
                                </td>
                                <td className="py-2 pl-3 text-fg-secondary">{result.roadStatus}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Itemized Nearest Distances & Conflict Markers */}
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-fg-secondary">
                          Itemized Conflict Distances &amp; Markers
                        </h3>
                        <div className="overflow-x-auto">
                          <table
                            aria-label="Itemized wayleave conflict distances and markers"
                            className="w-full text-left text-xs"
                          >
                            <thead>
                              <tr className="border-b border-border-default text-fg-secondary">
                                <th scope="col" className="py-2 pr-3 font-semibold">
                                  Layer
                                </th>
                                <th scope="col" className="py-2 px-3 font-semibold">
                                  Nearest Distance
                                </th>
                                <th scope="col" className="py-2 pl-3 font-semibold">
                                  Intersecting Markers
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              {result.conflicts.map((layer) => (
                                <tr key={layer.key}>
                                  <td className="py-2 pr-3 font-medium text-fg-primary">
                                    {layer.label}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-fg-primary">
                                    {layer.status === 'unverified'
                                      ? 'Unverified'
                                      : layer.nearestDistanceMeters !== null
                                        ? `${layer.nearestDistanceMeters} m`
                                        : 'N/A'}
                                  </td>
                                  <td className="py-2 pl-3 text-fg-secondary">
                                    {layer.markers.length > 0
                                      ? layer.markers
                                          .slice(0, 3)
                                          .map((m) => `${m.label} (${m.distanceMeters}m)`)
                                          .join(', ')
                                      : layer.status === 'unverified'
                                        ? 'Layer unverified'
                                        : 'None in buffer'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>

                    {/* Locked Overlay CTA */}
                    {!isUnlocked && (
                      <div
                        data-testid="wayleave-locked-overlay"
                        className="absolute inset-0 flex flex-col items-center justify-center bg-elevated/80 backdrop-blur-[2px] p-5 text-center space-y-3"
                      >
                        <p className="text-sm font-bold text-fg-primary max-w-md">
                          Unlock full conflict distances, homes-passed-per-km BoQ table, and clean
                          analytical PDF + CSV exports
                        </p>
                        <p className="text-xs text-fg-secondary max-w-md">
                          PayFast instant single-dossier checkout ({singleDossierTier.shortLabel})
                          or redeem prepaid workspace credits. Analytical summary only — no raw
                          municipal vector layers.
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsCheckoutOpen(true)}
                          data-testid="wayleave-primary-checkout-cta"
                          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-3 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Unlock Wayleave Dossier ({singleDossierTier.shortLabel})</span>
                          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
          </div>
        </div>

        {/* Secondary B2B Team & Enterprise Upsell Panel */}
        <CorridorB2bUpsellCard
          source="wayleave_screener"
          result={result}
          suburb={inputMode === 'preset' ? activePreset.suburb : null}
          variant="full"
        />

        {/* Advisory Disclaimer & Attribution Footer */}
        <footer className="rounded-2xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary space-y-2.5">
          <p className="font-semibold text-fg-primary">Advisory Wayleave Screening Notice</p>
          <p data-testid="wayleave-disclaimer">{CORRIDOR_WAYLEAVE_DISCLAIMER}</p>
          <p>
            CapeWise does not submit applications to the City of Cape Town Wayleave Management
            System (WMS) and does not provide Professional Land Surveyor (PLS) certification. Paid
            exports contain analytical conflict summaries and route metrics only — no raw City of
            Cape Town vector geometries or municipal parcel layers are redistributed.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-subtle">
            <span>Data source: City of Cape Town Open Data Portal (ArcGIS FeatureServers).</span>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to="/app/map?tool=corridor"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Open Corridor Tool in Map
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

      {/* Lazy-Loaded Corridor Dossier Checkout Modal */}
      {isCheckoutOpen && result && (
        <Suspense fallback={null}>
          <CorridorDossierCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            result={result}
            suburb={inputMode === 'preset' ? activePreset.suburb : null}
            source="wayleave_screener"
            user={user}
            existingEntitlement={entitlement}
            onEntitlementVerified={(verified) => setEntitlement(verified)}
          />
        </Suspense>
      )}
    </div>
  );
};
