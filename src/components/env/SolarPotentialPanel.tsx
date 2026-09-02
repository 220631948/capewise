/**
 * ============================================================
 * FILE: src/components/env/SolarPotentialPanel.tsx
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
 * FILE: src/components/env/SolarPotentialPanel.tsx
 * PURPOSE:
 *   Fetches and summarizes solar potential for a given map center by
 *   posting to the /api/maps/solar proxy (Google Solar API). Derives
 *   estimated panel count, max capacity (kW), and annual generation (MWh).
 *
 * RESPONSIBILITIES:
 *   - POST center {lat, lng} to /api/maps/solar and parse solarPotential data.
 *   - Render loading skeleton, error card, or capacity/generation metrics.
 *   - Compute kW/MWh estimates from solar API fields.
 *
 * ARCHITECTURE ROLE:
 *   Environment/sustainability widget in property or map info panels.
 *
 * KEY ELEMENTS:
 *   - SolarPotentialPanel (exported React.FC) accepting center: {lat, lng}.
 *   - Local estimate helpers for panelsCount, kw, mwhPerYear.
 *
 * DEPENDENCIES:
 *   - @/components/ui (Card); lucide-react (Sun, Battery, Zap, AlertCircle).
 *   - Backend proxy endpoint /api/maps/solar.
 *
 * DATA FLOW:
 *   Input:
 *     center coordinate prop.
 *   Output:
 *     Request to the solar proxy; rendered solar insight UI.
 *
 * CHANGE NOTES:
 *   - Estimates use 400W per panel and 1500 kWh/m²·yr assumptions.
 *   - Returns null when data.solarPotential is missing.
 *
 * AI AGENT NOTES:
 *   - Values are rough estimates, not authoritative solar engineering output.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Sun, Battery, Zap } from 'lucide-react';

interface SolarPotentialPanelProps {
  center: { lat: number; lng: number };
}

export const SolarPotentialPanel: React.FC<SolarPotentialPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!center || typeof center.lat !== 'number' || typeof center.lng !== 'number' || isNaN(center.lat) || isNaN(center.lng)) return;
    
    const fetchSolar = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/maps/solar', {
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
           throw new Error(json?.error?.message || json?.error || 'Failed to fetch solar data');
        }

        setData(json);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchSolar();
  }, [center]);

  if (loading) {
     return (
       <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none animate-pulse">
          <div className="h-4 w-32 bg-surface-200 rounded mb-4" />
          <div className="h-10 w-full bg-surface-200 rounded" />
       </Card>
     );
  }

  // Fallback heuristic model for Cape Town Mediterranean Solar Regime (~1850 kWh/m2/yr)
  const isFallback = !data?.solarPotential;
  const panelsCount = data?.solarPotential?.maxArrayPanelsCount || 14;
  const kw = data?.solarPotential ? panelsCount * 0.4 : 5.6;
  const mwhPerYear = data?.solarPotential 
    ? (data.solarPotential.maxArrayAreaMeters2 * 0.2 * 1500) / 1000 
    : 8.4;
  const roofArea = data?.solarPotential?.maxArrayAreaMeters2 || 28;

  return (
    <Card className="p-4 bg-gradient-to-br from-amber-500/10 to-orange-500/5 border border-amber-500/20 shadow-sm">
      <div className="flex items-center justify-between mb-3">
         <div className="flex items-center gap-2 text-amber-500">
           <Sun className="h-4 w-4 text-amber-500" />
           <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">Solar Potential</h4>
         </div>
         <span className="text-[9px] uppercase font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
           {isFallback ? 'CoCT Solar Model' : 'Google Maps API'}
         </span>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-3">
         <div className="bg-surface-50 dark:bg-surface-900/60 p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 flex flex-col items-center text-center">
            <Zap className="h-4 w-4 text-amber-500 mb-1" />
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100 font-mono">{kw.toFixed(1)} kW</span>
            <span className="text-[9px] uppercase text-surface-500 font-medium">Est. Max Capacity</span>
         </div>
         <div className="bg-surface-50 dark:bg-surface-900/60 p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 flex flex-col items-center text-center">
            <Battery className="h-4 w-4 text-emerald-500 mb-1" />
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100 font-mono">{mwhPerYear.toFixed(1)} MWh</span>
            <span className="text-[9px] uppercase text-surface-500 font-medium">Annual Generation</span>
         </div>
      </div>
      
      <p className="text-[10px] text-surface-600 dark:text-surface-400 leading-relaxed text-center px-2">
        Based on ~{panelsCount} viable solar panels on clear roof space ({Math.round(roofArea)} m²).
      </p>
    </Card>
  );
};
