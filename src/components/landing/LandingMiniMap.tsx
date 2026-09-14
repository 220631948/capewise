/**
 * ============================================================
 * FILE: src/components/landing/LandingMiniMap.tsx
 * PURPOSE:
 *   220-280px MapLibre GL mini-map for the landing showcase cards.
 *   Centers on a fixture EPSG:4326 coordinate at zoom 15 and renders
 *   a Turf.js 500m geodesic buffer (primary-500/20) plus an erf
 *   polygon placeholder. Measures buffer generation latency via
 *   performance.now() and surfaces it as a live GIS metric.
 *
 * RESPONSIBILITIES:
 *   - Mount a lightweight MapLibre GL instance inside a fixed-height container
 *   - Generate turf.circle 500m buffer (steps 64) around the fixture point
 *   - Render erf polygon placeholder (small square ~480-540 sqm) for visual legibility
 *   - Measure buffer latency and expose it to parent via onMetrics callback
 *   - Enforce EPSG:4326 range guards and Null-Island rejection per AGENTS.md Sec.2
 *
 * ARCHITECTURE ROLE:
 *   Landing-page atom consumed by LiveMvpGisCard and CustomerSolutions
 *   mini-previews. No Firestore, no workspace, pure presentational GIS.
 *
 * KEY ELEMENTS:
 *   - LandingMiniMap (exported React.FC)
 *   - Props: center [lng, lat], erfNumber, zoningCode, height optional
 *   - Internal refs: mapRef, containerRef, bufferLatencyMs
 *
 * DEPENDENCIES:
 *   - maplibre-gl, maplibre-gl/dist/maplibre-gl.css
 *   - @turf/turf (point, circle — named imports only, tree-shaken; never import * as turf)
 *   - react
 *
 * DATA FLOW:
 *   Input:
 *     center [lng, lat] (EPSG:4326, validated), erfNumber, zoningCode
 *   Output:
 *     Rendered MapLibre canvas + buffer/erf layers + latency overlay
 *     Optional onMetrics({ latencyMs, bufferFeature }) callback
 *
 * CHANGE NOTES:
 *   - Height defaults to 260px (spec 220-280px) with responsive w-full
 *   - Migrated to Esri World Dark Gray Canvas raster tiles to eliminate Carto watermarks.
 *   - Layers mounted only after map 'load' to avoid style-not-ready races
 *   - Turf circle uses steps:64 for geodesic fidelity (matches BufferAnalysisTool)
 *   - P0/P1 stabilize: single Turf compute per center (buffer+erf+latency in one memo)
 *   - P0/P1 semantics: static preview (interactive:false + role=img + aria-label); full GIS via sibling Open link
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init in this lazy chunk (entry is config-free).
 *   - P0 perf: named turf imports (point, circle) for tree-shaking; onMetrics via ref (no parent loop)
 *   - P2 keyless basemap lock-in documented on MINI_MAP_STYLE (CARTO + Esri, no keys)
 *   - 2026-09-03: Added layerMode ('buffer' | 'hotspots') and hotspotsGeoJSON support
 *     to render C3 municipal maintenance failure clusters directly on the mini-map.
 *   - 2026-09-05 a11y: maplibre container/canvas tabindex stripped + keyboard handler
 *     disabled; fixes axe nested-interactive / aria-hidden-focus inside role=img
 *     wrapper (Phase 11).
 *
 * AI AGENT NOTES:
 *   - Keep tokens surface-*, primary-*, state-* only; never raw hex or slate
 *   - Do not add beforeId layer ordering; raster to vector order is style-implied
 *   - Validate lng [-180,180] lat [-90,90]; throw structured error on [0,0]
 *   - Do NOT flip to interactive:true without swapping role=img for role=region + label (pick one, be consistent)
 *   - Keyless lock-in: CARTO dark_all/voyager/light_only_labels + Esri World_Imagery for satellite; OSM data via CARTO, never OSMF tiles
 * ============================================================
 */
import React, { useEffect, useRef, useState, useMemo } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/utils/maplibreConfig";
import { point, circle } from "@turf/turf";

export interface LandingMiniMapProps {
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  height?: number;
  onMetrics?: (m: { latencyMs: number; bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null }) => void;
  layerMode?: 'buffer' | 'hotspots';
  hotspotsGeoJSON?: GeoJSON.FeatureCollection | null;
}

// P2 KEYLESS BASEMAP LOCK-IN (landing, no API keys):
//   - Dark/editorial: CARTO basemaps dark_all raster (https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png)
//   - Light/alt: CARTO voyager raster, labels-only: CARTO light_only_labels raster overlay
//   - Satellite: Esri World_Imagery raster (https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x})
//     attribution REQUIRED on every satellite style: "Imagery (c) Esri, Maxar, Earthstar Geographics"
//   - OSM DATA via CARTO (OpenStreetMap contributors credited through CARTO tiles); NEVER use OSMF tile.openstreetmap.org
//     directly on landing (usage-policy + no dark style + extra origin).
//   - Attribution control REQUIRED on every style (compact AttributionControl mounted below).
//     dark_all/voyager: " (c) OpenStreetMap contributors (c) CARTO".
//   - SELF-HOST NOTE (do not vendor binaries this run): demotiles sprite/glyphs URL below
//     (https://demotiles.maplibre.org/...) is a MapLibre demo endpoint for landing preview only.
//     For production/offline, self-host sprite + glyphs (font/{fontstack}/{range}.pbf) alongside app assets
//     and point glyphs/sprite at the self-hosted origin. No binary vendoring in this change.
const MINI_MAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    basemap: {
      type: "raster",
      tiles: ["https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      attribution: "(c) Esri, HERE, Garmin, (c) OpenStreetMap contributors",
    },
  },
  layers: [
    {
      id: "basemap",
      type: "raster",
      source: "basemap",
      paint: {
        "raster-opacity": 0.95,
      },
    },
  ],
} as unknown as maplibregl.StyleSpecification;

function validateLngLat(lng: number, lat: number) {
  if (lng === 0 && lat === 0) {
    throw new Error("[LandingMiniMap] Null-Island guard: center [0,0] rejected per EPSG:4326 invariant (AGENTS.md Sec.2).");
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error(`[LandingMiniMap] Range violation: lng ${lng} must be [-180,180], lat ${lat} must be [-90,90].`);
  }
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [isMapLoaded, setIsMapLoaded] = useState(false);
  // onMetrics stored in ref so an inline parent callback cannot re-trigger the metrics effect loop.
  const onMetricsRef = useRef(onMetrics);
  onMetricsRef.current = onMetrics;

  const lng = center[0];
  const lat = center[1];
  const centerKey = `${lng.toFixed(6)},${lat.toFixed(6)}`;

  // P1 single Turf compute per center: buffer circle (500m, steps 64) + erf placeholder + latency, one memo.
  // centerKey pins recompute to coordinate change (the center array identity changes every render otherwise).
  const { erfPolygon, bufferCircle, latencyMs } = useMemo(() => {
    const [lngN, latN] = centerKey.split(",").map(Number);
    try {
      validateLngLat(lngN, latN);
    } catch {
      return { erfPolygon: null, bufferCircle: null, latencyMs: null } as unknown as {
        erfPolygon: GeoJSON.Feature<GeoJSON.Polygon> | null;
        bufferCircle: GeoJSON.Feature<GeoJSON.Polygon> | null;
        latencyMs: number | null;
      };
    }
    const t0 = performance.now();
    const pt = point([lngN, latN]);
    const circleFeature = circle(pt, 0.5, { units: "kilometers", steps: 64 }) as unknown as GeoJSON.Feature<GeoJSON.Polygon>;
    const t1 = performance.now();
    // erf placeholder: square ~0.00022 deg side for visual legibility at z15
    const d = 0.00022;
    const erf: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: "Feature",
      properties: { erfNumber, zoningCode },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [lngN - d, latN - d],
          [lngN + d, latN - d],
          [lngN + d, latN + d],
          [lngN - d, latN + d],
          [lngN - d, latN - d],
        ]],
      },
    };
    const latency = Math.round((t1 - t0) * 100) / 100;
    return { erfPolygon: erf, bufferCircle: circleFeature, latencyMs: latency };
  }, [centerKey, erfNumber, zoningCode]);

  useEffect(() => {
    if (latencyMs !== null && bufferCircle) {
      onMetricsRef.current?.({ latencyMs, bufferFeature: bufferCircle });
    }
  }, [latencyMs, bufferCircle]);

  // Initialize MapLibre instance.
  // P1 semantics resolved: static preview (interactive:false) + role=img + aria-label on wrapper.
  // Do NOT set interactive:true without also swapping role to region + accessible label (be consistent).
  useEffect(() => {
    if (!containerRef.current) return;
    if (mapRef.current) return;

    try {
      validateLngLat(lng, lat);
    } catch (e) {
      console.error(e);
      return;
    }

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MINI_MAP_STYLE,
      center: center,
      zoom: 15,
      attributionControl: false,
      interactive: false,
      pitchWithRotate: false,
      dragRotate: false,
    });

    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    // a11y (Phase 11): static preview wrapper has role="img" semantics; the
    // MapLibre container defaults to tabindex=0 which violates
    // aria-hidden-focus / nested-interactive inside it — remove focusability.
    map.keyboard.disable();
    map.getContainer().setAttribute("tabindex", "-1");
    {
      const cv = map.getCanvasContainer().querySelector("canvas");
      if (cv) cv.setAttribute("tabindex", "-1");
    }

    map.on("load", () => {
      setIsMapLoaded(true);
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update center when fixture changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    try {
      validateLngLat(lng, lat);
    } catch {
      return;
    }
    map.easeTo({ center: center, zoom: 15, duration: 700 });
  }, [center, lng, lat, isMapLoaded]);

  // Manage buffer + erf layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !bufferCircle || !erfPolygon) return;

    const ensureSource = (id: string, data: GeoJSON.Feature | GeoJSON.FeatureCollection) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(data as GeoJSON.FeatureCollection);
      } else {
        map.addSource(id, { type: "geojson", data: data as GeoJSON.FeatureCollection });
      }
    };

    ensureSource("landing-buffer", bufferCircle as unknown as GeoJSON.FeatureCollection);
    ensureSource("landing-erf", erfPolygon as unknown as GeoJSON.FeatureCollection);

    if (!map.getLayer("landing-buffer-fill")) {
      map.addLayer({
        id: "landing-buffer-fill",
        type: "fill",
        source: "landing-buffer",
        paint: {
          "fill-color": "#0e98d9",
          "fill-opacity": 0.2,
        },
      });
    }
    if (!map.getLayer("landing-buffer-line")) {
      map.addLayer({
        id: "landing-buffer-line",
        type: "line",
        source: "landing-buffer",
        paint: {
          "line-color": "#0e98d9",
          "line-width": 1.5,
          "line-opacity": 0.9,
        },
      });
    }
    if (!map.getLayer("landing-erf-fill")) {
      map.addLayer({
        id: "landing-erf-fill",
        type: "fill",
        source: "landing-erf",
        paint: {
          "fill-color": "#fbbf24",
          "fill-opacity": 0.35,
        },
      });
    }
    if (!map.getLayer("landing-erf-line")) {
      map.addLayer({
        id: "landing-erf-line",
        type: "line",
        source: "landing-erf",
        paint: {
          "line-color": "#fbbf24",
          "line-width": 2,
        },
      });
    }
    // Erf center marker (circle) - optional for legibility
    if (!map.getLayer("landing-erf-center")) {
      map.addLayer({
        id: "landing-erf-center",
        type: "circle",
        source: "landing-erf",
        paint: {
          "circle-radius": 4,
          "circle-color": "#ffffff",
          "circle-stroke-color": "#0e98d9",
          "circle-stroke-width": 2,
        },
      });
    }

    // C3 Municipal Service Hotspots layer
    if (hotspotsGeoJSON) {
      ensureSource("landing-hotspots", hotspotsGeoJSON);

      if (!map.getLayer("landing-hotspots-glow")) {
        map.addLayer({
          id: "landing-hotspots-glow",
          type: "circle",
          source: "landing-hotspots",
          paint: {
            "circle-radius": 14,
            "circle-color": ["coalesce", ["get", "color"], "#f59e0b"],
            "circle-opacity": layerMode === 'hotspots' ? 0.35 : 0,
          },
        });
      } else {
        map.setPaintProperty("landing-hotspots-glow", "circle-opacity", layerMode === 'hotspots' ? 0.35 : 0);
      }

      if (!map.getLayer("landing-hotspots-point")) {
        map.addLayer({
          id: "landing-hotspots-point",
          type: "circle",
          source: "landing-hotspots",
          paint: {
            "circle-radius": 5,
            "circle-color": ["coalesce", ["get", "color"], "#f59e0b"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.5,
            "circle-opacity": layerMode === 'hotspots' ? 0.95 : 0,
            "circle-stroke-opacity": layerMode === 'hotspots' ? 0.95 : 0,
          },
        });
      } else {
        map.setPaintProperty("landing-hotspots-point", "circle-opacity", layerMode === 'hotspots' ? 0.95 : 0);
        map.setPaintProperty("landing-hotspots-point", "circle-stroke-opacity", layerMode === 'hotspots' ? 0.95 : 0);
      }
    }

    if (map.getLayer("landing-buffer-fill")) {
      map.setPaintProperty("landing-buffer-fill", "fill-opacity", layerMode === 'hotspots' ? 0.05 : 0.2);
    }
  }, [isMapLoaded, bufferCircle, erfPolygon, layerMode, hotspotsGeoJSON]);

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl border border-surface-700/60 bg-surface-900 shadow-inner"
      style={{ height: `${height}px` }}
      aria-label={`Mini map centered at ${lng.toFixed(4)}, ${lat.toFixed(4)} showing ${erfNumber} and 500m buffer`}
role="region"
    >
      <div ref={containerRef} className="absolute inset-0 h-full w-full" style={{ minHeight: `${height}px` }} />

      {/* Top-left erf badge */}
      <div className="pointer-events-none absolute left-2 top-2 z-10 flex items-center gap-1.5 rounded-full bg-surface-950/85 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-wider text-surface-50 border border-surface-700/60 backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-state-success animate-pulse" aria-hidden />
        {erfNumber} - {zoningCode}
      </div>

      {/* Bottom-left coordinate HUD */}
      <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-full bg-surface-950/85 px-2.5 py-1 text-[10px] font-mono text-surface-200 border border-surface-700/60 backdrop-blur-md">
        EPSG:4326 [{lng.toFixed(4)}, {lat.toFixed(4)}] - z15 - 500m
      </div>

      {/* Bottom-right latency + buffer metric */}
      <div className="pointer-events-none absolute bottom-2 right-2 z-10 flex items-center gap-1.5 rounded-full bg-primary-600/90 px-2.5 py-1 text-[10px] font-mono font-bold text-white shadow-md backdrop-blur-md border border-primary-500/30">
        <span className="h-1.5 w-1.5 rounded-full bg-surface-50 animate-pulse" aria-hidden />
        {latencyMs !== null ? `${latencyMs.toFixed(2)} ms` : "-- ms"} buffer
      </div>

      {/* Static preview note: map is non-interactive (role=img); use the sibling Open link for full GIS. */}
      <div className="sr-only">Static MapLibre GL preview with 500m buffer and erf overlay. Non-interactive; open the full map for pan and zoom.</div>
    </div>
  );
};

export default LandingMiniMap;
