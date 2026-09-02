/**
 * ============================================================
 * FILE: src/components/map/ViewportStatusBar.tsx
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
 *
 * AI AGENT NOTES:
 *   - Keep coordinate formatting consistent (fixed decimal places).
 *   - Don't add state here; the parent owns live camera values.
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { Crosshair, Navigation } from 'lucide-react';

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
  return (
    <div className={cn("h-8 bg-[#0A0A0F] border-t border-surface-800 flex items-center px-4 justify-between text-[11px] font-medium text-surface-300 font-mono tracking-tight shrink-0 z-20", className)}>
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
        <span className="hidden sm:inline-block border-l border-surface-800 pl-4">EPSG:4326 (WGS84)</span>
        <span className="border-l border-surface-800 pl-4 font-sans text-[10px] uppercase font-bold text-surface-500">Cape Town Urban Property Intelligence</span>
      </div>
    </div>
  );
};
