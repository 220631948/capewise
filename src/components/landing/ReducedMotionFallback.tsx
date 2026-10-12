/**
 * ============================================================
 * FILE: src/components/landing/ReducedMotionFallback.tsx
 * PURPOSE:
 *   Static, deterministic top-down intelligence map served to users with
 *   `prefers-reduced-motion` (or when the interactive WebGL canvas cannot
 *   mount). Places the CapeWise inspect waypoints and catchment rings on a
 *   projected EPSG:4326 plane so the reduced-motion experience still
 *   communicates the valuation-core regions of interest without animation.
 *
 * RESPONSIBILITIES:
 *   - Render a static SVG scaled at ~900 px/deg around a hardcoded SCENE_CENTER
 *   - Draw a faint graticule, inner ward-block texture, catchment rings, flow
 *     arcs, and labeled point beacons for the provided inspect points
 *   - Guard every projected point against the EPSG:4326 lng/lat bounds
 *   - Expose an accessible role="img" name for screen readers
 *
 * ARCHITECTURE ROLE:
 *   The landing hero's default scene for every viewport: HeroSection mounts this
 *   static SVG until the visitor opts into the WebGL canvas. It began as the
 *   reduced-motion sibling and became the default when the hero went opt-in.
 *
 * KEY ELEMENTS:
 *   - ReducedMotionFallback (exported functional React component)
 *   - ReducedMotionFallbackProps ({ points?: HeroInspectPoint[] })
 *   - proj ([lng, lat] -> [x, y] screen px in viewBox space)
 *   - SCENE_CENTER (local const; see CHANGE NOTES)
 *
 * DEPENDENCIES:
 *   - react
 *   - ./heroInspectPoints (HeroInspectPoint, HERO_INSPECT_POINTS, isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     points?: HeroInspectPoint[] (defaults to HERO_INSPECT_POINTS, filtered)
 *   Output:
 *     Static SVG map: graticule, blocks, rings, arcs, labeled beacons
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created. SCENE_CENTER is intentionally NOT imported from
 *     heroSceneData (module const is not exported; keeps the fallback
 *     self-contained and avoids pulling the full scene bundle).
 *   - 2026-09-10: Rings are drawn true-to-scale (0.1237 km/px), so they read
 *     as a dense core target; use the legend for the exact radii.
 *   - 2026-10-09: The in-canvas caption read "EPSG:4326 · GV2025". GV2025 is a
 *     valuation-roll cycle label this component has no data behind, so it now
 *     reads "EPSG:4326 · [lng, lat]" — the one fact the drawing does assert.
 *
 * AI AGENT NOTES:
 *   - Never import maplibre-gl here; this component is static SVG only.
 *   - Outer div owns role="img"/aria-label; the svg is aria-hidden.
 *   - Palette hexes (#0e98d9, #38bdf8, #59c2ff, #3fb9f5) are inside SVG, where
 *     tokens cannot reach; document colors are still token-driven elsewhere.
 *   - Keep output deterministic: same input decor, same projection, no Math.random.
 * ============================================================
 */

import React from "react";
import { HERO_INSPECT_POINTS, isValidLngLat } from "./heroInspectPoints";
import type { HeroInspectPoint } from "./heroInspectPoints";

export interface ReducedMotionFallbackProps {
  points?: HeroInspectPoint[];
}

const VIEW_BOX_W = 1200;
const VIEW_BOX_H = 640;

const SCENE_CENTER: [number, number] = [18.4241, -33.9243];
const PX_PER_DEG = 900;

const KM_PER_PX = 111.32 / PX_PER_DEG;

const RING_RADII_KM = [1.5, 2.75, 4.5];

const GRATICULE_LNG = { min: 17.9, max: 19.0, step: 0.05 };
const GRATICULE_LAT = { min: -34.15, max: -33.75, step: 0.05 };

function proj(coords: readonly [number, number]): [number, number] {
  const [lng, lat] = coords;
  const x = (lng - SCENE_CENTER[0]) * PX_PER_DEG + VIEW_BOX_W / 2;
  const y = (SCENE_CENTER[1] - lat) * PX_PER_DEG + VIEW_BOX_H / 2;
  return [x, y];
}

function toFixed(n: number, digits = 1): string {
  return Number(n.toFixed(digits)).toString();
}

function qArc(from: readonly [number, number], to: readonly [number, number], bend = 30): string {
  const [x0, y0] = proj(from);
  const [x1, y1] = proj(to);
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return `M ${toFixed(x0)} ${toFixed(y0)} Q ${toFixed(mx + nx * bend)} ${toFixed(my + ny * bend)} ${toFixed(x1)} ${toFixed(y1)}`;
}

const WARD_BLOCKS: Array<{ lng: number; lat: number; w: number; h: number }> = [
  { lng: 18.414, lat: -33.93, w: 0.012, h: 0.012 },
  { lng: 18.436, lat: -33.929, w: 0.014, h: 0.01 },
  { lng: 18.428, lat: -33.938, w: 0.01, h: 0.013 },
  { lng: 18.452, lat: -33.921, w: 0.012, h: 0.012 },
  { lng: 18.4, lat: -33.919, w: 0.01, h: 0.011 },
];

const VERTICAL_GRID = (() => {
  const lines: string[] = [];
  for (let lng = GRATICULE_LNG.min; lng <= GRATICULE_LNG.max + 1e-9; lng += GRATICULE_LNG.step) {
    const [x] = proj([lng, SCENE_CENTER[1]]);
    if (x < 0 || x > VIEW_BOX_W) continue;
    lines.push(`M ${toFixed(x, 0)} 0 V ${VIEW_BOX_H}`);
  }
  return lines.join(" ");
})();

const HORIZONTAL_GRID = (() => {
  const lines: string[] = [];
  for (let lat = GRATICULE_LAT.min; lat <= GRATICULE_LAT.max + 1e-9; lat += GRATICULE_LAT.step) {
    const [, y] = proj([SCENE_CENTER[0], lat]);
    if (y < 0 || y > VIEW_BOX_H) continue;
    lines.push(`M 0 ${toFixed(y, 0)} H ${VIEW_BOX_W}`);
  }
  return lines.join(" ");
})();

export const ReducedMotionFallback: React.FC<ReducedMotionFallbackProps> = ({ points = HERO_INSPECT_POINTS }) => {
  const validPoints = points.filter((p) => isValidLngLat(p.coordinates[0], p.coordinates[1]));
  const [cx, cy] = proj(SCENE_CENTER);

  return (
    <div
      role="img"
      aria-label="Static intelligence map of Cape Town showing the Valuation Core, Growth Corridor, and Zoning Coverage inspect points with catchment buffer rings."
      className="w-full h-full min-h-[400px]"
    >
      <svg
        viewBox={`0 0 ${VIEW_BOX_W} ${VIEW_BOX_H}`}
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="fallback-terr" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0d2136" />
            <stop offset="100%" stopColor="#0a1220" />
          </linearGradient>
        </defs>

        <rect width={VIEW_BOX_W} height={VIEW_BOX_H} fill="url(#fallback-terr)" />

        {/* Graticule */}
        <path d={VERTICAL_GRID} fill="none" stroke="#1c3350" strokeWidth="1" opacity="0.55" />
        <path d={HORIZONTAL_GRID} fill="none" stroke="#1c3350" strokeWidth="1" opacity="0.55" />

        {/* Ward blocks */}
        {WARD_BLOCKS.map((b, i) => {
          const [x, y] = proj([b.lng, b.lat]);
          return (
            <rect
              key={i}
              x={toFixed(x)}
              y={toFixed(y)}
              width={toFixed(b.w * PX_PER_DEG)}
              height={toFixed(b.h * PX_PER_DEG)}
              rx="2"
              fill="#38bdf8"
              opacity="0.1"
            />
          );
        })}

        {/* Catchment rings around center */}
        {RING_RADII_KM.map((km, i) => (
          <circle
            key={i}
            cx={toFixed(cx)}
            cy={toFixed(cy)}
            r={toFixed(km / KM_PER_PX)}
            fill="none"
            stroke="#3fb9f5"
            strokeWidth="1"
            strokeDasharray="6 8"
            opacity={0.55 - i * 0.15}
          />
        ))}

        {/* Flow arcs to inspect points */}
        {validPoints.map((p) => (
          <path key={`arc-${p.id}`} d={qArc(SCENE_CENTER, p.coordinates)} fill="none" stroke="#0e98d9" strokeWidth="1.5" opacity="0.6" />
        ))}

        {/* Beacons for inspect points */}
        {validPoints.map((p) => {
          const [x, y] = proj(p.coordinates);
          return (
            <g key={`beacon-${p.id}`}>
              <circle cx={toFixed(x)} cy={toFixed(y)} r="12" fill="none" stroke="#59c2ff" strokeWidth="1" opacity="0.35" />
              <circle cx={toFixed(x)} cy={toFixed(y)} r="4" fill="#59c2ff" />
              <text
                x={toFixed(x + 16)}
                y={toFixed(y + 4)}
                fill="#eaf6ff"
                fontSize="12"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                letterSpacing="1"
              >
                {p.label}
              </text>
            </g>
          );
        })}

        {/* Legend + telemetry */}
        <text
          x={VIEW_BOX_W - 16}
          y={24}
          textAnchor="end"
          fill="#7fb7d9"
          fontSize="10"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          RINGS: 1.5 / 2.75 / 4.5 KM
        </text>
        <text
          x={16}
          y={VIEW_BOX_H - 16}
          fill="#7fb7d9"
          fontSize="10"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          EPSG:4326 · [lng, lat]
        </text>
      </svg>
    </div>
  );
};

export default ReducedMotionFallback;