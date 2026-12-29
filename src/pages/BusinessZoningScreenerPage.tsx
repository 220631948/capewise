/**
 * ============================================================
 * FILE: src/pages/BusinessZoningScreenerPage.tsx
 * PURPOSE:
 *   Public route (/business-zoning) enabling small-business owners,
 *   crèche operators, and commercial brokers to screen a Cape Town erf
 *   for DMS 2015 land-use rights, scale thresholds, and MPBL 2015
 *   Consent Use / Rezoning prerequisites without signing in, and to
 *   launch the R450 TIER_2_FEASIBILITY dossier checkout prefilled with
 *   resolved parcel details.
 *
 * RESPONSIBILITIES:
 *   - Synchronize erf, suburb, use, and scale query params cleanly
 *   - Resolve live City of Cape Town parcel data via GET /api/commercial/lookup/erf
 *   - Handle 409 ERF_AMBIGUOUS suburb disambiguation, 404 not found,
 *     503 cadastre outage, and fail-closed missing zoning states
 *   - Evaluate land-use prerequisites via POST /api/permitwise/parcels/:sg26/prerequisite-preview
 *   - Render tiered guest preview (verdict, scale check, headline citation,
 *     2 teaser checklist items) or full authenticated checklist
 *   - Launch lazy-loaded CommercialSnapshotCheckoutModal preselected to
 *     TIER_2_FEASIBILITY (R450) with resolved erfNumber and suburb
 *   - Display statutory advisory disclaimers with zero owner PII
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/business-zoning') under PublicLayout (.public-editorial).
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useAuth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/businessZoningUrl
 *   - @/components/ui/Button
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (React.lazy)
 * ============================================================
 */

import React, { useState, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Info,
  Link as LinkIcon,
  Lock,
  RefreshCw,
  Scale,
  Search,
  Share2,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useAuth } from '@/contexts/AuthContext';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  BUSINESS_ZONING_PRESETS,
  buildBusinessZoningSearchParams,
  buildScalePayload,
  parseBusinessZoningSearchParams,
  type BusinessZoningPreset,
} from '@/utils/businessZoningUrl';
import type { TieredConsentPrerequisiteResponse } from '@/services/permitwise/ConsentPrerequisiteService';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

interface ResolvedParcelFacts {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  extentM2: number | null;
  zoning: string | null;
  address: string | null;
}

type ScreenerErrorKind =
  | 'VALIDATION'
  | 'ERF_NOT_FOUND'
  | 'CADASTRE_UNAVAILABLE'
  | 'MISSING_ZONING'
  | 'EVALUATION_FAILED';

interface ScreenerErrorState {
  kind: ScreenerErrorKind;
  message: string;
  retryable: boolean;
}

interface VerdictMeta {
  label: string;
  summary: string;
  badgeClass: string;
  borderClass: string;
}

function getVerdictMeta(verdict: TieredConsentPrerequisiteResponse['primaryVerdict']): VerdictMeta {
  switch (verdict) {
    case 'PRIMARY_RIGHT':
      return {
        label: 'Permitted Primary Right',
        summary: 'Allowed as of right under the base DMS 2015 zoning schedule.',
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success/30',
        borderClass: 'border-state-success/40',
      };
    case 'ADDITIONAL_USE':
      return {
        label: 'Permitted Additional Use',
        summary: 'Allowed as an additional statutory right subject to DMS 2015 scale and operational conditions.',
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info/30',
        borderClass: 'border-state-info/40',
      };
    case 'CONSENT_REQUIRED':
      return {
        label: 'Consent Use Required (Section 42(i))',
        summary: 'Requires a formal City of Cape Town Consent Use application before operating.',
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning/30',
        borderClass: 'border-state-warning/40',
      };
    case 'DEPARTURE_REQUIRED':
      return {
        label: 'Regulation Departure Required (Section 42(b))',
        summary: 'Exceeds the statutory scale ceiling and requires a formal MPBL Section 42(b) departure application.',
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning/30',
        borderClass: 'border-state-warning/40',
      };
    case 'REZONING_REQUIRED':
      return {
        label: 'Rezoning Required (Section 42(a))',
        summary: 'Not permitted as of right or by consent under this base zone; formal rezoning is required.',
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error/30',
        borderClass: 'border-state-error/40',
      };
    case 'AMBIGUOUS':
      return {
        label: 'Scale Parameters Needed',
        summary: 'The statutory pathway depends on your planned scale (such as children, guest rooms, or floor area).',
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info/30',
        borderClass: 'border-state-info/40',
      };
    default:
      return {
        label: 'Manual Verification Required',
        summary: 'Cannot be deterministically classified from the available DMS 2015 schedule.',
        badgeClass: 'bg-surface-800 text-surface-200 border border-surface-700',
        borderClass: 'border-surface-700',
      };
  }
}

export const BusinessZoningScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Business Zoning & Consent Use Screener — CapeWise GIS',
    description:
      'Check whether a Cape Town erf permits your small business, crèche, home occupation, or house shop under DMS 2015 or requires MPBL Section 42(i) Consent Use.',
  });

  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQueryRef = useRef(parseBusinessZoningSearchParams(searchParams));

  const [erfInput, setErfInput] = useState<string>(initialQueryRef.current.erf);
  const [suburbInput, setSuburbInput] = useState<string>(initialQueryRef.current.suburb);
  const [useInput, setUseInput] = useState<string>(initialQueryRef.current.use);
  const [childrenInput, setChildrenInput] = useState<string>(initialQueryRef.current.children);
  const [sqmInput, setSqmInput] = useState<string>(initialQueryRef.current.sqm);
  const [roomsInput, setRoomsInput] = useState<string>(initialQueryRef.current.rooms);
  const [occupantsInput, setOccupantsInput] = useState<string>(initialQueryRef.current.occupants);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingStage, setLoadingStage] = useState<string>('');
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [errorState, setErrorState] = useState<ScreenerErrorState | null>(null);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedParcelFacts | null>(null);
  const [evaluation, setEvaluation] = useState<TieredConsentPrerequisiteResponse | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [copiedShareLink, setCopiedShareLink] = useState<boolean>(false);

  const syncUrlParams = useCallback(
    (overrides?: Partial<{ erf: string; suburb: string; use: string; children: string; sqm: string; rooms: string; occupants: string }>) => {
      const nextParams = buildBusinessZoningSearchParams({
        erf: overrides?.erf ?? erfInput,
        suburb: overrides?.suburb ?? suburbInput,
        use: overrides?.use ?? useInput,
        children: overrides?.children ?? childrenInput,
        sqm: overrides?.sqm ?? sqmInput,
        rooms: overrides?.rooms ?? roomsInput,
        occupants: overrides?.occupants ?? occupantsInput,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    },
    [erfInput, suburbInput, useInput, childrenInput, sqmInput, roomsInput, occupantsInput, setSearchParams]
  );

  const runScreening = useCallback(
    async (overrideSuburb?: string) => {
      const cleanErf = erfInput.trim();
      const cleanSuburb = (overrideSuburb !== undefined ? overrideSuburb : suburbInput).trim();
      const cleanUse = useInput.trim();

      if (!cleanErf) {
        setErrorState({
          kind: 'VALIDATION',
          message: 'Enter a Cape Town erf number to run a zoning check.',
          retryable: false,
        });
        return;
      }

      if (!cleanUse) {
        setErrorState({
          kind: 'VALIDATION',
          message: 'Select a business preset or describe your proposed business activity.',
          retryable: false,
        });
        return;
      }

      if (overrideSuburb !== undefined) {
        setSuburbInput(cleanSuburb);
      }

      syncUrlParams({ erf: cleanErf, suburb: cleanSuburb, use: cleanUse });

      setIsLoading(true);
      setLoadingStage('Looking up live City of Cape Town parcel...');
      setErrorState(null);
      setAmbiguousSuburbs([]);
      setEvaluation(null);

      try {
        const lookupParams = new URLSearchParams({ erfNumber: cleanErf });
        if (cleanSuburb) {
          lookupParams.set('suburb', cleanSuburb);
        }

        const lookupRes = await fetch(
          resolveApiUrl(`/api/commercial/lookup/erf?${lookupParams.toString()}`)
        );
        const lookupData = await lookupRes.json().catch(() => ({}));

        if (lookupRes.status === 409 && lookupData?.code === 'ERF_AMBIGUOUS') {
          const suburbs = Array.isArray(lookupData.suburbs)
            ? lookupData.suburbs.map((s: unknown) => String(s)).filter(Boolean)
            : [];
          setAmbiguousSuburbs(suburbs);
          setResolvedParcel(null);
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        if (lookupRes.status === 404) {
          setResolvedParcel(null);
          setErrorState({
            kind: 'ERF_NOT_FOUND',
            message:
              lookupData?.code === 'ERF_NOT_FOUND_IN_SUBURB'
                ? `Erf ${cleanErf} was not found in ${cleanSuburb}. Check the suburb spelling or clear the suburb field to search all Cape Town suburbs.`
                : `Erf ${cleanErf} was not found in the City of Cape Town cadastre. Check the erf number and try again.`,
            retryable: false,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        if (lookupRes.status === 503) {
          setResolvedParcel(null);
          setErrorState({
            kind: 'CADASTRE_UNAVAILABLE',
            message:
              lookupData?.error ||
              'City of Cape Town cadastre service is temporarily unavailable. Please try again shortly.',
            retryable: true,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        if (!lookupRes.ok) {
          setResolvedParcel(null);
          setErrorState({
            kind: 'EVALUATION_FAILED',
            message: lookupData?.error || 'Could not resolve this erf right now. Please try again.',
            retryable: true,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        const parcel: ResolvedParcelFacts = {
          sg26Code: String(lookupData.sg26Code || '').trim(),
          erfNumber: String(lookupData.erfNumber || cleanErf).trim(),
          suburb: String(lookupData.suburb || cleanSuburb).trim(),
          municipality: String(lookupData.municipality || 'City of Cape Town').trim(),
          extentM2:
            typeof lookupData.extentM2 === 'number' && Number.isFinite(lookupData.extentM2)
              ? lookupData.extentM2
              : null,
          zoning:
            typeof lookupData.zoning === 'string' && lookupData.zoning.trim().length > 0
              ? lookupData.zoning.trim()
              : null,
          address:
            typeof lookupData.address === 'string' && lookupData.address.trim().length > 0
              ? lookupData.address.trim()
              : null,
        };

        setResolvedParcel(parcel);
        if (parcel.suburb && parcel.suburb !== cleanSuburb) {
          setSuburbInput(parcel.suburb);
          syncUrlParams({ erf: parcel.erfNumber, suburb: parcel.suburb, use: cleanUse });
        }

        // Fail closed when the parcel has no DMS zoning code — never default to SR1
        if (!parcel.zoning) {
          setErrorState({
            kind: 'MISSING_ZONING',
            message: `Erf ${parcel.erfNumber} (${parcel.suburb}) returned no City of Cape Town DMS zoning code. CapeWise will not guess or default this parcel to SR1 — request an official City of Cape Town zoning certificate before signing a lease.`,
            retryable: false,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        if (!parcel.sg26Code) {
          setErrorState({
            kind: 'EVALUATION_FAILED',
            message: 'Parcel lookup did not return a valid Surveyor-General 26-character code.',
            retryable: false,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        setLoadingStage('Evaluating DMS 2015 zoning rights and scale thresholds...');

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (user && typeof user.getIdToken === 'function') {
          try {
            const token = await user.getIdToken();
            if (token) {
              headers.Authorization = `Bearer ${token}`;
            }
          } catch {
            // Fall back cleanly to guest preview if token refresh is unavailable
          }
        }

        const scalePayload = buildScalePayload({
          children: childrenInput,
          sqm: sqmInput,
          rooms: roomsInput,
          occupants: occupantsInput,
        });

        const requestBody: Record<string, unknown> = {
          intentQuery: cleanUse,
          zoning: parcel.zoning,
        };
        if (scalePayload) {
          requestBody.scale = scalePayload;
        }

        const evalRes = await fetch(
          resolveApiUrl(
            `/api/permitwise/parcels/${encodeURIComponent(parcel.sg26Code)}/prerequisite-preview`
          ),
          {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody),
          }
        );
        const evalData = await evalRes.json().catch(() => ({}));

        if (!evalRes.ok) {
          setErrorState({
            kind: 'EVALUATION_FAILED',
            message:
              evalData?.error || 'Could not evaluate business zoning prerequisites for this parcel.',
            retryable: evalRes.status >= 500,
          });
          setIsLoading(false);
          setLoadingStage('');
          return;
        }

        setEvaluation(evalData as TieredConsentPrerequisiteResponse);
      } catch {
        setErrorState({
          kind: 'CADASTRE_UNAVAILABLE',
          message: 'Network error while contacting CapeWise zoning services. Check your connection and retry.',
          retryable: true,
        });
      } finally {
        setIsLoading(false);
        setLoadingStage('');
      }
    },
    [erfInput, suburbInput, useInput, childrenInput, sqmInput, roomsInput, occupantsInput, syncUrlParams, user]
  );

  // Auto-run screening once on mount when a shared link includes both erf and use
  const autoRanRef = useRef(false);
  useEffect(() => {
    if (autoRanRef.current) return;
    if (initialQueryRef.current.erf && initialQueryRef.current.use) {
      autoRanRef.current = true;
      void runScreening();
    }
  }, [runScreening]);

  const handlePresetClick = (preset: BusinessZoningPreset) => {
    setUseInput(preset.useQuery);
    setChildrenInput(preset.children ?? '');
    setSqmInput(preset.sqm ?? '');
    setRoomsInput(preset.rooms ?? '');
    setOccupantsInput(preset.occupants ?? '');
    syncUrlParams({
      use: preset.useQuery,
      children: preset.children ?? '',
      sqm: preset.sqm ?? '',
      rooms: preset.rooms ?? '',
      occupants: preset.occupants ?? '',
    });
  };

  const handleCopyShareLink = async () => {
    syncUrlParams();
    try {
      if (typeof window !== 'undefined' && navigator?.clipboard?.writeText) {
        const params = buildBusinessZoningSearchParams({
          erf: erfInput,
          suburb: suburbInput,
          use: useInput,
          children: childrenInput,
          sqm: sqmInput,
          rooms: roomsInput,
          occupants: occupantsInput,
        }).toString();
        const url = `${window.location.origin}/business-zoning${params ? `?${params}` : ''}`;
        await navigator.clipboard.writeText(url);
        setCopiedShareLink(true);
        setTimeout(() => setCopiedShareLink(false), 2500);
      }
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void runScreening();
  };

  const verdictMeta = evaluation ? getVerdictMeta(evaluation.primaryVerdict) : null;

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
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
        <span className="text-surface-200">Business Zoning Screener</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Free Pre-Lease Screener · CoCT DMS 2015
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Business Zoning &amp; Consent Use Screener
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Check before signing a lease whether a Cape Town erf allows your crèche, home occupation,
            house shop, or commercial premises as of right, or requires a City of Cape Town MPBL
            Section 42(i) Consent Use or Section 42(a) Rezoning application.
          </p>
        </header>

        {/* Screening Form */}
        <section
          aria-labelledby="screener-form-heading"
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="screener-form-heading" className="text-lg font-bold text-surface-50">
              1. Enter Parcel &amp; Proposed Business Use
            </h2>
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-950 px-3.5 py-2 text-xs font-semibold text-surface-200 hover:bg-surface-800 hover:text-surface-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
              {copiedShareLink ? 'Share Link Copied' : 'Copy Share Link'}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6" noValidate>
            {/* Erf & Suburb inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="bz-erf" className="block text-xs font-semibold uppercase tracking-wider text-surface-200">
                  Erf Number <span className="text-state-error" aria-hidden="true">*</span>
                </label>
                <input
                  id="bz-erf"
                  name="erf"
                  type="text"
                  inputMode="numeric"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  placeholder="e.g. 1029"
                  required
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 py-2.5 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bz-suburb" className="block text-xs font-semibold uppercase tracking-wider text-surface-200">
                  Suburb <span className="text-surface-400 font-normal normal-case">(optional)</span>
                </label>
                <input
                  id="bz-suburb"
                  name="suburb"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  placeholder="e.g. Claremont, Sea Point, Bellville"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 py-2.5 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Quick-select Presets */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold uppercase tracking-wider text-surface-200">
                Common Small-Business Presets
              </span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Business use presets">
                {BUSINESS_ZONING_PRESETS.map((preset) => {
                  const isActive = useInput.trim().toLowerCase() === preset.useQuery.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePresetClick(preset)}
                      aria-pressed={isActive}
                      className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        isActive
                          ? 'border-primary-500 bg-primary-500/20 text-surface-50'
                          : 'border-surface-700 bg-surface-950 text-surface-200 hover:border-primary-500/60 hover:text-surface-50'
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span className="text-[11px] font-normal text-surface-400">
                        · {preset.shortHint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Free-text business description */}
            <div className="space-y-1.5">
              <label htmlFor="bz-use" className="block text-xs font-semibold uppercase tracking-wider text-surface-200">
                Proposed Business Activity <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id="bz-use"
                name="use"
                type="text"
                value={useInput}
                onChange={(e) => setUseInput(e.target.value)}
                placeholder="e.g. creche for 20 children, house shop, guest house 8 rooms, coffee shop"
                required
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 py-2.5 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            {/* Optional Scale Fields */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold uppercase tracking-wider text-surface-200">
                Optional Scale Parameters{' '}
                <span className="text-surface-400 font-normal normal-case">
                  (checked against DMS 2015 statutory ceilings)
                </span>
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label htmlFor="bz-children" className="block text-xs text-surface-300">
                    Children
                  </label>
                  <input
                    id="bz-children"
                    name="children"
                    type="number"
                    min="0"
                    step="1"
                    value={childrenInput}
                    onChange={(e) => setChildrenInput(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="bz-sqm" className="block text-xs text-surface-300">
                    Floor Area (m&sup2;)
                  </label>
                  <input
                    id="bz-sqm"
                    name="sqm"
                    type="number"
                    min="0"
                    step="1"
                    value={sqmInput}
                    onChange={(e) => setSqmInput(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="bz-rooms" className="block text-xs text-surface-300">
                    Guest Rooms
                  </label>
                  <input
                    id="bz-rooms"
                    name="rooms"
                    type="number"
                    min="0"
                    step="1"
                    value={roomsInput}
                    onChange={(e) => setRoomsInput(e.target.value)}
                    placeholder="e.g. 6"
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="bz-occupants" className="block text-xs text-surface-300">
                    Occupants
                  </label>
                  <input
                    id="bz-occupants"
                    name="occupants"
                    type="number"
                    min="0"
                    step="1"
                    value={occupantsInput}
                    onChange={(e) => setOccupantsInput(e.target.value)}
                    placeholder="e.g. 12"
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="submit"
                disabled={isLoading}
                className="min-h-[44px] px-6 rounded-xl bg-primary-600 hover:bg-primary-700 text-primary-foreground font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                {isLoading ? 'Checking Zoning...' : 'Check Business Zoning'}
              </Button>
              {isLoading && loadingStage && (
                <span role="status" aria-live="polite" className="text-xs text-surface-300">
                  {loadingStage}
                </span>
              )}
            </div>
          </form>

          {/* 409 ERF_AMBIGUOUS Suburb Disambiguation */}
          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-5 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-surface-50">
                    Multiple Cape Town suburbs match Erf {erfInput.trim()}
                  </h3>
                  <p className="text-xs text-surface-200">
                    Select the right suburb below to complete your zoning check without retyping your business query:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburbOption) => (
                  <button
                    key={suburbOption}
                    type="button"
                    onClick={() => void runScreening(suburbOption)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-surface-700 bg-surface-950 px-4 py-2 text-xs font-semibold text-surface-50 hover:border-primary-500 hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburbOption}
                    <ArrowRight className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Error / Fail-Closed State */}
          {errorState && (
            <div
              role="alert"
              className="rounded-xl border border-state-error/40 bg-state-error-bg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-surface-50">
                    {errorState.kind === 'MISSING_ZONING'
                      ? 'Zoning Code Unavailable (Fail-Closed Advisory)'
                      : errorState.kind === 'CADASTRE_UNAVAILABLE'
                        ? 'City of Cape Town Cadastre Temporarily Unavailable'
                        : 'Unable to Complete Screening'}
                  </p>
                  <p className="text-xs text-surface-200 leading-relaxed">{errorState.message}</p>
                </div>
              </div>
              {errorState.retryable && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runScreening()}
                  className="min-h-[44px] shrink-0 border-surface-700 bg-surface-950 text-surface-100 hover:bg-surface-800 inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}
        </section>

        {/* Screening Result Panel */}
        {evaluation && verdictMeta && resolvedParcel && (
          <section
            aria-labelledby="screening-result-heading"
            className={`rounded-2xl border ${verdictMeta.borderClass} bg-surface-900 p-6 sm:p-8 space-y-6`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-surface-800 pb-5">
              <div className="space-y-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide ${verdictMeta.badgeClass}`}
                >
                  <Scale className="w-3.5 h-3.5" aria-hidden="true" />
                  {verdictMeta.label}
                </span>
                <h2 id="screening-result-heading" className="text-2xl font-extrabold text-surface-50">
                  Erf {resolvedParcel.erfNumber}, {resolvedParcel.suburb}
                </h2>
                <p className="text-sm text-surface-300">{verdictMeta.summary}</p>
              </div>
              <div className="rounded-xl border border-surface-800 bg-surface-950 px-4 py-3 text-xs space-y-1 min-w-[200px]">
                <div className="text-surface-400 uppercase tracking-wider font-mono">Resolved DMS Zone</div>
                <div className="text-base font-bold text-surface-50">
                  {evaluation.zoning.code} · {evaluation.zoning.name}
                </div>
                {resolvedParcel.extentM2 !== null && (
                  <div className="text-surface-300">
                    Parcel extent: {resolvedParcel.extentM2.toLocaleString('en-ZA')} m&sup2;
                  </div>
                )}
              </div>
            </div>

            {/* Matched Statutory Use & Scale Assessment */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1.5">
                <div className="text-xs font-mono uppercase tracking-wider text-surface-400">
                  Matched Statutory Use
                </div>
                <div className="text-base font-bold text-surface-50">
                  {evaluation.concept.resolvedStatutoryUse || 'Unresolved Intent'}
                </div>
                {evaluation.conditionAssessment && (
                  <div className="text-xs text-surface-300">
                    Scale threshold assessment:{' '}
                    <span className="font-semibold text-surface-100">
                      {evaluation.conditionAssessment === 'SATISFIED'
                        ? 'Within statutory ceiling'
                        : evaluation.conditionAssessment === 'EXCEEDED'
                          ? 'Exceeds statutory ceiling'
                          : 'Additional scale parameters required'}
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-1.5">
                <div className="text-xs font-mono uppercase tracking-wider text-surface-400">
                  Headline Statutory Pathway
                </div>
                {evaluation.pathways.length > 0 ? (
                  <div className="space-y-1">
                    {evaluation.pathways.map((pathway, idx) => (
                      <div key={`${pathway.verdict}-${idx}`} className="text-xs text-surface-200">
                        <span className="font-semibold text-surface-50">
                          {pathway.applicationType?.citation || pathway.schemeReference.citation}
                        </span>
                        <span className="text-surface-400">
                          {' '}
                          ({pathway.schemeReference.sourceRef})
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-surface-300">
                    {evaluation.ambiguity?.details ||
                      'No deterministic DMS pathway applies; verify with the City of Cape Town Land Use Management office.'}
                  </p>
                )}
              </div>
            </div>

            {/* Related DMS Scale Threshold Context (e.g., Home child care 6-child cap vs Place of instruction) */}
            {evaluation.relatedScaleThresholds && evaluation.relatedScaleThresholds.length > 0 && (
              <div className="rounded-xl border border-primary-500/30 bg-surface-950 p-4 space-y-2.5">
                <h3 className="text-xs font-mono uppercase tracking-wider text-primary-400 font-bold">
                  Key DMS 2015 Scale Thresholds on {evaluation.zoning.code}
                </h3>
                <ul className="space-y-2">
                  {evaluation.relatedScaleThresholds.map((hint) => (
                    <li key={hint.useName} className="text-xs text-surface-200 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        <strong className="text-surface-50">{hint.useName}:</strong> {hint.summary}{' '}
                        <span className="text-surface-400">({hint.citation})</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Ambiguous Conditional Breakdown */}
            {evaluation.ambiguity?.conditionalBreakdown &&
              evaluation.ambiguity.conditionalBreakdown.length > 0 && (
                <div className="rounded-xl border border-surface-800 bg-surface-950 p-4 space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-surface-200 font-bold">
                    Scale Brackets on {evaluation.zoning.code}
                  </h3>
                  <ul className="space-y-1.5 text-xs text-surface-300">
                    {evaluation.ambiguity.conditionalBreakdown.map((item, idx) => (
                      <li key={idx}>
                        <strong className="text-surface-100">{item.condition}:</strong>{' '}
                        {item.notes || item.verdict}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            {/* Tiered Checklist Preview (Guests) vs Full Checklist (Authenticated) */}
            {evaluation.isGuestPreview && evaluation.checklistPreview ? (
              <div className="rounded-xl border border-surface-800 bg-surface-950 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-surface-50 inline-flex items-center gap-2">
                    <ClipboardCheck className="w-4 h-4 text-primary-400" aria-hidden="true" />
                    MPBL 2015 Submission Checklist Preview ({evaluation.checklistPreview.totalCount} required items)
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-full border border-surface-700 bg-surface-900 px-2.5 py-0.5 text-[11px] font-mono text-surface-300">
                    <Lock className="w-3 h-3 text-primary-400" aria-hidden="true" />
                    {evaluation.checklistPreview.lockedCount} more locked
                  </span>
                </div>

                <ul className="space-y-2">
                  {evaluation.checklistPreview.teaserItems.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-lg border border-surface-800 bg-surface-900 px-3.5 py-2.5 text-xs text-surface-100 flex items-center justify-between gap-2"
                    >
                      <span className="font-semibold">{item.label}</span>
                      <span className="text-[11px] font-mono uppercase text-primary-400">
                        {item.required ? 'Required' : 'Conditional'}
                      </span>
                    </li>
                  ))}
                </ul>

                <p className="text-xs text-surface-300 leading-relaxed">
                  {evaluation.checklistPreview.upgradeMessage}
                </p>
              </div>
            ) : !evaluation.isGuestPreview &&
              evaluation.checklist &&
              evaluation.checklist.length > 0 ? (
              <div className="rounded-xl border border-surface-800 bg-surface-950 p-5 space-y-4">
                <h3 className="text-sm font-bold text-surface-50 inline-flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-state-success" aria-hidden="true" />
                  Full MPBL 2015 Submission Checklist ({evaluation.checklist.length} items)
                </h3>
                <ul className="space-y-3">
                  {evaluation.checklist.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-lg border border-surface-800 bg-surface-900 p-3.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-surface-50">{item.label}</span>
                        {item.citation && (
                          <span className="text-[11px] font-mono text-primary-400">
                            {item.citation.sourceRef}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-surface-300">{item.description}</p>
                      {item.guidanceNote && (
                        <p className="text-[11px] text-surface-400">Note: {item.guidanceNote}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Primary R450 TIER_2_FEASIBILITY CTA + Secondary Sign-In / Workspace Link */}
            <div className="rounded-xl border border-primary-500/30 bg-surface-950 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-surface-50">
                  Need a complete pre-lease feasibility dossier for Erf {resolvedParcel.erfNumber}?
                </h3>
                <p className="text-xs text-surface-300 max-w-xl">
                  Get a sealed R450 Feasibility Dossier with full DMS 2015 rights, departure checks,
                  development envelope summary, and shareable verification seal.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Button
                  type="button"
                  onClick={() => setIsCheckoutOpen(true)}
                  className="min-h-[44px] px-5 rounded-xl bg-primary-600 hover:bg-primary-700 text-primary-foreground font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
                >
                  Purchase R450 Feasibility Dossier
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Button>
                {user ? (
                  <Link
                    to="/app/map"
                    className="min-h-[44px] inline-flex items-center px-4 rounded-xl border border-surface-700 bg-surface-900 text-xs font-semibold text-surface-200 hover:bg-surface-800 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open Map Workbench
                  </Link>
                ) : (
                  <Link
                    to="/sign-in"
                    className="min-h-[44px] inline-flex items-center px-4 rounded-xl border border-surface-700 bg-surface-900 text-xs font-semibold text-surface-200 hover:bg-surface-800 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Sign In for Full Checklist
                  </Link>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Statutory Advisory Disclaimer (matches PermitRightsMatrixView & RatesCalculatorPage) */}
        <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 space-y-3">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="text-surface-100">Statutory Intelligence Disclaimer:</strong>{' '}
              Results are indicative statutory intelligence based on the City of Cape Town
              Development Management Scheme (DMS 2015) and Municipal Planning By-Law (MPBL 2015).
              They do not replace an official City of Cape Town zoning certificate, title-deed
              check, or registered town planner advice.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-surface-800">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Estimate Municipal Rates on /rates
            </Link>
            <div className="flex flex-wrap items-center gap-4">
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
          </div>
        </footer>
      </div>

      {/* Lazy-loaded R450 TIER_2_FEASIBILITY Checkout Modal */}
      {isCheckoutOpen && resolvedParcel && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={resolvedParcel.erfNumber}
            suburb={resolvedParcel.suburb}
            user={user ? { email: user.email } : null}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
