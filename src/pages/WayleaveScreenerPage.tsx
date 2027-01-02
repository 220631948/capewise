/**
 * ============================================================
 * FILE: src/pages/WayleaveScreenerPage.tsx
 * PURPOSE:
 *   Public B2B corridor wayleave screener (/wayleave-screener) mounted
 *   under the guest-compatible AppRouteShell. Enables fibre operators
 *   and civil engineers to screen preset or pasted EPSG:4326 trench
 *   corridors via screenCorridorWayleave(), inspect free aggregate
 *   trench length, homes passed, and four conflict layer badges, and
 *   request itemized conflict markers and BoQ breakdowns via an inline
 *   POST /api/leads/interest work-email gate.
 *
 * RESPONSIBILITIES:
 *   - Render Cape Town corridor presets and an EPSG:4326 LineString input
 *     validated through validateCorridorLineString()
 *   - Link to /app/map for interactive polyline drawing
 *   - Display free aggregate trench length, homes passed, five conflict layer
 *     badges (railway, mapped wetlands, flood lines & risk areas, heritage
 *     overlay, substations), deterministic NHRA/NEMA/NWA statutory triggers,
 *     and explicit unscreened underground utility / road-authority coverage
 *     gaps while preserving unified fail-closed incomplete layer accounting
 *   - Blur itemized conflict markers, nearest distances, and BoQ metrics
 *     (homes passed per km, road segments, reserve area) behind an inline
 *     work-email form posting to POST /api/leads/interest
 *   - Display Team, Enterprise, and prepaid credit-pack plans from
 *     planCatalog.ts via CorridorB2BUpgradeCard
 *   - Always render CORRIDOR_WAYLEAVE_DISCLAIMER verbatim
 *
 * ARCHITECTURE ROLE:
 *   Public B2B acquisition funnel route ('/wayleave-screener') under
 *   AppRouteShell. Lazy-loaded from src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - WayleaveScreenerPage (exported React.FC)
 *   - Free teaser summary grid & four-layer status badges
 *   - Blurred itemized conflict & BoQ teaser with inline /api/leads/interest form
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/services/corridor/corridorWayleaveService
 *   - @/utils/wayleaveScreenerHelpers
 *   - @/components/map/corridor/CorridorB2BUpgradeCard
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: Preset route or pasted EPSG:4326 coordinates + corridor half-width
 *   Output: CorridorWayleaveScreeningResult + POST /api/leads/interest lead submission
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added statutory trigger section (NHRA 300 m, province-wide
 *     NHRA, NEMA 32 m, NWA 500 m), flood-risk layer badge, non-clear heritage
 *     advisory badge, unscreened utility/road-authority disclosure block, and
 *     unified fail-closed incomplete/truncated layer counts.
 *   - 2026-12-31: Initial public /wayleave-screener launch with blurred teaser
 *     and B2B lead gate.
 *
 * AI AGENT NOTES:
 *   - Never display an 'unverified' layer as 'clear'.
 *   - Never invent SLAs, response times, or self-serve corridor checkout claims.
 *   - Never redistribute raw City of Cape Town vector geometries.
 *   - Keep all ZAR pricing derived from planCatalog.ts via CorridorB2BUpgradeCard.
 * ============================================================
 */

import React, { useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  EyeOff,
  HelpCircle,
  Info,
  Link as LinkIcon,
  Loader2,
  Lock,
  Mail,
  Map as MapIcon,
  RefreshCw,
  Route,
  Scale,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { cn } from '@/lib/utils';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  screenCorridorWayleave,
  type CorridorStatutoryTrigger,
  type CorridorWayleaveScreeningResult,
  type WayleaveLayerCheck,
} from '@/services/corridor/corridorWayleaveService';
import {
  WAYLEAVE_CORRIDOR_PRESETS,
  WAYLEAVE_SCREENER_LEAD_SOURCE,
  buildWayleaveLeadPayload,
  formatCorridorCoordinatesText,
  parseCorridorCoordinatesInput,
  type WayleaveCorridorPreset,
  type WayleaveLeadIntent,
} from '@/utils/wayleaveScreenerHelpers';
import { CorridorB2BUpgradeCard } from '@/components/map/corridor/CorridorB2BUpgradeCard';

const HALF_WIDTH_PRESETS = [5, 10, 15, 25, 50] as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type LeadSubmitStatus = 'idle' | 'submitting' | 'success' | 'error';

function LayerStatusBadge({ layer }: { layer: WayleaveLayerCheck }) {
  if (layer.status === 'conflict') {
    const conflictBadge = (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2.5 py-1 text-xs font-semibold text-state-error">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Conflict ({layer.overlapCount}
        {layer.truncated ? '+' : ''})
      </span>
    );
    if (layer.truncated) {
      return (
        <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
          {conflictBadge}
          <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning">
            Partial
          </span>
        </div>
      );
    }
    return conflictBadge;
  }
  if (layer.status === 'truncated') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2.5 py-1 text-xs font-semibold text-state-warning">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Partial (truncated)
      </span>
    );
  }
  if (layer.status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2.5 py-1 text-xs font-semibold text-state-warning">
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Unverified
      </span>
    );
  }
  if (layer.status === 'advisory') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-info/40 bg-state-info/10 px-2.5 py-1 text-xs font-semibold text-state-info">
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        No mapped overlap
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-state-success/30 bg-state-success/10 px-2.5 py-1 text-xs font-semibold text-state-success">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Clear
    </span>
  );
}

function StatutoryTriggerBadge({ status }: { status: CorridorStatutoryTrigger['status'] }) {
  if (status === 'triggered') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-error/30 bg-state-error/10 px-2 py-0.5 text-[11px] font-semibold text-state-error shrink-0">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Triggered
      </span>
    );
  }
  if (status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning shrink-0">
        <HelpCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        Unverified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-state-info/40 bg-state-info/10 px-2 py-0.5 text-[11px] font-semibold text-state-info shrink-0">
      <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
      Statutory advisory
    </span>
  );
}

export const WayleaveScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Corridor Wayleave & Homes-Passed Screener — CapeWise GIS',
    description:
      'Screen linear fibre and civil trenching routes in Cape Town for geodesic trench length, aggregate homes passed, and City of Cape Town wayleave conflict layers without signing in.',
  });

  const defaultPreset = WAYLEAVE_CORRIDOR_PRESETS[0];

  const [selectedPresetId, setSelectedPresetId] = useState<string>(defaultPreset.id);
  const [corridorName, setCorridorName] = useState<string>(defaultPreset.name);
  const [coordinatesText, setCoordinatesText] = useState<string>(() =>
    formatCorridorCoordinatesText(defaultPreset.coordinates),
  );
  const [halfWidthMeters, setHalfWidthMeters] = useState<number>(
    defaultPreset.halfWidthMeters ?? DEFAULT_CORRIDOR_HALF_WIDTH_METERS,
  );

  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);
  const [result, setResult] = useState<CorridorWayleaveScreeningResult | null>(null);

  // Inline B2B lead gate state
  const [leadEmail, setLeadEmail] = useState<string>('');
  const [leadIntent, setLeadIntent] = useState<WayleaveLeadIntent>('team_workspace');
  const [leadNote, setLeadNote] = useState<string>('');
  const [leadStatus, setLeadStatus] = useState<LeadSubmitStatus>('idle');
  const [leadErrorMessage, setLeadErrorMessage] = useState<string>('');

  const emailValid = EMAIL_PATTERN.test(leadEmail.trim());
  const isTeaserUnlocked = leadStatus === 'success';

  const runScreen = async (
    rawText: string,
    widthMeters: number,
    name: string,
  ): Promise<void> => {
    setScreeningError(null);

    let validatedCoordinates: [number, number][];
    try {
      validatedCoordinates = parseCorridorCoordinatesInput(rawText);
    } catch (err) {
      setResult(null);
      setScreeningError(
        err instanceof Error
          ? err.message
          : 'Enter at least 2 valid EPSG:4326 [longitude, latitude] coordinates.',
      );
      return;
    }

    setIsScreening(true);
    try {
      const screeningResult = await screenCorridorWayleave({
        coordinates: validatedCoordinates,
        halfWidthMeters: widthMeters,
        corridorName: name.trim() || 'Proposed Trench Corridor',
      });
      setResult(screeningResult);
    } catch (err) {
      setResult(null);
      setScreeningError(
        err instanceof Error
          ? err.message
          : 'Unable to complete corridor wayleave screening. Check your coordinates and try again.',
      );
    } finally {
      setIsScreening(false);
    }
  };

  const handleSelectPreset = (preset: WayleaveCorridorPreset) => {
    setSelectedPresetId(preset.id);
    setCorridorName(preset.name);
    const formatted = formatCorridorCoordinatesText(preset.coordinates);
    setCoordinatesText(formatted);
    setHalfWidthMeters(preset.halfWidthMeters);
    setScreeningError(null);
    void runScreen(formatted, preset.halfWidthMeters, preset.name);
  };

  const handleScreenSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isScreening) return;
    void runScreen(coordinatesText, halfWidthMeters, corridorName);
  };

  const handleLeadSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailValid || leadStatus === 'submitting') return;

    setLeadStatus('submitting');
    setLeadErrorMessage('');

    const payload = buildWayleaveLeadPayload({
      email: leadEmail,
      intent: leadIntent,
      source: WAYLEAVE_SCREENER_LEAD_SOURCE,
      userNote: leadNote,
      suburb: corridorName,
      result,
    });

    try {
      const response = await fetch('/api/leads/interest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body?.error || 'We could not record your request.');
      }

      setLeadStatus('success');
    } catch (err) {
      setLeadStatus('error');
      const message = err instanceof Error ? err.message : 'We could not record your request.';
      setLeadErrorMessage(
        message === 'Failed to fetch'
          ? 'We could not reach the server. Check your connection and try again.'
          : message,
      );
    }
  };

  const conflictLayerCount = result
    ? result.conflicts.filter((c) => c.status === 'conflict').length
    : 0;
  const incompleteLayerCount = result ? result.incompleteLayerCount : 0;
  const truncatedLayerCount = result ? result.truncatedLayerCount : 0;
  const unverifiedLayerCount = result ? result.unverifiedLayerCount : 0;
  const activeStatutoryTriggerCount = result
    ? result.statutoryTriggers.filter((t) => t.status === 'triggered').length
    : 0;
  const reserveAreaM2 = result
    ? Math.round(result.geometry.trenchLengthMeters * result.geometry.halfWidthMeters * 2)
    : null;

  const incompleteBreakdown = [
    truncatedLayerCount > 0 ? `${truncatedLayerCount} truncated` : null,
    unverifiedLayerCount > 0 ? `${unverifiedLayerCount} unverified` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-5xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Wayleave Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Route className="w-4 h-4 shrink-0" aria-hidden="true" />
            Public Fibre &amp; Civil Corridor Tool · Cape Town Open Data
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Corridor Wayleave &amp; Homes-Passed Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Estimate geodesic trench length, aggregate homes passed, deterministic NHRA and NEMA
            statutory triggers, and preliminary City of Cape Town wayleave conflict risk across
            railway reserves, mapped wetlands, flood lines, heritage overlays, and electricity
            substations — no sign-in required.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-control bg-elevated px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <MapIcon className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>Draw polyline interactively on /app/map</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
            <Link
              to="/pricing"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-default bg-canvas px-4 py-2 text-xs font-semibold text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span>View Team &amp; Enterprise Pricing</span>
            </Link>
          </div>
        </header>

        {/* Corridor Input & Preset Picker */}
        <section
          aria-labelledby="corridor-input-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-1">
            <h2
              id="corridor-input-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <Route className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              1. Pick a Cape Town Preset or Paste an EPSG:4326 LineString
            </h2>
            <p className="text-xs text-fg-secondary">
              Select a sample corridor to run an instant screen, or paste WGS84{' '}
              <code className="font-mono text-fg-primary">[longitude, latitude]</code> coordinates
              (one pair per line, JSON array, or GeoJSON LineString).
            </p>
          </div>

          {/* Preset Route Cards */}
          <div className="grid gap-2.5 sm:grid-cols-3">
            {WAYLEAVE_CORRIDOR_PRESETS.map((preset) => {
              const active = selectedPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`corridor-preset-${preset.id}`}
                  onClick={() => handleSelectPreset(preset)}
                  disabled={isScreening}
                  className={cn(
                    'min-h-[44px] rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    active
                      ? 'border-primary-500 bg-primary-500/10'
                      : 'border-border-control bg-canvas hover:bg-muted',
                  )}
                >
                  <div className="text-xs font-bold text-fg-primary">{preset.name}</div>
                  <div className="mt-1 text-[11px] text-fg-secondary leading-snug">
                    {preset.summary}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Coordinate & Half-Width Form */}
          <form onSubmit={handleScreenSubmit} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="wayleave-corridor-name"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Corridor Label
                </label>
                <input
                  id="wayleave-corridor-name"
                  type="text"
                  value={corridorName}
                  onChange={(e) => setCorridorName(e.target.value)}
                  placeholder="Rondebosch – Claremont Main Rd"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="wayleave-half-width"
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Corridor Half-Width (meters)
                </label>
                <div className="flex flex-wrap items-center gap-2">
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
                    className="w-24 min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 text-right font-mono text-sm tabular-nums text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {HALF_WIDTH_PRESETS.map((presetWidth) => (
                      <button
                        key={presetWidth}
                        type="button"
                        onClick={() => setHalfWidthMeters(presetWidth)}
                        className={cn(
                          'min-h-[36px] rounded-lg border px-2.5 py-1 font-mono text-xs tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                          halfWidthMeters === presetWidth
                            ? 'border-primary-500 bg-primary-500/15 font-semibold text-primary-600 dark:text-primary-400'
                            : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted',
                        )}
                      >
                        ±{presetWidth}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="wayleave-coordinates-input"
                className="block text-xs font-semibold text-fg-primary"
              >
                EPSG:4326 LineString Coordinates (longitude, latitude)
              </label>
              <textarea
                id="wayleave-coordinates-input"
                rows={4}
                value={coordinatesText}
                onChange={(e) => {
                  setSelectedPresetId('');
                  setCoordinatesText(e.target.value);
                }}
                placeholder={'18.470000, -33.960000\n18.470000, -33.964500\n18.470000, -33.969000'}
                className="w-full rounded-xl border border-border-control bg-canvas p-3 font-mono text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            {screeningError && (
              <div
                role="alert"
                data-testid="wayleave-screening-error"
                className="flex items-start gap-2 rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{screeningError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={isScreening}
                data-testid="run-wayleave-screen-btn"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-fg-on-primary hover:bg-primary-700 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {isScreening ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Screening corridor layers…</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>Run Wayleave Screen</span>
                  </>
                )}
              </button>
              <span className="text-xs text-fg-secondary">
                Queries City of Cape Town open address, railway, wetland, flood-line, heritage, and
                substation layers plus NHRA / NEMA / NWA statutory thresholds.
              </span>
            </div>
          </form>
        </section>

        {/* Screening Results: Free Aggregate Summary + Blurred Teaser Lead Gate */}
        {isScreening && !result && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 rounded-2xl border border-border-default bg-elevated p-6 text-sm text-fg-secondary"
          >
            <Loader2 className="h-5 w-5 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
            <span>Screening trench corridor against City of Cape Town wayleave layers…</span>
          </div>
        )}

        {result && (
          <div className="space-y-6" aria-live="polite" data-testid="wayleave-results-section">
            {/* Free Aggregate Teaser Summary */}
            <section
              aria-labelledby="free-summary-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 id="free-summary-heading" className="text-base font-bold text-fg-primary">
                    2. Free Corridor Summary — {result.corridorName}
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Aggregate geodesic metrics and per-layer conflict status badges.
                  </p>
                </div>
                {result.hasUnverifiedLayers && (
                  <span
                    data-testid="partial-verification-badge"
                    className="inline-flex items-center gap-1.5 rounded-full border border-state-warning/40 bg-state-warning/10 px-3 py-1 text-xs font-semibold text-state-warning"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {incompleteLayerCount > 0
                      ? `Partial verification (${incompleteLayerCount} conflict layer${incompleteLayerCount === 1 ? '' : 's'} incomplete${incompleteBreakdown ? `: ${incompleteBreakdown}` : ''})`
                      : 'Partial verification (address or road layer incomplete)'}
                  </span>
                )}
              </div>

              {/* Aggregate Metrics Grid (Free) */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <div className="text-xs font-medium text-fg-secondary">
                    Geodesic Trench Length
                  </div>
                  <div
                    data-testid="metric-trench-length"
                    className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg-primary"
                  >
                    {Math.round(result.geometry.trenchLengthMeters).toLocaleString()} m
                  </div>
                  <div className="mt-0.5 font-mono text-xs tabular-nums text-fg-secondary">
                    {result.geometry.trenchLengthKm.toFixed(2)} km · ±
                    {result.geometry.halfWidthMeters}m corridor
                  </div>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <div className="text-xs font-medium text-fg-secondary">
                    Aggregate Homes Passed
                  </div>
                  {result.homesPassedStatus === 'verified' && result.homesPassedCount !== null ? (
                    <>
                      <div
                        data-testid="metric-homes-passed"
                        className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg-primary"
                      >
                        {result.homesPassedCount.toLocaleString()}
                      </div>
                      <div className="mt-0.5 text-xs text-fg-secondary">
                        CoCT address points within corridor buffer
                      </div>
                    </>
                  ) : result.homesPassedStatus === 'truncated' && result.homesPassedCount !== null ? (
                    <>
                      <div
                        data-testid="metric-homes-passed"
                        className="mt-1 font-mono text-2xl font-bold tabular-nums text-state-warning"
                      >
                        {result.homesPassedCount.toLocaleString()}+
                      </div>
                      <div className="mt-0.5 text-xs text-state-warning font-semibold">
                        Partial (truncated) — CoCT record limit reached
                      </div>
                    </>
                  ) : (
                    <>
                      <div
                        data-testid="metric-homes-passed-unverified"
                        className="mt-1 text-lg font-bold text-state-warning"
                      >
                        Unverified
                      </div>
                      <div className="mt-0.5 text-xs text-fg-secondary">
                        {result.homesPassedError || 'Address layer unavailable'}
                      </div>
                    </>
                  )}
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <div className="text-xs font-medium text-fg-secondary">
                    Wayleave Conflict Layers
                  </div>
                  <div
                    data-testid="metric-conflict-summary"
                    className="mt-1 font-mono text-2xl font-bold tabular-nums text-fg-primary"
                  >
                    {conflictLayerCount}/{result.conflicts.length}
                  </div>
                  <div
                    data-testid="metric-conflict-subtext"
                    className="mt-0.5 text-xs text-fg-secondary"
                  >
                    {incompleteLayerCount > 0
                      ? `${incompleteLayerCount} layer(s) incomplete (${incompleteBreakdown}) — partial verification`
                      : conflictLayerCount > 0
                        ? 'Flagged for municipal wayleave review'
                        : 'No mapped overlaps in screened surface layers'}
                  </div>
                </div>
              </div>

              {/* Five Conflict Layer Status Badges (Free) */}
              <div className="grid gap-2.5 sm:grid-cols-2" data-testid="conflict-layer-badges">
                {result.conflicts.map((layer) => (
                  <div
                    key={layer.key}
                    data-testid={`conflict-layer-${layer.key}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-canvas px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-fg-primary truncate">
                        {layer.label}
                      </div>
                      <div className="text-[11px] text-fg-secondary truncate">
                        {layer.status === 'unverified'
                          ? layer.errorReason || 'Upstream layer unavailable'
                          : layer.status === 'truncated'
                            ? 'Partial (truncated) — record limit reached'
                            : layer.status === 'advisory' && layer.advisoryNote
                              ? layer.advisoryNote
                              : layer.datasetName}
                      </div>
                    </div>
                    <LayerStatusBadge layer={layer} />
                  </div>
                ))}
              </div>

              {/* Statutory Permitting Triggers (NHRA / NEMA / NWA) */}
              <div
                data-testid="statutory-triggers-section"
                className="rounded-xl border border-border-default bg-canvas p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Scale
                      className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0"
                      aria-hidden="true"
                    />
                    <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary">
                      Statutory Permitting Triggers
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-fg-secondary">
                    {activeStatutoryTriggerCount} active trigger
                    {activeStatutoryTriggerCount === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="space-y-2">
                  {result.statutoryTriggers.map((trigger) => (
                    <div
                      key={trigger.id}
                      data-testid={`statutory-trigger-${trigger.id}`}
                      className="rounded-lg border border-border-default bg-elevated p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-fg-primary">
                          {trigger.title}
                        </div>
                        <StatutoryTriggerBadge status={trigger.status} />
                      </div>
                      <div className="text-[11px] font-medium text-fg-secondary">
                        {trigger.statute} · {trigger.authority}
                      </div>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        {trigger.summary}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Explicit Unscreened Coverage Gaps */}
              <div
                data-testid="unscreened-coverage-section"
                className="rounded-xl border border-state-warning/40 bg-state-warning/5 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <EyeOff
                      className="h-4 w-4 text-state-warning shrink-0"
                      aria-hidden="true"
                    />
                    <h3 className="text-xs font-bold uppercase tracking-wide text-fg-primary">
                      Not Screened — Required Off-Platform Clearances
                    </h3>
                  </div>
                  <span className="inline-flex items-center rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 text-[11px] font-semibold text-state-warning">
                    Not screened
                  </span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {result.unscreenedCoverage.map((gap) => (
                    <div
                      key={gap.key}
                      data-testid={`unscreened-gap-${gap.key}`}
                      className="rounded-lg border border-border-default bg-canvas p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-fg-primary">
                          {gap.label}
                        </span>
                        <span className="inline-flex items-center rounded border border-state-warning/40 bg-state-warning/10 px-1.5 py-0.5 text-[10px] font-semibold text-state-warning shrink-0">
                          Not screened
                        </span>
                      </div>
                      <p className="text-[11px] text-fg-secondary leading-snug">
                        <strong className="text-fg-primary">Scope:</strong> {gap.scope}
                      </p>
                      <p className="text-[11px] text-fg-secondary leading-snug">
                        {gap.requiredAction}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Blurred Itemized Conflict Markers & BoQ Teaser + Inline Lead Gate */}
            <section
              aria-labelledby="teaser-gate-heading"
              className="rounded-2xl border border-primary-500/35 bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                    {isTeaserUnlocked ? (
                      <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {isTeaserUnlocked
                        ? 'Preview Unlocked · Assisted Pack Requested'
                        : 'Gated Itemized Conflict Markers & BoQ Breakdown'}
                    </span>
                  </div>
                  <h2 id="teaser-gate-heading" className="text-base font-bold text-fg-primary">
                    3. Itemized Conflict Markers, Nearest Distances &amp; BoQ Metrics
                  </h2>
                </div>
              </div>

              {/* Blurred (or unlocked) Itemized Conflict & BoQ Table */}
              <div
                data-testid="blurred-teaser-content"
                data-blurred={isTeaserUnlocked ? 'false' : 'true'}
                className={cn(
                  'rounded-xl border border-border-default bg-canvas p-4 space-y-4 transition-all',
                  !isTeaserUnlocked && 'blur-sm select-none pointer-events-none opacity-70',
                )}
              >
                {/* BoQ Density Rows */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-border-default bg-elevated p-3">
                    <div className="text-[11px] font-medium text-fg-secondary">
                      Homes Passed / km (BoQ Density)
                    </div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-fg-primary">
                      {result.homesPassedStatus === 'verified' && result.homesPassedPerKm !== null
                        ? `${result.homesPassedPerKm.toFixed(1)} / km`
                        : 'Unverified'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-default bg-elevated p-3">
                    <div className="text-[11px] font-medium text-fg-secondary">
                      Road Alignment Segments
                    </div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-fg-primary">
                      {result.roadStatus === 'verified' && result.roadSegmentCount !== null
                        ? result.roadSegmentCount.toLocaleString()
                        : 'Unverified'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-default bg-elevated p-3">
                    <div className="text-[11px] font-medium text-fg-secondary">
                      Estimated Reserve Envelope
                    </div>
                    <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-fg-primary">
                      {reserveAreaM2 !== null ? `${reserveAreaM2.toLocaleString()} m²` : '—'}
                    </div>
                  </div>
                </div>

                {/* Nearest Distance per Layer */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-fg-secondary uppercase tracking-wide">
                    Per-Layer Nearest Distance to Centerline
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {result.conflicts.map((layer) => (
                      <div
                        key={layer.key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border-default bg-elevated px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-fg-primary truncate">{layer.label}</span>
                        <span className="font-mono tabular-nums text-fg-secondary shrink-0">
                          {layer.status === 'unverified'
                            ? 'Unverified'
                            : layer.nearestDistanceMeters !== null
                              ? `${layer.nearestDistanceMeters} m`
                              : 'No features in bbox'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Itemized Conflict Markers */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-fg-secondary uppercase tracking-wide">
                    Itemized Conflict Markers ({result.conflictMarkers.length})
                  </div>
                  {result.conflictMarkers.length > 0 ? (
                    <div className="divide-y divide-border-default rounded-lg border border-border-default bg-elevated">
                      {result.conflictMarkers.slice(0, 8).map((marker, idx) => (
                        <div
                          key={`${marker.layerKey}-${idx}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-fg-primary">{marker.label}</span>
                            <span className="ml-2 text-fg-secondary">({marker.layerLabel})</span>
                          </div>
                          <span className="font-mono tabular-nums text-state-error shrink-0">
                            {marker.distanceMeters} m from trench
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-fg-secondary">
                      No itemized intersecting markers were recorded in verified layers for this
                      corridor buffer.
                    </p>
                  )}
                </div>
              </div>

              {/* Inline B2B Work-Email Lead Capture Card */}
              <div className="rounded-xl border border-border-default bg-canvas p-4 sm:p-5 space-y-4">
                {leadStatus === 'success' ? (
                  <div role="status" data-testid="lead-success-banner" className="space-y-3">
                    <div className="flex items-center gap-2 text-state-success">
                      <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <h3 className="text-base font-bold text-fg-primary">Request recorded</h3>
                    </div>
                    <p className="text-sm text-fg-secondary leading-relaxed">
                      Your assisted Wayleave Conflict and Homes-Passed pack request has been
                      recorded with your route summary. A reply will be sent to the email address
                      you provided. No payment has been taken and no municipal wayleave permit has
                      been issued.
                    </p>
                    <div className="flex flex-wrap gap-3 pt-1">
                      <Link
                        to="/app/map"
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span>Continue in /app/map</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </Link>
                      <Link
                        to="/pricing"
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-control bg-elevated px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span>Compare workspace plans</span>
                      </Link>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleLeadSubmit} noValidate className="space-y-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-sm font-bold text-fg-primary">
                        <Mail className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                        <span>
                          Unlock itemized markers &amp; request an assisted Wayleave Conflict pack
                        </span>
                      </div>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        Enter your work email to reveal the itemized conflict rows above and send
                        this corridor summary to our team for an assisted multi-corridor report or
                        Team workspace scope. Confirmed by email before any payment is arranged.
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="wayleave-lead-email"
                          className="block text-xs font-semibold text-fg-primary"
                        >
                          Work email address
                        </label>
                        <input
                          id="wayleave-lead-email"
                          name="email"
                          type="email"
                          autoComplete="email"
                          required
                          value={leadEmail}
                          onChange={(e) => setLeadEmail(e.target.value)}
                          placeholder="planner@fibre-operator.co.za"
                          className="w-full min-h-[44px] rounded-xl border border-border-control bg-elevated px-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                        {leadEmail.length > 0 && !emailValid && (
                          <p className="text-xs text-state-error">
                            Enter a valid work email address so we can reply.
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="wayleave-lead-intent"
                          className="block text-xs font-semibold text-fg-primary"
                        >
                          Request scope
                        </label>
                        <select
                          id="wayleave-lead-intent"
                          name="intent"
                          value={leadIntent}
                          onChange={(e) => setLeadIntent(e.target.value as WayleaveLeadIntent)}
                          className="w-full min-h-[44px] rounded-xl border border-border-control bg-elevated px-3 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <option value="team_workspace">
                            Assisted multi-corridor pack / Team workspace
                          </option>
                          <option value="single_dossier">
                            Single-corridor assisted wayleave pack
                          </option>
                          <option value="general">General civil / fibre enquiry</option>
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="wayleave-lead-note"
                        className="block text-xs font-semibold text-fg-primary"
                      >
                        Project notes <span className="font-normal text-fg-secondary">(optional)</span>
                      </label>
                      <input
                        id="wayleave-lead-note"
                        name="note"
                        type="text"
                        value={leadNote}
                        onChange={(e) => setLeadNote(e.target.value)}
                        placeholder="Target suburbs, number of corridors, or team seats needed"
                        className="w-full min-h-[44px] rounded-xl border border-border-control bg-elevated px-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                    </div>

                    {leadStatus === 'error' && (
                      <div
                        role="alert"
                        data-testid="lead-error-banner"
                        className="flex items-start gap-2 rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{leadErrorMessage}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="submit"
                        disabled={!emailValid || leadStatus === 'submitting'}
                        data-testid="wayleave-lead-submit-btn"
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-fg-on-primary hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {leadStatus === 'submitting' ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            <span>Sending request…</span>
                          </>
                        ) : (
                          <>
                            <span>Unlock Preview &amp; Request Pack</span>
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </>
                        )}
                      </button>

                      <Link
                        to="/pricing"
                        className="inline-flex min-h-[44px] items-center text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        Or upgrade via /pricing
                      </Link>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}

        {/* B2B Plans & Prepaid Credit Packs (from planCatalog.ts) */}
        <CorridorB2BUpgradeCard
          source={WAYLEAVE_SCREENER_LEAD_SOURCE}
          corridorName={result?.corridorName ?? corridorName}
          trenchLengthMeters={result?.geometry.trenchLengthMeters ?? null}
          conflictCount={result ? conflictLayerCount : null}
          variant="full"
        />

        {/* Mandatory Fail-Closed Advisory Disclaimer */}
        <p
          data-testid="corridor-wayleave-disclaimer"
          className="rounded-xl border border-border-default bg-muted/50 px-4 py-3 text-xs leading-relaxed text-fg-secondary"
        >
          {CORRIDOR_WAYLEAVE_DISCLAIMER}
        </p>
      </div>
    </div>
  );
};
