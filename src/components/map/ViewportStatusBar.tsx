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
 *
 * AI AGENT NOTES:
 *   - Keep coordinate formatting consistent (fixed decimal places).
 *   - Don't add state here; the parent owns live camera values.
 * ============================================================
 */
import React, { useState } from 'react';
import { cn } from '@/lib/utils';
import { Crosshair, Navigation, Copy, Check } from 'lucide-react';

interface ViewportStatusBarProps {
  className?: string;
  zoom?: number;
  lat?: number;
  lng?: number;
}

export const ViewportStatusBar: React.FC<ViewportStatusBarProps> = ({ 
  className,
  zoom = 11.0,
  lat = -33.9249,
  lng = 18.4241
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyCoordinates = () => {
    const coordsString = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(coordsString);
    }
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  return (
    <div className={cn("h-8 bg-surface-950 border-t border-surface-800 flex items-center px-4 justify-between text-[11px] font-medium text-surface-300 font-mono tracking-tight shrink-0 z-20", className)}>
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1.5" title="Current Zoom Level">
          <Navigation className="h-3 w-3 text-surface-400" />
          z{zoom.toFixed(1)}
        </span>
        <button
          type="button"
          onClick={handleCopyCoordinates}
          aria-label={copied ? "Coordinates copied to clipboard" : `Copy center coordinates ${lat.toFixed(4)}, ${lng.toFixed(4)}`}
          title={copied ? "Copied to clipboard!" : "Click to copy EPSG:4326 center coordinates"}
          className="flex items-center gap-1.5 px-1.5 py-0.5 -mx-1.5 rounded hover:bg-surface-800 text-surface-300 hover:text-white transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400 shrink-0" />
              <span className="text-emerald-400 font-bold">Copied!</span>
            </>
          ) : (
            <>
              <Crosshair className="h-3 w-3 text-surface-400 shrink-0 group-hover:text-primary-400 transition-colors" />
              <span>{lat.toFixed(4)}, {lng.toFixed(4)}</span>
              <Copy className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100 transition-opacity text-surface-400 shrink-0 ml-0.5" />
            </>
          )}
        </button>
      </div>
      
      <div className="flex items-center gap-4 text-surface-400">
        <span className="hidden sm:inline-block border-l border-surface-800 pl-4">EPSG:4326 (WGS84)</span>
        <span className="border-l border-surface-800 pl-4 font-sans text-[10px] uppercase font-bold text-surface-500">Cape Town Urban Property Intelligence</span>
      </div>
    </div>
  );
};
