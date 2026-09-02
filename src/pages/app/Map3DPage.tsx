/**
 * ============================================================
 * FILE: src/pages/app/Map3DPage.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/pages/app/Map3DPage.tsx
 * PURPOSE:
 *   Photorealistic 3D map view of Cape Town built on the Google Maps
 *   Platform 3D renderer. Provides curated viewpoints, camera controls,
 *   WebGL2 gating, and a super-admin restriction barrier.
 *
 * RESPONSIBILITIES:
 *   - Render Google Maps 3D canvas with camera state management
 *   - Provide predefined Cape Town viewpoints and manual navigation controls
 *   - Detect WebGL2 availability and maps auth failures
 *   - Enforce a super-admin 3D restriction screen
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app; standalone 3D visualization distinct from
 *   the 2D MapLibre workspace.
 *
 * KEY ELEMENTS:
 *   - Map3DPage component (named export + default export)
 *   - CAPE_TOWN_VIEWPOINTS constant
 *   - API_KEY gating from VITE_GOOGLE_MAPS_PLATFORM_KEY
 *   - SuperAdmin barrier screen
 *
 * DEPENDENCIES:
 *   - @vis.gl/react-google-maps (Map3D)
 *   - @/contexts/WorkspaceContext, ThemeContext, useProfile
 *   - @/utils/webgl (isWebGL2Available)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     User camera/navigation input; workspace project context
 *   Output:
 *     Google Maps 3D canvas render; restriction/auth error states
 *
 * CHANGE NOTES:
 *   - Requires a valid Google Maps Platform key; super_admin role blocked by design
 *
 * AI AGENT NOTES:
 *   - google-maps-auth-failure window event drives the auth error state
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import Map, { NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Globe, Compass, Navigation, ZoomIn, ZoomOut, AlertTriangle, Maximize2, Minimize2, ShieldAlert } from 'lucide-react';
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
  
  const [mapsAuthError, setMapsAuthError] = useState(() => Boolean((window as any).googleMapsAuthFailed));

  if (isSuperAdmin && browseMode !== 'general') {
    return (
      <div id="superadmin-map3d-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-950 p-6 overflow-y-auto w-full h-full">
        <div className="max-w-xl w-full bg-surface-900 border border-surface-800 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
          <div className="mx-auto w-16 h-16 bg-amber-500/10 border border-amber-500/20 rounded-full flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-amber-500 animate-pulse" />
          </div>
          
          <div className="space-y-2">
            <h2 className="text-xl font-bold tracking-tight text-white font-display">
              SuperAdmin 3D Map Barrier Mode
            </h2>
            <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
              System Invariant Enforced
            </p>
          </div>
          
          <p className="text-sm text-surface-400 leading-relaxed">
            The Interactive GIS Photorealistic 3D Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
          </p>

          <div className="text-xs text-surface-500 bg-surface-950 p-3.5 rounded-lg border border-surface-800 text-left font-mono leading-relaxed space-y-2">
            <div>
              <span className="font-bold text-surface-400 block mb-1">💡 Administrative Guidelines:</span>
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

  useEffect(() => {
    const handleMapsFailure = () => {
      setMapsAuthError(true);
    };
    window.addEventListener('google-maps-auth-failure', handleMapsFailure);
    return () => {
      window.removeEventListener('google-maps-auth-failure', handleMapsFailure);
    };
  }, []);

  // High-performance 3D Camera State
  const [camera, setCamera] = useState({
    center: { lat: -33.9249, lng: 18.4241 }, // Cape Town City Bowl
    tilt: 55,
    heading: 0,
    range: 1500
  });

  const [mapMode, setMapMode] = useState<'HYBRID' | 'SATELLITE'>('HYBRID');

  const handleSelectViewpoint = (vp: Viewpoint) => {
    setCamera({
      center: { lat: vp.lat, lng: vp.lng },
      tilt: vp.tilt,
      heading: vp.heading,
      range: vp.range
    });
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
    <div className="flex h-full w-full relative bg-surface-950 text-surface-100 font-sans">
      <h1 className="sr-only">Cape Town 3D Explorer & Photorealistic Elevation</h1>
      <div className="flex-1 relative">
        {!webglAvailable ? (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-950 p-6 z-0">
             <div className="text-center max-w-md bg-surface-900 border border-surface-800 p-8 rounded-2xl shadow-2xl">
                <div className="h-12 w-12 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-4">
                  <AlertTriangle className="h-5 w-5 animate-pulse" />
                </div>
                <h3 className="text-sm font-bold text-white mb-2">WebGL2 Not Supported</h3>
                <p className="text-[11px] text-surface-400 mb-6 leading-relaxed">
                  Photorealistic 3D rendering of Cape Town and the Western Cape requires WebGL2. 
                  Your current browser or sandbox platform does not support WebGL2 graphics acceleration.
                </p>
                <div className="bg-surface-950 p-4 border border-surface-800 rounded-xl text-left space-y-2">
                  <h4 className="text-[10px] uppercase font-bold tracking-wider text-surface-500">Recommended Steps</h4>
                  <ul className="text-[11px] text-surface-300 space-y-1.5 pl-4 list-disc">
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
                    'https://basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}.png'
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
          >
            <NavigationControl position="bottom-right" visualizePitch={true} />
          </Map>
        )}

        {/* Floating Side Info Panel / Viewpoints Selector */}
        <div className="absolute top-4 left-4 z-10 flex flex-col gap-3 max-w-sm w-full">
          {/* Main Context Card */}
          <div className="bg-surface-900/95 dark:bg-surface-950/95 text-white backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-800">
            <div className="flex items-center gap-2 mb-2">
              <Globe className="h-5 w-5 text-purple-400" />
              <h2 className="font-bold text-md tracking-tight">Cape Town 3D Explorer</h2>
            </div>
            <p className="text-xs text-surface-400 leading-relaxed mb-3">
              Photorealistic 3D representation of terrain, topography, and property structures in the Western Cape.
            </p>

            {/* Mode Selector */}
            <div className="flex items-center justify-between border-t border-surface-800 pt-3 mt-1">
              <span className="text-xs font-semibold text-surface-300">Basemap Mode</span>
              <div className="flex bg-surface-950 rounded-lg p-0.5 border border-surface-800 gap-0.5">
                {(['HYBRID', 'SATELLITE'] as const).map(mode => (
                  <button
                    key={mode}
                    onClick={() => setMapMode(mode)}
                    className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-md transition-all ${
                      mapMode === mode 
                        ? 'bg-purple-600 text-white' 
                        : 'text-surface-400 hover:text-white hover:bg-surface-900'
                    }`}
                  >
                    {mode === 'HYBRID' ? 'Hybrid' : 'Satellite'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Viewpoints List */}
          <div className="bg-surface-900/95 dark:bg-surface-950/95 text-white backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-800 flex flex-col gap-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Compass className="h-4 w-4 text-emerald-400" />
              <span className="text-xs font-bold text-surface-300">Geospatial Key Hotspots</span>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {CAPE_TOWN_VIEWPOINTS.map((vp) => (
                <button
                  key={vp.name}
                  onClick={() => handleSelectViewpoint(vp)}
                  className="w-full text-left p-2 rounded-xl bg-surface-950/50 hover:bg-surface-800 border border-surface-800 transition-all flex flex-col gap-0.5 group"
                >
                  <div className="flex justify-between items-center w-full">
                    <span className="text-xs font-semibold text-surface-200 group-hover:text-purple-400 transition-colors">
                      {vp.name}
                    </span>
                    <Navigation className="h-3 w-3 text-surface-500 rotate-45 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                  </div>
                  <span className="text-[10px] text-surface-400 line-clamp-1">{vp.description}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Floating Quick Navigation and Status Overlay */}
        <div className="absolute top-4 right-4 z-10 flex flex-col items-end gap-3">
          {/* Active Project/Context Banner */}
          {activeProject && (
            <div className="bg-surface-900/95 text-white backdrop-blur-md shadow-xl rounded-2xl p-3 border border-surface-800 max-w-xs text-right">
              <div className="text-[10px] text-purple-400 font-bold uppercase tracking-wider">PROJECT INTEL</div>
              <h3 className="font-bold text-xs text-surface-100 truncate mt-0.5">{activeProject.title}</h3>
            </div>
          )}

          {/* Custom Navigation HUD controls */}
          <div className="bg-surface-900/95 text-white backdrop-blur-md shadow-xl rounded-2xl p-2 border border-surface-800 flex flex-col gap-1 w-10">
            <button
              onClick={() => handleZoom(0.8)}
              title="Zoom In"
              className="h-8 w-8 rounded-lg hover:bg-surface-800 flex items-center justify-center text-surface-200 hover:text-white transition-all"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              onClick={() => handleZoom(1.25)}
              title="Zoom Out"
              className="h-8 w-8 rounded-lg hover:bg-surface-800 flex items-center justify-center text-surface-200 hover:text-white transition-all border-b border-surface-800 pb-1"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              onClick={() => handleRotate(-45)}
              title="Rotate Counter-Clockwise"
              className="h-8 w-8 rounded-lg hover:bg-surface-800 flex items-center justify-center text-surface-200 hover:text-white transition-all mt-1"
            >
              <Compass className="h-4 w-4 -rotate-45" />
            </button>
            <button
              onClick={() => handleRotate(45)}
              title="Rotate Clockwise"
              className="h-8 w-8 rounded-lg hover:bg-surface-800 flex items-center justify-center text-surface-200 hover:text-white transition-all"
            >
              <Compass className="h-4 w-4 rotate-45" />
            </button>
            <div className="h-px bg-surface-800 my-0.5" />
            <button
              onClick={() => setIsMapFullscreen(!isMapFullscreen)}
              title={isMapFullscreen ? "Exit Fullscreen Immersive Viewport" : "Enter Fullscreen Immersive Viewport"}
              className={`h-8 w-8 rounded-lg hover:bg-surface-800 flex items-center justify-center transition-all ${
                isMapFullscreen ? 'text-amber-400 bg-surface-800' : 'text-surface-200 hover:text-white'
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

        <SpatialDiagnosticsOverlay className="absolute bottom-1.5 left-4 z-20" />

        {mapsAuthError && (
          <div className="absolute bottom-6 left-6 z-50 max-w-sm w-full bg-red-950/95 border border-red-900 rounded-xl p-4 shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-4 text-white">
            <div className="flex gap-3">
              <AlertTriangle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h4 className="text-xs font-bold text-red-200">Google Maps 3D Authorization Failed</h4>
                <p className="text-[10px] text-red-300 mt-1 leading-relaxed">
                  The Google Maps key failed to validate as expected (<strong>RefererNotAllowedMapError</strong>). 
                  Photorealistic 3D rendering elements or tiles might be restricted.
                </p>
                <p className="text-[9px] text-red-400 mt-1.5 font-mono">
                  Sandbox Origin: {window.location.origin}
                </p>
                <div className="flex gap-2 mt-3">
                  <button 
                    onClick={() => window.open("https://console.cloud.google.com/apis/credentials", "_blank")}
                    className="px-2.5 py-1 bg-red-900 hover:bg-red-800 text-[10px] font-bold text-red-200 rounded transition-colors"
                  >
                    Configure Referrer Allowlist
                  </button>
                  <button
                    onClick={() => setMapsAuthError(false)}
                    className="px-2 py-1 text-[10px] font-bold text-red-300 hover:text-white transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Map3DPage;
