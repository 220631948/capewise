/**
 * ============================================================
 * FILE: src/pages/HazardScreenerPage.tsx
 * PURPOSE:
 *   Public route (/hazard-screener) under PublicLayout enabling Cape Town
 *   homebuyers and insurers to screen a single parcel for floodlines,
 *   Cape Flats shallow water-table catchments, coastal distance/setback
 *   exposure, and statutory hard blockers entirely client-side, while
 *   gating live NASA FIRMS wildfire telemetry behind account sign-in
 *   or R450 Tier 2 Feasibility Dossier checkout.
 *
 * RESPONSIBILITIES:
 *   - Resolve Cape Town parcels via CoctAddressAutocompleteInput or manual Erf/Suburb lookup
 *   - Run client-side hazard evaluation via evaluatePublicParcelHazards()
 *   - Render explicit locked NASA FIRMS wildfire card for signed-out guests (zero fabricated scores)
 *   - Invoke authenticated POST /api/environmental/risk for signed-in users with fail-closed UNAVAILABLE handling
 *   - Render DossierTierComparisonTable (Tier 1 R199 vs Tier 2 R450) from DOSSIER_TIERS
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-filled with erfNumber, suburb, and TIER_2_FEASIBILITY
 *   - Render getPopiaWarrantyNotice() and single-parcel advisory framing
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & advisory hazard screening route ('/hazard-screener') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - HazardScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, DossierTierComparisonTable, getPopiaWarrantyNotice)
 *   - @/services/environmental/publicHazardScreener
 *   - @/utils/apiConfig (resolveApiUrl, isAbortError)
 *
 * DATA FLOW:
 *   Input: Street address selection or manual Erf/Suburb lookup; optional authenticated user
 *   Output: Client-side flood/water-table/coastal/blocker summary, gated or live NASA FIRMS
 *           wildfire card, and lazy Tier 2 dossier checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created public /hazard-screener route with client-side flood/coastal/blocker
 *     screening and gated NASA FIRMS wildfire telemetry.
 *
 * AI AGENT NOTES:
 *   - Never call POST /api/environmental/risk while signed out.
 *   - Never import ClimateResilienceService.ts.
 *   - Never fabricate a low or zero wildfire score.
 *   - Read dossier copy and prices exclusively from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded and avoid raw section symbols in UI copy.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Droplets,
  FileCheck2,
  Flame,
  Info,
  Link as LinkIcon,
  Lock,
  LogIn,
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
  buildUnavailableWildfireResult,
  evaluatePublicParcelHazards,
  formatDistanceMeters,
  parseWildfireRiskResponse,
  type PublicHazardParcelInput,
} from '@/services/environmental/publicHazardScreener';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import { isAbortError, resolveApiUrl } from '@/utils/apiConfig';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface HazardScreenerPageProps {
  /** Optional auth user override for deterministic unit testing without mutating global auth state. */
  authUserOverride?: { email?: string | null; uid?: string } | null;
}

const VERDICT_LABELS: Record<string, string> = {
  HAZARD_INTERSECTS: 'Mapped Hazard Intersects',
  BUFFER_PROXIMITY: 'Within 100m Hazard Buffer',
  NO_MAPPED_INTERSECTION: 'Outside Mapped Polygons (Advisory)',
  UNKNOWN: 'Coordinates Required',
};

function getRiskTierBadgeClass(tier: string): string {
  const upper = tier.toUpperCase();
  if (upper === 'CRITICAL' || upper === 'EXTREME' || upper === 'HIGH') {
    return 'border-state-error/30 bg-state-error-bg text-state-error';
  }
  if (upper === 'MODERATE') {
    return 'border-state-warning/30 bg-state-warning-bg text-state-warning';
  }
  if (upper === 'LOW') {
    return 'border-state-success/30 bg-state-success-bg text-state-success';
  }
  return 'border-border-default bg-muted text-fg-secondary';
}

function getWildfireBadgeLabel(tier: EnvironmentalRiskResult['riskTier']): string {
  switch (tier) {
    case 'EXTREME':
    case 'HIGH':
      return 'ELEVATED WILDFIRE EXPOSURE';
    case 'MODERATE':
      return 'BUFFER PROXIMITY';
    case 'LOW':
      return 'NO ACTIVE MAPPED INCIDENTS';
    default:
      return 'DATA CURRENTLY UNAVAILABLE';
  }
}

function formatWildfireDistance(distanceMeters: number | null): string {
  if (distanceMeters === null || !Number.isFinite(distanceMeters)) {
    return 'None active within 10 km';
  }
  if (distanceMeters >= 1000) {
    return `${(distanceMeters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(distanceMeters)} m`;
}

export const HazardScreenerPage: React.FC<HazardScreenerPageProps> = ({ authUserOverride }) => {
  useRouteMeta({
    title: 'Cape Town Flood, Coastal & Wildfire Hazard Screener — CapeWise GIS',
    description:
      'Screen a Cape Town parcel for 1:50 and 1:100 floodlines, Cape Flats shallow water-table catchments, coastal setback distance, and statutory hard blockers without signing in.',
  });

  const auth = useOptionalAuth();
  const activeUser = authUserOverride !== undefined ? authUserOverride : (auth?.user ?? null);
  const isSignedIn = Boolean(activeUser);

  const [erfInput, setErfInput] = useState<string>('');
  const [suburbInput, setSuburbInput] = useState<string>('');
  const [selectedParcel, setSelectedParcel] = useState<PublicHazardParcelInput | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [selectedTier, setSelectedTier] = useState<DossierProfile>('TIER_2_FEASIBILITY');
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const [wildfireAssessment, setWildfireAssessment] = useState<EnvironmentalRiskResult | null>(
    null
  );
  const [isWildfireLoading, setIsWildfireLoading] = useState<boolean>(false);
  const [wildfireRetryTick, setWildfireRetryTick] = useState<number>(0);

  const lookupRequestIdRef = useRef<number>(0);

  const screening = useMemo(
    () => (selectedParcel ? evaluatePublicParcelHazards(selectedParcel) : null),
    [selectedParcel]
  );

  const handleSelectAddressMatch = useCallback((match: CoctAddressSuggestion) => {
    setLookupError(null);
    setAmbiguousSuburbs([]);
    setErfInput(match.erfNumber);
    setSuburbInput(match.suburb);
    setSelectedParcel({
      sg26Code: match.sg26Code,
      erfNumber: match.erfNumber,
      suburb: match.suburb,
      address: match.address,
      zoning: match.zoning ?? null,
      extentM2: match.extentM2 ?? null,
      coordinates: match.coordinates ?? null,
    });
  }, []);

  const handleManualErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setLookupError('Enter an Erf number to screen a City of Cape Town parcel.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        if (suburbQuery) {
          setSelectedParcel({
            erfNumber: erfQuery,
            suburb: suburbQuery,
            coordinates: null,
          });
          setLookupError(
            'Live cadastre lookup is unavailable here. Showing suburb-level catchment screening without parcel coordinates.'
          );
        } else {
          setLookupError('Live cadastre lookup is unavailable. Enter both Erf and suburb to continue.');
        }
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

        const response = await fetch(resolveApiUrl(`/api/commercial/lookup/erf?${params.toString()}`));
        if (lookupRequestIdRef.current !== requestId) return;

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
          if (suburbs.length > 0) {
            setAmbiguousSuburbs(suburbs);
          } else {
            setLookupError(
              'Multiple suburbs match this Erf number. Specify a suburb below and try again.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still run suburb-level catchment screening below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or add a suburb.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. Enter a suburb to run suburb-level catchment screening, or try again shortly.'
          );
          return;
        }

        const rawCoords = payload.coordinates;
        const coordinates: [number, number] | null =
          Array.isArray(rawCoords) &&
          rawCoords.length === 2 &&
          typeof rawCoords[0] === 'number' &&
          typeof rawCoords[1] === 'number'
            ? [rawCoords[0], rawCoords[1]]
            : null;

        const nextErf =
          typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
            ? payload.erfNumber.trim()
            : erfQuery;
        const nextSuburb =
          typeof payload.suburb === 'string' ? payload.suburb.trim() : suburbQuery;
        const nextSg26 =
          typeof payload.sg26Code === 'string' && payload.sg26Code.trim()
            ? payload.sg26Code.trim()
            : null;
        const nextAddress = typeof payload.address === 'string' ? payload.address.trim() : '';
        const nextZoning = typeof payload.zoning === 'string' ? payload.zoning.trim() : null;
        const nextExtent =
          typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
            ? payload.extentM2
            : null;

        setErfInput(nextErf);
        setSuburbInput(nextSuburb);
        setSelectedParcel({
          sg26Code: nextSg26,
          erfNumber: nextErf,
          suburb: nextSuburb,
          address: nextAddress,
          zoning: nextZoning,
          extentM2: nextExtent,
          coordinates,
        });
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setLookupError(
          'Unable to reach City of Cape Town cadastre lookup. You can run suburb-level catchment screening below or try again shortly.'
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput]
  );

  const handleManualFallbackScreen = useCallback(() => {
    const erf = erfInput.trim();
    const suburb = suburbInput.trim();
    if (!erf && !suburb) {
      setLookupError('Enter an Erf number and suburb to run a manual catchment screen.');
      return;
    }
    setLookupError(null);
    setAmbiguousSuburbs([]);
    setSelectedParcel({
      erfNumber: erf || 'Unverified',
      suburb: suburb || 'Cape Town',
      coordinates: null,
    });
  }, [erfInput, suburbInput]);

  // Authenticated-only live NASA FIRMS wildfire telemetry via existing POST /api/environmental/risk.
  // Never fires while signed out; fails closed to UNAVAILABLE on any upstream error.
  const wildfireParcelSg26 = screening?.parcel.sg26Code ?? null;
  const wildfireCoords = screening?.parcel.coordinates ?? null;
  const wildfireLng = wildfireCoords?.[0] ?? null;
  const wildfireLat = wildfireCoords?.[1] ?? null;

  useEffect(() => {
    if (!isSignedIn || !wildfireCoords || wildfireLng === null || wildfireLat === null) {
      setWildfireAssessment(null);
      setIsWildfireLoading(false);
      return;
    }

    if (typeof fetch !== 'function') {
      setWildfireAssessment(
        buildUnavailableWildfireResult(wildfireParcelSg26 || 'UNVERIFIED-PARCEL', 'upstream_error')
      );
      setIsWildfireLoading(false);
      return;
    }

    const controller = new AbortController();
    const parcelSg26 = wildfireParcelSg26 || `ERF-${screening?.parcel.erfNumber || 'PARCEL'}`;

    setIsWildfireLoading(true);
    setWildfireAssessment(null);

    void (async () => {
      try {
        const response = await fetch(resolveApiUrl('/api/environmental/risk'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26,
            coordinates: [wildfireLng, wildfireLat],
          }),
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }

        if (controller.signal.aborted) return;

        const parsed = parseWildfireRiskResponse(payload);
        if (response.ok && parsed && parsed.dataAvailability === 'available') {
          setWildfireAssessment(parsed);
          return;
        }

        if (parsed && parsed.dataAvailability === 'unavailable') {
          setWildfireAssessment(parsed);
          return;
        }

        const reason = response.status === 504 ? 'timeout' : 'upstream_error';
        setWildfireAssessment(buildUnavailableWildfireResult(parcelSg26, reason));
      } catch (err: unknown) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setWildfireAssessment(buildUnavailableWildfireResult(parcelSg26, 'upstream_error'));
      } finally {
        if (!controller.signal.aborted) {
          setIsWildfireLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    isSignedIn,
    wildfireParcelSg26,
    wildfireCoords,
    wildfireLng,
    wildfireLat,
    wildfireRetryTick,
    screening?.parcel.erfNumber,
  ]);

  const handleOpenTier2Checkout = useCallback(() => {
    setSelectedTier('TIER_2_FEASIBILITY');
    setIsCheckoutOpen(true);
  }, []);

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const activeTierSpec = DOSSIER_TIERS[selectedTier];
  const popiaNotice = getPopiaWarrantyNotice();

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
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
        <span className="text-fg-secondary">Flood, Coastal &amp; Wildfire Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Waves className="w-4 h-4" aria-hidden="true" />
            Free Public Cape Town Parcel Screener · Advisory Hazard Preview
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Flood, Coastal &amp; Wildfire Hazard Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen a Cape Town parcel for 1:50 and 1:100 floodline exposure, Cape Flats shallow
            water-table catchments, coastal setback distance, and statutory hard-blocker indicators
            instantly — no sign-in required. Live NASA FIRMS wildfire telemetry unlocks with sign-in
            or a {tier2Spec.shortLabel} Feasibility Dossier.
          </p>
        </header>

        {/* Parcel Lookup Card */}
        <section
          aria-labelledby="hazard-parcel-lookup-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-1">
            <h2
              id="hazard-parcel-lookup-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Find Your Cape Town Parcel
            </h2>
            <p className="text-xs text-fg-secondary">
              Search by Cape Town street address for instant coordinate-backed floodline and coastal
              screening, or look up an Erf number manually below. Single-parcel advisory screening
              only.
            </p>
          </div>

          <CoctAddressAutocompleteInput
            id="hazard-street-address-input"
            label="Search by Cape Town street address"
            placeholder="e.g. 12 Beach Road, Milnerton or 45 Main Road, Retreat"
            helperText="Type at least 3 characters to resolve SG26, Erf, suburb, and parcel coordinates."
            suburbHint={suburbInput}
            variant="editorial"
            onSelectMatch={handleSelectAddressMatch}
          />

          <div className="border-t border-border-default pt-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              Or Look Up by Erf Number &amp; Suburb
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleManualErfLookup();
              }}
              className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="hazard-erf-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Erf Number
                </label>
                <input
                  id="hazard-erf-input"
                  type="text"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  placeholder="e.g. 1234"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-muted px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="hazard-suburb-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Suburb (optional)
                </label>
                <input
                  id="hazard-suburb-input"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  placeholder="e.g. Milnerton, Retreat, Sea Point"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-muted px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <button
                type="submit"
                disabled={isLookingUpErf}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                {isLookingUpErf ? 'Looking up...' : 'Screen Parcel'}
              </button>
            </form>
          </div>

          {ambiguousSuburbs.length > 0 && (
            <div
              role="region"
              aria-label="Suburb disambiguation"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 space-y-3"
            >
              <p className="text-xs font-semibold text-state-warning flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                Multiple suburbs match Erf {erfInput.trim()}. Select your suburb to continue:
              </p>
              <div className="flex flex-wrap gap-2">
                {ambiguousSuburbs.map((suburbOption) => (
                  <button
                    key={suburbOption}
                    type="button"
                    onClick={() => {
                      setSuburbInput(suburbOption);
                      void handleManualErfLookup(erfInput, suburbOption);
                    }}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {suburbOption}
                  </button>
                ))}
              </div>
            </div>
          )}

          {lookupError && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 text-xs text-state-warning space-y-2"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{lookupError}</span>
              </div>
              {suburbInput.trim().length > 0 && (
                <button
                  type="button"
                  onClick={handleManualFallbackScreen}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Run Suburb Catchment Screen for {suburbInput.trim()}
                </button>
              )}
            </div>
          )}

          {screening && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-state-success/30 bg-state-success-bg p-4 space-y-1.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-state-success">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Active Parcel: Erf {screening.parcel.erfNumber}
                  {screening.parcel.suburb ? ` · ${screening.parcel.suburb}` : ''}
                </span>
                {screening.parcel.sg26Code && (
                  <span className="rounded-full border border-state-success/40 bg-elevated px-2.5 py-0.5 font-mono text-fg-primary">
                    SG26: {screening.parcel.sg26Code}
                  </span>
                )}
                {screening.parcel.zoning && (
                  <span className="rounded-full border border-border-default bg-elevated px-2.5 py-0.5 font-mono text-fg-secondary">
                    Zoning: {screening.parcel.zoning}
                  </span>
                )}
              </div>
              <p className="text-xs text-fg-secondary">{screening.parcel.address}</p>
            </div>
          )}
        </section>

        {/* Results Grid */}
        {screening ? (
          <div className="space-y-6" data-testid="hazard-screening-results">
            {/* Headline Metrics Strip */}
            <section
              aria-labelledby="hazard-summary-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Client-Side Single-Parcel Advisory Preview
                  </p>
                  <h2 id="hazard-summary-heading" className="text-xl font-extrabold text-fg-primary">
                    Flood, Water-Table, Coastal &amp; Statutory Blocker Summary
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${getRiskTierBadgeClass(
                    screening.propertyRisk.band
                  )}`}
                >
                  Overall Hazard Band: {screening.propertyRisk.band} ({screening.propertyRisk.totalScore}/100)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* 1. Floodline Card */}
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                      <Waves className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                      Floodline
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${getRiskTierBadgeClass(
                        screening.floodAndWaterTable.floodRiskTier
                      )}`}
                    >
                      {screening.floodAndWaterTable.floodRiskTier}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-fg-primary">
                    {VERDICT_LABELS[screening.environmentalHazard.verdict] ||
                      screening.environmentalHazard.verdict}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {screening.environmentalHazard.primaryHazard
                      ? screening.environmentalHazard.primaryHazard.watercourseOrReach
                      : '1:50 / 1:100 promulgated floodline check'}
                  </p>
                </div>

                {/* 2. Cape Flats Water-Table Card */}
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                      <Droplets className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                      Water Table
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                        screening.floodAndWaterTable.hasWaterTableAlert
                          ? 'border-state-warning/30 bg-state-warning-bg text-state-warning'
                          : 'border-border-default bg-elevated text-fg-secondary'
                      }`}
                    >
                      {screening.floodAndWaterTable.isLowLyingCatchment ? 'Cape Flats Basin' : 'Standard'}
                    </span>
                  </div>
                  <p className="text-sm font-bold font-mono text-fg-primary">
                    {screening.floodAndWaterTable.waterTableDepthEstimate}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {screening.floodAndWaterTable.catchmentName}
                  </p>
                </div>

                {/* 3. Coastal Distance & Setback Card */}
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                      Coastal Distance
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                        screening.distanceToCoastMeters !== null &&
                        screening.distanceToCoastMeters < 100
                          ? 'border-state-error/30 bg-state-error-bg text-state-error'
                          : screening.distanceToCoastMeters !== null &&
                              screening.distanceToCoastMeters < 500
                            ? 'border-state-warning/30 bg-state-warning-bg text-state-warning'
                            : 'border-border-default bg-elevated text-fg-secondary'
                      }`}
                    >
                      {screening.coastalExposureBand}
                    </span>
                  </div>
                  <p className="text-sm font-bold font-mono text-fg-primary">
                    {formatDistanceMeters(screening.distanceToCoastMeters)}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Distance to nearest promulgated coastal setback / CPZ
                  </p>
                </div>

                {/* 4. Statutory Blockers Count Card */}
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                      Statutory Blockers
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                        screening.statutoryBlockers.fatalBlockersCount > 0
                          ? 'border-state-error/30 bg-state-error-bg text-state-error'
                          : screening.statutoryBlockers.conditionalGatesCount > 0
                            ? 'border-state-warning/30 bg-state-warning-bg text-state-warning'
                            : 'border-border-default bg-elevated text-fg-secondary'
                      }`}
                    >
                      {screening.statutoryBlockers.fatalBlockersCount > 0
                        ? 'Fatal Trigger'
                        : screening.statutoryBlockers.conditionalGatesCount > 0
                          ? 'Conditional Gate'
                          : 'Advisory'}
                    </span>
                  </div>
                  <p className="text-sm font-bold font-mono text-fg-primary">
                    {screening.activeBlockersCount} active{' '}
                    {screening.activeBlockersCount === 1 ? 'blocker' : 'blockers'}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {screening.statutoryBlockers.fatalBlockersCount} fatal ·{' '}
                    {screening.statutoryBlockers.conditionalGatesCount} conditional gates
                  </p>
                </div>
              </div>

              {/* Flood & Water-Table Advisory Details */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-3">
                  <h3 className="text-sm font-bold text-fg-primary">
                    Floodline &amp; Cape Flats Groundwater Advisory
                  </h3>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {screening.sanitizedHazardNotice}
                  </p>
                  {screening.floodAndWaterTable.statutoryWarning && (
                    <div className="rounded-lg border border-state-warning/30 bg-state-warning-bg p-3 text-xs text-state-warning">
                      {screening.floodAndWaterTable.statutoryWarning}
                    </div>
                  )}
                  {screening.floodAndWaterTable.waterTableAlert && (
                    <div className="rounded-lg border border-state-warning/30 bg-state-warning-bg p-3 text-xs text-state-warning">
                      {screening.floodAndWaterTable.waterTableAlert}
                    </div>
                  )}
                  <ul className="space-y-1.5 text-xs text-fg-secondary">
                    {screening.floodAndWaterTable.recommendations.map((rec) => (
                      <li key={rec} className="flex items-start gap-2">
                        <Info
                          className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Active Statutory Blockers Breakdown */}
                <div className="rounded-xl border border-border-default bg-muted p-4 space-y-3">
                  <h3 className="text-sm font-bold text-fg-primary">
                    Statutory Blocker &amp; Gate Findings
                  </h3>
                  {screening.activeBlockers.length > 0 ? (
                    <ul className="space-y-2.5">
                      {screening.activeBlockers.map((blocker) => (
                        <li
                          key={blocker.key}
                          className="rounded-lg border border-border-default bg-elevated p-3 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-fg-primary">{blocker.name}</span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                                blocker.severity === 'FATAL_BLOCKER'
                                  ? 'border-state-error/30 bg-state-error-bg text-state-error'
                                  : 'border-state-warning/30 bg-state-warning-bg text-state-warning'
                              }`}
                            >
                              {blocker.severity === 'FATAL_BLOCKER'
                                ? 'Fatal Blocker'
                                : 'Conditional Gate'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-primary-400">{blocker.statute}</p>
                          <p className="text-xs text-fg-secondary">{blocker.statutoryNotice}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      No mapped 1:100 floodline or coastal setback blockers triggered in this
                      client-side preview. Absence of mapped blockers is advisory only and does not
                      certify a parcel as flood-clear or exempt from site-specific engineering or
                      heritage checks.
                    </p>
                  )}
                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    {screening.statutoryBlockers.advisoryDisclaimer}
                  </p>
                </div>
              </div>

              {/* POPIA & Parcel-Scoped Advisory Notice */}
              <div className="rounded-xl border border-border-default bg-muted p-3.5 text-xs text-fg-secondary flex items-start gap-2.5">
                <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p>{popiaNotice}</p>
                  <p className="text-[11px]">
                    Advisory single-parcel screening only. City of Cape Town open data layers are
                    not redistributed in bulk, and results do not constitute an insurer warranty or
                    formal municipal flood certificate.
                  </p>
                </div>
              </div>
            </section>

            {/* Wildfire Telemetry Card (Locked for guests / Live NASA FIRMS for signed-in users) */}
            <section
              aria-labelledby="hazard-wildfire-heading"
              data-testid="hazard-wildfire-section"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-state-warning-bg border border-state-warning/30 text-state-warning flex items-center justify-center shrink-0">
                    {isSignedIn ? (
                      <Flame className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Lock className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <h2 id="hazard-wildfire-heading" className="text-lg font-extrabold text-fg-primary">
                      Live NASA FIRMS Wildfire Telemetry
                    </h2>
                    <p className="text-xs text-fg-secondary">
                      72-hour near-real-time thermal hotspots and 5-year historical wildfire
                      proximity
                    </p>
                  </div>
                </div>

                {!isSignedIn ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-state-warning/30 bg-state-warning-bg px-3 py-1 text-xs font-bold text-state-warning">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Locked — Sign In or {tier2Spec.shortLabel}
                  </span>
                ) : isWildfireLoading ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-muted px-3 py-1 text-xs font-bold text-fg-secondary">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Querying NASA FIRMS...
                  </span>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${getRiskTierBadgeClass(
                      wildfireAssessment?.riskTier ?? 'UNAVAILABLE'
                    )}`}
                  >
                    {getWildfireBadgeLabel(wildfireAssessment?.riskTier ?? 'UNAVAILABLE')}
                  </span>
                )}
              </div>

              {!isSignedIn ? (
                <div className="space-y-4" data-testid="wildfire-locked-preview">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-border-default bg-muted p-3.5 text-center">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Active Hotspots (72h)
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-secondary">Locked</p>
                    </div>
                    <div className="rounded-xl border border-border-default bg-muted p-3.5 text-center">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Nearest Fire Detection
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-secondary">Locked</p>
                    </div>
                    <div className="rounded-xl border border-border-default bg-muted p-3.5 text-center">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        5-Year Fire History (5 km)
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-secondary">Locked</p>
                    </div>
                  </div>

                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Live NASA FIRMS satellite wildfire telemetry is gated to authenticated sessions
                    and paid parcel feasibility dossiers. No wildfire score is estimated or inferred
                    while signed out.
                  </p>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleOpenTier2Checkout}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-700 px-5 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Unlock Full Hazard Dossier ({tier2Spec.shortLabel})
                      <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </button>
                    <Link
                      to="/sign-in"
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Sign In for Live Wildfire Telemetry
                    </Link>
                  </div>
                </div>
              ) : !screening.hasValidCoordinates ? (
                <div className="rounded-xl border border-border-default bg-muted p-4 text-xs text-fg-secondary">
                  Select a Cape Town street address or resolve an Erf with parcel coordinates to
                  query live NASA FIRMS wildfire telemetry.
                </div>
              ) : isWildfireLoading ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 animate-pulse"
                >
                  <div className="h-16 rounded-xl bg-muted border border-border-default" />
                  <div className="h-16 rounded-xl bg-muted border border-border-default" />
                  <div className="h-16 rounded-xl bg-muted border border-border-default" />
                </div>
              ) : (
                <div className="space-y-4" data-testid="wildfire-live-results">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-center">
                    <div className="rounded-xl border border-border-default bg-muted p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Risk Tier
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-primary">
                        {wildfireAssessment?.riskTier ?? 'UNAVAILABLE'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-default bg-muted p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Active (72h / 10 km)
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-primary">
                        {wildfireAssessment && wildfireAssessment.riskTier !== 'UNAVAILABLE'
                          ? wildfireAssessment.activeFiresWithin10km
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-default bg-muted p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Nearest Fire
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-primary">
                        {wildfireAssessment && wildfireAssessment.riskTier !== 'UNAVAILABLE'
                          ? formatWildfireDistance(wildfireAssessment.nearestFireDistanceMeters)
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border-default bg-muted p-3.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                        5-Year History (5 km)
                      </p>
                      <p className="mt-1 text-sm font-mono font-bold text-fg-primary">
                        {wildfireAssessment && wildfireAssessment.riskTier !== 'UNAVAILABLE'
                          ? `${wildfireAssessment.historicalFiresWithin5km ?? 0} fires`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  {(!wildfireAssessment || wildfireAssessment.riskTier === 'UNAVAILABLE') && (
                    <div
                      role="alert"
                      className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-state-warning"
                    >
                      <span>
                        NASA FIRMS wildfire telemetry is currently UNAVAILABLE; no wildfire score
                        was inferred.
                      </span>
                      <button
                        type="button"
                        onClick={() => setWildfireRetryTick((n) => n + 1)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry NASA FIRMS Query
                      </button>
                    </div>
                  )}

                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    Source: NASA FIRMS Near Real-Time thermal detections (National Veld and Forest
                    Fire Act 101 of 1998 advisory). Absence of active detections does not guarantee
                    fire immunity; verify firebreaks and Fire Protection Association status.
                  </p>
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Empty / Initial Guidance + Locked Wildfire Preview */
          <section
            aria-labelledby="hazard-empty-preview-heading"
            className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
          >
            <h2 id="hazard-empty-preview-heading" className="text-lg font-bold text-fg-primary">
              Select a Cape Town Parcel to Run Instant Hazard Screening
            </h2>
            <p className="text-sm text-fg-secondary leading-relaxed">
              Use the street-address search or manual Erf lookup above to preview promulgated 1:50
              and 1:100 floodlines, Cape Flats shallow water-table risk, coastal setback distance,
              and statutory hard-blocker indicators.
            </p>
            {!isSignedIn && (
              <div className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-state-warning">
                  <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Live NASA FIRMS 72-hour and 5-year wildfire telemetry is locked for guests.
                    Unlock via a {tier2Spec.shortLabel} dossier or sign in to query live telemetry.
                  </span>
                </div>
                <Link
                  to="/sign-in"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign In
                </Link>
              </div>
            )}
          </section>
        )}

        {/* Tier Comparison & Checkout Conversion Section */}
        <section
          aria-labelledby="hazard-dossier-tiers-heading"
          className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                Full Parcel Environmental &amp; Statutory Dossier · {tier2Spec.shortLabel}
              </p>
              <h2
                id="hazard-dossier-tiers-heading"
                className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
              >
                <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                Compare Dossier Tiers Before Checkout
              </h2>
              <p className="text-xs text-fg-secondary max-w-2xl">
                Environmental hazard screening and statutory hard-blocker checks are included in{' '}
                {tier2Spec.title} ({tier2Spec.shortLabel}). Select a tier below to launch self-serve
                checkout pre-populated with your parcel.
              </p>
            </div>
          </div>

          <DossierTierComparisonTable
            selectedProfile={selectedTier}
            onSelectTier={setSelectedTier}
            variant="full"
          />

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setIsCheckoutOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-700 px-5 py-3 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Order {activeTierSpec.shortLabel} Dossier
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
            {!isSignedIn && (
              <Link
                to="/sign-in"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                Sign In to Query Live Wildfire Telemetry
              </Link>
            )}
          </div>
        </section>

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Advisory single-parcel screening only. Does not replace formal City of Cape Town flood
            certificates, coastal engineering assessments, or town planning opinions.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Rates Calculator
            </Link>
            <Link
              to="/str-screener"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              STR Screener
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
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={screening?.parcel.erfNumber || erfInput.trim()}
            suburb={screening?.parcel.suburb || suburbInput.trim()}
            user={activeUser}
            initialProfile={selectedTier}
          />
        </Suspense>
      )}
    </div>
  );
};
