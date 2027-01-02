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
 *   - 2027-01-01: Render verified OpenAQ `data.measured` station readings with
 *     dynamic upstream provider/owner and license attribution alongside `data.current`.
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

export interface AirQualityCurrentData {
  timestamp: string;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  o3: number | null;
  so2: number | null;
  co: number | null;
  dominantPollutant: string | null;
  role: 'current';
  attribution: string;
}

export interface AirQualityMeasuredLicenseData {
  id: number | string | null;
  name: string;
  attributionName: string | null;
  attributionUrl: string | null;
}

export interface AirQualityMeasuredData {
  stationId: number | string;
  stationName: string;
  distanceKm: number;
  coordinates: [number, number];
  measuredAt: string;
  parameters: Partial<Record<'pm25' | 'pm10' | 'no2' | 'o3' | 'so2' | 'co' | 'bc', number>>;
  unit: string;
  provider: string | null;
  owner: string | null;
  license: AirQualityMeasuredLicenseData;
  attribution: string;
  role: 'measured';
}

export interface AirQualityApiResponse {
  status: 'available' | 'unavailable';
  message?: string;
  current: AirQualityCurrentData | null;
  measured: AirQualityMeasuredData | null;
  evidenceBadge?: {
    tier: number;
    label: string;
    source: string;
  };
}

function getSafeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const MEASURED_POLLUTANT_LABELS: ReadonlyArray<
  readonly [keyof AirQualityMeasuredData['parameters'], string]
> = [
  ['pm25', 'PM2.5'],
  ['pm10', 'PM10'],
  ['no2', 'NO2'],
  ['o3', 'O3'],
  ['so2', 'SO2'],
  ['co', 'CO'],
  ['bc', 'BC'],
];

export const AirQualityPanelContent: React.FC<{ data: AirQualityApiResponse }> = ({ data }) => {
  const c = data.current;
  const m = data.measured;
  if (!c && !m) return null;

  const gases: Array<[string, number | null]> = c
    ? [
        ['PM2.5', c.pm25],
        ['PM10', c.pm10],
        ['NO2', c.no2],
        ['O3', c.o3],
        ['SO2', c.so2],
        ['CO', c.co],
      ]
    : [];

  const measuredGases: Array<[string, number]> = m
    ? MEASURED_POLLUTANT_LABELS.flatMap(([key, label]) => {
        const value = m.parameters[key];
        return typeof value === 'number' && Number.isFinite(value) ? [[label, value]] : [];
      })
    : [];

  const badgeLabel = m ? 'Tier-1 · measured' : 'Tier-1 · open-data';
  const safeLicenseUrl = getSafeExternalUrl(m?.license?.attributionUrl);

  return (
    <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-surface-500">
          <Wind className="h-4 w-4" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Air Quality</h4>
        </div>
        <span className="text-caption uppercase font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded border border-state-info/20">
          {badgeLabel}
        </span>
      </div>

      {m && (
        <div className="mb-3 rounded-lg border border-border-default bg-muted p-2.5">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-fg-primary">
              Measured Station: {m.stationName}
            </span>
            <span className="text-[10px] font-mono text-surface-500">
              {m.distanceKm} km
            </span>
          </div>
          {measuredGases.length > 0 && (
            <div className="grid grid-cols-3 gap-1.5 mb-2">
              {measuredGases.map(([label, val]) => (
                <div
                  key={label}
                  className="bg-surface-50 p-1.5 rounded border border-surface-200 text-center"
                >
                  <div className="text-caption uppercase font-bold text-surface-500">{label}</div>
                  <div className="text-xs font-bold text-fg-primary font-mono">
                    {val} {m.unit}
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="text-[10px] text-fg-secondary">
            Measured: {m.measuredAt} · {m.attribution}
          </p>
          <p className="mt-0.5 text-[10px] text-surface-500">
            License: {m.license.name}
            {m.provider ? ` · Provider: ${m.provider}` : ''}
            {m.owner && m.owner !== m.provider ? ` · Owner: ${m.owner}` : ''}
            {safeLicenseUrl ? (
              <>
                {' · '}
                <a
                  href={safeLicenseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-state-info focus-ring"
                >
                  Source terms
                </a>
              </>
            ) : null}
          </p>
        </div>
      )}

      {c && (
        <>
          <div className="flex items-baseline gap-2 mb-2">
            <span className="text-2xl font-bold text-fg-primary font-mono">{c.usAqi ?? '—'}</span>
            <span className="text-[10px] uppercase text-surface-500">US AQI · {c.dominantPollutant ?? 'unknown dominant'}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 mb-2">
            {gases.map(([k, v]) => (
              <div key={k} className="bg-muted p-2 rounded-lg border border-border-default text-center">
                <div className="text-caption uppercase font-bold text-surface-500">{k}</div>
                <div className="text-xs font-bold text-fg-primary font-mono">{v ?? '—'}</div>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-surface-500">Current: {c.timestamp} · {c.attribution}</p>
        </>
      )}

      <p className="mt-1 text-[10px] text-surface-500">Historical: CoCT PM10 stations are 2022–2024 monthly context only.</p>
    </Card>
  );
};

export const AirQualityPanel: React.FC<AirQualityPanelProps> = ({ center }) => {
  const [data, setData] = useState<AirQualityApiResponse | null>(null);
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
        const json = (await res.json().catch(() => null)) as AirQualityApiResponse | null;
        if (cancelled) return;
        if (!res.ok || json?.status === 'unavailable') {
          setError(json?.message || 'Air-quality provider unavailable.');
          return;
        }
        setData(json);
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Air-quality lookup failed.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 2000);
    return () => { cancelled = true; clearTimeout(t); };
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
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Air Quality</h4>
          <span className="text-caption uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">Tier-1 · unavailable</span>
        </div>
        <p className="text-xs text-fg-secondary flex items-center gap-1"><AlertCircle className="h-3 w-3" />{error}</p>
        <p className="mt-1 text-[10px] text-surface-500">Source: Open-Meteo air-quality via server proxy. No values invented.</p>
      </Card>
    );
  }
  if (!data || (!data.current && !data.measured)) return null;
  return <AirQualityPanelContent data={data} />;
};
