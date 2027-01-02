/**
 * ============================================================
 * FILE: src/pages/LiquorScreenerPage.tsx
 * PURPOSE:
 *   Public route (/liquor-screener) mounted under AppRouteShell allowing
 *   prospective Cape Town restaurateurs, bottle-store operators, landlords,
 *   and liquor attorneys to run an instant "Check Before You Sign the Lease"
 *   WCLA pre-lease siting teaser without signing in.
 *
 * RESPONSIBILITIES:
 *   - Support live Cape Town street address autocomplete and erf lookup
 *     (GET /api/commercial/lookup/erf with 409 suburb disambiguation) plus
 *     manual DMS 2015 zoning selection
 *   - Evaluate indicative DMS 2015 liquor zoning rights, WCLA Section 36
 *     prerequisites, and CoCT 2013 Liquor By-law Category 1-4 trading hours
 *     via LiquorComplianceService
 *   - Fetch rate-limited aggregate 500m sensitive-site counts and explicit
 *     per-layer attestation badges via GET /api/commercial/liquor/sensitive-sites
 *     without exposing bulk spatial tables or free sealed PDFs
 *   - Enforce fail-closed attestation rules so timed-out or unverified layers
 *     never display a clear-site pass badge
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to
 *     TIER_3_LIQUOR_SITING (R550, NO PI default) with liquor configuration
 *     metadata and pair it with a Sprint 15-Pack (R1,185) upsell card
 *   - Display LIQUOR_STATUTORY_DISCLAIMER and getPopiaWarrantyNotice()
 *
 * ARCHITECTURE ROLE:
 *   Public commercial acquisition & pre-lease WCLA screening route
 *   ('/liquor-screener') under AppRouteShell.
 *
 * KEY ELEMENTS:
 *   - LiquorScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/permitwise/LiquorComplianceService
 *   - @/services/commercial/commercialErfLookupClient
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (CREDIT_PACK_CATALOG)
 *   - @/utils/liquorScreenerUrl
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (erf, suburb, zone, licence, subtype,
 *          close, sunday), live erf lookup response, and rate-limited
 *          aggregate 500m sensitive-site teaser response
 *   Output: Indicative WCLA zoning & trading-hours teaser, aggregate 500m
 *           counts + layer attestations, R550 checkout modal, and Sprint
 *           15-Pack upsell
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Connected PublicParcelContext hydration via resolveInitialPublicParcel,
 *     address/erf lookup sync, and Clear parcel action.
 *   - 2026-12-31: Initial creation for public /liquor-screener funnel and
 *     standalone R550 WCLA SKU.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier or pack prices; read from DOSSIER_TIERS and
 *     CREDIT_PACK_CATALOG.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to protect bundle size.
 *   - Never expose bulk CoCT ODP feature tables or free browser PDF downloads.
 *   - Use semantic theme tokens from src/index.css only.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  FileCheck2,
  Info,
  Link2,
  Link as LinkIcon,
  Loader2,
  Lock,
  MapPin,
  Package,
  RefreshCw,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  Wine,
  X,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { useToast } from '@/components/ui/useToast';
import {
  defaultVenueSubtypeForLicence,
  evaluateLiquorCompliance,
  LIQUOR_STATUTORY_DISCLAIMER,
  type LiquorLicenceType,
  type LiquorVenueSubtype,
  type LiquorZoningComplianceStatus,
} from '@/services/permitwise/LiquorComplianceService';
import type {
  SensitiveScreeningCompleteness,
  WardNoticeBoundary,
} from '@/services/permitwise/LiquorSensitiveSiteScreener';
import type {
  LayerAttestation,
  LiquorLayerAttestations,
} from '@/services/permitwise/PermitWiseScreeningOrchestrator';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { CoctAddressAutocompleteInput } from '@/components/commercial/CoctAddressAutocompleteInput';
import { CREDIT_PACK_CATALOG } from '@/services/billing/planCatalog';
import { lookupCommercialErf } from '@/services/commercial/commercialErfLookupClient';
import {
  buildLiquorScreenerPath,
  buildLiquorScreenerSearchParams,
  parseLiquorClosingHour,
  parseLiquorLicenceType,
  parseLiquorVenueSubtype,
  parseLiquorZone,
} from '@/utils/liquorScreenerUrl';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import { cn } from '@/lib/utils';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

interface ResolvedLiquorParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
  coordinates: [number, number] | null;
}

interface PublicLiquorSensitiveTeaser {
  coordinates: readonly [number, number] | null;
  radiusMeters: number;
  completenessStatus: SensitiveScreeningCompleteness;
  clearApprovalBlocked: boolean;
  blockedReason: string | null;
  wardBoundary: WardNoticeBoundary | null;
  layers: LiquorLayerAttestations;
  summaryCounts: {
    total: number;
    schools: number;
    healthFacilities: number;
    placesOfWorship: number;
    agedCare: number;
    rehabilitationCentres: number;
  };
  screenedAt: string;
}

const LIQUOR_SUPPORTED_ZONES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'GB1', label: 'GB1 — General Business 1' },
  { code: 'GB2', label: 'GB2 — General Business 2' },
  { code: 'GB3', label: 'GB3 — General Business 3' },
  { code: 'GB4', label: 'GB4 — General Business 4' },
  { code: 'GB5', label: 'GB5 — General Business 5' },
  { code: 'GB7', label: 'GB7 — General Business 7 (CBD)' },
  { code: 'LB1', label: 'LB1 — Local Business 1' },
  { code: 'LB2', label: 'LB2 — Local Business 2' },
  { code: 'MU1', label: 'MU1 — Mixed Use 1' },
  { code: 'MU2', label: 'MU2 — Mixed Use 2' },
  { code: 'MU3', label: 'MU3 — Mixed Use 3' },
  { code: 'GI1', label: 'GI1 — General Industrial 1' },
  { code: 'GI2', label: 'GI2 — General Industrial 2' },
  { code: 'SR1', label: 'SR1 — Single Residential 1' },
  { code: 'GR2', label: 'GR2 — General Residential 2' },
  { code: 'AG', label: 'AG — Agricultural' },
];

const ON_CONSUMPTION_SUBTYPES: ReadonlyArray<{ value: LiquorVenueSubtype; label: string }> = [
  { value: 'restaurant_bar', label: 'Restaurant / Bar (Sale of alcoholic beverages)' },
  { value: 'hotel_lounge', label: 'Hotel / Guest Lounge (Sale of alcoholic beverages)' },
  { value: 'place_of_entertainment', label: 'Place of Entertainment / Nightclub' },
  { value: 'tavern', label: 'Tavern / House Tavern' },
  { value: 'micro_manufacturer_taproom', label: 'Micro-Manufacturer / Taproom' },
];

const OFF_CONSUMPTION_SUBTYPES: ReadonlyArray<{ value: LiquorVenueSubtype; label: string }> = [
  { value: 'liquor_shop', label: 'Liquor Shop / Bottle Store (Off-Consumption)' },
  { value: 'micro_manufacturer_taproom', label: 'Micro-Manufacturer Off-Sales Outlet' },
];

const ON_CLOSING_HOUR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 22, label: '22:00 (Early evening)' },
  { value: 23, label: '23:00 (Category 1 ceiling)' },
  { value: 24, label: '00:00 Midnight (Category 2 standard)' },
  { value: 26, label: '02:00 (Category 3/4 standard; Cat 2 Section 6)' },
  { value: 28, label: '04:00 (Category 3/4 Section 6 extended)' },
];

const OFF_CLOSING_HOUR_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 18, label: '18:00 (Standard Mon-Sat limit)' },
  { value: 20, label: '20:00 (Section 6 extended Mon-Sat)' },
  { value: 21, label: '21:00 (Exceeds CoCT 2013 By-law ceiling)' },
];

function getZoningBadgeStyle(status: LiquorZoningComplianceStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right (DMS 2015)',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-state-info/10 text-state-info border border-state-info/30',
        label: 'Additional Use (Conditional)',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'REZONING_REQUIRED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Prohibited — Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-surface-200 text-surface-700 border border-surface-300',
        label: 'Zoning Unavailable (Fail-Closed)',
      };
  }
}

function getAttestationBadge(attestation: LayerAttestation): {
  badgeClass: string;
  label: string;
} {
  if (attestation.attested && attestation.status === 'ATTESTED') {
    return {
      badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
      label: 'ATTESTED',
    };
  }
  if (attestation.status === 'TIMED_OUT') {
    return {
      badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
      label: 'TIMED OUT',
    };
  }
  if (attestation.status === 'ERROR') {
    return {
      badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
      label: 'ERROR',
    };
  }
  return {
    badgeClass: 'bg-surface-200 text-surface-700 border border-surface-300',
    label: (attestation.status || 'UNVERIFIED').replace(/_/g, ' '),
  };
}

export const LiquorScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town WCLA Liquor Licensing Siting Screener — CapeWise GIS',
    description:
      'Check Before You Sign the Lease: instant Cape Town WCLA Section 34(1)(e) and Section 36 siting teaser with DMS 2015 zoning, CoCT 2013 Liquor By-law trading hours, and 500m sensitive-site counts.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const publicParcel = useOptionalPublicParcel();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlErf = searchParams.get('erf')?.trim() ?? '';
  const urlSuburb = searchParams.get('suburb')?.trim() ?? '';
  const urlZone = parseLiquorZone(searchParams.get('zone'));
  const resolvedInitial = resolveInitialPublicParcel(
    {
      erf: urlErf || null,
      suburb: urlSuburb || null,
      zoning: urlZone ?? null,
    },
    publicParcel?.parcel,
  );

  const initialErf = resolvedInitial.parcel.erf ?? '';
  const initialSuburb = resolvedInitial.parcel.suburb ?? '';
  const initialZone = urlZone ?? parseLiquorZone(resolvedInitial.parcel.zoning) ?? 'GB1';
  const initialLicence = parseLiquorLicenceType(searchParams.get('licence')) ?? 'on_consumption';
  const initialSubtype =
    parseLiquorVenueSubtype(searchParams.get('subtype')) ??
    defaultVenueSubtypeForLicence(initialLicence);
  const initialClose =
    parseLiquorClosingHour(searchParams.get('close')) ??
    (initialLicence === 'off_consumption' ? 18 : 23);
  const initialSunday = searchParams.get('sunday') === '1' || searchParams.get('sunday') === 'true';

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [zoneCode, setZoneCode] = useState<string>(initialZone);

  const [licenceType, setLicenceType] = useState<LiquorLicenceType>(initialLicence);
  const [venueSubtype, setVenueSubtype] = useState<LiquorVenueSubtype>(initialSubtype);
  const [closingHour24, setClosingHour24] = useState<number>(initialClose);
  const [sundayTradingRequested, setSundayTradingRequested] = useState<boolean>(initialSunday);

  const [resolvedParcel, setResolvedParcel] = useState<ResolvedLiquorParcel | null>(null);
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [teaserResult, setTeaserResult] = useState<PublicLiquorSensitiveTeaser | null>(null);
  const [teaserLoading, setTeaserLoading] = useState<boolean>(false);
  const [teaserError, setTeaserError] = useState<string | null>(null);

  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const initialAutoLookupRef = useRef<boolean>(false);
  const syncedInitialUrlRef = useRef<boolean>(false);
  const teaserAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (syncedInitialUrlRef.current || !publicParcel) return;
    syncedInitialUrlRef.current = true;
    if (urlErf || urlSuburb || urlZone) {
      publicParcel.replaceParcel({
        erf: urlErf,
        suburb: urlSuburb,
        zoning: urlZone ?? null,
      });
    }
  }, [publicParcel, urlErf, urlSuburb, urlZone]);

  const liquorTier = DOSSIER_TIERS.TIER_3_LIQUOR_SITING;
  const sprintPack = CREDIT_PACK_CATALOG.pack_15;

  const compliance = useMemo(
    () =>
      evaluateLiquorCompliance({
        zoningCode: zoneCode,
        licenceType,
        venueSubtype,
        proposedTradingWindow: {
          closingHour24,
          sundayTradingRequested,
        },
      }),
    [zoneCode, licenceType, venueSubtype, closingHour24, sundayTradingRequested],
  );

  const handleLicenceTypeChange = (nextType: LiquorLicenceType) => {
    setLicenceType(nextType);
    setVenueSubtype(defaultVenueSubtypeForLicence(nextType));
    setClosingHour24(nextType === 'off_consumption' ? 18 : 23);
    setSundayTradingRequested(false);
  };

  // Sync non-sensitive screening params to shareable URL
  useEffect(() => {
    const nextParams = buildLiquorScreenerSearchParams({
      erf: activeErfNumber || undefined,
      suburb: activeSuburb || undefined,
      zone: zoneCode || undefined,
      licence: licenceType,
      subtype: venueSubtype,
      close: closingHour24,
      sunday: sundayTradingRequested,
    });
    if (nextParams.toString() !== searchParams.toString()) {
      setSearchParams(nextParams, { replace: true });
    }
  }, [
    activeErfNumber,
    activeSuburb,
    zoneCode,
    licenceType,
    venueSubtype,
    closingHour24,
    sundayTradingRequested,
    searchParams,
    setSearchParams,
  ]);

  const fetchSensitiveSiteTeaser = useCallback(async (coords: [number, number]) => {
    if (!isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
      setTeaserError('Parcel coordinates could not be verified for 500m sensitive-site screening.');
      setTeaserResult(null);
      return;
    }

    teaserAbortRef.current?.abort();
    const controller = new AbortController();
    teaserAbortRef.current = controller;

    setTeaserLoading(true);
    setTeaserError(null);
    try {
      const qs = new URLSearchParams({
        lng: String(coords[0]),
        lat: String(coords[1]),
      });
      const response = await fetch(
        resolveApiUrl(`/api/commercial/liquor/sensitive-sites?${qs.toString()}`),
        { signal: controller.signal },
      );
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errBody.error || `Unable to complete 500m sensitive-site screening (HTTP ${response.status}).`,
        );
      }
      const data = (await response.json()) as PublicLiquorSensitiveTeaser;
      if (!controller.signal.aborted) {
        setTeaserResult(data);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setTeaserResult(null);
      setTeaserError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the 500m sensitive-site screening service. Please try again.',
      );
    } finally {
      if (!controller.signal.aborted) {
        setTeaserLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      teaserAbortRef.current?.abort();
    };
  }, []);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const targetErf = (overrideErf ?? erfInput).trim();
      const targetSuburb = (overrideSuburb ?? suburbInput).trim();
      if (!targetErf) {
        setLookupError('Enter a City of Cape Town erf number or select a street address.');
        return;
      }

      setLookupLoading(true);
      setLookupError(null);
      setAmbiguousSuburbs([]);

      try {
        const result = await lookupCommercialErf({
          erfNumber: targetErf,
          suburb: targetSuburb || undefined,
          useResolvedApiUrl: true,
        });

        if (result.kind === 'ambiguous') {
          setAmbiguousSuburbs(result.suburbs);
          setLookupError(
            `Multiple Cape Town suburbs match Erf ${targetErf}. Select a suburb below to run the 500m check.`,
          );
          return;
        }

        if (result.kind === 'not_found') {
          setLookupError(
            result.errorMessage ||
              `Erf ${targetErf} was not found in the City of Cape Town cadastre. Check the erf number or choose a manual DMS zoning code below.`,
          );
          return;
        }

        if (result.kind !== 'ok') {
          setLookupError(
            (result.kind === 'unavailable' ? result.errorMessage : '') ||
              'City of Cape Town cadastre lookup is temporarily unavailable. You can still screen zoning rules manually below.',
          );
          return;
        }

        const parcel = result.parcel;
        const rawCoords = result.payload.coordinates;
        const coords: [number, number] | null =
          Array.isArray(rawCoords) &&
          rawCoords.length === 2 &&
          typeof rawCoords[0] === 'number' &&
          typeof rawCoords[1] === 'number' &&
          isValidLngLat(rawCoords[0], rawCoords[1], NULL_ISLAND_EPSILON_1E4)
            ? [rawCoords[0], rawCoords[1]]
            : null;

        const nextParcel: ResolvedLiquorParcel = {
          erfNumber: parcel.erfNumber,
          suburb: parcel.suburb,
          zoning: parcel.zoning || zoneCode,
          extentM2: typeof parcel.extentM2 === 'number' ? parcel.extentM2 : null,
          address: parcel.address || `Erf ${parcel.erfNumber}, ${parcel.suburb}`,
          coordinates: coords,
        };

        setResolvedParcel(nextParcel);
        setErfInput(parcel.erfNumber);
        setSuburbInput(parcel.suburb);
        setActiveErfNumber(parcel.erfNumber);
        setActiveSuburb(parcel.suburb);
        if (parcel.zoning) {
          setZoneCode(parseLiquorZone(parcel.zoning) || parcel.zoning);
        }
        publicParcel?.setParcel({
          erf: parcel.erfNumber,
          suburb: parcel.suburb,
          sg26: typeof result.payload.sg26Code === 'string' ? result.payload.sg26Code : null,
          zoning: parcel.zoning || null,
          extentM2: typeof parcel.extentM2 === 'number' ? parcel.extentM2 : null,
        });

        if (coords) {
          void fetchSensitiveSiteTeaser(coords);
        } else {
          setTeaserResult(null);
          setTeaserError('Parcel coordinates were unavailable for live 500m sensitive-site screening.');
        }
      } finally {
        setLookupLoading(false);
      }
    },
    [erfInput, suburbInput, zoneCode, fetchSensitiveSiteTeaser, publicParcel],
  );

  const handleClearParcel = useCallback(() => {
    teaserAbortRef.current?.abort();
    setErfInput('');
    setSuburbInput('');
    setActiveErfNumber('');
    setActiveSuburb('');
    setResolvedParcel(null);
    setLookupError(null);
    setAmbiguousSuburbs([]);
    setTeaserResult(null);
    setTeaserError(null);
    publicParcel?.clearParcel();
  }, [publicParcel]);

  // Auto-run lookup if URL arrived with ?erf=... (e.g. handoff from /hospitality-screener)
  useEffect(() => {
    if (initialAutoLookupRef.current) return;
    initialAutoLookupRef.current = true;
    if (initialErf) {
      void handleErfLookup(initialErf, initialSuburb);
    }
  }, [initialErf, initialSuburb, handleErfLookup]);

  const handleCopyShareLink = async () => {
    const sharePath = buildLiquorScreenerPath({
      erf: activeErfNumber || undefined,
      suburb: activeSuburb || undefined,
      zone: zoneCode || undefined,
      licence: licenceType,
      subtype: venueSubtype,
      close: closingHour24,
      sunday: sundayTradingRequested,
    });
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      toast({
        title: 'Scenario link copied',
        description: 'Copied your /liquor-screener scenario link to the clipboard.',
      });
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      toast({
        title: 'Copy unavailable',
        description: 'Copy the URL directly from your browser address bar.',
        variant: 'destructive',
      });
    }
  };

  const zoningBadge = getZoningBadgeStyle(compliance.status);
  const subtypeOptions =
    licenceType === 'off_consumption' ? OFF_CONSUMPTION_SUBTYPES : ON_CONSUMPTION_SUBTYPES;
  const closingOptions =
    licenceType === 'off_consumption' ? OFF_CLOSING_HOUR_OPTIONS : ON_CLOSING_HOUR_OPTIONS;
  const hasCustomZone =
    !LIQUOR_SUPPORTED_ZONES.some((z) => z.code === zoneCode) && zoneCode.trim().length > 0;
  const sprintPackHref = user ? '/app/settings?tab=billing' : '/sign-up?intent=pack_15';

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
        <span className="text-fg-secondary">WCLA Liquor Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Hero Header */}
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            <Wine className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Check Before You Sign the Lease — WCLA Pre-Lease Desk Check
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town WCLA Liquor Licensing Siting Screener
          </h1>
          <p className="text-base text-fg-secondary max-w-3xl leading-relaxed">
            Screen a prospective Cape Town restaurant, bar, hotel, or bottle-store erf before
            signing a commercial lease. Check indicative DMS 2015 zoning rights, WCLA Section 36
            prerequisites, CoCT 2013 Liquor By-law trading hours, and aggregate 500m sensitive-site
            counts without signing in.
          </p>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Site & Licence Inputs */}
          <div className="lg:col-span-5 space-y-6">
            {/* Step 1: Site Lookup */}
            <section
              aria-labelledby="liquor-erf-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <h2
                    id="liquor-erf-heading"
                    className="text-base font-bold text-fg-primary flex items-center gap-2"
                  >
                    <MapPin className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                    1. Locate Prospective Lease Site
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Search by Cape Town street address or erf number to auto-fill DMS zoning and run
                    the live 500m WCLA Section 34(1)(e) sensitive-site check.
                  </p>
                </div>
                {(resolvedParcel || activeErfNumber || publicParcel?.hasActiveParcel) && (
                  <button
                    type="button"
                    onClick={handleClearParcel}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-1.5 text-xs font-semibold text-fg-secondary hover:text-fg-primary hover:border-border-hover transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Clear parcel
                  </button>
                )}
              </div>

              <CoctAddressAutocompleteInput
                id="liquor-screener-address"
                label="Search by Cape Town street address"
                suburbHint={suburbInput}
                onSelectMatch={(match) => {
                  setErfInput(match.erfNumber);
                  setSuburbInput(match.suburb);
                  setActiveErfNumber(match.erfNumber);
                  setActiveSuburb(match.suburb);
                  if (match.zoning) {
                    setZoneCode(parseLiquorZone(match.zoning) || match.zoning);
                  }
                  publicParcel?.setParcel({
                    erf: match.erfNumber,
                    suburb: match.suburb,
                    sg26: match.sg26Code ?? null,
                    zoning: match.zoning ?? null,
                    extentM2: typeof match.extentM2 === 'number' ? match.extentM2 : null,
                  });
                  void handleErfLookup(match.erfNumber, match.suburb);
                }}
              />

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
                      htmlFor="liquor-erf-input"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      Erf Number
                    </label>
                    <input
                      id="liquor-erf-input"
                      type="text"
                      value={erfInput}
                      onChange={(e) => setErfInput(e.target.value)}
                      placeholder="e.g. 1029"
                      className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="liquor-suburb-input"
                      className="block text-xs font-semibold text-fg-secondary"
                    >
                      Suburb (optional)
                    </label>
                    <input
                      id="liquor-suburb-input"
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
                  disabled={lookupLoading}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {lookupLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{lookupLoading ? 'Looking up Cape Town Erf...' : 'Screen Erf & 500m Radius'}</span>
                </button>
              </form>

              {lookupError && (
                <div
                  role="alert"
                  className="rounded-xl border border-state-warning-border bg-state-warning-bg p-3 text-xs text-fg-primary space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{lookupError}</span>
                  </div>
                  {ambiguousSuburbs.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {ambiguousSuburbs.map((sub) => (
                        <button
                          key={sub}
                          type="button"
                          onClick={() => {
                            setSuburbInput(sub);
                            void handleErfLookup(erfInput, sub);
                          }}
                          className="min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-xs font-semibold text-fg-primary hover:border-primary-500 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                        >
                          {sub}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {resolvedParcel && (
                <div
                  data-testid="liquor-resolved-parcel"
                  className="rounded-xl border border-border-default bg-muted p-3 text-xs space-y-1"
                >
                  <p className="font-semibold text-fg-primary">
                    Erf {resolvedParcel.erfNumber} — {resolvedParcel.suburb}
                  </p>
                  <p className="text-fg-secondary">{resolvedParcel.address}</p>
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] font-mono text-fg-secondary">
                    <span>Zone: {resolvedParcel.zoning || 'Unverified'}</span>
                    {resolvedParcel.extentM2 !== null && (
                      <span>Extent: {resolvedParcel.extentM2.toLocaleString()} m&sup2;</span>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Step 2: Licence & Trading Hours Configuration */}
            <section
              aria-labelledby="liquor-config-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="liquor-config-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <Scale className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  2. Licence &amp; Trading Hours
                </h2>
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{copiedLink ? 'Copied' : 'Share'}</span>
                </button>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="liquor-zone-select"
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    DMS 2015 Base Zoning
                  </label>
                  <select
                    id="liquor-zone-select"
                    value={zoneCode}
                    onChange={(e) => setZoneCode(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {hasCustomZone && <option value={zoneCode}>{zoneCode} (From Erf Lookup)</option>}
                    {LIQUOR_SUPPORTED_ZONES.map((z) => (
                      <option key={z.code} value={z.code}>
                        {z.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="liquor-licence-type"
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    WCLA Licence Type
                  </label>
                  <select
                    id="liquor-licence-type"
                    value={licenceType}
                    onChange={(e) => handleLicenceTypeChange(e.target.value as LiquorLicenceType)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <option value="on_consumption">On-Consumption Licence</option>
                    <option value="off_consumption">Off-Consumption Licence</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="liquor-venue-subtype"
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    Premises / DMS Land Use
                  </label>
                  <select
                    id="liquor-venue-subtype"
                    value={venueSubtype}
                    onChange={(e) => setVenueSubtype(e.target.value as LiquorVenueSubtype)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {subtypeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="liquor-closing-hour"
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    Proposed Closing Time
                  </label>
                  <select
                    id="liquor-closing-hour"
                    value={closingHour24}
                    onChange={(e) => setClosingHour24(Number(e.target.value))}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {closingOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <label
                  htmlFor="liquor-sunday-trading"
                  className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-xl border border-border-default bg-canvas text-xs font-medium text-fg-primary cursor-pointer"
                >
                  <input
                    id="liquor-sunday-trading"
                    type="checkbox"
                    checked={sundayTradingRequested}
                    onChange={(e) => setSundayTradingRequested(e.target.checked)}
                    className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span>Request Sunday Liquor Trading</span>
                </label>
              </div>
            </section>
          </div>

          {/* Right Column: Instant Teaser Results & Conversion CTAs */}
          <div className="lg:col-span-7 space-y-6">
            {/* Indicative DMS 2015 Zoning & WCLA Section 36 Verdict */}
            <section
              aria-labelledby="liquor-zoning-verdict-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="liquor-zoning-verdict-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  Indicative DMS 2015 Zoning &amp; WCLA Section 36
                </h2>
                <span className={cn('px-3 py-1 rounded-full text-xs font-semibold', zoningBadge.badgeClass)}>
                  {zoningBadge.label}
                </span>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-muted border border-border-default">
                  <dt className="text-fg-secondary font-medium">Resolved Base Zone</dt>
                  <dd className="text-fg-primary font-semibold mt-0.5">
                    {compliance.normalizedZoneCode
                      ? `${compliance.normalizedZoneCode} — ${compliance.zoneName}`
                      : 'Unavailable (Fail-Closed)'}
                  </dd>
                </div>
                <div className="p-3 rounded-xl bg-muted border border-border-default">
                  <dt className="text-fg-secondary font-medium">DMS 2015 Item Reference</dt>
                  <dd className="text-fg-primary font-semibold mt-0.5">{compliance.dmsItemReference}</dd>
                </div>
                <div className="p-3 rounded-xl bg-muted border border-border-default sm:col-span-2">
                  <dt className="text-fg-secondary font-medium">WCLA Section 36(1)(b) Prerequisite</dt>
                  <dd className="text-fg-primary font-semibold mt-0.5">
                    {compliance.wclaSection36.requiredDocument}
                  </dd>
                  <p className="text-fg-secondary mt-1 leading-relaxed">
                    {compliance.wclaSection36.summary}
                  </p>
                </div>
              </dl>

              {/* CoCT 2013 Liquor By-law Trading Hours */}
              <div className="pt-3 border-t border-border-default space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                    <Clock className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                    CoCT 2013 Liquor By-law Trading Hours
                  </h3>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/30">
                    {compliance.tradingHours.categoryLabel}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-muted border border-border-default">
                    <dt className="text-fg-secondary font-medium">Standard Trading Window</dt>
                    <dd className="text-fg-primary font-semibold mt-0.5">
                      {compliance.tradingHours.standardTradingDays} ({compliance.tradingHours.standardOpeningTime}–
                      {compliance.tradingHours.standardClosingTime})
                    </dd>
                  </div>
                  <div className="p-3 rounded-xl bg-muted border border-border-default">
                    <dt className="text-fg-secondary font-medium">Section 6 Extended / Sunday</dt>
                    <dd className="text-fg-primary font-semibold mt-0.5">
                      {compliance.tradingHours.section6ExtendedHoursRequired ||
                      compliance.tradingHours.section6SundayTradingRequired
                        ? 'Section 6 Municipal Application Triggered'
                        : compliance.tradingHours.exceedsMaximumCeiling
                          ? 'Exceeds By-law Maximum Ceiling'
                          : 'Within Standard Category Hours'}
                    </dd>
                  </div>
                </dl>

                {compliance.tradingHours.flags.length > 0 && (
                  <ul className="space-y-1.5 text-xs text-fg-secondary">
                    {compliance.tradingHours.flags.map((flag) => (
                      <li key={flag} className="flex items-start gap-2">
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{flag}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Aggregate 500m Sensitive-Site Teaser & Per-Layer Attestation */}
            <section
              aria-labelledby="liquor-sensitive-teaser-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="liquor-sensitive-teaser-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <ShieldAlert className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  500m WCLA Section 34(1)(e) Sensitive-Site Teaser
                </h2>
                {resolvedParcel?.coordinates && (
                  <button
                    type="button"
                    disabled={teaserLoading}
                    onClick={() => void fetchSensitiveSiteTeaser(resolvedParcel.coordinates!)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <RefreshCw className={cn('w-3.5 h-3.5', teaserLoading && 'animate-spin')} aria-hidden="true" />
                    <span>Refresh Check</span>
                  </button>
                )}
              </div>

              {teaserLoading ? (
                <div role="status" aria-live="polite" className="p-4 rounded-xl bg-muted border border-border-default flex items-center gap-3 text-xs text-fg-secondary">
                  <Loader2 className="w-4 h-4 animate-spin text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  <span>Querying CoCT ODP and Overpass QL 500m sensitive-site layers...</span>
                </div>
              ) : teaserError ? (
                <div role="alert" className="p-4 rounded-xl bg-state-warning-bg border border-state-warning-border text-xs text-fg-primary flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold text-state-warning">500m Layer Attestation Unverified</p>
                    <p className="text-fg-secondary">{teaserError}</p>
                  </div>
                </div>
              ) : teaserResult ? (
                <div className="space-y-4">
                  {/* Fail-closed attestation banner */}
                  {teaserResult.clearApprovalBlocked ? (
                    <div
                      role="alert"
                      data-testid="liquor-teaser-fail-closed"
                      className="p-3.5 rounded-xl bg-state-warning-bg border border-state-warning-border text-xs text-fg-primary flex items-start gap-2.5"
                    >
                      <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1">
                        <p className="font-semibold text-state-warning">
                          Incomplete Layer Attestation — Clear-Site Pass Blocked
                        </p>
                        <p className="text-fg-secondary">
                          {teaserResult.blockedReason ||
                            'One or more required 500m sensitive-site layers did not return an attested result. Do not assume a clear site.'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div
                      data-testid="liquor-teaser-all-attested"
                      className="p-3.5 rounded-xl bg-state-success-bg border border-state-success-border text-xs text-state-success flex items-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="font-semibold">
                        All 4 spatial layers attested (schools, health, suburbWards, overpassSensitiveSites).
                      </span>
                    </div>
                  )}

                  {/* Per-Layer Attestation Badges */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        teaserResult.layers.schools,
                        teaserResult.layers.health,
                        teaserResult.layers.suburbWards,
                        teaserResult.layers.overpassSensitiveSites,
                      ] as const
                    ).map((layer) => {
                      const badge = getAttestationBadge(layer);
                      return (
                        <div
                          key={layer.layer}
                          className="p-3 rounded-xl bg-muted border border-border-default flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-mono font-semibold text-fg-primary truncate">
                            {layer.layer}
                          </span>
                          <span className={cn('px-2 py-0.5 rounded text-[10px] font-bold shrink-0', badge.badgeClass)}>
                            {badge.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Aggregate 500m Counts (Teaser only — no raw site table) */}
                  <div
                    data-testid="liquor-teaser-counts"
                    className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs"
                  >
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Total within 500m</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.total}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Schools</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.schools}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Health Facilities</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.healthFacilities}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Places of Worship</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.placesOfWorship}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Aged / Frail Care</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.agedCare}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-muted border border-border-default">
                      <p className="text-fg-secondary">Rehabilitation Centres</p>
                      <p className="text-xl font-mono font-bold text-fg-primary mt-0.5">
                        {teaserResult.summaryCounts.rehabilitationCentres}
                      </p>
                    </div>
                  </div>

                  {/* Ward summary + locked full table notice */}
                  <div className="p-3 rounded-xl bg-muted border border-border-default text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="text-fg-secondary">
                      <strong className="text-fg-primary">Ward Notice Area:</strong>{' '}
                      {teaserResult.wardBoundary
                        ? `Ward ${teaserResult.wardBoundary.wardNumber || 'Unresolved'} • Subcouncil ${teaserResult.wardBoundary.subcouncil || 'Unresolved'}`
                        : 'Unverified — confirm ward boundary before serving Section 37 notices.'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Site-by-site distances included in sealed dossier
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-muted border border-border-default text-xs text-fg-secondary flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Look up a Cape Town street address or erf number on the left to run the live
                    500m WCLA Section 34(1)(e) sensitive-site teaser across schools, clinics, places
                    of worship, aged-care facilities, and rehabilitation centres.
                  </span>
                </div>
              )}
            </section>

            {/* Commercial Conversion Row: R550 Standalone SKU + Sprint 15-Pack Upsell */}
            <section
              aria-labelledby="liquor-commercial-heading"
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
            >
              <h2 id="liquor-commercial-heading" className="sr-only">
                Purchase Sealed WCLA Dossier or Prepaid Credit Pack
              </h2>

              {/* Primary CTA: R550 Standalone WCLA Dossier */}
              <div className="rounded-2xl border-2 border-primary-500 bg-elevated p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                      <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                      Single-Site Guest Checkout
                    </span>
                    <span className="text-lg font-mono font-bold text-fg-primary">
                      {`R${liquorTier.priceZar}`}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-fg-primary">{liquorTier.title}</h3>
                  <p className="text-xs text-fg-secondary leading-relaxed">{liquorTier.summary}</p>
                  <ul className="space-y-1 text-xs text-fg-secondary pt-1">
                    <li>• Full 500m site-by-site sensitive-institution table &amp; distances</li>
                    <li>• Server-sealed PDF registered in CapeWise verification ledger</li>
                    <li>• Verifiable via public /verify/:sealId short code (NO PI default)</li>
                  </ul>
                </div>

                <button
                  type="button"
                  data-testid="liquor-order-r550-cta"
                  onClick={() => setCheckoutOpen(true)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Order {liquorTier.shortLabel}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Upsell Card: Sprint 15-Pack (R1,185) */}
              <div
                data-testid="liquor-sprint-pack-upsell"
                className="rounded-2xl border border-border-default bg-elevated p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      <Package className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      Multi-Site Operators &amp; Attorneys
                    </span>
                    <span className="text-lg font-mono font-bold text-primary-600 dark:text-primary-400">
                      R{sprintPack.priceZar.toLocaleString()}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-fg-primary">
                    {sprintPack.name} (R{sprintPack.pricePerCreditZar} / dossier)
                  </h3>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    Screening multiple candidate sites across Cape Town? Unlock{' '}
                    {sprintPack.credits} prepaid server-sealed dossier credits shared across your
                    workspace with atomic credit reversal on export failure.
                  </p>
                  <ul className="space-y-1 text-xs text-fg-secondary pt-1">
                    {sprintPack.features.slice(0, 3).map((feat) => (
                      <li key={feat}>• {feat}</li>
                    ))}
                  </ul>
                </div>

                <Link
                  to={sprintPackHref}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-border-control bg-muted hover:border-primary-500 px-4 py-2.5 text-sm font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>
                    {user ? 'Get Sprint 15-Pack in Billing' : 'Create Workspace for Sprint 15-Pack'}
                  </span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
            </section>
          </div>
        </div>

        {/* Mandatory Statutory Disclaimer & POPIA Notice */}
        <footer className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3 text-xs text-fg-secondary leading-relaxed">
          <div>
            <p className="font-semibold text-fg-primary mb-1">WCLA Statutory Advisory Disclaimer</p>
            <p>{LIQUOR_STATUTORY_DISCLAIMER}</p>
          </div>
          <div className="pt-2 border-t border-border-default flex items-start gap-2">
            <Shield className="w-4 h-4 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
            <p>{getPopiaWarrantyNotice()}</p>
          </div>
        </footer>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={activeErfNumber || erfInput}
            suburb={activeSuburb || suburbInput}
            initialProfile="TIER_3_LIQUOR_SITING"
            initialPrivacyMode="no_pi"
            metadata={{
              licenceType,
              venueSubtype,
              closingHour24,
              sundayTradingRequested,
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
