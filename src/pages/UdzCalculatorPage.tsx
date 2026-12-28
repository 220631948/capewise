/**
 * ============================================================
 * FILE: src/pages/UdzCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/udz) exposing CapeWise's SARS Section 13quat Urban
 *   Development Zone (UDZ) eligibility and first-year tax allowance
 *   calculator under .public-editorial styling without requiring login.
 *
 * RESPONSIBILITIES:
 *   - Hydrate and sync ?erf=&suburb= query parameters for shareable links
 *   - Load indicative UDZ polygons from GET /api/layers/udz
 *   - Resolve Cape Town erven via GET /api/commercial/lookup/erf with
 *     HTTP 409 suburb disambiguation and fail-closed 404/503 handling
 *   - Classify WGS84 [longitude, latitude] coordinates across Cape Town's
 *     three promulgated UDZ nodes with a prominent indicative-boundary notice
 *   - Display headline Section 13quat first-year allowance rate and render
 *     blurred multi-year amortization schedule behind Sign-Up / Checkout
 *
 * ARCHITECTURE ROLE:
 *   Public lazy-loaded page route ('/udz') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - UdzCalculatorPage (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/publicCalculatorsUrl
 *   - @/utils/udzPolygonCheck
 *   - @/components/public/CalculatorPaywallPreview
 *   - @/components/public/PublicCalculatorCrossLinks
 *
 * DATA FLOW:
 *   Input: Erf number + suburb (or quick Cape Town node preset) + GET /api/layers/udz
 *   Output: Indicative UDZ eligibility verdict + headline allowance + blurred schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/udz).
 *
 * AI AGENT NOTES:
 *   - Always render an explicit plain-text indicative-boundary disclaimer.
 *   - Never fabricate erf coordinates or zoning codes on 404/409/503 lookup failures.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Landmark,
  Search,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Share2,
  Link as LinkIcon,
  RefreshCw,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  buildErfSuburbSearchParams,
  parseErfSuburbParams,
} from '@/utils/publicCalculatorsUrl';
import {
  UDZ_QUICK_PRESETS,
  classifyPointAgainstUdzGeoJson,
  extractUdzFeatureSummaries,
  isValidWgs84Point,
  type UdzPointClassification,
} from '@/utils/udzPolygonCheck';
import {
  CalculatorPaywallPreview,
  type BlurredPreviewRow,
} from '@/components/public/CalculatorPaywallPreview';
import { PublicCalculatorCrossLinks } from '@/components/public/PublicCalculatorCrossLinks';

type UdzProjectType = 'new_erection' | 'refurbishment' | 'low_cost_residential';

interface UdzProjectRateMeta {
  id: UdzProjectType;
  label: string;
  yearOneRateLabel: string;
  scheduleHeadline: string;
  statutoryRef: string;
}

const UDZ_PROJECT_TYPES: readonly UdzProjectRateMeta[] = [
  {
    id: 'new_erection',
    label: 'New Erection / Extension',
    yearOneRateLabel: '20% Year 1',
    scheduleHeadline: '20% in Year 1 + 8% per annum for 10 succeeding years (11 years total)',
    statutoryRef: 'Income Tax Act Section 13quat(3)(a)',
  },
  {
    id: 'refurbishment',
    label: 'Refurbishment / Conversion',
    yearOneRateLabel: '20% Year 1',
    scheduleHeadline: '20% straight-line per annum over 5 years (100% total)',
    statutoryRef: 'Income Tax Act Section 13quat(3)(b)',
  },
  {
    id: 'low_cost_residential',
    label: 'Low-Cost Residential',
    yearOneRateLabel: '25% Year 1',
    scheduleHeadline: '25% in Year 1 + 13% for 5 years + 10% in Year 7 (7 years total)',
    statutoryRef: 'Income Tax Act Section 13quat(3A)(a)',
  },
];

const UDZ_BLURRED_PREVIEW_ROWS: readonly BlurredPreviewRow[] = [
  {
    label: 'Multi-Year Amortization Schedule (Years 1–11)',
    value: 'Locked',
    detail: 'Annual tax write-off, cumulative allowance, and remaining depreciable base',
  },
  {
    label: 'Corporate (27%) vs Individual (45%) Cash Tax Savings',
    value: 'Locked',
    detail: 'Net Present Value (NPV) of accelerated Section 13quat deductions',
  },
  {
    label: 'Developer Deemed-Cost Mode (55% New / 30% Refurb)',
    value: 'Locked',
    detail: 'Section 13quat(3) first-purchaser qualifying expenditure breakdown',
  },
];

interface ErfLookupParcel {
  erfNumber: string;
  suburb: string;
  coordinates?: [number, number] | null;
  zoning?: string | null;
}

export const UdzCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town SARS Section 13quat UDZ Tax Eligibility Checker — CapeWise GIS',
    description:
      'Check if a Cape Town erf or suburb falls inside an indicative Urban Development Zone (UDZ) and review headline SARS Section 13quat first-year tax allowances.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = parseErfSuburbParams(searchParams);

  const [udzGeoJson, setUdzGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [layerLoading, setLayerLoading] = useState(true);
  const [layerError, setLayerError] = useState<string | null>(null);

  const [erfInput, setErfInput] = useState(initialQuery.erf);
  const [suburbInput, setSuburbInput] = useState(initialQuery.suburb);
  const [projectType, setProjectType] = useState<UdzProjectType>('new_erection');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupRetryable, setLookupRetryable] = useState(false);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [checkedLabel, setCheckedLabel] = useState<string | null>(null);
  const [resolvedErf, setResolvedErf] = useState(initialQuery.erf);
  const [resolvedSuburb, setResolvedSuburb] = useState(initialQuery.suburb);
  const [classification, setClassification] = useState<UdzPointClassification | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  const activeRequestRef = useRef<AbortController | null>(null);
  const autoLookupTriggeredRef = useRef(false);

  const loadUdzLayer = useCallback(async (signal?: AbortSignal) => {
    setLayerLoading(true);
    setLayerError(null);
    try {
      const resp = await fetch(resolveApiUrl('/api/layers/udz'), { signal });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || data.type !== 'FeatureCollection') {
        throw new Error(`Unable to load Cape Town UDZ boundary layer (HTTP ${resp.status}).`);
      }
      setUdzGeoJson(data as GeoJSON.FeatureCollection);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setLayerError(
        err instanceof Error
          ? err.message
          : 'Unable to load indicative Cape Town UDZ boundaries.'
      );
    } finally {
      if (!signal?.aborted) {
        setLayerLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadUdzLayer(controller.signal);
    return () => controller.abort();
  }, [loadUdzLayer]);

  const zoneSummaries = useMemo(() => extractUdzFeatureSummaries(udzGeoJson), [udzGeoJson]);

  const syncUrlParams = useCallback(
    (erf: string, suburb: string) => {
      const next = buildErfSuburbSearchParams({ erf, suburb });
      setSearchParams(
        (prev) => (prev.toString() === next.toString() ? prev : next),
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const runErfUdzCheck = useCallback(
    async (targetErf: string, targetSuburb: string, geoJson: GeoJSON.FeatureCollection | null) => {
      const cleanErf = targetErf.trim();
      const cleanSuburb = targetSuburb.trim();
      if (!cleanErf) {
        setLookupError('Enter a Cape Town erf number or choose a quick Cape Town node below.');
        setLookupRetryable(false);
        return;
      }

      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;

      setLookupLoading(true);
      setLookupError(null);
      setLookupRetryable(false);
      setAmbiguousSuburbs([]);
      setClassification(null);
      syncUrlParams(cleanErf, cleanSuburb);

      try {
        const lookupUrl = resolveApiUrl(
          `/api/commercial/lookup/erf?erfNumber=${encodeURIComponent(cleanErf)}${
            cleanSuburb ? `&suburb=${encodeURIComponent(cleanSuburb)}` : ''
          }`
        );
        const resp = await fetch(lookupUrl, { signal: controller.signal });

        if (resp.status === 409) {
          const data = await resp.json().catch(() => ({}));
          const suburbs = Array.isArray(data?.suburbs)
            ? data.suburbs.map((s: unknown) => String(s)).filter(Boolean)
            : [];
          setAmbiguousSuburbs(suburbs);
          setLookupLoading(false);
          return;
        }

        if (resp.status === 404) {
          const data = await resp.json().catch(() => ({}));
          setLookupError(
            data?.code === 'ERF_NOT_FOUND_IN_SUBURB' && cleanSuburb
              ? `Erf ${cleanErf} was not found in ${cleanSuburb}. Clear the suburb or check the spelling.`
              : `Erf ${cleanErf} was not found in the City of Cape Town cadastre.`
          );
          setLookupRetryable(false);
          setLookupLoading(false);
          return;
        }

        if (!resp.ok) {
          const data = await resp.json().catch(() => ({}));
          setLookupError(
            data?.error ||
              'City of Cape Town cadastre lookup is temporarily unavailable. Please try again.'
          );
          setLookupRetryable(true);
          setLookupLoading(false);
          return;
        }

        const parcel = (await resp.json()) as ErfLookupParcel;
        if (!isValidWgs84Point(parcel.coordinates)) {
          setLookupError(
            'The resolved parcel record did not contain valid WGS84 coordinates for UDZ spatial classification.'
          );
          setLookupRetryable(false);
          setLookupLoading(false);
          return;
        }

        const nextErf = parcel.erfNumber || cleanErf;
        const nextSuburb = parcel.suburb || cleanSuburb;
        setResolvedErf(nextErf);
        setResolvedSuburb(nextSuburb);
        if (nextSuburb && nextSuburb !== cleanSuburb) {
          setSuburbInput(nextSuburb);
          syncUrlParams(nextErf, nextSuburb);
        }

        const result = classifyPointAgainstUdzGeoJson(parcel.coordinates, geoJson);
        setClassification(result);
        setCheckedLabel(`Erf ${nextErf}${nextSuburb ? ` · ${nextSuburb}` : ''}`);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLookupError(
          err instanceof Error ? err.message : 'Unable to complete UDZ eligibility lookup.'
        );
        setLookupRetryable(true);
      } finally {
        if (!controller.signal.aborted) {
          setLookupLoading(false);
        }
      }
    },
    [syncUrlParams]
  );

  // Auto-run erf lookup once the UDZ layer is loaded if ?erf= was provided in URL
  useEffect(() => {
    if (!udzGeoJson || autoLookupTriggeredRef.current) return;
    autoLookupTriggeredRef.current = true;
    if (initialQuery.erf) {
      void runErfUdzCheck(initialQuery.erf, initialQuery.suburb, udzGeoJson);
    }
  }, [udzGeoJson, initialQuery.erf, initialQuery.suburb, runErfUdzCheck]);

  useEffect(() => {
    return () => {
      activeRequestRef.current?.abort();
    };
  }, []);

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runErfUdzCheck(erfInput, suburbInput, udzGeoJson);
  };

  const handleQuickPresetCheck = (preset: (typeof UDZ_QUICK_PRESETS)[number]) => {
    if (!udzGeoJson) return;
    setLookupError(null);
    setAmbiguousSuburbs([]);
    setResolvedErf('');
    setResolvedSuburb(preset.suburb);
    setSuburbInput(preset.suburb);
    syncUrlParams('', preset.suburb);
    const result = classifyPointAgainstUdzGeoJson(preset.coordinates, udzGeoJson);
    setClassification(result);
    setCheckedLabel(preset.label);
  };

  const handleCopyShareLink = async () => {
    const shareUrl = `${window.location.origin}/udz${
      searchParams.toString() ? `?${searchParams.toString()}` : ''
    }`;
    try {
      await navigator.clipboard?.writeText(shareUrl);
      setShareStatus('Shareable link copied to clipboard.');
    } catch {
      setShareStatus(`Share link ready: ${shareUrl}`);
    }
  };

  const selectedProjectMeta =
    UDZ_PROJECT_TYPES.find((p) => p.id === projectType) || UDZ_PROJECT_TYPES[0];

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
        <span className="text-surface-200">SARS Section 13quat UDZ Checker</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Landmark className="w-4 h-4" aria-hidden="true" />
            Free Public Tax Incentive Tool · SARS Section 13quat
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town UDZ Tax Eligibility Calculator
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Check whether a Cape Town erf or development node falls inside an indicative Urban
            Development Zone (UDZ) under Section 13quat of the Income Tax Act No. 58 of 1962 and
            view headline first-year accelerated depreciation allowances.
          </p>
        </header>

        {/* Mandatory Indicative-Boundary Warning */}
        <div
          role="note"
          aria-label="Indicative UDZ boundary notice"
          className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 flex items-start gap-3"
        >
          <AlertTriangle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-xs text-surface-100 leading-relaxed">
            <p className="font-bold text-surface-50">Indicative Boundary Notice</p>
            <p>
              The Cape Town UDZ polygons used by this tool are indicative spatial approximations for
              preliminary screening only—not the official statutory demarcation. Always confirm
              eligibility against Government Gazette No. 26860, a municipal UDZ location
              certificate, and a registered SARS tax practitioner.
            </p>
          </div>
        </div>

        {/* Erf Search + Quick Node Check */}
        <section
          aria-labelledby="udz-search-heading"
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="udz-search-heading" className="text-lg font-bold text-surface-50">
              Check an Erf or Cape Town Node
            </h2>
            {(erfInput.trim() || suburbInput.trim()) && (
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Share2 className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                Copy Share Link
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
            <div className="sm:col-span-5 space-y-1.5">
              <label htmlFor="udz-erf-input" className="block text-xs font-semibold text-surface-200">
                City of Cape Town Erf Number
              </label>
              <input
                id="udz-erf-input"
                type="text"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 1029 or 14822"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-4 space-y-1.5">
              <label
                htmlFor="udz-suburb-input"
                className="block text-xs font-semibold text-surface-200"
              >
                Suburb (optional)
              </label>
              <input
                id="udz-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. Woodstock or Bellville"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={lookupLoading || layerLoading || !udzGeoJson}
                className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-700 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {lookupLoading ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                {lookupLoading ? 'Checking…' : 'Check UDZ'}
              </button>
            </div>
          </form>

          {/* Quick Cape Town Node Presets */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-surface-300">
              Or test a Cape Town node immediately:
            </p>
            <div className="flex flex-wrap gap-2">
              {UDZ_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!udzGeoJson}
                  onClick={() => handleQuickPresetCheck(preset)}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-700 bg-surface-950 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:border-primary-500/50 hover:bg-surface-800 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {shareStatus && (
            <p role="status" aria-live="polite" className="text-xs text-primary-400 font-medium">
              {shareStatus}
            </p>
          )}

          {layerError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-surface-100">{layerError}</p>
              </div>
              <button
                type="button"
                onClick={() => void loadUdzLayer()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-900 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry Layer
              </button>
            </div>
          )}

          {/* HTTP 409 Ambiguous Suburb Disambiguation */}
          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <HelpCircle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-surface-50">
                    Multiple suburbs match Erf {erfInput.trim()}
                  </h3>
                  <p className="text-xs text-surface-200">
                    Select the exact suburb before classifying against Cape Town UDZ boundaries:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburb) => (
                  <button
                    key={suburb}
                    type="button"
                    onClick={() => {
                      setSuburbInput(suburb);
                      setAmbiguousSuburbs([]);
                      void runErfUdzCheck(erfInput, suburb, udzGeoJson);
                    }}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-700 bg-surface-900 px-4 py-2 text-xs font-semibold text-surface-100 hover:border-primary-500/50 hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburb}
                  </button>
                ))}
              </div>
            </div>
          )}

          {lookupError && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-surface-100">{lookupError}</p>
              </div>
              {lookupRetryable && (
                <button
                  type="button"
                  onClick={() => void runErfUdzCheck(erfInput, suburbInput, udzGeoJson)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-900 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </button>
              )}
            </div>
          )}
        </section>

        {/* Instant Classification Result Above the Fold */}
        {classification && (
          <section
            aria-labelledby="udz-result-heading"
            className={`rounded-2xl border p-6 sm:p-8 space-y-5 ${
              classification.isEligible
                ? 'border-state-success/40 bg-surface-900'
                : 'border-surface-800 bg-surface-900'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  {checkedLabel || 'Checked Location'} · [{classification.coordinates[0].toFixed(4)},{' '}
                  {classification.coordinates[1].toFixed(4)}]
                </p>
                <div className="flex items-center gap-2.5">
                  {classification.isEligible ? (
                    <CheckCircle2 className="h-6 w-6 text-state-success shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-6 w-6 text-state-warning shrink-0" aria-hidden="true" />
                  )}
                  <h2 id="udz-result-heading" className="text-2xl font-extrabold text-surface-50">
                    {classification.isEligible
                      ? `Inside Indicative UDZ: ${classification.zoneName}`
                      : 'Outside Indicative Cape Town UDZ Boundaries'}
                  </h2>
                </div>
                <p className="text-sm text-surface-300">
                  {classification.isEligible
                    ? `${classification.description || ''} (${classification.subcouncils || 'City of Cape Town'})`
                    : `Approximately ${(classification.approxDistanceMeters / 1000).toFixed(2)} km from the nearest indicative UDZ boundary (${classification.nearestZoneName || 'Cape Town UDZ'}).`}
                </p>
              </div>

              {classification.isEligible && (
                <div className="rounded-xl border border-state-success/30 bg-state-success/10 px-4 py-3 text-right">
                  <p className="text-[11px] font-mono uppercase text-surface-200">
                    Headline First-Year Allowance
                  </p>
                  <p className="text-2xl font-extrabold font-mono text-state-success">
                    {selectedProjectMeta.yearOneRateLabel}
                  </p>
                </div>
              )}
            </div>

            {classification.isEligible && (
              <div className="space-y-3 border-t border-surface-800 pt-5">
                <h3 className="text-xs font-mono uppercase tracking-wider text-surface-200 font-bold">
                  Select Development Category (SARS Section 13quat)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {UDZ_PROJECT_TYPES.map((item) => {
                    const active = item.id === projectType;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setProjectType(item.id)}
                        className={`text-left min-h-[44px] rounded-xl border p-3.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          active
                            ? 'border-primary-500 bg-primary-500/10'
                            : 'border-surface-800 bg-surface-950 hover:border-surface-700'
                        }`}
                      >
                        <p className="text-sm font-bold text-surface-50">{item.label}</p>
                        <p className="text-xs font-mono text-primary-400 mt-0.5">
                          {item.yearOneRateLabel}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-surface-200 leading-relaxed">
                  <strong>{selectedProjectMeta.scheduleHeadline}</strong> ·{' '}
                  <span className="font-mono text-surface-300">
                    {selectedProjectMeta.statutoryRef}
                  </span>
                  . Land acquisition costs are excluded under Section 13quat(1).
                </p>
              </div>
            )}
          </section>
        )}

        {/* Cape Town's 3 Promulgated UDZ Nodes (from GET /api/layers/udz) */}
        <section aria-labelledby="udz-nodes-heading" className="space-y-3">
          <h2 id="udz-nodes-heading" className="text-lg font-bold text-surface-50">
            Cape Town&apos;s Three Promulgated UDZ Nodes
          </h2>
          {layerLoading ? (
            <p role="status" aria-live="polite" className="text-xs text-surface-300">
              Loading indicative Cape Town UDZ boundaries…
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {zoneSummaries.map((zone) => (
                <div
                  key={zone.id}
                  className="rounded-xl border border-surface-800 bg-surface-900 p-4 space-y-1.5"
                >
                  <p className="text-sm font-bold text-surface-50">{zone.name}</p>
                  <p className="text-[11px] font-mono text-primary-400">{zone.subcouncils}</p>
                  <p className="text-xs text-surface-300 leading-relaxed">{zone.description}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Blurred Paywall Preview + One-Click Dossier Checkout */}
        <CalculatorPaywallPreview
          heading="Unlock Full Multi-Year Section 13quat Amortization Table"
          description="Sign in to model exact capital expenditure schedules, corporate vs individual NPV savings, and developer deemed-cost rules—or order a sealed dossier."
          previewRows={UDZ_BLURRED_PREVIEW_ROWS}
          erfNumber={resolvedErf || erfInput.trim()}
          suburb={resolvedSuburb || suburbInput.trim()}
          defaultProfile="TIER_2_FEASIBILITY"
        />

        <PublicCalculatorCrossLinks
          currentRoute="udz"
          disclaimer="Indicative Urban Development Zone boundaries and Section 13quat allowance summaries are provided for preliminary screening only and do not constitute formal SARS tax advice or official municipal certification. Verify demarcation against Government Gazette No. 26860 and consult a registered tax practitioner."
        />
      </div>
    </div>
  );
};
