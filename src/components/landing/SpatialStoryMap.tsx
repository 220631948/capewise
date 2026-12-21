/**
 * ============================================================
 * FILE: src/components/landing/SpatialStoryMap.tsx
 * PURPOSE:
 *   Decorative SVG backdrop for the landing page SpatialStorySection. It creates no WebGL
 *   context of its own, so the opt-in hero canvas remains the landing page's only one. The
 *   silhouette is stylized art, not geography — chapter coordinates drive only the marker
 *   positions and the coordinate readout (see CHANGE NOTES). The whole canvas is
 *   aria-hidden and the real story text lives in the DOM.
 *
 * RESPONSIBILITIES:
 *   - Render a stylized SVG backdrop: nested isoline bands, a coast curve, transit
 *     curves and a grid pattern. None of these are derived from spatial data.
 *   - Position one marker per chapter from its EPSG:4326 center, and animate the focal
 *     reticle to the active chapter
 *   - Create no WebGL context, keeping the hero canvas the landing page's only one
 *   - Call onReady callback on mount to preserve story transition coordination
 *   - Keep canvas decorative (aria-hidden) with real text accessible in the DOM
 *
 * ARCHITECTURE ROLE:
 *   Landing section visual backdrop for SpatialStorySection. Lazy-mounted
 *   below the fold; completely eliminates second WebGL MapLibre instance.
 *
 * KEY ELEMENTS:
 *   - SpatialStoryMap (exported React.FC)
 *   - StoryCameraState interface
 *   - SVG contour paths, chapter focus target, coordinate telemetry
 *
 * DEPENDENCIES:
 *   - react, motion/react (motion, AnimatePresence)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     points: StoryCameraState[], activeIndex: number, onReady callback.
 *   Output:
 *     Animated SVG spatial backdrop with chapter transitions.
 *
 * CHANGE NOTES:
 *   - 2026-10-11 (batch 14): the footer row was labelled "Bottom Telemetry Overlay" and
 *     printed `EPSG:4326 • 18.4241° E, 33.924…° S` under a pulsing dot, over a canvas this
 *     header already disclaims as carrying no geographic authority. It is not telemetry:
 *     `centerLng/centerLat` are `points[activeIndex].center` (:111, :124-125), so the pair
 *     is the active chapter's authored camera target and changes only when the chapter does.
 *     Now "Story camera · …" + "Chapter n of m · SVG illustration", CRS prefix dropped, and
 *     `animate-pulse` removed from the dot — the same live-affordance-over-static-content
 *     pattern §A25 removed from the CTA strip. Values and `toFixed(4)` unchanged: four
 *     decimals is how the authored constants are written.
 *   - 2026-10-11: The four paths in the isoline group were commented "Coastal Outline
 *     (Table Bay to False Bay)", "100m Elevation Contour", "300m Elevation Contour
 *     (Lion's Head / Devil's Peak / Table Mountain)" and "600m Contour (Table Mountain
 *     Plateau)". They are hand-authored béziers fitted to the viewBox — no DEM, no
 *     coastline, no survey — so naming real elevations and real peaks was invented
 *     geographic authority (AGENTS.md §7). Relabelled as decorative bands; the path data
 *     is byte-identical, and none of it was user-visible (the canvas is aria-hidden).
 *   - 2026-10-11: Measured, then rejected, a suspected defect. The marker projection
 *     clamps normX/normY to [10, 90], so a chapter center outside the hardcoded box
 *     [18.35, 18.55] x [-34.15, -33.88] would sit pinned at the edge while the telemetry
 *     line still printed its true coordinate. Computed both axes for all six chapters in
 *     SpatialStorySection (`:90,102,114,126,138,150`): only [18.3775, -33.9055] clamps,
 *     and only on Y (9.44 -> 10, i.e. 0.56 percentage points). No visible contradiction
 *     exists today, so no code changed. The coupling is still live — the hero's Khayelitsha
 *     point at [18.6674, -34.0403] is outside this box and would pin hard to the right
 *     edge if it were ever added as a story chapter.
 *   - 2026-10-10: Dropped `object-cover` from the backdrop `<svg>`. `object-fit` does not
 *     apply to an inline SVG, so the class claimed a fill-and-crop that never happened —
 *     scaling is the default `preserveAspectRatio="xMidYMid meet"`. Not switched to
 *     `slice`: that would crop the contour art, and no viewport has been screenshotted.
 *   - 2026-10-10: The telemetry status dot carried an unconditional `animate-pulse`,
 *     so it kept pulsing under `prefers-reduced-motion: reduce` — the last such site
 *     on the landing page after the Batch 2 reveal work. Gated with the CSS
 *     `motion-reduce:animate-none` variant rather than a `useReducedMotion()` hook:
 *     this is a Tailwind keyframe animation, not a framer-motion one, so the variant
 *     needs no JS, no re-render, and applies before hydration.
 *   - 2026-09-15: Modernized per CapeWise Spatial UI Evolution Blueprint (Decision 2,
 *     Phase 6). Replaced secondary WebGL MapLibre instance with a zero-overhead
 *     SVG micro-canvas to guarantee Mobile Lighthouse >= 95 and eliminate GPU thrash.
 *     Corrected 2026-10-11: the ">= 95" half of that line was an aspirational target
 *     recorded as if achieved. No Lighthouse run in docs/performance/ or
 *     docs/ui-ux/landing-transformation/ attributes a mobile score to this component, so
 *     the real outcome here is "one fewer WebGL context and no tile requests", which is
 *     verifiable from the source. Do not quote 95 as this file's result.
 *
 * AI AGENT NOTES:
 *   - Single-WebGL budget invariant: DO NOT import maplibre-gl in this file.
 *   - Design system tokens only: surface-*, primary-*, state-*, fynbos-*.
 *   - The marker placement is NOT a map projection. It is a linear normalisation over the
 *     hardcoded box [18.35, 18.55] x [-34.15, -33.88], clamped to 10-90 percent. If a
 *     chapter moves outside that box it silently pins to an edge while the readout prints
 *     its true coordinate — derive the bounds from `points` instead of editing the
 *     constants when that happens.
 *   - The 4-decimal coordinate readout is honest (it is the real chapter center), but it
 *     sits on invented art. Never add a scale bar, distance, bearing, or area annotation
 *     near it: the drawing has no metric meaning (AGENTS.md §7, no invented terrain).
 * ============================================================
 */

import React, { useEffect } from 'react';
import { motion } from 'motion/react';

export interface StoryCameraState {
  id: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface SpatialStoryMapProps {
  points: StoryCameraState[];
  activeIndex: number;
  onReady?: () => void;
}

export const SpatialStoryMap: React.FC<SpatialStoryMapProps> = ({
  points,
  activeIndex,
  onReady,
}) => {
  const currentPoint = points[activeIndex] ||
    points[0] || {
      id: 'cbd',
      center: [18.4241, -33.9249],
      zoom: 14,
      pitch: 45,
      bearing: 0,
    };

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  // Compute normalized coordinate offsets for the SVG focus indicator
  const centerLng = currentPoint.center[0];
  const centerLat = currentPoint.center[1];

  // Cape Town bounding box for micro-canvas: [18.35, -34.15] to [18.55, -33.88]
  const normX = Math.max(10, Math.min(90, ((centerLng - 18.35) / (18.55 - 18.35)) * 100));
  const normY = Math.max(10, Math.min(90, ((-centerLat - 33.88) / (34.15 - 33.88)) * 100));

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-surface-950 flex items-center justify-center select-none"
      aria-hidden="true"
    >
      {/* Background Topographic Mesh (SVG). Scaling is set by preserveAspectRatio
          (default xMidYMid meet), not by CSS: object-fit does not apply to an inline <svg>. */}
      <svg
        viewBox="0 0 800 600"
        className="w-full h-full opacity-60 pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="storyRadial" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stopColor="#0e98d9" stopOpacity="0.25" />
            <stop offset="60%" stopColor="#0e98d9" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#020617" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="contourGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.4" />
            <stop offset="50%" stopColor="#0e98d9" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0.05" />
          </linearGradient>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1e293b" strokeWidth="0.75" />
          </pattern>
        </defs>

        {/* Spatial Grid Matrix */}
        <rect width="100%" height="100%" fill="url(#grid)" />

        {/* Ambient Focal Glow */}
        <circle cx={`${normX * 8}`} cy={`${normY * 6}`} r="260" fill="url(#storyRadial)" />

        {/* Stylized Cape Town silhouette. Every path in this group is hand-authored
            bézier art fitted to the 800×600 viewBox — there is no DEM, no coastline
            dataset, and no survey behind any of it. Earlier comments labelled these
            same paths "100m / 300m / 600m Elevation Contour" and named Lion's Head,
            Devil's Peak, the Table Mountain plateau and a "Table Bay to False Bay"
            shoreline. That was invented geographic authority (AGENTS.md §7 forbids it)
            and it was never data, so the numbers are gone. Do not re-attach real
            elevations, peak names, or coastline names to these paths, and do not let a
            caption imply this outline is a map. The whole canvas is aria-hidden. */}
        <g fill="none" stroke="url(#contourGrad)" strokeWidth="1.2">
          {/* Stylized coast curve */}
          <path d="M 120 80 C 220 110, 260 180, 290 280 C 310 340, 320 420, 270 520 C 320 540, 420 490, 480 430 C 530 380, 560 300, 530 200 C 500 130, 440 90, 360 80 Z" />
          {/* Decorative isoline band 1 (outer) */}
          <path d="M 170 140 C 230 160, 260 210, 280 290 C 290 350, 300 400, 260 470 C 300 480, 370 450, 410 400 C 450 350, 470 290, 450 210 C 430 160, 380 130, 320 130 Z" />
          {/* Decorative isoline band 2 (mid) */}
          <path d="M 220 190 C 250 210, 270 250, 275 300 C 280 340, 270 380, 250 420 C 280 420, 320 400, 350 360 C 380 320, 390 270, 370 220 C 350 190, 300 180, 260 185 Z" />
          {/* Decorative isoline band 3 (inner) */}
          <path d="M 260 250 C 275 260, 285 285, 280 315 C 275 340, 260 360, 245 375 C 265 375, 290 360, 310 335 C 325 310, 320 280, 300 260 C 285 245, 270 245, 260 250 Z" />
        </g>

        {/* Urban Highway / Transit Corridors */}
        <g stroke="#334155" strokeWidth="1" fill="none" strokeDasharray="3 3">
          <path d="M 80 160 Q 240 200 400 240 T 720 260" />
          <path d="M 290 120 Q 320 280 360 480 T 400 580" />
          <path d="M 180 500 Q 360 420 540 380 T 760 320" />
        </g>

        {/* Fixed Chapter Node Anchors */}
        {points.map((p, idx) => {
          const px =
            Math.max(10, Math.min(90, ((p.center[0] - 18.35) / (18.55 - 18.35)) * 100)) * 8;
          const py =
            Math.max(10, Math.min(90, ((-p.center[1] - 33.88) / (34.15 - 33.88)) * 100)) * 6;
          const isSelected = idx === activeIndex;

          return (
            <g key={p.id} className="transition-all duration-300">
              <circle
                cx={px}
                cy={py}
                r={isSelected ? '6' : '3.5'}
                fill={isSelected ? '#0e98d9' : '#475569'}
                stroke={isSelected ? '#38bdf8' : '#1e293b'}
                strokeWidth={isSelected ? '2' : '1'}
              />
              {isSelected && (
                <circle
                  cx={px}
                  cy={py}
                  r="14"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  strokeDasharray="2 2"
                  className="animate-[spin_18s_linear_infinite] motion-reduce:animate-none"
                />
              )}
            </g>
          );
        })}
      </svg>

      {/* Dynamic Animated Target Reticle at active coordinate */}
      <motion.div
        className="absolute pointer-events-none"
        animate={{
          left: `${normX}%`,
          top: `${normY}%`,
        }}
        transition={{ type: 'spring', damping: 25, stiffness: 180 }}
      >
        <div className="relative -translate-x-1/2 -translate-y-1/2 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full border border-primary-400/40 bg-primary-500/10 animate-ping motion-reduce:animate-none" />
          <div className="absolute w-6 h-6 rounded-full border border-primary-400 bg-primary-500/20 flex items-center justify-center">
            <div className="w-2 h-2 rounded-full bg-primary-400 shadow-sm" />
          </div>
        </div>
      </motion.div>

      {/* Chapter readout. NOT an instrument panel: the canvas above is a decorative
          projection with no geographic authority (see the header), so the numbers are
          printed as the active chapter's authored camera target — not a CRS-qualified
          fix, and not "live" (no pulse: the value only changes when the chapter does). */}
      <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-meta font-mono text-surface-400 z-10">
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-primary-500" />
          <span>
            Story camera · {centerLng.toFixed(4)}° E, {(-centerLat).toFixed(4)}° S
          </span>
        </span>
        <span className="hidden sm:inline">
          Chapter {activeIndex + 1} of {points.length} · SVG illustration
        </span>
      </div>
    </div>
  );
};
