/**
 * ============================================================
 * FILE: src/components/landing/cinematic/SceneOverlays.tsx
 * PURPOSE:
 *   Choreographed HTML/DOM narrative cards and overlays pinned over
 *   the persistent WebGL background canvas for Acts I–IV.
 *
 * RESPONSIBILITIES:
 *   - Render Scene 1: Act I Discover Cape Town with HeroCopy & Provenance badges
 *   - Render Scene 2: Act II Physical Topography & 3D Building Extrusions
 *   - Render Scene 3: Act III Statutory Bylaws, Zoning Schemes & Corridors
 *   - Render Scene 4: Act IV In-Situ Erf 1029 Gardens Due Diligence Sandbox
 *   - Fade and transition cards smoothly based on normalized progress
 *
 * ARCHITECTURE ROLE:
 *   Pinned viewport layer inside the GSAP ScrollTrigger container.
 *   Leaves canvas visible behind semi-transparent dark-glass cards.
 *
 * INVARIANTS:
 *   - WCAG 2.2 AA contrast on dark-glass backgrounds
 *   - Text layers are pointer-transparent except for interactive buttons
 *   - EPSG:4326 verified coordinates only
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Guarded Act IV gardensRate against null and failed dynamic imports,
 *     switched calculation to FY2026/27 computeCoctRates(), and aligned FY2026/27 copy.
 *   - 2026-10-28: Realigned inspect point card title to h2 (DEFECT-A11Y-001) to eliminate heading hierarchy skip under HeroCopy h1.
 *   - 2026-12-21: Adjusted mobile top/bottom safe-zone padding and desktop bottom clearance for InteractionHUD and A11yManager.
 * ============================================================
 */

import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  Mountain,
  Building2,
  Briefcase,
  MapPin,
  ArrowRight,
  Calculator,
  X,
  AlertTriangle,
} from 'lucide-react';
import { HeroCopy } from '../HeroCopy';
import { HERO_INSPECT_POINTS } from '../heroInspectPoints';
import type { ComputeCoctRatesResult } from '@/services/SpatialComputationService';
import type { CinematicCameraPose } from './cinematicTypes';

export interface SceneOverlaysProps {
  progress: number;
  onWaypointSelect?: (pose: CinematicCameraPose) => void;
  reduceMotion?: boolean;
  /** Optional loader override for deterministic unit testing of async rate states. */
  loadGardensRate?: () => Promise<Pick<ComputeCoctRatesResult, 'monthlyRatesZar'>>;
}

const LiveFiguresButton: React.FC<{ pointId: string }> = ({ pointId }) => {
  const [state, setState] = React.useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'ok'; layerCount: number; ms: number }
    | { kind: 'error' }
  >({ kind: 'idle' });

  const loadLive = React.useCallback(async () => {
    setState({ kind: 'loading' });
    const t0 = performance.now();
    try {
      const url = new URL('/api/proxy', window.location.origin);
      url.searchParams.set(
        'url',
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services?f=json'
      );
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error(`proxy ${res.status}`);
      const data = (await res.json()) as { services?: unknown[] };
      const layerCount = Array.isArray(data.services) ? data.services.length : 0;
      setState({ kind: 'ok', layerCount, ms: Math.round(performance.now() - t0) });
    } catch {
      setState({ kind: 'error' });
    }
  }, []);

  if (state.kind === 'idle') {
    return (
      <button
        type="button"
        onClick={loadLive}
        aria-label={`Load live figures for ${pointId}`}
        className="mt-3 min-h-[44px] rounded-xl border border-primary-500/40 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-primary-300 transition-colors hover:bg-primary-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        Load live figures
      </button>
    );
  }
  if (state.kind === 'loading') {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-xl border border-surface-50/10 bg-surface-900/60 px-4 py-3 text-sm text-surface-200">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-500/30 border-t-primary-500" />
        Querying CoCT Open Data catalog via /api/proxy…
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3 text-sm text-surface-200">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-state-warning"
          aria-hidden="true"
        />
        <span>
          Live figures temporarily unavailable (CoCT ODP proxy). Illustrative
          figures remain shown above.
        </span>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-state-success/40 bg-state-success/10 px-4 py-3 text-sm text-surface-200">
      <span className="font-semibold text-state-success">Live check OK.</span>{' '}
      CoCT ArcGIS catalog reachable: {state.layerCount} FeatureServers discoverable (
      {state.ms} ms via /api/proxy).
    </div>
  );
};

export const SceneOverlays: React.FC<SceneOverlaysProps> = ({
  progress,
  onWaypointSelect,
  reduceMotion = false,
  loadGardensRate,
}) => {
  const [activePointId, setActivePointId] = React.useState<string | null>(null);
  const activePoint = React.useMemo(
    () => HERO_INSPECT_POINTS.find((p) => p.id === activePointId) ?? null,
    [activePointId]
  );

  // Determine active scene window
  // Act I: 0.00 - 0.20
  // Act II: 0.20 - 0.40
  // Act III: 0.40 - 0.60
  // Act IV: 0.60 - 0.78
  const isAct1 = progress < 0.2;
  const isAct2 = progress >= 0.2 && progress < 0.4;
  const isAct3 = progress >= 0.4 && progress < 0.6;
  const isAct4 = progress >= 0.6 && progress <= 0.8;

  // Advisory Gardens Erf 1029 rate calculation. PERF-landing (2026-10-15):
  // SpatialComputationService (and its @turf/* graph) loads async so the
  // 371 kB turf vendor chunk never blocks the landing LCP. Canonical
  // delegation preserved — the figure comes from computeCoctRates() (FY2026/27).
  const [gardensRate, setGardensRate] = React.useState<
    Pick<ComputeCoctRatesResult, 'monthlyRatesZar'> | null
  >(null);
  const [gardensRateFailed, setGardensRateFailed] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    const loader =
      loadGardensRate ??
      (() =>
        import('@/services/SpatialComputationService').then(({ computeCoctRates }) =>
          computeCoctRates({ marketValueZar: 4850000, category: 'residential' })
        ));
    void loader()
      .then((result) => {
        if (cancelled) return;
        setGardensRate(result);
      })
      .catch(() => {
        if (cancelled) return;
        setGardensRateFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [loadGardensRate]);

  return (
    <div
      className={`relative z-10 flex min-h-[calc(100svh-var(--hud-top-inset))] w-full flex-col justify-start sm:justify-center px-5 sm:px-10 md:px-14 lg:px-20 ${
        activePoint
          ? 'pt-2 pb-[calc(var(--hud-bottom-inset)+5.5rem)] sm:pt-8 sm:pb-28'
          : 'pt-2 pb-[calc(var(--hud-bottom-inset)+5.5rem)] sm:pt-16 sm:pb-28'
      }`}
    >
      <AnimatePresence mode="wait">
        {/* ── ACT I: DISCOVER CAPE TOWN (0.00 – 0.20) ────────────────── */}
        {isAct1 && (
          <motion.div
            key="scene-act-1"
            initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
            className="max-w-2xl xl:max-w-[46rem]"
          >
            {/* Provenance badges */}
            <div className="mb-2 sm:mb-3 pr-14 sm:pr-0 flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/35 bg-primary-500/10 px-2.5 py-1 sm:px-3 sm:py-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-primary-200 backdrop-blur-sm">
                <ShieldCheck className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
                Cape Town open spatial data
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-cyan-500/30 bg-accent-cyan-500/10 px-2.5 py-1 sm:px-3 sm:py-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-accent-cyan-200 backdrop-blur-sm">
                Advisory analysis · not a statutory determination
              </span>
            </div>

            {/* Locked Hero Headline & Conversion CTAs */}
            <HeroCopy />

            {/* Waypoint flight chips */}
            <div
              className="mt-3 sm:mt-8 flex flex-wrap gap-1.5 sm:gap-2"
              role="group"
              aria-label="Urban intelligence inspect points"
            >
              {HERO_INSPECT_POINTS.map((p) => {
                const isSelected = activePointId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setActivePointId((prev) => (prev === p.id ? null : p.id));
                      onWaypointSelect?.({
                        lng: p.coordinates[0],
                        lat: p.coordinates[1],
                        zoom: p.zoom,
                        pitch: p.pitch,
                        bearing: p.bearing,
                      });
                    }}
                    aria-pressed={isSelected}
                    className={`inline-flex min-h-[44px] items-center gap-1 sm:gap-1.5 rounded-full border px-2.5 py-1 sm:px-3.5 sm:py-1.5 text-[10px] sm:text-[11px] font-semibold uppercase tracking-wide sm:tracking-wider backdrop-blur-md transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      isSelected
                        ? 'border-primary-500/60 bg-primary-500/20 text-primary-100'
                        : 'border-surface-50/15 bg-surface-950/60 text-surface-200 hover:border-primary-500/50 hover:bg-primary-500/20 hover:text-white'
                    }`}
                  >
                    <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
                    {p.label}
                    <span className="text-primary-400">{p.stat}</span>
                  </button>
                );
              })}
            </div>

            {/* Inspect-point detail card */}
            {activePoint && (
              <motion.aside
                role="status"
                aria-live="polite"
                key={activePoint.id}
                initial={{ opacity: 0, y: 10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.25 }}
                className="relative z-[3] mt-4 max-w-xl rounded-2xl border border-primary-500/30 bg-surface-950/90 p-5 shadow-2xl backdrop-blur-xl"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-primary-300">
                      <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
                      {activePoint.label}
                    </p>
                    <h2 className="text-base font-bold text-white">{activePoint.heading}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivePointId(null)}
                    aria-label={`Close ${activePoint.label} inspect card`}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-surface-50/10 bg-surface-800/60 p-2 text-surface-200 transition-colors hover:bg-surface-700/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-surface-200">
                  {activePoint.body}
                </p>
                <div className="mt-3 rounded-xl border border-surface-50/10 bg-surface-900/70 px-4 py-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-primary-300">
                    {activePoint.stat}
                  </div>
                  <div className="text-sm text-surface-200">{activePoint.statLabel}</div>
                  <div className="mt-1 text-[11px] italic text-surface-400">
                    Illustrative overlay on public data. Figures are advisory estimates under CoCT
                    FY2026/27 post-SAPOA uniform rating factors — verify against the CoCT Valuation
                    Roll.
                  </div>
                </div>
                <LiveFiguresButton pointId={activePoint.id} />
              </motion.aside>
            )}
          </motion.div>
        )}

        {/* ── ACT II: REVEAL THE LAND (0.20 – 0.40) ──────────────────── */}
        {isAct2 && (
          <motion.div
            key="scene-act-2"
            initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
            className="max-w-xl rounded-3xl border border-primary-500/30 bg-surface-950/85 p-6 shadow-2xl backdrop-blur-xl sm:p-8"
          >
            <div className="mb-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-cyan-500/40 bg-accent-cyan-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-accent-cyan-300">
                <Mountain className="h-3 w-3" aria-hidden="true" />
                AWS Terrarium Elevation (1,085m)
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-50/15 bg-surface-900/60 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-surface-300">
                <Building2 className="h-3 w-3" aria-hidden="true" />
                OpenFreeMap 3D Massing
              </span>
            </div>

            <h2 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Physical Topography & Urban Massing
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-surface-200">
              Cape Town&apos;s urban form is carved by the Table Mountain ridge and surrounding
              Atlantic coastlines. CapeWise overlays genuine elevation meshes with extruded 3D
              building masses to model slope gradients, shadow profiles, and natural stormwater
              catchments.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-surface-50/10 bg-surface-900/70 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-primary-300">
                  Elevation Mesh
                </div>
                <div className="mt-1 text-base font-bold text-white">Table Mountain</div>
                <div className="text-xs text-surface-400">1,085m statutory peak</div>
              </div>

              <div className="rounded-xl border border-surface-50/10 bg-surface-900/70 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-primary-300">
                  Vector Heights
                </div>
                <div className="mt-1 text-base font-bold text-white">CBD Skyline</div>
                <div className="text-xs text-surface-400">Real building footprints</div>
              </div>
            </div>
          </motion.div>
        )}

        {/* ── ACT III: BYLAWS & URBAN CORRIDORS (0.40 – 0.60) ────────── */}
        {isAct3 && (
          <motion.div
            key="scene-act-3"
            initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
            className="max-w-xl rounded-3xl border border-accent-emerald-500/30 bg-surface-950/85 p-6 shadow-2xl backdrop-blur-xl sm:p-8"
          >
            <div className="mb-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-emerald-500/40 bg-accent-emerald-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-accent-emerald-300">
                <Briefcase className="h-3 w-3" aria-hidden="true" />
                CoCT Planning By-Law (DMS 2015)
              </span>
            </div>

            <h2 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Statutory Zoning & Infrastructure Fabrics
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-surface-200">
              Every parcel in the City of Cape Town belongs to a codified planning zone. CapeWise
              renders primary rights and development envelopes across mixed-use, commercial, and
              residential corridors.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent-amber-500/30 bg-accent-amber-500/15 px-2.5 py-1 text-xs font-semibold text-accent-amber-200">
                MU Mixed Use
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent-emerald-500/30 bg-accent-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-accent-emerald-200">
                GB1 General Business
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent-cyan-500/30 bg-accent-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-accent-cyan-200">
                GR1 General Residential
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary-500/30 bg-primary-500/15 px-2.5 py-1 text-xs font-semibold text-primary-200">
                SR2 Single Residential
              </span>
            </div>

            <div className="mt-5">
              <a
                href="/app/map?dataset=cct-zoning-dms"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-lg transition-all hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Inspect Zoning on Live Map
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </motion.div>
        )}

        {/* ── ACT IV: IN-SITU PROPERTY DUE DILIGENCE (0.60 – 0.80) ────── */}
        {isAct4 && (
          <motion.div
            key="scene-act-4"
            initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
            className="max-w-xl rounded-3xl border border-primary-500/40 bg-surface-950/90 p-6 shadow-2xl backdrop-blur-xl sm:p-8"
          >
            <div className="mb-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary-200">
                <Calculator className="h-3 w-3" aria-hidden="true" />
                Live Geodesic Analysis (Turf.js)
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-50/15 bg-surface-900/60 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-surface-300">
                Erf 1029 Gardens
              </span>
            </div>

            <h2 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Target Property Due Diligence
            </h2>

            <p className="mt-2 text-sm leading-relaxed text-surface-200">
              The camera settles over Erf 1029 (Gardens), establishing a real 500m geodesic buffer
              to screen transport nodes, civic amenities, and municipal property rates under the
              CoCT FY2026/27 post-SAPOA uniform rating factors.
            </p>

            <div className="mt-4 rounded-2xl border border-surface-50/10 bg-surface-900/80 p-4">
              <div className="flex items-center justify-between border-b border-surface-50/10 pb-2.5">
                <span className="text-xs text-surface-300">Advisory Valuation</span>
                <span className="font-mono text-sm font-bold text-white">R 4,850,000</span>
              </div>
              <div className="flex items-center justify-between border-b border-surface-50/10 py-2.5">
                <span className="text-xs text-surface-300">Zoning Scheme</span>
                <span className="font-mono text-xs font-semibold text-accent-cyan-300">
                  GR1 (General Residential)
                </span>
              </div>
              <div className="flex items-center justify-between pt-2.5">
                <span className="text-xs text-surface-300">Modeled Monthly Rates</span>
                {gardensRate ? (
                  <span className="font-mono text-sm font-bold text-state-success">
                    R {gardensRate.monthlyRatesZar.toFixed(2)}/mo
                  </span>
                ) : gardensRateFailed ? (
                  <span className="font-mono text-xs font-semibold text-state-warning">
                    Unavailable — see /rates
                  </span>
                ) : (
                  <span className="font-mono text-xs text-surface-300">Calculating…</span>
                )}
              </div>
            </div>

            <p className="mt-3 text-[11px] italic text-surface-400">
              Figures model CoCT FY2026/27 post-SAPOA uniform residential rating factors (including
              the R 620,000 statutory exemption). Verify against the formal City Valuation Roll.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
