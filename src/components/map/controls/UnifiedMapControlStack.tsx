/**
 * ============================================================
 * FILE: src/components/map/controls/UnifiedMapControlStack.tsx
 * PURPOSE:
 *   Unified bottom-right map control stack for CapeWise GIS canvas.
 *   Consolidates the former FloatingMapFAB and MapController into a single,
 *   streamlined, ergonomic vertical cluster with zoom, 3D tilt, compass reset,
 *   crosshair toggle, fullscreen, quota monitor, map presets, and a basemap
 *   & overlays flyout popover.
 *
 * RESPONSIBILITIES:
 *   - Provide primary map viewport navigation (zoom in/out, 3D/2D toggle, reset north)
 *   - Host Basemap & Overlays popover (basemap selector, traffic, heatmaps, quick location jumps)
 *   - Provide fullscreen and crosshair toggles
 *   - Display compass bearing readout merged from MapCompass (Slice 1 toolbar hierarchy)
 *   - Display API quota monitor gauge (useQuotaMonitor)
 *   - Embed MapPresetSelector for saved view presets
 *   - Eliminate visual HUD sprawl in bottom-right corner of map canvas
 *   - Support dynamic right-dock offsets when RightDetailDrawer opens
 *
 * ARCHITECTURE ROLE:
 *   Primary map control surface mounted bottom-right inside MapPage.
 *   Directly coordinates map camera manipulation, base style switching,
 *   and overlay toggles with react-map-gl / MapLibre.
 *   Replaces FloatingMapFAB, MapController, AND MapCompass components.
 *   GIS tool triggers (measure/hover/time-series) live elsewhere:
 *   measure via SpatialActionPill, hover always-on, time-series via status zone.
 *
 * KEY ELEMENTS:
 *   - UnifiedMapControlStack (exported functional component)
 *   - UnifiedMapControlStackProps (interface contract)
 *   - Basemap & Overlays flyout popover with glassmorphic cards
 *   - Quota monitor gauge section
 *   - MapPresetSelector integration
 *
 * DEPENDENCIES:
 *   - react, lucide-react (ZoomIn, ZoomOut, Compass, Layers, Maximize2,
 *     Minimize2, Target, Check, Car, Flame, MapPin, X,
 *     ShieldAlert, AlertTriangle, Sparkles)
 *
 * ARCHITECTURE ROLE:
 *   Primary map control surface mounted bottom-right inside MapPage.
 *   Directly coordinates map camera manipulation, base style switching,
 *   and overlay toggles with react-map-gl / MapLibre.
 *
 * KEY ELEMENTS:
 *   - UnifiedMapControlStack (exported functional component)
 *   - UnifiedMapControlStackProps (interface contract)
 *   - Basemap & Overlays flyout popover with glassmorphic cards
 *   - Quota monitor gauge section
 *   - MapPresetSelector integration
 *
 * DEPENDENCIES:
 *   - react, lucide-react (ZoomIn, ZoomOut, Compass, Layers, Maximize2,
 *     Minimize2, Target, Check, Car, Flame, MapPin, Ruler, Eye, Clock, X,
 *     ShieldAlert, AlertTriangle, Sparkles)
 *   - motion/react (AnimatePresence, motion)
 *   - @/lib/utils (cn)
 *   - @/types/spatial (UnifiedBaseStyle, HeatmapMode)
 *   - @/hooks/useQuotaMonitor
 *   - @/components/map/MapPresetSelector
 *   - @/registry/mapLayerRegistry (BASE_STYLES)
 *
 * DATA FLOW:
 *   Input:
 *     currentViewport, is3D, currentBaseMap, activeHeatmap, isMapFullscreen,
 *     showCrosshair, mapRef, activeLayers, callbacks.
 *   Output:
 *     Zoom commands, style selection, overlay toggles, camera pitch mutations.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Mounted collapsible Camera navigation popover (MapCameraPadPanel)
 *     with mutual exclusion against Layers and Viewpoints flyouts, Escape focus
 *     restoration, and single-pointer pan/rotate/pitch controls.
 *    - 2026-11-29 (unslop pass 8/9): quota status dot no longer pulses on threshold
 *     state alone - useQuotaMonitor exposes no in-flight probe, so a persistent
 *     pulse read as live work that was not happening (L1). Flyout section labels
 *     moved to sentence case, normal tracking and 11px (L11). Container, basemap
 *     tile and overlay-row transitions now name the property they change instead
 *     of transition-all (L16). Quota flyout animates opacity only, never height
 *     (M9), and the quota progress fill transitions [width] (M10). Sparkles on the
 *     "API requests" readout replaced with Gauge - sparkles promise AI on a
 *     non-AI metric (M14). Sub-11px quota chrome raised to 11px (L18).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets), dynamic rightOffset integration via prop/useMapWorkspace for drawer collision avoidance, strict z-[var(--z-controls,20)], replaced dark:text-white with dark:text-surface-100, and font-mono tabular-nums telemetry readouts.
 *   - 2026-10-28: Removed breaking dark:bg-surface-900 override on quota monitor pill,
 *     standardizing to bg-surface-100 text-surface-700 to eliminate 1.3:1 contrast failure.
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3). Consolidates FloatingMapFAB and
 *     MapController into a unified control stack.
 *   - 2026-09-15 (Phase 2B): Enhanced to full feature parity — added measure
 *     tool, hover inspect, time series toggles, quota monitor gauge, map
 *     presets, and comprehensive basemap list from BASE_STYLES registry.
 *   - 2026-10-03 (Workspace Composition Remediation): Attached data-overlay-id="map-controls" for canonical bottom-right workstation anchoring.
 *   - 2026-10-04 (Slice 1 toolbar hierarchy): Stripped measure/hover/time-series toggles;
 *     GIS triggers now live in SpatialActionPill (measure), always-on hover, status-zone time-series.
 *   - 2026-10-09 (WCAG 2.5.3 / A11Y-010): two aria-labels no longer override their visible
 *     text — the quota pill's name carries the same "N/LIMIT" readout it shows, and the
 *     2D/3D toggle's name states both the current mode and the target. Before this, the
 *     visible "2D"/"3D" glyph appeared only in the label for the OPPOSITE state, so the
 *     control failed Label in Name in both modes, at both viewports, because neither
 *     glyph is hidden below the sm breakpoint.
 *   - 2026-10-26: Replaced dark:bg-surface-950, dark:shadow-surface-950, and hover:text-surface-900 with standard tokens to prevent dark-mode white inversion.
 *   - 2026-11-29: added an optional locate-me control (onLocate). Omitted by default, so surfaces that do not pass it are unchanged.
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-* tokens; never raw hex
 *   - Touch targets >=44px for WCAG 2.5.5 / 2.5.8 compliance
 *   - Positioned absolute in bottom-right corner of canvas
 *   - Basemap IDs must match BASE_STYLES in mapLayerRegistry (canonical)
 *   - This component replaces FloatingMapFAB, MapController, AND MapCompass
 *   - Slice 1 toolbar hierarchy: no GIS tool triggers here (measure/hover/time-series removed)
 * ============================================================
 */

import React, { useState, useRef, useEffect, useId, useCallback } from 'react';
import { MapRef } from 'react-map-gl/maplibre';
import {
  ZoomIn,
  ZoomOut,
  Compass,
  Layers,
  Maximize2,
  Minimize2,
  Target,
  Check,
  Car,
  MapPin,
  X,
  ShieldAlert,
  AlertTriangle,
  LocateFixed,
  Gauge,
  Globe,
  Navigation,
  Move,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import type { UnifiedBaseStyle, HeatmapMode } from '@/types/spatial';
import { useQuotaMonitor } from '@/hooks/useQuotaMonitor';
import { MapPresetSelector } from '@/components/map/MapPresetSelector';
import { useOptionalMapWorkspace } from '@/pages/app/map/MapWorkspaceContext';
import { CAPE_TOWN_VIEWPOINTS, type Viewpoint } from '@/pages/app/map/capeTownViewpoints';
import {
  InlineCameraControlCluster,
  type PanDirection,
} from '@/components/map/controls/InlineCameraControlCluster';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import {
  MapCameraPadPanel,
  clampPitch,
  normalizeBearing,
} from '@/components/map/controls/MapCameraPad';

// Re-export HeatmapMode for consumers migrating from FloatingMapFAB
export type { HeatmapMode } from '@/types/spatial';

export interface UnifiedMapControlStackProps {
  /** react-map-gl map ref for programmatic zoom */
  mapRef: React.RefObject<MapRef | null>;
  /** Zoom In callback */
  onZoomIn: () => void;
  /** Zoom Out callback */
  onZoomOut: () => void;
  /** Whether 3D pitch/terrain is active */
  is3D: boolean;
  /** Toggle 3D pitch/terrain */
  onToggle3D: () => void;
  /** Reset compass / pitch / bearing */
  onResetNorth: () => void;
  /** Pan map by pixel offset [dx, dy] */
  onPanBy?: (offset: [number, number]) => void;
  /** Rotate map bearing incrementally by deltaDegrees */
  onRotateBy?: (deltaDegrees: number) => void;
  /** Adjust 3D map pitch incrementally by deltaDegrees */
  onPitchBy?: (deltaDegrees: number) => void;
  /** Current compass bearing */
  bearing?: number;
  /** Current 3D pitch angle in degrees */
  pitch?: number;
  /** Single-pointer directional pan handler */
  onPan?: (direction: PanDirection) => void;
  /** Single-pointer incremental bearing rotation handler */
  onRotate?: (deltaDegrees: number) => void;
  /** Single-pointer 3D pitch handler */
  onSetPitch?: (pitch: number) => void;
  /** Respect user reduced-motion preference */
  isMotionReduced?: boolean;
  /** Current base map style */
  currentBaseMap: UnifiedBaseStyle;
  /** Select base map style */
  onSelectBaseMap: (style: UnifiedBaseStyle) => void;
  /** Active heatmap mode */
  activeHeatmap?: HeatmapMode;
  /** Toggle heatmap mode */
  onToggleHeatmap?: (mode: HeatmapMode) => void;
  /** Whether fullscreen is active */
  isMapFullscreen?: boolean;
  /** Toggle fullscreen */
  onToggleFullscreen?: () => void;
  /** Whether crosshair is enabled */
  showCrosshair?: boolean;
  /** Toggle crosshair */
  onToggleCrosshair?: () => void;
  /** Whether live traffic layer is active */
  isTrafficActive?: boolean;
  /** Toggle live traffic layer */
  onToggleTraffic?: () => void;
  /** Jump to predefined Cape Town coordinates */
  onJumpToLocation?: (center: { lat: number; lng: number }, zoom?: number) => void;
  /** Fly to a curated 3D landmark viewpoint (when is3D is active) */
  onSelectViewpoint?: (viewpoint: Viewpoint) => void;
  /** Currently active 3D viewpoint name or id */
  activeViewpoint?: string | null;
  /** Zoom to the browser's reported location; omit to hide the control */
  onLocate?: () => void;
  /** Active layer IDs for presets */
  activeLayers: string[];
  /** Set active layers */
  setActiveLayers: (layers: string[]) => void;
  /** Current viewport for presets */
  currentViewport: { latitude: number; longitude: number; zoom: number };
  /** Dynamic right offset (slide left when drawers open) */
  rightOffset?: number | string;
  className?: string;
  style?: React.CSSProperties;
}

/** Comprehensive basemap options — canonical IDs from BASE_STYLES registry */
const BASEMAP_OPTIONS: Array<{ id: UnifiedBaseStyle; label: string; desc: string }> = [
  { id: 'roadmap', label: 'Streets (Roadmap)', desc: 'Carto Voyager street vectors' },
  { id: 'satellite', label: 'Satellite', desc: 'ArcGIS World Imagery' },
  { id: 'hybrid', label: 'Hybrid', desc: 'Satellite + Carto labels' },
  { id: 'terrain', label: 'Terrain', desc: 'OpenTopoMap terrain + hillshade' },
  { id: 'dark', label: 'Dark Intelligence', desc: 'Carto Dark — high-contrast GIS canvas' },
  { id: 'streets', label: 'Urban Streets', desc: 'Municipal road vectors' },
  { id: 'light', label: 'Light Canvas', desc: 'Carto Positron — minimal light basemap' },
  { id: 'topo', label: 'Topographic', desc: 'OpenTopoMap contour lines + terrain' },
  { id: 'esri-dark', label: 'Esri Dark Gray', desc: 'Esri Dark Gray Canvas' },
  { id: 'esri-topo', label: 'Esri Topographic', desc: 'Esri Topo — contour lines & terrain' },
  { id: 'esri-imagery', label: 'Esri Imagery', desc: 'Esri World Imagery (high-res)' },
];

const CAPE_TOWN_LOCATIONS = [
  { label: 'Cape Town CBD', lat: -33.9249, lng: 18.4241, zoom: 15 },
  { label: 'V&A Waterfront', lat: -33.9036, lng: 18.4206, zoom: 16 },
  { label: 'Atlantic Seaboard', lat: -33.9167, lng: 18.3900, zoom: 15 },
  { label: 'Claremont / Southern', lat: -33.9806, lng: 18.4650, zoom: 15 },
  { label: 'Century City / Northern', lat: -33.8920, lng: 18.5080, zoom: 15 },
  { label: 'Bellville Hub', lat: -33.8943, lng: 18.6294, zoom: 15 },
  { label: 'Somerset West', lat: -34.0833, lng: 18.8500, zoom: 14 },
];

export const UnifiedMapControlStack: React.FC<UnifiedMapControlStackProps> = ({
  mapRef,
  onZoomIn,
  onZoomOut,
  is3D,
  onToggle3D,
  onResetNorth,
  onPanBy,
  onRotateBy,
  onPitchBy,
  bearing = 0,
  pitch = 0,
  onPan,
  onRotate,
  onSetPitch,
  isMotionReduced: isMotionReducedProp,
  currentBaseMap,
  onSelectBaseMap,
  activeHeatmap = 'none',
  onToggleHeatmap,
  isMapFullscreen = false,
  onToggleFullscreen,
  showCrosshair = false,
  onToggleCrosshair,
  isTrafficActive = false,
  onToggleTraffic,
  onJumpToLocation,
  onSelectViewpoint,
  activeViewpoint = null,
  onLocate,
  activeLayers,
  setActiveLayers,
  currentViewport,
  rightOffset,
  className,
  style,
}) => {
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [viewpointsMenuOpen, setViewpointsMenuOpen] = useState(false);
  const [cameraPadOpen, setCameraPadOpen] = useState(false);
  const [quotaExpanded, setQuotaExpanded] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const cameraTriggerRef = useRef<HTMLButtonElement>(null);
  const cameraPadOpenRef = useRef(cameraPadOpen);
  cameraPadOpenRef.current = cameraPadOpen;
  const cameraPadId = useId();
  const { isMotionReduced: motionPrefReduced } = useMotionPreference();
  const isMotionReduced = isMotionReducedProp ?? motionPrefReduced;
  const { apiCallsCount, quotaLimit, isNearingLimit, isExceeded, recordApiCall } = useQuotaMonitor();

  const closeCameraPadAndFocus = useCallback(() => {
    setCameraPadOpen(false);
    cameraTriggerRef.current?.focus();
  }, []);

  const handleCameraPanBy = useCallback(
    (offset: [number, number]) => {
      if (onPanBy) {
        onPanBy(offset);
        return;
      }
      const instance = (mapRef.current as unknown as {
        panBy?: (o: [number, number], opts?: Record<string, unknown>) => void;
        getMap?: () => { panBy?: (o: [number, number], opts?: Record<string, unknown>) => void } | null;
      } | null);
      const target = typeof instance?.panBy === 'function' ? instance : instance?.getMap?.();
      target?.panBy?.(offset, { duration: isMotionReduced ? 0 : 250, essential: true });
    },
    [onPanBy, mapRef, isMotionReduced]
  );

  const handleCameraRotateBy = useCallback(
    (deltaDegrees: number) => {
      if (onRotateBy) {
        onRotateBy(deltaDegrees);
        return;
      }
      const instance = (mapRef.current as unknown as {
        getBearing?: () => number;
        easeTo?: (opts: Record<string, unknown>) => void;
        getMap?: () => { getBearing?: () => number; easeTo?: (opts: Record<string, unknown>) => void } | null;
      } | null);
      const target = typeof instance?.easeTo === 'function' ? instance : instance?.getMap?.();
      const currentBearing = typeof target?.getBearing === 'function' ? target.getBearing() : bearing;
      target?.easeTo?.({
        bearing: normalizeBearing(currentBearing + deltaDegrees),
        duration: isMotionReduced ? 0 : 250,
        essential: true,
      });
    },
    [onRotateBy, mapRef, bearing, isMotionReduced]
  );

  const handleCameraPitchBy = useCallback(
    (deltaDegrees: number) => {
      if (onPitchBy) {
        onPitchBy(deltaDegrees);
        return;
      }
      const instance = (mapRef.current as unknown as {
        getPitch?: () => number;
        easeTo?: (opts: Record<string, unknown>) => void;
        getMap?: () => { getPitch?: () => number; easeTo?: (opts: Record<string, unknown>) => void } | null;
      } | null);
      const target = typeof instance?.easeTo === 'function' ? instance : instance?.getMap?.();
      const currentPitch = typeof target?.getPitch === 'function' ? target.getPitch() : pitch;
      target?.easeTo?.({
        pitch: clampPitch(currentPitch + deltaDegrees),
        duration: isMotionReduced ? 0 : 250,
        essential: true,
      });
    },
    [onPitchBy, mapRef, pitch, isMotionReduced]
  );

  useEffect(() => {
    if (!is3D) {
      setViewpointsMenuOpen(false);
    }
  }, [is3D]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        const wasCameraPadOpen = cameraPadOpenRef.current;
        setLayersMenuOpen(false);
        setViewpointsMenuOpen(false);
        setCameraPadOpen(false);
        setQuotaExpanded(false);
        if (wasCameraPadOpen) {
          e.preventDefault();
          cameraTriggerRef.current?.focus();
        }
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-hud-portal-owner="map-controls"]')) {
        return;
      }
      if (menuRef.current && !menuRef.current.contains(target as Node)) {
        setLayersMenuOpen(false);
        setViewpointsMenuOpen(false);
        setCameraPadOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  /** Track basemap switch as lightweight telemetry */
  const handleSelectBaseMap = (id: UnifiedBaseStyle) => {
    onSelectBaseMap(id);
    recordApiCall(3);
  };

  const workspace = useOptionalMapWorkspace();
  const resolvedRightOffset = rightOffset ?? workspace?.rightOffset ?? 0;

  return (
    <div
      ref={menuRef}
      style={{
        ...style,
        ...(resolvedRightOffset ? { right: typeof resolvedRightOffset === 'number' ? `calc(1rem + ${resolvedRightOffset}px)` : resolvedRightOffset } : {})
      }}
      data-overlay-id="map-controls"
      className={cn(
        'absolute bottom-16 right-4 flex flex-col items-end gap-2 pointer-events-auto transition-[right] duration-300',
        className
      )}
    >
      {/* Basemap & Overlays Flyout Popover */}
      <AnimatePresence>
        {layersMenuOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.15 }}
            data-overlay-id="basemap-flyout"
            className="absolute top-0 right-full mr-3 z-drawer w-72 max-h-[min(520px,calc(100vh-14rem))] overflow-y-auto rounded-xl border border-border-default/70 bg-elevated/85 p-3 shadow-xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-border-default/70">
              <span className="text-[11px] font-bold tracking-normal text-fg-primary font-display">
                Basemap & Overlays
              </span>
              <button
                type="button"
                onClick={() => setLayersMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-fg-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Close basemap menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Basemap Selection Grid */}
            <div className="mb-3">
              <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-1.5">
                Basemap Style
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {BASEMAP_OPTIONS.map((styleOpt) => {
                  const isSelected = currentBaseMap === styleOpt.id;
                  return (
                    <button
                      key={styleOpt.id}
                      type="button"
                      onClick={() => handleSelectBaseMap(styleOpt.id)}
                      aria-pressed={isSelected}
                      aria-label={`Basemap ${styleOpt.label} — ${styleOpt.desc}`}
                      className={cn(
                        'flex min-h-[44px] flex-col justify-center p-2 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                        isSelected
                          ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
                          : 'border-border-default/70 hover:bg-muted text-fg-secondary'
                      )}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="truncate flex-1">{styleOpt.label}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-primary-500 shrink-0 ml-1" />}
                      </div>
                      <span className="text-[11px] text-surface-400 font-light mt-0.5 line-clamp-1">{styleOpt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Overlays Section */}
            <div className="mb-3 pt-2 border-t border-border-default/70">
              <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-1.5">
                Dynamic Overlays
              </span>
              <div className="space-y-1">
                {onToggleTraffic && (
                  <button
                    type="button"
                    onClick={onToggleTraffic}
                    aria-pressed={isTrafficActive}
                    aria-label={isTrafficActive ? 'Disable Google Traffic overlay' : 'Enable Google Traffic overlay'}
                    className={cn(
                      'flex w-full min-h-[44px] items-center justify-between px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      isTrafficActive
                        ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                        : 'border-border-default/70 hover:bg-muted text-fg-secondary'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <Car className="w-4 h-4 text-state-success" />
                      <span>Google Traffic</span>
                    </div>
                    {isTrafficActive && <Check className="w-3.5 h-3.5 text-primary-500" />}
                  </button>
                )}

                {onToggleHeatmap && (
                  <div className="pt-1">
                    <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-1">Heatmap Density Mode</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(['none', 'valuation', 'price_sqm', 'zoning_density'] as HeatmapMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onToggleHeatmap(mode)}
                          aria-pressed={activeHeatmap === mode}
                          aria-label={mode === 'none' ? 'Off — Heatmap mode' : mode === 'valuation' ? 'Valuation — Heatmap mode' : mode === 'price_sqm' ? 'Price/m² — Heatmap mode' : 'Zoning — Heatmap mode'}
                          className={cn(
                            'min-h-[44px] px-2.5 py-1.5 rounded-lg text-xs font-medium border text-center truncate cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                            activeHeatmap === mode
                              ? 'border-state-warning bg-state-warning/15 text-state-warning font-bold'
                              : 'border-border-default/70 hover:bg-muted text-fg-secondary'
                          )}
                        >
                          {mode === 'none' ? 'Off' : mode === 'valuation' ? 'Valuation' : mode === 'price_sqm' ? 'Price/m²' : 'Zoning'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Map Presets Section */}
            <div className="mb-3 pt-2 border-t border-border-default/70">
              <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-1.5">
                Map Presets
              </span>
              <MapPresetSelector
                activeLayers={activeLayers}
                onSelectPreset={(layers, vp) => {
                  setActiveLayers(layers);
                  if (vp && mapRef.current) {
                    mapRef.current.easeTo({
                      center: [vp.longitude, vp.latitude],
                      zoom: vp.zoom,
                      duration: 500,
                    });
                  }
                }}
                currentViewport={currentViewport}
              />
            </div>

            {/* Quick Location Jumps */}
            {onJumpToLocation && (
              <div className="pt-2 border-t border-border-default/70">
                <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-1.5">
                  Cape Town Nodes
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {CAPE_TOWN_LOCATIONS.map((loc) => (
                    <button
                      key={loc.label}
                      type="button"
                      onClick={() => {
                        onJumpToLocation({ lat: loc.lat, lng: loc.lng }, loc.zoom);
                        setLayersMenuOpen(false);
                      }}
                      className="flex items-center gap-1.5 min-h-[44px] px-2.5 py-1.5 rounded-lg text-xs text-left text-fg-secondary hover:bg-muted cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <MapPin className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                      <span className="truncate">{loc.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3D Viewpoint Presets Flyout Popover (only when 3D mode is active) */}
      <AnimatePresence>
        {is3D && viewpointsMenuOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.15 }}
            data-overlay-id="viewpoints-3d-flyout"
            role="region"
            aria-label="3D Viewpoint Presets"
            className="absolute top-0 right-full mr-3 z-drawer w-64 max-h-[min(420px,calc(100vh-14rem))] overflow-y-auto rounded-xl border border-border-default/70 bg-elevated/90 p-3 shadow-xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-border-default/70">
              <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-normal text-fg-primary font-display">
                <Globe className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                3D Landmarks
              </span>
              <button
                type="button"
                onClick={() => setViewpointsMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-fg-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Close 3D viewpoints menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              {CAPE_TOWN_VIEWPOINTS.map((vp) => {
                const isSelected = activeViewpoint === vp.name || activeViewpoint === vp.id;
                return (
                  <button
                    key={vp.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (onSelectViewpoint) {
                        onSelectViewpoint(vp);
                      } else {
                        mapRef.current?.flyTo({
                          center: [vp.lng, vp.lat],
                          zoom: vp.zoom,
                          pitch: vp.tilt,
                          bearing: vp.heading,
                          duration: 1200,
                        });
                      }
                      setViewpointsMenuOpen(false);
                    }}
                    className={cn(
                      'w-full min-h-[44px] text-left px-2.5 py-2 rounded-lg border transition-colors flex flex-col justify-center gap-0.5 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      isSelected
                        ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                        : 'border-border-default/70 hover:bg-muted text-fg-secondary'
                    )}
                  >
                    <div className="flex items-center justify-between w-full gap-2">
                      <span className="text-xs font-semibold truncate text-fg-primary">
                        {vp.name}
                      </span>
                      <Navigation
                        className={cn(
                          'w-3 h-3 rotate-45 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5',
                          isSelected ? 'text-primary-500' : 'text-surface-500'
                        )}
                        aria-hidden="true"
                      />
                    </div>
                    <span className="text-[11px] text-surface-500 line-clamp-1">
                      {vp.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Camera Navigation Pad Flyout Popover */}
      <AnimatePresence>
        {cameraPadOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: isMotionReduced ? 0 : 0.15 }}
            className="absolute bottom-0 right-full mr-3 z-drawer"
          >
            <MapCameraPadPanel
              id={cameraPadId}
              bearing={bearing}
              pitch={pitch}
              onPanBy={handleCameraPanBy}
              onRotateBy={handleCameraRotateBy}
              onPitchBy={handleCameraPitchBy}
              onResetNorth={onResetNorth}
              onClose={closeCameraPadAndFocus}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quota Monitor (collapsible pill) */}
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={() => setQuotaExpanded(!quotaExpanded)}
          aria-expanded={quotaExpanded}
          className={cn(
            'relative z-controls flex min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-full text-[11px] font-mono tabular-nums border backdrop-blur-md cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            isExceeded
              ? 'border-state-error/40 bg-state-error/10 text-state-error font-semibold'
              : isNearingLimit
                ? 'border-state-warning/40 bg-state-warning/10 text-state-warning'
                : 'border-border-default/70 bg-elevated/85 text-fg-secondary font-medium'
          )}
          aria-label={`${apiCallsCount}/${quotaLimit} API requests used. ${quotaExpanded ? 'Hide' : 'Show'} quota details`}
          title={`API Quota: ${apiCallsCount}/${quotaLimit}`}
        >
          <span className={cn(
            'w-1.5 h-1.5 rounded-full',
            isExceeded ? 'bg-state-error' : isNearingLimit ? 'bg-state-warning' : 'bg-state-success'
          )} />
          <span>{apiCallsCount}/{quotaLimit}</span>
        </button>

        <AnimatePresence>
          {quotaExpanded && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              data-overlay-id="quota-monitor-flyout"
              className="absolute bottom-0 right-full mr-3 z-drawer w-48 rounded-xl border border-border-default/70 bg-elevated/85 p-2.5 backdrop-blur-md shadow-xl overflow-hidden"
            >
              <div className="flex items-center justify-between text-[11px] text-surface-500 font-mono tabular-nums mb-1.5">
                <span className="flex items-center gap-1 font-semibold text-fg-secondary">
                  <Gauge className="w-3 h-3 text-primary-400" /> API requests
                </span>
                <span>{apiCallsCount} / {quotaLimit}</span>
              </div>
              <div className="w-full bg-muted/70 rounded-full h-1.5 overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-300',
                    isExceeded ? 'bg-state-error' : isNearingLimit ? 'bg-state-warning' : 'bg-primary-500'
                  )}
                  style={{ width: `${Math.min((apiCallsCount / quotaLimit) * 100, 100)}%` }}
                />
              </div>
              {isExceeded ? (
                <div className="flex items-center gap-1 text-[11px] text-state-error font-medium mt-1">
                  <ShieldAlert className="w-3 h-3 shrink-0" />
                  <span>Daily limit reached — fallback cache active</span>
                </div>
              ) : isNearingLimit ? (
                <div className="flex items-center gap-1 text-[11px] text-state-warning font-medium mt-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>Approaching 80% threshold</span>
                </div>
              ) : null}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Inline Camera Navigation Cluster + Primary Vertical Control Stack */}
      <div className="flex items-end gap-2">
        <InlineCameraControlCluster
          mapRef={mapRef}
          bearing={bearing}
          pitch={pitch}
          is3D={is3D}
          onPan={onPan}
          onRotate={onRotate}
          onSetPitch={onSetPitch}
          isMotionReduced={isMotionReduced}
        />

        {/* Primary Vertical Control Stack */}
        <div className="relative z-controls flex flex-col items-center rounded-xl border border-border-default/70 bg-elevated/85 p-1 shadow-xl backdrop-blur-md">
        {/* Basemap / Overlays Menu Trigger */}
        <button
          type="button"
          onClick={() => {
            setViewpointsMenuOpen(false);
            setCameraPadOpen(false);
            setLayersMenuOpen((prev) => !prev);
          }}
          aria-expanded={layersMenuOpen}
          aria-label="Toggle Basemap and Overlays menu"
          title="Basemap & Overlays"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            layersMenuOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
          )}
        >
          <Layers className="w-4 h-4" />
        </button>

        <div className="h-px w-6 bg-muted/70 my-0.5" aria-hidden="true" />

        {/* 2D / 3D Toggle */}
        <button
          type="button"
          onClick={onToggle3D}
          aria-pressed={is3D}
          aria-label={`Switch to ${is3D ? '2D' : '3D'} view — currently ${is3D ? '3D' : '2D'}`}
          title={is3D ? 'Reset to 2D flat view' : 'Switch to 3D perspective'}
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            is3D && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400 font-bold'
          )}
        >
          <span className="text-xs font-mono tabular-nums font-bold">{is3D ? '3D' : '2D'}</span>
        </button>

        {/* Compact 3D Viewpoints Preset Trigger (visible only in 3D mode) */}
        {is3D && (
          <button
            type="button"
            onClick={() => {
              setLayersMenuOpen(false);
              setCameraPadOpen(false);
              setViewpointsMenuOpen((prev) => !prev);
            }}
            aria-expanded={viewpointsMenuOpen}
            aria-label="3D Viewpoints"
            title="3D Landmark Viewpoints"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              viewpointsMenuOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
            )}
          >
            <Globe className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        {/* Camera Navigation Pad Trigger */}
        <button
          ref={cameraTriggerRef}
          type="button"
          onClick={() => {
            setLayersMenuOpen(false);
            setViewpointsMenuOpen(false);
            setCameraPadOpen((prev) => !prev);
          }}
          aria-expanded={cameraPadOpen}
          aria-controls={cameraPadId}
          aria-label="Camera navigation"
          title="Camera navigation (pan, rotate, tilt)"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            cameraPadOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
          )}
        >
          <Move className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Reset North / Compass */}
        <button
          type="button"
          onClick={onResetNorth}
          aria-label={bearing !== 0 ? `Reset orientation to north (currently ${Math.round(bearing)} degrees)` : 'Reset orientation to north'}
          title={bearing !== 0 ? `Reset orientation to north (${Math.round(bearing)}°)` : 'Reset orientation to north'}
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
          )}
        >
          <Compass
            className="w-4 h-4 transition-transform duration-300"
            style={{ transform: `rotate(${-bearing}deg)` }}
          />
        </button>

        <div className="h-px w-6 bg-muted/70 my-0.5" aria-hidden="true" />

        {/* Locate me */}
        {onLocate && (
          <button
            type="button"
            onClick={onLocate}
            aria-label="Zoom to my location"
            title="Zoom to my location"
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
            )}
          >
            <LocateFixed className="w-4 h-4" />
          </button>
        )}

        {/* Zoom In */}
        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Zoom in"
          title="Zoom in"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
          )}
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        {/* Zoom Out */}
        <button
          type="button"
          onClick={onZoomOut}
          aria-label="Zoom out"
          title="Zoom out"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
          )}
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <div className="h-px w-6 bg-muted/70 my-0.5" aria-hidden="true" />

        {/* Optional Secondary Toggles */}
        {(onToggleCrosshair || onToggleFullscreen) && (
          <>
            {onToggleCrosshair && (
              <button
                type="button"
                onClick={onToggleCrosshair}
                aria-pressed={showCrosshair}
                aria-label="Toggle crosshair"
                title="Toggle coordinate crosshair"
                className={cn(
                  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  showCrosshair && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
                )}
              >
                <Target className="w-4 h-4" />
              </button>
            )}

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-pressed={isMapFullscreen}
                aria-label={isMapFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                title={isMapFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className={cn(
                  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
                )}
              >
                {isMapFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
};
