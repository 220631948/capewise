/**
 * ============================================================
 * FILE: src/components/landing/HeroSceneFallback.tsx
 * PURPOSE:
 *   Static, zero-WebGL visual stand-in for TerrainHeroMap: an elegant
 *   SVG isometric Cape Town skyline, terrain strata, and orbital telemetry
 *   rings used when prefers-reduced-motion is active, WebGL is unavailable,
 *   or the viewport is mobile-sized. Renders instantly (LCP-safe) and keeps
 *   exact statutory valuation and spatial inspect-point information parity.
 *
 * RESPONSIBILITIES:
 *   - Render deterministic isometric SVG scene (mountain, terrain strata,
 *     building massing, orbital globe meridian arcs, and inspect beacons)
 *   - Mirror HERO_INSPECT_POINTS as static visual anchors
 *   - Stay fully aria-hidden as a decorative backdrop so screen readers focus
 *     on the semantic hero copy and accessible interactive controls
 *
 * ARCHITECTURE ROLE:
 *   Fallback mounted by HeroSection in place of TerrainHeroMap under
 *   reduced-motion / no-WebGL / narrow viewport conditions.
 *
 * KEY ELEMENTS:
 *   - HeroSceneFallback (exported React functional component)
 *   - HeroSceneFallbackProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - ./heroInspectPoints (HERO_INSPECT_POINTS type + data, maplibre-free)
 *
 * DATA FLOW:
 *   Input:
 *     points?: HeroInspectPoint[] (defaults to HERO_INSPECT_POINTS)
 *   Output:
 *     Static vector SVG + caption chips; zero WebGL, zero canvas, zero runtime network
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Enhanced with celestial orbital meridian arcs to reflect the
 *     dual-mode Macro Orbit / District Massing visual theme in SVG.
 *   - 2026-09-05: Initial build per approved landing 3D design spec.
 *
 * AI AGENT NOTES:
 *   - Pure SVG + CSS gradients only; NO canvas, NO maplibre import here.
 *   - Colors must strictly follow surface-* and primary-* token palette.
 * ============================================================
 */

import React from "react";
import { HERO_INSPECT_POINTS, type HeroInspectPoint } from "./heroInspectPoints";

export interface HeroSceneFallbackProps {
  points?: HeroInspectPoint[];
}

const VB_W = 1200;
const VB_H = 640;

function iso(x: number, y: number, z: number): [number, number] {
  const cx = VB_W / 2;
  const cy = VB_H * 0.62;
  const s = 30;
  return [cx + (x - y) * s * 0.9, cy + (x + y) * s * 0.45 - z * s];
}

function poly(points: [number, number, number][], fill: string, opacity = 1): string {
  return (
    points
      .map(([x, y, z]) => iso(x, y, z).map((v) => v.toFixed(1)).join(","))
      .join(" ") +
    "|" +
    fill +
    "|" +
    opacity
  );
}

interface Bar {
  x: number;
  y: number;
  h: number;
  w: number;
  fillTop: string;
  fillLeft: string;
  fillRight: string;
  label?: string;
}

function BarBlock({ x, y, h, w, fillTop, fillLeft, fillRight, label }: Bar) {
  const hw = w / 2;
  const top: [number, number, number][] = [
    [x - hw, y - hw, h],
    [x + hw, y - hw, h],
    [x + hw, y + hw, h],
    [x - hw, y + hw, h],
  ];
  const left: [number, number, number][] = [
    [x - hw, y + hw, h],
    [x - hw, y - hw, h],
    [x - hw, y - hw, 0],
    [x - hw, y + hw, 0],
  ];
  const right: [number, number, number][] = [
    [x + hw, y - hw, h],
    [x + hw, y + hw, h],
    [x + hw, y + hw, 0],
    [x + hw, y - hw, 0],
  ];
  return (
    <g>
      <polygon points={poly(left, "", 0).split("|")[0]} fill={fillLeft} />
      <polygon points={poly(right, "", 0).split("|")[0]} fill={fillRight} />
      <polygon points={poly(top, "", 0).split("|")[0]} fill={fillTop} />
      {label ? (
        <text
          x={iso(x, y, h + 0.2)[0]}
          y={iso(x, y, h + 0.2)[1]}
          textAnchor="middle"
          fill="#bfe4ff"
          fontSize="13"
          fontFamily="inherit"
          letterSpacing="0.08em"
          style={{ textTransform: "uppercase", opacity: 0.85 }}
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}

const BARS: Bar[] = [
  { x: -3.4, y: 0.4, h: 2.1, w: 0.55, fillTop: "#12314e", fillLeft: "#0a1c30", fillRight: "#0e2740", label: "CBO" },
  { x: -2.6, y: 0.9, h: 3.0, w: 0.62, fillTop: "#16405f", fillLeft: "#0b2138", fillRight: "#0f2c4a", label: "Valuation Core" },
  { x: -1.8, y: 0.3, h: 2.4, w: 0.55, fillTop: "#12314e", fillLeft: "#0a1c30", fillRight: "#0e2740" },
  { x: -2.9, y: -0.6, h: 1.5, w: 0.5, fillTop: "#0f2a44", fillLeft: "#091a2b", fillRight: "#0c2237" },
  { x: 2.6, y: 1.2, h: 1.2, w: 0.55, fillTop: "#12314e", fillLeft: "#0a1c30", fillRight: "#0e2740", label: "Corridor" },
  { x: 3.3, y: 0.5, h: 1.6, w: 0.6, fillTop: "#16405f", fillLeft: "#0b2138", fillRight: "#0f2c4a" },
  { x: 3.9, y: 1.4, h: 0.9, w: 0.5, fillTop: "#0f2a44", fillLeft: "#091a2b", fillRight: "#0c2237" },
  { x: -5.2, y: 2.4, h: 0.8, w: 0.6, fillTop: "#0e2740", fillLeft: "#081725", fillRight: "#0b2033", label: "Coastal Belt" },
];

const CONTOUR_STRATA = [
  { r: 6.4, o: 0.32 },
  { r: 5.2, o: 0.26 },
  { r: 4.0, o: 0.2 },
];

export const HeroSceneFallback: React.FC<HeroSceneFallbackProps> = ({
  points = HERO_INSPECT_POINTS,
}) => {
  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Base scene gradient */}
      <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_70%_-10%,rgba(14,152,217,0.22),transparent_60%),radial-gradient(90%_70%_at_20%_110%,rgba(31,56,100,0.55),transparent_60%),linear-gradient(180deg,#0b1020_0%,#0a1220_100%)]" />

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="absolute inset-0 h-full w-full"
        preserveAspectRatio="xMidYMid slice"
        role="presentation"
        focusable="false"
      >
        <defs>
          <linearGradient id="terr" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0d2136" />
            <stop offset="55%" stopColor="#0a1626" />
            <stop offset="100%" stopColor="#060b14" />
          </linearGradient>
          <radialGradient id="globe-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0e98d9" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#0b1020" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Macro Orbital Globe Ring Motif (Top Right) */}
        <g opacity="0.45">
          <circle cx="950" cy="180" r="140" fill="url(#globe-glow)" stroke="#0e98d9" strokeWidth="1" strokeDasharray="4 6" />
          <ellipse cx="950" cy="180" rx="140" ry="45" fill="none" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.4" />
          <ellipse cx="950" cy="180" rx="60" ry="140" fill="none" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.4" />
          <circle cx="950" cy="180" r="4" fill="#38bdf8" />
          <text x="965" y="185" fill="#7dd3fc" fontSize="11" letterSpacing="0.1em" style={{ textTransform: "uppercase" }}>
            Cape Town Orbit 18.42°E
          </text>
        </g>

        {/* Ground plane */}
        <polygon
          points={(() => {
            const a = iso(-8, -5, 0),
              b = iso(6, -5, 0),
              c = iso(6, 5, 0),
              d = iso(-8, 5, 0);
            return [a, b, c, d].map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
          })()}
          fill="url(#terr)"
          opacity="1"
        />

        {/* Isometric contour strata (terrain ridges) */}
        {CONTOUR_STRATA.map((s, i) => (
          <ellipse
            key={i}
            cx={iso(0, 0, 0)[0]}
            cy={iso(0, 0, 0)[1]}
            rx={s.r * 30 * 0.9}
            ry={s.r * 30 * 0.45}
            fill="none"
            stroke="#3fb9f5"
            strokeOpacity={s.o}
            strokeWidth="1"
            strokeDasharray="6 8"
          />
        ))}

        {/* Grid lines */}
        {Array.from({ length: 15 }).map((_, i) => {
          const g = -8 + i;
          const a = iso(g, -5, 0);
          const b = iso(g, 5, 0);
          const c = iso(-8, g - 8, 0);
          const d = iso(6, g - 8, 0);
          return (
            <g key={`g${i}`}>
              <line
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke="#1c3350"
                strokeOpacity={i % 3 === 0 ? 0.45 : 0.18}
                strokeWidth="1"
              />
              <line
                x1={c[0]}
                y1={c[1]}
                x2={d[0]}
                y2={d[1]}
                stroke="#1c3350"
                strokeOpacity={i % 3 === 0 ? 0.45 : 0.18}
                strokeWidth="1"
              />
            </g>
          );
        })}

        {/* 3D Buildings */}
        {BARS.map((b, i) => (
          <React.Fragment key={i}>
            <BarBlock {...b} />
          </React.Fragment>
        ))}

        {/* Beacon points over inspect positions */}
        {points.map((p, i) => {
          const gpos: Record<string, [number, number, number]> = {
            "cbd-valuation-core": [-2.2, 0.5, 3.0],
            "khayelitsha-corridor": [3.0, 1.1, 1.6],
            "coastal-belt": [-5.2, 2.4, 0.8],
          };
          const g = gpos[p.id] ?? [0, 0, 0];
          const [sx, sy] = iso(g[0], g[1], g[2]);
          return (
            <g key={p.id}>
              <circle cx={sx} cy={sy} r={10 + (i % 3)} fill="none" stroke="#59c2ff" strokeOpacity="0.35" />
              <circle cx={sx} cy={sy} r={5} fill="#59c2ff" fillOpacity="0.55" />
              <text
                x={sx + 12}
                y={sy + 4}
                fill="#eaf6ff"
                fontSize="12"
                fontFamily="inherit"
                letterSpacing="0.06em"
                style={{ textTransform: "uppercase" }}
              >
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Atmospheric grade overlay matching WebGL variant */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-surface-950/85 via-surface-950/20 to-surface-950/90" />
    </div>
  );
};
