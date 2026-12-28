/**
 * ============================================================
 * FILE: src/pages/SolarCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/solar) exposing CapeWise's Cape Town SSEG solar
 *   payback, suburb ROI screening, and Cash-for-Power tariff comparator
 *   under .public-editorial styling without requiring authentication.
 *
 * RESPONSIBILITIES:
 *   - Hydrate and sync ?suburb=&plan= query parameters for shareable links
 *   - Load suburb solar screening metrics from GET /api/solar/screening
 *   - Load published Cape Town & Eskom tariff plans from GET /api/solar/tariffs/plans
 *   - Render instant payback range, annual ROI teaser, and SSEG feed-in summary
 *   - Render blurred interval dispatch & battery modeling preview with Sign-Up CTA
 *     and one-click CommercialSnapshotCheckoutModal trigger (R199 / R450)
 *
 * ARCHITECTURE ROLE:
 *   Public lazy-loaded page route ('/solar') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SolarCalculatorPage (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/publicCalculatorsUrl
 *   - @/types/solarDispatch (TariffPlan)
 *   - @/components/public/CalculatorPaywallPreview
 *   - @/components/public/PublicCalculatorCrossLinks
 *
 * DATA FLOW:
 *   Input: Suburb selection + tariff plan selection (or ?suburb=&plan= URL params)
 *   Output: Live solar payback & SSEG tariff comparison + blurred dispatch paywall
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/solar).
 *
 * AI AGENT NOTES:
 *   - Keep POST /api/solar/dispatch/compare authenticated; only consume public GET endpoints.
 *   - Never import MapLibre or heavy GIS vendor chunks into this public route.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Sun,
  Zap,
  Clock,
  Leaf,
  AlertCircle,
  RefreshCw,
  Share2,
  Link as LinkIcon,
  CheckCircle2,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  buildSolarSearchParams,
  parseSolarQueryParams,
} from '@/utils/publicCalculatorsUrl';
import type { TariffPlan } from '@/types/solarDispatch';
import {
  CalculatorPaywallPreview,
  type BlurredPreviewRow,
} from '@/components/public/CalculatorPaywallPreview';
import { PublicCalculatorCrossLinks } from '@/components/public/PublicCalculatorCrossLinks';

interface SuburbScreeningMetric {
  suburbId: string;
  suburbName: string;
  centroid: [number, number];
  metric: 'roi' | 'capacity' | 'payback' | 'co2';
  value: number;
  unit: string;
  provenance: string;
  sourceCitation: string;
  tileVersion: string;
}

interface SuburbSolarSummary {
  suburbId: string;
  suburbName: string;
  roiZarPerYr: number | null;
  paybackYears: number | null;
  capacityKwp: number | null;
  co2TonnesPerYr: number | null;
  sourceCitation: string;
  tileVersion: string;
}

const SOLAR_BLURRED_PREVIEW_ROWS: readonly BlurredPreviewRow[] = [
  {
    label: '8,760-Hour Interval Dispatch Simulation',
    value: 'Locked',
    detail: 'Hourly PV yield vs load curve across Cape Town winter/summer seasons',
  },
  {
    label: 'Battery Sizing & Load-Shedding Resilience',
    value: 'Locked',
    detail: '5 kWh vs 10 kWh vs 15 kWh State-of-Charge cycling and payback sensitivity',
  },
  {
    label: 'Two-Branch CoCT vs Eskom Cashflow Model',
    value: 'Locked',
    detail: '20-year NPV, tariff escalation curves, and export credit reconciliation',
  },
];

function formatTariffRateSummary(plan: TariffPlan): string {
  if (!plan.isTimeOfUse && typeof plan.flatEnergyRateZarPerKwh === 'number') {
    return `R ${plan.flatEnergyRateZarPerKwh.toFixed(2)} / kWh flat`;
  }
  if (plan.highDemandTouRates) {
    return `Peak R ${plan.highDemandTouRates.peakRateZarPerKwh.toFixed(2)} · Off-Peak R ${plan.highDemandTouRates.offPeakRateZarPerKwh.toFixed(2)} / kWh`;
  }
  return 'Time-of-Use schedule';
}

export const SolarCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Solar Cash-for-Power & SSEG Payback Calculator — CapeWise GIS',
    description:
      'Compare City of Cape Town SSEG Cash-for-Power feed-in tariffs, suburb solar ROI, and estimated payback periods across Cape Town suburbs without signing in.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = parseSolarQueryParams(searchParams);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<SuburbScreeningMetric[]>([]);
  const [plans, setPlans] = useState<TariffPlan[]>([]);
  const [selectedSuburbId, setSelectedSuburbId] = useState(initialQuery.suburb);
  const [selectedPlanId, setSelectedPlanId] = useState(initialQuery.plan);
  const [optionalErf, setOptionalErf] = useState('');
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  const loadSolarData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [screeningResp, plansResp] = await Promise.all([
        fetch(resolveApiUrl('/api/solar/screening'), { signal }),
        fetch(resolveApiUrl('/api/solar/tariffs/plans'), { signal }),
      ]);

      const screeningJson = await screeningResp.json().catch(() => ({}));
      const plansJson = await plansResp.json().catch(() => ({}));

      if (!screeningResp.ok) {
        throw new Error(
          screeningJson?.error || `Failed to load solar screening metrics (HTTP ${screeningResp.status}).`
        );
      }
      if (!plansResp.ok) {
        throw new Error(
          plansJson?.error || `Failed to load Cape Town solar tariff plans (HTTP ${plansResp.status}).`
        );
      }

      const loadedMetrics = Array.isArray(screeningJson?.metrics)
        ? (screeningJson.metrics as SuburbScreeningMetric[])
        : [];
      const loadedPlans = Array.isArray(plansJson?.plans)
        ? (plansJson.plans as TariffPlan[])
        : [];

      setMetrics(loadedMetrics);
      setPlans(loadedPlans);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to load Cape Town solar screening and tariff data.'
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSolarData(controller.signal);
    return () => controller.abort();
  }, [loadSolarData]);

  const suburbSummaries = useMemo<SuburbSolarSummary[]>(() => {
    const map = new Map<string, SuburbSolarSummary>();
    for (const row of metrics) {
      const key = row.suburbId;
      let existing = map.get(key);
      if (!existing) {
        existing = {
          suburbId: row.suburbId,
          suburbName: row.suburbName,
          roiZarPerYr: null,
          paybackYears: null,
          capacityKwp: null,
          co2TonnesPerYr: null,
          sourceCitation: row.sourceCitation,
          tileVersion: row.tileVersion,
        };
        map.set(key, existing);
      }
      if (row.metric === 'roi') existing.roiZarPerYr = row.value;
      if (row.metric === 'payback') existing.paybackYears = row.value;
      if (row.metric === 'capacity') existing.capacityKwp = row.value;
      if (row.metric === 'co2') existing.co2TonnesPerYr = row.value;
    }
    return Array.from(map.values()).sort((a, b) => a.suburbName.localeCompare(b.suburbName));
  }, [metrics]);

  // Resolve active suburb (match by id or name from ?suburb=, else default to first loaded suburb)
  const activeSuburb = useMemo(() => {
    if (suburbSummaries.length === 0) return null;
    if (selectedSuburbId) {
      const lower = selectedSuburbId.toLowerCase();
      const matched = suburbSummaries.find(
        (s) => s.suburbId.toLowerCase() === lower || s.suburbName.toLowerCase() === lower
      );
      if (matched) return matched;
    }
    return suburbSummaries[0];
  }, [suburbSummaries, selectedSuburbId]);

  const activePlan = useMemo(() => {
    if (plans.length === 0) return null;
    if (selectedPlanId) {
      const matched = plans.find((p) => p.id === selectedPlanId);
      if (matched) return matched;
    }
    return plans.find((p) => p.distributor === 'CITY_OF_CAPE_TOWN') || plans[0];
  }, [plans, selectedPlanId]);

  const syncUrl = useCallback(
    (suburbId: string, planId: string) => {
      const next = buildSolarSearchParams({ suburb: suburbId, plan: planId });
      setSearchParams(
        (prev) => (prev.toString() === next.toString() ? prev : next),
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const handleSuburbChange = (nextSuburbId: string) => {
    setSelectedSuburbId(nextSuburbId);
    syncUrl(nextSuburbId, activePlan?.id || selectedPlanId);
  };

  const handlePlanChange = (nextPlanId: string) => {
    setSelectedPlanId(nextPlanId);
    syncUrl(activeSuburb?.suburbId || selectedSuburbId, nextPlanId);
  };

  const handleCopyShareLink = async () => {
    const params = buildSolarSearchParams({
      suburb: activeSuburb?.suburbId || selectedSuburbId,
      plan: activePlan?.id || selectedPlanId,
    });
    const shareUrl = `${window.location.origin}/solar${
      params.toString() ? `?${params.toString()}` : ''
    }`;
    try {
      await navigator.clipboard?.writeText(shareUrl);
      setShareStatus('Shareable link copied to clipboard.');
    } catch {
      setShareStatus(`Share link ready: ${shareUrl}`);
    }
  };

  const paybackRangeLabel = useMemo(() => {
    if (!activeSuburb || activeSuburb.paybackYears === null) return '—';
    const low = Math.max(1.5, activeSuburb.paybackYears * 0.88);
    const high = activeSuburb.paybackYears * 1.12;
    return `${low.toFixed(1)} – ${high.toFixed(1)} yrs`;
  }, [activeSuburb]);

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 sm:py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Solar Payback &amp; SSEG Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Sun className="w-4 h-4" aria-hidden="true" />
            Free Public Solar Tool · CoCT SSEG Cash-for-Power
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Solar Payback &amp; Tariff Calculator
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Compare suburb-level rooftop solar ROI, estimated payback ranges, and City of Cape Town
            Small-Scale Embedded Generation (SSEG) Cash-for-Power feed-in tariffs—no sign-in
            required.
          </p>
        </header>

        {/* Suburb & Tariff Selector */}
        <section
          aria-labelledby="solar-controls-heading"
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="solar-controls-heading" className="text-lg font-bold text-surface-50">
              Select Cape Town Suburb &amp; Tariff Tier
            </h2>
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Share2 className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
              Copy Share Link
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="solar-suburb-select" className="block text-xs font-semibold text-surface-200">
                Cape Town Suburb
              </label>
              <select
                id="solar-suburb-select"
                value={activeSuburb?.suburbId || ''}
                onChange={(e) => handleSuburbChange(e.target.value)}
                disabled={loading || suburbSummaries.length === 0}
                className="w-full min-h-[44px] rounded-xl border border-surface-700 bg-surface-950 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {suburbSummaries.map((item) => (
                  <option key={item.suburbId} value={item.suburbId}>
                    {item.suburbName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="solar-plan-select" className="block text-xs font-semibold text-surface-200">
                Electricity Tariff Plan
              </label>
              <select
                id="solar-plan-select"
                value={activePlan?.id || ''}
                onChange={(e) => handlePlanChange(e.target.value)}
                disabled={loading || plans.length === 0}
                className="w-full min-h-[44px] rounded-xl border border-surface-700 bg-surface-950 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.tariffName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="solar-erf-input" className="block text-xs font-semibold text-surface-200">
                Erf Number (optional for dossier)
              </label>
              <input
                id="solar-erf-input"
                type="text"
                value={optionalErf}
                onChange={(e) => setOptionalErf(e.target.value)}
                placeholder="e.g. 55443"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
          </div>

          {shareStatus && (
            <p role="status" aria-live="polite" className="text-xs text-primary-400 font-medium">
              {shareStatus}
            </p>
          )}

          {loading && (
            <div role="status" aria-live="polite" className="flex items-center gap-2 text-xs text-surface-300">
              <RefreshCw className="h-4 w-4 animate-spin text-primary-400" aria-hidden="true" />
              Loading live Cape Town solar screening metrics and SSEG tariff schedules…
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-surface-100">{errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => void loadSolarData()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-900 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          )}
        </section>

        {/* Instant Teaser Result Above the Fold */}
        {activeSuburb && (
          <section
            aria-labelledby="solar-teaser-heading"
            className="rounded-2xl border border-primary-500/30 bg-surface-900 p-6 sm:p-8 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Suburb Screening Snapshot · {activeSuburb.tileVersion}
                </p>
                <h2 id="solar-teaser-heading" className="text-2xl font-extrabold text-surface-50">
                  {activeSuburb.suburbName}
                </h2>
              </div>
              {activePlan && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-700 bg-surface-950 px-3 py-1 text-xs font-semibold text-surface-200">
                  <CheckCircle2 className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
                  {activePlan.exportApproved
                    ? `SSEG Feed-in: R ${activePlan.exportTariffZarPerKwh.toFixed(2)}/kWh`
                    : 'SSEG Export Unapproved on Selected Plan'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-mono uppercase text-surface-300">
                  <Clock className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                  Payback Range
                </p>
                <p className="text-xl font-extrabold font-mono text-surface-50">
                  {paybackRangeLabel}
                </p>
                <p className="text-[11px] text-surface-300">Indicative residential PV</p>
              </div>

              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-mono uppercase text-surface-300">
                  <Zap className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                  Annual ROI Teaser
                </p>
                <p className="text-xl font-extrabold font-mono text-state-success whitespace-nowrap">
                  {activeSuburb.roiZarPerYr !== null
                    ? activeSuburb.roiZarPerYr >= 1_000_000
                      ? `R ${(activeSuburb.roiZarPerYr / 1_000_000).toFixed(1)}M/yr`
                      : `R ${Math.round(activeSuburb.roiZarPerYr).toLocaleString('en-ZA')}/yr`
                    : '—'}
                </p>
                <p className="text-[11px] text-surface-300">Modelled annual bill offset</p>
              </div>

              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-mono uppercase text-surface-300">
                  <Sun className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                  Typical Capacity
                </p>
                <p className="text-xl font-extrabold font-mono text-surface-50">
                  {activeSuburb.capacityKwp !== null
                    ? `${activeSuburb.capacityKwp.toFixed(1)} kWp`
                    : '—'}
                </p>
                <p className="text-[11px] text-surface-300">Rooftop array benchmark</p>
              </div>

              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-mono uppercase text-surface-300">
                  <Leaf className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
                  CO₂ Offset
                </p>
                <p className="text-xl font-extrabold font-mono text-surface-50">
                  {activeSuburb.co2TonnesPerYr !== null
                    ? `${activeSuburb.co2TonnesPerYr.toFixed(1)} t/yr`
                    : '—'}
                </p>
                <p className="text-[11px] text-surface-300">Grid emissions avoided</p>
              </div>
            </div>

            {/* Active Tariff Plan Summary */}
            {activePlan && (
              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-2">
                <h3 className="text-sm font-bold text-surface-50">
                  Selected Plan: {activePlan.tariffName} ({activePlan.effectiveFiscalYear})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-surface-200">
                  <div>
                    <span className="text-surface-300 block">Import Energy Rate</span>
                    <span className="font-mono font-semibold text-surface-50">
                      {formatTariffRateSummary(activePlan)}
                    </span>
                  </div>
                  <div>
                    <span className="text-surface-300 block">SSEG Cash-for-Power Export</span>
                    <span className="font-mono font-semibold text-surface-50">
                      {activePlan.exportApproved
                        ? `R ${activePlan.exportTariffZarPerKwh.toFixed(2)} / kWh (approved)`
                        : 'R 0.00 / kWh (not enabled)'}
                    </span>
                  </div>
                  <div>
                    <span className="text-surface-300 block">Fixed Daily Service Charge</span>
                    <span className="font-mono font-semibold text-surface-50">
                      R {activePlan.fixedDailyChargeZar.toFixed(2)} / day (excl. VAT)
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-surface-300">{activePlan.sourceCitation}</p>
              </div>
            )}

            {/* All Tariff Plans Comparison */}
            {plans.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-surface-200 font-mono">
                  Cape Town &amp; Eskom SSEG Tariff Comparison
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {plans.map((plan) => {
                    const isSelected = plan.id === activePlan?.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => handlePlanChange(plan.id)}
                        className={`text-left min-h-[44px] rounded-xl border p-4 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isSelected
                            ? 'border-primary-500 bg-primary-500/10'
                            : 'border-surface-800 bg-surface-950 hover:border-surface-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-surface-50">{plan.tariffName}</span>
                          <span className="text-[11px] font-mono text-primary-400">
                            {plan.exportApproved
                              ? `Feed-in R ${plan.exportTariffZarPerKwh.toFixed(2)}`
                              : 'No export'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-mono text-surface-300">
                          {formatTariffRateSummary(plan)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="text-xs text-surface-300 leading-relaxed border-t border-surface-800 pt-4">
              Source: {activeSuburb.sourceCitation}
            </p>
          </section>
        )}

        {/* Blurred Paywall Preview + One-Click Dossier Checkout */}
        <CalculatorPaywallPreview
          heading="Unlock Hourly Interval Dispatch & Battery Comparison"
          description="Sign in to run full 8,760-hour solar + battery dispatch simulations and two-branch CoCT vs Eskom tariff modeling, or order a property dossier."
          previewRows={SOLAR_BLURRED_PREVIEW_ROWS}
          erfNumber={optionalErf.trim()}
          suburb={activeSuburb?.suburbName || ''}
          defaultProfile="TIER_2_FEASIBILITY"
        />

        <PublicCalculatorCrossLinks
          currentRoute="solar"
          disclaimer="Solar payback ranges and ROI figures are indicative suburb-level screening estimates derived from published City of Cape Town and Eskom tariff books. They do not constitute an engineering quotation, NERSA tariff ruling, or official CoCT SSEG installation approval."
        />
      </div>
    </div>
  );
};
