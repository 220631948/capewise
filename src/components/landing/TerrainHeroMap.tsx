/**
 * ============================================================
 * FILE: src/components/landing/TerrainHeroMap.tsx
 * PURPOSE:
 *   Data-true 3D hero backdrop for the CapeWise landing page: a
 *   MapLibre map pitched over real Cape Town terrain (raster-dem
 *   hillshade + terrain toggle) with a slow cinematic sweep and three
 *   user-triggerable "urban intelligence" inspect points carrying real
 *   CoCT valuation / planning copy.
 *
 * RESPONSIBILITIES:
 *   - Mount one MapLibre map (Esri dark-gray canvas base + terrain)
 *   - Run the cinematic idle camera sweep (Cape Point -> Table Mountain
 *     -> CBD basin) unless the user takes over via an inspect point
 *   - Expose three inspect points (CBD / Khayelitsha / Coastal belt) as
 *     real <button>s; activation fly-tos the camera and emits onActivePoint
 *   - Enforce EPSG:4326 invariants (null-island + range guards)
 *
 * ARCHITECTURE ROLE:
 *   Landing hero background atom, mounted by HeroSection; copy dock lives
 *   in HeroSection, this component renders only the canvas + inspect chips.
 *
 * KEY ELEMENTS:
 *   - TerrainHeroMap (exported React.FC)
 *   - HERO_INSPECT_POINTS (export const: id/label/center/copy/meta)
 *
 * DEPENDENCIES:
 *   - react
 *   - maplibre-gl (terrain + hillshade + raster sources)
 *
 * DATA FLOW:
 *   Input:
 *     onActivePoint?(id: string) callback for the copy dock
 *   Output:
 *     MapLibre WebGL canvas + inspect-point buttons; no network writes
 *
 * CHANGE NOTES:
 *   - 2026-09-05: a11y - keyboard handler disabled + tabindex stripped on the
 *     decorative canvas (axe aria-hidden-focus fix, verified via axe scan).
 *   - 2026-09-05: initial build per docs/superpowers/specs/2026-09-05-
 *     capewise-landing-3d-design.md (approved).
 *   - 2026-09-05: Fixed IntersectionObserver callback syntax errors
 *     that were causing TypeScript parsing failures.
 *
 * AI AGENT NOTES:
 *   - Keyless sources only (Esri raster + demotiles DEM preview); keep the
 *     same self-host caveat as LandingMiniMap (no binary vendoring).
 *   - interactive: false by design; inspect buttons sit outside the canvas.
 *   - All coordinates EPSG:4326 [lng, lat]; null-island + range guards apply
 *     (AGENTS.md Sec.2).
 * ============================================================
 */

import React from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export interface HeroInspectPoint {
  id: string;
  label: string;
  coordinates: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  heading: string;
  body: string;
  stat: string;
  statLabel: string;
}

// Real Cape Town anchors (EPSG:4326). Copy sourced from existing landing
// fixtures: CoCT GV2025 valuation roll, MPBL C3 service observatory.
export const HERO_INSPECT_POINTS: HeroInspectPoint[] = [
  {
    id: "cbd-valuation-core",
    label: "Valuation Core",
    coordinates: [18.4241, -33.9249],
    zoom: 14.5,
    pitch: 60,
    bearing: -30,
    heading: "Cape Town CBD — Statutory Valuation Core",
    body:
      "Highest-density GV2025 roll assessment cluster. CapeWise reconciles " +
      "zoning, erf extent, and the FY2025 residential/commercial rate factors " +
      "band by band against Surveyor-General cadastral boundaries.",
    stat: "FY2025",
    statLabel: "res. 0.0063 / comm. 0.0126 rate-in-the-rand applied per band",
  },
  {
    id: "khayelitsha-corridor",
    label: "Growth Corridor",
    coordinates: [18.6674, -34.0403],
    zoom: 12.5,
    pitch: 55,
    bearing: 15,
    heading: "Khayelitsha — C3 Service-Delivery Corridor",
    body:
      "MPBL Municipal Observatory hot zone. Service-request failure clusters " +
      "are spatially binned and surfaced alongside valuation growth pressure, " +
      "so planners see maintenance debt before it prices in.",
    stat: "C3",
    statLabel: "live service-request hotspot layer in the Planning Observatory",
  },
  {
    id: "coastal-belt",
    label: "Zoning Coverage",
    coordinates: [18.3775, -33.9055],
    zoom: 12,
    pitch: 50,
    bearing: -75,
    heading: "Coastal Belt — Zoning & Single-Residential Coverage",
    body:
      "SR1-dominated littoral with flood and setback overlays. CapeWise " +
      "pre-screens scheme rules per erf before valuation, so a single parcel " +
      "query returns zoning feasibility and statutory rates together.",
    stat: "SR1",
    statLabel: "single-residential zoning dominant across the coastal belt",
  },
];

function validateLngLat(lng: number, lat: number): boolean {
  if (lng === 0 && lat === 0) return false; // null-island guard (AGENTS.md Sec.2)
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

// Keyless style: Esri dark-gray canvas raster + demotiles terrain DEM.
// SELF-HOST NOTE (same as LandingMiniMap): demotiles DEM/glyphs are MapLibre
// demo endpoints for landing preview only; self-host before production.
const HERO_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    basemap: {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution: "(c) Esri, HERE, Garmin, (c) OpenStreetMap contributors",
    },
    labels: {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution: "(c) Esri, HERE, Garmin, (c) OpenStreetMap contributors",
    },
    dem: {
      type: "raster-dem",
      url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json",
      tileSize: 256,
      maxzoom: 14,
      attribution:
        "DEM: MapLibre terrain tiles (preview); AWS Terrain Tiles contributors",
    },
    hillshadeSrc: {
      type: "raster-dem",
      url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json",
      tileSize: 256,
      maxzoom: 14,
    },
  },
  layers: [
    {
      id: "basemap",
      type: "raster",
      source: "basemap",
      paint: { "raster-opacity": 0.85 },
    },
    {
      id: "hillshade",
      type: "hillshade",
      source: "hillshadeSrc",
      paint: {
        "hillshade-exaggeration": 0.6,
        "hillshade-shadow-color": "#0b1020",
        "hillshade-highlight-color": "#3fb9f5",
        "hillshade-accent-color": "#10243d",
      },
    },
    {
      id: "labels",
      type: "raster",
      source: "labels",
      paint: { "raster-opacity": 0.7 },
    },
  ],
} as unknown as maplibregl.StyleSpecification;

export interface TerrainHeroMapProps {
  onActivePoint?: (id: string | null) => void;
  /** Set by HeroSection after reduced-motion/mobile checks; the map never
   *  self-disables — the parent decides which scene to mount. */
  enableCameraSweep?: boolean;
}

const CAMERA_HOME = {
  center: [18.4241, -33.82] as [number, number],
  zoom: 10.8,
  pitch: 62,
  bearing: -18,
};

export const TerrainHeroMap: React.FC<TerrainHeroMapProps> = ({
  onActivePoint,
  enableCameraSweep = true,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<maplibregl.Map | null>(null);
  const sweepRef = React.useRef<number | null>(null);
  const userTookOverRef = React.useRef(false);
  const onActivePointRef = React.useRef(onActivePoint);
  onActivePointRef.current = onActivePoint;
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [visible, setVisible] = React.useState(false);

  // Mount MapLibre only when the hero is near/into the viewport.
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let map: maplibregl.Map | null = null;

    const boot = () => {
      if (cancelled || mapRef.current) return;
      map = new maplibregl.Map({
        container: el,
        style: HERO_STYLE,
        center: CAMERA_HOME.center,
        zoom: CAMERA_HOME.zoom,
        pitch: CAMERA_HOME.pitch,
        bearing: CAMERA_HOME.bearing,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
      });
      map.addControl(
        new maplibregl.AttributionControl({ compact: true }),
        "bottom-right"
      );
      // a11y: decorative preview maps must not be keyboard-focusable and must
      // not trap Tab (fixes axe aria-hidden-focus + nested-interactive).
      map.keyboard.disable();
      map.getContainer().setAttribute("tabindex", "-1");
      const cv = map.getCanvasContainer().querySelector("canvas");
      if (cv) cv.setAttribute("tabindex", "-1");
      map.on("load", () => {
        if (cancelled || !map) return;
        try {
          map.setTerrain({ source: "dem", exaggeration: 1.6 });
        } catch {
          // DEM may be unavailable (preview endpoint); keep hillshade-only.
        }
        if (enableCameraSweep && !userTookOverRef.current) {
          // Slow cinematic drift: long flyTo hops between sweep keys.
          const sweepTargets = [
            { center: [18.37, -33.9] as [number, number], bearing: -34, pitch: 60 },
            { center: [18.48, -33.95] as [number, number], bearing: 6, pitch: 58 },
            { center: [18.42, -33.8] as [number, number], bearing: -18, pitch: 62 },
          ];
          let i = 0;
          const tick = () => {
            if (!map || cancelled || userTookOverRef.current) return;
            const t = sweepTargets[i % sweepTargets.length];
            i += 1;
            map.easeTo({
              center: t.center,
              bearing: t.bearing,
              pitch: t.pitch,
              zoom: CAMERA_HOME.zoom,
              duration: 26000,
              easing: (x) => x,
            });
            sweepRef.current = window.setTimeout(tick, 26500);
          };
          sweepRef.current = window.setTimeout(tick, 1200);
        }
      });
      mapRef.current = map;
      setVisible(true);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            io.disconnect();
            const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
              .requestIdleCallback;
if (ric) {
             ric(() => boot(), { timeout: 1500 });
           } else {
             window.setTimeout(boot, 400);
           }
            break;
          }
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(el);

    return () => {
      cancelled = true;
      io.disconnect();
      if (sweepRef.current !== null) window.clearTimeout(sweepRef.current);
      if (map) {
        map.remove();
        map = null;
      }
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activatePoint = React.useCallback((p: HeroInspectPoint) => {
    if (!validateLngLat(p.coordinates[0], p.coordinates[1])) return;
    const map = mapRef.current;
    userTookOverRef.current = true;
    if (sweepRef.current !== null) {
      window.clearTimeout(sweepRef.current);
      sweepRef.current = null;
    }
    setActiveId(p.id);
    onActivePointRef.current?.(p.id);
    map?.flyTo({
      center: p.coordinates,
      zoom: p.zoom,
      pitch: p.pitch,
      bearing: p.bearing,
      duration: 3500,
      essential: true,
    });
  }, []);

  const clearActive = React.useCallback(() => {
    setActiveId(null);
    onActivePointRef.current?.(null);
    mapRef.current?.flyTo({
      center: CAMERA_HOME.center,
      zoom: CAMERA_HOME.zoom,
      pitch: CAMERA_HOME.pitch,
      bearing: CAMERA_HOME.bearing,
      duration: 2600,
      essential: true,
    });
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="false">
      {/* Poster layer (pre-mount / while booting): gradient so LCP paint is instant */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 transition-opacity duration-1000 ${
          visible ? "opacity-0" : "opacity-100"
        } bg-[radial-gradient(120%_80%_at_70%_-10%,rgba(14,152,217,0.22),transparent_60%),radial-gradient(90%_70%_at_20%_110%,rgba(31,56,100,0.55),transparent_60%),linear-gradient(180deg,#0b1020_0%,#0a1220_100%)]`}
      />
      <div
        ref={containerRef}
        className="absolute inset-0 h-full w-full"
        style={{ opacity: visible ? 1 : 0, transition: "opacity 900ms ease" }}
      />

      {/* Grade overlays to keep copy legible over the 3D scene */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-surface-950/85 via-surface-950/20 to-surface-950/90"
      />

      {/* Inspect points: real buttons outside the WebGL canvas */}
      <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2">
        <div
          className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-surface-50/10 bg-surface-950/70 px-3 py-2 shadow-2xl backdrop-blur-md"
          role="group"
          aria-label="3D urban intelligence inspect points"
        >
{HERO_INSPECT_POINTS.map((p) => {
             const active = p.id === activeId;
             return (
               <button
                 key={p.id}
                 type="button"
                 onClick={() => activatePoint(p)}
                 aria-pressed={active}
                 className={`min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                   active
                     ? "bg-primary-600 text-white border border-primary-500"
                     : "bg-surface-800/60 text-surface-200 hover:bg-surface-700/70 border border-surface-50/10"
                 }`}
               >
                 {p.label}
               </button>
             );
           })}
           {activeId && (
             <button
               type="button"
               onClick={clearActive}
               aria-label="Return to cinematic sweep"
               className="min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-primary-500/40 text-primary-300 hover:bg-primary-500/10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
             >
               Reset view
             </button>
           )}
          {activeId && (
            <button
              type="button"
              onClick={clearActive}
              aria-label="Return to cinematic sweep"
              className="min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-primary-500/40 text-primary-300 hover:bg-primary-500/10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Reset view
            </button>
          )}
        </div>
      </div>
    </div>
  );
};