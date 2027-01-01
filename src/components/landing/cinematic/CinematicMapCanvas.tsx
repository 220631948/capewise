/**
 * ============================================================
 * FILE: src/components/landing/cinematic/CinematicMapCanvas.tsx
 * PURPOSE:
 *   Single, persistent WebGL MapLibre GL background canvas for the
 *   CapeWise Cinematic Geospatial Product Film.
 *
 * RESPONSIBILITIES:
 *   - Initialize and manage exactly ONE MapLibre GL map instance
 *   - Configure authentic 3D Table Mountain mesh via AWS Terrarium Raster-DEM
 *   - Render OpenFreeMap 3D building extrusions and Cape Town zoning cadastre
 *   - Provide 60 FPS camera mutation bridge via jumpToPose()
 *   - Manage layer visibility (buildings, parcels, flows, analysis, corridors)
 *   - Handle WebGL context loss and recovery gracefully
 *   - Strictly prevent keyboard focus leaks into aria-hidden canvas
 *
 * ARCHITECTURE ROLE:
 *   Persistent fixed-viewport canvas mounted at page root under Landing.tsx.
 *   Exposes CinematicCanvasBridge to ScrollDirector and InteractionCoordinator.
 *
 * INVARIANTS:
 *   - Single WebGL canvas budget: no secondary map instances
 *   - EPSG:4326 [longitude, latitude] coordinates only
 *   - Raster-DEM uses genuine tile PNG template (zero decode errors)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Replaced deprecated React.MutableRefObject with React.RefObject
 *     in CinematicMapViewportProps for React 19 ESLint compliance.
 * ============================================================
 */

import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import { MapResilienceShell } from '@/components/map/MapResilienceShell';
import type { MapLibreErrorReportResult } from '@/utils/maplibreErrorClassifier';
import type {
  CinematicCameraPose,
  CinematicCanvasBridge,
  CinematicLayerState,
  InteractionMode,
} from './cinematicTypes';
import { CINEMATIC_KEYFRAMES } from './cinematicKeyframes';
import { heroSceneData } from '../heroSceneData';

export interface CinematicMapCanvasProps {
  onReady?: () => void;
  initialProgress?: number;
  interactive?: boolean;
  className?: string;
  ref?: React.Ref<CinematicCanvasBridge>;
}

const ZONING_COLOR: Record<string, string> = {
  MU: '#f59e0b',
  GB1: '#22c55e',
  GR1: '#84cc16',
  SR2: '#3b82f6',
  GN1: '#14b8a6',
};
const ZONING_DEFAULT_COLOR = '#94a3b8';

const INITIAL_POSE = CINEMATIC_KEYFRAMES[0].camera;

interface CinematicMapViewportProps {
  attachCanvas: (nextCanvas: EventTarget | null) => void;
  reportMapError: (eventOrError: unknown) => MapLibreErrorReportResult;
  remountKey: number;
  mapRef: React.RefObject<maplibregl.Map | null>;
  isReadyRef: React.RefObject<boolean>;
  interactiveRef: React.RefObject<boolean>;
  onReadyRef: React.RefObject<(() => void) | undefined>;
  setupTerrainAndSourcesRef: React.RefObject<(() => void) | null>;
  onMapReady: () => void;
}

const CinematicMapViewport: React.FC<CinematicMapViewportProps> = ({
  attachCanvas,
  reportMapError,
  remountKey,
  mapRef,
  isReadyRef,
  interactiveRef,
  onReadyRef,
  setupTerrainAndSourcesRef,
  onMapReady,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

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
            attribution: 'Esri Reference',
          },
          'aws-terrarium-dem': {
            type: 'raster-dem',
            tiles: [
              'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
            ],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 15,
          },
          'aws-terrarium-dem-hillshade': {
            type: 'raster-dem',
            tiles: [
              'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
            ],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 15,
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
            paint: { 'raster-opacity': 0.88 },
          },
          {
            id: 'terrain-hillshade',
            type: 'hillshade',
            source: 'aws-terrarium-dem-hillshade',
            paint: {
              'hillshade-shadow-color': '#030712',
              'hillshade-highlight-color': '#38bdf8',
              'hillshade-accent-color': '#0e98d9',
              'hillshade-exaggeration': 0.65,
            },
          },
          {
            id: 'hero-buildings-fill',
            type: 'fill-extrusion',
            source: 'openfreemap-buildings',
            'source-layer': 'building',
            minzoom: 13,
            paint: {
              'fill-extrusion-color': '#1e293b',
              'fill-extrusion-height': ['get', 'render_height'],
              'fill-extrusion-base': ['get', 'render_min_height'],
              'fill-extrusion-opacity': 0.65,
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
                'MU',
                ZONING_COLOR.MU,
                'GB1',
                ZONING_COLOR.GB1,
                'GR1',
                ZONING_COLOR.GR1,
                'SR2',
                ZONING_COLOR.SR2,
                'GN1',
                ZONING_COLOR.GN1,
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
              'line-dasharray': [2, 4],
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
      center: [INITIAL_POSE.lng, INITIAL_POSE.lat],
      zoom: INITIAL_POSE.zoom,
      pitch: INITIAL_POSE.pitch,
      bearing: INITIAL_POSE.bearing,
      attributionControl: false,
    });

    // Initially disable interactive gestures for cinematic scroll control
    if (!interactiveRef.current) {
      map.boxZoom.disable();
      map.scrollZoom.disable();
      map.dragPan.disable();
      map.dragRotate.disable();
      map.keyboard.disable();
      map.doubleClickZoom.disable();
      map.touchZoomRotate.disable();
    }

    // Accessibility guard: ensure attribution links do not leak into Tab sequence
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

    // Handle 3D terrain activation on style load
    const setupTerrainAndSources = () => {
      try {
        if (!map.getTerrain() && map.getSource('aws-terrarium-dem')) {
          map.setTerrain({
            source: 'aws-terrarium-dem',
            exaggeration: 1.25,
          });
        }

        // Mount analysis ring layer if ring data exists
        if (heroSceneData.rings && !map.getSource('hero-analysis-ring')) {
          map.addSource('hero-analysis-ring', {
            type: 'geojson',
            data: heroSceneData.rings,
          });
          map.addLayer(
            {
              id: 'hero-analysis-ring-fill',
              type: 'fill',
              source: 'hero-analysis-ring',
              layout: { visibility: 'none' },
              paint: {
                'fill-color': '#f59e0b',
                'fill-opacity': 0.08,
              },
            },
            'hero-labels'
          );
          map.addLayer(
            {
              id: 'hero-analysis-ring-stroke',
              type: 'line',
              source: 'hero-analysis-ring',
              layout: { visibility: 'none' },
              paint: {
                'line-color': '#f59e0b',
                'line-width': 2,
                'line-opacity': 0.7,
              },
            },
            'hero-labels'
          );
        }
      } catch {
        // ignore potential load race conditions
      }

      if (!isReadyRef.current) {
        isReadyRef.current = true;
        onMapReady();
        onReadyRef.current?.();
      }
    };

    const handleMapError = (event: unknown) => {
      reportMapError(event);
    };

    setupTerrainAndSourcesRef.current = setupTerrainAndSources;
    map.on('load', setupTerrainAndSources);
    map.on('styledata', setupTerrainAndSources);
    map.on('error', handleMapError);

    attachCanvas(map.getCanvas() ?? null);
    mapRef.current = map;

    return () => {
      isReadyRef.current = false;
      setupTerrainAndSourcesRef.current = null;
      focusGuard.disconnect();
      map.off('error', handleMapError);
      attachCanvas(null);
      map.remove();
      mapRef.current = null;
    };
  }, [
    attachCanvas,
    interactiveRef,
    isReadyRef,
    mapRef,
    onMapReady,
    onReadyRef,
    remountKey,
    reportMapError,
    setupTerrainAndSourcesRef,
  ]);

  return <div ref={containerRef} aria-hidden="true" className="h-full w-full" />;
};

export const CinematicMapCanvas = ({
  onReady,
  interactive = false,
  className = '',
  ref,
}: CinematicMapCanvasProps) => {
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isReadyRef = useRef<boolean>(false);
    const [, setIsMapReady] = useState<boolean>(false);

    // Current active layers
    const layerStateRef = useRef<CinematicLayerState>({
      buildings: false,
      parcels: false,
      analysis: false,
      flows: true,
      terrain: true,
      corridors: false,
    });

    const jumpToPose = useCallback((pose: CinematicCameraPose) => {
      const map = mapRef.current;
      if (!map) return;
      if (isNaN(pose.lng) || isNaN(pose.lat) || (pose.lng === 0 && pose.lat === 0)) return;

      map.jumpTo({
        center: [pose.lng, pose.lat],
        zoom: pose.zoom,
        pitch: Math.min(60, Math.max(0, pose.pitch)),
        bearing: pose.bearing,
      });
    }, []);

    const flyToPose = useCallback((pose: CinematicCameraPose, durationMs = 1500) => {
      const map = mapRef.current;
      if (!map) return;
      map.flyTo({
        center: [pose.lng, pose.lat],
        zoom: pose.zoom,
        pitch: Math.min(60, Math.max(0, pose.pitch)),
        bearing: pose.bearing,
        duration: durationMs,
        essential: true,
      });
    }, []);

    const setLayerState = useCallback((newLayers: Partial<CinematicLayerState>) => {
      const map = mapRef.current;
      layerStateRef.current = { ...layerStateRef.current, ...newLayers };
      if (!map || !isReadyRef.current) return;

      const state = layerStateRef.current;

      const toggleLayer = (layerId: string, visible: boolean) => {
        try {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
          }
        } catch {
          // ignore layout property sync on in-flight layers
        }
      };

      toggleLayer('hero-buildings-fill', state.buildings);
      toggleLayer('hero-parcels-fill', state.parcels);
      toggleLayer('hero-parcels-stroke', state.parcels);
      toggleLayer('hero-flow-lines', state.flows);
      toggleLayer('hero-analysis-ring-fill', state.analysis);
      toggleLayer('hero-analysis-ring-stroke', state.analysis);
      toggleLayer('terrain-hillshade', state.terrain);
    }, []);

    const setInteractionMode = useCallback((mode: InteractionMode) => {
      const map = mapRef.current;
      if (!map) return;

      if (mode === 'USER_EXPLORING') {
        map.boxZoom.enable();
        map.scrollZoom.enable();
        map.dragPan.enable();
        map.dragRotate.enable();
        map.keyboard.enable();
        map.doubleClickZoom.enable();
        map.touchZoomRotate.enable();
      } else {
        map.boxZoom.disable();
        map.scrollZoom.disable();
        map.dragPan.disable();
        map.dragRotate.disable();
        map.keyboard.disable();
        map.doubleClickZoom.disable();
        map.touchZoomRotate.disable();
      }
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        isReady: isReadyRef.current,
        getMap: () => mapRef.current,
        jumpToPose,
        flyToPose,
        setLayerState,
        setInteractionMode,
        resetToTimeline: (_progress: number) => {
          // Handled via external controller
        },
      }),
      [jumpToPose, flyToPose, setLayerState, setInteractionMode]
    );

    const interactiveRef = useRef(interactive);
    interactiveRef.current = interactive;
    const onReadyRef = useRef(onReady);
    onReadyRef.current = onReady;
    const setupTerrainAndSourcesRef = useRef<(() => void) | null>(null);

    const handleMapReady = useCallback(() => {
      setIsMapReady(true);
    }, []);

    const handleContextRestored = useCallback(() => {
      setupTerrainAndSourcesRef.current?.();
    }, []);

    return (
      <MapResilienceShell
        surface="cinematic-map"
        fallbackMode="backdrop"
        aria-hidden="true"
        onContextRestored={handleContextRestored}
        className={`fixed! inset-0 h-screen w-screen z-0 overflow-hidden ${
          interactive ? 'pointer-events-auto' : 'pointer-events-none'
        } ${className}`}
      >
        {({ attachCanvas, reportMapError, remountKey }) => (
          <CinematicMapViewport
            attachCanvas={attachCanvas}
            reportMapError={reportMapError}
            remountKey={remountKey}
            mapRef={mapRef}
            isReadyRef={isReadyRef}
            interactiveRef={interactiveRef}
            onReadyRef={onReadyRef}
            setupTerrainAndSourcesRef={setupTerrainAndSourcesRef}
            onMapReady={handleMapReady}
          />
        )}
      </MapResilienceShell>
    );
  };

CinematicMapCanvas.displayName = 'CinematicMapCanvas';
