/**
 * ============================================================
 * FILE: src/components/env/AirQualityPanel.tsx
 * PURPOSE:
 *   Dual-source parcel air-quality card: Open-Meteo current
 *   (modelled hourly) plus CoCT PM10 historical context note.
 *   Full gas panel (PM, NO2, O3, SO2, CO) with timestamps,
 *   Tier-1 badges, attribution, and loading/error/empty states.
 *
 * RESPONSIBILITIES:
 *   - Fetch GET /api/context/air-quality on centroid change
 *   - Render headline AQI + gas grid + historical note
 *   - Never invent measurements; unavailable stays explicit
 *
 * ARCHITECTURE ROLE:
 *   Environment tab widget alongside SolarPotentialPanel.
 *   Presentational + fetch; no secrets; EPSG:4326 in, UI out.
 *
 * KEY ELEMENTS:
 *   - AirQualityPanel
 *
 * DEPENDENCIES:
 *   - React, @/components/ui/Card, lucide-react
 *   - GET /api/context/air-quality (server proxy)
 *
 * DATA FLOW:
 *   Input:
 *     center {lat,lng}
 *   Output:
 *     Rendered AQI card with Tier-1 badge + attribution
 *
 * CHANGE NOTES:
 *   - CoCT PM10 monthly aggregates are historical only, never current
 *   - Null-Island short-circuits to unavailable without fetch
 *
 * AI AGENT NOTES:
 *   - Use surface/state tokens only; no raw hex or slate/zinc
 *   - Toast on error via parent; no native alert()
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Wind, AlertCircle } from 'lucide-react';

interface AirQualityPanelProps {
  center: { lat: number; lng: number };
}

export const AirQualityPanel: React.FC<AirQualityPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const centerLat = center?.lat;
  const centerLng = center?.lng;

  useEffect(() => {
    if (typeof centerLat !== 'number' || typeof centerLng !== 'number') return;
    if (Math.abs(centerLng) < 0.001 && Math.abs(centerLat) < 0.001) {
      setError('Invalid location: Null-Island rejected.');
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/context/air-quality?lat=${centerLat}&lon=${centerLng}`);
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || json?.status === 'unavailable') {
          setError(json?.message || 'Air-quality provider unavailable.');
          return;
        }
        setData(json);
      } catch (e: any) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [centerLat, centerLng]);

  if (loading) {
    return (
      <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none animate-pulse">
        <div className="h-4 w-36 bg-surface-200 rounded mb-4" />
        <div className="h-10 w-full bg-surface-200 rounded" />
      </Card>
    );
  }
  if (error) {
    return (
      <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
        <div className="flex items-center gap-2 text-surface-500 mb-1">
          <Wind className="h-4 w-4" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
            Air Quality
          </h4>
          <span className="text-[9px] uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">
            Tier-1 · unavailable
          </span>
        </div>
        <p className="text-xs text-surface-600 dark:text-surface-400 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
        <p className="mt-1 text-[10px] text-surface-500">
          Source: Open-Meteo air-quality via server proxy. No values invented.
        </p>
      </Card>
    );
  }
  if (!data?.current) return null;
  const c = data.current;
  const gases = [
    ['PM2.5', c.pm25],
    ['PM10', c.pm10],
    ['NO2', c.no2],
    ['O3', c.o3],
    ['SO2', c.so2],
    ['CO', c.co],
  ] as Array<[string, number | null]>;
  return (
    <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-surface-500">
          <Wind className="h-4 w-4" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
            Air Quality
          </h4>
        </div>
        <span className="text-[9px] uppercase font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded border border-state-info/20">
          Tier-1 · open-data
        </span>
      </div>
      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-2xl font-bold text-surface-900 dark:text-surface-100 font-mono">
          {c.usAqi ?? '—'}
        </span>
        <span className="text-[10px] uppercase text-surface-500">
          US AQI · {c.dominantPollutant ?? 'unknown dominant'}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 mb-2">
        {gases.map(([k, v]) => (
          <div
            key={k}
            className="bg-surface-100 dark:bg-surface-800 p-2 rounded-lg border border-surface-200 dark:border-surface-800 text-center"
          >
            <div className="text-[9px] uppercase font-bold text-surface-500">{k}</div>
            <div className="text-xs font-bold text-surface-900 dark:text-surface-100 font-mono">
              {v ?? '—'}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-surface-500">
        Current: {c.timestamp} · {c.attribution}
      </p>
      <p className="mt-1 text-[10px] text-surface-500">
        Historical: CoCT PM10 stations are 2022–2024 monthly context only.
      </p>
    </Card>
  );
};
