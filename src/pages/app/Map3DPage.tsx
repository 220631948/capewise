/**
 * ============================================================
 * FILE: src/pages/app/Map3DPage.tsx
 * PURPOSE:
 *   Photorealistic 3D map view of Cape Town built on MapLibre GL. Provides
 *   curated viewpoints, camera controls, WebGL2 gating, and a super-admin
 *   restriction barrier.
 *
 * RESPONSIBILITIES:
 *   - Render MapLibre GL 3D canvas with camera state management
 *   - Provide predefined Cape Town viewpoints and manual navigation controls
 *   - Detect WebGL2 availability and enforce super-admin restriction barrier
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; standalone 3D visualization distinct from
 *   the 2D MapLibre workspace.
 *
 * KEY ELEMENTS:
 *   - Map3DPage component (named export + default export)
 *   - CAPE_TOWN_VIEWPOINTS constant
 *   - WebGL2 gating
 *   - SuperAdmin barrier screen
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Map)
 *   - @/contexts/WorkspaceContext, ThemeContext, useProfile
 *   - @/utils/webgl (isWebGL2Available)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     User camera/navigation input; workspace project context
 *   Output:
 *     MapLibre GL 3D canvas render; restriction/auth error states
 *
 * CHANGE NOTES:
 *   - Migrated from @vis.gl/react-google-maps to react-map-gl/maplibre
 *   - Migrated fallback labels raster source from Carto to Esri World Reference to eliminate watermark.
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init in this lazy route chunk (entry is config-free).
 *   - 2026-10-26: Replaced surface-950 with neutral tokens to prevent dark mode white inversion and enforce WCAG contrast.
 *   - 2026-12-21: Collapsed mobile explorer/hotspot cards into a bottom sheet (<640px) and removed duplicate native NavigationControl.
 *
 * AI AGENT NOTES:
 *   - Uses MapLibre GL map instance; no Google Maps dependency.
 * ============================================================
 */
import React, { useState } from 'react';
import Map from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Globe, Compass, Navigation, ZoomIn, ZoomOut, AlertTriangle, Maximize2, Minimize2, ShieldAlert, ChevronUp, ChevronDown } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { isWebGL2Available } from '@/utils/webgl';
import { useProfile } from '@/contexts/useProfile';
import { SpatialDiagnosticsOverlay } from '@/components/map/SpatialDiagnosticsOverlay';

interface Viewpoint {
  name: string;
  description: string;
  lat: number;
  lng: number;
  heading: number;
  tilt: number;
  range: number;
}

const CAPE_TOWN_VIEWPOINTS: Viewpoint[] = [
  {
    name: "Table Mountain",
    description: "Iconic flat-topped mountain overlooking the city Bowl",
    lat: -33.9573,
    lng: 18.4241,
    heading: 320,
    tilt: 65,
    range: 3000
  },
  {
    name: "Cape Town CBD",
    description: "Financial hub and high-rise property core",
    lat: -33.9188,
    lng: 18.4233,
    heading: 130,
    tilt: 55,
    range: 1200
  },
  {
    name: "V&A Waterfront",
    description: "Historic harbor mixed-use development",
    lat: -33.9015,
    lng: 18.4190,
    heading: 220,
    tilt: 50,
    range: 1200
  },
  {
    name: "Cape Town Stadium",
    description: "World Cup stadium in Green Point precinct",
    lat: -33.9036,
    lng: 18.4111,
    heading: 180,
    tilt: 60,
    range: 1200
  },
  {
    name: "Lions Head Summit",
    description: "Scenic peak surrounding the City Bowl",
    lat: -33.9177,
    lng: 18.4027,
    heading: 90,
    tilt: 55,
    range: 2000
  }
];

export const Map3DPage: React.FC = () => {
  const { activeProject } = useWorkspace();
  const [webglAvailable] = useState(() => isWebGL2Available());
  const { isMapFullscreen, setIsMapFullscreen } = useTheme();
  const { isSuperAdmin, browseMode, setBrowseMode } = useProfile();

  if (isSuperAdmin && browseMode !== 'general') {
    return (
      <div id="superadmin-map3d-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto w-full h-full">
        <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
          <div className="mx-auto w-16 h-16 bg-state-warning/10 border border-state-warning/20 rounded-full flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-state-warning animate-pulse" />
          </div>
          
          <div className="space-y-2">
            <h2 className="text-xl font-bold tracking-tight text-surface-900 font-display">
              SuperAdmin 3D Map Barrier Mode
            </h2>
            <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
              System Invariant Enforced
            </p>
          </div>
          
          <p className="text-sm text-surface-600 leading-relaxed">
            The Interactive GIS Photorealistic 3D Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
          </p>

          <div className="text-xs text-surface-500 bg-surface-50 dark:bg-surface-100 p-3.5 rounded-lg border border-surface-200 dark:border-surface-300 text-left font-mono leading-relaxed space-y-2">
            <div>
              <span className="font-bold text-surface-900 block mb-1">💡 Administrative Guidelines:</span>
              To access client-side map visualizers, 3D explorations, or Cape Town statutory tariff matrices, switch to general browse mode or trigger an impersonation session.
            </div>
            <div className="pt-2 flex justify-center">
              <button
                onClick={() => setBrowseMode('general')}
                className="px-4 py-2 bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold rounded-xl transition-all shadow-md cursor-pointer"
              >
                Switch to General Browse Mode
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // High-performance 3D Camera State
  const [camera, setCamera] = useState({
    center: { lat: -33.9249, lng: 18.4241 }, // Cape Town City Bowl
    tilt: 55,
    heading: 0,
    range: 1500
  });

  const [mapMode, setMapMode] = useState<'HYBRID' | 'SATELLITE'>('HYBRID');
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);

  const handleSelectViewpoint = (vp: Viewpoint) => {
    setCamera({
      center: { lat: vp.lat, lng: vp.lng },
      tilt: vp.tilt,
      heading: vp.heading,
      range: vp.range
    });
    setIsMobileSheetOpen(false);
  };

  const handleZoom = (factor: number) => {
    setCamera(prev => ({
      ...prev,
      tilt: Math.max(0, Math.min(85, prev.tilt * factor))
    }));
  };

  const handleRotate = (angle: number) => {
    setCamera(prev => ({
      ...prev,
      heading: (prev.heading + angle) % 360
    }));
  };

  return (
    <div className="flex h-full w-full relative bg-surface-50 dark:bg-surface-100 text-surface-900 font-sans">
      <h1 className="sr-only">Cape Town 3D Explorer & Photorealistic Elevation</h1>
      <div className="flex-1 relative">
        {!webglAvailable ? (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 z-0">
             <div className="text-center max-w-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 p-8 rounded-2xl shadow-2xl">
                <div className="h-12 w-12 bg-state-warning/10 border border-state-warning/20 text-state-warning rounded-full flex items-center justify-center mx-auto mb-4">
                  <AlertTriangle className="h-5 w-5 animate-pulse" />
                </div>
                <h3 className="text-sm font-bold text-surface-900 mb-2">WebGL2 Not Supported</h3>
                <p className="text-[11px] text-surface-500 mb-6 leading-relaxed">
                  Photorealistic 3D rendering of Cape Town and the Western Cape requires WebGL2. 
                  Your current browser or sandbox platform does not support WebGL2 graphics acceleration.
                </p>
                <div className="bg-surface-50 dark:bg-surface-100 p-4 border border-surface-200 dark:border-surface-300 rounded-xl text-left space-y-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-wider text-surface-600">Recommended Steps</h4>
                  <ul className="text-[11px] text-surface-600 space-y-1.5 pl-4 list-disc">
                    <li>Use major modern desktop browsers (Chrome, Safari, Firefox, Edge)</li>
                    <li>Ensure hardware acceleration is enabled in browser settings</li>
                    <li>Open this application outside sandboxed environments or iframe viewports</li>
                  </ul>
                </div>
             </div>
          </div>
        ) : (
          <Map
            initialViewState={{
              latitude: camera.center.lat,
              longitude: camera.center.lng,
              zoom: 14.5,
              pitch: camera.tilt,
              bearing: camera.heading,
            }}
            style={{ width: '100%', height: '100%' }}
            mapStyle={{
              version: 8,
              sources: {
                'esri-satellite': {
                  type: 'raster',
                  tiles: [
                    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
                  ],
                  tileSize: 256,
                  attribution: '© Esri, Maxar, Earthstar Geographics'
                },
                'carto-labels': {
                  type: 'raster',
                  tiles: [
                    'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
                  ],
                  tileSize: 256
                }
              },
              layers: [
                {
                  id: 'esri-satellite-layer',
                  type: 'raster',
                  source: 'esri-satellite',
                  minzoom: 0,
                  maxzoom: 22
                },
                ...(mapMode === 'HYBRID' ? [{
                  id: 'carto-labels-layer',
                  type: 'raster' as const,
                  source: 'carto-labels',
                  minzoom: 0,
                  maxzoom: 22
                }] : [])
              ]
            }}
            maxPitch={85}
            pitch={camera.tilt}
            bearing={camera.heading}
            onMove={(e) => {
              setCamera(prev => ({
                ...prev,
                center: { lat: e.viewState.latitude, lng: e.viewState.longitude },
                tilt: e.viewState.pitch,
                heading: e.viewState.bearing,
              }));
            }}
          />
        )}

        {/* Desktop Floating Side Info Panel / Viewpoints Selector (>= sm) */}
        <div className="hidden sm:flex absolute top-4 left-4 z-10 flex-col gap-3 max-w-sm w-full">
          {/* Main Context Card */}
          <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300">
            <div className="flex items-center gap-2 mb-2">
              <Globe className="h-5 w-5 text-primary-400" aria-hidden="true" />
              <h2 className="font-bold text-md tracking-tight">Cape Town 3D Explorer</h2>
            </div>
            <p className="text-xs text-surface-500 leading-relaxed mb-3">
              Photorealistic 3D representation of terrain, topography, and property structures in the Western Cape.
            </p>

            {/* Mode Selector */}
            <div className="flex items-center justify-between gap-2 border-t border-surface-200 dark:border-surface-300 pt-3 mt-1">
              <span className="text-xs font-semibold text-surface-600">Basemap Mode</span>
              <div className="flex bg-surface-50 dark:bg-surface-100 rounded-lg p-0.5 border border-surface-200 dark:border-surface-300 gap-1">
                {(['HYBRID', 'SATELLITE'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMapMode(mode)}
                    aria-pressed={mapMode === mode}
                    className={`min-h-[32px] text-[10px] uppercase font-bold px-3 py-1.5 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      mapMode === mode
                        ? 'bg-primary-600 text-surface-50 dark:bg-primary-600 dark:text-surface-900'
                        : 'text-surface-600 hover:text-surface-900 hover:bg-surface-200'
                    }`}
                  >
                    {mode === 'HYBRID' ? 'Hybrid' : 'Satellite'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Viewpoints List */}
          <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300 flex flex-col gap-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Compass className="h-4 w-4 text-state-success" aria-hidden="true" />
              <span className="text-xs font-bold text-surface-600">Geospatial Key Hotspots</span>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {CAPE_TOWN_VIEWPOINTS.map((vp) => (
                <button
                  key={vp.name}
                  type="button"
                  onClick={() => handleSelectViewpoint(vp)}
                  className="w-full min-h-[44px] text-left p-2 rounded-xl bg-surface-50/50 dark:bg-surface-100/50 hover:bg-surface-100 dark:hover:bg-surface-200 border border-surface-200 dark:border-surface-300 transition-all flex flex-col justify-center gap-0.5 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <div className="flex justify-between items-center w-full">
                    <span className="text-xs font-semibold text-surface-900 group-hover:text-primary-400 transition-colors">
                      {vp.name}
                    </span>
                    <Navigation className="h-3 w-3 text-surface-500 rotate-45 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" aria-hidden="true" />
                  </div>
                  <span className="text-[10px] text-surface-500 line-clamp-1">{vp.description}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Mobile Collapsible Bottom Sheet (< sm) */}
        {!isMobileSheetOpen ? (
          <div className="sm:hidden absolute inset-x-3 bottom-3 z-20 flex justify-center pointer-events-none">
            <button
              type="button"
              onClick={() => setIsMobileSheetOpen(true)}
              aria-expanded={false}
              aria-controls="map3d-mobile-sheet"
              className="pointer-events-auto w-full min-h-[44px] flex items-center justify-between gap-3 rounded-2xl bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl px-4 py-2.5 border border-surface-200 dark:border-surface-300 cursor-pointer transition-colors hover:bg-surface-100 dark:hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Globe className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                <span className="text-xs font-bold tracking-tight truncate">3D Explorer &amp; Hotspots</span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-primary-600/10 text-primary-700 dark:text-primary-300 border border-primary-500/20">
                  {mapMode === 'HYBRID' ? 'Hybrid' : 'Satellite'}
                </span>
                <ChevronUp className="h-4 w-4 text-surface-600" aria-hidden="true" />
              </span>
            </button>
          </div>
        ) : (
          <div
            id="map3d-mobile-sheet"
            role="region"
            aria-label="Cape Town 3D Explorer controls"
            className="sm:hidden absolute inset-x-3 bottom-3 z-30 max-h-[70vh] overflow-y-auto rounded-2xl bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl border border-surface-200 dark:border-surface-300 p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                <h2 className="font-bold text-sm tracking-tight truncate">Cape Town 3D Explorer</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileSheetOpen(false)}
                aria-expanded={true}
                aria-controls="map3d-mobile-sheet"
                aria-label="Collapse 3D explorer drawer"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-surface-600 hover:text-surface-900 hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ChevronDown className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs text-surface-500 leading-relaxed">
              Photorealistic 3D representation of terrain, topography, and property structures in the Western Cape.
            </p>

            {/* Mobile Basemap Mode Selector */}
            <div className="flex items-center justify-between gap-2 border-t border-surface-200 dark:border-surface-300 pt-3">
              <span className="text-xs font-semibold text-surface-600">Basemap Mode</span>
              <div className="flex bg-surface-50 dark:bg-surface-100 rounded-lg p-0.5 border border-surface-200 dark:border-surface-300 gap-1">
                {(['HYBRID', 'SATELLITE'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMapMode(mode)}
                    aria-pressed={mapMode === mode}
                    className={`min-h-[44px] text-[10px] uppercase font-bold px-3 py-1.5 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      mapMode === mode
                        ? 'bg-primary-600 text-surface-50 dark:bg-primary-600 dark:text-surface-900'
                        : 'text-surface-600 hover:text-surface-900 hover:bg-surface-200'
                    }`}
                  >
                    {mode === 'HYBRID' ? 'Hybrid' : 'Satellite'}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Quick Viewpoints List */}
            <div className="border-t border-surface-200 dark:border-surface-300 pt-3 flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <Compass className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span className="text-xs font-bold text-surface-600">Geospatial Key Hotspots</span>
              </div>
              <div className="space-y-1.5">
                {CAPE_TOWN_VIEWPOINTS.map((vp) => (
                  <button
                    key={vp.name}
                    type="button"
                    onClick={() => handleSelectViewpoint(vp)}
                    className="w-full min-h-[44px] text-left px-3 py-2 rounded-xl bg-surface-50/50 dark:bg-surface-100/50 hover:bg-surface-100 dark:hover:bg-surface-200 border border-surface-200 dark:border-surface-300 transition-all flex flex-col justify-center gap-0.5 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <div className="flex justify-between items-center w-full">
                      <span className="text-xs font-semibold text-surface-900 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                        {vp.name}
                      </span>
                      <Navigation className="h-3 w-3 text-surface-500 rotate-45 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" aria-hidden="true" />
                    </div>
                    <span className="text-[10px] text-surface-500 line-clamp-1">{vp.description}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Floating Quick Navigation and Status Overlay */}
        <div className="absolute top-4 right-3 sm:right-4 z-10 flex flex-col items-end gap-3">
          {/* Active Project/Context Banner */}
          {activeProject && (
            <div className="hidden sm:block bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-3 border border-surface-200 dark:border-surface-300 max-w-xs text-right">
              <div className="text-[10px] text-primary-600 dark:text-primary-400 font-bold uppercase tracking-wider">PROJECT INTEL</div>
              <h3 className="font-bold text-xs text-surface-900 truncate mt-0.5">{activeProject.title}</h3>
            </div>
          )}

          {/* Custom Navigation HUD controls */}
          <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-1.5 border border-surface-200 dark:border-surface-300 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => handleZoom(0.8)}
              title="Zoom In"
              aria-label="Zoom In"
              className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(1.25)}
              title="Zoom Out"
              aria-label="Zoom Out"
              className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <div className="h-px bg-surface-200 dark:bg-surface-300 my-0.5" aria-hidden="true" />
            <button
              type="button"
              onClick={() => handleRotate(-45)}
              title="Rotate Counter-Clockwise"
              aria-label="Rotate Counter-Clockwise"
              className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Compass className="h-4 w-4 -rotate-45" />
            </button>
            <button
              type="button"
              onClick={() => handleRotate(45)}
              title="Rotate Clockwise"
              aria-label="Rotate Clockwise"
              className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Compass className="h-4 w-4 rotate-45" />
            </button>
            <div className="h-px bg-surface-200 dark:bg-surface-300 my-0.5" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setIsMapFullscreen(!isMapFullscreen)}
              title={isMapFullscreen ? "Exit Fullscreen Immersive Viewport" : "Enter Fullscreen Immersive Viewport"}
              aria-label={isMapFullscreen ? "Exit Fullscreen Immersive Viewport" : "Enter Fullscreen Immersive Viewport"}
              className={`min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                isMapFullscreen ? 'text-state-warning bg-surface-200' : 'text-surface-700 hover:text-surface-900'
              }`}
            >
              {isMapFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>
          </div>

          {/* HUD Telemetry Stats - Gated for developers */}
          {(isSuperAdmin || (typeof window !== 'undefined' && (window as any).__capewise_dev_mode)) && (
            <div className="bg-surface-900/90 text-[10px] font-mono p-2.5 rounded-xl border border-surface-800 text-surface-400 flex flex-col gap-1 w-44 backdrop-blur-sm shadow-md">
              <div className="flex justify-between">
                <span>LAT:</span>
                <span className="text-surface-200 font-bold">{camera.center.lat.toFixed(5)}</span>
              </div>
              <div className="flex justify-between">
                <span>LNG:</span>
                <span className="text-surface-200 font-bold">{camera.center.lng.toFixed(5)}</span>
              </div>
              <div className="flex justify-between">
                <span>HEADING:</span>
                <span className="text-surface-200 font-bold">{Math.round(camera.heading)}°</span>
              </div>
              <div className="flex justify-between">
                <span>TILT:</span>
                <span className="text-surface-200 font-bold">{Math.round(camera.tilt)}°</span>
              </div>
              <div className="flex justify-between">
                <span>RANGE:</span>
                <span className="text-surface-200 font-bold">{Math.round(camera.range)}m</span>
              </div>
            </div>
          )}
        </div>

        <SpatialDiagnosticsOverlay className="absolute bottom-16 sm:bottom-1.5 left-4 z-20" />

      </div>
    </div>
  );
};

export default Map3DPage;
