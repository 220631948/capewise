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
 *   - 2026-10-27: removed the heuristic 5.6 kW / 8.4 MWh fallback and the
 *     false internal-tier badge; missing provider data now renders an
 *     explicit no-coverage card.
 *   - 2026-10-29 (PBI-045): all three badges name the Solar API through one
 *     helper; internal evidence-tier vocabulary removed from user text.
 *   - Estimates use 400W per panel and 1500 kWh/m²·yr assumptions.
 *   - 503 unavailable renders an explicit card (no invented numbers).
 *
 * AI AGENT NOTES:
 *   - Values are rough estimates, not authoritative solar engineering output.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Sun, Battery, Zap } from 'lucide-react';

interface SolarPotentialPanelProps {
  center: { lat: number; lng: number };
}

export type SolarBadgeState = 'available' | 'unavailable' | 'no-coverage';

/** One source label for every state: the data is Google Solar API, not the Maps API. */
export function solarBadgeLabel(state: SolarBadgeState): string {
  switch (state) {
    case 'available':
      return 'Solar API · modelled estimate';
    case 'unavailable':
      return 'Solar API · unavailable';
    case 'no-coverage':
      return 'Solar API · no coverage';
  }
}

export const SolarPotentialPanel: React.FC<SolarPotentialPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const retrySolar = () => {
    setError(null);
    setUnavailable(null);
    setLoading(true);
    setRetryKey(prev => prev + 1);
  };

  useEffect(() => {
    if (!center || typeof center.lat !== 'number' || typeof center.lng !== 'number' || isNaN(center.lat) || isNaN(center.lng)) return;
    
    const fetchSolar = async () => {
      setLoading(true);
      setError(null);
      setUnavailable(null);
      try {
        if (Math.abs(center.lng) < 0.001 && Math.abs(center.lat) < 0.001) {
          setUnavailable('Invalid location: Null-Island coordinates rejected.');
          return;
        }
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

        if (res.status === 503 || json?.status === 'unavailable') {
          setUnavailable(json?.message || 'Solar provider unavailable. No values invented.');
          return;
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
  }, [center, retryKey]);

  if (loading) {
     return (
       <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none animate-pulse">
          <div className="h-4 w-32 bg-surface-200 rounded mb-4" />
          <div className="h-10 w-full bg-surface-200 rounded" />
       </Card>
     );
  }

  if (unavailable) {
     return (
       <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
          <div className="flex items-center gap-2 text-surface-500 mb-2">
            <Sun className="h-4 w-4" />
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">Solar Potential</h4>
            <span className="text-[9px] uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">{solarBadgeLabel('unavailable')}</span>
          </div>
          <p className="text-xs text-surface-600 dark:text-surface-400">{unavailable}</p>
          <div className="mt-3 flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={retrySolar}>
              Retry
            </Button>
            <p className="mt-0.5 text-[10px] text-surface-500">Source: Google Solar API via server proxy. No heuristic values shown.</p>
          </div>
       </Card>
     );
  }

  if (error) {
     return (
       <Card className="p-4 bg-surface-50 border border-state-error/30 shadow-none">
          <p className="text-xs text-state-error">Solar lookup failed: {error}</p>
       </Card>
     );
  }

  // No provider data => no numbers. Never invent yield or roof capacity.
  const solar = data?.solarPotential;
  if (!solar) {
    return (
      <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
        <div className="flex items-center gap-2 text-surface-500 mb-2">
          <Sun className="h-4 w-4" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">Solar Potential</h4>
          <span className="text-[9px] uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">{solarBadgeLabel('no-coverage')}</span>
        </div>
        <p className="text-xs text-surface-600 dark:text-surface-400">
          No modelled solar potential is available for this location. CapeWise does not estimate panel counts or annual
          yield without solar-provider data.
        </p>
        <p className="mt-1 text-[10px] text-surface-500">Source: Google Solar API via server proxy.</p>
      </Card>
    );
  }

  const panelsCount = solar.maxArrayPanelsCount || 0;
  const kw = panelsCount * 0.4;
  const roofArea = solar.maxArrayAreaMeters2 || 0;
  const mwhPerYear = (roofArea * 0.2 * 1500) / 1000;

  return (
    <Card className="p-4 bg-gradient-to-br from-amber-500/10 to-orange-500/5 border border-amber-500/20 shadow-sm">
      <div className="flex items-center justify-between mb-3">
         <div className="flex items-center gap-2 text-amber-500">
           <Sun className="h-4 w-4 text-amber-500" />
           <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">Solar Potential</h4>
         </div>
          <span className="text-[9px] uppercase font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
            {solarBadgeLabel('available')}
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
        {' '}Heuristic conversion: 400 W/panel, 1500 kWh/m²·yr. Not authoritative engineering.
      </p>
    </Card>
  );
};
