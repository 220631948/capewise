/**
 * ============================================================
 * FILE: src/components/map/controls/UnifiedMapControlStack.tsx
 * PURPOSE:
 *   Unified bottom-right map control stack for CapeWise GIS canvas.
 *   Consolidates the former FloatingMapFAB and MapController into a single,
 *   streamlined, ergonomic vertical cluster with zoom, 3D tilt, compass reset,
 *   crosshair toggle, fullscreen, measure tool, hover inspect, time series,
 *   quota monitor, map presets, and a basemap & overlays flyout popover.
 *
 * RESPONSIBILITIES:
 *   - Provide primary map viewport navigation (zoom in/out, 3D/2D toggle, reset north)
 *   - Host Basemap & Overlays popover (basemap selector, traffic, heatmaps, quick location jumps)
 *   - Provide fullscreen, crosshair, measure, hover inspect, and time series toggles
 *   - Display API quota monitor gauge (useQuotaMonitor)
 *   - Embed MapPresetSelector for saved view presets
 *   - Eliminate visual HUD sprawl in bottom-right corner of map canvas
 *   - Support dynamic right-dock offsets when RightDetailDrawer opens
 *
 * ARCHITECTURE ROLE:
 *   Primary map control surface mounted bottom-right inside MapPage.
 *   Directly coordinates map camera manipulation, base style switching,
 *   and overlay toggles with react-map-gl / MapLibre.
 *   Replaces both FloatingMapFAB and MapController components.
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
 *     showCrosshair, isTrafficActive, isMeasuring, isHoverInspectActive,
 *     isTimeSeriesActive, mapRef, activeLayers, callbacks.
 *   Output:
 *     Zoom commands, style selection, overlay toggles, camera pitch mutations,
 *     measure/hover/timeseries toggle events.
 *
 * CHANGE NOTES:
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3). Consolidates FloatingMapFAB and
 *     MapController into a unified control stack.
 *   - 2026-09-15 (Phase 2B): Enhanced to full feature parity — added measure
 *     tool, hover inspect, time series toggles, quota monitor gauge, map
 *     presets, and comprehensive basemap list from BASE_STYLES registry.
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-* tokens; never raw hex
 *   - Touch targets >=44px for WCAG 2.5.5 / 2.5.8 compliance
 *   - Positioned absolute in bottom-right corner of canvas
 *   - Basemap IDs must match BASE_STYLES in mapLayerRegistry (canonical)
 *   - This component replaces BOTH FloatingMapFAB and MapController
 * ============================================================
 */

import React, { useState, useRef, useEffect } from 'react';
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
  Ruler,
  Eye,
  Clock,
  X,
  ShieldAlert,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import type { UnifiedBaseStyle, HeatmapMode } from '@/types/spatial';
import { useQuotaMonitor } from '@/hooks/useQuotaMonitor';
import { MapPresetSelector } from '@/components/map/MapPresetSelector';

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
  /** Current compass bearing */
  bearing?: number;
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
  /** Whether measure tool is active */
  isMeasuring?: boolean;
  /** Toggle measure tool */
  onToggleMeasure?: () => void;
  /** Whether hover parcel inspect is active */
  isHoverInspectActive?: boolean;
  /** Toggle hover parcel inspect */
  onToggleHoverInspect?: () => void;
  /** Whether time series slider is open */
  isTimeSeriesActive?: boolean;
  /** Toggle time series slider */
  onToggleTimeSeries?: () => void;
  /** Active layer IDs for presets */
  activeLayers: string[];
  /** Set active layers */
  setActiveLayers: (layers: string[]) => void;
  /** Current viewport for presets */
  currentViewport: { latitude: number; longitude: number; zoom: number };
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
  bearing = 0,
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
  isMeasuring = false,
  onToggleMeasure,
  isHoverInspectActive = false,
  onToggleHoverInspect,
  isTimeSeriesActive = false,
  onToggleTimeSeries,
  activeLayers,
  setActiveLayers,
  currentViewport,
  className,
  style,
}) => {
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [quotaExpanded, setQuotaExpanded] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { apiCallsCount, quotaLimit, isNearingLimit, isExceeded, recordApiCall } = useQuotaMonitor();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLayersMenuOpen(false);
        setQuotaExpanded(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setLayersMenuOpen(false);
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

  return (
    <div
      ref={menuRef}
      style={style}
      className={cn(
        'absolute bottom-6 right-4 z-30 flex flex-col items-end gap-2 pointer-events-auto transition-all duration-300',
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
            className="w-72 max-h-[calc(100vh-10rem)] overflow-y-auto rounded-2xl border border-surface-200/90 bg-surface-50/95 p-3 shadow-elevation-3 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900/95 dark:shadow-surface-950/70"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-surface-200 dark:border-surface-800">
              <span className="text-xs font-bold text-surface-950 dark:text-white uppercase tracking-wider font-display">
                Basemap & Overlays
              </span>
              <button
                type="button"
                onClick={() => setLayersMenuOpen(false)}
                className="p-1 rounded-lg text-surface-400 hover:text-surface-900 dark:hover:text-white cursor-pointer"
                aria-label="Close basemap menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Basemap Selection Grid */}
            <div className="mb-3">
              <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wide block mb-1.5">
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
                      className={cn(
                        'flex flex-col p-2 rounded-xl text-xs font-medium border text-left transition-all cursor-pointer',
                        isSelected
                          ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
                          : 'border-surface-200 dark:border-surface-800 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-300'
                      )}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="truncate flex-1">{styleOpt.label}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-primary-500 shrink-0 ml-1" />}
                      </div>
                      <span className="text-[10px] text-surface-400 font-light mt-0.5 line-clamp-1">{styleOpt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Overlays Section */}
            <div className="mb-3 pt-2 border-t border-surface-200 dark:border-surface-800">
              <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wide block mb-1.5">
                Dynamic Overlays
              </span>
              <div className="space-y-1">
                {onToggleTraffic && (
                  <button
                    type="button"
                    onClick={onToggleTraffic}
                    className={cn(
                      'flex w-full min-h-[40px] items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer',
                      isTrafficActive
                        ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                        : 'border-surface-200 dark:border-surface-800 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-300'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <Car className="w-4 h-4 text-emerald-500" />
                      <span>Google Traffic</span>
                    </div>
                    {isTrafficActive && <Check className="w-3.5 h-3.5 text-primary-500" />}
                  </button>
                )}

                {onToggleHeatmap && (
                  <div className="pt-1">
                    <span className="text-[10px] text-surface-400 block mb-1">Heatmap Density Mode</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(['none', 'valuation', 'price_sqm', 'zoning_density'] as HeatmapMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onToggleHeatmap(mode)}
                          className={cn(
                            'px-2 py-1 rounded-lg text-[11px] font-medium border text-center truncate cursor-pointer transition-colors',
                            activeHeatmap === mode
                              ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold'
                              : 'border-surface-200 dark:border-surface-800 hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-600 dark:text-surface-400'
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
            <div className="mb-3 pt-2 border-t border-surface-200 dark:border-surface-800">
              <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wide block mb-1.5">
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
              <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
                <span className="text-[11px] font-semibold text-surface-500 uppercase tracking-wide block mb-1.5">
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
                      className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] text-left text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 cursor-pointer transition-colors"
                    >
                      <MapPin className="w-3 h-3 text-primary-500 shrink-0" />
                      <span className="truncate">{loc.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quota Monitor (collapsible pill) */}
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={() => setQuotaExpanded(!quotaExpanded)}
          className={cn(
            'flex items-center gap-1.5 px-2 py-1 rounded-full text-[10px] font-mono border backdrop-blur-md cursor-pointer transition-all',
            isExceeded
              ? 'border-state-error/40 bg-state-error/10 text-state-error'
              : isNearingLimit
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                : 'border-surface-200/60 dark:border-surface-800/60 bg-surface-50/80 dark:bg-surface-900/80 text-surface-500'
          )}
          aria-label="Toggle API quota details"
          title={`API Quota: ${apiCallsCount}/${quotaLimit}`}
        >
          <span className={cn(
            'w-1.5 h-1.5 rounded-full',
            isExceeded ? 'bg-state-error animate-pulse' : isNearingLimit ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
          )} />
          <span>{apiCallsCount}/{quotaLimit}</span>
        </button>

        <AnimatePresence>
          {quotaExpanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="w-48 rounded-xl border border-surface-200/80 dark:border-surface-800 bg-surface-50/95 dark:bg-surface-900/95 p-2.5 backdrop-blur-md shadow-elevation-2 overflow-hidden"
            >
              <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono mb-1.5">
                <span className="flex items-center gap-1 font-semibold text-surface-600 dark:text-surface-300">
                  <Sparkles className="w-3 h-3 text-primary-400" /> API Requests
                </span>
                <span>{apiCallsCount} / {quotaLimit}</span>
              </div>
              <div className="w-full bg-surface-200 dark:bg-surface-950 rounded-full h-1.5 overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    isExceeded ? 'bg-state-error' : isNearingLimit ? 'bg-amber-500' : 'bg-primary-500'
                  )}
                  style={{ width: `${Math.min((apiCallsCount / quotaLimit) * 100, 100)}%` }}
                />
              </div>
              {isExceeded ? (
                <div className="flex items-center gap-1 text-[9px] text-state-error font-medium mt-1">
                  <ShieldAlert className="w-3 h-3 shrink-0" />
                  <span>Daily limit reached — fallback cache active</span>
                </div>
              ) : isNearingLimit ? (
                <div className="flex items-center gap-1 text-[9px] text-amber-500 font-medium mt-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>Approaching 80% threshold</span>
                </div>
              ) : null}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Primary Vertical Control Stack */}
      <div className="flex flex-col items-center rounded-2xl border border-surface-200/90 bg-surface-50/95 p-1 shadow-elevation-2 backdrop-blur-md dark:border-surface-800/90 dark:bg-surface-900/95 dark:shadow-surface-950/60">
        {/* Basemap / Overlays Menu Trigger */}
        <button
          type="button"
          onClick={() => setLayersMenuOpen(!layersMenuOpen)}
          aria-expanded={layersMenuOpen}
          aria-label="Toggle Basemap and Overlays menu"
          title="Basemap & Overlays"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            layersMenuOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
          )}
        >
          <Layers className="w-4 h-4" />
        </button>

        <div className="h-px w-6 bg-surface-200 dark:bg-surface-800 my-0.5" aria-hidden="true" />

        {/* 2D / 3D Toggle */}
        <button
          type="button"
          onClick={onToggle3D}
          aria-pressed={is3D}
          aria-label={is3D ? 'Switch to 2D view' : 'Switch to 3D view'}
          title={is3D ? 'Reset to 2D flat view' : 'Switch to 3D perspective'}
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            is3D && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400 font-bold'
          )}
        >
          <span className="text-xs font-mono font-bold">{is3D ? '3D' : '2D'}</span>
        </button>

        {/* Reset North / Compass */}
        <button
          type="button"
          onClick={onResetNorth}
          aria-label="Reset orientation to north"
          title="Reset orientation to north"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
          )}
        >
          <Compass
            className="w-4 h-4 transition-transform duration-300"
            style={{ transform: `rotate(${-bearing}deg)` }}
          />
        </button>

        <div className="h-px w-6 bg-surface-200 dark:bg-surface-800 my-0.5" aria-hidden="true" />

        {/* Zoom In */}
        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Zoom in"
          title="Zoom in"
          className={cn(
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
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
            'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
          )}
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <div className="h-px w-6 bg-surface-200 dark:bg-surface-800 my-0.5" aria-hidden="true" />

        {/* Measure Tool Toggle */}
        {onToggleMeasure && (
          <button
            type="button"
            onClick={onToggleMeasure}
            aria-pressed={isMeasuring}
            aria-label={isMeasuring ? 'Disable measuring tool' : 'Enable distance & area measurement'}
            title={isMeasuring ? 'Disable measuring' : 'Measure distance & area'}
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isMeasuring && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
            )}
          >
            <Ruler className="w-4 h-4" />
          </button>
        )}

        {/* Hover Parcel Inspect Toggle */}
        {onToggleHoverInspect && (
          <button
            type="button"
            onClick={onToggleHoverInspect}
            aria-pressed={isHoverInspectActive}
            aria-label={isHoverInspectActive ? 'Disable parcel hover tooltips' : 'Enable parcel hover tooltips'}
            title={isHoverInspectActive ? 'Disable hover inspect' : 'Enable hover inspect'}
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isHoverInspectActive && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
            )}
          >
            <Eye className="w-4 h-4" />
          </button>
        )}

        {/* Time Series Toggle */}
        {onToggleTimeSeries && (
          <button
            type="button"
            onClick={onToggleTimeSeries}
            aria-pressed={isTimeSeriesActive}
            aria-label={isTimeSeriesActive ? 'Close time-series slider' : 'Open spatial time-series slider'}
            title={isTimeSeriesActive ? 'Hide timeline' : 'Spatial timeline'}
            className={cn(
              'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              isTimeSeriesActive && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400'
            )}
          >
            <Clock className="w-4 h-4" />
          </button>
        )}

        {/* Optional Secondary Toggles */}
        {(onToggleCrosshair || onToggleFullscreen) && (
          <>
            <div className="h-px w-6 bg-surface-200 dark:bg-surface-800 my-0.5" aria-hidden="true" />

            {onToggleCrosshair && (
              <button
                type="button"
                onClick={onToggleCrosshair}
                aria-pressed={showCrosshair}
                aria-label="Toggle crosshair"
                title="Toggle coordinate crosshair"
                className={cn(
                  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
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
                  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-700 hover:bg-surface-200/60 hover:text-surface-950 dark:text-surface-300 dark:hover:bg-surface-800/60 dark:hover:text-white cursor-pointer transition-colors',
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
  );
};
