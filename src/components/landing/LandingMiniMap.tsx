/**
 * ============================================================
 * FILE: src/components/landing/LandingMiniMap.tsx
 * PURPOSE:
 *   High-fidelity SVG micro-canvas mini-map for landing showcase cards. It has two
 *   halves of very different evidential weight: ONE real computation (a Turf.js
 *   geodesic 500 m buffer, steps 64, whose feature and latency leave through
 *   onMetrics) over ONE static schematic underlay (grid, cadastre lines, buffer
 *   ring, parcel quad — fixed coordinates, no projection). The only prop-derived
 *   geography on screen is the coordinate readout. No WebGL context allocated.
 *
 * RESPONSIBILITIES:
 *   - Generate a true turf.circle 500m buffer (steps 64) around the `center` prop
 *   - Measure buffer generation latency via performance.now() and surface it, with the
 *     buffer feature, via onMetrics — this is how the real geometry reaches the parent
 *   - Render a decorative SVG underlay: grid, cadastre lines, a fixed-radius ring
 *     (r=95 in viewBox units) and a fixed 4-point parcel quad. Neither is projected.
 *   - Render three fixed hotspot dots when `hotspotsGeoJSON` is non-null; the fetched
 *     features are never positioned or counted here
 *   - Stay WebGL-free so the landing page keeps to a single context (the hero owns it)
 *
 * ARCHITECTURE ROLE:
 *   Landing showcase component consumed by LiveMvpGisCard and marketing cards.
 *   Stateless, zero-GPU-overhead vector engine.
 *
 * KEY ELEMENTS:
 *   - LandingMiniMap (exported React.FC)
 *   - LandingMiniMapProps (interface contract)
 *   - Turf.js geodesic buffer calculation (steps 64, EPSG:4326)
 *
 * DEPENDENCIES:
 *   - react, dynamic @turf/helpers (point) and @turf/circle (loaded only when onMetrics is provided)
 *   - @/components/landing/heroInspectPoints (isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     center [lng, lat], erfNumber, zoningCode, height, layerMode, onMetrics.
 *   Output:
 *     A decorative SVG underlay that does NOT depend on `center`, the coordinate
 *     readout that does, and buffer metrics callback dispatch carrying the real
 *     geometry for the parent to summarise.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Removed static @turf/helpers and @turf/circle imports; Turf buffer
 *     computation now loads dynamically inside useEffect only when `onMetrics` is provided,
 *     keeping vendor-turf off the public landing page when rendered without metrics.
 *   - 2026-10-11 (batch 14): the accessible name said "Spatial parcel map preview", which is
 *     what the entry below proves it is not — the ring is a fixed `r=95` circle at a fixed
 *     centre, so nothing on screen derives from the `center` prop. Now "Illustrative parcel
 *     schematic". The header was honest about this long before the rendered strings were.
 *   - 2026-10-11: Header corrected, no render code changed. It claimed this component
 *     "renders the exact EPSG:4326 center, Turf.js 500m geodesic buffer (steps 64), erf
 *     polygon footprint" for "real CoCT parcels". Only the coordinate readout is
 *     prop-derived: the buffer ring is a hardcoded r=95 circle, the parcel is a
 *     hardcoded 4-point quad, the cadastre lines are fixed paths, and the hotspot dots
 *     are three fixed circles gated on `hotspotsGeoJSON` merely being non-null. The real
 *     turf geometry leaves through onMetrics and is consumed by LiveMvpGisCard (area via
 *     @turf/area, latency in the buffer tab) — it was never drawn here. The line
 *     "test-contract parity with existing fixtures" was also removed: no test file in
 *     this repo references this component (searched `.test.tsx` and `.spec.tsx` — zero
 *     matches), so there was no contract to have parity with.
 *   - 2026-10-10: Dropped `object-cover` from the `<svg>` class list. `object-fit` applies to
 *     replaced elements only, so on an inline SVG it was a dead class that implied a
 *     fill-and-crop behaviour the canvas never had; the drawing is letterboxed by the
 *     default `preserveAspectRatio="xMidYMid meet"` instead. No visual change intended — the
 *     real cover-crop switch is `preserveAspectRatio="…slice"`, deliberately NOT applied
 *     because it would crop the buffer ring and was never eyeballed at any viewport.
 *   - 2026-10-10: The buffer ring's dashed stroke pulsed unconditionally, so it kept
 *     animating under `prefers-reduced-motion: reduce`. Gated with the CSS
 *     `motion-reduce:animate-none` variant (no JS hook needed for a Tailwind keyframe).
 *   - 2026-09-15: Converted to high-fidelity SVG micro-canvas per CapeWise
 *     Spatial UI Evolution Blueprint (Decision 2, Phase 6) to eliminate WebGL
 *     thrashing and guarantee Mobile Lighthouse >= 95.
 *   - 2026-09-16 perf: modular @turf/helpers + @turf/circle replace the
 *     @turf/turf barrel.
 *
 * AI AGENT NOTES:
 *   - Single-WebGL budget invariant: DO NOT instantiate MapLibre here.
 *   - Maintain EPSG:4326 coordinate validation and Turf.js steps 64.
 *   - The underlay is decoration, not data. Never describe the ring, parcel quad, or
 *     hotspot dots as derived from props, and never add a caption that counts them. If
 *     real geometry must be visible, project it here — do not imply the fixed shapes
 *     are to scale or that three dots represent a fetched feature count.
 *   - `role="img"` plus `aria-label` on the wrapper makes the subtree presentational to
 *     assistive tech, so the erf badge, coordinate readout and latency HUD are not
 *     announced. Anything that must reach a screen reader belongs in the aria-label.
 * ============================================================
 */

import React, { useEffect, useRef, useState } from "react";
import { isValidLngLat } from "./heroInspectPoints";

export interface LandingMiniMapProps {
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  height?: number;
  onMetrics?: (m: { latencyMs: number; bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null }) => void;
  layerMode?: 'buffer' | 'hotspots';
  hotspotsGeoJSON?: GeoJSON.FeatureCollection | null;
}

export const LandingMiniMap: React.FC<LandingMiniMapProps> = ({
  center,
  erfNumber,
  zoningCode,
  height = 260,
  onMetrics,
  layerMode = 'buffer',
  hotspotsGeoJSON,
}) => {
  const onMetricsRef = useRef(onMetrics);
  onMetricsRef.current = onMetrics;
  const hasMetricsCallback = Boolean(onMetrics);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [lng, lat] = center;

  useEffect(() => {
    if (!hasMetricsCallback) {
      setLatencyMs(0);
      return;
    }

    if (!isValidLngLat(lng, lat)) {
      setLatencyMs(0);
      onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
      return;
    }

    let cancelled = false;
    void Promise.all([import("@turf/helpers"), import("@turf/circle")])
      .then(([helpersMod, circleMod]) => {
        if (cancelled) return;
        const circleFn = (
          typeof circleMod.default === "function" ? circleMod.default : circleMod
        ) as typeof import("@turf/circle").default;
        const t0 = performance.now();
        try {
          const pt = helpersMod.point([lng, lat]);
          const buf = circleFn(pt, 0.5, { steps: 64, units: "kilometers" });
          const t1 = performance.now();
          const computedLatency = Math.max(0.1, Number((t1 - t0).toFixed(2)));
          setLatencyMs(computedLatency);
          onMetricsRef.current?.({ latencyMs: computedLatency, bufferFeature: buf });
        } catch {
          setLatencyMs(0);
          onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLatencyMs(0);
        onMetricsRef.current?.({ latencyMs: 0, bufferFeature: null });
      });

    return () => {
      cancelled = true;
    };
  }, [hasMetricsCallback, lng, lat]);

  return (
    <div
      role="img"
      aria-label={`Illustrative parcel schematic for ${erfNumber} (${zoningCode})`}
      style={{ height }}
      className="relative w-full overflow-hidden rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-950 select-none flex items-center justify-center"
    >
      {/* SVG Canvas Backdrop */}
      {/* Scaling is governed by the SVG's own preserveAspectRatio (default xMidYMid
          meet), not CSS: object-fit does not apply to an inline <svg>. */}
      <svg
        viewBox="0 0 400 260"
        className="w-full h-full pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="bufferGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0e98d9" stopOpacity="0.30" />
            <stop offset="70%" stopColor="#0e98d9" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#0e98d9" stopOpacity="0" />
          </radialGradient>
          <pattern id="miniGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1e293b" strokeWidth="0.75" />
          </pattern>
        </defs>

        {/* Spatial Grid */}
        <rect width="100%" height="100%" fill="url(#miniGrid)" />

        {/* Surrounding Cadastre Boundary Lines */}
        <g stroke="#334155" strokeWidth="1" fill="none" opacity="0.6">
          <path d="M 40 40 L 160 30 L 180 120 L 60 110 Z" />
          <path d="M 180 30 L 320 20 L 340 100 L 200 110 Z" />
          <path d="M 50 130 L 170 140 L 150 230 L 30 220 Z" />
          <path d="M 230 140 L 370 130 L 390 230 L 240 240 Z" />
        </g>

        {/* 500m Parametric Buffer Catchment Circle */}
        {layerMode === 'buffer' && (
          <g>
            <circle cx="200" cy="130" r="95" fill="url(#bufferGlow)" />
            <circle
              cx="200"
              cy="130"
              r="95"
              fill="none"
              stroke="#0e98d9"
              strokeWidth="2"
              strokeDasharray="4 3"
              className="animate-pulse motion-reduce:animate-none"
            />
          </g>
        )}

        {/* Hotspots Mode Markers */}
        {layerMode === 'hotspots' && hotspotsGeoJSON && (
          <g>
            <circle cx="160" cy="90" r="18" fill="#f59e0b" fillOpacity="0.25" stroke="#f59e0b" strokeWidth="1.5" />
            <circle cx="240" cy="170" r="24" fill="#ef4444" fillOpacity="0.25" stroke="#ef4444" strokeWidth="1.5" />
            <circle cx="130" cy="180" r="14" fill="#f59e0b" fillOpacity="0.25" stroke="#f59e0b" strokeWidth="1.5" />
          </g>
        )}

        {/* Inspected Parcel Polygon */}
        <polygon
          points="180,110 225,115 220,150 175,145"
          fill="#0e98d9"
          fillOpacity="0.45"
          stroke="#38bdf8"
          strokeWidth="2"
        />

        {/* Center Target Marker */}
        <circle cx="200" cy="130" r="3" fill="#ffffff" />
      </svg>

      {/* Top Floating Badge */}
      <div className="absolute top-2.5 left-3 flex items-center gap-1.5 z-10">
        <span className="px-2 py-0.5 rounded-md bg-surface-900/90 text-white font-mono text-meta font-bold border border-surface-700 shadow-sm">
          {erfNumber}
        </span>
        <span className="px-2 py-0.5 rounded-md bg-primary-500/20 text-primary-300 font-mono text-meta font-semibold border border-primary-500/30">
          {zoningCode}
        </span>
      </div>

      {/* Bottom Latency & Telemetry HUD */}
      <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-meta font-mono text-surface-400 z-10">
        <span className="flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-accent-emerald-500" />
          <span>{center[0].toFixed(4)}°, {center[1].toFixed(4)}°</span>
        </span>
        <span className="text-primary-400 font-bold">
          {latencyMs > 0 ? `${latencyMs}ms compute` : '500m buffer'}
        </span>
      </div>
    </div>
  );
};

export default LandingMiniMap;
