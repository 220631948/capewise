/**
 * ============================================================
 * FILE: src/components/landing/ReducedMotionFallback.tsx
 * PURPOSE:
 *   Static, deterministic top-down intelligence map. HeroSection mounts it as the
 *   DEFAULT hero artwork at every viewport; the WebGL canvas only appears behind the
 *   explicit "Load interactive terrain" opt-in, and this stays the fallback for
 *   reduced-motion or a failed canvas. Places the CapeWise inspect waypoints and
 *   catchment rings on a projected EPSG:4326 plane with no animation and no network
 *   fetch (the points arrive as a module constant through the `points` prop).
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
 *   - 2026-10-11 header correction: this entry used to state "the svg is now `h-screen`,
 *     not `h-full`" and "pinning the artwork to one viewport". Neither describes the
 *     current code, which is `aspect-[15/8] max-h-screen w-full` on the svg and
 *     `h-full min-h-[400px]` on the wrapper. The ratio matches the 1200×640 viewBox, so
 *     the drawing is never letterboxed and `max-h-screen` caps rather than pins it. The
 *     underlying finding still stands and is why the cap exists: HeroSection's section
 *     element also contains the below-hero block, so at 1440×900 the artwork layer
 *     measured 1440×2128, `xMidYMid slice` scaled the drawing by 3.33 to cover it, only
 *     the middle 433 viewBox units were visible, and the hero read as an empty dark panel.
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

import React from 'react';
import { HERO_INSPECT_POINTS, isValidLngLat } from './heroInspectPoints';
import type { HeroInspectPoint } from './heroInspectPoints';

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
  return lines.join(' ');
})();

const HORIZONTAL_GRID = (() => {
  const lines: string[] = [];
  for (let lat = GRATICULE_LAT.min; lat <= GRATICULE_LAT.max + 1e-9; lat += GRATICULE_LAT.step) {
    const [, y] = proj([SCENE_CENTER[0], lat]);
    if (y < 0 || y > VIEW_BOX_H) continue;
    lines.push(`M 0 ${toFixed(y, 0)} H ${VIEW_BOX_W}`);
  }
  return lines.join(' ');
})();

const CAPE_PENINSULA_COASTLINE: Array<readonly [number, number]> = [
  [18.48, -33.72],
  [18.49, -33.78],
  [18.48, -33.82],
  [18.49, -33.88],
  [18.45, -33.91],
  [18.41, -33.898],
  [18.39, -33.905],
  [18.375, -33.92],
  [18.372, -33.94],
  [18.374, -33.955],
  [18.368, -33.975],
  [18.34, -34.005],
  [18.35, -34.05],
  [18.37, -34.055],
  [18.358, -34.085],
  [18.36, -34.12],
  [18.325, -34.14],
  [18.38, -34.2],
  [18.42, -34.28],
  [18.49, -34.35],
  [18.485, -34.32],
  [18.45, -34.23],
  [18.435, -34.19],
  [18.43, -34.14],
  [18.45, -34.125],
  [18.468, -34.108],
  [18.52, -34.102],
  [18.58, -34.095],
  [18.66, -34.085],
];

const COASTLINE_PATH = (() => {
  return CAPE_PENINSULA_COASTLINE.map(([lng, lat], i) => {
    const [x, y] = proj([lng, lat]);
    return `${i === 0 ? 'M' : 'L'} ${toFixed(x)} ${toFixed(y)}`;
  }).join(' ');
})();

const TABLE_MOUNTAIN_CONTOUR: Array<readonly [number, number]> = [
  [18.395, -33.925],
  [18.389, -33.935],
  [18.402, -33.952],
  [18.405, -33.958],
  [18.425, -33.963],
  [18.441, -33.955],
  [18.428, -33.945],
];

const TABLE_MOUNTAIN_PATH = (() => {
  return (
    TABLE_MOUNTAIN_CONTOUR.map(([lng, lat], i) => {
      const [x, y] = proj([lng, lat]);
      return `${i === 0 ? 'M' : 'L'} ${toFixed(x)} ${toFixed(y)}`;
    }).join(' ') + ' Z'
  );
})();

export const ReducedMotionFallback: React.FC<ReducedMotionFallbackProps> = ({
  points = HERO_INSPECT_POINTS,
}) => {
  const validPoints = points.filter((p) => isValidLngLat(p.coordinates[0], p.coordinates[1]));
  const [cx, cy] = proj(SCENE_CENTER);

  return (
    <div
      role="img"
      aria-label="Static intelligence map of Cape Town showing the Valuation Core, Growth Corridor, and Zoning Coverage inspect points with catchment buffer rings."
      className="h-full min-h-[400px] w-full overflow-hidden bg-surface-950"
    >
      <svg
        viewBox={`0 0 ${VIEW_BOX_W} ${VIEW_BOX_H}`}
        preserveAspectRatio="xMidYMid slice"
        className="aspect-[15/8] max-h-screen w-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="fallback-terr" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0d2136" />
            <stop offset="100%" stopColor="#0a1220" />
          </linearGradient>
        </defs>

        <rect width={VIEW_BOX_W} height={VIEW_BOX_H} fill="url(#fallback-terr)" />

        {/* Cape Peninsula Coastline & Table Mountain Contour */}
        <path
          d={COASTLINE_PATH}
          fill="none"
          stroke="#0284c7"
          strokeWidth="1.5"
          strokeDasharray="4 2"
          opacity="0.45"
        />
        <path
          d={TABLE_MOUNTAIN_PATH}
          fill="#0369a1"
          fillOpacity="0.08"
          stroke="#38bdf8"
          strokeWidth="1"
          opacity="0.35"
        />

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
          <path
            key={`arc-${p.id}`}
            d={qArc(SCENE_CENTER, p.coordinates)}
            fill="none"
            stroke="#0e98d9"
            strokeWidth="1.5"
            opacity="0.6"
          />
        ))}

        {/* Beacons for inspect points */}
        {validPoints.map((p) => {
          const [x, y] = proj(p.coordinates);
          return (
            <g key={`beacon-${p.id}`}>
              <circle
                cx={toFixed(x)}
                cy={toFixed(y)}
                r="12"
                fill="none"
                stroke="#59c2ff"
                strokeWidth="1"
                opacity="0.35"
              />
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

        {/* Legend + telemetry. x is inset 104 units from each edge: the svg is
            cropped with `slice`, and a 16:10 viewport shows viewBox x ∈ [88, 1112],
            so anything nearer the edge than that is cut off on desktop. */}
        <text
          x={VIEW_BOX_W - 104}
          y={24}
          textAnchor="end"
          fill="#7fb7d9"
          fontSize="10"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          RINGS: 1.5 / 2.75 / 4.5 KM
        </text>
        <text
          x={104}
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
