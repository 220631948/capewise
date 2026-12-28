/**
 * ============================================================
 * FILE: src/pages/ZoningCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/zoning) exposing CapeWise's City of Cape Town DMS 2015
 *   zoning and second-dwelling eligibility calculator under .public-editorial
 *   styling without requiring authentication.
 *
 * RESPONSIBILITIES:
 *   - Hydrate and sync ?erf=&suburb= query parameters for shareable links
 *   - Resolve live Cape Town parcels via GET /api/commercial/lookup/erf
 *     with HTTP 409 suburb disambiguation and fail-closed 404/503 handling
 *   - Fetch tiered guest feasibility via GET /api/permitwise/parcels/:sg26/zoning-feasibility
 *   - Display base zone, instant second-dwelling verdict, and top 3 primary uses
 *     without exposing gated consent or additional use arrays
 *   - Render blurred full-matrix preview with Sign-Up CTA and one-click
 *     CommercialSnapshotCheckoutModal trigger (R199 / R450)
 *
 * ARCHITECTURE ROLE:
 *   Public lazy-loaded page route ('/zoning') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - ZoningCalculatorPage (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/publicCalculatorsUrl
 *   - @/components/public/CalculatorPaywallPreview
 *   - @/components/public/PublicCalculatorCrossLinks
 *
 * DATA FLOW:
 *   Input: Erf number + optional suburb (form or ?erf=&suburb= URL params)
 *   Output: Instant DMS 2015 zoning teaser + blurred paywall + dossier checkout
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public statutory calculators suite (/zoning).
 *
 * AI AGENT NOTES:
 *   - Fail closed on 404/409/503 or missing zoning; never fabricate SR1 or demo parcels.
 *   - Never display un-filtered consentUses or additionalUses to guests.
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Building2,
  Search,
  AlertCircle,
  CheckCircle2,
  HelpCircle,
  Share2,
  Link as LinkIcon,
  RefreshCw,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  buildErfSuburbSearchParams,
  deriveSecondDwellingVerdict,
  parseErfSuburbParams,
} from '@/utils/publicCalculatorsUrl';
import {
  CalculatorPaywallPreview,
  type BlurredPreviewRow,
} from '@/components/public/CalculatorPaywallPreview';
import { PublicCalculatorCrossLinks } from '@/components/public/PublicCalculatorCrossLinks';

interface ErfLookupParcel {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality?: string;
  extentM2?: number | null;
  zoning?: string | null;
  address?: string | null;
}

interface GuestPrimaryUse {
  useName: string;
  sectionReference?: string;
  description?: string;
}

interface GuestZoningFeasibilityPayload {
  sg26: string;
  baseZone: {
    code: string;
    name: string;
    category?: string;
    maxFloorFactor?: number;
    maxCoveragePct?: number;
    maxHeightM?: number;
    streetSetbackM?: number;
    commonSetbackM?: number;
  };
  primaryUses: GuestPrimaryUse[];
  requiresAuthForFullMatrix: boolean;
  signUpCtaMessage?: string;
  statutoryNotice: string;
}

const ZONING_BLURRED_PREVIEW_ROWS: readonly BlurredPreviewRow[] = [
  {
    label: 'Full Additional Use Rights Matrix',
    value: 'Locked',
    detail: 'Second dwelling floor-space ceilings, home occupation thresholds, and conditions',
  },
  {
    label: 'Consent Use Pathways & Prerequisites',
    value: 'Locked',
    detail: 'Guest house, place of instruction, utility, and rezoning pathway criteria',
  },
  {
    label: 'Section 42(b) Departure Delta Analysis',
    value: 'Locked',
    detail: 'Building-line setbacks, coverage variance, and height departure assessment',
  },
];

export const ZoningCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town DMS 2015 Zoning & Second-Dwelling Calculator — CapeWise GIS',
    description:
      'Check City of Cape Town DMS 2015 base zoning, second-dwelling (granny flat) eligibility, and primary land-use rights by erf number without signing in.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = parseErfSuburbParams(searchParams);

  const [erfInput, setErfInput] = useState(initialQuery.erf);
  const [suburbInput, setSuburbInput] = useState(initialQuery.suburb);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [resolvedParcel, setResolvedParcel] = useState<ErfLookupParcel | null>(null);
  const [feasibility, setFeasibility] = useState<GuestZoningFeasibilityPayload | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  const activeRequestRef = useRef<AbortController | null>(null);
  const initialLookupRanRef = useRef(false);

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

  const runZoningLookup = useCallback(
    async (targetErf: string, targetSuburb: string) => {
      const cleanErf = targetErf.trim();
      const cleanSuburb = targetSuburb.trim();
      if (!cleanErf) {
        setErrorMessage('Enter a City of Cape Town erf number to check DMS 2015 zoning rights.');
        setErrorRetryable(false);
        return;
      }

      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;

      setLoading(true);
      setErrorMessage(null);
      setErrorRetryable(false);
      setAmbiguousSuburbs([]);
      setResolvedParcel(null);
      setFeasibility(null);
      syncUrlParams(cleanErf, cleanSuburb);

      try {
        const lookupUrl = resolveApiUrl(
          `/api/commercial/lookup/erf?erfNumber=${encodeURIComponent(cleanErf)}${
            cleanSuburb ? `&suburb=${encodeURIComponent(cleanSuburb)}` : ''
          }`
        );
        const lookupResp = await fetch(lookupUrl, { signal: controller.signal });

        if (lookupResp.status === 409) {
          const data = await lookupResp.json().catch(() => ({}));
          const suburbs = Array.isArray(data?.suburbs)
            ? data.suburbs.map((s: unknown) => String(s)).filter(Boolean)
            : [];
          setAmbiguousSuburbs(suburbs);
          setLoading(false);
          return;
        }

        if (lookupResp.status === 404) {
          const data = await lookupResp.json().catch(() => ({}));
          setErrorMessage(
            data?.code === 'ERF_NOT_FOUND_IN_SUBURB' && cleanSuburb
              ? `Erf ${cleanErf} was not found in ${cleanSuburb}. Clear the suburb or verify the spelling.`
              : `Erf ${cleanErf} was not found in the City of Cape Town cadastre. Check the erf number and try again.`
          );
          setErrorRetryable(false);
          setLoading(false);
          return;
        }

        if (!lookupResp.ok) {
          const data = await lookupResp.json().catch(() => ({}));
          setErrorMessage(
            data?.error ||
              'The City of Cape Town cadastre service is temporarily unavailable. Please try again shortly.'
          );
          setErrorRetryable(true);
          setLoading(false);
          return;
        }

        const parcel = (await lookupResp.json()) as ErfLookupParcel;
        if (!parcel?.sg26Code) {
          setErrorMessage(
            'The parcel record did not include a Surveyor-General SG26 code. Zoning rules cannot be inferred.'
          );
          setErrorRetryable(false);
          setLoading(false);
          return;
        }

        setResolvedParcel(parcel);
        if (parcel.suburb && parcel.suburb !== cleanSuburb) {
          setSuburbInput(parcel.suburb);
          syncUrlParams(parcel.erfNumber || cleanErf, parcel.suburb);
        }

        const resolvedZoning = (parcel.zoning || '').trim();
        if (!resolvedZoning) {
          setErrorMessage(
            `Erf ${parcel.erfNumber || cleanErf} (${parcel.suburb || 'Cape Town'}) was located, but no official DMS 2015 zoning code is indexed for this parcel.`
          );
          setErrorRetryable(false);
          setLoading(false);
          return;
        }

        const feasibilityUrl = resolveApiUrl(
          `/api/permitwise/parcels/${encodeURIComponent(parcel.sg26Code)}/zoning-feasibility?zoning=${encodeURIComponent(
            resolvedZoning
          )}`
        );
        const feasResp = await fetch(feasibilityUrl, { signal: controller.signal });
        const feasData = await feasResp.json().catch(() => ({}));

        if (!feasResp.ok) {
          setErrorMessage(
            feasData?.error ||
              'Zoning feasibility rules could not be loaded for this parcel. Please try again.'
          );
          setErrorRetryable(feasResp.status >= 500);
          setLoading(false);
          return;
        }

        const topThreePrimary = Array.isArray(feasData?.primaryUses)
          ? (feasData.primaryUses as GuestPrimaryUse[]).slice(0, 3)
          : [];

        setFeasibility({
          sg26: String(feasData.sg26 || parcel.sg26Code),
          baseZone: feasData.baseZone,
          primaryUses: topThreePrimary,
          requiresAuthForFullMatrix: Boolean(feasData.requiresAuthForFullMatrix ?? true),
          signUpCtaMessage:
            typeof feasData.signUpCtaMessage === 'string' ? feasData.signUpCtaMessage : undefined,
          statutoryNotice:
            typeof feasData.statutoryNotice === 'string'
              ? feasData.statutoryNotice
              : 'Indicative statutory intelligence based on CoCT DMS 2015. Does not constitute a formal municipal zoning certificate or town planning advice.',
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to reach the Cape Town cadastre lookup service. Please try again.'
        );
        setErrorRetryable(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [syncUrlParams]
  );

  useEffect(() => {
    if (initialLookupRanRef.current) return;
    initialLookupRanRef.current = true;
    if (initialQuery.erf) {
      void runZoningLookup(initialQuery.erf, initialQuery.suburb);
    }
    return () => {
      activeRequestRef.current?.abort();
    };
  }, [initialQuery.erf, initialQuery.suburb, runZoningLookup]);

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runZoningLookup(erfInput, suburbInput);
  };

  const handleSelectAmbiguousSuburb = (suburb: string) => {
    setSuburbInput(suburb);
    setAmbiguousSuburbs([]);
    void runZoningLookup(erfInput, suburb);
  };

  const handleCopyShareLink = async () => {
    const shareUrl = `${window.location.origin}/zoning${
      searchParams.toString() ? `?${searchParams.toString()}` : ''
    }`;
    try {
      await navigator.clipboard?.writeText(shareUrl);
      setShareStatus('Shareable link copied to clipboard.');
    } catch {
      setShareStatus(`Share link ready: ${shareUrl}`);
    }
  };

  const secondDwellingVerdict = feasibility
    ? deriveSecondDwellingVerdict(feasibility.baseZone?.code)
    : null;

  const checkoutErf = resolvedParcel?.erfNumber || erfInput.trim();
  const checkoutSuburb = resolvedParcel?.suburb || suburbInput.trim();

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
        <span className="text-surface-200">DMS 2015 Zoning Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Free Public Planning Tool · CoCT DMS 2015
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Zoning &amp; Second-Dwelling Checker
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Enter a City of Cape Town erf number to check its base DMS 2015 zoning classification,
            instant second-dwelling (granny flat) eligibility, and top three primary land-use
            rights—no account required.
          </p>
        </header>

        {/* Search form */}
        <section
          aria-labelledby="zoning-lookup-heading"
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="zoning-lookup-heading" className="text-lg font-bold text-surface-50">
              Look up a Cape Town Erf
            </h2>
            {erfInput.trim() && (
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
              <label htmlFor="zoning-erf-input" className="block text-xs font-semibold text-surface-200">
                City of Cape Town Erf Number
              </label>
              <input
                id="zoning-erf-input"
                type="text"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 55443 or 1029"
                required
                aria-required="true"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-4 space-y-1.5">
              <label
                htmlFor="zoning-suburb-input"
                className="block text-xs font-semibold text-surface-200"
              >
                Suburb (optional)
              </label>
              <input
                id="zoning-suburb-input"
                type="text"
                value={suburbInput}
                onChange={(e) => setSuburbInput(e.target.value)}
                placeholder="e.g. Claremont or Camps Bay"
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-700 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {loading ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                {loading ? 'Checking…' : 'Check Zoning'}
              </button>
            </div>
          </form>

          {shareStatus && (
            <p role="status" aria-live="polite" className="text-xs text-primary-400 font-medium">
              {shareStatus}
            </p>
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
                    Select the exact Cape Town suburb below before we fetch DMS 2015 zoning rights:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburb) => (
                  <button
                    key={suburb}
                    type="button"
                    onClick={() => handleSelectAmbiguousSuburb(suburb)}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-700 bg-surface-900 px-4 py-2 text-xs font-semibold text-surface-100 hover:border-primary-500/50 hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburb}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Fail-closed Error Alert */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-wrap items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-5 w-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-surface-100">{errorMessage}</p>
              </div>
              {errorRetryable && (
                <button
                  type="button"
                  onClick={() => void runZoningLookup(erfInput, suburbInput)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-900 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </button>
              )}
            </div>
          )}
        </section>

        {/* Instant Teaser Result Above the Fold */}
        {feasibility && resolvedParcel && secondDwellingVerdict && (
          <section
            aria-labelledby="zoning-result-heading"
            className="rounded-2xl border border-primary-500/30 bg-surface-900 p-6 sm:p-8 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-surface-800 pb-5">
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Erf {resolvedParcel.erfNumber} · {resolvedParcel.suburb}
                </p>
                <h2 id="zoning-result-heading" className="text-2xl font-extrabold text-surface-50">
                  {feasibility.baseZone.code} — {feasibility.baseZone.name}
                </h2>
                <p className="text-xs text-surface-300 font-mono">
                  SG26: {feasibility.sg26}
                  {typeof resolvedParcel.extentM2 === 'number' && resolvedParcel.extentM2 > 0
                    ? ` · Extent: ${Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²`
                    : ''}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {typeof feasibility.baseZone.maxHeightM === 'number' && (
                  <div className="rounded-lg border border-surface-800 bg-surface-950 px-3 py-2 text-right">
                    <p className="text-[11px] uppercase text-surface-300 font-mono">Max Height</p>
                    <p className="text-sm font-bold font-mono text-surface-50">
                      {feasibility.baseZone.maxHeightM} m
                    </p>
                  </div>
                )}
                {typeof feasibility.baseZone.maxCoveragePct === 'number' && (
                  <div className="rounded-lg border border-surface-800 bg-surface-950 px-3 py-2 text-right">
                    <p className="text-[11px] uppercase text-surface-300 font-mono">Coverage</p>
                    <p className="text-sm font-bold font-mono text-surface-50">
                      {feasibility.baseZone.maxCoveragePct}%
                    </p>
                  </div>
                )}
                {typeof feasibility.baseZone.maxFloorFactor === 'number' && (
                  <div className="rounded-lg border border-surface-800 bg-surface-950 px-3 py-2 text-right">
                    <p className="text-[11px] uppercase text-surface-300 font-mono">Floor Factor</p>
                    <p className="text-sm font-bold font-mono text-surface-50">
                      {feasibility.baseZone.maxFloorFactor}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Second-dwelling instant verdict */}
            <div className="rounded-xl border border-state-success/30 bg-state-success/10 p-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-state-success shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-bold text-surface-50">
                  Second-Dwelling Verdict: {secondDwellingVerdict.headline}
                </h3>
              </div>
              <p className="text-sm text-surface-200 leading-relaxed">
                {secondDwellingVerdict.summary}
              </p>
              <p className="text-xs font-mono text-surface-300">
                Reference: {secondDwellingVerdict.statutoryReference}
              </p>
            </div>

            {/* Top 3 Primary Uses (tiered guest response only) */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-surface-200 font-mono">
                Top 3 Primary Uses (Guest Preview)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {feasibility.primaryUses.slice(0, 3).map((use) => (
                  <div
                    key={use.useName}
                    className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1.5"
                  >
                    <p className="text-sm font-bold text-surface-50">{use.useName}</p>
                    {use.description && (
                      <p className="text-xs text-surface-300 leading-relaxed">{use.description}</p>
                    )}
                    {use.sectionReference && (
                      <p className="text-[11px] font-mono text-primary-400">
                        {use.sectionReference}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <p className="text-xs text-surface-300 leading-relaxed border-t border-surface-800 pt-4">
              {feasibility.statutoryNotice}
            </p>
          </section>
        )}

        {/* Blurred Paywall Preview + One-Click Dossier Checkout */}
        <CalculatorPaywallPreview
          heading="Unlock Full Additional Uses, Consent Uses & Departure Deltas"
          description={
            feasibility?.signUpCtaMessage ||
            'Sign in to explore the full DMS 2015 rights matrix and Section 42(b) departure delta calculator, or order a sealed PDF dossier for this erf.'
          }
          previewRows={ZONING_BLURRED_PREVIEW_ROWS}
          erfNumber={checkoutErf}
          suburb={checkoutSuburb}
          defaultProfile="TIER_2_FEASIBILITY"
        />

        <PublicCalculatorCrossLinks
          currentRoute="zoning"
          disclaimer="Indicative statutory intelligence derived from City of Cape Town DMS 2015 rules and public cadastre records. This tool is advisory only, carries no official municipal endorsement, and does not replace a formal City of Cape Town zoning certificate or registered town planner advice."
        />
      </div>
    </div>
  );
};
