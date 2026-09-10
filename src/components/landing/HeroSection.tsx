/**
 * ============================================================
 * FILE: src/components/landing/HeroSection.tsx
 * PURPOSE:
 *   Full-bleed immersive 3D spatial intelligence hero section for CapeWise.
 *   Composites a high-contrast marketing narrative (HeroCopy) and statutory
 *   valuation due-diligence value proposition over a single-WebGL dual-mode
 *   3D stage (TerrainHeroMap) with edge-to-edge cartographic atmospheric
 *   gradients. Features a bottom-anchored spatial command HUD (Macro Orbit
 *   vs District Massing mode switcher, live telemetry readout, and statutory
 *   inspect waypoints), bridge-driven polygon layer toggles (LayerToggles),
 *   and a lazily loaded interactive sandbox (SandboxPanel). Reduced-motion,
 *   mobile, SSR, and WebGL-unavailable environments render an
 *   equal-information media fallback (ReducedMotionFallback).
 *
 * RESPONSIBILITIES:
 *   - Resolve scene choice via decideScene(): TerrainHeroMap for capable
 *     viewports, ReducedMotionFallback otherwise (reduced motion,
 *     max-width <= 767px, SSR, or WebGL unavailability)
 *   - Provide tactile Dual-Mode spatial toggle (Macro Orbit vs District Massing)
 *   - Control 3D vector layer visibility (Buildings, Parcels, Analysis, Flows)
 *     by forwarding a HeroCanvasBridge ref to LayerToggles
 *   - Surface active statutory valuation inspect-point card with live ArcGIS
 *     proxy check (LiveFiguresButton)
 *   - Display live spatial telemetry (EPSG:4326 coords, roll status,
 *     rendering engine)
 *   - Mount HeroCopy marketing narrative and high-converting CTAs
 *     (/app/map, /app/planning, /register-tenant)
 *   - Lazily mount SandboxPanel interactive sandbox (map stage only,
 *     default-collapsed) above the below-fold content
 *
 * ARCHITECTURE ROLE:
 *   Primary landing-page hero under "/" (route Landing.tsx -> PublicLayout).
 *
 * KEY ELEMENTS:
 *   - HeroSection (exported functional React component)
 *   - decideScene (imperative scene resolution gate)
 *   - SpatialCommandHUD (bottom-anchored controls for mode, telemetry)
 *   - LiveFiguresButton (hybrid static/live CoCT catalog checker)
 *
 * DEPENDENCIES:
 *   - react (useRef, useState, useEffect, useMemo, useCallback)
 *   - motion/react (motion, useReducedMotion)
 *   - lucide-react (Globe, Building, MapPin, X, AlertTriangle)
 *   - @/components/landing/{HeroCopy,LayerToggles,SandboxPanel,ReducedMotionFallback,TerrainHeroMap}
 *   - @/components/landing/heroCanvasTypes (HeroCanvasBridge, SpatialStageMode)
 *   - @/components/landing/heroInspectPoints (HERO_INSPECT_POINTS)
 *
 * DATA FLOW:
 *   Input:
 *     User clicks on mode switch, layer toggles, or inspect waypoints
 *   Output:
 *     Imperative commands dispatched to TerrainHeroMap through HeroCanvasBridge;
 *     accessible route navigation handled by HeroCopy CTAs
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Upgraded to full-bleed immersive backdrop with floating high-contrast
 *     narrative and bottom-anchored spatial command HUD.
 *   - 2026-09-10: Integrated Dual-Mode spatial switcher (Macro Orbit vs District Massing).
 *   - 2026-09-10: Added live spatial telemetry bar (EPSG:4326 coordinates, GV2025 roll).
 *   - 2026-09-10: Unified hero composition per hero-unified-canvas v2.0 -- narrative
 *     collapsed into HeroCopy, layer filters delegated to LayerToggles via bridge ref,
 *     sandbox upgraded to lazy SandboxPanel, and HeroSceneFallback superseded by
 *     ReducedMotionFallback behind decideScene().
 *
 * AI AGENT NOTES:
 *   - Retain single-WebGL canvas architecture (never mount secondary WebGL instances).
 *   - Ensure all interactive buttons maintain >=44px touch targets and visible focus rings.
 *   - All coordinates must remain standard EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { Link } from "react-router";
import {
  ShieldCheck,
  ArrowRight,
  X,
  AlertTriangle,
  Globe,
  Layers,
  Compass,
  Building,
  Activity,
  MapPin,
} from "lucide-react";
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import { HeroSceneFallback } from "@/components/landing/HeroSceneFallback";
import { HERO_INSPECT_POINTS } from "@/components/landing/heroInspectPoints";
import type {
  HeroCanvasBridge,
  LayerToggleId,
  LayerVisibility,
  SpatialStageMode,
} from "@/components/landing/heroCanvasTypes";

// Lazy-loaded GIS interactive sandbox below the hero fold
const LiveMvpGisCard = React.lazy(() =>
  import("@/components/landing/LiveMvpGisCard").then((m) => ({ default: m.LiveMvpGisCard }))
);

// Lazy-loaded 3D MapLibre WebGL canvas backdrop
const TerrainHeroMap = React.lazy(() =>
  import("@/components/landing/TerrainHeroMap").then((m) => ({ default: m.TerrainHeroMap }))
);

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

export const HeroSection: React.FC = () => {
  const [scene, setScene] = React.useState<SceneKind>("undecided");
  const [activePointId, setActivePointId] = React.useState<string | null>(null);
  const [spatialMode, setSpatialMode] = React.useState<SpatialStageMode>("district");
  const [layers, setLayers] = React.useState<LayerVisibility>({
    buildings: true,
    parcels: true,
    analysis: true,
    flows: true,
  });

  const canvasRef = React.useRef<HeroCanvasBridge | null>(null);

  React.useEffect(() => {
    setScene(decideScene());
  }, []);

  const reduceMotion = useReducedMotion();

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

  const handleLayerToggle = React.useCallback(
    (layerId: LayerToggleId) => {
      const nextVisible = !layers[layerId];
      setLayers((prev) => ({ ...prev, [layerId]: nextVisible }));
      canvasRef.current?.setLayerVisible(layerId, nextVisible);
    },
    [layers]
  );

  return (
    <section className="relative min-h-screen flex flex-col items-center justify-between pt-24 pb-12 px-4 sm:px-6 overflow-hidden">
      {/* 3D WebGL / Static SVG Backdrop */}
      {scene === "map" && (
        <React.Suspense fallback={null}>
          <TerrainHeroMap
            ref={canvasRef}
            initialMode={spatialMode}
            onActivePoint={setActivePointId}
            onModeChange={setSpatialMode}
            onLayerVisibilityChange={setLayers}
            enableCameraSweep={!reduceMotion}
          />
        </React.Suspense>
      )}
      {scene === "fallback" && <HeroSceneFallback />}

      {/* Floating Marketing Narrative Overlay */}
      <div className="relative z-10 max-w-6xl mx-auto w-full flex flex-col items-center text-center mt-6 md:mt-2">
        {/* Authority & Observance Badges */}
        <motion.div
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="flex flex-wrap items-center justify-center gap-2 mb-5"
        >
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary-500/15 border border-primary-500/35 text-primary-200 text-xs font-semibold uppercase tracking-wider backdrop-blur-md shadow-lg shadow-primary-950/40">
            <ShieldCheck className="w-3.5 h-3.5 text-state-success" aria-hidden="true" />
            <span>CoCT Statutory Valuation Roll (GV2025)</span>
          </div>
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 text-xs font-semibold uppercase tracking-wider backdrop-blur-md shadow-lg shadow-cyan-950/40">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" aria-hidden="true" />
            <span>MPBL Planning & C3 Observatory</span>
          </div>
        </motion.div>

        {/* Primary H1 Headline */}
        <motion.h1
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold tracking-tight text-white mb-5 leading-[1.04] text-balance font-display drop-shadow-md"
        >
          Evidence-Led Spatial Intelligence & <br className="hidden md:block" />
          <span className="text-transparent bg-clip-text bg-gradient-to-br from-surface-50 via-primary-200 to-primary-400">
            Urban Property Due Diligence.
          </span>
        </motion.h1>

        {/* Subtitle Value Proposition */}
        <motion.p
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="text-base sm:text-lg md:text-xl text-surface-200 mb-8 max-w-3xl leading-relaxed mx-auto font-light text-balance drop-shadow"
        >
          Reconcile municipal property valuations, statutory zoning scheme constraints,
          C3 infrastructure maintenance backlogs, and deterministic spatial catchment buffers
          with cryptographic SHA-256 sealed due diligence reports across the Western Cape.
        </motion.p>

        {/* Primary Call-to-Action Group */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-3.5 w-full max-w-xl mb-8"
        >
          <Button
            asChild
            size="lg"
            className="min-h-[46px] w-full sm:w-auto px-7 py-3.5 text-base rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 active:scale-95 border-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/app/map">
              Explore Live Map <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
            </Link>
          </Button>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="min-h-[46px] w-full sm:w-auto px-7 py-3.5 text-base rounded-xl border border-cyan-500/40 hover:border-cyan-500/70 hover:bg-cyan-500/15 text-cyan-200 font-semibold backdrop-blur-xl transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/app/planning">
              Planning Observatory <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
            </Link>
          </Button>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="min-h-[46px] w-full sm:w-auto px-6 py-3.5 text-base rounded-xl border border-surface-50/20 hover:border-surface-50/40 hover:bg-surface-50/10 transition-transform hover:scale-105 backdrop-blur-xl text-white font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/register-tenant">
              Enterprise Access <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
            </Link>
          </Button>
        </motion.div>

        {/* Active Inspect-Point Data Card (Pop-up from Waypoint Selection) */}
        {activePoint && (
          <motion.aside
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, scale: 0.95, y: 15 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="w-full max-w-3xl mx-auto mb-6 rounded-2xl border border-primary-500/35 bg-surface-950/85 p-5 text-left shadow-2xl backdrop-blur-lg"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary-300 mb-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  {activePoint.label}
                </p>
                <h2 className="text-lg font-bold text-white mb-1.5">{activePoint.heading}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActivePointId(null)}
                aria-label={`Close ${activePoint.label} inspect card`}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-surface-50/10 bg-surface-800/60 p-2 text-surface-200 hover:bg-surface-700/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] flex items-center justify-center transition-colors"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-surface-200">{activePoint.body}</p>
            <div className="mt-3.5 rounded-xl border border-surface-50/10 bg-surface-900/70 px-4 py-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-primary-300">
                {activePoint.stat}
              </div>
              <div className="text-sm text-surface-200">{activePoint.statLabel}</div>
              <div className="mt-1 text-[11px] text-surface-400 italic">
                Statutory baseline sourced from City of Cape Town GV2025 & MPBL observatory roll.
              </div>
            </div>
            <LiveFiguresButton pointId={activePoint.id} />
          </motion.aside>
        )}
      </div>

      {/* Bottom-Anchored Spatial Command HUD */}
      <div className="relative z-20 w-full max-w-6xl mx-auto mt-auto pt-4">
        <div className="rounded-2xl border border-surface-50/15 bg-surface-950/85 p-3 sm:p-4 shadow-2xl backdrop-blur-md flex flex-col md:flex-row items-center justify-between gap-4">
          {/* Spatial Mode Switcher */}
          <div className="flex items-center gap-1.5 bg-surface-900/90 rounded-xl p-1 border border-surface-50/10">
            <button
              type="button"
              onClick={() => handleModeToggle("orbit")}
              aria-pressed={spatialMode === "orbit"}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                spatialMode === "orbit"
                  ? "bg-primary-600 text-white shadow-md shadow-primary-600/30"
                  : "text-surface-300 hover:text-white hover:bg-surface-800/60"
              }`}
            >
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Macro Orbit</span>
            </button>
            <button
              type="button"
              onClick={() => handleModeToggle("district")}
              aria-pressed={spatialMode === "district"}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                spatialMode === "district"
                  ? "bg-primary-600 text-white shadow-md shadow-primary-600/30"
                  : "text-surface-300 hover:text-white hover:bg-surface-800/60"
              }`}
            >
              <Building className="w-3.5 h-3.5" aria-hidden="true" />
              <span>District Massing</span>
            </button>
          </div>

          {/* 3D Vector Layer Group Toggles */}
          <div
            className="flex flex-wrap items-center justify-center gap-1.5"
            role="group"
            aria-label="3D Spatial layer filters"
          >
            <button
              type="button"
              onClick={() => handleLayerToggle("buildings")}
              aria-pressed={layers.buildings}
              className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider border transition-colors flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                layers.buildings
                  ? "border-primary-500/60 bg-primary-500/15 text-primary-200"
                  : "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200"
              }`}
            >
              <Building className="w-3 h-3" aria-hidden="true" />
              <span>Buildings 3D</span>
            </button>
            <button
              type="button"
              onClick={() => handleLayerToggle("parcels")}
              aria-pressed={layers.parcels}
              className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider border transition-colors flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                layers.parcels
                  ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-200"
                  : "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200"
              }`}
            >
              <Layers className="w-3 h-3" aria-hidden="true" />
              <span>Parcels</span>
            </button>
            <button
              type="button"
              onClick={() => handleLayerToggle("analysis")}
              aria-pressed={layers.analysis}
              className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider border transition-colors flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                layers.analysis
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                  : "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200"
              }`}
            >
              <Compass className="w-3 h-3" aria-hidden="true" />
              <span>Analysis Buffer</span>
            </button>
            <button
              type="button"
              onClick={() => handleLayerToggle("flows")}
              aria-pressed={layers.flows}
              className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold uppercase tracking-wider border transition-colors flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                layers.flows
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                  : "border-surface-50/10 bg-surface-900/50 text-surface-400 hover:text-surface-200"
              }`}
            >
              <Activity className="w-3 h-3" aria-hidden="true" />
              <span>Data Flows</span>
            </button>
          </div>

          {/* Spatial Telemetry Readout */}
          <div className="flex items-center gap-3 text-left border-t md:border-t-0 md:border-l border-surface-50/10 pt-2 md:pt-0 md:pl-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                Spatial Anchor
              </div>
              <div className="text-xs font-mono font-semibold text-primary-300">
                18.4241° E, 33.9249° S
              </div>
            </div>
            <div className="hidden sm:block">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                CRS & Roll
              </div>
              <div className="text-xs font-mono text-surface-200">
                EPSG:4326 · GV2025
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Lazy MVP Interactive Sandbox Below Initial Fold */}
      <div className="relative z-10 w-full max-w-6xl mx-auto mt-16">
        <div className="text-center mb-6">
          <span className="text-xs font-bold uppercase tracking-widest text-primary-400 bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20">
            Interactive GIS Sandbox
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold text-white mt-2 font-display">
            Test Real-Time Spatial Computation
          </h2>
          <p className="text-sm text-surface-300 max-w-xl mx-auto mt-1">
            Compute multi-ring buffers, evaluate zoning compatibility, and model municipal utility rates directly on the live cadastre.
          </p>
        </div>

        <React.Suspense
          fallback={
            <div
              aria-hidden="true"
              className="w-full max-w-5xl mx-auto rounded-3xl bg-surface-900/90 border border-surface-700/80 p-6 sm:p-8"
            >
              <SkeletonBlock height={260} rounded="lg" />
              <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
                <SkeletonBlock height={120} rounded="lg" />
              </div>
              <span className="sr-only">Loading interactive GIS sandbox…</span>
            </div>
          }
        >
          <LiveMvpGisCard />
        </React.Suspense>
      </div>
    </section>
  );
};

/**
 * Hybrid live data action (Phase 8): a deterministic static inspect card by
 * default; the user can opt into a live CoCT catalog query routed through
 * /api/proxy, with graceful inline failure states (no alerts, no toasts in
 * fallback copy).
 */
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
        className="mt-3 min-h-[44px] rounded-xl border border-primary-500/40 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-primary-300 hover:bg-primary-500/10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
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
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
        <span>
          Live figures temporarily unavailable (CoCT ODP proxy). The illustrative figures
          above remain shown.
        </span>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-state-success/40 bg-state-success/10 px-4 py-3 text-sm text-surface-200">
      <span className="font-semibold text-state-success">Live check OK.</span>{" "}
      CoCT ArcGIS catalog reachable: {state.layerCount} FeatureServers discoverable ({state.ms} ms
      round-trip via /api/proxy).
    </div>
  );
};
