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
import React from 'react';
import { cn } from '@/lib/utils';
import { Crosshair, Navigation, RotateCcw } from 'lucide-react';

interface ViewportStatusBarProps {
  className?: string;
  zoom?: number;
  lat?: number;
  lng?: number;
  onResetLayout?: () => void;
}

export const ViewportStatusBar: React.FC<ViewportStatusBarProps> = ({ 
  className,
  zoom = 11.0,
  lat = -33.9249,
  lng = 18.4241,
  onResetLayout
}) => {
  return (
    <div className={cn("h-8 bg-surface-950 border-t border-surface-800 flex items-center px-4 justify-between text-[11px] font-medium text-surface-300 font-mono tabular-nums tracking-tight shrink-0 z-hud", className)}>
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1.5" title="Current Zoom Level">
          <Navigation className="h-3 w-3 text-surface-400" />
          z{zoom.toFixed(1)}
        </span>
        <span className="flex items-center gap-1.5" title="Center Coordinates">
          <Crosshair className="h-3 w-3 text-surface-400" />
          {lat.toFixed(4)}, {lng.toFixed(4)}
        </span>
      </div>
      
      <div className="flex items-center gap-4 text-surface-400">
        {onResetLayout && (
          <button
            type="button"
            onClick={onResetLayout}
            className="flex items-center gap-1.5 transition-colors cursor-pointer text-[10px] font-sans uppercase font-bold text-surface-400 hover:text-primary-400 px-2 py-0.5 rounded border border-surface-800 hover:border-surface-700 bg-surface-900/60"
            title="Reset workspace panels to default layout"
            aria-label="Reset Map Layout"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            <span>Reset Layout</span>
          </button>
        )}
        <span className="hidden sm:inline-block border-l border-surface-800 pl-4">EPSG:4326 (WGS84)</span>
        <span className="border-l border-surface-800 pl-4 font-sans text-[10px] uppercase font-bold text-surface-500">Cape Town Urban Property Intelligence</span>
      </div>
    </div>
  );
};
