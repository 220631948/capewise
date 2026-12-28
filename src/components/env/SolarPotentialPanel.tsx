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
import { Sun, Battery, Zap } from 'lucide-react';
import { fetchWithAuthRetry } from '@/utils/apiConfig';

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

export interface SolarPanelConfig {
  panelsCount?: number;
  yearlyEnergyDcKwh?: number;
}

export interface DerivedSolarMetrics {
  panelsCount: number;
  kw: number;
  roofArea: number;
  yearlyEnergyDcKwh: number | null;
  mwhPerYear: number | null;
}

/**
 * Derive rooftop capacity and annual DC generation from Google Solar
 * `solarPotential.solarPanelConfigs` (`yearlyEnergyDcKwh`) rather than a
 * hardcoded area multiplier.
 */
export function deriveSolarMetrics(solar: {
  maxArrayPanelsCount?: number;
  maxArrayAreaMeters2?: number;
  panelCapacityWatts?: number;
  solarPanelConfigs?: SolarPanelConfig[];
}): DerivedSolarMetrics {
  const configs = Array.isArray(solar.solarPanelConfigs) ? solar.solarPanelConfigs : [];
  const validConfigs = configs.filter(
    (cfg) => typeof cfg?.yearlyEnergyDcKwh === 'number' && Number.isFinite(cfg.yearlyEnergyDcKwh) && cfg.yearlyEnergyDcKwh > 0,
  );
  const bestConfig = validConfigs.length > 0
    ? validConfigs.reduce((best, curr) =>
        (curr.yearlyEnergyDcKwh as number) > (best.yearlyEnergyDcKwh as number) ? curr : best,
      )
    : null;

  const panelsCount =
    typeof bestConfig?.panelsCount === 'number' && Number.isFinite(bestConfig.panelsCount)
      ? bestConfig.panelsCount
      : (solar.maxArrayPanelsCount || 0);
  const panelCapacityWatts =
    typeof solar.panelCapacityWatts === 'number' && Number.isFinite(solar.panelCapacityWatts) && solar.panelCapacityWatts > 0
      ? solar.panelCapacityWatts
      : 400;
  const kw = (panelsCount * panelCapacityWatts) / 1000;
  const roofArea = solar.maxArrayAreaMeters2 || 0;
  const yearlyEnergyDcKwh = bestConfig ? (bestConfig.yearlyEnergyDcKwh as number) : null;
  const mwhPerYear = yearlyEnergyDcKwh !== null ? yearlyEnergyDcKwh / 1000 : null;

  return { panelsCount, kw, roofArea, yearlyEnergyDcKwh, mwhPerYear };
}

export const SolarPotentialPanel: React.FC<SolarPotentialPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);

  const centerLat = center?.lat;
  const centerLng = center?.lng;

  useEffect(() => {
    if (typeof centerLat !== 'number' || typeof centerLng !== 'number' || isNaN(centerLat) || isNaN(centerLng)) return;

    let cancelled = false;
    const controller = new AbortController();

    const fetchSolar = async () => {
      setLoading(true);
      setError(null);
      setUnavailable(null);
      try {
        if (Math.abs(centerLng) < 0.001 && Math.abs(centerLat) < 0.001) {
          setUnavailable('Invalid location: Null-Island coordinates rejected.');
          return;
        }
        const res = await fetchWithAuthRetry('/api/maps/solar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat: centerLat, lng: centerLng }),
          signal: controller.signal,
        });

        const text = await res.text();
        if (cancelled) return;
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
        if (!cancelled && err?.name !== 'AbortError') {
          setError(err.message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchSolar();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [centerLat, centerLng]);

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

  const { panelsCount, kw, roofArea, mwhPerYear } = deriveSolarMetrics(solar);

  return (
    <Card className="p-4 bg-linear-to-br from-state-warning/10 to-state-warning/5 border border-state-warning/20 shadow-sm">
      <div className="flex items-center justify-between mb-3">
         <div className="flex items-center gap-2 text-state-warning">
           <Sun className="h-4 w-4 text-state-warning" />
           <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Solar Potential</h4>
         </div>
          <span className="text-caption uppercase font-bold text-state-warning bg-state-warning/10 px-1.5 py-0.5 rounded border border-state-warning/20">
            {solarBadgeLabel('available')}
          </span>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-3">
         <div className="bg-elevated/60 p-2.5 rounded-lg border border-border-default flex flex-col items-center text-center">
            <Zap className="h-4 w-4 text-state-warning mb-1" />
            <span className="text-sm font-bold text-fg-primary font-mono">{kw.toFixed(1)} kW</span>
            <span className="text-caption uppercase text-surface-500 font-medium">Est. Max Capacity</span>
         </div>
         <div className="bg-elevated/60 p-2.5 rounded-lg border border-border-default flex flex-col items-center text-center">
            <Battery className="h-4 w-4 text-state-success mb-1" />
            <span className="text-sm font-bold text-fg-primary font-mono">
              {mwhPerYear !== null ? `${mwhPerYear.toFixed(1)} MWh` : '—'}
            </span>
            <span className="text-caption uppercase text-surface-500 font-medium">Annual Generation</span>
         </div>
      </div>
      
      <p className="text-[10px] text-fg-secondary leading-relaxed text-center px-2">
        Based on ~{panelsCount} viable solar panels on clear roof space ({Math.round(roofArea)} m²).
        {' '}Annual DC yield derived from Google Solar API panel configurations. Not authoritative engineering.
      </p>
    </Card>
  );
};
