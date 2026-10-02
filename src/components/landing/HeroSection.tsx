/**
 * ============================================================
 * FILE: src/components/landing/HeroSection.tsx
 * PURPOSE:
 *   Full-bleed immersive 3D spatial intelligence hero section for CapeWise.
 *   Composites a split-layout marketing narrative (left 42%, right 58% map)
 *   over a single-WebGL MapLibre GL canvas (TerrainHeroMap) with pitched
 *   terrain, building extrusions, parcel fills, analysis rings, and animated
 *   flow arcs. Features a floating glass left panel with headline, CTAs, and
 *   statutory authority badges, plus a bottom-anchored spatial command HUD
 *   (mode switcher, layer toggles, live telemetry). Reduced-motion, mobile,
 *   SSR, and WebGL-unavailable environments render an equal-information static
 *   SVG fallback (ReducedMotionFallback).
 *
 * RESPONSIBILITIES:
 *   - Resolve scene choice via decideScene(): TerrainHeroMap for capable
 *     viewports, ReducedMotionFallback otherwise
 *   - Provide Dual-Mode spatial toggle (Macro Orbit vs District Massing)
 *   - Control 3D vector layer visibility (Buildings, Parcels, Analysis, Flows)
 *     via bridge ref forwarded to LayerToggles
 *   - Surface active statutory valuation inspect-point card with live CoCT check
 *   - Display live spatial telemetry (EPSG:4326 coords, GV2025 roll, render engine)
 *   - Mount HeroCopy marketing narrative split left on desktop, stacked on mobile
 *   - Lazily mount SandboxPanel interactive sandbox below the fold
 *
 * ARCHITECTURE ROLE:
 *   Primary landing-page hero under "/" (route Landing.tsx -> PublicLayout).
 *   Single WebGL canvas constraint: TerrainHeroMap is the only map instance.
 *
 * KEY ELEMENTS:
 *   - HeroSection (exported functional React component)
 *   - decideScene (imperative scene resolution gate)
 *   - SpatialCommandHUD (bottom-anchored mode + layer + telemetry bar)
 *   - LiveFiguresButton (hybrid static/live CoCT catalog checker)
 *   - InspectCard (active waypoint detail overlay)
 *
 * DEPENDENCIES:
 *   - react (useRef, useState, useEffect, useMemo, useCallback)
 *   - motion/react (motion, useReducedMotion)
 *   - lucide-react (Globe, Building2, MapPin, X, AlertTriangle, ShieldCheck,
 *     ArrowRight, Layers, Compass, Activity)
 *   - react-router (Link)
 *   - @/components/ui/Button
 *   - @/components/ui/SkeletonBlock
 *   - @/components/landing/{LayerToggles, ReducedMotionFallback,
 *     TerrainHeroMap, LiveMvpGisCard} (all heavy canvases React.lazy)
 *   - @/components/landing/heroCanvasTypes (HeroCanvasBridge, SpatialStageMode)
 *   - @/components/landing/heroInspectPoints (HERO_INSPECT_POINTS)
 *
 * DATA FLOW:
 *   Input:
 *     User interactions: mode switch, layer toggles, inspect waypoints
 *   Output:
 *     Imperative commands dispatched to TerrainHeroMap through HeroCanvasBridge;
 *     accessible route navigation via HeroCopy and CTA Link components
 *
 * CHANGE NOTES:
 *   - 2026-10-02: hero copy rewritten to lead with the actual job-to-be-done
 *     ("Search an erf. Understand its place in Cape Town.") instead of generic
 *     jargon; secondary CTA now routes to /register-tenant (the previous
 *     /app/planning target is behind RequireAuth and dead-ends for visitors);
 *     eyebrow no longer claims the unverified "MPBL Planning & C3 Observatory";
 *     H1 uses text-surface-50 instead of text-white (AGENTS.md §9).
 *   - 2026-09-10: Full redesign — split-layout with left narrative panel, right
 *     map canvas, bottom spatial command HUD, floating inspect cards.
 *   - 2026-09-10: Fixed all broken imports: ShieldCheck, ArrowRight, Button,
 *     Link, SkeletonBlock, Layers, Compass, Activity, LiveMvpGisCard.
 *   - 2026-09-10: Added layers state + handleLayerToggle (were declared in JSX
 *     but never initialised — compilation error fixed).
 *   - 2026-09-10: Unified hero composition per hero-unified-canvas v2.0 —
 *     narrative collapsed into HeroCopy, layer filters delegated to LayerToggles
 *     via bridge ref, sandbox upgraded to lazy SandboxPanel.
 *   - 2026-09-16 perf: scene decision deferred to requestIdleCallback (timeout
 *     1500ms) so the MapLibre chunk never contends with LCP; LiveMvpGisCard
 *     mounts only when the sandbox scrolls near (IntersectionObserver, 400px
 *     rootMargin) with a size-stable skeleton; removed the unused SandboxPanel
 *     lazy const.
 *   - 2026-09-16 a11y: inspect-point chips 36px→44px min-height, layer filter
 *     chips 40px→44px (WCAG 2.5.8 target size).
 *
 * AI AGENT NOTES:
 *   - Single WebGL canvas: never mount a second MapLibre/WebGL instance here.
 *   - All interactive buttons: >=44px touch targets + visible focus rings.
 *   - EPSG:4326 coordinates: [longitude, latitude] order always.
 *   - Do not hardcode CoCT rate factors (AGENTS.md §5 P0 TRUST rule).
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Globe,
  Building2,
  MapPin,
  X,
  AlertTriangle,
  ShieldCheck,
  ArrowRight,
  Layers,
  Compass,
  Activity,
} from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import { LayerToggles } from "@/components/landing/LayerToggles";
import { ReducedMotionFallback } from "@/components/landing/ReducedMotionFallback";
import { LandingMapErrorBoundary } from "@/components/landing/LandingMapErrorBoundary";
import { HERO_INSPECT_POINTS } from "@/components/landing/heroInspectPoints";
import type {
  HeroCanvasBridge,
  LayerToggleId,
  LayerVisibility,
  SpatialStageMode,
} from "@/components/landing/heroCanvasTypes";

// ── Lazy-loaded heavy canvas (MapLibre GL, ~400 kB) ─────────────────────────
const TerrainHeroMap = React.lazy(() =>
  import("@/components/landing/TerrainHeroMap").then((m) => ({
    default: m.TerrainHeroMap,
  }))
);

// ── Lazy-loaded full interactive sandbox card ────────────────────────────────
const LiveMvpGisCard = React.lazy(() =>
  import("@/components/landing/LiveMvpGisCard").then((m) => ({
    default: m.LiveMvpGisCard,
  }))
);

// ── Scene decision gate ──────────────────────────────────────────────────────
type SceneKind = "undecided" | "map" | "fallback";

function decideScene(): "map" | "fallback" {
  if (typeof window === "undefined") return "fallback";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return "fallback";
  if (window.matchMedia("(max-width: 767px)").matches) return "fallback";
  try {
    const c = document.createElement("canvas");
    if (!c.getContext("webgl") && !c.getContext("experimental-webgl")) return "fallback";
  } catch {
    return "fallback";
  }
  return "map";
}

// ── Layer metadata ───────────────────────────────────────────────────────────
const LAYER_META: Array<{
  id: LayerToggleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
  inactiveClass: string;
}> = [
  {
    id: "buildings",
    label: "Buildings 3D",
    icon: Building2,
    activeClass: "border-primary-500/60 bg-primary-500/15 text-primary-200",
    inactiveClass: "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200",
  },
  {
    id: "parcels",
    label: "Parcels",
    icon: Layers,
    activeClass: "border-cyan-500/60 bg-cyan-500/15 text-cyan-200",
    inactiveClass: "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200",
  },
  {
    id: "analysis",
    label: "Analysis",
    icon: Compass,
    activeClass: "border-emerald-500/60 bg-emerald-500/15 text-emerald-200",
    inactiveClass: "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200",
  },
  {
    id: "flows",
    label: "Data Flows",
    icon: Activity,
    activeClass: "border-amber-500/60 bg-amber-500/15 text-amber-200",
    inactiveClass: "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200",
  },
];

// ── Main Component ───────────────────────────────────────────────────────────
export const HeroSection: React.FC = () => {
  const [scene, setScene] = React.useState<SceneKind>("undecided");
  const [activePointId, setActivePointId] = React.useState<string | null>(null);
  const [spatialMode, setSpatialMode] = React.useState<SpatialStageMode>("district");
  const [mapReady, setMapReady] = React.useState(false);
  const [layers, setLayers] = React.useState<LayerVisibility>({
    buildings: true,
    parcels: true,
    analysis: true,
    flows: true,
  });

  const canvasRef = React.useRef<HeroCanvasBridge | null>(null);
  const reduceMotion = useReducedMotion();
  // Below-the-fold sandbox mounts only when scrolled near (IntersectionObserver)
  // so its Turf/motion chunk never contends with LCP/TBT on initial paint.
  const [sandboxNear, setSandboxNear] = React.useState(false);
  const sandboxRef = React.useRef<HTMLDivElement | null>(null);

  // Perf (2026-09-16): resolve the WebGL scene on the first idle frame — not
  // synchronously after paint — so the ~400kB MapLibre chunk + tile fetches
  // never contend with FCP/LCP. Timeout keeps it bounded on busy main threads.
  React.useEffect(() => {
    if (typeof window === "undefined") {
      setScene("fallback");
      return;
    }
    const decide = () => setScene(decideScene());
    if ("requestIdleCallback" in window) {
      const handle = (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(decide, { timeout: 1500 });
      return () => {
        if ("cancelIdleCallback" in window) {
          (window as unknown as { cancelIdleCallback: (h: number) => void }).cancelIdleCallback(handle);
        }
      };
    }
    const timer = setTimeout(decide, 300);
    return () => clearTimeout(timer);
  }, []);

  React.useEffect(() => {
    const el = sandboxRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setSandboxNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSandboxNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const activePoint = React.useMemo(
    () => HERO_INSPECT_POINTS.find((p) => p.id === activePointId) ?? null,
    [activePointId]
  );

  const handleModeToggle = React.useCallback(
    (newMode: SpatialStageMode) => {
      setSpatialMode(newMode);
      canvasRef.current?.setSpatialMode(newMode);
    },
    []
  );

  const handleLayerToggle = React.useCallback((id: LayerToggleId) => {
    setLayers((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      canvasRef.current?.setLayerVisible(id, next[id]);
      return next;
    });
  }, []);

  const activeBridge = React.useMemo<HeroCanvasBridge | null>(() => {
    if (!mapReady || !canvasRef.current) return null;
    return {
      ...canvasRef.current,
      layers,
      setLayerVisible: (id: LayerToggleId, visible: boolean) => {
        setLayers((prev) => ({ ...prev, [id]: visible }));
        canvasRef.current?.setLayerVisible(id, visible);
      },
    };
  }, [mapReady, layers]);

  return (
    <section
      className="relative min-h-screen w-full overflow-hidden bg-surface-950"
      aria-label="CapeWise spatial intelligence hero"
    >
      {/* ── Full-bleed 3D canvas backdrop ──────────────────────────────── */}
      {scene === "map" && (
        <LandingMapErrorBoundary
          name="HeroSection:TerrainHeroMap"
          fallback={
            <div className="absolute inset-0">
              <ReducedMotionFallback points={HERO_INSPECT_POINTS} />
            </div>
          }
        >
          <React.Suspense fallback={null}>
            <TerrainHeroMap
              ref={canvasRef}
              initialMode={spatialMode}
              onReady={() => setMapReady(true)}
              onActivePoint={setActivePointId}
              onModeChange={setSpatialMode}
              enableCameraSweep={!reduceMotion}
            />
          </React.Suspense>
        </LandingMapErrorBoundary>
      )}
      {scene === "fallback" && (
        <div className="absolute inset-0">
          <ReducedMotionFallback points={HERO_INSPECT_POINTS} />
        </div>
      )}

      {/* ── Atmosphere gradient overlays ───────────────────────────────── */}
      <div
        className="pointer-events-none absolute inset-0 z-[1]"
        aria-hidden="true"
      >
        {/* Left edge fade — makes text panel readable over the map */}
        <div className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-surface-950/95 via-surface-950/60 to-transparent" />
        {/* Bottom vignette — grounds the HUD */}
        <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-surface-950/90 to-transparent" />
        {/* Top vignette — softens header transition */}
        <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-surface-950/70 to-transparent" />
      </div>

      {/* ── Main content layer ─────────────────────────────────────────── */}
      <div className="relative z-[2] flex min-h-screen flex-col">
        {/* ── Left narrative panel (desktop 42%, mobile full) ──── */}
        <div className="flex flex-1 flex-col justify-center px-6 pt-28 pb-8 sm:px-10 md:px-14 lg:px-20 max-w-2xl xl:max-w-[46rem]">

          {/* Statutory authority badges */}
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.05, duration: 0.5 }}
            className="mb-6 flex flex-wrap items-center gap-2"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/35 bg-primary-500/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-primary-200 backdrop-blur-sm">
              <ShieldCheck className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
              CoCT Statutory Valuation Roll — GV2025
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-200 backdrop-blur-sm">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" aria-hidden="true" />
              City of Cape Town · WGS84 EPSG:4326
            </span>
          </motion.div>

          {/* Primary H1 */}
          <motion.h1
            initial={reduceMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.1, duration: 0.6 }}
            className="mb-5 font-display text-4xl font-extrabold leading-[1.04] tracking-tight text-balance text-surface-50 drop-shadow-lg sm:text-5xl lg:text-6xl xl:text-[4.25rem]"
          >
            Search an erf. Understand{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-br from-primary-200 via-primary-400 to-cyan-400">
              its place in Cape Town.
            </span>
          </motion.h1>

          {/* Subtitle */}
          <motion.p
            initial={reduceMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.2, duration: 0.5 }}
            className="mb-8 max-w-xl text-base font-light leading-relaxed text-balance text-surface-200 sm:text-lg drop-shadow"
          >
            Cadastral records, zoning and statutory rates for the City of Cape
            Town on one live map — with the buffers, envelopes and context that
            turn a record into a decision.
          </motion.p>

          {/* CTA group */}
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.3, duration: 0.5 }}
            className="flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <Button
              asChild
              size="lg"
              className="min-h-[48px] rounded-xl border-0 bg-primary-600 px-7 py-3.5 text-base font-bold text-surface-50 shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Link to="/app/map">
                Launch Live Map Workspace
                <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="min-h-[48px] rounded-xl border border-cyan-500/40 px-7 py-3.5 text-base font-semibold text-cyan-200 backdrop-blur-xl transition-transform hover:scale-105 hover:border-cyan-500/70 hover:bg-cyan-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Link to="/register-tenant">
                Start free
                <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </motion.div>

          {/* Inspect-point waypoint chips */}
          <motion.div
            role="group"
            aria-label="Urban intelligence inspect points"
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.45, duration: 0.5 }}
            className="mt-8 flex flex-wrap gap-2"
          >
            {HERO_INSPECT_POINTS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  setActivePointId((prev) => (prev === p.id ? null : p.id))
                }
                aria-pressed={activePointId === p.id}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wider backdrop-blur-sm transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  activePointId === p.id
                    ? "border-primary-500/60 bg-primary-500/20 text-primary-100"
                    : "border-surface-50/15 bg-surface-950/50 text-surface-300 hover:border-surface-50/30 hover:text-surface-100"
                }`}
              >
                <MapPin className="h-3 w-3" aria-hidden="true" />
                {p.label}
                <span className="text-primary-400">{p.stat}</span>
              </button>
            ))}
          </motion.div>
        </div>

        {/* ── Inspect-point detail card ──────────────────────────── */}
        {activePoint && (
          <motion.aside
            role="status"
            aria-live="polite"
            key={activePoint.id}
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.25 }}
            className="relative z-[3] mx-6 sm:mx-10 md:mx-14 lg:mx-20 mb-4 max-w-xl rounded-2xl border border-primary-500/30 bg-surface-950/90 p-5 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-primary-300">
                  <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
                  {activePoint.label}
                </p>
                <h2 className="text-base font-bold text-surface-50">{activePoint.heading}</h2>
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
                Statutory baseline from City of Cape Town GV2025 &amp; MPBL Observatory.
              </div>
            </div>
            <LiveFiguresButton pointId={activePoint.id} />
          </motion.aside>
        )}

        {/* ── Bottom Spatial Command HUD ─────────────────────────── */}
        <div className="relative z-[3] mx-4 mb-6 mt-auto sm:mx-6">
          <div className="rounded-2xl border border-surface-50/10 bg-surface-950/88 p-3 shadow-2xl backdrop-blur-md sm:p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              {/* Spatial mode switcher */}
              <div
                className="flex items-center gap-1 rounded-xl border border-surface-50/10 bg-surface-900/80 p-1"
                role="group"
                aria-label="Spatial view mode"
              >
                <button
                  type="button"
                  onClick={() => handleModeToggle("orbit")}
                  aria-pressed={spatialMode === "orbit"}
                  className={`flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold uppercase tracking-wider transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    spatialMode === "orbit"
                      ? "bg-primary-600 text-surface-50 shadow-md shadow-primary-600/30"
                      : "text-surface-300 hover:bg-surface-800/60 hover:text-surface-50"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  Macro Orbit
                </button>
                <button
                  type="button"
                  onClick={() => handleModeToggle("district")}
                  aria-pressed={spatialMode === "district"}
                  className={`flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold uppercase tracking-wider transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    spatialMode === "district"
                      ? "bg-primary-600 text-surface-50 shadow-md shadow-primary-600/30"
                      : "text-surface-300 hover:bg-surface-800/60 hover:text-surface-50"
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                  District Massing
                </button>
              </div>

              {/* Layer toggle chips */}
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="3D spatial layer filters"
              >
                {LAYER_META.map(({ id, label, icon: Icon, activeClass, inactiveClass }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleLayerToggle(id)}
                    aria-pressed={layers[id]}
                    className={`flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold uppercase tracking-wider transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      layers[id] ? activeClass : inactiveClass
                    }`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>

              {/* Spatial telemetry readout */}
              <div className="flex items-center gap-4 border-t border-surface-50/10 pt-3 md:border-t-0 md:border-l md:pl-4 md:pt-0">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                    Spatial Anchor
                  </div>
                  <div className="font-mono text-xs font-semibold text-primary-300">
                    18.4241°&thinsp;E · 33.9249°&thinsp;S
                  </div>
                </div>
                <div className="hidden sm:block">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                    CRS &amp; Roll
                  </div>
                  <div className="font-mono text-xs text-surface-200">
                    EPSG:4326 · GV2025
                  </div>
                </div>
                <div className="hidden lg:block">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                    Engine
                  </div>
                  <div className="font-mono text-xs text-surface-200">
                    MapLibre GL 6.6
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Floating layer toggles panel (desktop, top-right) ──────────── */}
      {scene === "map" && activeBridge && (
        <div className="absolute right-6 top-28 z-[3] hidden lg:block">
          <motion.div
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.6, duration: 0.4 }}
          >
            <LayerToggles bridge={activeBridge} />
          </motion.div>
        </div>
      )}

      {/* ── Below-fold: Interactive GIS Sandbox ────────────────────────── */}
      <div ref={sandboxRef} className="relative z-[2] mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <div className="mb-6 text-center">
          <span className="rounded-full border border-primary-500/20 bg-primary-500/10 px-3 py-1 text-xs font-bold uppercase tracking-widest text-primary-400">
            Interactive GIS Sandbox
          </span>
          <h2 className="mt-2 font-display text-2xl font-bold text-surface-50 sm:text-3xl">
            Test Real-Time Spatial Computation
          </h2>
          <p className="mx-auto mt-1 max-w-xl text-sm text-surface-300">
            Compute multi-ring buffers, evaluate zoning compatibility, and model
            municipal utility rates directly on the live cadastre.
          </p>
        </div>

        <React.Suspense
          fallback={
            <div
              aria-hidden="true"
              className="mx-auto w-full max-w-5xl rounded-3xl border border-surface-700/80 bg-surface-900/90 p-6 sm:p-8"
            >
              <SkeletonBlock height={260} rounded="lg" />
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
              </div>
              <span className="sr-only">Loading interactive GIS sandbox…</span>
            </div>
          }
        >
          {sandboxNear ? (
            <LiveMvpGisCard />
          ) : (
            <div
              aria-hidden="true"
              className="mx-auto w-full max-w-5xl rounded-3xl border border-surface-700/80 bg-surface-900/90 p-6 sm:p-8"
            >
              <SkeletonBlock height={260} rounded="lg" />
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
              </div>
              <span className="sr-only">Loading interactive GIS sandbox…</span>
            </div>
          )}
        </React.Suspense>
      </div>
    </section>
  );
};

// ── LiveFiguresButton ────────────────────────────────────────────────────────
const LiveFiguresButton: React.FC<{ pointId: string }> = ({ pointId }) => {
  const [state, setState] = React.useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "ok"; layerCount: number; ms: number }
    | { kind: "error" }
  >({ kind: "idle" });

  const loadLive = React.useCallback(async () => {
    setState({ kind: "loading" });
    const t0 = performance.now();
    try {
      const url = new URL("/api/proxy", window.location.origin);
      url.searchParams.set(
        "url",
        "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services?f=json"
      );
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error(`proxy ${res.status}`);
      const data = (await res.json()) as { services?: unknown[] };
      const layerCount = Array.isArray(data.services) ? data.services.length : 0;
      setState({ kind: "ok", layerCount, ms: Math.round(performance.now() - t0) });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  if (state.kind === "idle") {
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
  if (state.kind === "loading") {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-xl border border-surface-50/10 bg-surface-900/60 px-4 py-3 text-sm text-surface-200">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-500/30 border-t-primary-500" />
        Querying CoCT Open Data catalog via /api/proxy…
      </div>
    );
  }
  if (state.kind === "error") {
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
      <span className="font-semibold text-state-success">Live check OK.</span>{" "}
      CoCT ArcGIS catalog reachable: {state.layerCount} FeatureServers discoverable (
      {state.ms} ms via /api/proxy).
    </div>
  );
};
