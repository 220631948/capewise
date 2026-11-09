/**
 * ============================================================
 * FILE: src/components/map/ViewportStatusBar.tsx
 * PURPOSE:
 *   Thin, presentational status bar rendered beneath the map viewport.
 *   Displays the current zoom level and center coordinates, labels the
 *   coordinate system as EPSG:4326 (WGS84), and shows the CapeWise
 *   product identity.
 *
 * RESPONSIBILITIES:
 *   - Render z{zoom.toFixed(1)} and {lat.toFixed(4)}, {lng.toFixed(4)}
 *   - Provide click-to-copy button for EPSG:4326 center coordinates with visual feedback
 *   - Declare the EPSG:4326 (WGS84) interchange boundary on the right
 *   - Provide default Cape Town CBD camera values when no props arrive
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the map page as a fixed-height footer strip below the
 *   map. Receives the live camera from the parent map controller; it
 *   never fetches or writes data.
 *
 * KEY ELEMENTS:
 *   - ViewportStatusBar (exported React.FC<ViewportStatusBarProps>)
 *   - ViewportStatusBarProps { className?, zoom?, lat?, lng? }
 *
 * DEPENDENCIES:
 *   - @/lib/utils (cn)
 *   - lucide-react (Crosshair, Navigation)
 *
 * DATA FLOW:
 *   Input:
 *     zoom/lat/lng props (defaults: 11.0, -33.9249, 18.4241).
 *   Output:
 *     formatted display strings only.
 *
 * CHANGE NOTES:
 *   - Defaults are hard-coded Cape Town CBD coordinates.
 *   - Coordinate display follows the EPSG:4326 WGS84 invariant (AGENTS.md).
 *   - 2026-09-04: status bar uses bg-surface-950 token (was raw hex, broke dark flip).
 *   - 2026-10-02 (Palette): Added click-to-copy button for map center coordinates with
 *     temporary visual feedback ("Copied!" with checkmark) and WCAG focus-ring styling.
 *   - 2026-10-03: WCAG 2.2 AA color contrast hardening: updated product label to text-surface-300.
 *   - 2026-10-28: Harmonized with CapeWise semantic token inversion (AGENTS.md §7); replaced
 *     bg-surface-950 with bg-surface-100 / border-surface-200 and updated text tokens to
 *     text-surface-700 / text-surface-600. Resolves 3.07:1 WCAG contrast failure on EPSG badge.
 *
 * AI AGENT NOTES:
 *   - Keep coordinate formatting consistent (fixed decimal places).
 *   - Don't add state here; the parent owns live camera values.
 * ============================================================
 */
import React, { useState, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { Crosshair, Navigation, Check, Copy } from 'lucide-react';

interface ViewportStatusBarProps {
  className?: string;
  zoom?: number;
  lat?: number;
  lng?: number;
  onResetView?: () => void;
  onResetView?: () => void;
}

export const ViewportStatusBar: React.FC<ViewportStatusBarProps> = ({ 
  className,
  zoom = 11.0,
  lat = -33.9249,
  lng = 18.4241,
  onResetView
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyCoordinates = useCallback(() => {
    const coordString = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    navigator.clipboard.writeText(coordString).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      // Fallback if clipboard API is restricted
    });
  }, [lat, lng]);

  return (
    <div className={cn("h-8 bg-surface-100 border-t border-surface-200 flex items-center px-4 justify-between text-[11px] font-medium text-surface-700 font-mono tracking-tight shrink-0 z-[var(--z-controls,20)]", className)}>
      <div className="flex items-center gap-3 sm:gap-4">
        <span className="flex items-center gap-1.5" title="Current Zoom Level">
          <Navigation className="h-3 w-3 text-surface-600 shrink-0" />
          z{zoom.toFixed(1)}
        </span>
        <button
          type="button"
          onClick={handleCopyCoordinates}
          aria-label={copied ? "Coordinates copied to clipboard" : `Copy center coordinates ${lat.toFixed(4)}, ${lng.toFixed(4)} to clipboard`}
          title={copied ? "Copied to clipboard!" : "Click to copy EPSG:4326 coordinates"}
          className="flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-surface-200 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring group"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Copied!</span>
            </>
          ) : (
            <>
              <Crosshair className="h-3 w-3 text-surface-600 shrink-0 group-hover:text-surface-900 transition-colors" />
              <span>{lat.toFixed(4)}, {lng.toFixed(4)}</span>
              <Copy className="h-2.5 w-2.5 text-surface-600 opacity-60 group-hover:opacity-100 shrink-0 transition-opacity" />
            </>
          )}
        </button>
      </div>
      
      <div className="flex items-center gap-4 text-surface-600">
        <span className="hidden sm:inline-block border-l border-surface-200 pl-4">EPSG:4326 (WGS84)</span>
        <span className="hidden md:inline-block border-l border-surface-200 pl-4 font-sans text-[10px] uppercase font-bold text-surface-700">Cape Town Urban Property Intelligence</span>
        {onResetView && (
          <button
            type="button"
            onClick={onResetView}
            aria-label="Reset map view to default Cape Town center"
            title="Reset Map View"
            className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-surface-200 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring group"
          >
            <Navigation className="h-3 w-3 text-surface-600 group-hover:text-surface-900 transition-colors" />
            <span className="text-[10px] font-medium">Reset View</span>
          </button>
        )}
      </div>
    </div>
  );
};
