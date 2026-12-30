/**
 * ============================================================
 * FILE: src/pages/HazardScreenerPage.tsx
 * PURPOSE:
 *   Public route (/hazard-screener) under PublicLayout allowing Cape Town
 *   homebuyers, sellers, and insurers to screen a single parcel for flood,
 *   Cape Flats shallow water-table, coastal setback, live NASA FIRMS wildfire
 *   proximity, and statutory hard-blocker counts without signing in, and
 *   convert into Tier 2 PermitWise Feasibility Dossiers via PayFast checkout.
 *
 * RESPONSIBILITIES:
 *   - Mount CoctAddressAutocompleteInput for guest Cape Town street-address
 *     resolution plus manual Erf, suburb, and provincial municipality fallback
 *   - Compute headline flood, water-table, coastal, and statutory blocker
 *     counts via hazardScreenerService (riskService + StatutoryHardBlockerService)
 *   - Fetch bounded guest wildfire headline band from POST /api/environmental/risk
 *     with preview: true, preserving fail-closed UNAVAILABLE and 429 handling
 *   - Render DossierTierComparisonTable contrasting Tier 1 vs Tier 2 using
 *     DOSSIER_TIERS as single source of truth
 *   - Display getPopiaWarrantyNotice() verbatim and single-parcel advisory
 *     framing on both the results card and checkout panel
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-filled with erfNumber,
 *     suburb, and initialProfile="TIER_2_FEASIBILITY"
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition and advisory screening route ('/hazard-screener')
 *   under PublicLayout.
 *
 * AI AGENT NOTES:
 *   - Never import or call ClimateResilienceService.ts.
 *   - Never hardcode dossier prices; read all prices and labels from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle boundaries.
 *   - Spell out statutory sections in plain English without raw section symbols.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Droplets,
  Flame,
  Info,
  Link as LinkIcon,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  CoctAddressAutocompleteInput,
  type CoctAddressSuggestion,
} from '@/components/commercial/CoctAddressAutocompleteInput';
import {
  DOSSIER_TIERS,
  DossierTierComparisonTable,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  formatWildfirePreviewPresentation,
  screenParcelHazards,
  type WildfirePreviewStatus,
} from '@/services/environmental/hazardScreenerService';
import type { EnvironmentalRiskPreviewResult } from '@/types/environmentalRisk';
import { resolveApiUrl } from '@/utils/apiConfig';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

interface ScreenedParcel {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  address: string;
  municipality: string;
  zoning: string | null;
  extentM2: number | null;
  coordinates: [number, number] | null;
  isProvincialFarm: boolean;
}

const SINGLE_PARCEL_ADVISORY_COPY =
  'Single-parcel advisory preview only. Outputs are indicative pre-screening signals based on public municipal and satellite data and do not constitute an official municipal certificate, underwriting warranty, or engineering determination.';

function getToneClasses(tone: 'error' | 'warning' | 'success' | 'neutral'): string {
  switch (tone) {
    case 'error':
      return 'border-state-error/30 bg-state-error/15 text-state-error';
    case 'warning':
      return 'border-state-warning/30 bg-state-warning/15 text-state-warning';
    case 'success':
      return 'border-state-success/30 bg-state-success/15 text-state-success';
    default:
      return 'border-border-default bg-muted text-fg-secondary';
  }
}

function getFloodTierTone(tier: string): 'error' | 'warning' | 'success' | 'neutral' {
  if (tier === 'Critical' || tier === 'High') return 'error';
  if (tier === 'Moderate') return 'warning';
  if (tier === 'Low') return 'success';
  return 'neutral';
}

function getCoastalBandTone(band: string): 'error' | 'warning' | 'success' | 'neutral' {
  if (band === 'Critical' || band === 'High') return 'error';
  if (band === 'Moderate') return 'warning';
  if (band === 'Low') return 'success';
  return 'neutral';
}

export const HazardScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Parcel Hazard Screener — CapeWise GIS',
    description:
      'Free single-parcel advisory screener for Cape Town floodlines, Cape Flats shallow water tables, coastal setbacks, live NASA FIRMS wildfire proximity, and statutory blocker counts.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;

  const [erfInput, setErfInput] = useState<string>('');
  const [suburbInput, setSuburbInput] = useState<string>('');
  const [municipalityInput, setMunicipalityInput] = useState<string>('City of Cape Town');
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [screenedParcel, setScreenedParcel] = useState<ScreenedParcel | null>(null);
  const [wildfireStatus, setWildfireStatus] = useState<WildfirePreviewStatus>('idle');
  const [wildfirePreview, setWildfirePreview] = useState<EnvironmentalRiskPreviewResult | null>(
    null,
  );

  const [selectedCheckoutProfile, setSelectedCheckoutProfile] =
    useState<DossierProfile>('TIER_2_FEASIBILITY');
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const lookupRequestIdRef = useRef<number>(0);
  const wildfireAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      wildfireAbortRef.current?.abort();
    };
  }, []);

  const fetchWildfirePreview = useCallback(async (parcel: ScreenedParcel) => {
    wildfireAbortRef.current?.abort();

    if (!parcel.coordinates || parcel.coordinates.length !== 2) {
      setWildfirePreview(null);
      setWildfireStatus('no_coordinates');
      return;
    }

    if (typeof fetch !== 'function') {
      setWildfirePreview(null);
      setWildfireStatus('unavailable');
      return;
    }

    const controller = new AbortController();
    wildfireAbortRef.current = controller;
    setWildfireStatus('loading');
    setWildfirePreview(null);

    try {
      const parcelSg26 =
        parcel.sg26Code.trim() ||
        (parcel.erfNumber.trim() ? `ERF-${parcel.erfNumber.trim()}` : 'PUBLIC-PREVIEW-PARCEL');

      const response = await fetch(resolveApiUrl('/api/environmental/risk'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26,
          coordinates: parcel.coordinates,
          preview: true,
        }),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (response.status === 429) {
        setWildfirePreview(null);
        setWildfireStatus('rate_limited');
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        data?: EnvironmentalRiskPreviewResult;
      } | null;

      if (controller.signal.aborted) return;

      if (
        !response.ok ||
        !payload?.data ||
        payload.data.dataAvailability === 'unavailable' ||
        payload.data.riskTier === 'UNAVAILABLE'
      ) {
        setWildfirePreview(payload?.data ?? null);
        setWildfireStatus('unavailable');
        return;
      }

      setWildfirePreview(payload.data);
      setWildfireStatus('ready');
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      const isAbort =
        error instanceof Error && (error.name === 'AbortError' || error.message === 'Aborted');
      if (isAbort) return;

      setWildfirePreview(null);
      setWildfireStatus('unavailable');
    }
  }, []);

  const activateParcel = useCallback(
    (parcel: ScreenedParcel) => {
      setScreenedParcel(parcel);
      setErfInput(parcel.erfNumber);
      setSuburbInput(parcel.suburb);
      if (parcel.municipality) {
        setMunicipalityInput(parcel.municipality);
      }
      setLookupError(null);
      setAmbiguousSuburbs([]);
      void fetchWildfirePreview(parcel);
    },
    [fetchWildfirePreview],
  );

  const handleAddressSelect = useCallback(
    (match: CoctAddressSuggestion) => {
      activateParcel({
        sg26Code: match.sg26Code || '',
        erfNumber: match.erfNumber || '',
        suburb: match.suburb || '',
        address: match.address || `Erf ${match.erfNumber}, ${match.suburb}`,
        municipality: 'City of Cape Town',
        zoning: match.zoning ?? null,
        extentM2: typeof match.extentM2 === 'number' ? match.extentM2 : null,
        coordinates: Array.isArray(match.coordinates) ? match.coordinates : null,
        isProvincialFarm: false,
      });
    },
    [activateParcel],
  );

  const handleManualScreen = useCallback(
    (event: React.SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault();
      const cleanedErf = erfInput.trim();
      const cleanedSuburb = suburbInput.trim();
      const cleanedMunicipality = municipalityInput.trim() || 'City of Cape Town';

      if (!cleanedSuburb && !cleanedErf) {
        setLookupError('Enter a suburb or Erf number to run a parcel hazard preview.');
        return;
      }

      const isProvincial = !/city of cape town|cape town metro/i.test(cleanedMunicipality);
      const displayAddress = cleanedErf
        ? `Erf ${cleanedErf}${cleanedSuburb ? `, ${cleanedSuburb}` : ''}`
        : cleanedSuburb;

      activateParcel({
        sg26Code: '',
        erfNumber: cleanedErf,
        suburb: cleanedSuburb,
        address: displayAddress,
        municipality: cleanedMunicipality,
        zoning: null,
        extentM2: null,
        coordinates: null,
        isProvincialFarm: isProvincial,
      });
    },
    [erfInput, suburbInput, municipalityInput, activateParcel],
  );

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setLookupError('Enter an Erf number to look up parcel coordinates and zoning.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setLookupError(
          'Live parcel lookup is unavailable in this environment. Use Screen Manually below.',
        );
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;
      setIsLookingUpErf(true);
      setLookupError(null);
      setAmbiguousSuburbs([]);

      try {
        const params = new URLSearchParams({ erfNumber: erfQuery });
        if (suburbQuery) {
          params.set('suburb', suburbQuery);
        }
        const response = await fetch(
          resolveApiUrl(`/api/commercial/lookup/erf?${params.toString()}`),
        );
        if (lookupRequestIdRef.current !== requestId) return;

        if (response.status === 409) {
          const payload = (await response.json().catch(() => null)) as {
            suburbs?: string[];
          } | null;
          const suburbs = Array.isArray(payload?.suburbs) ? payload.suburbs : [];
          setAmbiguousSuburbs(suburbs);
          setLookupError(
            suburbs.length > 0
              ? 'Multiple Cape Town suburbs share this Erf number. Choose a suburb below.'
              : 'Multiple suburbs match this Erf number. Enter the suburb name and retry.',
          );
          return;
        }

        if (response.status === 404) {
          setLookupError(
            'Parcel was not found in the City of Cape Town cadastre. Check the Erf number or use Screen Manually for provincial areas.',
          );
          return;
        }

        if (!response.ok) {
          setLookupError(
            response.status === 503
              ? 'City of Cape Town cadastre lookup is temporarily unavailable. You can still screen manually below.'
              : 'Unable to look up this parcel right now. You can still screen manually below.',
          );
          return;
        }

        const data = (await response.json()) as {
          sg26Code?: string;
          erfNumber?: string;
          suburb?: string;
          municipality?: string;
          zoning?: string;
          extentM2?: number | null;
          address?: string;
          coordinates?: [number, number] | null;
        };

        if (lookupRequestIdRef.current !== requestId) return;

        const resolvedMunicipality = (data.municipality || 'City of Cape Town').trim();
        const isProvincial = !/city of cape town|cape town metro/i.test(resolvedMunicipality);

        activateParcel({
          sg26Code: data.sg26Code || '',
          erfNumber: data.erfNumber || erfQuery,
          suburb: data.suburb || suburbQuery,
          address:
            data.address ||
            `Erf ${data.erfNumber || erfQuery}, ${data.suburb || suburbQuery || 'Cape Town'}`,
          municipality: resolvedMunicipality,
          zoning: data.zoning ?? null,
          extentM2: typeof data.extentM2 === 'number' ? data.extentM2 : null,
          coordinates: Array.isArray(data.coordinates) ? data.coordinates : null,
          isProvincialFarm: isProvincial,
        });
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setLookupError(
          'City of Cape Town cadastre lookup is temporarily unavailable. You can still screen manually below.',
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, activateParcel],
  );

  const screening = useMemo(() => {
    if (!screenedParcel) return null;
    return screenParcelHazards({
      sg26Code: screenedParcel.sg26Code,
      erfNumber: screenedParcel.erfNumber,
      suburb: screenedParcel.suburb,
      address: screenedParcel.address,
      coordinates: screenedParcel.coordinates,
      municipality: screenedParcel.municipality,
      isProvincialFarm: screenedParcel.isProvincialFarm,
    });
  }, [screenedParcel]);

  const wildfirePresentation = useMemo(
    () => formatWildfirePreviewPresentation(wildfirePreview, wildfireStatus),
    [wildfirePreview, wildfireStatus],
  );

  const popiaNotice = getPopiaWarrantyNotice();
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const activeTierSpec = DOSSIER_TIERS[selectedCheckoutProfile];

  const handleOpenTier2Checkout = useCallback(() => {
    setSelectedCheckoutProfile('TIER_2_FEASIBILITY');
    setIsCheckoutOpen(true);
  }, []);

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-5xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Hazard Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            Free Single-Parcel Peril Preview · Cape Town Metro
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Parcel Hazard Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen a Cape Town street address or Erf for headline floodline exposure, Cape Flats
            shallow water-table indicators, coastal setback proximity, live NASA FIRMS wildfire
            activity, and statutory hard-blocker counts before making an offer or quoting cover.
          </p>
        </header>

        {/* Parcel Lookup & Manual Fallback */}
        <section
          aria-labelledby="hazard-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-1">
            <h2 id="hazard-lookup-heading" className="text-lg font-bold text-fg-primary">
              1. Identify a single parcel
            </h2>
            <p className="text-xs text-fg-secondary">
              Search by Cape Town street address for instant coordinate resolution, or enter an Erf
              number and suburb manually.
            </p>
          </div>

          <CoctAddressAutocompleteInput
            id="hazard-address-autocomplete"
            variant="editorial"
            label="Search by Cape Town street address"
            placeholder="e.g. 12 Kloof Nek Road, Gardens or 45 Main Road, Retreat"
            helperText="Type at least 3 characters to resolve SG26 code, Erf number, suburb, and coordinates without signing in."
            onSelectMatch={handleAddressSelect}
          />

          <form
            onSubmit={handleManualScreen}
            className="pt-4 border-t border-border-default space-y-4"
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              Or enter Erf, suburb, and municipality manually
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="hazard-erf-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Erf number
                </label>
                <input
                  id="hazard-erf-input"
                  type="text"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  placeholder="e.g. 1234"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="hazard-suburb-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Suburb
                </label>
                <input
                  id="hazard-suburb-input"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  placeholder="e.g. Retreat, Sea Point, Stellenbosch"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="hazard-municipality-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
                >
                  Municipality
                </label>
                <input
                  id="hazard-municipality-input"
                  type="text"
                  value={municipalityInput}
                  onChange={(e) => setMunicipalityInput(e.target.value)}
                  placeholder="City of Cape Town"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleErfLookup()}
                disabled={isLookingUpErf}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-primary-500/40 bg-primary-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-primary-700 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {isLookingUpErf ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Look Up Parcel</span>
              </button>

              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border-control bg-muted px-4 py-2 text-xs font-bold uppercase tracking-wider text-fg-primary hover:border-primary-500/60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Screen Manually</span>
              </button>
            </div>

            {lookupError && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-state-error/30 bg-state-error/10 px-3 py-2 text-xs text-state-error"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{lookupError}</span>
              </p>
            )}

            {ambiguousSuburbs.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-fg-secondary">
                  Select the matching Cape Town suburb:
                </p>
                <div className="flex flex-wrap gap-2">
                  {ambiguousSuburbs.map((suburbOption) => (
                    <button
                      key={suburbOption}
                      type="button"
                      onClick={() => void handleErfLookup(erfInput, suburbOption)}
                      className="inline-flex min-h-[44px] items-center rounded-lg border border-primary-500/40 bg-primary-500/10 px-3 py-1.5 text-xs font-semibold text-primary-300 hover:bg-primary-500/20 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {suburbOption}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </form>
        </section>

        {/* Screening Results Card */}
        <section
          aria-labelledby="hazard-results-heading"
          data-testid="hazard-results-card"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2 id="hazard-results-heading" className="text-lg font-bold text-fg-primary">
                2. Headline peril screening preview
              </h2>
              {screenedParcel ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-fg-primary">
                    <MapPin className="h-3.5 w-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 whitespace-normal break-words">
                      {screenedParcel.address}
                    </span>
                  </span>
                  {screenedParcel.erfNumber && (
                    <span className="rounded-md border border-border-default bg-muted px-2 py-0.5 font-mono text-[11px]">
                      Erf {screenedParcel.erfNumber}
                    </span>
                  )}
                  {screenedParcel.suburb && (
                    <span className="rounded-md border border-border-default bg-muted px-2 py-0.5 font-mono text-[11px]">
                      {screenedParcel.suburb}
                    </span>
                  )}
                  {screenedParcel.sg26Code && (
                    <span className="rounded-md border border-border-default bg-muted px-2 py-0.5 font-mono text-[11px]">
                      SG26 {screenedParcel.sg26Code}
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-xs text-fg-secondary">
                  Select a Cape Town street address above or enter an Erf and suburb to preview
                  headline flood, water-table, coastal, wildfire, and statutory blocker signals.
                </p>
              )}
            </div>

            {screenedParcel && (
              <button
                type="button"
                onClick={handleOpenTier2Checkout}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-primary-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-primary-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Unlock Full Dossier ({tier2Spec.shortLabel})</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            )}
          </div>

          {screening && screenedParcel ? (
            <>
              {screening.floodAndWaterTable.isProvincialScreening &&
                screening.floodAndWaterTable.provincialNotice && (
                  <div
                    role="status"
                    data-testid="provincial-screening-notice"
                    className="flex items-start gap-3 rounded-xl border border-state-warning/30 bg-state-warning/10 p-4 text-xs text-fg-primary"
                  >
                    <AlertTriangle
                      className="h-4 w-4 text-state-warning shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1 min-w-0">
                      <p className="font-bold text-state-warning uppercase tracking-wider text-[11px]">
                        Provincial Screening Notice (Outside City of Cape Town Metro)
                      </p>
                      <p className="text-fg-secondary leading-relaxed">
                        {screening.floodAndWaterTable.provincialNotice}
                      </p>
                    </div>
                  </div>
                )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {/* 1. Flood Risk Band */}
                <article
                  data-testid="hazard-card-flood"
                  className="rounded-xl border border-border-default bg-muted p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <Droplets className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                      Flood Risk Band
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${getToneClasses(getFloodTierTone(screening.floodAndWaterTable.floodRiskTier))}`}
                    >
                      {screening.floodAndWaterTable.floodRiskTier}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-fg-primary">
                    {screening.floodAndWaterTable.catchmentName}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Composite parcel risk band:{' '}
                    <span className="font-semibold text-fg-primary">
                      {screening.propertyRisk.band}
                    </span>
                    . Full 1:50 and 1:100-year floodline clauses are included in the Tier 2
                    dossier.
                  </p>
                </article>

                {/* 2. Cape Flats Shallow Water Table */}
                <article
                  data-testid="hazard-card-water-table"
                  className="rounded-xl border border-border-default bg-muted p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <Info className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                      Cape Flats Water Table
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${getToneClasses(
                        screening.floodAndWaterTable.isProvincialScreening
                          ? 'neutral'
                          : screening.floodAndWaterTable.hasWaterTableAlert
                            ? 'warning'
                            : 'success',
                      )}`}
                    >
                      {screening.floodAndWaterTable.isProvincialScreening
                        ? 'Unverified'
                        : screening.floodAndWaterTable.hasWaterTableAlert
                          ? 'Shallow Alert'
                          : 'Standard'}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-fg-primary">
                    {screening.floodAndWaterTable.waterTableDepthEstimate}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {screening.floodAndWaterTable.isProvincialScreening
                      ? 'Outside the Cape Flats aquifer model; groundwater depth requires provincial hydrogeological verification.'
                      : screening.floodAndWaterTable.isLowLyingCatchment
                        ? 'Suburb falls within a recognized low-lying Cape Flats stormwater basin.'
                        : 'No Cape Flats low-lying stormwater detention basin trigger detected from suburb profile.'}
                  </p>
                </article>

                {/* 3. Coastal Exposure Band */}
                <article
                  data-testid="hazard-card-coastal"
                  className="rounded-xl border border-border-default bg-muted p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <Waves className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                      Coastal Exposure
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${getToneClasses(getCoastalBandTone(screening.coastalExposure.band))}`}
                    >
                      {screening.coastalExposure.band}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-fg-primary">
                    {screening.coastalExposure.label}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {screening.coastalExposure.distanceBandLabel}. Coastal setback verification
                    requires the Tier 2 feasibility dossier.
                  </p>
                </article>

                {/* 4. Live NASA FIRMS Wildfire Proximity */}
                <article
                  data-testid="hazard-card-wildfire"
                  className="rounded-xl border border-border-default bg-muted p-4 space-y-3 md:col-span-2 lg:col-span-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <Flame className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                      Wildfire Proximity (NASA FIRMS)
                    </span>
                    <span
                      data-testid="wildfire-tier-badge"
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${getToneClasses(wildfirePresentation.tone)}`}
                    >
                      {wildfirePresentation.tierLabel}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-fg-primary">
                    {wildfirePresentation.headline}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {wildfirePresentation.detail}
                  </p>
                  <p className="text-[11px] text-fg-secondary">{wildfirePresentation.wuiNote}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {wildfirePresentation.attribution && (
                      <span className="text-[11px] font-mono text-fg-secondary">
                        Source: {wildfirePresentation.attribution}
                      </span>
                    )}
                    {(wildfireStatus === 'unavailable' || wildfireStatus === 'rate_limited') &&
                      screenedParcel.coordinates && (
                        <button
                          type="button"
                          onClick={() => void fetchWildfirePreview(screenedParcel)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500/60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retry Wildfire Preview</span>
                        </button>
                      )}
                  </div>
                </article>

                {/* 5. Statutory Blocker Count */}
                <article
                  data-testid="hazard-card-blockers"
                  className="rounded-xl border border-border-default bg-muted p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <ShieldAlert
                        className="h-4 w-4 text-primary-400 shrink-0"
                        aria-hidden="true"
                      />
                      Statutory Blockers
                    </span>
                    <span
                      data-testid="statutory-blocker-count"
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${getToneClasses(
                        screening.statutoryBlockers.fatalBlockersCount > 0
                          ? 'error'
                          : screening.statutoryBlockers.conditionalGatesCount > 0
                            ? 'warning'
                            : 'success',
                      )}`}
                    >
                      {screening.statutoryBlockers.activeBlockersCount} Active
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-fg-primary">
                    {screening.statutoryBlockers.fatalBlockersCount} fatal blocker
                    {screening.statutoryBlockers.fatalBlockersCount === 1 ? '' : 's'} ·{' '}
                    {screening.statutoryBlockers.conditionalGatesCount} conditional gate
                    {screening.statutoryBlockers.conditionalGatesCount === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Detailed statutory clauses, coastal and stormwater notices, and approval
                    pathways are unlocked in the Tier 2 dossier.
                  </p>
                </article>
              </div>

              {/* Locked Full Evidence Callout */}
              <div className="rounded-xl border border-primary-500/30 bg-primary-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary-300">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Full Evidence Locked to {tier2Spec.shortLabel}
                  </div>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Unlock full parcel hazard breakdown, exact NASA FIRMS hotspot distances and
                    5-year fire counts, detailed statutory blocker clauses, and a cryptographically
                    sealed PDF dossier.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="unlock-tier2-primary-btn"
                  onClick={handleOpenTier2Checkout}
                  className="shrink-0 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-primary-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Order {tier2Spec.shortLabel} Dossier</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-border-default bg-muted p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-fg-primary">
                No parcel selected yet
              </p>
              <p className="text-xs text-fg-secondary max-w-xl mx-auto">
                Start typing a Cape Town street address above (or enter an Erf and suburb manually)
                to generate an instant single-parcel hazard preview.
              </p>
            </div>
          )}

          {/* Mandatory Results Card Compliance & Parcel-Scoped Advisory Framing */}
          <div className="pt-4 border-t border-border-default space-y-2 text-[11px] leading-relaxed text-fg-secondary">
            <p>{SINGLE_PARCEL_ADVISORY_COPY}</p>
            <p className="flex items-start gap-1.5">
              <Shield className="h-3.5 w-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
              <span>{popiaNotice}</span>
            </p>
          </div>
        </section>

        {/* Checkout & Tier Comparison Panel */}
        <section
          aria-labelledby="hazard-checkout-heading"
          data-testid="hazard-checkout-panel"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 id="hazard-checkout-heading" className="text-lg font-bold text-fg-primary">
                3. Compare dossier tiers and order a sealed parcel report
              </h2>
              <p className="text-xs text-fg-secondary">
                Environmental hazard screening and statutory hard-blocker checks are included in{' '}
                <span className="font-semibold text-fg-primary">{tier2Spec.title}</span> (
                {tier2Spec.shortLabel}) and excluded from{' '}
                <span className="font-semibold text-fg-primary">
                  {DOSSIER_TIERS.TIER_1_FACTUAL.shortLabel}
                </span>
                .
              </p>
            </div>

            <button
              type="button"
              data-testid="checkout-panel-cta-btn"
              onClick={() => setIsCheckoutOpen(true)}
              className="shrink-0 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-primary-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-primary-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Checkout {activeTierSpec.shortLabel}</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </div>

          <DossierTierComparisonTable
            selectedProfile={selectedCheckoutProfile}
            onSelectTier={setSelectedCheckoutProfile}
            variant="full"
          />

          <div className="pt-2 space-y-2 text-[11px] leading-relaxed text-fg-secondary">
            <p>{SINGLE_PARCEL_ADVISORY_COPY}</p>
            <p className="flex items-start gap-1.5">
              <Shield className="h-3.5 w-3.5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
              <span>{popiaNotice}</span>
            </p>
          </div>
        </section>

        {/* Cross-links Footer */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Need rates, zoning, or second-dwelling checks for the same parcel? Explore our other
            free public screeners.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second-Dwelling Screener
            </Link>
            <Link
              to="/str-screener"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              STR Screener
            </Link>
            <Link
              to="/sources"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Data Catalog
            </Link>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={screenedParcel?.erfNumber ?? erfInput.trim()}
            suburb={screenedParcel?.suburb ?? suburbInput.trim()}
            initialProfile={selectedCheckoutProfile}
            user={user}
          />
        </Suspense>
      )}
    </div>
  );
};
