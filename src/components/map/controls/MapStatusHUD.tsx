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
 *   Subordinate spatial telemetry bar mounted bottom-left of the map canvas
 *   inside MapPage. Ensures full spatial transparency without obstructing
 *   parcels.
 *
 * KEY ELEMENTS:
 *   - MapStatusHUD (exported functional component)
 *   - MapStatusHUDProps (interface contract)
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Globe, Info, ChevronUp, ChevronDown)
 *   - @/lib/utils (cn)
 *   - motion/react (AnimatePresence, motion)
 *
 * DATA FLOW:
 *   Input:
 *     latitude, longitude, zoom, activeLayers via props.
 *   Output:
 *     Rendered telemetry bar with expandable layer legend popover.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8): mini-legend title moved to sentence case, normal
 *     tracking and 11px, matching the rest of the label family (L11).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets), strict z-[var(--z-status,10)], and font-mono tabular-nums coordinates (5 decimals).
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Decision 1, Phase 3).
 *   - 2026-10-03 (Workspace Composition Remediation): Attached data-overlay-id="map-status-hud" for deterministic bottom-left telemetry docking.
 *
 * AI AGENT NOTES:
 *   - Always label CRS as EPSG:4326 (statutory DB boundary)
 *   - Design system tokens only (surface-*, primary-*, state-*)
 *   - Minimum text size 11px (text-meta) for WCAG readability
 * ============================================================
 */

import React, { useState } from 'react';
import { Globe, Info, ChevronUp, ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';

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

  return (
    <div
      style={style}
      data-overlay-id="map-status-hud"
      className={cn(
        'absolute bottom-4 left-4 z-[var(--z-status,10)] flex flex-col items-start gap-1.5 pointer-events-auto select-none',
        className
      )}
    >
      {/* Expandable Mini Legend */}
      <AnimatePresence>
        {legendOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/85 dark:bg-surface-900/85 p-3 shadow-xl backdrop-blur-md max-w-xs"
          >
            <span className="text-[11px] font-bold tracking-normal text-surface-500 block mb-2 font-display">
              Active layer symbology
            </span>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-surface-400 bg-surface-200/40 dark:bg-surface-800/40" />
                <span className="text-surface-700 dark:text-surface-300">CoCT Land Cadastre</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-primary-500 bg-primary-500/20" />
                <span className="text-surface-700 dark:text-surface-300">Selected Parcel</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-primary-600 bg-primary-600/20" />
                <span className="text-surface-700 dark:text-surface-300">
                  Parametric Turf Buffer (64-step)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded border border-state-warning bg-state-warning/20" />
                <span className="text-surface-700 dark:text-surface-300">
                  Hover Parcel Inspection
                </span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Telemetry Strip */}
      <div className="flex items-center gap-2 rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/85 dark:bg-surface-900/85 px-3 py-1.5 shadow-xl backdrop-blur-md text-xs font-mono tabular-nums text-surface-600 dark:text-surface-400">
        <div className="flex items-center gap-1.5" title="Spatial Reference System">
          <Globe className="w-3.5 h-3.5 text-primary-500" />
          <span
            className="font-bold text-surface-900 dark:text-surface-100"
            title="WGS84 Geographic Coordinate System"
          >
            EPSG:4326
          </span>
        </div>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        <span title="Latitude, Longitude" className="tabular-nums font-mono">
          {latitude.toFixed(5)}°, {longitude.toFixed(5)}°
        </span>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        <span title="Camera Zoom Level" className="tabular-nums font-mono">
          Z {zoom.toFixed(1)}
        </span>

        <span className="text-surface-300 dark:text-surface-700">|</span>

        {/* Legend Button */}
        <button
          type="button"
          onClick={() => setLegendOpen(!legendOpen)}
          className="min-h-[44px] px-2 inline-flex items-center gap-1 text-surface-700 hover:text-primary-600 dark:text-surface-300 dark:hover:text-primary-400 cursor-pointer font-sans font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-lg"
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
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-surface-500 hover:text-primary-600 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-lg"
              title="Data Attribution & Sources"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
