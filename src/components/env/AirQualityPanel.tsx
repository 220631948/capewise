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
 *   - 2026-12-29: Removed 2000ms fetch delay in favor of immediate fetch with
 *     AbortController cancellation on coordinate change; added OpenAQ measured
 *     station card rendering, dynamic provenance badge from data.evidenceBadge,
 *     and explicit unavailable card when neither current nor measured data exists.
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
import { Wind, AlertCircle, Radio } from 'lucide-react';

interface AirQualityPanelProps {
  center: { lat: number; lng: number };
}

export interface AirQualityCurrent {
  timestamp: string;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  o3: number | null;
  so2: number | null;
  co: number | null;
  dominantPollutant: string | null;
  role?: string;
  attribution: string;
}

export interface AirQualityMeasured {
  stationId?: string | number;
  stationName: string;
  distanceKm: number;
  coordinates?: [number, number];
  measuredAt: string;
  parameters: {
    pm25?: number | null;
    pm10?: number | null;
    no2?: number | null;
    o3?: number | null;
    so2?: number | null;
    co?: number | null;
    bc?: number | null;
  };
  unit?: string;
  attribution?: string;
  role?: string;
}

export interface AirQualityEvidenceBadge {
  tier?: number;
  label?: string;
  source?: string;
}

export interface AirQualityResponse {
  status?: 'available' | 'unavailable';
  message?: string;
  current?: AirQualityCurrent | null;
  measured?: AirQualityMeasured | null;
  evidenceBadge?: AirQualityEvidenceBadge | null;
  warnings?: string[];
}

const MEASURED_PARAM_LABELS: Array<[keyof AirQualityMeasured['parameters'], string]> = [
  ['pm25', 'PM2.5'],
  ['pm10', 'PM10'],
  ['no2', 'NO2'],
  ['o3', 'O3'],
  ['so2', 'SO2'],
  ['co', 'CO'],
  ['bc', 'BC'],
];

const UnavailableCard: React.FC<{ message: string }> = ({ message }) => (
  <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
    <div className="flex items-center justify-between gap-2 mb-1">
      <div className="flex items-center gap-2 text-surface-500">
        <Wind className="h-4 w-4" />
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Air Quality</h4>
      </div>
      <span className="text-caption uppercase font-bold text-surface-500 bg-surface-200/60 px-1.5 py-0.5 rounded border border-surface-200">
        Tier-1 · unavailable
      </span>
    </div>
    <p className="text-xs text-fg-secondary flex items-center gap-1">
      <AlertCircle className="h-3 w-3 shrink-0" />
      <span>{message}</span>
    </p>
    <p className="mt-1 text-[10px] text-surface-500">
      Source: Open-Meteo &amp; OpenAQ air-quality feeds. No values invented.
    </p>
  </Card>
);

export const AirQualityPanel: React.FC<AirQualityPanelProps> = ({ center }) => {
  const [data, setData] = useState<AirQualityResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const centerLat = center?.lat;
  const centerLng = center?.lng;

  useEffect(() => {
    if (
      typeof centerLat !== 'number'
      || typeof centerLng !== 'number'
      || !Number.isFinite(centerLat)
      || !Number.isFinite(centerLng)
    ) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (Math.abs(centerLng) < 0.001 && Math.abs(centerLat) < 0.001) {
      setData(null);
      setLoading(false);
      setError('Invalid location: Null-Island rejected.');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const fetchAirQuality = async () => {
      setLoading(true);
      setError(null);
      setData(null);
      try {
        const res = await fetch(`/api/context/air-quality?lat=${centerLat}&lon=${centerLng}`, {
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => null)) as AirQualityResponse | null;
        if (cancelled) return;
        if (!res.ok || json?.status === 'unavailable') {
          setError(json?.message || 'Air-quality data is currently unavailable.');
          return;
        }
        setData(json);
      } catch (e: unknown) {
        if (cancelled || (e instanceof Error && e.name === 'AbortError')) return;
        setError(e instanceof Error ? e.message : 'Air-quality lookup failed.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void fetchAirQuality();

    return () => {
      cancelled = true;
      controller.abort();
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
    return <UnavailableCard message={error} />;
  }

  const c = data?.current ?? null;
  const measured = data?.measured ?? null;

  if (!c && !measured) {
    return <UnavailableCard message="Air-quality readings are currently unavailable for this location." />;
  }

  const badgeTier = data?.evidenceBadge?.tier ?? 1;
  const badgeLabel = data?.evidenceBadge?.label ?? (measured ? 'measured' : 'open-data');
  const isMeasuredBadge = badgeLabel === 'measured';
  const badgeClasses = isMeasuredBadge
    ? 'text-caption uppercase font-bold text-state-success bg-state-success/10 px-1.5 py-0.5 rounded border border-state-success/20'
    : 'text-caption uppercase font-bold text-state-info bg-state-info/10 px-1.5 py-0.5 rounded border border-state-info/20';

  const measuredReadings = measured
    ? MEASURED_PARAM_LABELS
        .map(([key, label]) => [label, measured.parameters?.[key]] as const)
        .filter((entry): entry is readonly [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
    : [];

  const gases = c
    ? ([
        ['PM2.5', c.pm25], ['PM10', c.pm10], ['NO2', c.no2],
        ['O3', c.o3], ['SO2', c.so2], ['CO', c.co],
      ] as Array<[string, number | null]>)
    : [];

  return (
    <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 text-surface-500">
          <Wind className="h-4 w-4" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-primary">Air Quality</h4>
        </div>
        <span className={badgeClasses}>
          Tier-{badgeTier} · {badgeLabel}
        </span>
      </div>

      {measured && (
        <div className="mb-3 p-2.5 rounded-lg bg-surface-100 border border-surface-200">
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <Radio className="h-3.5 w-3.5 text-state-success shrink-0" />
              <span className="text-xs font-semibold text-fg-primary truncate">{measured.stationName}</span>
            </div>
            <span className="text-[10px] font-mono text-surface-500 shrink-0">
              {measured.distanceKm} km away
            </span>
          </div>
          <p className="text-[10px] text-surface-500 mb-2">
            Measured: {measured.measuredAt} · {measured.attribution || 'OpenAQ measured station'}
          </p>
          {measuredReadings.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5">
              {measuredReadings.map(([label, value]) => (
                <div key={label} className="bg-surface-50 p-1.5 rounded border border-surface-200 text-center">
                  <div className="text-caption uppercase font-bold text-surface-500">{label}</div>
                  <div className="text-xs font-bold text-fg-primary font-mono">
                    {value}
                    {measured.unit ? <span className="text-caption font-normal text-surface-500 ml-0.5">{measured.unit}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[10px] text-surface-500">Station online; no pollutant readings reported.</p>
          )}
        </div>
      )}

      {c ? (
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
      ) : (
        <p className="text-xs text-fg-secondary bg-surface-100 p-2 rounded-lg border border-surface-200 mb-2">
          Modelled air-quality data is currently unavailable. Showing nearby measured station readings only.
        </p>
      )}

      <p className="mt-1 text-[10px] text-surface-500">Historical: CoCT PM10 stations are 2022–2024 monthly context only.</p>
    </Card>
  );
};
