/**
 * ============================================================
 * FILE: src/pages/PublicHeritageScreenerPage.tsx
 * PURPOSE:
 *   Public route (/heritage) exposing CapeWise's unauthenticated City of
 *   Cape Town Heritage Protection Overlay Zone (HPOZ) and NHRA Section 34 /
 *   Section 38 screener under .public-editorial styling, with an inline
 *   conversion path to the R450 Tier 2 PermitWise dossier checkout modal.
 *
 * RESPONSIBILITIES:
 *   - Screen Cape Town parcels via GET /api/public/heritage/screen without sign-in
 *   - Hydrate and synchronize ?erf=, ?suburb=, ?yearBuilt=, and ?extent= URL params
 *   - Render tri-state HPOZ verdicts without ever claiming a parcel is heritage-clear
 *   - Surface NHRA Section 34 (60-year rule), NHRA Section 38 (>5,000 m² NID),
 *     Grade 1/2 FATAL_BLOCKER and Section 34 CONDITIONAL_GATE classifications
 *   - Render Eddy-style renovation risk callout with one-click CTA opening
 *     CommercialSnapshotCheckoutModal pre-selected to TIER_2_FEASIBILITY (R450)
 *   - Display verified source provenance, fallback notices, redacted Sea Point
 *     sample PDF link, getPopiaWarrantyNotice(), and HERITAGE_STATUTORY_DISCLAIMER
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public editorial page mounted at /heritage under PublicLayout.
 *   Never imports Turf.js or heavy GIS vendor chunks; lazy-loads checkout modal.
 *
 * KEY ELEMENTS:
 *   - PublicHeritageScreenerPage (exported functional component)
 *   - SAMPLE_HERITAGE_PRESETS
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Button
 *   - @/components/commercial/DossierTierComparisonTable (getPopiaWarrantyNotice, SAMPLE_SEA_POINT_PDF_HREF)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy-loaded)
 *   - @/services/planning/heritageDisclaimer (HERITAGE_STATUTORY_DISCLAIMER)
 *   - @/utils/heritageScreenerUrl
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: URL query params (?erf=, ?suburb=, ?yearBuilt=) and form inputs
 *   Output: Single-parcel advisory heritage screening and optional Tier 2 checkout handoff
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /heritage screener and R450 Tier 2 dossier conversion funnel.
 *
 * AI AGENT NOTES:
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve its standalone chunk.
 *   - Never import Turf.js or authenticated /app/heritage modules here.
 *   - Never label any parcel as heritage-clear; always display HERITAGE_STATUTORY_DISCLAIMER.
 * ============================================================
 */

import React, { Suspense, lazy, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  FileDown,
  Info,
  Landmark,
  Link as LinkIcon,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { AuthContext } from '@/contexts/AuthContext';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { HERITAGE_STATUTORY_DISCLAIMER } from '@/services/planning/heritageDisclaimer';
import {
  buildHeritageScreenerSearchParams,
  parseHeritageExtentM2,
  parseHeritageYearBuilt,
} from '@/utils/heritageScreenerUrl';
import { resolveApiUrl } from '@/utils/apiConfig';
import type { PublicHeritageScreenResponse } from '@/server/routes/publicHeritageRoute';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface HeritageSamplePreset {
  label: string;
  erf: string;
  suburb: string;
  yearBuilt: string;
  hint: string;
}

export const SAMPLE_HERITAGE_PRESETS: readonly HeritageSamplePreset[] = [
  {
    label: 'Erf 6721 · Cape Town CBD (1935)',
    erf: '6721',
    suburb: 'Cape Town CBD',
    yearBuilt: '1935',
    hint: 'Historic core + 60-year check',
  },
  {
    label: 'Erf 1029 · Retreat (1958)',
    erf: '1029',
    suburb: 'Cafda Village, Retreat',
    yearBuilt: '1958',
    hint: 'NHRA Section 34 trigger',
  },
  {
    label: 'Erf 3112 · Woodstock (1975)',
    erf: '3112',
    suburb: 'Woodstock',
    yearBuilt: '1975',
    hint: 'Post-1966 structure check',
  },
] as const;

interface ScreenRequestArgs {
  erf: string;
  suburb: string;
  yearBuilt: string;
  extentM2: string;
}

function formatVerdictHeading(verdict: PublicHeritageScreenResponse['assessment']['verdict']): string {
  switch (verdict) {
    case 'INSIDE_MAPPED_HPOZ':
      return 'Inside Mapped Heritage Protection Overlay Zone';
    case 'WITHIN_50M_BUFFER':
      return 'Within 50m Advisory Buffer of Mapped HPOZ';
    case 'OUTSIDE_MAPPED_EXTENT':
      return 'Outside Mapped HPOZ Extent (Not Heritage-Clear)';
    case 'REVIEW_REQUIRED':
      return 'Heritage Review Required';
    default:
      return 'Coverage Unverified — Manual Verification Required';
  }
}

export const PublicHeritageScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Heritage Overlay & Section 34 Screener — CapeWise GIS',
    description:
      'Screen Cape Town erven for Heritage Protection Overlay Zones (HPOZ), NHRA Section 34 60-year alteration permits, and Section 38 NID triggers before renovation or purchase.',
  });

  const auth = useContext(AuthContext);
  const user = auth?.user ?? null;
  const [searchParams, setSearchParams] = useSearchParams();

  const erfInputId = useId();
  const suburbInputId = useId();
  const yearBuiltInputId = useId();
  const extentInputId = useId();

  const initialErf = searchParams.get('erf')?.trim() || '';
  const initialSuburb = searchParams.get('suburb')?.trim() || '';
  const initialYearBuilt = parseHeritageYearBuilt(searchParams.get('yearBuilt'));
  const initialExtent = parseHeritageExtentM2(searchParams.get('extent'));

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [yearBuiltInput, setYearBuiltInput] = useState<string>(
    initialYearBuilt !== undefined ? String(initialYearBuilt) : ''
  );
  const [extentInput, setExtentInput] = useState<string>(
    initialExtent !== undefined ? String(initialExtent) : ''
  );

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [result, setResult] = useState<PublicHeritageScreenResponse | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied'>('idle');
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);

  const activeRequestIdRef = useRef<number>(0);
  const didAutoHydrateRef = useRef<boolean>(false);

  const syncUrlParams = useCallback(
    (args: ScreenRequestArgs) => {
      const nextParams = buildHeritageScreenerSearchParams({
        erf: args.erf,
        suburb: args.suburb,
        yearBuilt: args.yearBuilt,
        extent: args.extentM2,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const runScreening = useCallback(
    async (args: ScreenRequestArgs, syncUrl: boolean = true) => {
      const trimmedErf = args.erf.trim();
      const trimmedSuburb = args.suburb.trim();
      const trimmedYear = args.yearBuilt.trim();
      const trimmedExtent = args.extentM2.trim();

      if (!trimmedErf) {
        setErrorMessage('Enter a Cape Town Erf number to run a heritage screening.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (trimmedYear && parseHeritageYearBuilt(trimmedYear) === undefined) {
        setErrorMessage('Enter a valid 4-digit construction year (for example, 1955).');
        return;
      }

      if (trimmedExtent && parseHeritageExtentM2(trimmedExtent) === undefined) {
        setErrorMessage('Enter a valid positive site extent in square metres.');
        return;
      }

      if (syncUrl) {
        syncUrlParams({
          erf: trimmedErf,
          suburb: trimmedSuburb,
          yearBuilt: trimmedYear,
          extentM2: trimmedExtent,
        });
      }

      const requestId = ++activeRequestIdRef.current;
      setIsLoading(true);
      setIsOffline(false);
      setErrorMessage(null);
      setAmbiguousSuburbs([]);

      try {
        const query = new URLSearchParams({ erf: trimmedErf });
        if (trimmedSuburb) query.set('suburb', trimmedSuburb);
        if (trimmedYear) query.set('yearBuilt', trimmedYear);
        if (trimmedExtent) query.set('extentM2', trimmedExtent);

        const response = await fetch(
          resolveApiUrl(`/api/public/heritage/screen?${query.toString()}`)
        );
        if (activeRequestIdRef.current !== requestId) return;

        let payload: Record<string, unknown> = {};
        try {
          payload = (await response.json()) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (response.status === 409) {
          const suburbs = Array.isArray(payload.suburbs)
            ? payload.suburbs.filter(
                (item): item is string => typeof item === 'string' && item.trim().length > 0
              )
            : [];
          setResult(null);
          if (suburbs.length > 0) {
            setAmbiguousSuburbs(suburbs);
          } else {
            setErrorMessage(
              'Multiple Cape Town suburbs match this Erf number. Enter a suburb and try again.'
            );
          }
          return;
        }

        if (!response.ok) {
          setResult(null);
          const apiError =
            typeof payload.error === 'string' && payload.error.trim()
              ? payload.error.trim()
              : 'Unable to complete heritage screening right now. Please try again.';
          setErrorMessage(apiError);
          return;
        }

        const typed = payload as unknown as PublicHeritageScreenResponse;
        setResult(typed);
        if (typed.parcel?.suburb && !trimmedSuburb) {
          setSuburbInput(typed.parcel.suburb);
          if (syncUrl) {
            syncUrlParams({
              erf: typed.parcel.erfNumber || trimmedErf,
              suburb: typed.parcel.suburb,
              yearBuilt: trimmedYear,
              extentM2: trimmedExtent,
            });
          }
        }
      } catch {
        if (activeRequestIdRef.current !== requestId) return;
        setResult(null);
        const offlineNow =
          typeof navigator !== 'undefined' && navigator.onLine === false;
        setIsOffline(offlineNow);
        setErrorMessage(
          offlineNow
            ? 'You appear to be offline. Reconnect to screen City of Cape Town heritage overlays.'
            : 'Unable to reach the heritage screening service. Please try again in a moment.'
        );
      } finally {
        if (activeRequestIdRef.current === requestId) {
          setIsLoading(false);
        }
      }
    },
    [syncUrlParams]
  );

  // Hydrate and auto-screen when a shareable ?erf= link is opened
  useEffect(() => {
    if (didAutoHydrateRef.current) return;
    didAutoHydrateRef.current = true;
    if (initialErf) {
      void runScreening(
        {
          erf: initialErf,
          suburb: initialSuburb,
          yearBuilt: initialYearBuilt !== undefined ? String(initialYearBuilt) : '',
          extentM2: initialExtent !== undefined ? String(initialExtent) : '',
        },
        false
      );
    }
  }, [initialErf, initialSuburb, initialYearBuilt, initialExtent, runScreening]);

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runScreening({
      erf: erfInput,
      suburb: suburbInput,
      yearBuilt: yearBuiltInput,
      extentM2: extentInput,
    });
  };

  const handlePresetClick = (preset: HeritageSamplePreset) => {
    setErfInput(preset.erf);
    setSuburbInput(preset.suburb);
    setYearBuiltInput(preset.yearBuilt);
    setExtentInput('');
    void runScreening({
      erf: preset.erf,
      suburb: preset.suburb,
      yearBuilt: preset.yearBuilt,
      extentM2: '',
    });
  };

  const handleSuburbSelect = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    setAmbiguousSuburbs([]);
    void runScreening({
      erf: erfInput,
      suburb: selectedSuburb,
      yearBuilt: yearBuiltInput,
      extentM2: extentInput,
    });
  };

  const handleCopyShareLink = async () => {
    const params = buildHeritageScreenerSearchParams({
      erf: erfInput,
      suburb: suburbInput,
      yearBuilt: yearBuiltInput,
      extent: extentInput,
    });
    const relPath = params.toString() ? `/heritage?${params.toString()}` : '/heritage';
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${relPath}` : relPath;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2500);
    } catch {
      setCopyStatus('idle');
    }
  };

  const popiaNotice = result?.popiaNotice ?? getPopiaWarrantyNotice();
  const statutoryDisclaimer = result?.disclaimer ?? HERITAGE_STATUTORY_DISCLAIMER;
  const isFatalBlocker = Boolean(result?.blockers.hasFatalBlocker);
  const verdictToneClasses =
    result?.assessment.verdict === 'INSIDE_MAPPED_HPOZ' || isFatalBlocker
      ? 'border-state-error/40 bg-state-error-bg text-surface-50'
      : result?.assessment.verdict === 'WITHIN_50M_BUFFER' ||
          result?.assessment.section34.section34Triggered
        ? 'border-state-warning/40 bg-state-warning-bg text-surface-50'
        : 'border-state-info/40 bg-state-info-bg text-surface-50';

  const checkoutErf = result?.parcel.erfNumber || erfInput.trim();
  const checkoutSuburb = result?.parcel.suburb || suburbInput.trim();

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Heritage Screener</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Landmark className="w-4 h-4" aria-hidden="true" />
            Free Public Heritage Tool · NHRA &amp; CoCT HPOZ
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Heritage &amp; Section 34 Screener
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Screen any Cape Town erf before you buy or renovate. Check live City of Cape Town
            Heritage Protection Overlay Zones (HPOZ), the 50m visual advisory buffer, NHRA
            Section 34 60-year alteration permits, and Section 38 development thresholds — no
            sign-in required.
          </p>
        </header>

        {/* Screening Input Card */}
        <section
          aria-labelledby="heritage-screener-form-heading"
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-5 shadow-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="heritage-screener-form-heading"
              className="text-base font-bold text-surface-50"
            >
              Screen a Cape Town Parcel
            </h2>
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-800 px-3 text-xs font-semibold text-surface-200 hover:bg-surface-700 hover:text-surface-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copyStatus === 'copied' ? 'Link Copied' : 'Copy Share Link'}</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
            <div className="sm:col-span-3 space-y-1.5">
              <label
                htmlFor={erfInputId}
                className="block text-xs font-semibold text-surface-200"
              >
                Erf Number <span className="text-state-error">*</span>
              </label>
              <input
                id={erfInputId}
                name="erf"
                type="text"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 6721"
                required
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-3 space-y-1.5">
              <label
                htmlFor={suburbInputId}
                className="block text-xs font-semibold text-surface-200"
              >
                Suburb (optional)
              </label>
              <input
                id={suburbInputId}
                name="suburb"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. Bo-Kaap"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-3 space-y-1.5">
              <label
                htmlFor={yearBuiltInputId}
                className="block text-xs font-semibold text-surface-200"
              >
                Year Built (Section 34)
              </label>
              <input
                id={yearBuiltInputId}
                name="yearBuilt"
                type="number"
                inputMode="numeric"
                min={1600}
                max={new Date().getFullYear() + 1}
                value={yearBuiltInput}
                onChange={(e) => setYearBuiltInput(e.target.value)}
                placeholder="e.g. 1955"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-3 space-y-1.5">
              <label
                htmlFor={extentInputId}
                className="block text-xs font-semibold text-surface-200"
              >
                Extent m² (optional)
              </label>
              <input
                id={extentInputId}
                name="extentM2"
                type="number"
                inputMode="numeric"
                min={1}
                value={extentInput}
                onChange={(e) => setExtentInput(e.target.value)}
                placeholder="e.g. 650"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-surface-300 font-medium">Quick examples:</span>
                {SAMPLE_HERITAGE_PRESETS.map((preset) => (
                  <button
                    key={preset.erf}
                    type="button"
                    onClick={() => handlePresetClick(preset)}
                    className="inline-flex min-h-[44px] items-center rounded-full border border-surface-700 bg-surface-800 px-3 text-xs font-medium text-surface-200 hover:border-primary-500/60 hover:text-primary-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <Button
                type="submit"
                disabled={isLoading}
                className="min-h-[44px] rounded-full bg-primary-600 hover:bg-primary-700 text-surface-50 font-bold px-6 text-sm shadow-lg shadow-primary-600/20 border-0 cursor-pointer flex items-center gap-2"
              >
                {isLoading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Screening...</span>
                  </>
                ) : (
                  <>
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>Screen Heritage Risk</span>
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* 409 Suburb Disambiguation */}
          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5 text-sm text-surface-50">
                <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Multiple suburbs match Erf {erfInput}.</p>
                  <p className="text-xs text-surface-200 mt-0.5">
                    Select the matching Cape Town suburb to complete the heritage screening:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburbOption) => (
                  <button
                    key={suburbOption}
                    type="button"
                    onClick={() => handleSuburbSelect(suburbOption)}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-700 bg-surface-900 px-3.5 text-xs font-semibold text-surface-100 hover:border-primary-500 hover:text-primary-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburbOption}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Error / Offline State */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error-bg p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-surface-50"
            >
              <div className="flex items-start gap-2.5">
                {isOffline ? (
                  <WifiOff className="w-4 h-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void runScreening({
                    erf: erfInput,
                    suburb: suburbInput,
                    yearBuilt: yearBuiltInput,
                    extentM2: extentInput,
                  })
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-900 px-3 text-xs font-semibold text-surface-100 hover:bg-surface-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          )}
        </section>

        {/* Screening Results */}
        {result && (
          <div className="space-y-6" aria-live="polite">
            {/* Eddy-style Renovation Deal-Killer Callout + R450 Tier 2 CTA */}
            {result.hasRenovationRiskTrigger && (
              <section
                aria-labelledby="renovation-risk-callout-heading"
                className={`rounded-2xl border p-6 space-y-4 ${
                  isFatalBlocker
                    ? 'border-state-error/50 bg-state-error-bg'
                    : 'border-state-warning/50 bg-state-warning-bg'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div className="space-y-2 max-w-2xl">
                    <div className="inline-flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider text-surface-100">
                      <AlertTriangle
                        className={`w-4 h-4 ${isFatalBlocker ? 'text-state-error' : 'text-state-warning'}`}
                        aria-hidden="true"
                      />
                      {isFatalBlocker
                        ? 'Renovation Deal-Killer: Statutory Heritage Fatal Blocker'
                        : 'Renovation Risk Alert: Heritage & Permit Approvals Likely'}
                    </div>
                    <h2
                      id="renovation-risk-callout-heading"
                      className="text-xl font-extrabold text-surface-50"
                    >
                      Erf {result.parcel.erfNumber} ({result.parcel.suburb}) triggers heritage
                      review before alterations
                    </h2>
                    <p className="text-sm text-surface-200 leading-relaxed">
                      Before committing to an offer or architectural drawings, confirm required
                      Heritage Western Cape (HWC) and City of Cape Town Environmental &amp; Heritage
                      Management (E&amp;HM) approvals, buildable envelope limits, and Section 42
                      departure blockers in a single sealed dossier.
                    </p>
                  </div>

                  <div className="flex flex-col gap-2 shrink-0">
                    <Button
                      type="button"
                      onClick={() => setCheckoutOpen(true)}
                      className="min-h-[44px] rounded-full bg-primary-600 hover:bg-primary-700 text-surface-50 font-bold px-5 text-sm shadow-lg border-0 cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <span>Order R450 Tier 2 Dossier</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Button>
                    <a
                      href={SAMPLE_SEA_POINT_PDF_HREF}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-surface-700 bg-surface-900/80 px-4 text-xs font-semibold text-surface-200 hover:text-primary-300 hover:border-primary-500/60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                      View Sample PDF (Sea Point)
                    </a>
                  </div>
                </div>
              </section>
            )}

            {/* Tri-State HPOZ Verdict Card */}
            <section
              aria-labelledby="hpoz-verdict-heading"
              className={`rounded-2xl border p-6 space-y-4 ${verdictToneClasses}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-surface-200">
                    HPOZ Spatial Verdict · Erf {result.parcel.erfNumber} · {result.parcel.suburb}
                  </p>
                  <h2 id="hpoz-verdict-heading" className="text-xl font-bold text-surface-50">
                    {formatVerdictHeading(result.assessment.verdict)}
                  </h2>
                </div>
                <span className="inline-flex items-center rounded-full border border-surface-700 bg-surface-900/80 px-3 py-1 text-xs font-mono font-bold text-surface-100">
                  {result.assessment.verdict}
                </span>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-surface-800 bg-surface-900/80 p-3">
                  <dt className="text-surface-300 uppercase font-mono">Precinct</dt>
                  <dd className="mt-1 font-semibold text-surface-50">
                    {result.assessment.zoneName || 'Outside mapped HPOZ extent'}
                  </dd>
                </div>
                <div className="rounded-xl border border-surface-800 bg-surface-900/80 p-3">
                  <dt className="text-surface-300 uppercase font-mono">Heritage Grading</dt>
                  <dd className="mt-1 font-semibold text-surface-50">
                    {result.assessment.grade || 'Not graded in mapped HPOZ layer'}
                  </dd>
                </div>
                <div className="rounded-xl border border-surface-800 bg-surface-900/80 p-3">
                  <dt className="text-surface-300 uppercase font-mono">Protection Tier</dt>
                  <dd className="mt-1 font-semibold text-surface-50">
                    {result.assessment.protectionTier || 'General NHRA Section 34'}
                  </dd>
                </div>
                <div className="rounded-xl border border-surface-800 bg-surface-900/80 p-3">
                  <dt className="text-surface-300 uppercase font-mono">Distance to HPOZ</dt>
                  <dd className="mt-1 font-semibold text-surface-50">
                    {result.assessment.distanceMeters >= 0
                      ? `${result.assessment.distanceMeters} m`
                      : 'Unavailable'}
                  </dd>
                </div>
              </dl>

              {result.assessment.proclamationGazette && (
                <p className="text-xs text-surface-200">
                  <span className="font-semibold text-surface-50">Gazette Reference:</span>{' '}
                  {result.assessment.proclamationGazette}
                </p>
              )}

              <p className="text-xs text-surface-200 leading-relaxed">
                {result.assessment.provenanceNote}
              </p>
            </section>

            {/* NHRA Section 34, Section 38 & Statutory Hard Blockers */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section
                aria-labelledby="section34-heading"
                className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 id="section34-heading" className="text-sm font-bold text-surface-50">
                    NHRA Section 34 (60-Year Rule)
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-mono font-bold whitespace-nowrap shrink-0 ${
                      result.assessment.section34.section34Triggered
                        ? 'bg-state-warning-bg text-state-warning border border-state-warning/40'
                        : 'bg-surface-800 text-surface-200 border border-surface-700'
                    }`}
                  >
                    {result.assessment.section34.section34Triggered
                      ? 'TRIGGERED (>= 60 YRS)'
                      : result.assessment.section34.source === 'unverified'
                        ? 'AGE UNVERIFIED'
                        : 'UNDER 60 YRS'}
                  </span>
                </div>
                <p className="text-xs text-surface-200 leading-relaxed">
                  {result.assessment.section34.advisoryNotice}
                </p>
                <p className="text-xs text-surface-300">
                  NHRA Section 34 applies province-wide to any structure older than 60 years,
                  regardless of whether the erf lies inside a mapped HPOZ.
                </p>
              </section>

              <section
                aria-labelledby="section38-heading"
                className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 id="section38-heading" className="text-sm font-bold text-surface-50">
                    NHRA Section 38 (NID &gt; 5,000 m²)
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-mono font-bold whitespace-nowrap shrink-0 ${
                      result.section38.triggered
                        ? 'bg-state-warning-bg text-state-warning border border-state-warning/40'
                        : 'bg-surface-800 text-surface-200 border border-surface-700'
                    }`}
                  >
                    {result.section38.triggered
                      ? 'NID REQUIRED'
                      : result.section38.extentM2 !== null
                        ? `${result.section38.extentM2.toLocaleString()} m²`
                        : 'EXTENT UNSET'}
                  </span>
                </div>
                <p className="text-xs text-surface-200 leading-relaxed">
                  {result.section38.notice}
                </p>
              </section>
            </div>

            {/* Statutory Hard-Blocker Classifications */}
            <section
              aria-labelledby="statutory-blockers-heading"
              className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="statutory-blockers-heading" className="text-sm font-bold text-surface-50">
                  PermitWise Statutory Blocker Classification
                </h3>
                <span className="text-xs font-mono text-surface-300">
                  {result.blockers.approvalPathway}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {result.blockers.findings.map((finding) => (
                  <div
                    key={finding.key}
                    className={`rounded-xl border p-4 space-y-1.5 ${
                      finding.active
                        ? finding.severity === 'FATAL_BLOCKER'
                          ? 'border-state-error/40 bg-state-error-bg'
                          : 'border-state-warning/40 bg-state-warning-bg'
                        : 'border-surface-800 bg-surface-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-surface-50">{finding.name}</span>
                      <span className="text-[11px] font-mono font-bold uppercase text-surface-200">
                        {finding.active ? finding.severity : 'NOT ACTIVE'}
                      </span>
                    </div>
                    <p className="text-xs text-surface-200 leading-relaxed">{finding.reason}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Required Statutory Approvals */}
            <section
              aria-labelledby="required-approvals-heading"
              className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3"
            >
              <h3 id="required-approvals-heading" className="text-sm font-bold text-surface-50">
                Required Statutory Approvals &amp; Next Steps
              </h3>
              <ul className="space-y-2 text-xs text-surface-200">
                {result.requiredApprovals.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2
                      className="w-4 h-4 text-primary-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* Verified Source Provenance & Fallback Notice */}
            <section
              aria-labelledby="provenance-heading"
              className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-primary-400" aria-hidden="true" />
                  <h3 id="provenance-heading" className="text-sm font-bold text-surface-50">
                    Verified Source Provenance
                  </h3>
                </div>
                <a
                  href={SAMPLE_SEA_POINT_PDF_HREF}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                  Download Redacted Sample PDF (Sea Point)
                </a>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
                <div className="rounded-lg border border-surface-800 bg-surface-800/50 p-3">
                  <dt className="text-surface-300">Data Source</dt>
                  <dd className="mt-1 text-surface-50 break-all">{result.provenance.dataSource}</dd>
                </div>
                <div className="rounded-lg border border-surface-800 bg-surface-800/50 p-3">
                  <dt className="text-surface-300">Dataset ID</dt>
                  <dd className="mt-1 text-surface-50 break-all">{result.provenance.datasetId}</dd>
                </div>
                <div className="rounded-lg border border-surface-800 bg-surface-800/50 p-3">
                  <dt className="text-surface-300">Version Date</dt>
                  <dd className="mt-1 text-surface-50">{result.provenance.datasetVersionDate}</dd>
                </div>
                <div className="rounded-lg border border-surface-800 bg-surface-800/50 p-3">
                  <dt className="text-surface-300">Retrieved At</dt>
                  <dd className="mt-1 text-surface-50 break-all">{result.provenance.retrievedAt}</dd>
                </div>
              </dl>

              {(result.provenance.dataSource === 'cct-hpoz-static-seed' ||
                result.provenance.liveFallbackReason) && (
                <div
                  role="status"
                  className="rounded-xl border border-state-info/40 bg-state-info-bg p-3.5 flex items-start gap-2.5 text-xs text-surface-100"
                >
                  <Info className="w-4 h-4 text-state-info shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">
                      Static Promulgated HPOZ Fallback Active (cct-hpoz-static-seed)
                    </p>
                    <p className="text-surface-200 mt-0.5">
                      Live City of Cape Town ODP_SPLIT_3 data was unavailable for this request;
                      evaluated against the 5 promulgated static HPOZ precincts.
                      {result.provenance.liveFallbackReason
                        ? ` Detail: ${result.provenance.liveFallbackReason}`
                        : ''}
                    </p>
                  </div>
                </div>
              )}

              {result.parcel.provenance === 'DEMO_FIXTURE_CADASTRE' && (
                <p className="text-xs text-surface-300">
                  Parcel coordinates resolved from deterministic CapeWise demo cadastre fixture
                  (DEMO_FIXTURE_CADASTRE) for screening preview.
                </p>
              )}

              <div className="space-y-2 border-t border-surface-800 pt-3 text-xs text-surface-300 leading-relaxed">
                <p>{popiaNotice}</p>
                <p>{statutoryDisclaimer}</p>
              </div>
            </section>
          </div>
        )}

        {/* Default Safe-Harbor & POPIA Notice before first screening */}
        {!result && (
          <section
            aria-label="Statutory heritage notice"
            className="rounded-2xl border border-surface-800 bg-surface-900 p-5 space-y-3 text-xs text-surface-300 leading-relaxed"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-surface-100">
                Statutory Safe-Harbor &amp; POPIA Notice
              </span>
              <a
                href={SAMPLE_SEA_POINT_PDF_HREF}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                View Redacted Sea Point Sample PDF
              </a>
            </div>
            <p>{popiaNotice}</p>
            <p>{statutoryDisclaimer}</p>
          </section>
        )}

        <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-3">
          <span>
            Need municipal rates or full project persistence? Explore CapeWise&apos;s public tools
            or sign in to save heritage dossiers.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={checkoutErf}
            suburb={checkoutSuburb}
            initialProfile="TIER_2_FEASIBILITY"
            user={user ? { email: user.email } : null}
          />
        </Suspense>
      )}
    </div>
  );
};
