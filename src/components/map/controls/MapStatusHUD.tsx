/**
 * ============================================================
 * FILE: src/components/map/controls/MapStatusHUD.tsx
 * PURPOSE:
 *   Bottom-left status strip for CapeWise GIS canvas.
 *   Provides spatial CRS telemetry (EPSG:4326), live coordinates,
 *   zoom level, compact legend expander, and attribution link in an
 *   unobtrusive glassmorphic HUD bar.
 *
 * RESPONSIBILITIES:
 *   - Display statutory spatial reference system information (EPSG:4326)
 *   - Render current center/cursor coordinates formatted to 5 decimal places
 *   - Display current camera zoom level
 *   - Provide toggleable compact legend for active layers
 *   - Display copyright and data attribution
 *
 * ARCHITECTURE ROLE:
 *   Subordinate spatial telemetry bar placed in the workspace's bottom-left
 *   STATUS band of the map canvas. It composes through the map-workspace
 *   overlay system (MapOverlay + the published --map-safe-* contract) instead
 *   of measuring or offsetting itself, so it can never cover parcels, the
 *   MapLibre scale control, or the bottom-left utility column.
 *
 * KEY ELEMENTS:
 *   - MapStatusHUD (exported functional component)
 *   - MapStatusHUDProps (interface contract)
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Globe, Info, ChevronUp, ChevronDown)
 *   - @/lib/utils (cn)
 *   - motion/react (AnimatePresence, motion)
 *   - @/components/map/workspace/MapOverlayZone (MapOverlay) for placement,
 *     yield-on-major-overlay, and the data-overlay-id QA tag
 *   - @/store/overlayRegistryStore (useOverlayRegistry) for surface lifecycle
 *
 * DATA FLOW:
 *   Input:
 *     latitude, longitude, zoom, activeLayers via props.
 *   Output:
 *     Rendered telemetry bar with expandable layer legend popover; reports
 *     'map-status-hud' open/closed to the overlay registry while the legend is
 *     expanded.
 *
 * CHANGE NOTES:
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3).
 *   - 2026-10-02 (workspace composition): replaced the raw
 *     `absolute bottom-4 left-4 z-20` offsets with the declared
 *     `map-status-hud` placement. Position now derives from
 *     --map-safe-bottom / --map-safe-left (so it clears the 32px viewport
 *     status rail instead of sitting under it) and stacking uses the semantic
 *     `z-hud` level. The legend expansion is reported to the overlay registry
 *     as surface lifecycle.
 *
 * AI AGENT NOTES:
 *   - Always label CRS as EPSG:4326 (statutory DB boundary)
 *   - Design system tokens only (surface-*, primary-*, state-*)
 *   - Minimum text size 11px (text-meta) for WCAG readability
 *   - This surface deliberately does NOT render its own MapOverlayZone: the
 *     bottom-left column already exists in MapPage (map-legend /
 *     layer-attribution / recent-activity) and a second column anchored to the
 *     same corner would collide with it. Move this element inside that existing
 *     zone to drop the inline inset entirely.
 *   - No private Escape listener here: the mini-legend is a plain toggle. If
 *     dismiss-by-Escape is ever wanted, register
 *     useEscapeLayer('map-status-hud', ESCAPE_PRIORITY.utility, …) — never add
 *     another window keydown listener (AppLayout owns the one dispatcher).
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { Globe, Info, ChevronUp, ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { MapOverlay } from '@/components/map/workspace/MapOverlayZone';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

export interface MapStatusHUDProps {
  /** Current latitude */
  latitude: number;
  /** Current longitude */
  longitude: number;
  /** Current map zoom */
  zoom: number;
  /** List of active layer IDs */
  activeLayers?: string[];
  /** Attribution click handler */
  onOpenAttribution?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Placement id declared in workspaceGeometry's OVERLAY_PLACEMENTS
 * (category STATUS, zone bottom-left, mobileMode hide). MapOverlay reads the
 * same record for stacking/yield/mobile semantics, so this component never
 * restates a pixel offset.
 */
const MAP_STATUS_HUD_PLACEMENT_ID = 'map-status-hud';

export const MapStatusHUD: React.FC<MapStatusHUDProps> = ({
  latitude,
  longitude,
  zoom,
  activeLayers = [],
  onOpenAttribution,
  className,
  style,
}) => {
  const [legendOpen, setLegendOpen] = useState(false);

  // Lifecycle: an expanded mini-legend claims extra canvas height, so it is
  // reported to the occupancy bus the same way every other surface reports
  // itself (mirrors OmniSearchPalette). Cleanup always releases the slot.
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen(MAP_STATUS_HUD_PLACEMENT_ID, legendOpen);
    return () => setSurfaceOpen(MAP_STATUS_HUD_PLACEMENT_ID, false);
  }, [legendOpen, setSurfaceOpen]);

  return (
    <MapOverlay
      id={MAP_STATUS_HUD_PLACEMENT_ID}
      className={cn('absolute z-hud flex flex-col items-start gap-1.5 select-none', className)}
      style={{
        bottom: 'var(--map-safe-bottom)',
        left: 'var(--map-safe-left)',
        ...style,
      }}
    >
      {/* Expandable Mini Legend */}
      <AnimatePresence>
        {legendOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="rounded-xl border border-surface-200/90 bg-surface-50/95 p-3 shadow-elevation-2 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900/95 max-w-xs"
          >
            <span className="text-[11px] font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wide block mb-2 font-display">
              Active Layer Symbology
            </span>
            <div className="space-y-1.5 text-meta">
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-surface-400 bg-surface-200/40 dark:bg-surface-800/40" />
                <span className="text-surface-700 dark:text-surface-300">CoCT Land Cadastre</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-primary-500 bg-primary-500/20" />
                <span className="text-surface-700 dark:text-surface-300">Selected Parcel</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-purple-500 bg-purple-500/20" />
                <span className="text-surface-700 dark:text-surface-300">Parametric Turf Buffer (64-step)</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-amber-500 bg-amber-500/20" />
                <span className="text-surface-700 dark:text-surface-300">Hover Parcel Inspection</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Telemetry Strip */}
      <div className="flex items-center gap-2 rounded-xl border border-surface-200/80 bg-surface-50/90 px-3 py-1.5 shadow-elevation-1 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900/90 text-meta font-mono text-surface-600 dark:text-surface-400">
        <div className="flex items-center gap-1.5" title="Spatial Reference System">
          <Globe className="w-3.5 h-3.5 text-primary-500" />
          <span className="font-bold text-surface-800 dark:text-surface-200">EPSG:4326</span>
        </div>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        <span title="Latitude, Longitude">
          {latitude.toFixed(4)}°, {longitude.toFixed(4)}°
        </span>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        <span title="Camera Zoom Level">Z {zoom.toFixed(1)}</span>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        {/* Legend Button */}
        <button
          type="button"
          onClick={() => setLegendOpen(!legendOpen)}
          className="flex items-center gap-1 text-surface-700 hover:text-primary-600 dark:text-surface-300 dark:hover:text-primary-400 cursor-pointer font-sans font-medium transition-colors"
          title="Toggle active layer legend"
        >
          <span>Legend</span>
          {legendOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
        </button>

        {onOpenAttribution && (
          <>
            <span className="text-surface-300 dark:text-surface-700">|</span>
            <button
              type="button"
              onClick={onOpenAttribution}
              className="text-surface-500 hover:text-primary-600 cursor-pointer transition-colors"
              title="Data Attribution & Sources"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </MapOverlay>
  );
};
