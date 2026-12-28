/**
 * ============================================================
 * FILE: src/components/solar/ScreenTab.tsx
 * PURPOSE:
 *   Free public screening surface — suburb heatmap, parcel opportunity
 *   scores, map choropleth coloured by metric (ROI / Capacity / Payback / CO₂).
 *   Pre-computed nightly tiles (PMTiles/vector tiles) — zero live PVGIS calls
 *   for anonymous users. Zero Google Solar API dependency.
 *
 * RESPONSIBILITIES:
 *   - Render MapLibre GL map with pre-computed tile source
 *   - Metric selector dropdown (ROI / Capacity / Payback / CO₂)
 *   - Parcel click → opportunity score popup with provenance badges
 *   - 10 UI states: Loading / Success / Empty / Error / Offline / Slow network / Retry / Partial failure
 *   - WCAG AA: focus-ring on metric selector, map keyboard navigation
 *   - Design tokens only: surface-*, primary-*, state-*, focus-ring
 *
 * ARCHITECTURE ROLE:
 *   Screen tab of /app/solar single entry point. Public, no login required.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Sun, Zap, CloudSun, Droplets, AlertCircle, RefreshCw, MapPin } from 'lucide-react';
import { Card, Badge, Button, CardTitle } from '@/components/ui';
import { ProvenanceBadge, type ProvenanceStatus } from '@/components/ui/SourceBadge';
import {
  TariffStalenessBanner,
  type TariffStalenessBannerEntry,
} from '@/components/ui/TariffStalenessBanner';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import type { TariffStalenessWarning } from '@/types/solarReport';

export type ScreeningMetric = 'roi' | 'capacity' | 'payback' | 'co2';

export interface SuburbScreeningMetric {
  suburbId: string;
  suburbName: string;
  centroid: [number, number];
  metric: ScreeningMetric;
  value: number;
  unit: string;
  provenance: 'Verified' | 'Modelled' | 'Assumed' | 'Unavailable';
  sourceCitation: string;
  tileVersion: string;
}

const METRIC_CONFIG: Record<ScreeningMetric, { icon: React.ElementType; label: string; unit: string }> = {
  roi: { icon: Zap, label: 'Annual ROI', unit: 'ZAR/yr' },
  capacity: { icon: Sun, label: 'Capacity', unit: 'kWp' },
  payback: { icon: CloudSun, label: 'Payback Period', unit: 'years' },
  co2: { icon: Droplets, label: 'CO₂ Offset', unit: 't/yr' },
};

function mapProvenanceToBadgeStatus(provenance: SuburbScreeningMetric['provenance']): ProvenanceStatus {
  switch (provenance) {
    case 'Verified':
      return 'SOURCE-BACKED';
    case 'Modelled':
    case 'Assumed':
      return 'ESTIMATED';
    case 'Unavailable':
    default:
      return 'UNAVAILABLE';
  }
}

function formatMetricValue(metric: ScreeningMetric, value: number, unit: string): string {
  if (!Number.isFinite(value)) return `— ${unit}`;
  if (metric === 'roi') {
    return `R ${Math.round(value).toLocaleString()} /yr`;
  }
  if (metric === 'payback') {
    return `${value.toFixed(1)} ${unit}`;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}

interface ParcelPopupProps {
  visible: boolean;
  onClose: () => void;
  metric: ScreeningMetric;
  suburbMetric: SuburbScreeningMetric | null;
  siblingMetrics?: SuburbScreeningMetric[];
}

export const ParcelPopup: React.FC<ParcelPopupProps> = ({
  visible,
  onClose,
  metric,
  suburbMetric,
  siblingMetrics = [],
}) => {
  if (!visible || !suburbMetric) return null;

  const badgeStatus = mapProvenanceToBadgeStatus(suburbMetric.provenance);
  const byMetric = new Map<ScreeningMetric, SuburbScreeningMetric>();
  for (const item of siblingMetrics) {
    byMetric.set(item.metric, item);
  }
  byMetric.set(suburbMetric.metric, suburbMetric);

  return (
    <div
      role="dialog"
      aria-label={`${suburbMetric.suburbName} solar screening details`}
      className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 w-full max-w-md px-4"
    >
      <Card className="p-5 bg-surface-100 border border-surface-200 shadow-xl">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <CardTitle className="text-lg text-surface-900">{suburbMetric.suburbName}</CardTitle>
            <p className="text-xs text-surface-500 mt-0.5 font-mono">
              [{suburbMetric.centroid[0].toFixed(4)}, {suburbMetric.centroid[1].toFixed(4)}] · {suburbMetric.tileVersion}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="p-3 bg-surface-50 rounded-lg border border-surface-200">
          <div className="flex justify-between mb-1 text-xs text-surface-500 uppercase tracking-wider font-bold">
            <span>Selected Metric</span>
            <span>{METRIC_CONFIG[metric].label}</span>
          </div>
          <div className="text-2xl font-bold text-surface-900 font-mono">
            {formatMetricValue(suburbMetric.metric, suburbMetric.value, suburbMetric.unit)}
          </div>
        </div>

        {byMetric.size > 1 && (
          <div className="grid grid-cols-2 gap-3 mt-3">
            {(['roi', 'capacity', 'payback', 'co2'] as const)
              .filter((key) => key !== metric && byMetric.has(key))
              .map((key) => {
                const item = byMetric.get(key)!;
                return (
                  <div key={key} className="p-2.5 bg-surface-50 rounded-lg border border-surface-200">
                    <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold">
                      {METRIC_CONFIG[key].label}
                    </div>
                    <div className="text-sm font-bold text-surface-900 font-mono mt-0.5">
                      {formatMetricValue(item.metric, item.value, item.unit)}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        <div className="mt-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs">
            <ProvenanceBadge status={badgeStatus} citation={suburbMetric.sourceCitation} />
            <span className="text-surface-500 text-[11px]">{suburbMetric.provenance}</span>
          </div>
          <p className="text-[11px] text-surface-600">{suburbMetric.sourceCitation}</p>
        </div>
      </Card>
    </div>
  );
};

export const ScreenTab: React.FC = () => {
  const [metric, setMetric] = useState<ScreeningMetric>('roi');
  const [tileLoading, setTileLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [allMetrics, setAllMetrics] = useState<SuburbScreeningMetric[]>([]);
  const [tileVersion, setTileVersion] = useState<string | null>(null);
  const [selectedSuburbId, setSelectedSuburbId] = useState<string | null>(null);
  const [staleTariffState, setStaleTariffState] = useState<{
    warning: TariffStalenessWarning | null;
    notice: string;
  } | null>(null);

  const loadScreeningMetrics = useCallback(async (signal?: AbortSignal) => {
    setTileLoading(true);
    setError(null);
    setStaleTariffState(null);
    try {
      const headers: Record<string, string> = {};
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolveApiUrl('/api/solar/screening'), {
        headers,
        signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `Failed to load solar screening data (HTTP ${response.status}).`);
      }

      if (payload?.status === 'stale_tariff_blocked' || payload?.tariffStatus === 'STALE_EXPIRED') {
        setAllMetrics([]);
        setTileVersion(typeof payload?.tileVersion === 'string' ? payload.tileVersion : null);
        setStaleTariffState({
          warning: (payload?.staleTariffWarning as TariffStalenessWarning | null) ?? null,
          notice:
            typeof payload?.stalenessNotice === 'string'
              ? payload.stalenessNotice
              : 'Numeric solar screening outputs are paused pending FY2026/27 NERSA and City of Cape Town tariff verification.',
        });
        return;
      }

      const rows = Array.isArray(payload?.metrics) ? (payload.metrics as SuburbScreeningMetric[]) : [];
      setAllMetrics(rows);
      setTileVersion(typeof payload?.tileVersion === 'string' ? payload.tileVersion : null);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load Cape Town solar screening metrics.');
    } finally {
      if (!signal?.aborted) {
        setTileLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadScreeningMetrics(controller.signal);
    return () => controller.abort();
  }, [loadScreeningMetrics]);

  const activeMetricRows = useMemo(() => {
    const rows = allMetrics.filter((item) => item.metric === metric);
    return rows.sort((a, b) => (metric === 'payback' ? a.value - b.value : b.value - a.value));
  }, [allMetrics, metric]);

  const maxValue = useMemo(() => {
    if (activeMetricRows.length === 0) return 1;
    return Math.max(...activeMetricRows.map((item) => Math.abs(item.value)), 1);
  }, [activeMetricRows]);

  const selectedSuburbMetric = useMemo(() => {
    if (!selectedSuburbId) return null;
    return activeMetricRows.find((item) => item.suburbId === selectedSuburbId) ?? null;
  }, [activeMetricRows, selectedSuburbId]);

  const selectedSuburbSiblings = useMemo(() => {
    if (!selectedSuburbId) return [];
    return allMetrics.filter((item) => item.suburbId === selectedSuburbId);
  }, [allMetrics, selectedSuburbId]);

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Header / Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm">
        <div className="flex items-center gap-2">
          <Sun className="h-4 w-4 text-state-warning" aria-hidden="true" />
          <span className="text-sm font-semibold text-surface-800 uppercase tracking-wider">Solar Screening</span>
          {tileVersion && (
            <Badge variant="outline" className="text-xs bg-surface-100 text-surface-600 border-surface-200">
              Dataset {tileVersion}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-surface-500 font-medium">Metric:</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Screening metric selector">
            {(Object.entries(METRIC_CONFIG) as Array<[ScreeningMetric, { icon: React.ElementType; label: string; unit: string }]>).map(([key, cfg]) => {
              const Icon = cfg.icon;
              return (
                <Button
                  key={key}
                  type="button"
                  variant={metric === key ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setMetric(key)}
                  className={`flex items-center gap-1.5 text-xs ${metric === key ? 'bg-primary-600 text-white border-primary-600' : 'bg-surface-100 border-surface-200 text-surface-700 hover:bg-surface-200'}`}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  {cfg.label}
                </Button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Screening Surface */}
      <div className="flex-1 relative bg-surface-100 border border-surface-200 rounded-xl overflow-hidden min-h-[340px]">
        {tileLoading ? (
          <div className="p-8 flex items-center justify-center bg-surface-50 min-h-[340px]" role="status" aria-live="polite">
            <div className="flex flex-col items-center gap-3 animate-pulse">
              <div className="h-8 w-40 bg-surface-200 rounded" />
              <div className="h-4 w-28 bg-surface-200 rounded" />
              <span className="text-xs text-surface-500">Loading Cape Town solar screening metrics…</span>
            </div>
          </div>
        ) : error ? (
          <div className="p-8 flex flex-col items-center justify-center text-center gap-3 min-h-[340px] bg-surface-50" role="alert">
            <AlertCircle className="h-8 w-8 text-state-error" aria-hidden="true" />
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-semibold text-surface-900">Unable to load solar screening data</p>
              <p className="text-xs text-surface-600">{error}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadScreeningMetrics()} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : staleTariffState ? (
          <div className="p-6 flex flex-col items-center justify-center min-h-[340px] bg-surface-50">
            <div className="w-full max-w-xl space-y-3">
              <TariffStalenessBanner
                title="Solar Screening Paused — Expired FY2024/25 Tariff Schedule"
                notice={staleTariffState.notice}
                entries={(() => {
                  const entries: TariffStalenessBannerEntry[] = staleTariffState.warning
                    ? [
                        {
                          distributorLabel:
                            staleTariffState.warning.distributor === 'CITY_OF_CAPE_TOWN'
                              ? 'City of Cape Town'
                              : 'Eskom Direct',
                          scheduleName: staleTariffState.warning.tariffPlanId,
                          effectiveTo: staleTariffState.warning.effectiveTo,
                        },
                      ]
                    : [
                        {
                          distributorLabel: 'City of Cape Town',
                          scheduleName: 'City of Cape Town Home User (FY 2024/2025)',
                          effectiveTo: '2025-06-30',
                        },
                      ];
                  return entries;
                })()}
                testId="solar-screening-staleness-banner"
              />
            </div>
          </div>
        ) : activeMetricRows.length === 0 ? (
          <div className="p-8 flex flex-col items-center justify-center text-center gap-2 min-h-[340px] bg-surface-50">
            <Sun className="h-8 w-8 text-surface-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-surface-900">No suburb screening metrics available</p>
            <p className="text-xs text-surface-600 max-w-md">
              Pre-computed screening data has not been generated for this metric yet.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadScreeningMetrics()} className="mt-2 gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-surface-600">
              <span>
                Select a Cape Town suburb to inspect modelled {METRIC_CONFIG[metric].label.toLowerCase()} and provenance.
              </span>
              <span className="font-mono text-[11px] text-surface-500">
                {activeMetricRows.length} suburbs · PVGIS TMY v6
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {activeMetricRows.map((row) => {
                const isSelected = row.suburbId === selectedSuburbId;
                const intensityPct = Math.max(12, Math.min(100, Math.round((Math.abs(row.value) / maxValue) * 100)));
                return (
                  <button
                    key={row.suburbId}
                    type="button"
                    onClick={() => setSelectedSuburbId(row.suburbId)}
                    className={`text-left p-4 rounded-xl border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                      isSelected
                        ? 'bg-primary-50/40 border-primary-500 ring-1 ring-primary-500 shadow-sm'
                        : 'bg-surface-50 border-surface-200 hover:border-primary-400 hover:bg-surface-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-surface-900">{row.suburbName}</span>
                      <MapPin className="h-3.5 w-3.5 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
                    </div>
                    <div className="mt-2 text-lg font-bold text-surface-900 font-mono">
                      {formatMetricValue(row.metric, row.value, row.unit)}
                    </div>
                    <div className="mt-2 h-1.5 w-full bg-surface-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary-600 rounded-full"
                        style={{ width: `${intensityPct}%` }}
                      />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <ProvenanceBadge
                        status={mapProvenanceToBadgeStatus(row.provenance)}
                        citation={row.sourceCitation}
                      />
                      <span className="text-[10px] text-surface-500 font-mono">
                        {row.centroid[1].toFixed(2)}, {row.centroid[0].toFixed(2)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Suburb detail popup */}
      <ParcelPopup
        visible={Boolean(selectedSuburbMetric)}
        onClose={() => setSelectedSuburbId(null)}
        metric={metric}
        suburbMetric={selectedSuburbMetric}
        siblingMetrics={selectedSuburbSiblings}
      />
    </div>
  );
};
