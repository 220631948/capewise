/**
 * ============================================================
 * FILE: src/components/landing/SandboxPanel.tsx
 * PURPOSE:
 *   Floating "Property Intelligence Sandbox" overlay for the unified
 *   landing hero. It runs on-demand Turf.js geodesic buffers against the
 *   curated HERO_INSPECT_POINTS waypoints and drives the hero canvas
 *   exclusively through the imperative HeroCanvasBridge, so the overlay
 *   never owns a second MapLibre/WebGL instance.
 *
 * RESPONSIBILITIES:
 *   - Collapsible sandbox pill ("Inspect properties") that expands into
 *     the full panel (default collapsed per hero-unified-canvas spec)
 *   - Waypoint selector (CBD valuation core, Khayelitsha C3, coastal SR1)
 *   - 500m geodesic buffer via Turf.js buffer() with latency readout,
 *     pushed to the canvas as the live analysis ring + camera flyTo
 *   - Parcel inspect readout emitted through bridge.setInspectedFeature
 *
 * ARCHITECTURE ROLE:
 *   Consumed by HeroSection (orchestrator). Receives HeroCanvasBridge from
 *   TerrainHeroMap and is the only landing component that imports
 *   @turf/turf at runtime. Tolerates a null/not-ready bridge (static SVG
 *   fallback path) by disabling actions until the canvas is ready.
 *
 * KEY ELEMENTS:
 *   - SandboxPanel (default export, typed React.FC<SandboxPanelProps>)
 *   - SandboxPanelProps interface (bridge: HeroCanvasBridge | null)
 *   - buildInspectSelection helper (scene fixture -> InspectSelection)
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point), @turf/buffer (modular; never the barrel), lucide-react icons, react
 *   - ./heroCanvasTypes (HeroCanvasBridge, InspectSelection types)
 *   - ./heroInspectPoints (HERO_INSPECT_POINTS, isValidLngLat, type)
 *
 * DATA FLOW:
 *   Input:
 *     bridge: HeroCanvasBridge | null from the hero canvas instance
 *   Output:
 *     setAnalysisRing/clearAnalysisRing + setInspectedFeature + flyTo
 *     calls into the bridge; local buffer latency state for display
 *
 * CHANGE NOTES:
 *   - Turf buffer() returns Feature<Polygon | MultiPolygon> | null; only
 *     Polygon geometry is pushed to setAnalysisRing (MultiPolygon skipped)
 *   - EPSG:4326 [lng, lat] everywhere; null-island guarded before compute
 *   - Inspect readout reuses scene fixture fields as InspectSelection
 *   - 2026-09-16 perf: modular @turf/helpers + @turf/buffer replace the
 *     @turf/turf barrel.
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-* / primary-* / state-* / fynbos-* only; no raw hex;
 *     valid shades 50-950 (AGENTS.md Sec.9)
 *   - All interactive targets >=44px with focus-visible ring; waypoint tabs
 *     carry role=tablist/tab + aria-selected
 *   - No statutory valuation figures (AGENTS.md Sec.5); readout values are
 *     scene fixtures from heroInspectPoints only
 * ============================================================
 */

import React, { useCallback, useMemo, useState } from "react";
// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the landing bundle (LCP/TBT).
import { point } from "@turf/helpers";
import buffer from "@turf/buffer";
import { MapPin, ScanLine, Trash2, X } from "lucide-react";
import type { HeroCanvasBridge, InspectSelection } from "./heroCanvasTypes";
import type { HeroInspectPoint } from "./heroInspectPoints";
import { HERO_INSPECT_POINTS, isValidLngLat } from "./heroInspectPoints";

interface SandboxPanelProps {
  bridge: HeroCanvasBridge | null;
}

/** Scene-fixture readout mapped onto the InspectSelection contract. */
function buildInspectSelection(point: HeroInspectPoint): InspectSelection {
  return {
    erfNo: point.id,
    address: point.heading,
    zoning: point.stat,
    lng: point.coordinates[0],
    lat: point.coordinates[1],
  };
}

export const SandboxPanel: React.FC<SandboxPanelProps> = ({ bridge }) => {
  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [bufferLatencyMs, setBufferLatencyMs] = useState<number | null>(null);

  const canUseCanvas = bridge !== null && bridge.ready;
  const selected = HERO_INSPECT_POINTS[activeIndex];

  const inspectSelection = useMemo(
    () => buildInspectSelection(HERO_INSPECT_POINTS[activeIndex]),
    [activeIndex],
  );

  const handleSelectWaypoint = useCallback(
    (index: number) => {
      setActiveIndex(index);
      if (!bridge || !bridge.ready) return;
      const point = HERO_INSPECT_POINTS[index];
      bridge.setInspectedFeature(buildInspectSelection(point));
      bridge.flyTo(
        {
          center: point.coordinates,
          zoom: point.zoom,
          pitch: point.pitch,
          bearing: point.bearing,
        },
        { durationMs: 1400 },
      );
    },
    [bridge],
  );

  const handleRunBuffer = useCallback(() => {
    if (!bridge || !bridge.ready) return;
    const [lng, lat] = selected.coordinates;
    if (!isValidLngLat(lng, lat)) return;
    const t0 = performance.now();
    const buffered = buffer(point(selected.coordinates), 0.5, { units: "kilometers" });
    const latencyMs = performance.now() - t0;
    setBufferLatencyMs(latencyMs);
    if (!buffered || !('geometry' in buffered) || buffered.geometry.type !== "Polygon") return;
    bridge.setAnalysisRing(buffered.geometry);
    bridge.setInspectedFeature(inspectSelection);
    bridge.flyTo(
      {
        center: selected.coordinates,
        zoom: 13.5,
        pitch: selected.pitch,
        bearing: selected.bearing,
      },
      { durationMs: 1400 },
    );
  }, [bridge, selected, inspectSelection]);

  const handleClearBuffer = useCallback(() => {
    if (!bridge || !bridge.ready) return;
    bridge.clearAnalysisRing();
  }, [bridge]);

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-expanded={false}
        aria-controls="sandbox-panel"
        className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-surface-900/90 border border-surface-700/80 text-surface-100 hover:text-surface-50 text-sm font-semibold shadow-xl backdrop-blur-xl transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:border-primary-500/40"
      >
        <MapPin className="w-4 h-4 text-primary-400" aria-hidden="true" />
        Inspect properties
      </button>
    );
  }

  return (
    <div
      id="sandbox-panel"
      className="relative w-full max-w-md rounded-2xl bg-surface-900/95 border border-surface-700/80 shadow-2xl backdrop-blur-2xl p-5 text-left overflow-hidden"
    >
      <div className="absolute top-0 right-0 w-40 h-40 bg-primary-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="flex items-start justify-between gap-3 border-b border-surface-800 pb-3 relative z-10">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider bg-primary-500/15 text-primary-400 border border-primary-500/25">
            <span className="w-1.5 h-1.5 rounded-full bg-primary-400 animate-pulse" aria-hidden="true" /> Live Sandbox
          </span>
          <h2 className="text-base font-bold text-surface-50 font-display mt-1">Property Intelligence Sandbox</h2>
          <p className="text-surface-300 text-xs mt-0.5">Run Turf.js geodesic buffers and inspect scene parcels in real-time.</p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-label="Close sandbox panel"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-surface-300 hover:text-surface-50 hover:bg-surface-800 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-4 relative z-10">
        <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-surface-300">Inspect Point</div>
        <div
          className="mt-2 flex flex-wrap gap-1.5 bg-surface-950 p-1.5 rounded-xl border border-surface-800"
          role="tablist"
          aria-label="Hero inspect points"
        >
          {HERO_INSPECT_POINTS.map((point, idx) => (
            <button
              key={point.id}
              type="button"
              role="tab"
              aria-selected={activeIndex === idx}
              onClick={() => handleSelectWaypoint(idx)}
              className={`min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                activeIndex === idx
                  ? "bg-primary-600 text-surface-50 shadow-md shadow-primary-600/20"
                  : "text-surface-300 hover:text-surface-50 hover:bg-surface-800"
              }`}
            >
              {point.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 rounded-xl bg-surface-950/80 border border-surface-800 p-3.5 relative z-10">
        <div className="flex items-center gap-2 text-surface-50">
          <MapPin className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
          <span className="font-bold text-xs">{selected.heading}</span>
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-surface-400 font-mono uppercase tracking-wider">Erf</dt>
            <dd className="font-mono font-semibold text-surface-100">{inspectSelection.erfNo}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-surface-400 font-mono uppercase tracking-wider">Zoning</dt>
            <dd className="font-mono font-semibold text-fynbos-gold">{inspectSelection.zoning}</dd>
          </div>
          <div className="col-span-2 flex items-center justify-between gap-2">
            <dt className="text-surface-400 font-mono uppercase tracking-wider">EPSG:4326</dt>
            <dd className="font-mono text-surface-100">
              [{inspectSelection.lng}, {inspectSelection.lat}]
            </dd>
          </div>
        </dl>
        <p className="mt-2 pt-2 border-t border-surface-800/80 text-surface-300 text-[11px]">{selected.statLabel}</p>
      </div>

      <div className="mt-3 flex flex-col gap-2 relative z-10">
        <button
          type="button"
          onClick={handleRunBuffer}
          disabled={!canUseCanvas}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-50 disabled:cursor-not-allowed text-surface-50 text-xs font-bold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <ScanLine className="w-3.5 h-3.5" aria-hidden="true" /> Run 500m buffer
        </button>
        <button
          type="button"
          onClick={handleClearBuffer}
          disabled={!canUseCanvas}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-surface-800 hover:bg-surface-700 disabled:opacity-50 disabled:cursor-not-allowed border border-surface-700 text-surface-100 text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Clear buffer ring
        </button>
      </div>

      <div className="mt-3 pt-3 border-t border-surface-800/80 flex items-center justify-between gap-3 text-[10px] font-mono text-surface-400 relative z-10">
        {canUseCanvas ? (
          <span>500m geodesic - Turf.js - steps 64</span>
        ) : (
          <span className="text-surface-500">Canvas offline - actions unlock when ready</span>
        )}
        <span className={bufferLatencyMs !== null ? "text-state-success font-semibold" : undefined}>
          {bufferLatencyMs !== null ? `${bufferLatencyMs.toFixed(2)} ms` : "-- ms"}
        </span>
      </div>
    </div>
  );
};

export default SandboxPanel;