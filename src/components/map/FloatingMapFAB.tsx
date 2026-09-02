/**
 * ============================================================
 * FILE: src/components/map/FloatingMapFAB.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 *   Map chrome shortcut layer for frequently used view modes.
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
 *
 * DATA FLOW:
 *   Input:
 *     Current base style / heatmap mode.
 *   Output:
 *     View mode change events to map state.
 *
 * CHANGE NOTES:
 *   - Expand/collapse is animation-driven; keep actions idempotent.
 *   - Supports className and style props for responsive dynamic docking without collision.
 *   - Positioned absolute within map canvas container.
 *
 * AI AGENT NOTES:
 *   - Keep the FAB above map overlays in z-order.
 * ============================================================
 */
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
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

export type MapBaseStyle = 'dark' | 'satellite' | 'streets' | 'topo' | 'light' | 'esri-dark' | 'esri-imagery' | 'esri-topo';
export type HeatmapMode = 'none' | 'valuation' | 'price_sqm' | 'zoning_density';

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

  React.useEffect(() => {
    if (forceMinimize) {
      setWasOpenBeforeMinimize(isOpen);
      setIsOpen(false);
      setActiveSubMenu('none');
    } else if (wasOpenBeforeMinimize) {
      setIsOpen(true);
      setWasOpenBeforeMinimize(false);
    }
  }, [forceMinimize]);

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

  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeSubMenu !== 'none') {
          setActiveSubMenu('none');
        } else {
          setIsOpen(false);
        }
      }
    };
    const handleExclusive = (e: any) => {
      if (e.detail?.source && e.detail.source !== 'fab-menu') {
        setActiveSubMenu('none');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    };
  }, [isOpen, activeSubMenu]);

  return (
    <div 
      style={style}
      className={cn(
        "z-40 flex flex-col items-end pointer-events-auto select-none transition-all duration-300 w-auto h-auto relative",
        className ? className : "absolute bottom-6 right-4"
      )}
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
                  <span className="flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-cyan-400" /> Base Layers</span>
                  <button onClick={() => setActiveSubMenu('none')} className="text-surface-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {[
                    { id: 'dark', label: 'Dark Intelligence', desc: 'High-contrast GIS canvas' },
                    { id: 'satellite', label: 'Satellite Hybrid', desc: 'High-res aerial imagery' },
                    { id: 'esri-dark', label: 'Esri Dark Gray', desc: 'Official Esri Cartographic Canvas' },
                    { id: 'esri-imagery', label: 'Esri World Imagery', desc: 'High-res satellite fallback' },
                    { id: 'esri-topo', label: 'Esri Topographic', desc: 'Contour lines & terrain' },
                    { id: 'streets', label: 'Urban Streets', desc: 'Municipal road vectors' },
                    { id: 'topo', label: 'Topographic', desc: 'Contour lines & terrain' }
                  ].map((mapItem) => (
                    <button
                      key={mapItem.id}
                      onClick={() => {
                        onSelectBaseMap(mapItem.id as MapBaseStyle);
                        setActiveSubMenu('none');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between transition-colors ${
                        currentBaseMap === mapItem.id
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                          : 'hover:bg-surface-800 text-surface-300'
                      }`}
                    >
                      <div>
                        <div className="font-medium">{mapItem.label}</div>
                        <div className="text-[10px] text-surface-400 font-light">{mapItem.desc}</div>
                      </div>
                      {currentBaseMap === mapItem.id && <Check className="w-4 h-4 text-cyan-400" />}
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
                  <button onClick={() => setActiveSubMenu('none')} className="text-surface-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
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
                  <button onClick={() => setActiveSubMenu('none')} className="text-surface-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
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
            <button
              onClick={onToggle3D}
              title={is3D ? "Switch to 2D Plan View" : "Animate to 3D Perspective View"}
              className={`p-3 rounded-full transition-all duration-300 flex items-center justify-center ${
                is3D 
                  ? 'bg-rose-500 text-white shadow-[0_0_15px_rgba(225,29,72,0.5)]' 
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <Box className="w-5 h-5" />
            </button>

            {/* Base Layer Switcher Button */}
            <button
              onClick={() => setActiveSubMenu(activeSubMenu === 'layers' ? 'none' : 'layers')}
              title="Base Map Styles"
              className={`p-3 rounded-full transition-all flex items-center justify-center ${
                activeSubMenu === 'layers' 
                  ? 'bg-cyan-500 text-surface-950 shadow-[0_0_15px_rgba(34,211,238,0.5)]' 
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <Layers className="w-5 h-5" />
            </button>

            {/* Heatmaps Toggle Button */}
            <button
              onClick={() => setActiveSubMenu(activeSubMenu === 'heatmaps' ? 'none' : 'heatmaps')}
              title="Property Heatmaps"
              className={`p-3 rounded-full transition-all flex items-center justify-center ${
                activeHeatmap !== 'none' || activeSubMenu === 'heatmaps'
                  ? 'bg-amber-500 text-surface-950 shadow-[0_0_15px_rgba(245,158,11,0.5)]' 
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <Flame className="w-5 h-5" />
            </button>

            {/* Distance / Polygon Measure Tool */}
            <button
              onClick={onToggleMeasure}
              title={isMeasuring ? "Disable Measuring Tool" : "Enable Distance & Area Measurement"}
              className={`p-3 rounded-full transition-all flex items-center justify-center ${
                isMeasuring 
                  ? 'bg-emerald-500 text-surface-950 shadow-[0_0_15px_rgba(16,185,129,0.5)]' 
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <Ruler className="w-5 h-5" />
            </button>

            {/* Time-Series Slider HUD Toggle */}
            {onToggleTimeSeries && (
              <button
                onClick={onToggleTimeSeries}
                title={isTimeSeriesActive ? "Close Time-Series Slider Overlay" : "Open Spatial Time-Series Slider Overlay"}
                className={`p-3 rounded-full transition-all flex items-center justify-center ${
                  isTimeSeriesActive 
                    ? 'bg-cyan-400 text-surface-950 shadow-[0_0_15px_rgba(34,211,238,0.5)]' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Clock className="w-5 h-5" />
              </button>
            )}

            {/* Google Maps Live Traffic Overlay Toggle */}
            {onToggleTraffic && (
              <button
                onClick={onToggleTraffic}
                title={isTrafficActive ? "Disable Google Maps Live Traffic Overlay" : "Enable Google Maps Live Traffic Overlay"}
                className={`p-3 rounded-full transition-all flex items-center justify-center ${
                  isTrafficActive 
                    ? 'bg-emerald-500 text-surface-950 shadow-[0_0_15px_rgba(16,185,129,0.5)]' 
                    : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
                }`}
              >
                <Car className="w-5 h-5" />
              </button>
            )}

            {/* Hover Parcel Tooltip Inspector Toggle */}
            <button
              onClick={onToggleHoverInspect}
              title={isHoverInspectActive ? "Disable Parcel Hover Tooltips" : "Enable Parcel Hover Tooltips"}
              className={`p-3 rounded-full transition-all flex items-center justify-center ${
                isHoverInspectActive 
                  ? 'bg-primary-500 text-white shadow-[0_0_15px_rgba(99,102,241,0.5)]' 
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <Eye className="w-5 h-5" />
            </button>

            {/* Cape Town Hotspots Jump */}
            <button
              onClick={() => setActiveSubMenu(activeSubMenu === 'hotspots' ? 'none' : 'hotspots')}
              title="Cape Town Core Precinct Hotspots"
              className={`p-3 rounded-full transition-all flex items-center justify-center ${
                activeSubMenu === 'hotspots'
                  ? 'bg-rose-500 text-white shadow-[0_0_15px_rgba(244,63,94,0.5)]'
                  : 'bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white'
              }`}
            >
              <MapPin className="w-5 h-5" />
            </button>

            {/* Reset North / Compass */}
            <button
              onClick={onResetNorth}
              title="Reset View to North"
              className="p-3 rounded-full bg-surface-800 text-surface-300 hover:bg-surface-700 hover:text-white transition-all flex items-center justify-center"
            >
              <Compass className="w-5 h-5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Primary Trigger FAB Button */}
      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={toggleMenu}
        className={`w-14 h-14 rounded-full flex items-center justify-center shadow-2xl transition-all duration-300 border ${
          isOpen
            ? 'bg-rose-600 border-rose-400 text-white shadow-[0_0_25px_rgba(225,29,72,0.6)]'
            : 'bg-gradient-to-r from-sky-600 via-cyan-600 to-teal-600 border-cyan-400/50 text-white shadow-[0_0_25px_rgba(2,132,199,0.6)]'
        }`}
        aria-label="Toggle Geospatial FAB Menu"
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
              exit={{ rotate: -90, opacity: 0 }}
              className="relative flex items-center justify-center"
            >
              <Sparkles className="w-7 h-7" />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.button>
    </div>
  );
};
