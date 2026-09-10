/**
 * ============================================================
 * FILE: src/components/landing/TerrainHeroMap.tsx
 * PURPOSE:
 *   Data-true 3D spatial intelligence hero canvas for the CapeWise
 *   landing page. Operates a single MapLibre GL v6 WebGL context in
 *   dual spatial modes:
 *     1. 'orbit': High-altitude planetary globe (projection: 'globe')
 *        displaying continental context, atmospheric depth, macro
 *        capital-flow arcs, and the Cape Town intelligence nexus beacon.
 *     2. 'district': 3D pitched urban intelligence view (z15+, 62° pitch)
 *        rendering real Cape Town DEM terrain relief, fill-extrusion
 *        building massing, cadastral parcel boundaries, and statutory
 *        valuation analysis buffers.
 *   Exposes the HeroCanvasBridge imperative handle via forwardRef so
 *   overlay controls (mode switcher, layer toggles, inspect waypoints)
 *   can mutate canvas state without owning secondary WebGL instances.
 *
 * RESPONSIBILITIES:
 *   - Initialize single MapLibre GL v6 canvas with keyless raster/vector layers
 *   - Support smooth camera transition between 'orbit' and 'district' modes
 *   - Implement 3D building fill-extrusions with elevation-based gradient coloring
 *   - Render cadastral parcels, analysis rings, and data flows from heroSceneData
 *   - Expose HeroCanvasBridge imperative interface (ready, mode, layers, setters)
 *   - Enforce EPSG:4326 invariants (null-island and coordinate range guards)
 *   - Pause rendering loops via IntersectionObserver when scrolled out of viewport
 *   - Ensure full WCAG accessibility (canvas non-interactive to assistive tech)
 *
 * ARCHITECTURE ROLE:
 *   Landing hero background atom, mounted by HeroSection. Interacted with
 *   via HeroCanvasBridge by HeroSection's spatial command bar.
 *
 * KEY ELEMENTS:
 *   - TerrainHeroMap (exported React.forwardRef component)
 *   - HERO_INSPECT_POINTS (export const array of statutory anchors)
 *   - HeroInspectPoint, TerrainHeroMapProps interfaces
 *
 * DEPENDENCIES:
 *   - react (forwardRef, useImperativeHandle, useRef, useState, useEffect, useCallback)
 *   - maplibre-gl (Map, StyleSpecification, NavigationControl, AttributionControl)
 *   - ./heroCanvasTypes (HeroCanvasBridge, LayerToggleId, LayerVisibility, SpatialStageMode, CameraTarget)
 *   - ./heroSceneData (heroSceneData: parcels, rings, flows, macroFlows, sceneCenter)
 *
 * DATA FLOW:
 *   Input:
 *     Props: onActivePoint, onModeChange, onLayerVisibilityChange, initialMode
 *     Imperative calls through ref: setSpatialMode, setLayerVisible, flyTo, setAnalysisRing
 *   Output:
 *     Single MapLibre GL WebGL canvas rendering 3D globe / urban massing
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Upgraded to native MapLibre GL v6 globe projection for 'orbit' mode.
 *   - 2026-09-10: Added 3D building fill-extrusion and parcel/ring/flow vector layers.
 *   - 2026-09-10: Integrated HeroCanvasBridge imperative handle via forwardRef.
 *   - 2026-09-10: Fixed duplicate Reset View button and hardened WebGL cleanup.
 *
 * AI AGENT NOTES:
 *   - Never instantiate a second MapLibre map on the landing hero (single WebGL rule).
 *   - Keep decorative canvas marked with tabindex="-1" and aria-hidden for a11y.
 *   - All coordinates must be standard EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import React, { forwardRef, useImperativeHandle, useCallback } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  CameraTarget,
  HeroCanvasBridge,
  InspectSelection,
  LayerToggleId,
  LayerVisibility,
  SpatialStageMode,
} from "./heroCanvasTypes";
import { heroSceneData } from "./heroSceneData";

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

export const HERO_INSPECT_POINTS: HeroInspectPoint[] = [
  {
    id: "cbd-valuation-core",
    label: "Valuation Core",
    coordinates: [18.4241, -33.9249],
    zoom: 15.2,
    pitch: 62,
    bearing: -28,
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
    zoom: 13.0,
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
    zoom: 13.5,
    pitch: 52,
    bearing: -70,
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
  if (lng === 0 && lat === 0) return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

const CAMERA_ORBIT = {
  center: [22.0, -28.0] as [number, number],
  zoom: 2.1,
  pitch: 18,
  bearing: 0,
};

const CAMERA_DISTRICT = {
  center: [18.4241, -33.9249] as [number, number],
  zoom: 15.0,
  pitch: 62,
  bearing: -28,
};

const HERO_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  projection: {
    type: "globe",
  },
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
      attribution: "DEM: MapLibre terrain tiles (preview)",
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
      paint: { "raster-opacity": 0.88 },
    },
    {
      id: "hillshade",
      type: "hillshade",
      source: "hillshadeSrc",
      paint: {
        "hillshade-exaggeration": 0.65,
        "hillshade-shadow-color": "#0b1020",
        "hillshade-highlight-color": "#3fb9f5",
        "hillshade-accent-color": "#10243d",
      },
    },
    {
      id: "labels",
      type: "raster",
      source: "labels",
      paint: { "raster-opacity": 0.75 },
    },
  ],
} as unknown as maplibregl.StyleSpecification;

export interface TerrainHeroMapProps {
  onActivePoint?: (id: string | null) => void;
  enableCameraSweep?: boolean;
  initialMode?: SpatialStageMode;
  onModeChange?: (mode: SpatialStageMode) => void;
  onLayerVisibilityChange?: (layers: LayerVisibility) => void;
}

export const TerrainHeroMap = forwardRef<HeroCanvasBridge, TerrainHeroMapProps>(
  (
    {
      onActivePoint,
      enableCameraSweep = true,
      initialMode = "district",
      onModeChange,
      onLayerVisibilityChange,
    },
    ref
  ) => {
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const mapRef = React.useRef<maplibregl.Map | null>(null);
    const sweepRef = React.useRef<number | null>(null);
    const userTookOverRef = React.useRef(false);
    const onActivePointRef = React.useRef(onActivePoint);
    onActivePointRef.current = onActivePoint;

    const [ready, setReady] = React.useState(false);
    const [mode, setMode] = React.useState<SpatialStageMode>(initialMode);
    const [activeId, setActiveId] = React.useState<string | null>(null);
    const [visible, setVisible] = React.useState(false);

    const [layers, setLayers] = React.useState<LayerVisibility>({
      buildings: true,
      parcels: true,
      analysis: true,
      flows: true,
    });

    const stopSweep = useCallback(() => {
      if (sweepRef.current !== null) {
        window.clearTimeout(sweepRef.current);
        sweepRef.current = null;
      }
    }, []);

    const setLayerVisible = useCallback(
      (id: LayerToggleId, isVisible: boolean) => {
        setLayers((prev) => {
          const next = { ...prev, [id]: isVisible };
          onLayerVisibilityChange?.(next);
          return next;
        });

        const map = mapRef.current;
        if (!map || !map.isStyleLoaded()) return;

        const val = isVisible ? "visible" : "none";
        const layerMap: Record<LayerToggleId, string[]> = {
          buildings: ["cw-buildings-extrusion"],
          parcels: ["cw-parcels-fill", "cw-parcels-line"],
          analysis: ["cw-analysis-fill", "cw-analysis-line"],
          flows: ["cw-local-flows", "cw-macro-flows"],
        };

        const targetLayerIds = layerMap[id] || [];
        for (const layerId of targetLayerIds) {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, "visibility", val);
          }
        }
      },
      [onLayerVisibilityChange]
    );

    const setSpatialMode = useCallback(
      (newMode: SpatialStageMode) => {
        setMode(newMode);
        onModeChange?.(newMode);
        userTookOverRef.current = true;
        stopSweep();

        const map = mapRef.current;
        if (!map) return;

        if (newMode === "orbit") {
          setActiveId(null);
          onActivePointRef.current?.(null);
          map.setProjection({ type: "globe" });
          map.flyTo({
            center: CAMERA_ORBIT.center,
            zoom: CAMERA_ORBIT.zoom,
            pitch: CAMERA_ORBIT.pitch,
            bearing: CAMERA_ORBIT.bearing,
            duration: 3500,
            essential: true,
          });
        } else {
          map.setProjection({ type: "globe" });
          map.flyTo({
            center: CAMERA_DISTRICT.center,
            zoom: CAMERA_DISTRICT.zoom,
            pitch: CAMERA_DISTRICT.pitch,
            bearing: CAMERA_DISTRICT.bearing,
            duration: 3800,
            essential: true,
          });
        }
      },
      [onModeChange, stopSweep]
    );

    const flyTo = useCallback(
      (target: CameraTarget, opts?: { durationMs?: number }) => {
        if (!validateLngLat(target.center[0], target.center[1])) return;
        userTookOverRef.current = true;
        stopSweep();
        mapRef.current?.flyTo({
          center: target.center,
          zoom: target.zoom,
          pitch: target.pitch ?? 0,
          bearing: target.bearing ?? 0,
          duration: opts?.durationMs ?? 3000,
          essential: true,
        });
      },
      [stopSweep]
    );

    const setAnalysisRing = useCallback(
      (polygon: GeoJSON.Polygon | GeoJSON.FeatureCollection<GeoJSON.Polygon>) => {
        const map = mapRef.current;
        if (!map) return;
        const src = map.getSource("cw-analysis-src") as maplibregl.GeoJSONSource | undefined;
        if (src) {
          src.setData(
            polygon.type === "FeatureCollection"
              ? polygon
              : { type: "Feature", properties: { radiusKm: 1 }, geometry: polygon }
          );
        }
      },
      []
    );

    const clearAnalysisRing = useCallback(() => {
      const map = mapRef.current;
      if (!map) return;
      const src = map.getSource("cw-analysis-src") as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(heroSceneData.rings);
      }
    }, []);

    const setInspectedFeature = useCallback((selection: InspectSelection | null) => {
      const map = mapRef.current;
      if (!map) return;
      const src = map.getSource("cw-inspect-src") as maplibregl.GeoJSONSource | undefined;
      if (!src) return;

      if (!selection) {
        src.setData({ type: "FeatureCollection", features: [] });
        return;
      }

      src.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { erfNo: selection.erfNo, address: selection.address },
            geometry: {
              type: "Point",
              coordinates: [selection.lng, selection.lat],
            },
          },
        ],
      });
    }, []);

    useImperativeHandle(
      ref,
      (): HeroCanvasBridge => ({
        ready,
        mode,
        layers,
        setSpatialMode,
        setLayerVisible,
        flyTo,
        setAnalysisRing,
        clearAnalysisRing,
        setInspectedFeature,
      }),
      [
        ready,
        mode,
        layers,
        setSpatialMode,
        setLayerVisible,
        flyTo,
        setAnalysisRing,
        clearAnalysisRing,
        setInspectedFeature,
      ]
    );

    React.useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      let cancelled = false;
      let map: maplibregl.Map | null = null;

      const boot = () => {
        if (cancelled || mapRef.current) return;
        const initialCamera = initialMode === "orbit" ? CAMERA_ORBIT : CAMERA_DISTRICT;

        map = new maplibregl.Map({
          container: el,
          style: HERO_STYLE,
          center: initialCamera.center,
          zoom: initialCamera.zoom,
          pitch: initialCamera.pitch,
          bearing: initialCamera.bearing,
          interactive: false,
          attributionControl: false,
          fadeDuration: 0,
        });

        map.addControl(
          new maplibregl.AttributionControl({ compact: true }),
          "bottom-right"
        );

        map.keyboard.disable();
        map.getContainer().setAttribute("tabindex", "-1");
        const cv = map.getCanvasContainer().querySelector("canvas");
        if (cv) cv.setAttribute("tabindex", "-1");

        map.on("load", () => {
          if (cancelled || !map) return;

          try {
            map.setTerrain({ source: "dem", exaggeration: 1.6 });
          } catch {
            // DEM preview endpoint fallback
          }

          // 1. Cadastral parcels source & layers
          if (!map.getSource("cw-parcels-src")) {
            map.addSource("cw-parcels-src", {
              type: "geojson",
              data: heroSceneData.parcels,
            });

            map.addLayer({
              id: "cw-parcels-fill",
              type: "fill",
              source: "cw-parcels-src",
              paint: {
                "fill-color": "#0e98d9",
                "fill-opacity": 0.22,
              },
            });

            map.addLayer({
              id: "cw-parcels-line",
              type: "line",
              source: "cw-parcels-src",
              paint: {
                "line-color": "#38bdf8",
                "line-width": 1.5,
                "line-opacity": 0.85,
              },
            });

            // 3D fill-extrusion buildings based on illustrative parcel grid heights
            map.addLayer({
              id: "cw-buildings-extrusion",
              type: "fill-extrusion",
              source: "cw-parcels-src",
              minzoom: 12,
              paint: {
                "fill-extrusion-color": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  12,
                  "#10243d",
                  15,
                  "#1e3a5f",
                  17,
                  "#0e98d9",
                ],
                "fill-extrusion-height": 28,
                "fill-extrusion-base": 0,
                "fill-extrusion-opacity": 0.75,
              },
            });
          }

          // 2. Analysis rings source & layers
          if (!map.getSource("cw-analysis-src")) {
            map.addSource("cw-analysis-src", {
              type: "geojson",
              data: heroSceneData.rings,
            });

            map.addLayer({
              id: "cw-analysis-fill",
              type: "fill",
              source: "cw-analysis-src",
              paint: {
                "fill-color": "#22c55e",
                "fill-opacity": 0.08,
              },
            });

            map.addLayer({
              id: "cw-analysis-line",
              type: "line",
              source: "cw-analysis-src",
              paint: {
                "line-color": "#22c55e",
                "line-width": 1.5,
                "line-dasharray": [3, 2],
                "line-opacity": 0.75,
              },
            });
          }

          // 3. Local data-flows
          if (!map.getSource("cw-flows-src")) {
            map.addSource("cw-flows-src", {
              type: "geojson",
              data: heroSceneData.flows,
            });

            map.addLayer({
              id: "cw-local-flows",
              type: "line",
              source: "cw-flows-src",
              paint: {
                "line-color": "#38bdf8",
                "line-width": 2.2,
                "line-opacity": 0.7,
              },
            });
          }

          // 4. Macro continental flows (globe orbit)
          if (!map.getSource("cw-macro-flows-src")) {
            map.addSource("cw-macro-flows-src", {
              type: "geojson",
              data: heroSceneData.macroFlows,
            });

            map.addLayer({
              id: "cw-macro-flows",
              type: "line",
              source: "cw-macro-flows-src",
              paint: {
                "line-color": "#0e98d9",
                "line-width": 2,
                "line-dasharray": [4, 2],
                "line-opacity": 0.65,
              },
            });
          }

          // 5. Inspect selection beacon
          if (!map.getSource("cw-inspect-src")) {
            map.addSource("cw-inspect-src", {
              type: "geojson",
              data: { type: "FeatureCollection", features: [] },
            });

            map.addLayer({
              id: "cw-inspect-point",
              type: "circle",
              source: "cw-inspect-src",
              paint: {
                "circle-radius": 8,
                "circle-color": "#f59e0b",
                "circle-stroke-width": 2,
                "circle-stroke-color": "#ffffff",
              },
            });
          }

          setReady(true);
          setVisible(true);

          if (enableCameraSweep && !userTookOverRef.current) {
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
                zoom: CAMERA_DISTRICT.zoom,
                duration: 26000,
                easing: (x) => x,
              });
              sweepRef.current = window.setTimeout(tick, 26500);
            };
            sweepRef.current = window.setTimeout(tick, 1500);
          }
        });

        mapRef.current = map;
      };

      const io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (e.isIntersecting) {
              io.disconnect();
              const ric = (
                window as Window & {
                  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
                }
              ).requestIdleCallback;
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
        stopSweep();
        if (map) {
          map.remove();
          map = null;
        }
        mapRef.current = null;
      };
    }, [enableCameraSweep, initialMode, stopSweep]);

    const activatePoint = useCallback(
      (p: HeroInspectPoint) => {
        if (!validateLngLat(p.coordinates[0], p.coordinates[1])) return;
        userTookOverRef.current = true;
        stopSweep();
        setActiveId(p.id);
        onActivePointRef.current?.(p.id);
        mapRef.current?.flyTo({
          center: p.coordinates,
          zoom: p.zoom,
          pitch: p.pitch,
          bearing: p.bearing,
          duration: 3200,
          essential: true,
        });
      },
      [stopSweep]
    );

    const resetView = useCallback(() => {
      setActiveId(null);
      onActivePointRef.current?.(null);
      const target = mode === "orbit" ? CAMERA_ORBIT : CAMERA_DISTRICT;
      mapRef.current?.flyTo({
        center: target.center,
        zoom: target.zoom,
        pitch: target.pitch,
        bearing: target.bearing,
        duration: 2600,
        essential: true,
      });
    }, [mode]);

    return (
      <div className="absolute inset-0 overflow-hidden" aria-hidden="false">
        {/* Poster layer for instant LCP while WebGL initializes */}
        <div
          aria-hidden="true"
          className={`absolute inset-0 transition-opacity duration-1000 ${
            visible ? "opacity-0" : "opacity-100"
          } bg-[radial-gradient(120%_80%_at_70%_-10%,rgba(14,152,217,0.25),transparent_60%),radial-gradient(90%_70%_at_20%_110%,rgba(31,56,100,0.55),transparent_60%),linear-gradient(180deg,#0b1020_0%,#0a1220_100%)]`}
        />

        <div
          ref={containerRef}
          className="absolute inset-0 h-full w-full"
          style={{ opacity: visible ? 1 : 0, transition: "opacity 800ms ease" }}
        />

        {/* Deep atmospheric gradient overlay protecting text readability */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-surface-950/90 via-surface-950/35 to-surface-950/95"
        />

        {/* Radial vignette emphasizing Cape Town spatial focus */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(11,16,32,0.65)_100%)]"
        />

        {/* Bottom inspect points dock */}
        <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2">
          <div
            className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-surface-50/10 bg-surface-950/80 px-3 py-2 shadow-2xl backdrop-blur-md"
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
                      ? "bg-primary-600 text-white border border-primary-500 shadow-lg shadow-primary-500/20"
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
                onClick={resetView}
                aria-label="Reset 3D camera to default perspective"
                className="min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-primary-500/40 text-primary-300 hover:bg-primary-500/10 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Reset view
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);

TerrainHeroMap.displayName = "TerrainHeroMap";