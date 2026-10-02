/**
 * ============================================================
 * FILE: src/components/map/FloatingMapFAB.tsx
 * PURPOSE:
 *   Floating action button cluster that gives quick access to map actions such
 *   as switching the base style, toggling heatmap mode, and other primary map
 *   controls without opening the toolbar.
 *
 * RESPONSIBILITIES:
 *   - Render an expandable FAB cluster over the map
 *   - Trigger base style changes (MapBaseStyle)
 *   - Toggle heatmap mode (HeatmapMode)
 *
 * ARCHITECTURE ROLE:
 *   Map chrome shortcut layer for frequently used view modes. Placed by the
 *   map workspace in the bottom-right utility column through MapOverlayZone +
 *   MapOverlay rather than by its own pixel offsets. (Not currently mounted by
 *   MapPage: its responsibilities were consolidated into
 *   controls/UnifiedMapControlStack, which owns the `map-control-stack`
 *   placement. This component stays zone-composed so it can be re-mounted
 *   without reintroducing private offsets.)
 *
 * KEY ELEMENTS:
 *   - FloatingMapFAB component
 *   - MapBaseStyle / HeatmapMode type unions
 *   - motion (animated FAB expansion)
 *
 * DEPENDENCIES:
 *   - React
 *   - motion (framer-motion style animations)
 *   - lucide-react icons
 *   - Map state/store
 *   - @/components/map/workspace/MapOverlayZone (MapOverlayZone, MapOverlay)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/components/map/workspace/useWorkspaceEscapeDispatcher
 *     (ESCAPE_PRIORITY, useEscapeLayer)
 *
 * DATA FLOW:
 *   Input:
 *     Current base style / heatmap mode.
 *   Output:
 *     View mode change events to map state; 'floating-map-fab' open/closed
 *     reports to the overlay registry while the cluster is expanded.
 *
 * CHANGE NOTES:
 *   - Expand/collapse is animation-driven; keep actions idempotent.
 *   - Supports className and style props for responsive dynamic docking without collision.
 *   - Enforces min 44x44px touch targets and aria-describedby tooltips.
 *   - 2026-09-04: tooltips show on keyboard focus (group-focus-within), submenu
 *     close buttons are 44px labeled targets, the main cluster trigger exposes
 *     aria-expanded.
 *   - 2026-09-04 review: all 9 action buttons + trigger carry focus-visible rings.
 *   - 2026-10-02 (workspace composition): the fallback `absolute bottom-6 right-4`
 *     offset is gone. The cluster renders inside
 *     MapOverlayZone(zone="bottom-right") + MapOverlay(id="floating-map-fab"), so
 *     the workspace puts it on the safe-area grid; stacking is the semantic
 *     `z-overlay` level instead of the raw `z-40`. Escape no longer uses a
 *     private window keydown listener: it registers with the workspace
 *     dispatcher at ESCAPE_PRIORITY.primaryTool and only claims the key while the
 *     cluster is open. The two-step dismissal (open submenu first, otherwise the
 *     cluster) is preserved verbatim. The legacy
 *     `capewise:hud:exclusive-expand` subscription is retained until that bus is
 *     retired; it now only closes the fly-out, as before.
 *
 * AI AGENT NOTES:
 *   - Keep the FAB above map overlays in z-order — via the semantic scale only
 *     (`z-overlay`); never a raw integer.
 *   - `floating-map-fab` has NO row in OVERLAY_PLACEMENTS yet, so MapOverlay
 *     degrades to an unstyled-but-tagged wrapper: add the placement (bottom-right
 *     / UTILITY) instead of inventing offsets here.
 *   - Never mount a second Escape dispatcher; AppLayout owns the single one.
 *   - The submenu/tooltip `z-50` values are deliberately untouched: they live
 *     INSIDE this cluster's own stacking context (the MapOverlay root carries
 *     `z-overlay`), so they only order siblings locally and are not
 *     workspace-level positioned surfaces competing for a zone.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import type { UnifiedBaseStyle } from '@/types/spatial';
import { MapOverlay, MapOverlayZone } from '@/components/map/workspace/MapOverlayZone';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  ESCAPE_PRIORITY,
  useEscapeLayer,
} from '@/components/map/workspace/useWorkspaceEscapeDispatcher';
import {
  Compass,
  Ruler,
  Layers,
  Flame,
  Box,
  Eye,
  Sparkles,
  X,
  MapPin,
  Building,
  Check,
  Car,
  Clock
} from 'lucide-react';

export type MapBaseStyle = UnifiedBaseStyle;
/** @deprecated Use UnifiedBaseStyle — kept for compat */
export type MapBaseStyleLegacy = MapBaseStyle;
import type { HeatmapMode } from '@/types/spatial';
export type { HeatmapMode };

interface FloatingMapFABProps {
  is3D: boolean;
  onToggle3D: () => void;
  currentBaseMap: MapBaseStyle;
  onSelectBaseMap: (style: MapBaseStyle) => void;
  activeHeatmap: HeatmapMode;
  onToggleHeatmap: (mode: HeatmapMode) => void;
  isMeasuring: boolean;
  onToggleMeasure: () => void;
  onResetNorth: () => void;
  onJumpToLocation: (center: { lat: number; lng: number }, zoom?: number) => void;
  isHoverInspectActive: boolean;
  onToggleHoverInspect: () => void;
  isTrafficActive?: boolean;
  onToggleTraffic?: () => void;
  isTimeSeriesActive?: boolean;
  onToggleTimeSeries?: () => void;
  forceMinimize?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Placement identity for the overlay registry / QA probes. There is no
 * `floating-map-fab` row in OVERLAY_PLACEMENTS yet, so MapOverlay deliberately
 * degrades to an unstyled-but-tagged wrapper; the recommended placement is
 * bottom-right / UTILITY, alongside `map-control-stack`.
 */
const FLOATING_MAP_FAB_PLACEMENT_ID = 'floating-map-fab';

export const FloatingMapFAB: React.FC<FloatingMapFABProps> = ({
  is3D,
  onToggle3D,
  currentBaseMap,
  onSelectBaseMap,
  activeHeatmap,
  onToggleHeatmap,
  isMeasuring,
  onToggleMeasure,
  onResetNorth,
  onJumpToLocation,
  isHoverInspectActive,
  onToggleHoverInspect,
  isTrafficActive = false,
  onToggleTraffic,
  isTimeSeriesActive = false,
  onToggleTimeSeries,
  forceMinimize,
  className,
  style
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeSubMenu, setActiveSubMenu] = useState<'none' | 'layers' | 'heatmaps' | 'hotspots'>('none');
  const [wasOpenBeforeMinimize, setWasOpenBeforeMinimize] = useState(false);

  useEffect(() => {
    if (forceMinimize) {
      setWasOpenBeforeMinimize(isOpen);
      setIsOpen(false);
      setActiveSubMenu('none');
    } else if (wasOpenBeforeMinimize) {
      setIsOpen(true);
      setWasOpenBeforeMinimize(false);
    }
  }, [forceMinimize]);

  // Occupancy bus lifecycle: only the expanded cluster (plus its fly-out
  // submenus) claims canvas, so that is what is reported. Cleanup releases it.
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen(FLOATING_MAP_FAB_PLACEMENT_ID, isOpen);
    return () => setSurfaceOpen(FLOATING_MAP_FAB_PLACEMENT_ID, false);
  }, [isOpen, setSurfaceOpen]);

  // Escape goes through the single workspace dispatcher (mounted by AppLayout).
  // Same precedence as before: the open submenu collapses first, otherwise the
  // cluster closes; the layer is inactive while closed so it never steals the key.
  useEscapeLayer(
    FLOATING_MAP_FAB_PLACEMENT_ID,
    ESCAPE_PRIORITY.primaryTool,
    () => {
      if (activeSubMenu !== 'none') {
        setActiveSubMenu('none');
      } else {
        setIsOpen(false);
      }
    },
    isOpen
  );

  const HOTSPOTS = [
    { name: 'City Bowl & CBD', center: { lat: -33.9249, lng: 18.4241 }, zoom: 15 },
    { name: 'V&A Waterfront', center: { lat: -33.9036, lng: 18.4206 }, zoom: 16 },
    { name: 'Camps Bay Coast', center: { lat: -33.9511, lng: 18.3783 }, zoom: 15 },
    { name: 'Claremont Hub', center: { lat: -33.9806, lng: 18.4650 }, zoom: 15 },
    { name: 'Bellville Metro', center: { lat: -33.9000, lng: 18.6272 }, zoom: 14 },
    { name: 'Century City', center: { lat: -33.8920, lng: 18.5120 }, zoom: 15 }
  ];

  const toggleMenu = () => {
    const next = !isOpen;
    setIsOpen(next);
    setActiveSubMenu('none');
    if (next) {
      window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'fab-menu' } }));
    }
  };

  // Legacy HUD expansion-exclusion bus (retirement tracked in
  // docs/ui-ux/map-workspace-composition.md §Deferred): another surface taking
  // the canvas closes the fly-out, but never the cluster itself. Escape moved
  // out of this listener into the workspace dispatcher above.
  useEffect(() => {
    if (!isOpen) return;
    const handleExclusive = (e: any) => {
      if (e.detail?.source && e.detail.source !== 'fab-menu') {
        setActiveSubMenu('none');
      }
    };
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    return () => {
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    };
  }, [isOpen]);

  return (
    <MapOverlayZone zone="bottom-right">
      <MapOverlay
        id={FLOATING_MAP_FAB_PLACEMENT_ID}
        className={cn(
          'z-overlay relative flex h-auto w-auto flex-col items-end select-none transition-all duration-300',
          className
        )}
        style={style}
      >
      {/* Expanded Sub-Menus */}
      <AnimatePresence>
        {isOpen && activeSubMenu !== 'none' && (
          <motion.div
            initial={{ opacity: 0, x: 10, scale: 0.95 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 10, scale: 0.95 }}
            className="absolute right-full mr-3 bottom-0 w-64 p-3 rounded-2xl bg-surface-900/95 border border-surface-700/80 backdrop-blur-xl shadow-2xl text-white text-xs space-y-2 z-50"
          >
            {/* Base Layer Selection */}
            {activeSubMenu === 'layers' && (
              <div>
                <div className="font-semibold text-surface-300 mb-2 pb-1 border-b border-surface-800 flex items-center justify-between">
                  <span className="flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-primary-400" /> Base Layers</span>
                  <button onClick={() => setActiveSubMenu('none')} aria-label="Close submenu" className="text-surface-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"><X className="w-3.5 h-3.5" /></button>
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {[
                    { id: 'roadmap', label: 'Streets (Roadmap)', desc: 'Carto Voyager street vectors — canonical light basemap' },
                    { id: 'satellite', label: 'Satellite', desc: 'ArcGIS World Imagery (no labels)' },
                    { id: 'hybrid', label: 'Hybrid', desc: 'Satellite + Carto labels (canonical default)' },
                    { id: 'terrain', label: 'Terrain', desc: 'OpenTopoMap terrain + hillshade' },
                    { id: 'dark', label: 'Dark Intelligence', desc: 'Carto Dark — high-contrast GIS canvas' },
                    { id: 'streets', label: 'Urban Streets', desc: 'Municipal road vectors' },
                    { id: 'esri-dark', label: 'Esri Dark Gray', desc: 'Esri Dark Gray Canvas (legacy)' },
                    { id: 'esri-topo', label: 'Esri Topographic', desc: 'Esri Topo — contour lines & terrain (legacy)' },
                  ].map((mapItem) => (
                    <button
                      key={mapItem.id}
                      onClick={() => {
                        onSelectBaseMap(mapItem.id as MapBaseStyle);
                        setActiveSubMenu('none');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between transition-colors ${
                        currentBaseMap === mapItem.id
                          ? 'bg-primary-500/20 text-primary-300 border border-primary-500/40'
                          : 'hover:bg-surface-800 text-surface-300'
                      }`}
                    >
                      <div>
                        <div className="font-medium">{mapItem.label}</div>
                        <div className="text-[10px] text-surface-400 font-light">{mapItem.desc}</div>
                      </div>
                      {currentBaseMap === mapItem.id && <Check className="w-4 h-4 text-primary-400" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Heatmap Overlays */}
            {activeSubMenu === 'heatmaps' && (
              <div>
                <div className="font-semibold text-surface-300 mb-2 pb-1 border-b border-surface-800 flex items-center justify-between">
                  <span className="flex items-center gap-1.5"><Flame className="w-3.5 h-3.5 text-amber-400" /> Property Heatmaps</span>
                  <button onClick={() => setActiveSubMenu('none')} aria-label="Close submenu" className="text-surface-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"><X className="w-3.5 h-3.5" /></button>
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {[
                    { id: 'none', label: 'Heatmaps Disabled', desc: 'Standard parcel rendering' },
                    { id: 'valuation', label: 'Municipal Valuation', desc: 'CoCT property valuation density' },
                    { id: 'price_sqm', label: 'Price per m²', desc: 'Land unit rate intensity' },
                    { id: 'zoning_density', label: 'Zoning Density', desc: 'Bulk factor & FAR intensity' }
                  ].map((hm) => (
                    <button
                      key={hm.id}
                      onClick={() => {
                        onToggleHeatmap(hm.id as HeatmapMode);
                        setActiveSubMenu('none');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between transition-colors ${
                        activeHeatmap === hm.id
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'hover:bg-surface-800 text-surface-300'
                      }`}
                    >
                      <div>
                        <div className="font-medium">{hm.label}</div>
                        <div className="text-[10px] text-surface-400 font-light">{hm.desc}</div>
                      </div>
                      {activeHeatmap === hm.id && <Check className="w-4 h-4 text-amber-400" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Hotspots Quick FlyTo */}
            {activeSubMenu === 'hotspots' && (
              <div>
                <div className="font-semibold text-surface-300 mb-2 pb-1 border-b border-surface-800 flex items-center justify-between">
                  <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-rose-400" /> Cape Town Hotspots</span>
                  <button onClick={() => setActiveSubMenu('none')} aria-label="Close submenu" className="text-surface-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"><X className="w-3.5 h-3.5" /></button>
                </div>
                <div className="grid grid-cols-1 gap-1 max-h-48 overflow-y-auto">
                  {HOTSPOTS.map((hs, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        onJumpToLocation(hs.center, hs.zoom);
                        setActiveSubMenu('none');
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-surface-800 text-surface-300 flex items-center justify-between transition-colors"
                    >
                      <span className="font-medium">{hs.name}</span>
                      <Building className="w-3.5 h-3.5 text-surface-500" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Vertical Quick Tools Bar */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 15, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 15, scale: 0.9 }}
            className="mb-3 flex flex-col items-center gap-2 p-2 rounded-full bg-surface-900/90 border border-surface-700/80 backdrop-blur-xl shadow-2xl"
          >
            {/* 2D / 3D Smooth Animated Toggle */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={onToggle3D}
                title={is3D ? "Switch to 2D Plan View" : "Animate to 3D Perspective View"}
                aria-label={is3D ? "Switch to 2D Plan View" : "Animate to 3D Perspective View"}
                aria-describedby="tooltip-fab-3d"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all duration-300 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  is3D 
                    ? 'bg-rose-500 text-white shadow-[0_0_15px_rgba(225,29,72,0.5)]' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Box className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-3d" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                {is3D ? "2D Plan View" : "3D Perspective"}
              </span>
            </div>

            {/* Base Layer Switcher Button */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={() => setActiveSubMenu(activeSubMenu === 'layers' ? 'none' : 'layers')}
                title="Base Map Styles"
                aria-label="Base Map Styles"
                aria-describedby="tooltip-fab-basemap"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  activeSubMenu === 'layers' 
                    ? 'bg-primary-500 text-white shadow-[0_0_15px_rgba(14,152,217,0.5)] ring-2 ring-primary-300' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Layers className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-basemap" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                Base Layers
              </span>
            </div>

            {/* Heatmaps Toggle Button */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={() => setActiveSubMenu(activeSubMenu === 'heatmaps' ? 'none' : 'heatmaps')}
                title="Property Heatmaps"
                aria-label="Property Heatmaps"
                aria-describedby="tooltip-fab-heatmaps"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  activeHeatmap !== 'none' || activeSubMenu === 'heatmaps'
                    ? 'bg-amber-500 text-surface-950 shadow-[0_0_15px_rgba(245,158,11,0.5)]' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Flame className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-heatmaps" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                Heatmaps
              </span>
            </div>

            {/* Distance / Polygon Measure Tool */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={onToggleMeasure}
                title={isMeasuring ? "Disable Measuring Tool" : "Enable Distance & Area Measurement"}
                aria-label={isMeasuring ? "Disable Measuring Tool" : "Enable Distance & Area Measurement"}
                aria-describedby="tooltip-fab-measure"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  isMeasuring 
                    ? 'bg-primary-500 text-white shadow-[0_0_15px_rgba(14,152,217,0.5)] ring-2 ring-primary-300' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Ruler className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-measure" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                {isMeasuring ? "Stop Measuring" : "Measure Distance & Area"}
              </span>
            </div>

            {/* Time-Series Slider HUD Toggle */}
            {onToggleTimeSeries && (
              <div className="relative group flex items-center justify-center">
                <button
                  onClick={onToggleTimeSeries}
                  title={isTimeSeriesActive ? "Close Time-Series Slider Overlay" : "Open Spatial Time-Series Slider Overlay"}
                  aria-label={isTimeSeriesActive ? "Close Time-Series Slider Overlay" : "Open Spatial Time-Series Slider Overlay"}
                  aria-describedby="tooltip-fab-timeseries"
                  className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                    isTimeSeriesActive 
                      ? 'bg-cyan-400 text-surface-950 shadow-[0_0_15px_rgba(34,211,238,0.5)]' 
                      : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                  }`}
                >
                  <Clock className="w-5 h-5" />
                </button>
                <span id="tooltip-fab-timeseries" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                  {isTimeSeriesActive ? "Hide Timeline" : "Spatial Timeline"}
                </span>
              </div>
            )}

            {/* Google Maps Live Traffic Overlay Toggle */}
            {onToggleTraffic && (
              <div className="relative group flex items-center justify-center">
                <button
                  onClick={onToggleTraffic}
                  title={isTrafficActive ? "Disable Google Maps Live Traffic Overlay" : "Enable Google Maps Live Traffic Overlay"}
                  aria-label={isTrafficActive ? "Disable Google Maps Live Traffic Overlay" : "Enable Google Maps Live Traffic Overlay"}
                  aria-describedby="tooltip-fab-traffic"
                  className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                    isTrafficActive 
                      ? 'bg-emerald-500 text-surface-950 shadow-[0_0_15px_rgba(16,185,129,0.5)]' 
                      : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                  }`}
                >
                  <Car className="w-5 h-5" />
                </button>
                <span id="tooltip-fab-traffic" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                  {isTrafficActive ? "Hide Live Traffic" : "Show Live Traffic"}
                </span>
              </div>
            )}

            {/* Hover Parcel Tooltip Inspector Toggle */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={onToggleHoverInspect}
                title={isHoverInspectActive ? "Disable Parcel Hover Tooltips" : "Enable Parcel Hover Tooltips"}
                aria-label={isHoverInspectActive ? "Disable Parcel Hover Tooltips" : "Enable Parcel Hover Tooltips"}
                aria-describedby="tooltip-fab-hover"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  isHoverInspectActive 
                    ? 'bg-primary-500 text-white shadow-[0_0_15px_rgba(99,102,241,0.5)]' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Eye className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-hover" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                {isHoverInspectActive ? "Disable Hover Inspector" : "Enable Hover Inspector"}
              </span>
            </div>

            {/* Cape Town Hotspots Jump */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={() => setActiveSubMenu(activeSubMenu === 'hotspots' ? 'none' : 'hotspots')}
                title="Cape Town Core Precinct Hotspots"
                aria-label="Cape Town Core Precinct Hotspots"
                aria-describedby="tooltip-fab-hotspots"
                className={`min-h-[44px] min-w-[44px] p-3 rounded-full transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                  activeSubMenu === 'hotspots'
                    ? 'bg-rose-500 text-white shadow-[0_0_15px_rgba(244,63,94,0.5)]'
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <MapPin className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-hotspots" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                Hotspots
              </span>
            </div>

            {/* Reset North / Compass */}
            <div className="relative group flex items-center justify-center">
              <button
                onClick={onResetNorth}
                title="Reset View to North"
                aria-label="Reset View to North"
                aria-describedby="tooltip-fab-north"
                className="min-h-[44px] min-w-[44px] p-3 rounded-full bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <Compass className="w-5 h-5" />
              </button>
              <span id="tooltip-fab-north" role="tooltip" className="absolute right-full mr-3 px-2 py-1 bg-surface-900 text-white text-[10px] font-mono tracking-widest uppercase rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-events-none transition-all duration-200 whitespace-nowrap z-50 shadow-xl border border-surface-700/50 backdrop-blur-sm">
                Reset North
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Primary Trigger FAB Button */}
      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={toggleMenu}
        className={`w-14 h-14 rounded-full flex items-center justify-center shadow-2xl transition-all duration-300 border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
          isOpen
            ? 'bg-rose-600 border-rose-400 text-white shadow-[0_0_25px_rgba(225,29,72,0.6)]'
            : 'bg-gradient-to-r from-sky-600 via-cyan-600 to-teal-600 border-cyan-400/50 text-white shadow-[0_0_25px_rgba(2,132,199,0.6)]'
        }`}
        aria-label="Toggle Geospatial FAB Menu"
        aria-expanded={isOpen}
        aria-controls="fab-submenu"
        aria-describedby="tooltip-fab-main"
      >
        <AnimatePresence mode="wait">
          {isOpen ? (
            <motion.div
              key="close"
              initial={{ rotate: -90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
            >
              <X className="w-7 h-7" />
            </motion.div>
          ) : (
            <motion.div
              key="sparkles"
              initial={{ rotate: 90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
              className="relative flex items-center justify-center"
            >
              <Sparkles className="w-7 h-7" />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.button>
      <span id="tooltip-fab-main" role="tooltip" className="sr-only">Toggle Geospatial Controls Menu</span>
      </MapOverlay>
    </MapOverlayZone>
  );
};
