/**
 * ============================================================
 * FILE: src/pages/HospitalityScreenerPage.tsx
 * PURPOSE:
 *   Public route (/hospitality-screener) under PublicLayout allowing Cape Town
 *   commercial tenants, restaurateurs, hospitality operators, and brokers to
 *   run an instant pre-lease screen without signing in: indicative DMS 2015
 *   business/hospitality zoning pathways, live 500m school and health-facility
 *   proximity checks, nearest City of Cape Town fire station distance, DMS
 *   Table 13 off-street parking quotas, and prefilled Tier 2 Feasibility
 *   Dossier checkout.
 *
 * RESPONSIBILITIES:
 *   - Render public-editorial hospitality and proximity screener using
 *     semantic theme tokens from src/index.css
 *   - Support optional live erf lookup via GET /api/commercial/lookup/erf
 *     with 409 suburb disambiguation and manual base-zone fallback
 *   - Query GET /api/commercial/hospitality/proximity for live 500m schools,
 *     health facilities, and nearest fire station with fail-closed outage handling
 *   - Compute deterministic DMS 2015 zoning pathways and DMS Table 13 parking
 *     quotas across retail, restaurant, and liquor-licensed hospitality presets
 *   - Sync non-sensitive screening parameters to shareable URL query params
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to TIER_2_FEASIBILITY
 *     reading all tier pricing and copy from DOSSIER_TIERS
 *   - Display explicit indicative advisory disclaimer and City of Cape Town
 *     Open Data attribution while compliance flags remain false
 *
 * ARCHITECTURE ROLE:
 *   Public commercial acquisition & pre-lease screening route
 *   ('/hospitality-screener') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - HospitalityScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/permitwise/hospitalityComplianceScreener
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/utils/hospitalityScreenerUrl
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (use, zone, gfa, parking, erf, suburb),
 *          live erf lookup response, and live proximity API response
 *   Output: Indicative DMS 2015 pathway, DMS Table 13 parking quota, 500m
 *           sensitive-use proximity, nearest fire station, and lazy Tier 2 checkout
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Replaced bare /register-tenant workspace CTA with shared
 *     resolveSubscriptionPlanCta (PLAN_CATALOG.pro) and isAuthenticatedBillingAdmin.
 *   - 2026-12-30: Created dedicated public hospitality and proximity screener.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier prices; read all tier labels/prices from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to protect public bundle size.
 *   - Use semantic theme tokens only (bg-canvas/elevated/muted/primary-fill,
 *     text-fg-*, border-border-*, state-*) and keep COCT_COMMERCIAL_CLEARANCE_APPROVED
 *     and WD_STAT_01_NO_PI_CLEARED false.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Car,
  CheckCircle2,
  FileCheck2,
  Flame,
  GraduationCap,
  HeartPulse,
  Info,
  Link2,
  Link as LinkIcon,
  MapPin,
  Search,
  ShieldAlert,
  Store,
  Users,
  UtensilsCrossed,
  Wine,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import {
  HOSPITALITY_PRESETS,
  HOSPITALITY_SUPPORTED_ZONES,
  screenHospitalityCompliance,
  type HospitalityParkingZone,
  type HospitalityUsePreset,
} from '@/services/permitwise/hospitalityComplianceScreener';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  isAuthenticatedBillingAdmin,
  resolveSubscriptionPlanCta,
} from '@/utils/publicCtaRouting';
import {
  buildHospitalityScreenerPath,
  buildHospitalityScreenerSearchParams,
  parseHospitalityGfa,
  parseHospitalityParkingZone,
  parseHospitalityUse,
  parseHospitalityZone,
} from '@/utils/hospitalityScreenerUrl';
import { buildLiquorScreenerPath } from '@/utils/liquorScreenerUrl';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import type { HospitalityProximityResult } from '@/services/infrastructure/hospitalityProximityService';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const DEFAULT_USE_PRESET: HospitalityUsePreset = 'restaurant';
const DEFAULT_ZONE_CODE = 'GB1';
const DEFAULT_GFA_SQM = 200;
const DEFAULT_PARKING_ZONE: HospitalityParkingZone = 'STANDARD';
const GFA_QUICK_STEPS = [100, 200, 400, 750] as const;

interface ResolvedHospitalityParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
  coordinates: [number, number] | null;
}

function formatDistanceMeters(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km (${meters} m)`;
  }
  return `${meters} m`;
}

function describeUnavailableReason(reason: string | null): string {
  switch (reason) {
    case 'timeout':
      return 'City of Cape Town Open Data layer timed out.';
    case 'invalid_coordinates':
      return 'Parcel coordinates could not be verified for spatial screening.';
    case 'empty_upstream':
      return 'City of Cape Town Open Data returned no reference features.';
    default:
      return reason
        ? `City of Cape Town Open Data layer is temporarily unavailable (${reason}).`
        : 'City of Cape Town Open Data layer is temporarily unavailable.';
  }
}

function getPresetIcon(preset: HospitalityUsePreset) {
  switch (preset) {
    case 'retail':
      return Store;
    case 'restaurant':
      return UtensilsCrossed;
    case 'liquor_hospitality':
      return Wine;
  }
}

export const HospitalityScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Hospitality, Retail & 500m Proximity Screener — CapeWise GIS',
    description:
      'Screen Cape Town commercial and hospitality properties before signing a lease: indicative DMS 2015 zoning, live 500m school and health proximity, nearest fire station, and DMS Table 13 parking.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const isAuthenticated = Boolean(user);
  const isBillingAdmin = isAuthenticatedBillingAdmin(auth);
  const proPlanCta = resolveSubscriptionPlanCta(PLAN_CATALOG.pro, {
    isAuthenticated,
    isBillingAdmin,
  });
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialUse = parseHospitalityUse(searchParams.get('use')) ?? DEFAULT_USE_PRESET;
  const initialZone = parseHospitalityZone(searchParams.get('zone')) ?? DEFAULT_ZONE_CODE;
  const initialGfa = parseHospitalityGfa(searchParams.get('gfa')) ?? DEFAULT_GFA_SQM;
  const initialParking =
    parseHospitalityParkingZone(searchParams.get('parking')) ?? DEFAULT_PARKING_ZONE;
  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';

  const [usePreset, setUsePreset] = useState<HospitalityUsePreset>(initialUse);
  const [zoneCode, setZoneCode] = useState<string>(initialZone);
  const [rawGfa, setRawGfa] = useState<string>(String(initialGfa));
  const [parkingZone, setParkingZone] = useState<HospitalityParkingZone>(initialParking);

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedHospitalityParcel | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [proximity, setProximity] = useState<HospitalityProximityResult | null>(null);
  const [isLoadingProximity, setIsLoadingProximity] = useState<boolean>(false);
  const [proximityError, setProximityError] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const lookupRequestIdRef = useRef<number>(0);
  const proximityRequestIdRef = useRef<number>(0);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmedGfa = rawGfa.trim();
  const parsedGfa = trimmedGfa === '' ? Number.NaN : Number(trimmedGfa);
  const effectiveGfaSqm =
    Number.isFinite(parsedGfa) && parsedGfa >= 10
      ? Math.min(50_000, Math.round(parsedGfa))
      : DEFAULT_GFA_SQM;
  const isGfaInvalid = trimmedGfa !== '' && (!Number.isFinite(parsedGfa) || parsedGfa < 10);

  const compliance = useMemo(
    () =>
      screenHospitalityCompliance({
        zoneCode,
        usePreset,
        gfaSqm: effectiveGfaSqm,
        parkingZone,
      }),
    [zoneCode, usePreset, effectiveGfaSqm, parkingZone]
  );

  // Debounced URL query synchronization (non-PII parameters only)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildHospitalityScreenerSearchParams({
        use: usePreset,
        zone: zoneCode,
        gfa: effectiveGfaSqm,
        parking: parkingZone,
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    }, 1500);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [
    usePreset,
    zoneCode,
    effectiveGfaSqm,
    parkingZone,
    activeErfNumber,
    activeSuburb,
    setSearchParams,
  ]);

  const fetchProximityForCoordinates = useCallback(async (coords: [number, number]) => {
    if (typeof fetch !== 'function') {
      setProximity(null);
      setProximityError(
        'Live 500m proximity screening is unavailable in this environment. Deterministic zoning and DMS Table 13 parking remain active.'
      );
      return;
    }

    if (!isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
      setProximity(null);
      setProximityError(
        'Resolved parcel coordinates were outside valid Cape Town bounds. Proximity layers cannot be queried.'
      );
      return;
    }

    const reqId = proximityRequestIdRef.current + 1;
    proximityRequestIdRef.current = reqId;
    setIsLoadingProximity(true);
    setProximityError(null);

    try {
      const params = new URLSearchParams({
        lng: String(coords[0]),
        lat: String(coords[1]),
        radiusMeters: '500',
      });
      const response = await fetch(`/api/commercial/hospitality/proximity?${params.toString()}`);
      if (proximityRequestIdRef.current !== reqId) return;

      if (!response.ok) {
        setProximity(null);
        setProximityError(
          'Live 500m proximity service is temporarily unavailable. Deterministic zoning and DMS Table 13 parking results below remain valid.'
        );
        return;
      }

      const data = (await response.json()) as HospitalityProximityResult;
      if (proximityRequestIdRef.current !== reqId) return;
      setProximity(data);
    } catch {
      if (proximityRequestIdRef.current !== reqId) return;
      setProximity(null);
      setProximityError(
        'Unable to reach the 500m proximity service. Deterministic zoning and DMS Table 13 parking results below remain active.'
      );
    } finally {
      if (proximityRequestIdRef.current === reqId) {
        setIsLoadingProximity(false);
      }
    }
  }, []);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up City of Cape Town base zoning.');
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupError(
          'Live parcel lookup is unavailable in this environment. Select your base zoning manually below.'
        );
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);
      setProximity(null);
      setProximityError(null);

      try {
        const params = new URLSearchParams({ erfNumber: erfQuery });
        if (suburbQuery) {
          params.set('suburb', suburbQuery);
        }

        const response = await fetch(`/api/commercial/lookup/erf?${params.toString()}`);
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
            setErfLookupError(
              'Multiple suburbs match this Erf number. Enter a suburb and try again, or select your base zoning manually.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still select your base zoning manually below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or select your base zoning manually below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. Deterministic zoning and DMS Table 13 parking remain available manually below.'
          );
          return;
        }

        const nextErf =
          typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
            ? payload.erfNumber.trim()
            : erfQuery;
        const nextSuburb =
          typeof payload.suburb === 'string' ? payload.suburb.trim() : suburbQuery;
        const nextZoning = typeof payload.zoning === 'string' ? payload.zoning.trim() : '';
        const nextExtent =
          typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
            ? payload.extentM2
            : null;
        const nextAddress = typeof payload.address === 'string' ? payload.address.trim() : '';

        let nextCoords: [number, number] | null = null;
        if (
          Array.isArray(payload.coordinates) &&
          payload.coordinates.length === 2 &&
          typeof payload.coordinates[0] === 'number' &&
          typeof payload.coordinates[1] === 'number' &&
          isValidLngLat(payload.coordinates[0], payload.coordinates[1], NULL_ISLAND_EPSILON_1E4)
        ) {
          nextCoords = [payload.coordinates[0], payload.coordinates[1]];
        }

        setResolvedParcel({
          erfNumber: nextErf,
          suburb: nextSuburb,
          zoning: nextZoning,
          extentM2: nextExtent,
          address: nextAddress,
          coordinates: nextCoords,
        });
        setActiveErfNumber(nextErf);
        setActiveSuburb(nextSuburb);
        setErfInput(nextErf);
        setSuburbInput(nextSuburb);

        const parsedZone = parseHospitalityZone(nextZoning);
        if (parsedZone) {
          setZoneCode(parsedZone);
        }

        if (nextCoords) {
          void fetchProximityForCoordinates(nextCoords);
        } else {
          setProximityError(
            'Parcel geometry coordinates were not returned by the cadastre lookup. Live 500m proximity cannot be evaluated for this erf.'
          );
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupError(
          'Unable to reach City of Cape Town cadastre lookup. Select your base zoning manually below to continue.'
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, fetchProximityForCoordinates]
  );

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const handleCopyShareableLink = async () => {
    const sharePath = buildHospitalityScreenerPath({
      use: usePreset,
      zone: zoneCode,
      gfa: effectiveGfaSqm,
      parking: parkingZone,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Shareable Link Copied',
        description: 'Copied your /hospitality-screener scenario link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this screen.',
        variant: 'destructive',
      });
    }
  };

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();

  const pathwayBadgeClasses =
    compliance.pathway === 'PRIMARY_RIGHT' || compliance.pathway === 'ADDITIONAL_USE'
      ? 'bg-state-success-bg text-state-success border-state-success/30'
      : compliance.pathway === 'CONSENT_REQUIRED'
        ? 'bg-state-warning-bg text-state-warning border-state-warning/30'
        : 'bg-state-error-bg text-state-error border-state-error/30';

  const hasCustomZoneInSelect =
    !HOSPITALITY_SUPPORTED_ZONES.some((z) => z.code === zoneCode) && zoneCode.trim().length > 0;

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Hospitality &amp; Proximity Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
            <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Commercial Pre-Lease &amp; 500m Proximity Desk Check
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town Hospitality &amp; Commercial Proximity Screener
          </h1>
          <p className="text-base text-fg-secondary max-w-3xl leading-relaxed">
            Screen a prospective Cape Town retail, restaurant, or liquor-licensed hospitality site
            before signing a lease. Check indicative DMS 2015 zoning rights, live 500m school and
            health-facility proximity, nearest City of Cape Town fire station distance, and DMS
            Table 13 off-street parking quotas without signing in.
          </p>

          {/* Preset switcher for rapid broker/operator triage */}
          <div
            role="group"
            aria-label="Commercial use preset"
            className="flex flex-wrap items-center gap-2.5 pt-1"
          >
            {HOSPITALITY_PRESETS.map((preset) => {
              const Icon = getPresetIcon(preset.id);
              const isSelected = usePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setUsePreset(preset.id)}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    isSelected
                      ? 'border-primary-500 bg-primary-fill text-fg-on-primary shadow-sm'
                      : 'border-border-control bg-elevated text-fg-primary hover:border-primary-500'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          {usePreset === 'liquor_hospitality' && (
            <div
              role="region"
              aria-label="Dedicated WCLA Liquor Screener"
              className="rounded-xl border border-primary-500/30 bg-primary-500/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400 flex items-center gap-1.5">
                  <Wine className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Dedicated WCLA Liquor &amp; Trading-Hours Screener
                </p>
                <p className="text-xs text-fg-secondary">
                  Need Western Cape Liquor Act Section 36 licence-type rules, CoCT 2013 Liquor By-law
                  trading hours, and a standalone {`R${DOSSIER_TIERS.TIER_3_LIQUOR_SITING.priceZar}`} WCLA Liquor Siting Dossier? Continue with your
                  current erf and zoning prefilled.
                </p>
              </div>
              <Link
                to={buildLiquorScreenerPath({
                  erf: activeErfNumber || erfInput || undefined,
                  suburb: activeSuburb || suburbInput || undefined,
                  zone: zoneCode,
                })}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary-fill px-4 py-2 text-xs font-semibold text-fg-on-primary hover:opacity-95 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Open WCLA Liquor Screener</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          )}
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <div className="lg:col-span-5 space-y-6">
            {/* Optional Live Erf Lookup */}
            <section
              aria-labelledby="hospitality-erf-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="space-y-1">
                <h2
                  id="hospitality-erf-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                  Optional Live Erf Lookup
                </h2>
                <p className="text-xs text-fg-secondary">
                  Look up a Cape Town erf to auto-fill base zoning and run live 500m school, health,
                  and fire-station proximity checks.
                </p>
              </div>

              <form
                onSubmit={(e: React.SyntheticEvent) => {
                  e.preventDefault();
                  void handleErfLookup();
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="hospitality-erf-input"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      Erf Number
                    </label>
                    <input
                      id="hospitality-erf-input"
                      type="text"
                      value={erfInput}
                      onChange={(e) => setErfInput(e.target.value)}
                      placeholder="e.g. 1234"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="hospitality-suburb-input"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      Suburb (optional)
                    </label>
                    <input
                      id="hospitality-suburb-input"
                      type="text"
                      value={suburbInput}
                      onChange={(e) => setSuburbInput(e.target.value)}
                      placeholder="e.g. Sea Point"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLookingUpErf}
                  className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {isLookingUpErf ? 'Looking up Erf & 500m Proximity…' : 'Look Up Erf & Run 500m Check'}
                </button>
              </form>

              {ambiguousSuburbs.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-3.5 space-y-2.5"
                >
                  <p className="text-xs font-semibold text-state-warning">
                    Multiple suburbs match Erf {erfInput.trim()}. Select the correct suburb:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ambiguousSuburbs.map((suburbOption) => (
                      <button
                        key={suburbOption}
                        type="button"
                        onClick={() => handleSelectAmbiguousSuburb(suburbOption)}
                        className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-canvas px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        {suburbOption}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {erfLookupError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-3.5 flex items-start gap-2.5 text-xs text-fg-primary"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{erfLookupError}</span>
                </div>
              )}

              {resolvedParcel && (
                <div className="rounded-xl border border-state-success/30 bg-state-success-bg p-3.5 space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-state-success">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      Erf {resolvedParcel.erfNumber}
                      {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
                    </span>
                  </div>
                  {resolvedParcel.address && (
                    <p className="text-fg-primary">{resolvedParcel.address}</p>
                  )}
                  <p className="text-fg-secondary font-mono">
                    Zoning: {resolvedParcel.zoning || 'Not listed'}
                    {resolvedParcel.extentM2 !== null
                      ? ` · Extent: ${Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²`
                      : ''}
                  </p>
                </div>
              )}
            </section>

            {/* Manual Zoning, Floor Area & Parking Controls */}
            <section
              aria-labelledby="hospitality-params-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-5"
            >
              <h2 id="hospitality-params-heading" className="text-base font-bold text-fg-primary">
                Site &amp; Lease Parameters
              </h2>

              <div className="space-y-1.5">
                <label
                  htmlFor="hospitality-zone-select"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  DMS 2015 Base Zoning
                </label>
                <select
                  id="hospitality-zone-select"
                  value={zoneCode}
                  onChange={(e) => setZoneCode(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {hasCustomZoneInSelect && (
                    <option value={zoneCode}>{zoneCode} — Lookup Result</option>
                  )}
                  {HOSPITALITY_SUPPORTED_ZONES.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="hospitality-gfa-input"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  Gross Floor Area (m² GFA)
                </label>
                <input
                  id="hospitality-gfa-input"
                  type="number"
                  min={10}
                  max={50000}
                  step={10}
                  value={rawGfa}
                  onChange={(e) => setRawGfa(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {isGfaInvalid && (
                  <p role="alert" className="text-xs text-state-error">
                    Enter a floor area of at least 10 m² to calculate DMS Table 13 parking bays.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {GFA_QUICK_STEPS.map((sqm) => (
                    <button
                      key={sqm}
                      type="button"
                      onClick={() => setRawGfa(String(sqm))}
                      className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        effectiveGfaSqm === sqm
                          ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                          : 'border-border-control bg-canvas text-fg-secondary hover:text-fg-primary'
                      }`}
                    >
                      {sqm} m²
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-fg-secondary">
                  DMS Table 13 Parking Zone
                </span>
                <div
                  role="group"
                  aria-label="DMS Table 13 parking zone"
                  className="grid grid-cols-3 gap-2"
                >
                  {(['STANDARD', 'PT1', 'PT2'] as const).map((zone) => {
                    const selected = parkingZone === zone;
                    return (
                      <button
                        key={zone}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setParkingZone(zone)}
                        className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-mono font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          selected
                            ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                            : 'border-border-control bg-canvas text-fg-primary hover:border-primary-500'
                        }`}
                      >
                        {zone === 'STANDARD' ? 'Standard' : zone}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-fg-secondary">
                  PT1 grants 50% off-street parking relief; PT2 exempts off-street parking in
                  designated City of Cape Town public transport corridors.
                </p>
              </div>

              <div className="pt-2 border-t border-border-subtle">
                <button
                  type="button"
                  onClick={() => void handleCopyShareableLink()}
                  className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Copy Shareable Scenario Link
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Results */}
          <div className="lg:col-span-7 space-y-6">
            {/* 1. Indicative DMS 2015 Zoning Pathway */}
            <section
              aria-labelledby="hospitality-zoning-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Indicative DMS 2015 Zoning Pathway · {compliance.zoneCode}
                  </p>
                  <h2
                    id="hospitality-zoning-heading"
                    className="text-lg sm:text-xl font-bold text-fg-primary"
                  >
                    {compliance.canonicalUseName} ({compliance.zoneName})
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono font-bold ${pathwayBadgeClasses}`}
                >
                  {compliance.pathway === 'PRIMARY_RIGHT' ||
                  compliance.pathway === 'ADDITIONAL_USE' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {compliance.pathwayLabel}
                </span>
              </div>

              <p className="text-sm text-fg-primary leading-relaxed">{compliance.summary}</p>

              <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-fg-secondary">Statutory Reference</span>
                  <span className="font-mono font-bold text-fg-primary">
                    {compliance.statutoryCitation}
                  </span>
                </div>
                {compliance.applicationType && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-fg-secondary">Indicative Application</span>
                    <span className="font-semibold text-state-warning">
                      {compliance.applicationType}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                  Licensing &amp; Fire Compliance Prompts
                </h3>
                <div className="space-y-2">
                  {compliance.compliancePrompts.map((prompt) => (
                    <div
                      key={prompt.id}
                      className="rounded-xl border border-border-subtle bg-canvas p-3.5 flex items-start gap-2.5 text-xs"
                    >
                      {prompt.severity === 'warning' ? (
                        <AlertTriangle
                          className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <Info
                          className="w-4 h-4 text-primary-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="space-y-1 min-w-0">
                        <p className="font-bold text-fg-primary">{prompt.title}</p>
                        <p className="text-fg-secondary leading-relaxed">{prompt.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 2. Live 500m Sensitive-Use Proximity & Nearest Fire Station */}
            <section
              aria-labelledby="hospitality-proximity-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    Live City of Cape Town Open Data Spatial Screen
                  </p>
                  <h2
                    id="hospitality-proximity-heading"
                    className="text-lg font-bold text-fg-primary"
                  >
                    500m Sensitive-Use Proximity &amp; Nearest Fire Station
                  </h2>
                </div>
                <span className="inline-flex items-center rounded-full border border-border-control bg-canvas px-2.5 py-1 text-xs font-mono text-fg-secondary">
                  500m Geodesic Radius
                </span>
              </div>

              {isLoadingProximity && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border border-border-subtle bg-canvas p-4 text-xs text-fg-secondary"
                >
                  Querying City of Cape Town Open Data Portal for schools, health facilities within
                  500m, and nearest fire station…
                </div>
              )}

              {!isLoadingProximity && proximityError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-4 flex items-start gap-2.5 text-xs text-fg-primary"
                >
                  <AlertCircle
                    className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{proximityError}</span>
                </div>
              )}

              {!isLoadingProximity && !proximity && !proximityError && (
                <div className="rounded-xl border border-border-subtle bg-canvas p-4 text-xs text-fg-secondary leading-relaxed">
                  Enter an Erf number on the left to query live City of Cape Town Open Data Portal
                  layers for schools and health facilities within 500m plus the nearest CoCT fire
                  station. Deterministic zoning and DMS Table 13 parking quotas below update
                  immediately even without an erf lookup.
                </div>
              )}

              {!isLoadingProximity && proximity && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Schools within 500m */}
                  <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                        <GraduationCap
                          className="w-4 h-4 text-primary-400 shrink-0"
                          aria-hidden="true"
                        />
                        Schools (500m)
                      </span>
                      {proximity.schools.status === 'available' ? (
                        <span
                          className={`whitespace-nowrap shrink-0 rounded-full px-2 py-0.5 text-xs font-mono font-bold ${
                            (proximity.schools.count ?? 0) > 0
                              ? 'bg-state-warning-bg text-state-warning'
                              : 'bg-state-success-bg text-state-success'
                          }`}
                        >
                          {proximity.schools.count ?? 0} found
                        </span>
                      ) : (
                        <span className="whitespace-nowrap shrink-0 rounded-full bg-state-error-bg px-2 py-0.5 text-xs font-mono font-bold text-state-error">
                          Unavailable
                        </span>
                      )}
                    </div>
                    {proximity.schools.status === 'available' ? (
                      proximity.schools.items.length > 0 ? (
                        <ul className="space-y-1.5 text-xs">
                          {proximity.schools.items.slice(0, 3).map((item) => (
                            <li
                              key={`${item.name}-${item.distanceMeters}`}
                              className="flex items-baseline justify-between gap-2"
                            >
                              <span className="text-fg-primary truncate">{item.name}</span>
                              <span className="font-mono text-fg-secondary shrink-0">
                                {item.distanceMeters} m
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-fg-secondary">
                          No mapped CoCT schools detected within 500m.
                        </p>
                      )
                    ) : (
                      <p className="text-xs text-state-warning">
                        {describeUnavailableReason(proximity.schools.unavailableReason)}
                      </p>
                    )}
                  </div>

                  {/* Health Facilities within 500m */}
                  <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                        <HeartPulse
                          className="w-4 h-4 text-primary-400 shrink-0"
                          aria-hidden="true"
                        />
                        Health (500m)
                      </span>
                      {proximity.healthFacilities.status === 'available' ? (
                        <span
                          className={`whitespace-nowrap shrink-0 rounded-full px-2 py-0.5 text-xs font-mono font-bold ${
                            (proximity.healthFacilities.count ?? 0) > 0
                              ? 'bg-state-warning-bg text-state-warning'
                              : 'bg-state-success-bg text-state-success'
                          }`}
                        >
                          {proximity.healthFacilities.count ?? 0} found
                        </span>
                      ) : (
                        <span className="whitespace-nowrap shrink-0 rounded-full bg-state-error-bg px-2 py-0.5 text-xs font-mono font-bold text-state-error">
                          Unavailable
                        </span>
                      )}
                    </div>
                    {proximity.healthFacilities.status === 'available' ? (
                      proximity.healthFacilities.items.length > 0 ? (
                        <ul className="space-y-1.5 text-xs">
                          {proximity.healthFacilities.items.slice(0, 3).map((item) => (
                            <li
                              key={`${item.name}-${item.distanceMeters}`}
                              className="flex items-baseline justify-between gap-2"
                            >
                              <span className="text-fg-primary truncate">{item.name}</span>
                              <span className="font-mono text-fg-secondary shrink-0">
                                {item.distanceMeters} m
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-fg-secondary">
                          No mapped CoCT health facilities detected within 500m.
                        </p>
                      )
                    ) : (
                      <p className="text-xs text-state-warning">
                        {describeUnavailableReason(proximity.healthFacilities.unavailableReason)}
                      </p>
                    )}
                  </div>

                  {/* Nearest Fire Station */}
                  <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                        <Flame className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                        Nearest Fire Station
                      </span>
                      {proximity.nearestFireStation.status === 'unavailable' && (
                        <span className="whitespace-nowrap shrink-0 rounded-full bg-state-error-bg px-2 py-0.5 text-xs font-mono font-bold text-state-error">
                          Unavailable
                        </span>
                      )}
                    </div>
                    {proximity.nearestFireStation.status === 'available' &&
                    proximity.nearestFireStation.distanceMeters !== null ? (
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-fg-primary">
                          {proximity.nearestFireStation.name}
                        </p>
                        <p className="text-xs font-mono text-fg-secondary">
                          {formatDistanceMeters(proximity.nearestFireStation.distanceMeters)}{' '}
                          geodesic
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-state-warning">
                        {describeUnavailableReason(proximity.nearestFireStation.unavailableReason)}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <p className="text-xs text-fg-secondary">
                Attribution: {compliance.coctAttribution} (Schools, Health Care Facilities, and
                Fire Stations live layers).
              </p>
            </section>

            {/* 3. DMS Table 13 Off-Street Parking */}
            <section
              aria-labelledby="hospitality-parking-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    DMS Table 13 (Item 137) Off-Street Parking
                  </p>
                  <h2
                    id="hospitality-parking-heading"
                    className="text-lg font-bold text-fg-primary flex items-center gap-2"
                  >
                    <Car className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                    {compliance.parking.effectiveBayRequirement}{' '}
                    {compliance.parking.effectiveBayRequirement === 1 ? 'Bay' : 'Bays'} Required (
                    {compliance.parking.parkingZone === 'STANDARD'
                      ? 'Standard'
                      : compliance.parking.parkingZone}
                    )
                  </h2>
                </div>
                <span className="rounded-full border border-border-control bg-canvas px-3 py-1 text-xs font-mono text-fg-secondary">
                  {compliance.parking.ratioLabel}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <p className="text-xs font-mono uppercase text-fg-secondary">Standard Quota</p>
                  <p className="text-xl font-bold font-mono text-fg-primary">
                    {compliance.parking.standardBayRequirement} bays
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <p className="text-xs font-mono uppercase text-fg-secondary">Effective Quota</p>
                  <p className="text-xl font-bold font-mono text-primary-400">
                    {compliance.parking.effectiveBayRequirement} bays
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <p className="text-xs font-mono uppercase text-fg-secondary">PT Relief Saved</p>
                  <p className="text-xl font-bold font-mono text-state-success">
                    {compliance.parking.baysSaved} bays
                  </p>
                </div>
              </div>

              <p className="text-xs text-fg-secondary leading-relaxed">
                {compliance.parking.citation}
              </p>
            </section>

            {/* 4. Tier 2 Feasibility Dossier & Pro/Team Workspace CTA */}
            <section
              aria-labelledby="hospitality-dossier-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-400">
                  Self-Serve Parcel Verification · {tier2Spec.shortLabel}
                </p>
                <h2
                  id="hospitality-dossier-cta-heading"
                  className="text-lg sm:text-xl font-bold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-400 shrink-0" aria-hidden="true" />
                  {tier2Spec.title}
                </h2>
              </div>

              <p className="text-sm text-fg-primary leading-relaxed">{tier2Spec.summary}</p>
              <p className="text-xs text-fg-secondary">
                Statutory basis: {tier2Spec.statutoryBasis}. Prefills your active erf and suburb
                into a sealed report for your town planner, landlord, or liquor-licensing
                consultant.
              </p>

              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsCheckoutOpen(true)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-3 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Order {tier2Spec.shortLabel} Feasibility Dossier
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                  <Link
                    to={proPlanCta.to}
                    data-testid="hospitality-workspace-cta"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {proPlanCta.label}
                  </Link>
                  <Link
                    to="/#pricing"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-subtle bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-secondary hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Compare Pro &amp; Team Plans
                  </Link>
                </div>
                <p className="text-xs text-fg-secondary">{proPlanCta.note}</p>
              </div>
            </section>
          </div>
        </div>

        {/* Indicative Advisory Disclaimer & Attribution */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary space-y-2.5">
          <p className="text-fg-primary font-semibold">Indicative Advisory Notice</p>
          <p>{compliance.disclaimer}</p>
          <p>{popiaNotice}</p>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border-subtle">
            <span>
              Data attribution: {compliance.coctAttribution}. Formal liquor licence adjudication
              and legal town-planning sign-off remain outside the scope of this desk screener.
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to="/inclusionary-housing"
                className="inline-flex min-h-[44px] items-center text-primary-400 hover:underline underline-offset-4"
              >
                Inclusionary &amp; SHRZ Screener
              </Link>
              <Link
                to="/str-screener"
                className="inline-flex min-h-[44px] items-center text-primary-400 hover:underline underline-offset-4"
              >
                STR Screener
              </Link>
              <Link
                to="/sources"
                className="inline-flex min-h-[44px] items-center text-primary-400 hover:underline underline-offset-4"
              >
                Data Catalog
              </Link>
              <Link
                to="/terms"
                className="inline-flex min-h-[44px] items-center text-primary-400 hover:underline underline-offset-4"
              >
                Terms of Use
              </Link>
            </div>
          </div>
        </footer>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={activeErfNumber}
            suburb={activeSuburb}
            user={user}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
