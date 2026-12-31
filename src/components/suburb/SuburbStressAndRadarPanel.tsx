/**
 * ============================================================
 * FILE: src/components/suburb/SuburbStressAndRadarPanel.tsx
 * PURPOSE:
 *   Quiet, semantic-token-only dual-tab intelligence panel mounted in
 *   SuburbIndexPage (/app/suburbs):
 *   1) Suburb & Infrastructure Stress 360° (n >= 200 floor, n < 5 suppression,
 *      industrial bulk quarantine).
 *   2) Acquisition & Disposal Radar ("Paper Bulk vs Energizable Bulk", public
 *      top-3 per suburb preview).
 *   Supports dev-only `?data=worst|empty|one|1000` break-ui stress harness
 *   strictly gated behind `import.meta.env.DEV`.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Decoupled Stress 360° and Acquisition Radar fetch/loading/error/retry
 *     lifecycles, wired searchQuery forwarding and Radar suburb filtering with Clear search,
 *     mapped raw unavailableReason codes to plain-language copy with 44px Retry controls,
 *     and rewrote internal/statistical jargon into plain user-facing language.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillars 1 & 4.
 *   - 2026-12-31: Render fail-closed unavailable banner when Acquisition Radar
 *     is upstream-unavailable, fix SARS Section 13quat UDZ spelling, render
 *     neutral UNSCORED stress badges, and update attribution footers.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, TrendingUp, Activity, Lock, RefreshCw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getApiBaseUrl } from '@/utils/apiConfig';
import { formatZar as formatZarCached } from '@/utils/formatters';
import type { SuburbStressRow, SuburbStressSnapshot } from '@/services/suburbStressService';
import type { AcquisitionRadarItem, AcquisitionRadarResult } from '@/services/planning/acquisitionRadarService';
import type { BreakUiMode } from '@/utils/breakUiFixtures';

const BREAK_MODES: ReadonlyArray<BreakUiMode> = ['live', 'worst', 'empty', 'one', '1000'];

export interface SuburbStressAndRadarPanelProps {
  searchQuery?: string;
  onClearSearch?: () => void;
}

/**
 * Maps backend `unavailableReason` codes from `suburbStressService` into
 * plain user-facing sentences without exposing raw status or error identifiers.
 */
export function formatStressUnavailableReason(reason: string | null | undefined): string {
  if (!reason) {
    return 'The City of Cape Town valuation service is temporarily unavailable.';
  }
  const normalized = reason.trim().toLowerCase();
  if (normalized === 'timeout') {
    return 'The City of Cape Town valuation service took too long to respond.';
  }
  if (normalized === 'empty_upstream') {
    return 'The City of Cape Town valuation service returned no suburb records.';
  }
  if (normalized.startsWith('http_')) {
    return 'The City of Cape Town valuation service returned an unexpected server response.';
  }
  if (normalized.startsWith('arcgis_error_')) {
    return 'The City of Cape Town valuation service reported a temporary data error.';
  }
  if (normalized === 'upstream_error') {
    return 'The City of Cape Town valuation service could not be reached right now.';
  }
  return 'The City of Cape Town valuation service is temporarily unavailable.';
}

function formatZar(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return formatZarCached(val);
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString('en-ZA')} ${count === 1 ? singular : plural}`;
}

export const SuburbStressAndRadarPanel: React.FC<SuburbStressAndRadarPanelProps> = ({
  searchQuery = '',
  onClearSearch,
}) => {
  const normalizedSearch = searchQuery.trim();
  const [activeTab, setActiveTab] = useState<'stress' | 'radar'>('stress');
  const [breakMode, setBreakMode] = useState<BreakUiMode>('live');
  const [breakFixtures, setBreakFixtures] = useState<{
    stress: SuburbStressRow[];
    radar: AcquisitionRadarItem[];
  } | null>(null);

  // Independent Stress 360° state
  const [stressSnapshot, setStressSnapshot] = useState<SuburbStressSnapshot | null>(null);
  const [includeIndustrial, setIncludeIndustrial] = useState(false);
  const [isStressLoading, setIsStressLoading] = useState(true);
  const [stressError, setStressError] = useState<string | null>(null);
  const [stressRetryNonce, setStressRetryNonce] = useState(0);

  // Independent Acquisition Radar state
  const [radarResult, setRadarResult] = useState<AcquisitionRadarResult | null>(null);
  const [isRadarLoading, setIsRadarLoading] = useState(true);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarRetryNonce, setRadarRetryNonce] = useState(0);

  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

  useEffect(() => {
    setPage(0);
  }, [normalizedSearch, includeIndustrial]);

  useEffect(() => {
    if (!import.meta.env?.DEV) return;
    let active = true;
    void import('@/utils/breakUiFixtures')
      .then((mod) => {
        if (!active) return;
        const initial = mod.readBreakUiMode();
        setBreakMode(initial);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env?.DEV || breakMode === 'live') {
      setBreakFixtures(null);
      return;
    }
    let active = true;
    void import('@/utils/breakUiFixtures')
      .then((mod) => {
        if (!active) return;
        setBreakFixtures({
          stress: mod.getBreakUiStressRows(breakMode) ?? [],
          radar: mod.getBreakUiRadarItems(breakMode) ?? [],
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [breakMode]);

  // Independent Stress 360° fetch lifecycle
  useEffect(() => {
    const controller = new AbortController();
    const base = getApiBaseUrl();
    const params = new URLSearchParams({
      includeIndustrial: includeIndustrial ? 'true' : 'false',
      includeSuppressed: 'true',
    });
    if (normalizedSearch) {
      params.set('search', normalizedSearch);
    }

    setIsStressLoading(true);
    setStressError(null);

    fetch(`${base}/api/suburbs/stress?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((payload) => {
        if (controller.signal.aborted) return;
        setStressSnapshot((payload as { data?: SuburbStressSnapshot }).data ?? null);
        setIsStressLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setStressError('Suburb stress benchmarks could not be loaded right now. Please try again.');
        setIsStressLoading(false);
      });

    return () => controller.abort();
  }, [includeIndustrial, normalizedSearch, stressRetryNonce]);

  // Independent Acquisition Radar fetch lifecycle (never re-fetched on Stress filter toggles)
  useEffect(() => {
    const controller = new AbortController();
    const base = getApiBaseUrl();

    setIsRadarLoading(true);
    setRadarError(null);

    fetch(`${base}/api/planning/acquisition-radar/preview`, {
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((payload) => {
        if (controller.signal.aborted) return;
        setRadarResult((payload as { data?: AcquisitionRadarResult }).data ?? null);
        setIsRadarLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRadarError('Acquisition radar preview could not be loaded right now. Please try again.');
        setIsRadarLoading(false);
      });

    return () => controller.abort();
  }, [radarRetryNonce]);

  const activeIsLoading = activeTab === 'stress' ? isStressLoading : isRadarLoading;
  const activeError = activeTab === 'stress' ? stressError : radarError;

  const handleRetryActiveTab = () => {
    if (activeTab === 'stress') {
      setStressRetryNonce((n) => n + 1);
    } else {
      setRadarRetryNonce((n) => n + 1);
    }
  };

  const handleRetryStress = () => {
    setStressRetryNonce((n) => n + 1);
  };

  const displayedStressRows = useMemo<SuburbStressRow[]>(() => {
    if (breakFixtures !== null) {
      if (!normalizedSearch) return breakFixtures.stress;
      const needle = normalizedSearch.toLowerCase();
      return breakFixtures.stress.filter((row) => row.suburb.toLowerCase().includes(needle));
    }
    return stressSnapshot?.rows ?? [];
  }, [breakFixtures, stressSnapshot, normalizedSearch]);

  const displayedRadarItems = useMemo<AcquisitionRadarItem[]>(() => {
    const baseItems = breakFixtures !== null ? breakFixtures.radar : (radarResult?.items ?? []);
    if (!normalizedSearch) return baseItems;
    const needle = normalizedSearch.toLowerCase();
    return baseItems.filter((item) => item.suburb.toLowerCase().includes(needle));
  }, [breakFixtures, radarResult, normalizedSearch]);

  const activeTotal = activeTab === 'stress' ? displayedStressRows.length : displayedRadarItems.length;
  const maxPage = Math.max(0, Math.ceil(activeTotal / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pagedStressRows = displayedStressRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const pagedRadarItems = displayedRadarItems.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  return (
    <section
      aria-label="Infrastructure Stress and Acquisition Radar"
      className="rounded-xl border border-border-default bg-elevated overflow-hidden"
    >
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-fg-primary">
            Suburb Infrastructure Stress &amp; Acquisition Radar
          </h2>
          <p className="text-xs text-fg-secondary">
            Includes suburbs with 200 or more properties · very small suburbs (fewer than 5 properties) hidden for privacy · industrial areas separated by default
          </p>
        </div>

        <div
          className="inline-flex rounded-lg border border-border-default bg-muted p-0.5 shrink-0"
          role="tablist"
          aria-label="Intelligence views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stress'}
            onClick={() => {
              setActiveTab('stress');
              setPage(0);
            }}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTab === 'stress'
                ? 'bg-primary-fill text-fg-on-primary'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Stress 360°</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'radar'}
            onClick={() => {
              setActiveTab('radar');
              setPage(0);
            }}
            className={cn(
              'min-h-[44px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              activeTab === 'radar'
                ? 'bg-primary-fill text-fg-on-primary'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Acquisition Radar</span>
          </button>
        </div>
      </div>

      {/* Active Search Filter Banner */}
      {normalizedSearch && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-primary-tint/40 border-b border-border-default text-xs text-fg-primary"
          role="status"
          aria-live="polite"
        >
          <span>
            Filtering intelligence by suburb search:{' '}
            <strong className="font-semibold">{normalizedSearch}</strong>
          </span>
          {onClearSearch && (
            <button
              type="button"
              onClick={onClearSearch}
              className="min-h-[44px] px-3 rounded-md border border-border-control bg-elevated text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Clear search</span>
            </button>
          )}
        </div>
      )}

      {/* Controls Bar */}
      {activeTab === 'stress' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <span className="tabular-nums">
            Showing {pluralize(displayedStressRows.length, 'suburb', 'suburbs')}
            {stressSnapshot ? ` · ${stressSnapshot.quarantinedCount} industrial areas separated` : ''}
          </span>
          <label className="inline-flex min-h-6 items-center gap-2 cursor-pointer text-fg-primary">
            <input
              type="checkbox"
              checked={includeIndustrial}
              onChange={(e) => setIncludeIndustrial(e.target.checked)}
              className="h-6 w-6 rounded border-border-control"
            />
            <span>Include quarantined industrial bulk suburbs</span>
          </label>
        </div>
      )}

      {activeTab === 'radar' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-muted/60 border-b border-border-default text-xs text-fg-secondary">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live'
                ? 'Live cross-layer municipal joins not yet active'
                : 'Public preview: top 3 opportunity pockets per suburb'}
            </span>
          </span>
          <span className="tabular-nums">
            {pluralize(displayedRadarItems.length, 'signal', 'signals')}
          </span>
        </div>
      )}

      {/* Body */}
      <div className="overflow-x-auto">
        {activeIsLoading && breakMode === 'live' ? (
          <div
            className="p-4 space-y-2"
            role="status"
            aria-busy="true"
            aria-label={activeTab === 'stress' ? 'Loading suburb stress benchmarks' : 'Loading acquisition radar preview'}
          >
            {Array.from({ length: 5 }, (_, idx) => (
              <div key={idx} className="h-9 w-full rounded bg-muted animate-pulse" />
            ))}
          </div>
        ) : activeError && breakMode === 'live' ? (
          <div
            className="p-6 text-xs text-state-error flex flex-wrap items-center justify-between gap-3"
            role="alert"
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{activeError}</span>
            </div>
            <button
              type="button"
              onClick={handleRetryActiveTab}
              className="min-h-[44px] px-3.5 rounded-md border border-state-error-border bg-elevated text-state-error hover:bg-state-error-bg inline-flex items-center gap-1.5 font-medium shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : activeTab === 'stress' ? (
          stressSnapshot?.provenance === 'upstream-unavailable' && breakMode === 'live' ? (
            <div
              className="p-6 text-xs text-state-warning flex flex-wrap items-center justify-between gap-3 bg-state-warning-bg"
              role="status"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatStressUnavailableReason(stressSnapshot.unavailableReason)} No fallback
                  valuation estimates are shown.
                </span>
              </div>
              <button
                type="button"
                onClick={handleRetryStress}
                className="min-h-[44px] px-3.5 rounded-md border border-state-warning-border bg-elevated text-state-warning hover:bg-muted inline-flex items-center gap-1.5 font-medium shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : pagedStressRows.length === 0 ? (
            <div className="p-6 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
              <span>
                {normalizedSearch
                  ? `No suburbs matching "${normalizedSearch}" were found in the infrastructure stress benchmarks.`
                  : 'No suburb stress benchmarks are currently available.'}
              </span>
              {normalizedSearch && onClearSearch && (
                <button
                  type="button"
                  onClick={onClearSearch}
                  className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <table
              aria-label="Suburb infrastructure stress benchmarks"
              className="w-full text-left border-collapse text-xs"
            >
              <thead>
                <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                  <th scope="col" className="py-2.5 px-4 font-semibold">Suburb</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Properties</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">2025 Median Value</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">2022–2025 Change</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold text-right">Service requests per 100 properties</th>
                  <th scope="col" className="py-2.5 px-4 font-semibold text-right">Stress</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {pagedStressRows.map((row) => (
                  <tr key={row.suburb} className="hover:bg-muted/40 transition-colors">
                    <td className="py-2.5 px-4 max-w-[260px]">
                      <div className="font-medium text-fg-primary truncate" title={row.suburb}>
                        {row.suburb}
                      </div>
                      {row.suppressed && (
                        <span className="inline-block mt-0.5 text-[10px] text-state-warning whitespace-nowrap">
                          Hidden (fewer than 5 properties)
                        </span>
                      )}
                      {row.industrialQuarantined && (
                        <span className="inline-block mt-0.5 text-[10px] text-fg-secondary whitespace-nowrap">
                          Industrial area
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {row.propertyCount.toLocaleString('en-ZA')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {row.suppressed ? '—' : formatZar(row.gv2025MedianZar)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {row.gvDeltaPct === null ? '—' : `${row.gvDeltaPct >= 0 ? '+' : ''}${row.gvDeltaPct.toFixed(1)}%`}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                      {row.c3Per100Properties === null ? '—' : row.c3Per100Properties.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border tabular-nums',
                          row.stressTier === 'UNSCORED'
                            ? 'bg-muted text-fg-secondary border-border-control'
                            : row.stressTier === 'HIGH'
                              ? 'bg-state-error-bg text-state-error border-state-error-border'
                              : row.stressTier === 'ELEVATED' || row.stressTier === 'SUPPRESSED'
                                ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                                : 'bg-muted text-fg-secondary border-border-control',
                        )}
                      >
                        {row.stressScore !== null ? `${row.stressScore} · ${row.stressTier}` : row.stressTier}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : radarResult?.dataStatus === 'upstream-unavailable' && breakMode === 'live' ? (
          <div className="p-6 text-xs text-state-warning flex items-center gap-2 bg-state-warning-bg" role="status">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {radarResult.disclaimer ||
                'Acquisition Radar is currently unavailable — live cross-layer joins against City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records are not yet active. No fallback rankings are shown.'}
            </span>
          </div>
        ) : pagedRadarItems.length === 0 ? (
          <div className="p-6 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
            <span>
              {normalizedSearch
                ? `No acquisition or disposal preview signals match "${normalizedSearch}".`
                : 'No acquisition or disposal preview signals are currently available.'}
            </span>
            {normalizedSearch && onClearSearch && (
              <button
                type="button"
                onClick={onClearSearch}
                className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary hover:bg-muted inline-flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <table
            aria-label="Acquisition and disposal radar opportunities"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-border-default bg-muted text-fg-secondary uppercase tracking-wider text-[10px]">
                <th scope="col" className="py-2.5 px-4 font-semibold">Precinct</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Zone</th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-right">Pipeline 12m</th>
                <th scope="col" className="py-2.5 px-3 font-semibold text-right">Spare MVA</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Grid Status</th>
                <th scope="col" className="py-2.5 px-4 font-semibold text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {pagedRadarItems.map((item) => (
                <tr key={item.id} className="hover:bg-muted/40 transition-colors">
                  <td className="py-2.5 px-4 max-w-[280px]">
                    <div className="font-medium text-fg-primary truncate" title={item.label}>
                      {item.label}
                    </div>
                    <div className="text-[10px] text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span>{item.suburb}</span>
                      {item.udzEligible && (
                        <span className="px-1.5 py-0.5 rounded bg-state-info-bg text-state-info border border-state-info-border whitespace-nowrap">
                          SARS Section 13quat UDZ
                        </span>
                      )}
                      {item.disposalActive && (
                        <span className="px-1.5 py-0.5 rounded bg-state-success-bg text-state-success border border-state-success-border whitespace-nowrap">
                          City Disposal
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-fg-primary whitespace-nowrap">
                    {item.zoningBand}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                    {item.pipelineCases12m.toLocaleString('en-ZA')}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-primary">
                    {item.substationSpareMva === null ? '—' : `${item.substationSpareMva.toFixed(1)} MVA`}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span
                      className={cn(
                        'inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold border',
                        item.energizableStatus === 'ENERGIZABLE'
                          ? 'bg-state-success-bg text-state-success border-state-success-border'
                          : item.energizableStatus === 'CONSTRAINED'
                            ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                            : 'bg-muted text-fg-secondary border-border-control',
                      )}
                    >
                      {item.energizableStatus}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-fg-primary">
                    {item.radarScore}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination when > PAGE_SIZE (e.g. 1,000-row break-ui stress fixture) */}
      {maxPage > 0 && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 border-t border-border-default text-xs text-fg-secondary">
          <span className="tabular-nums">
            Page {safePage + 1} of {maxPage + 1}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= maxPage}
              onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
              className="min-h-[44px] px-3 rounded-md border border-border-control text-fg-primary disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Attribution Footer */}
      <div className="px-4 py-2.5 border-t border-border-default text-[10px] text-fg-secondary leading-relaxed">
        {activeTab === 'stress'
          ? 'Source: City of Cape Town Open Data Portal (2022 and 2025 Valuation Rolls). C3 service request and municipal arrears stress scoring awaits live joins; suburbs display UNSCORED until those feeds are connected. No fallback valuation figures are shown when the municipal service is unavailable.'
          : 'Acquisition Radar is currently unavailable while live cross-layer joins against City of Cape Town valuation roll, development pipeline, SARS Section 13quat UDZ, property disposal, and substation capacity records are pending. No fallback rankings or Deeds Office title or ownership data is implied.'}
      </div>

      {/* Dev-only break-ui toggle (completely tree-shaken in production builds) */}
      {Boolean(import.meta.env?.DEV) && (
        <div
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 rounded-full border border-border-control bg-elevated px-2 py-1 shadow-sm text-[11px]"
          role="group"
          aria-label="Dev break-ui data mode"
        >
          {BREAK_MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setBreakMode(m);
                setPage(0);
              }}
              className={cn(
                'min-h-[44px] px-3 py-1 rounded-full cursor-pointer font-medium',
                breakMode === m
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {m}
            </button>
          ))}
        </div>
      )}
    </section>
  );
};
