/**
 * ============================================================
 * FILE: src/components/env/ElevationPanel.tsx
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
 * FILE: src/components/env/ElevationPanel.tsx
 * PURPOSE:
 *   Fetches and displays the terrain elevation (metres) for a given map
 *   center coordinate by posting to the /api/maps/elevation endpoint
 *   (Google Maps elevation proxy).
 *
 * RESPONSIBILITIES:
 *   - POST the center {lat, lng} to /api/maps/elevation and parse the response.
 *   - Render loading skeleton, error card, or the elevation value.
 *   - Guard against invalid center coordinates.
 *
 * ARCHITECTURE ROLE:
 *   Environment context widget shown in property/map info panels.
 *
 * KEY ELEMENTS:
 *   - ElevationPanel (exported React.FC) accepting center: {lat, lng}.
 *
 * DEPENDENCIES:
 *   - @/components/ui (Card); lucide-react (Mountain, AlertCircle).
 *   - Backend proxy endpoint /api/maps/elevation.
 *
 * DATA FLOW:
 *   Input:
 *     center coordinate prop.
 *   Output:
 *     GET/POST request to the elevation proxy; rendered elevation UI.
 *
 * CHANGE NOTES:
 *   - Re-fetches whenever the center prop identity changes.
 *   - Returns null when no elevation data is available.
 *
 * AI AGENT NOTES:
 *   - Response data is loosely typed as any; expects results[0].elevation.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Mountain, AlertCircle } from 'lucide-react';

interface ElevationPanelProps {
  center: { lat: number; lng: number };
}

export const ElevationPanel: React.FC<ElevationPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!center || typeof center.lat !== 'number' || typeof center.lng !== 'number' || isNaN(center.lat) || isNaN(center.lng)) return;
    
    const fetchElevation = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/maps/elevation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(center)
        });
        
        const text = await res.text();
        let json: any = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          // Keep null
        }

        if (!res.ok) {
           throw new Error(json?.error?.message || json?.error || 'Failed to fetch elevation data');
        }

        if (json && json.status === "OK" && json.results && json.results.length > 0) {
            setData(json.results[0]);
        } else {
            setData(null);
        }
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchElevation();
  }, [center]);

  if (loading) {
     return (
       <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none animate-pulse">
          <div className="h-4 w-24 bg-surface-200 rounded mb-2" />
          <div className="h-6 w-full bg-surface-200 rounded" />
       </Card>
     );
  }

  if (error) {
     return (
       <Card className="p-3 bg-rose-50 border border-rose-200 flex items-start gap-2 text-rose-700">
         <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
         <div className="flex-1">
           <h4 className="text-xs font-semibold mb-1">Elevation Unavailable</h4>
           <span className="text-[10px] leading-tight flex">{error}</span>
         </div>
       </Card>
     );
  }

  if (!data) return null;

  return (
    <Card className="p-3 bg-gradient-to-br from-primary-50 to-blue-50 border border-primary-100 shadow-sm flex items-center justify-between">
       <div className="flex items-center gap-2 text-primary-700">
           <Mountain className="h-4 w-4" />
           <span className="text-sm font-semibold">Elevation</span>
       </div>
       <div className="text-right">
           <span className="text-lg font-bold text-surface-900">{data.elevation.toFixed(1)} m</span>
           <div className="text-[9px] uppercase font-bold text-primary-600">Google Maps API</div>
       </div>
    </Card>
  );
};
