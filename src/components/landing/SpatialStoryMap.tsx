/**
 * ============================================================
 * FILE: src/components/landing/SpatialStoryMap.tsx
 * PURPOSE:
 *   High-fidelity SVG micro-canvas for the landing page SpatialStorySection.
 *   Replaces secondary WebGL MapLibre contexts below the fold with an
 *   aerodynamic, vector-rendered Cape Town spatial perspective that animates
 *   between chapter coordinates during scroll without GPU context loss.
 *
 * RESPONSIBILITIES:
 *   - Render high-fidelity SVG topographic contours, Peninsula coastline, and urban grid
 *   - Animate focal chapter markers smoothly based on activeIndex
 *   - Satisfy strict single-WebGL context budget on the landing page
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
 *   - 2026-09-15: Modernized per CapeWise Spatial UI Evolution Blueprint (Decision 2,
 *     Phase 6). Replaced secondary WebGL MapLibre instance with a zero-overhead
 *     SVG micro-canvas to guarantee Mobile Lighthouse >= 95 and eliminate GPU thrash.
 *
 * AI AGENT NOTES:
 *   - Single-WebGL budget invariant: DO NOT import maplibre-gl in this file.
 *   - Design system tokens only: surface-*, primary-*, state-*, fynbos-*.
 * ============================================================
 */

import React, { useEffect } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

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
  const currentPoint = points[activeIndex] || points[0] || {
    id: "cbd",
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
      {/* Background Topographic Mesh (SVG) */}
      <svg
        viewBox="0 0 800 600"
        className="w-full h-full object-cover opacity-60 pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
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

        {/* Stylized Table Mountain & Peninsula Topographic Isolines */}
        <g fill="none" stroke="url(#contourGrad)" strokeWidth="1.2">
          {/* Coastal Outline (Table Bay to False Bay) */}
          <path d="M 120 80 C 220 110, 260 180, 290 280 C 310 340, 320 420, 270 520 C 320 540, 420 490, 480 430 C 530 380, 560 300, 530 200 C 500 130, 440 90, 360 80 Z" />
          {/* 100m Elevation Contour */}
          <path d="M 170 140 C 230 160, 260 210, 280 290 C 290 350, 300 400, 260 470 C 300 480, 370 450, 410 400 C 450 350, 470 290, 450 210 C 430 160, 380 130, 320 130 Z" />
          {/* 300m Elevation Contour (Lion's Head / Devil's Peak / Table Mountain) */}
          <path d="M 220 190 C 250 210, 270 250, 275 300 C 280 340, 270 380, 250 420 C 280 420, 320 400, 350 360 C 380 320, 390 270, 370 220 C 350 190, 300 180, 260 185 Z" />
          {/* 600m Contour (Table Mountain Plateau) */}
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
          const px = Math.max(10, Math.min(90, ((p.center[0] - 18.35) / (18.55 - 18.35)) * 100)) * 8;
          const py = Math.max(10, Math.min(90, ((-p.center[1] - 33.88) / (34.15 - 33.88)) * 100)) * 6;
          const isSelected = idx === activeIndex;

          return (
            <g key={p.id} className="transition-all duration-300">
              <circle
                cx={px}
                cy={py}
                r={isSelected ? "6" : "3.5"}
                fill={isSelected ? "#0e98d9" : "#475569"}
                stroke={isSelected ? "#38bdf8" : "#1e293b"}
                strokeWidth={isSelected ? "2" : "1"}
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
                  className="animate-spin-slow"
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
        transition={{ type: "spring", damping: 25, stiffness: 180 }}
      >
        <div className="relative -translate-x-1/2 -translate-y-1/2 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full border border-primary-400/40 bg-primary-500/10 animate-ping" />
          <div className="absolute w-6 h-6 rounded-full border border-primary-400 bg-primary-500/20 flex items-center justify-center">
            <div className="w-2 h-2 rounded-full bg-primary-400 shadow-sm" />
          </div>
        </div>
      </motion.div>

      {/* Bottom Telemetry Overlay */}
      <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-meta font-mono text-surface-400 z-10">
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-primary-500 animate-pulse" />
          <span>EPSG:4326 • {centerLng.toFixed(4)}° E, {(-centerLat).toFixed(4)}° S</span>
        </span>
        <span className="hidden sm:inline">
          NODE {activeIndex + 1}/{points.length} • SVG Vector Engine
        </span>
      </div>
    </div>
  );
};
