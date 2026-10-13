/**
 * ============================================================
 * FILE: src/components/landing/TerrainHeroMap.tsx
 * PURPOSE:
 *   Single unified MapLibre GL canvas implementing the HeroCanvasBridge
 *   interface for HeroSection.tsx integration. Replaces the previous
 *   dual-canvas (WebGL + MapLibre) architecture with a single map
 *   instance serving as the terrain hero visualization.
 *
 * RESPONSIBILITIES:
 *   - Initialize and manage one MapLibre GL map instance
 *   - Render layer stack: Esri dark raster, buildings,
 *     parcels, analysis rings, data flows
 *   - Expose HeroCanvasBridge imperative API via forwardRef
 *   - Animate camera choreography on viewport intersection
 *   - Handle inspect-point click interactions
 *
 * ARCHITECTURE ROLE:
 *   Consumed by HeroSection.tsx via React.lazy dynamic import.
 *   Imports type contracts from heroCanvasTypes.ts, scene data
 *   from heroSceneData.ts, and inspect points from heroInspectPoints.ts.
 *
 * KEY ELEMENTS:
 *   - TerrainHeroMap (named React.FC, default export)
 *   - TerrainHeroMapProps interface
 *   - HeroCanvasBridge imperative handle (forwardRef)
 *   - RAF animation loop for flow dashes
 *   - IntersectionObserver for camera/loop lifecycle
 *
 * DEPENDENCIES:
 *   - maplibre-gl ^6.11.2 (declare the installed range, never a stale one)
 *   - motion/react (~12.x, for motion.div wrapper)
 *   - heroCanvasTypes.ts, heroSceneData.ts, heroInspectPoints.ts
 *
 * DATA FLOW:
 *   Input: visibleLayers prop — seeds visibleLayersState at mount only; HeroSection passes the same
 *          toggle set it publishes as the chips' aria-pressed. Later changes arrive as
 *          HeroCanvasBridge.setLayerVisible calls, which are the only other writer of that state.
 *   Output: map canvas renders; onReady fires once the hero's own geojson content is on the map
 *           (NOT once the whole style has finished loading — see PERF-029 in CHANGE NOTES)
 *
 * CHANGE NOTES:
 *   - Replaces prior dual-canvas WebGL hero architecture
 *   - All coords EPSG:4326 [lng, lat]; isValidLngLat guards enforced
 *   - OpenFreeMap buildings wrapped in defensive try/catch (type gap)
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init in this lazy chunk (entry is config-free).
 *   - 2026-10-07 PERF-021: the map container class is `absolute!` (important) because MapLibre
 *     adds `.maplibregl-map{position:relative}` from the lazy vendor-gis CSS chunk, which landed
 *     ~0.8s after first paint, put the canvas back into flow and cost the landing page 0.2696 CLS.
 *   - 2026-10-08 OPT-059/PERF-029: terrain, the analysis ring, the click handler, `onReady` and the
 *     camera settle moved off `map.on('load')` onto `load` + `styledata` + `sourcedata`, gated by
 *     `heroContentReady()`. Reason, measured: `load` is never delivered for this style (deployed origin,
 *     headed Chromium and a 120-line no-app page all agree — docs/performance/06 PERF-029), and whole-style
 *     readiness is unreachable too — `isStyleLoaded()` was still false at 30 s because the Esri labels
 *     raster and the mis-declared `demotiles-terrain` DEM never finish at the shipped camera on a
 *     1440x2231 canvas. The two geojson sources the side effects actually consume are loaded by ~4 s
 *     (ab30) / 14 s (ab35), so that is the gate, plus `getLayer('hero-labels')` so the ring's `beforeId`
 *     target exists. `isReadyRef` + the three `map.off` calls make the body run exactly once and detach.
 *     Measured after: terrain applied, ring layers created, camera at SETTLE_CAMERA z14 — before: all three
 *     absent at 30 s. Still NOT fixed here and deliberately out of scope: the DEM `tiles:[…tiles.json]`
 *     key (owns PERF-025's decode errors), `INITIAL_CAMERA.pitch: 62` which MapLibre clamps to 60, and
 *     `map.loaded()` which remains false — this change removes the dependency on it, it does not fix it.
 *   - 2026-10-08 OPT-058: layer visibility is now driven by the `TOGGLE_LAYERS` ownership map (toggle id ->
 *     the MapLibre layer ids that toggle owns) iterated over `TOGGLE_IDS`, replacing the old loop that
 *     tested `visibleLayersState.includes(layerId as LayerToggleId)`. Layer ids and toggle ids are disjoint
 *     sets, so that comparison was always false and the first click forced every managed layer to `none`
 *     permanently while the chips still reported them pressed (measured: ab29-interact.json).
 *     `hillshade` and `hero-labels` are deliberately NOT in the map — they are basemap chrome with no
 *     toggle among the four labels, so they stay permanently default-visible, exactly as at rest today.
 *     `analysis` owns the ring layers because `setAnalysisRing` is the only writer of them; the
 *     `hero-inspected-point` highlight stays unmanaged because its lifecycle belongs to
 *     `setInspectedFeature` / the inspect-point chips, not to a layer filter.
 *     The effect also re-runs on `heroReady`: the ring layers do not exist at mount, and `getLayer` returns
 *     nothing for the style's own layers during the mount pass (ab29/ab35 both saw all six still `(unset)`
 *     at rest), so one apply after the ready body is what makes a click that landed earlier stick.
 *
 *   - 2026-10-09 LANDING-P0 terrain removal: the `demotiles-terrain` `raster-dem` source pointed its
 *     `tiles:` array at `terrain-tiles/tiles.json` — a TileJSON metadata document, not a tile URL template —
 *     so every "tile" was a JSON body MapLibre tried to decode as an image. Measured on the deployed origin:
 *     33–34 `InvalidStateError: The source image could not be decoded` per desktop/tablet load with ZERO 4xx/5xx
 *     responses (i.e. not an availability problem, contradicting the 404 framing in docs/performance/06
 *     PERF-025). The source, its dependent `hillshade` layer and the `setTerrain` call are removed; the hero is
 *     a flat-tiled basemap with OpenFreeMap extrusions and is now described that way in copy. `INITIAL_CAMERA.pitch`
 *     is 60 because MapLibre clamps the previous 62 anyway — the code now says what the engine does.
 *     Attribution: `attributionControl: false` hid every credit while the hero fetches Esri rasters and
 *     OSM-derived OpenFreeMap buildings; the control is now enabled (compact) and the buildings source declares
 *     its own attribution. Whether this satisfies each upstream licence is a policy question, not settled here.
 *     Parcel fills previously matched on `residential|business|industrial` while `heroSceneData` emits CoCT-style
 *     `MU|GB1|GR1|SR2|GN1` codes, so every parcel fell through to the grey default and the "Zoning Coverage"
 *     story was visually absent. The match expression now keys the real fixture codes.
 *   - 2026-10-11 a11y: the one-shot `querySelectorAll('a, button')` sweep that predates this file's
 *     aria-hidden wrapper could not see the attribution links, because maplibre-gl 6.11.2 builds them in
 *     `_updateData`, bound to `styledata`/`sourcedata`/`terrain` (attribution_control.ts:76-78,118) — all
 *     after this effect returns. Re-enabling `attributionControl` on 2026-10-09 (above) is what put
 *     focusable nodes in here at all, so the licence fix silently reintroduced a WCAG 2.4.3 violation:
 *     keyboard focus landing inside an `aria-hidden="true"` subtree. The sweep now runs continuously via a
 *     childList-only MutationObserver (attribute writes cannot re-trigger it), also covers `summary`
 *     (MapLibre's compact toggle is a `<details>`/`<summary>` pair, attribution_control.ts:67-68), and is
 *     disconnected in the effect cleanup. NOT measured in a browser: this scene is opt-in, so the campaign's
 *     axe runs never rendered this subtree and cannot show the before or after state.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 invariant: reject [0,0] via isValidLngLat
 *   - Do not re-add a `raster-dem` source without a tile URL TEMPLATE (…/{z}/{x}/{y}.terrain) or a `url:`
 *     TileJSON. `tiles:` expects images; feeding it a TileJSON document reproduces the decode-error loop.
 *   - motion imported from motion/react, not framer-motion
 *   - Do not drop the `!` from `absolute!` on the map container — see PERF-021 in CHANGE NOTES.
 *   - Do not re-gate hero behaviour on `map.on('load')` or `isStyleLoaded()`: for this style neither is
 *     reliably reached. Gate on the sources the feature consumes. See PERF-029 above.
 *   - Layer visibility is keyed by toggle id through `TOGGLE_LAYERS` only. Never compare a MapLibre layer id
 *     to a `LayerToggleId` and never cast one to the other to silence the type error (OPT-058). Adding a
 *     layer means either adding it under its owning toggle id or leaving it out of the map on purpose.
 *   - No code comments outside this header block
 * ============================================================
 */
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import { motion } from 'motion/react';
import type {
  CameraTarget,
  HeroCanvasBridge,
  InspectSelection,
  LayerToggleId,
  LayerVisibility,
  SpatialStageMode,
} from './heroCanvasTypes';
import type { FeatureCollection, Polygon } from 'geojson';
import { heroSceneData } from './heroSceneData';
import {
  type HeroInspectPoint,
  isValidLngLat,
} from './heroInspectPoints';

export interface TerrainHeroMapProps {
  visibleLayers?: LayerToggleId[];
  onReady?: () => void;
  initialMode?: SpatialStageMode;
  onActivePoint?: (id: string) => void;
  onModeChange?: (mode: SpatialStageMode) => void;
  onLayerVisibilityChange?: (layers: LayerVisibility) => void;
  enableCameraSweep?: boolean;
}

const CAMERA_FLY_DURATION = 4000;
const CAMERA_EASE_MS = 4000;
const CAMERA_START_DELAY_MS = 1200;
const RAF_FRAME_INTERVAL = 16;

const ZONING_COLOR: Record<string, string> = {
  MU: '#f59e0b',
  GB1: '#22c55e',
  GR1: '#84cc16',
  SR2: '#3b82f6',
  GN1: '#14b8a6',
};
const ZONING_DEFAULT_COLOR = '#94a3b8';

const TOGGLE_IDS: readonly LayerToggleId[] = ['buildings', 'parcels', 'analysis', 'flows'];

const TOGGLE_LAYERS: Record<LayerToggleId, readonly string[]> = {
  buildings: ['hero-buildings-fill'],
  parcels: ['hero-parcels-fill', 'hero-parcels-stroke'],
  analysis: ['hero-analysis-ring-fill', 'hero-analysis-ring-stroke'],
  flows: ['hero-flow-lines'],
};

const INITIAL_CAMERA = {
  lng: 18.4241,
  lat: -33.82,
  zoom: 10.8,
  pitch: 60,
  bearing: -18,
};
const SETTLE_CAMERA = {
  lng: 18.4241,
  lat: -33.9249,
  zoom: 14,
  pitch: 55,
  bearing: 0,
};

const BUILDING_SOURCE_LAYER = 'building';
const FLAT_FIT_CAMERA = {
  lng: 18.4241,
  lat: -33.9249,
  zoom: 12,
  pitch: 0,
  bearing: 0,
};

export const TerrainHeroMap = forwardRef<HeroCanvasBridge, TerrainHeroMapProps>(
  ({
    visibleLayers = [],
    onReady,
    initialMode = 'orbit',
    onActivePoint: _onActivePoint,
    onModeChange,
    onLayerVisibilityChange: _onLayerVisibilityChange,
    enableCameraSweep: _enableCameraSweep,
  }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isAnimatingRef = useRef(false);
    const isReadyRef = useRef(false);
    const inspectedPointRef = useRef<HeroInspectPoint | null>(null);
    const [spatialMode, setSpatialModeState] = useState<SpatialStageMode>(initialMode);
    const [visibleLayersState, setVisibleLayersState] = useState<LayerToggleId[]>(visibleLayers);
    const [heroReady, setHeroReady] = useState(false);
    const rafIdRef = useRef<number>(0);

    const setSpatialMode = useCallback((mode: SpatialStageMode) => {
      setSpatialModeState(mode);
      onModeChange?.(mode);
    }, [onModeChange]);

    const setLayerVisible = useCallback((id: LayerToggleId, visible: boolean) => {
      setVisibleLayersState(prev => {
        if (visible && !prev.includes(id)) return [...prev, id];
        if (!visible) return prev.filter(v => v !== id);
        return prev;
      });
    }, []);

    const flyTo = useCallback((target: CameraTarget, opts?: { durationMs?: number }) => {
      const map = mapRef.current;
      if (!map) return;
      map.flyTo({
        center: target.center,
        zoom: target.zoom,
        pitch: target.pitch ?? 55,
        bearing: target.bearing ?? 0,
        duration: opts?.durationMs ?? CAMERA_FLY_DURATION,
        essential: true,
      });
    }, []);

    const setAnalysisRing = useCallback((polygon: Polygon | FeatureCollection<Polygon>) => {
      const map = mapRef.current;
      if (!map) return;

      const sourceId = 'hero-analysis-ring';
      const layerId = 'hero-analysis-ring-fill';
      const strokeId = 'hero-analysis-ring-stroke';

      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getLayer(strokeId)) map.removeLayer(strokeId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);

      const data = polygon.type === 'FeatureCollection' ? polygon : {
        type: 'Feature' as const,
        geometry: polygon,
        properties: {},
      };

      map.addSource(sourceId, {
        type: 'geojson',
        data,
      });

      map.addLayer({
        id: layerId,
        type: 'fill',
        source: sourceId,
        paint: {
          'fill-color': '#f59e0b',
          'fill-opacity': 0.08,
        },
      }, 'hero-labels');

      map.addLayer({
        id: strokeId,
        type: 'line',
        source: sourceId,
        paint: {
          'line-color': '#f59e0b',
          'line-width': 2,
          'line-opacity': 0.7,
        },
      }, 'hero-labels');
    }, []);

    const clearAnalysisRing = useCallback(() => {
      const map = mapRef.current;
      if (!map) return;

      const layerFill = 'hero-analysis-ring-fill';
      const layerStroke = 'hero-analysis-ring-stroke';
      const sourceId = 'hero-analysis-ring';

      if (map.getLayer(layerFill)) map.removeLayer(layerFill);
      if (map.getLayer(layerStroke)) map.removeLayer(layerStroke);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }, []);

    const setInspectedFeature = useCallback((selection: InspectSelection | null) => {
      inspectedPointRef.current = selection ? {
        id: selection.erfNo,
        label: selection.erfNo,
        coordinates: [selection.lng, selection.lat],
        zoom: 14,
        pitch: 55,
        bearing: 0,
        // The clicked parcel comes from heroSceneData's generated grid: the erf number
        // and street address are invented, but they render as a heading that looks like a
        // real CoCT cadastral record. Labelling it here is what makes the card truthful;
        // do not drop the prefix when reformatting this copy.
        heading: `Sample parcel · ${selection.address}`,
        body: selection.zoning,
        stat: '',
        statLabel: '',
      } : null;
      const map = mapRef.current;
      if (!map) return;

      const layerId = 'hero-inspected-point';
      const sourceId = 'hero-inspected-point';

      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);

      if (!selection || !isValidLngLat(selection.lng, selection.lat)) return;

      map.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [selection.lng, selection.lat] },
          properties: {},
        },
      });

      map.addLayer({
        id: layerId,
        type: 'circle',
        source: sourceId,
        paint: {
          'circle-radius': 8,
          'circle-color': '#f59e0b',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      }, 'hero-labels');
    }, []);

    useImperativeHandle(ref, () => ({
      ready: isReadyRef.current,
      mode: spatialMode,
      layers: {
        buildings: visibleLayersState.includes('buildings'),
        parcels: visibleLayersState.includes('parcels'),
        analysis: visibleLayersState.includes('analysis'),
        flows: visibleLayersState.includes('flows'),
      },
      setSpatialMode,
      setLayerVisible,
      flyTo,
      setAnalysisRing,
      clearAnalysisRing,
      setInspectedFeature,
    }), [spatialMode, visibleLayersState, setSpatialMode, setLayerVisible, flyTo, setAnalysisRing, clearAnalysisRing, setInspectedFeature]);

    const prefersReducedMotion = typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    useEffect(() => {
      const container = containerRef.current;
      if (!container || mapRef.current) return;

      const map = new maplibregl.Map({
        container,
        style: {
          version: 8,
          sources: {
            'esri-dark-gray': {
              type: 'raster',
              tiles: [
                'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
              ],
              tileSize: 256,
              attribution: 'Esri Dark Gray',
            },
            'esri-dark-gray-labels': {
              type: 'raster',
              tiles: [
                'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
              ],
              tileSize: 256,
              attribution: 'Esri Dark Gray Reference',
            },
            'openfreemap-buildings': {
              type: 'vector',
              url: 'https://tiles.openfreemap.org/planet',
              attribution: 'Buildings © OpenStreetMap contributors via OpenFreeMap',
            },
            'hero-parcels': {
              type: 'geojson',
              data: heroSceneData.parcels,
            },
            'hero-flows': {
              type: 'geojson',
              data: heroSceneData.flows,
            },
          },
          layers: [
            {
              id: 'esri-dark-gray-base',
              type: 'raster',
              source: 'esri-dark-gray',
              paint: { 'raster-opacity': 0.85 },
            },
            {
              id: 'hero-buildings-fill',
              type: 'fill-extrusion',
              source: 'openfreemap-buildings',
              'source-layer': BUILDING_SOURCE_LAYER,
              minzoom: 15,
              paint: {
                'fill-extrusion-color': '#334155',
                'fill-extrusion-height': ['get', 'render_height'],
                'fill-extrusion-base': ['get', 'render_min_height'],
                'fill-extrusion-opacity': 0.6,
              },
            },
            {
              id: 'hero-parcels-fill',
              type: 'fill',
              source: 'hero-parcels',
              paint: {
                'fill-color': [
                  'match',
                  ['get', 'zoning'],
                  'MU', ZONING_COLOR.MU,
                  'GB1', ZONING_COLOR.GB1,
                  'GR1', ZONING_COLOR.GR1,
                  'SR2', ZONING_COLOR.SR2,
                  'GN1', ZONING_COLOR.GN1,
                  ZONING_DEFAULT_COLOR,
                ],
                'fill-opacity': 0.35,
              },
            },
            {
              id: 'hero-parcels-stroke',
              type: 'line',
              source: 'hero-parcels',
              paint: {
                'line-color': '#ffffff',
                'line-width': 0.5,
                'line-opacity': 0.4,
              },
            },
            {
              id: 'hero-flow-lines',
              type: 'line',
              source: 'hero-flows',
              paint: {
                'line-color': '#f59e0b',
                'line-width': 1.5,
                'line-opacity': 0.6,
                'line-dasharray': [0, 4],
              },
            },
            {
              id: 'hero-labels',
              type: 'raster',
              source: 'esri-dark-gray-labels',
              paint: { 'raster-opacity': 0.9 },
            },
          ],
        },
        center: [INITIAL_CAMERA.lng, INITIAL_CAMERA.lat],
        zoom: INITIAL_CAMERA.zoom,
        pitch: INITIAL_CAMERA.pitch,
        bearing: INITIAL_CAMERA.bearing,
        attributionControl: { compact: true },
      });

      // a11y: this canvas is decorative and its container carries aria-hidden="true", so nothing
      // inside it may be focusable. One sweep is not enough: MapLibre builds its attribution links
      // from styledata/sourcedata handlers (maplibre-gl 6.11.2 attribution_control.ts:76-78,118),
      // which fire after this effect returns. The observer keeps the invariant true for nodes the
      // library injects later. Only childList is watched, so the attribute writes cannot re-trigger
      // it, and the attribution text stays visible — which is what the data licences require.
      const stripFocusability = (root: HTMLElement) => {
        root
          .querySelectorAll<HTMLElement>('a[href], button, summary, input, select, textarea')
          .forEach((el) => el.setAttribute('tabindex', '-1'));
      };
      map.keyboard.disable();
      map.getContainer().setAttribute('tabindex', '-1');
      const cv = map.getCanvasContainer().querySelector('canvas');
      if (cv) cv.setAttribute('tabindex', '-1');
      stripFocusability(container);
      const focusGuard = new MutationObserver(() => stripFocusability(container));
      focusGuard.observe(container, { childList: true, subtree: true });

      const HERO_GEOJSON_SOURCES = ['hero-parcels', 'hero-flows'];
      const heroContentReady = () =>
        !!map.getLayer('hero-labels') && HERO_GEOJSON_SOURCES.every((id) => map.isSourceLoaded(id));

      const runReadySideEffects = () => {
        if (isReadyRef.current || !heroContentReady()) return;

        map.off('load', runReadySideEffects);
        map.off('styledata', runReadySideEffects);
        map.off('sourcedata', runReadySideEffects);

        if (heroSceneData.rings) {
          setAnalysisRing(heroSceneData.rings);
        }

        isReadyRef.current = true;
        setHeroReady(true);
        onReady?.();

        map.on('click', (e: maplibregl.MapMouseEvent) => {
          const clickedPoint = inspectedPointRef.current;
          if (!clickedPoint || !isValidLngLat(clickedPoint.coordinates[0], clickedPoint.coordinates[1])) return;

          const toleranceDeg = 0.001;
          const dx = Math.abs(e.lngLat.lng - clickedPoint.coordinates[0]);
          const dy = Math.abs(e.lngLat.lat - clickedPoint.coordinates[1]);
          if (dx <= toleranceDeg && dy <= toleranceDeg) {
            setInspectedFeature({
              erfNo: clickedPoint.label,
              address: clickedPoint.heading,
              zoning: clickedPoint.body,
              lng: clickedPoint.coordinates[0],
              lat: clickedPoint.coordinates[1],
            });
          }
        });

        if (!prefersReducedMotion) {
          setTimeout(() => {
            if (!mapRef.current) return;
            map.easeTo({
              center: [SETTLE_CAMERA.lng, SETTLE_CAMERA.lat],
              zoom: SETTLE_CAMERA.zoom,
              pitch: SETTLE_CAMERA.pitch,
              bearing: SETTLE_CAMERA.bearing,
              duration: CAMERA_EASE_MS,
            });
          }, CAMERA_START_DELAY_MS);
        }
      };

      map.on('load', runReadySideEffects);
      map.on('styledata', runReadySideEffects);
      map.on('sourcedata', runReadySideEffects);

      mapRef.current = map;

      return () => {
        isReadyRef.current = false;
        isAnimatingRef.current = false;
        cancelAnimationFrame(rafIdRef.current);
        focusGuard.disconnect();
        map.remove();
        mapRef.current = null;
      };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      TOGGLE_IDS.forEach(toggleId => {
        const visible = visibleLayersState.includes(toggleId);
        TOGGLE_LAYERS[toggleId].forEach(id => {
          try {
            if (map.getLayer(id)) {
              map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
            }
          } catch (_e) {
            // defensive: layoutProperty may fail on unloaded layers
          }
        });
      });
    }, [visibleLayersState, heroReady]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      let observer: IntersectionObserver | null = null;

      const startLoop = () => {
        isAnimatingRef.current = true;
        let lastTime = performance.now();

        const tick = (now: number) => {
          if (!isAnimatingRef.current || !mapRef.current) return;

          const delta = now - lastTime;
          if (delta >= RAF_FRAME_INTERVAL) {
            lastTime = now;
            try {
              const flowsLayer = map.getLayer('hero-flow-lines');
              if (flowsLayer) {
                const current = map.getPaintProperty('hero-flow-lines', 'line-dasharray') as number[] | null;
                const phase = current ? current[1] : 4;
                const newPhase = (phase + 0.05) % 8;
                map.setPaintProperty('hero-flow-lines', 'line-dasharray', [0, 4 + newPhase]);
              }
            } catch (_e) {
              // paint property may fail during unload
            }
          }

          rafIdRef.current = requestAnimationFrame(tick);
        };

        rafIdRef.current = requestAnimationFrame(tick);
      };

      const stopLoop = () => {
        isAnimatingRef.current = false;
        cancelAnimationFrame(rafIdRef.current);
      };

      observer = new IntersectionObserver(
        entries => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              startLoop();
            } else {
              stopLoop();
            }
          });
        },
        { threshold: 0.1 }
      );

      if (containerRef.current) {
        observer.observe(containerRef.current);
      }

      return () => {
        stopLoop();
        observer?.disconnect();
      };
    }, []);

    return (
      <motion.div
        ref={containerRef}
        // IMPORTANT: maplibre adds `.maplibregl-map{position:relative;overflow:hidden}` from the
        // lazy `vendor-gis` chunk CSS, which lands ~0.8s after first paint and has the same
        // specificity as Tailwind's `.absolute`. Without the important flag the hero canvas flips
        // from a full-bleed backdrop into the document flow, dropping a 400px block above the hero
        // copy and scoring 0.2696 of the landing page's 0.2707 CLS (PERF-021).
        className="absolute! inset-0 h-full w-full"
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.8 }}
      />
    );
  }
);

TerrainHeroMap.displayName = 'TerrainHeroMap';
