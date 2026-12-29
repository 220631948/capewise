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
 *   - 2026-12-29: Replaced flat 400W / 1500 kWh/m²·yr heuristics with Google
 *     Solar modelled yearlyEnergyDcKwh, panelCapacityWatts-derived peak kW,
 *     maxSunshineHoursPerYear, and imageryQuality tier badge. Empty
 *     solarPanelConfigs omits annual generation and displays an explicit notice.
 *   - 2026-10-27: removed the heuristic 5.6 kW / 8.4 MWh fallback and the
 *     false internal-tier badge; missing provider data now renders an
 *     explicit no-coverage card.
 *   - 2026-10-29 (PBI-045): all three badges name the Solar API through one
 *     helper; internal evidence-tier vocabulary removed from user text.
 *   - 503 unavailable renders an explicit card (no invented numbers).
 *
 * AI AGENT NOTES:
 *   - Values come strictly from Google Solar API modelled fields; never invent
 *     capacity or yield when solarPanelConfigs or panelCapacityWatts is absent.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Sun, Battery, Zap, Clock } from 'lucide-react';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  normalizeSolarSummary,
  type GoogleSolarBuildingInsightsPayload,
} from '@/services/solar/googleSolarAdapter';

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
  const [data, setData] = useState<GoogleSolarBuildingInsightsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);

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
        const res = await fetchWithAuthRetry('/api/maps/solar', {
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
  }, [center]);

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
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Solar Potential</h4>
            <span className="text-caption uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">{solarBadgeLabel('unavailable')}</span>
          </div>
          <p className="text-xs text-fg-secondary">{unavailable}</p>
          <p className="mt-1 text-[10px] text-surface-500">Source: Google Solar API via server proxy. No heuristic values shown.</p>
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
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Solar Potential</h4>
          <span className="text-caption uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">{solarBadgeLabel('no-coverage')}</span>
        </div>
        <p className="text-xs text-fg-secondary">
          No modelled solar potential is available for this location. CapeWise does not estimate panel counts or annual
          yield without solar-provider data.
        </p>
        <p className="mt-1 text-[10px] text-surface-500">Source: Google Solar API via server proxy.</p>
      </Card>
    );
  }

  const summary = normalizeSolarSummary(data);
  const panelsCount = summary.maxArrayPanelsCount;
  const roofArea = summary.maxArrayAreaMeters2;
  const mwhPerYear =
    summary.yearlyEnergyDcKwh !== null ? summary.yearlyEnergyDcKwh / 1000 : null;
  const kw = summary.estimatedCapacityKw;
  const sunshineHours = summary.maxSunshineHoursPerYear;

  const qualityBadgeClass =
    summary.imageryQuality === 'HIGH'
      ? 'text-state-success bg-state-success/10 border-state-success/20'
      : summary.imageryQuality === 'MEDIUM'
        ? 'text-state-warning bg-state-warning/10 border-state-warning/20'
        : 'text-surface-500 bg-surface-200/60 border-surface-200';

  const visibleMetricCount =
    1 + (mwhPerYear !== null ? 1 : 0) + (sunshineHours !== null ? 1 : 0);
  const metricGridClass =
    visibleMetricCount >= 3
      ? 'grid grid-cols-3 gap-2.5 mb-3'
      : visibleMetricCount === 2
        ? 'grid grid-cols-2 gap-3 mb-3'
        : 'grid grid-cols-1 gap-3 mb-3';

  return (
    <Card className="p-4 bg-linear-to-br from-state-warning/10 to-state-warning/5 border border-state-warning/20 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
         <div className="flex items-center gap-2 text-state-warning">
           <Sun className="h-4 w-4 text-state-warning shrink-0" />
           <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Solar Potential</h4>
         </div>
         <div className="flex flex-wrap items-center gap-1.5">
           {summary.imageryQuality && (
             <span
               data-testid="solar-imagery-quality-badge"
               className={`text-caption uppercase font-bold px-1.5 py-0.5 rounded border ${qualityBadgeClass}`}
             >
               {summary.imageryQuality} imagery
             </span>
           )}
           <span className="text-caption uppercase font-bold text-state-warning bg-state-warning/10 px-1.5 py-0.5 rounded border border-state-warning/20">
             {solarBadgeLabel('available')}
           </span>
         </div>
      </div>

      <div className={metricGridClass}>
         <div className="bg-elevated/60 p-2.5 rounded-lg border border-border-default flex flex-col items-center text-center">
            <Zap className="h-4 w-4 text-state-warning mb-1" />
            <span className="text-sm font-bold text-fg-primary font-mono">
              {kw !== null ? `${kw.toFixed(1)} kW` : 'Unavailable'}
            </span>
            <span className="text-caption uppercase text-surface-500 font-medium">Est. Max Capacity</span>
         </div>
         {mwhPerYear !== null && (
           <div className="bg-elevated/60 p-2.5 rounded-lg border border-border-default flex flex-col items-center text-center">
              <Battery className="h-4 w-4 text-state-success mb-1" />
              <span className="text-sm font-bold text-fg-primary font-mono">{mwhPerYear.toFixed(1)} MWh/yr</span>
              <span className="text-caption uppercase text-surface-500 font-medium">Annual Generation</span>
           </div>
         )}
         {sunshineHours !== null && (
           <div className="bg-elevated/60 p-2.5 rounded-lg border border-border-default flex flex-col items-center text-center">
              <Clock className="h-4 w-4 text-primary-500 mb-1" />
              <span className="text-sm font-bold text-fg-primary font-mono">
                {Math.round(sunshineHours).toLocaleString()} hrs/yr
              </span>
              <span className="text-caption uppercase text-surface-500 font-medium">Max Sunshine</span>
           </div>
         )}
      </div>

      {mwhPerYear === null && (
        <p
          data-testid="solar-yield-unavailable-notice"
          className="mb-2.5 rounded-md border border-surface-200 bg-surface-50 px-2.5 py-2 text-xs text-fg-secondary"
        >
          Modelled annual yield is unavailable because Google Solar did not provide panel configuration data for this roof. No heuristic estimate is shown.
        </p>
      )}

      <p className="text-[10px] text-fg-secondary leading-relaxed text-center px-2">
        {panelsCount !== null && roofArea !== null
          ? `Based on up to ${panelsCount} viable panels on clear roof space (${Math.round(roofArea)} m²)${summary.panelCapacityWatts !== null ? ` at ${Math.round(summary.panelCapacityWatts)} W/panel` : ''}. `
          : ''}
        Source: Google Solar API modelled building insights. Not authoritative engineering.
      </p>
    </Card>
  );
};
