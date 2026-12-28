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
 *   - 2026-12-24: Switched camera transitions to imperative MapRef flyTo/easeTo, mounted explicit compact AttributionControl, and removed rigid hotspot list clipping.
 *
 * AI AGENT NOTES:
 *   - Uses MapLibre GL map instance; no Google Maps dependency.
 * ============================================================
 */
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import Map, { type MapRef, AttributionControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import {
  Globe,
  Compass,
  Navigation,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  Maximize2,
  Minimize2,
  ShieldAlert,
  ArrowLeft,
  ChevronDown,
  LayoutDashboard,
  Menu,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { MapThemeProvider, useMapTheme, MINIMAP_TILE_URLS } from '@/contexts/MapThemeContext';
import { isWebGL2Available } from '@/utils/webgl';
import { useProfile } from '@/contexts/useProfile';
import { SpatialDiagnosticsOverlay } from '@/components/map/SpatialDiagnosticsOverlay';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { ViewportHudShell, ViewportHudSlot, ViewportHudBottomSheet } from '@/components/ui/ViewportHudShell';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';

export interface Viewpoint {
  name: string;
  description: string;
  lat: number;
  lng: number;
  heading: number;
  tilt: number;
  range: number;
  zoom: number;
}

const MIN_ZOOM = 2;
const MAX_ZOOM = 20;
const BASE_ZOOM = 14.5;
const BASE_RANGE_METERS = 1500;
const FLY_TO_DURATION_MS = 1200;
const EASE_TO_DURATION_MS = 300;

export function zoomToRangeMeters(zoom: number): number {
  return Math.round(BASE_RANGE_METERS * Math.pow(2, BASE_ZOOM - zoom));
}

function getTransitionDuration(defaultMs: number, isMotionReduced: boolean): number {
  return isMotionReduced ? 0 : defaultMs;
}

export const CAPE_TOWN_VIEWPOINTS: Viewpoint[] = [
  {
    name: "Table Mountain",
    description: "Iconic flat-topped mountain overlooking the city Bowl",
    lat: -33.9573,
    lng: 18.4241,
    heading: 320,
    tilt: 65,
    range: 3000,
    zoom: 13.5
  },
  {
    name: "Cape Town CBD",
    description: "Financial hub and high-rise property core",
    lat: -33.9188,
    lng: 18.4233,
    heading: 130,
    tilt: 55,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "V&A Waterfront",
    description: "Historic harbor mixed-use development",
    lat: -33.9015,
    lng: 18.4190,
    heading: 220,
    tilt: 50,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "Cape Town Stadium",
    description: "World Cup stadium in Green Point precinct",
    lat: -33.9036,
    lng: 18.4111,
    heading: 180,
    tilt: 60,
    range: 1200,
    zoom: 15.0
  },
  {
    name: "Lions Head Summit",
    description: "Scenic peak surrounding the City Bowl",
    lat: -33.9177,
    lng: 18.4027,
    heading: 90,
    tilt: 55,
    range: 2000,
    zoom: 14.1
  }
];

const Map3DPageContent: React.FC = () => {
  useRouteMeta({ title: '3D Map Explorer — CapeWise GIS' });
  const { activeProject } = useWorkspace();
  const [webglAvailable] = useState(() => isWebGL2Available());
  const { isMapFullscreen, setIsMapFullscreen } = useTheme();
  const { canvasBackground, isDarkSurface, setBaseMapOverride } = useMapTheme();
  const { isMotionReduced } = useMotionPreference();
  const { isSuperAdmin, browseMode, setBrowseMode } = useProfile();

  const mapRef = useRef<MapRef | null>(null);
  const hotspotListRef = useRef<HTMLDivElement | null>(null);

  // Local camera telemetry state synced from MapLibre onMove and imperative controls
  const [camera, setCamera] = useState({
    center: { lat: -33.9249, lng: 18.4241 }, // Cape Town City Bowl
    zoom: BASE_ZOOM,
    tilt: 55,
    heading: 0,
    range: BASE_RANGE_METERS
  });

  const [activeViewpoint, setActiveViewpoint] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<'HYBRID' | 'SATELLITE' | 'DARK'>(() =>
    isDarkSurface ? 'DARK' : 'HYBRID'
  );
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [hasMoreHotspotsBelow, setHasMoreHotspotsBelow] = useState(false);

  const updateHotspotOverflow = useCallback(() => {
    const el = hotspotListRef.current;
    if (!el) {
      setHasMoreHotspotsBelow(false);
      return;
    }
    const isOverflowing = el.scrollHeight > el.clientHeight + 2;
    const isAtBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    setHasMoreHotspotsBelow(isOverflowing && !isAtBottom);
  }, []);

  useEffect(() => {
    const el = hotspotListRef.current;
    if (!el) return;
    updateHotspotOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHotspotOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateHotspotOverflow, isSuperAdmin, browseMode]);

  const mapStyle = useMemo(
    () => ({
      version: 8 as const,
      sources: {
        'esri-satellite': {
          type: 'raster' as const,
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
          ],
          tileSize: 256,
          attribution: '© Esri, Maxar, Earthstar Geographics'
        },
        'esri-dark-gray': {
          type: 'raster' as const,
          tiles: [MINIMAP_TILE_URLS.dark],
          tileSize: 256,
          attribution: '© Esri, HERE, Garmin, OpenStreetMap contributors'
        },
        'carto-labels': {
          type: 'raster' as const,
          tiles: [
            'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
          ],
          tileSize: 256
        }
      },
      layers: [
        {
          id: 'background',
          type: 'background' as const,
          paint: {
            'background-color': canvasBackground
          }
        },
        {
          id: mapMode === 'DARK' ? 'esri-dark-gray-layer' : 'esri-satellite-layer',
          type: 'raster' as const,
          source: mapMode === 'DARK' ? 'esri-dark-gray' : 'esri-satellite',
          minzoom: 0,
          maxzoom: 22
        },
        ...(mapMode === 'HYBRID' || mapMode === 'DARK'
          ? [
              {
                id: 'carto-labels-layer',
                type: 'raster' as const,
                source: 'carto-labels',
                minzoom: 0,
                maxzoom: 22
              }
            ]
          : [])
      ]
    }),
    [mapMode, canvasBackground]
  );

  const handleSelectMapMode = useCallback(
    (mode: 'HYBRID' | 'SATELLITE' | 'DARK') => {
      setMapMode(mode);
      setBaseMapOverride(mode === 'DARK' ? 'dark' : mode === 'HYBRID' ? 'hybrid' : 'satellite');
    },
    [setBaseMapOverride]
  );

  const openWorkspaceMenu = () => {
    window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
  };

  if (isSuperAdmin && browseMode !== 'general') {
    return (
      <HeadingSection level={1}>
        <div id="superadmin-map3d-restriction" className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto w-full h-full">
          <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
            <div className="mx-auto w-16 h-16 bg-state-warning/10 border border-state-warning/20 rounded-full flex items-center justify-center">
              <ShieldAlert className="w-8 h-8 text-state-warning animate-pulse" />
            </div>
            
            <div className="space-y-2">
              <SectionHeading className="text-xl font-bold tracking-tight text-surface-900 font-display">
                SuperAdmin 3D Map Barrier Mode
              </SectionHeading>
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
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setBrowseMode('general')}
                className="inline-flex min-h-[44px] items-center justify-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-bold rounded-xl transition-colors shadow-md cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                Switch to General Browse Mode
              </button>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Return to 2D Map
              </Link>
              <button
                type="button"
                onClick={openWorkspaceMenu}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                Workspace Menu
              </button>
            </div>
            </div>
          </div>
        </div>
      </HeadingSection>
    );
  }

  const handleSelectViewpoint = (vp: Viewpoint) => {
    mapRef.current?.flyTo({
      center: [vp.lng, vp.lat],
      zoom: vp.zoom,
      pitch: vp.tilt,
      bearing: vp.heading,
      duration: getTransitionDuration(FLY_TO_DURATION_MS, isMotionReduced),
    });
    setCamera({
      center: { lat: vp.lat, lng: vp.lng },
      zoom: vp.zoom,
      tilt: vp.tilt,
      heading: vp.heading,
      range: vp.range
    });
    setActiveViewpoint(vp.name);
    setIsMobileSheetOpen(false);
  };

  const handleZoom = (delta: number) => {
    const currentZoom = mapRef.current?.getZoom?.() ?? camera.zoom;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, currentZoom + delta));
    mapRef.current?.easeTo({
      zoom: nextZoom,
      duration: getTransitionDuration(EASE_TO_DURATION_MS, isMotionReduced),
    });
    setCamera(prev => ({
      ...prev,
      zoom: nextZoom,
      range: zoomToRangeMeters(nextZoom),
    }));
  };

  const handleRotate = (angle: number) => {
    const currentBearing = mapRef.current?.getBearing?.() ?? camera.heading;
    const nextBearing = currentBearing + angle;
    mapRef.current?.easeTo({
      bearing: nextBearing,
      duration: getTransitionDuration(EASE_TO_DURATION_MS, isMotionReduced),
    });
    setCamera(prev => ({
      ...prev,
      heading: ((nextBearing % 360) + 360) % 360,
    }));
  };

  return (
    <div className="map3d-viewport flex h-full w-full relative bg-surface-50 dark:bg-surface-100 text-surface-900 font-sans">
      <h1 className="sr-only">Cape Town 3D Explorer & Photorealistic Elevation</h1>
      <div className="flex-1 relative">
        {!webglAvailable ? (
          <HeadingSection>
            <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 z-0">
               <div className="text-center max-w-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 p-8 rounded-2xl shadow-2xl">
                  <div className="h-12 w-12 bg-state-warning/10 border border-state-warning/20 text-state-warning rounded-full flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="h-5 w-5 animate-pulse" />
                  </div>
                  <SectionHeading className="text-sm font-bold text-surface-900 mb-2">WebGL2 Not Supported</SectionHeading>
                  <p className="text-[11px] text-surface-500 mb-6 leading-relaxed">
                    Photorealistic 3D rendering of Cape Town and the Western Cape requires WebGL2. 
                    Your current browser or sandbox platform does not support WebGL2 graphics acceleration.
                  </p>
                  <HeadingSection>
                    <div className="bg-surface-50 dark:bg-surface-100 p-4 border border-surface-200 dark:border-surface-300 rounded-xl text-left space-y-2">
                      <SectionHeading className="text-[10px] uppercase font-bold tracking-wider text-surface-600">Recommended Steps</SectionHeading>
                      <ul className="text-[11px] text-surface-600 space-y-1.5 pl-4 list-disc">
                        <li>Use major modern desktop browsers (Chrome, Safari, Firefox, Edge)</li>
                        <li>Ensure hardware acceleration is enabled in browser settings</li>
                        <li>Open this application outside sandboxed environments or iframe viewports</li>
                      </ul>
                    </div>
                  </HeadingSection>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <Link
                    to="/app/map"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Return to 2D Map
                  </Link>
                  <button
                    type="button"
                    onClick={openWorkspaceMenu}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 px-4 py-2 rounded-xl bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <Menu className="h-4 w-4" aria-hidden="true" />
                    Workspace Menu
                  </button>
                </div>
              </div>
            </div>
          </HeadingSection>
        ) : (
          <Map
            ref={mapRef}
            attributionControl={false}
            initialViewState={{
              latitude: camera.center.lat,
              longitude: camera.center.lng,
              zoom: camera.zoom,
              pitch: camera.tilt,
              bearing: camera.heading,
            }}
            style={{ width: '100%', height: '100%', backgroundColor: canvasBackground }}
            mapStyle={mapStyle}
            maxPitch={85}
            onMove={(e) => {
              setCamera(prev => ({
                ...prev,
                center: { lat: e.viewState.latitude, lng: e.viewState.longitude },
                zoom: e.viewState.zoom,
                tilt: e.viewState.pitch,
                heading: ((e.viewState.bearing % 360) + 360) % 360,
                range: zoomToRangeMeters(e.viewState.zoom),
              }));
            }}
          >
            <AttributionControl position="bottom-right" compact />
          </Map>
        )}

        <ViewportHudShell ariaLabel="3D Explorer HUD controls">
          {/* Collapsible mobile bottom-sheet (<640px, collapsed by default) / top-left desktop slot */}
          <ViewportHudBottomSheet
            title="Cape Town 3D Explorer"
            summary={`${mapMode === 'HYBRID' ? 'Hybrid' : mapMode === 'DARK' ? 'Dark' : 'Satellite'} · ${CAPE_TOWN_VIEWPOINTS.length} Hotspots`}
            icon={<Globe className="h-4 w-4 text-primary-500" />}
            desktopZone="top-left"
            defaultMobileOpen={false}
            mobileOpen={isMobileSheetOpen}
            onMobileOpenChange={setIsMobileSheetOpen}
          >
            {/* Persistent Compact Exit Navigation Bar */}
            <nav
              aria-label="3D Explorer Exit Navigation"
              className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-1.5 border border-surface-200 dark:border-surface-300 flex items-center gap-1.5"
            >
              <button
                type="button"
                onClick={openWorkspaceMenu}
                aria-label="Open Workspace Menu"
                title="Open Workspace Menu"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-surface-800 hover:text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Workspace</span>
              </button>
              <Link
                to="/app/map"
                aria-label="Return to 2D Map"
                title="Return to 2D Map"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 px-3 rounded-xl bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>2D Map</span>
              </Link>
              <Link
                to="/app/dashboard"
                aria-label="Go to Command Center"
                title="Go to Command Center"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2 rounded-xl text-surface-700 hover:text-surface-900 hover:bg-surface-100 dark:hover:bg-surface-200 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            </nav>

            {/* Main Context Card */}
            <HeadingSection>
              <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300">
                <div className="flex items-center gap-2 mb-2">
                  <Globe className="h-5 w-5 text-primary-500" aria-hidden="true" />
                  <SectionHeading className="font-bold text-md tracking-tight">Cape Town 3D Explorer</SectionHeading>
                </div>
              <p className="text-xs text-surface-500 leading-relaxed mb-3">
                Photorealistic 3D representation of terrain, topography, and property structures in the Western Cape.
              </p>

              {/* Mode Selector */}
              <div className="flex items-center justify-between gap-2 border-t border-surface-200 dark:border-surface-300 pt-3 mt-1">
                <span className="text-xs font-semibold text-surface-600">Basemap Mode</span>
                <div className="flex bg-surface-50 dark:bg-surface-100 rounded-lg p-0.5 border border-surface-200 dark:border-surface-300 gap-1">
                  {(['HYBRID', 'SATELLITE', 'DARK'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleSelectMapMode(mode)}
                      aria-pressed={mapMode === mode}
                      className={`min-h-[44px] sm:min-h-[36px] text-[10px] uppercase font-bold px-3 py-1.5 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        mapMode === mode
                          ? 'bg-primary-600 text-surface-50 dark:bg-primary-600 dark:text-surface-900'
                          : 'text-surface-600 hover:text-surface-900 hover:bg-surface-200'
                      }`}
                    >
                      {mode === 'HYBRID' ? 'Hybrid' : mode === 'DARK' ? 'Dark' : 'Satellite'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            </HeadingSection>

            {/* Quick Viewpoints List */}
            <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-2xl rounded-2xl p-4 border border-surface-200 dark:border-surface-300 flex flex-col gap-2">
              <div className="flex items-center gap-1.5 mb-1">
                <Compass className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span className="text-xs font-bold text-surface-600">Geospatial Key Hotspots</span>
              </div>
              <div className="relative">
                <div
                  ref={hotspotListRef}
                  onScroll={updateHotspotOverflow}
                  className="space-y-1.5 sm:max-h-[calc(100dvh-20rem)] sm:overflow-y-auto pr-1"
                >
                  {CAPE_TOWN_VIEWPOINTS.map((vp) => {
                    const isActive = activeViewpoint === vp.name;
                    return (
                      <button
                        key={vp.name}
                        type="button"
                        onClick={() => handleSelectViewpoint(vp)}
                        aria-pressed={isActive}
                        className={`w-full min-h-[44px] text-left p-2.5 rounded-xl border transition-colors flex flex-col justify-center gap-0.5 group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isActive
                            ? 'bg-primary-600/10 border-primary-500 text-surface-900'
                            : 'bg-surface-50/50 dark:bg-surface-100/50 hover:bg-surface-100 dark:hover:bg-surface-200 border-surface-200 dark:border-surface-300'
                        }`}
                      >
                        <div className="flex justify-between items-center w-full">
                          <span className={`text-xs font-semibold transition-colors ${
                            isActive ? 'text-primary-600 dark:text-primary-400' : 'text-surface-900 group-hover:text-primary-600'
                          }`}>
                            {vp.name}
                          </span>
                          <Navigation className={`h-3 w-3 rotate-45 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform ${
                            isActive ? 'text-primary-600 dark:text-primary-400' : 'text-surface-500'
                          }`} aria-hidden="true" />
                        </div>
                        <span className="text-[10px] text-surface-500 line-clamp-1">{vp.description}</span>
                      </button>
                    );
                  })}
                </div>
                {hasMoreHotspotsBelow && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none hidden sm:flex items-end justify-center absolute inset-x-0 bottom-0 h-8 rounded-b-xl bg-linear-to-t from-surface-50/95 dark:from-surface-100/95 to-transparent pb-0.5"
                  >
                    <ChevronDown className="h-3.5 w-3.5 text-surface-500" />
                  </div>
                )}
              </div>
            </div>
          </ViewportHudBottomSheet>

          {/* Single Right-Side Navigation & Status Stack */}
          <ViewportHudSlot zone="top-right" className="gap-3" dataOverlayId="map3d-controls">
            {/* Active Project/Context Banner */}
            {activeProject && (
              <HeadingSection>
                <div className="hidden sm:block bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-3 border border-surface-200 dark:border-surface-300 max-w-xs text-right">
                  <div className="text-[10px] text-primary-600 dark:text-primary-400 font-bold uppercase tracking-wider">PROJECT INTEL</div>
                  <SectionHeading className="font-bold text-xs text-surface-900 truncate mt-0.5">{activeProject.title}</SectionHeading>
                </div>
              </HeadingSection>
            )}

            {/* Custom Navigation HUD controls */}
            <div className="bg-surface-50/95 dark:bg-surface-100/95 text-surface-900 backdrop-blur-md shadow-xl rounded-2xl p-1.5 border border-surface-200 dark:border-surface-300 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => handleZoom(1)}
                title="Zoom In"
                aria-label="Zoom In"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(-1)}
                title="Zoom Out"
                aria-label="Zoom Out"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ZoomOut className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="h-px bg-surface-200 dark:bg-surface-300 my-0.5" aria-hidden="true" />
              <button
                type="button"
                onClick={() => handleRotate(-45)}
                title="Rotate Counter-Clockwise"
                aria-label="Rotate Counter-Clockwise"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Compass className="h-4 w-4 -rotate-45" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleRotate(45)}
                title="Rotate Clockwise"
                aria-label="Rotate Clockwise"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-surface-200 flex items-center justify-center text-surface-700 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Compass className="h-4 w-4 rotate-45" aria-hidden="true" />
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
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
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
                  <span>ZOOM:</span>
                  <span className="text-surface-200 font-bold">{camera.zoom.toFixed(1)}</span>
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
          </ViewportHudSlot>
        </ViewportHudShell>

        <SpatialDiagnosticsOverlay className="hidden sm:block absolute bottom-[var(--hud-bottom-inset)] left-[var(--hud-side-inset)] z-20" />

      </div>
    </div>
  );
};

export const Map3DPage: React.FC = () => (
  <MapThemeProvider>
    <Map3DPageContent />
  </MapThemeProvider>
);

export default Map3DPage;
