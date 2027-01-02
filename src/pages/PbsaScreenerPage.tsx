/**
 * ============================================================
 * FILE: src/pages/PbsaScreenerPage.tsx
 * PURPOSE:
 *   Public route (/pbsa-screener) mounted under AppRouteShell allowing
 *   prospective student housing developers and portfolio operators to
 *   screen City of Cape Town DMS 2015 PBSA rights (Boarding house and
 *   Institution), Item 137 parking bays, routed university campus walk
 *   bands, FY2026/27 rates shock, and NSFAS per-bed yield without
 *   signing in, with lazy indicative PDF export, shareable scenario
 *   URLs, prefilled Tier 2 feasibility dossier checkout, and Pro/Team
 *   subscription upsell.
 *
 * RESPONSIBILITIES:
 *   - Connect to PublicParcelLookupCard and PublicParcelContext with
 *     URL-over-storage precedence and debounced shareable query params
 *   - Run evaluatePbsaCompliance() and calculatePbsaBedYield() client-side
 *     with fail-closed validation and zero fabricated defaults for zoning
 *     or NSFAS annual accommodation caps
 *   - Query POST /api/accessibility/public-summary when parcel coordinates
 *     are resolved, rendering aggregate 5/10/15-min university campus walk
 *     bands or an explicit fail-closed unavailable state without synthetic
 *     radial buffers
 *   - Lazy-load proformaExportService for indicative PBSA summary PDF export
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to
 *     TIER_2_FEASIBILITY with PBSA metadata attached
 *   - Render contextual Pro and Team subscription CTAs from PLAN_CATALOG
 *   - Render PBSA_STATUTORY_SAFE_HARBOR_NOTICE, PBSA_NSFAS_DISCLAIMER, and
 *     getPopiaWarrantyNotice() verbatim
 *
 * ARCHITECTURE ROLE:
 *   Guest-accessible public acquisition screener route ('/pbsa-screener')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - PbsaScreenerPage (named React.FC export)
 *   - Lazy CommercialSnapshotCheckoutModal and proformaExportService wiring
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/contexts/PublicParcelContext (resolveInitialPublicParcel, useOptionalPublicParcel)
 *   - @/components/ui/useToast
 *   - @/components/commercial/PublicParcelLookupCard
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/permitwise/PbsaComplianceService (evaluatePbsaCompliance, PBSA_STATUTORY_SAFE_HARBOR_NOTICE)
 *   - @/services/pbsaYieldService (calculatePbsaBedYield, PBSA_NSFAS_DISCLAIMER)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/utils/pbsaScreenerUrl
 *   - @/utils/ratesCalculatorUrl (buildMapParcelPath)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Optional URL query params, PublicParcelContext, live parcel lookup,
 *          and user-supplied PBSA compliance & NSFAS underwriting assumptions
 *   Output: Instant DMS 2015 rights, Item 137 parking, campus walk-band badges,
 *           per-bed yield & rates shock, indicative PDF, shareable URL, and
 *           prefilled Tier 2 checkout or Pro/Team subscription handoff
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created public /pbsa-screener funnel with Tier 2 checkout
 *     and Pro/Team upsell.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* or maplibre-gl in this public page.
 *   - Never hardcode dossier or subscription plan prices; read strictly
 *     from DOSSIER_TIERS and PLAN_CATALOG.
 *   - Never fabricate default zoning codes, NSFAS caps, or radial buffers.
 *   - Keep CommercialSnapshotCheckoutModal and proformaExportService lazy.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Bus,
  Calculator,
  Car,
  CheckCircle2,
  Compass,
  FileCheck2,
  FileText,
  GraduationCap,
  Info,
  Link2,
  Link as LinkIcon,
  Loader2,
  MapPin,
  RefreshCw,
  Scale,
  ShieldAlert,
  Sparkles,
  Train,
  TrendingUp,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { useToast } from '@/components/ui/useToast';
import {
  PublicParcelLookupCard,
  type MissingZoningNotice,
  type ResolvedPublicParcel,
} from '@/components/commercial/PublicParcelLookupCard';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  evaluatePbsaCompliance,
  PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
  type PbsaComplianceStatus,
  type PbsaParkingZone,
  type PbsaRequestedUse,
} from '@/services/permitwise/PbsaComplianceService';
import {
  calculatePbsaBedYield,
  PBSA_NSFAS_DISCLAIMER,
} from '@/services/pbsaYieldService';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import type { PublicAccessibilitySummary } from '@/types/accessibilityScorecard';
import type { Wgs84Coord } from '@/types/spatial';
import {
  buildPbsaScreenerPath,
  buildPbsaScreenerSearchParams,
  parsePbsaAcademicMonths,
  parsePbsaBeds,
  parsePbsaMonthlyRent,
  parsePbsaNsfasCap,
  parsePbsaOpexRatio,
  parsePbsaParkingZone,
  parsePbsaRequestedUse,
  parsePbsaValuation,
  parsePbsaZone,
} from '@/utils/pbsaScreenerUrl';
import { buildMapParcelPath } from '@/utils/ratesCalculatorUrl';
import { formatZar } from '@/utils/formatters';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

const PBSA_DMS_ZONE_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'GR2', label: 'GR2 — General Residential 2' },
  { code: 'GR3', label: 'GR3 — General Residential 3' },
  { code: 'GR4', label: 'GR4 — General Residential 4' },
  { code: 'GR5', label: 'GR5 — General Residential 5' },
  { code: 'GR6', label: 'GR6 — General Residential 6' },
  { code: 'MU1', label: 'MU1 — Mixed Use 1' },
  { code: 'MU2', label: 'MU2 — Mixed Use 2' },
  { code: 'MU3', label: 'MU3 — Mixed Use 3' },
  { code: 'GB1', label: 'GB1 — General Business 1' },
  { code: 'GB4', label: 'GB4 — General Business 4' },
  { code: 'GB7', label: 'GB7 — General Business 7' },
  { code: 'CO1', label: 'CO1 — Community 1 (Local)' },
  { code: 'CO2', label: 'CO2 — Community 2 (Regional)' },
  { code: 'SR1', label: 'SR1 — Single Residential 1' },
  { code: 'SR2', label: 'SR2 — Single Residential 2' },
  { code: 'LB1', label: 'LB1 — Local Business 1' },
  { code: 'LB2', label: 'LB2 — Local Business 2' },
];

const PARKING_AREA_OPTIONS: ReadonlyArray<{ value: PbsaParkingZone; label: string }> = [
  { value: 'Standard', label: 'Standard Area (Full DMS Item 137 bays)' },
  { value: 'PT1', label: 'PT1 (Public Transport 1 — Reduced ratio)' },
  { value: 'PT2', label: 'PT2 (Public Transport 2 — Zero minimum bays)' },
];

const REQUESTED_USE_OPTIONS: ReadonlyArray<{ value: PbsaRequestedUse; label: string }> = [
  { value: 'Auto', label: 'Auto (Best statutory pathway)' },
  { value: 'Boarding house', label: 'Boarding house (Per habitable room)' },
  { value: 'Institution', label: 'Institution / Student residence (Per bed)' },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function getComplianceBadgeStyle(status: PbsaComplianceStatus): {
  classes: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        classes: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        classes: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'PROHIBITED':
      return {
        classes: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        classes: 'bg-muted text-fg-secondary border border-border-default',
        label: 'Zoning Required',
      };
  }
}

export const PbsaScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town PBSA Student Housing Compliance & NSFAS Bed-Yield Screener — CapeWise GIS',
    description:
      'Screen Cape Town parcels for Purpose-Built Student Accommodation (PBSA) DMS 2015 rights, Item 137 parking bays, university campus walk bands, rates shock, and NSFAS per-bed yield without signing in.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const publicParcel = useOptionalPublicParcel();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // Parse URL params (never fabricate default zoning or NSFAS cap)
  const urlErf = searchParams.get('erf')?.trim() || null;
  const urlSuburb = searchParams.get('suburb')?.trim() || null;
  const urlSg26 = searchParams.get('sg26')?.trim().toUpperCase() || null;
  const urlZone = parsePbsaZone(searchParams.get('zone'));
  const urlValuation = parsePbsaValuation(searchParams.get('val'));
  const urlBeds = parsePbsaBeds(searchParams.get('beds'));
  const urlRent = parsePbsaMonthlyRent(searchParams.get('rent'));
  const urlMonths = parsePbsaAcademicMonths(searchParams.get('months'));
  const urlOpex = parsePbsaOpexRatio(searchParams.get('opex'));
  const urlParking = parsePbsaParkingZone(searchParams.get('parking')) ?? 'Standard';
  const urlUse = parsePbsaRequestedUse(searchParams.get('use')) ?? 'Auto';
  const urlNsfas = parsePbsaNsfasCap(searchParams.get('nsfas'));

  // Enforce URL-over-storage precedence via PublicParcelContext
  const initialResolutionRef = useRef<ReturnType<typeof resolveInitialPublicParcel> | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveInitialPublicParcel(
      {
        erf: urlErf,
        suburb: urlSuburb,
        sg26: urlSg26,
        zoning: urlZone ?? null,
        valuationZar: urlValuation ?? null,
      },
      publicParcel?.parcel
    );
  }
  const initialResolved = initialResolutionRef.current;

  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialResolved.parcel.erf ?? '');
  const [activeSuburb, setActiveSuburb] = useState<string>(initialResolved.parcel.suburb ?? '');
  const [activeSg26, setActiveSg26] = useState<string>(initialResolved.parcel.sg26 ?? '');
  const [activeExtentM2, setActiveExtentM2] = useState<number | null>(
    initialResolved.parcel.extentM2
  );
  const [activeOrigin, setActiveOrigin] = useState<Wgs84Coord | null>(null);

  const [zoneCode, setZoneCode] = useState<string>(
    parsePbsaZone(initialResolved.parcel.zoning) ?? ''
  );
  const [valuationInput, setValuationInput] = useState<string>(
    initialResolved.parcel.valuationZar !== null ? String(initialResolved.parcel.valuationZar) : ''
  );
  const [bedCountInput, setBedCountInput] = useState<string>(
    urlBeds !== undefined ? String(urlBeds) : ''
  );
  const [monthlyRentInput, setMonthlyRentInput] = useState<string>(
    urlRent !== undefined ? String(urlRent) : ''
  );
  const [academicMonthsInput, setAcademicMonthsInput] = useState<string>(
    urlMonths !== undefined ? String(urlMonths) : ''
  );
  const [opexRatioInput, setOpexRatioInput] = useState<string>(
    urlOpex !== undefined ? String(urlOpex) : ''
  );
  const [nsfasCapInput, setNsfasCapInput] = useState<string>(
    urlNsfas !== undefined ? String(urlNsfas) : ''
  );
  const [parkingZone, setParkingZone] = useState<PbsaParkingZone>(urlParking);
  const [requestedUse, setRequestedUse] = useState<PbsaRequestedUse>(urlUse);

  // Public accessibility summary (Mode A redacted aggregate campus walk bands)
  const [accessibilitySummary, setAccessibilitySummary] =
    useState<PublicAccessibilitySummary | null>(null);
  const [isLoadingAccessibility, setIsLoadingAccessibility] = useState<boolean>(false);
  const [accessibilityError, setAccessibilityError] = useState<string | null>(null);

  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasSyncedInitialUrlRef = useRef(false);

  useEffect(() => {
    if (hasSyncedInitialUrlRef.current || !publicParcel) return;
    hasSyncedInitialUrlRef.current = true;
    if (initialResolved.hasExplicitParcelIdentityInUrl) {
      publicParcel.replaceParcel(initialResolved.parcel);
    } else if (initialResolved.usedUrlOverride) {
      publicParcel.setParcel({
        zoning: initialResolved.parcel.zoning,
        valuationZar: initialResolved.parcel.valuationZar,
      });
    }
  }, [publicParcel, initialResolved]);

  const parsedValuation = parseOptionalNumber(valuationInput);
  const effectiveValuationZar =
    parsedValuation !== null && Number.isFinite(parsedValuation) && parsedValuation >= 0
      ? parsedValuation
      : 0;
  const parsedBedCount = parseOptionalNumber(bedCountInput);
  const parsedMonthlyRent = parseOptionalNumber(monthlyRentInput);
  const parsedAcademicMonths = parseOptionalNumber(academicMonthsInput);
  const parsedOpexRatio = parseOptionalNumber(opexRatioInput);
  const parsedNsfasCap = parseOptionalNumber(nsfasCapInput);

  const validBedsForCompliance =
    parsedBedCount !== null && Number.isInteger(parsedBedCount) && parsedBedCount >= 1
      ? parsedBedCount
      : 1;

  const compliance = useMemo(
    () =>
      evaluatePbsaCompliance({
        zoningCode: zoneCode || null,
        bedsOrHabitableRooms: validBedsForCompliance,
        requestedUse,
        parkingZone,
      }),
    [zoneCode, validBedsForCompliance, requestedUse, parkingZone]
  );

  const yieldEvaluation = useMemo(
    () =>
      calculatePbsaBedYield({
        marketValueZar: effectiveValuationZar,
        bedCount: parsedBedCount,
        monthlyRentPerBedZar: parsedMonthlyRent,
        academicMonths: parsedAcademicMonths,
        operatingExpenseRatioPct: parsedOpexRatio,
        nsfasAnnualCapZar: parsedNsfasCap,
      }),
    [
      effectiveValuationZar,
      parsedBedCount,
      parsedMonthlyRent,
      parsedAcademicMonths,
      parsedOpexRatio,
      parsedNsfasCap,
    ]
  );

  const fetchPublicAccessibility = useCallback(
    async (parcelSg26: string, origin: Wgs84Coord) => {
      if (typeof fetch !== 'function') {
        setAccessibilitySummary(null);
        setAccessibilityError(
          'Pedestrian routing service is unavailable in this environment. No synthetic radial buffer was generated.'
        );
        return;
      }

      setIsLoadingAccessibility(true);
      setAccessibilityError(null);
      try {
        const response = await fetch('/api/accessibility/public-summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: parcelSg26 || 'PUBLIC-PBSA-SCREENER',
            origin,
          }),
        });

        if (!response.ok) {
          setAccessibilitySummary(null);
          setAccessibilityError(
            `Pedestrian routing service returned HTTP ${response.status}. No synthetic radial buffer was generated.`
          );
          return;
        }

        const data = (await response.json()) as PublicAccessibilitySummary;
        setAccessibilitySummary(data);
      } catch {
        setAccessibilitySummary(null);
        setAccessibilityError(
          'Pedestrian routing service is currently unreachable; no synthetic radial buffer was generated.'
        );
      } finally {
        setIsLoadingAccessibility(false);
      }
    },
    []
  );

  // Debounced URL query synchronization (500ms) so instant compliance & yield math is never delayed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildPbsaScreenerSearchParams({
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
        zone: zoneCode || null,
        val:
          parsedValuation !== null && Number.isFinite(parsedValuation) && parsedValuation >= 0
            ? parsedValuation
            : null,
        beds:
          parsedBedCount !== null && Number.isInteger(parsedBedCount) && parsedBedCount >= 1
            ? parsedBedCount
            : null,
        rent:
          parsedMonthlyRent !== null && Number.isFinite(parsedMonthlyRent) && parsedMonthlyRent > 0
            ? parsedMonthlyRent
            : null,
        months:
          parsedAcademicMonths !== null &&
          Number.isFinite(parsedAcademicMonths) &&
          parsedAcademicMonths >= 1 &&
          parsedAcademicMonths <= 12
            ? parsedAcademicMonths
            : null,
        opex:
          parsedOpexRatio !== null &&
          Number.isFinite(parsedOpexRatio) &&
          parsedOpexRatio >= 0 &&
          parsedOpexRatio <= 100
            ? parsedOpexRatio
            : null,
        parking: parkingZone,
        use: requestedUse,
        nsfas:
          parsedNsfasCap !== null && Number.isFinite(parsedNsfasCap) && parsedNsfasCap > 0
            ? parsedNsfasCap
            : null,
      });

      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true }
      );
    }, 500);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [
    activeErfNumber,
    activeSuburb,
    activeSg26,
    zoneCode,
    parsedValuation,
    parsedBedCount,
    parsedMonthlyRent,
    parsedAcademicMonths,
    parsedOpexRatio,
    parkingZone,
    requestedUse,
    parsedNsfasCap,
    setSearchParams,
  ]);

  const handleParcelResolved = useCallback(
    (parcel: ResolvedPublicParcel) => {
      setActiveErfNumber(parcel.erfNumber);
      setActiveSuburb(parcel.suburb);
      setActiveSg26(parcel.sg26Code ?? '');
      setActiveExtentM2(parcel.extentM2 ?? null);
      const parsedZone = parsePbsaZone(parcel.zoning);
      if (parsedZone) {
        setZoneCode(parsedZone);
      }
      if (parcel.coordinates) {
        setActiveOrigin(parcel.coordinates);
        void fetchPublicAccessibility(
          parcel.sg26Code || `ERF-${parcel.erfNumber}`,
          parcel.coordinates
        );
      } else {
        setActiveOrigin(null);
        setAccessibilitySummary(null);
        setAccessibilityError(null);
      }
    },
    [fetchPublicAccessibility]
  );

  const handleMissingZoning = useCallback((notice: MissingZoningNotice) => {
    setActiveErfNumber(notice.erfNumber ?? '');
    setActiveSuburb(notice.suburb ?? '');
    setActiveSg26(notice.sg26 ?? '');
    setActiveExtentM2(null);
    setActiveOrigin(null);
    setAccessibilitySummary(null);
  }, []);

  const handleParcelCleared = useCallback(() => {
    setActiveErfNumber('');
    setActiveSuburb('');
    setActiveSg26('');
    setActiveExtentM2(null);
    setActiveOrigin(null);
    setAccessibilitySummary(null);
    setAccessibilityError(null);
  }, []);

  const handleZoneChange = (nextZone: string) => {
    setZoneCode(nextZone);
    publicParcel?.setParcel({ zoning: nextZone || null });
  };

  const handleValuationChange = (nextRaw: string) => {
    setValuationInput(nextRaw);
    const numeric = parseOptionalNumber(nextRaw);
    if (publicParcel && numeric !== null && Number.isFinite(numeric) && numeric >= 0) {
      publicParcel.setParcel({ valuationZar: numeric });
    }
  };

  const buildCurrentSharePath = () =>
    buildPbsaScreenerPath({
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
      sg26: activeSg26 || null,
      zone: zoneCode || null,
      val:
        parsedValuation !== null && Number.isFinite(parsedValuation) && parsedValuation >= 0
          ? parsedValuation
          : null,
      beds:
        parsedBedCount !== null && Number.isInteger(parsedBedCount) && parsedBedCount >= 1
          ? parsedBedCount
          : null,
      rent:
        parsedMonthlyRent !== null && Number.isFinite(parsedMonthlyRent) && parsedMonthlyRent > 0
          ? parsedMonthlyRent
          : null,
      months:
        parsedAcademicMonths !== null &&
        Number.isFinite(parsedAcademicMonths) &&
        parsedAcademicMonths >= 1 &&
        parsedAcademicMonths <= 12
          ? parsedAcademicMonths
          : null,
      opex:
        parsedOpexRatio !== null &&
        Number.isFinite(parsedOpexRatio) &&
        parsedOpexRatio >= 0 &&
        parsedOpexRatio <= 100
          ? parsedOpexRatio
          : null,
      parking: parkingZone,
      use: requestedUse,
      nsfas:
        parsedNsfasCap !== null && Number.isFinite(parsedNsfasCap) && parsedNsfasCap > 0
          ? parsedNsfasCap
          : null,
    });

  const handleCopyShareableLink = async () => {
    const sharePath = buildCurrentSharePath();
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
        description: 'Copied your /pbsa-screener scenario link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this scenario.',
        variant: 'destructive',
      });
    }
  };

  const popiaWarrantyNotice = getPopiaWarrantyNotice();

  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const { exportPbsaScreenerPdf } = await import('@/services/proformaExportService');
      const filename = await exportPbsaScreenerPdf({
        compliance,
        yieldResult: yieldEvaluation,
        erfNumber: activeErfNumber || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
        extentM2: activeExtentM2,
        valuationZar: effectiveValuationZar > 0 ? effectiveValuationZar : null,
        parkingZone,
        requestedUse,
        campusesWithin15Min: accessibilitySummary?.campusesWithin15Min ?? [],
        campusCatchmentStatus: accessibilitySummary
          ? accessibilitySummary.status
          : 'not_queried',
        campusCatchmentUnavailableReason:
          accessibilitySummary?.unavailableReason ?? accessibilityError ?? null,
        popiaNotice: popiaWarrantyNotice,
      });
      toast({
        title: 'Summary PDF Downloaded',
        description: `Saved ${filename}.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description:
          err instanceof Error ? err.message : 'Unable to build the PBSA summary PDF.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const mapHref = useMemo(() => {
    if (publicParcel) {
      return publicParcel.buildMapLink({
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
      });
    }
    return buildMapParcelPath(activeErfNumber || null, {
      suburb: activeSuburb || null,
      sg26: activeSg26 || null,
    });
  }, [publicParcel, activeErfNumber, activeSuburb, activeSg26]);

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;
  const complianceBadge = getComplianceBadgeStyle(compliance.status);

  const hasCustomZoneInSelect =
    zoneCode.trim().length > 0 && !PBSA_DMS_ZONE_OPTIONS.some((z) => z.code === zoneCode);

  const checkoutMetadata = useMemo(
    () => ({
      vertical: 'pbsa',
      source: 'pbsa_screener',
      zoningCode: zoneCode || null,
      bedsOrRooms:
        parsedBedCount !== null && Number.isInteger(parsedBedCount) && parsedBedCount >= 1
          ? parsedBedCount
          : null,
      requestedUse,
      parkingZone,
      valuationZar: effectiveValuationZar > 0 ? effectiveValuationZar : null,
      nsfasAnnualCapZar:
        parsedNsfasCap !== null && Number.isFinite(parsedNsfasCap) && parsedNsfasCap > 0
          ? parsedNsfasCap
          : null,
    }),
    [zoneCode, parsedBedCount, requestedUse, parkingZone, effectiveValuationZar, parsedNsfasCap]
  );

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
        <span className="text-fg-secondary">PBSA Student Housing Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Page Header + Share/PDF Actions */}
        <header className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="space-y-3 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
              <GraduationCap className="w-4 h-4" aria-hidden="true" />
              Free Public Western Cape PBSA Tool · DMS 2015 &amp; NSFAS Underwriting
            </div>
            <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
              Cape Town PBSA Student Housing &amp; NSFAS Bed-Yield Screener
            </h1>
            <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
              Screen any Cape Town erf for DMS 2015 Boarding house or Institution rights, Item 137
              off-street parking bays, university campus walk bands (UCT, CPUT, UWC, Stellenbosch),
              municipal rates shock, and academic-year per-bed yield — no sign-in required.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyShareableLink()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated hover:bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              Copy Share Link
            </button>
            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={isExportingPdf}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated hover:bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {isExportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              Download Summary PDF
            </button>
            <Link
              to={mapHref}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas hover:border-primary-500 px-4 py-2.5 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapPin className="w-4 h-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Open in Map
            </Link>
          </div>
        </header>

        {/* Unified Guest Parcel Lookup */}
        <PublicParcelLookupCard
          idPrefix="pbsa"
          heading="1. Look Up a Cape Town Parcel by Street Address or Erf"
          description="Search by street address or Erf number to hydrate live City of Cape Town base zoning and check university campus walk bands, or select your parcel zoning manually below."
          variant="default"
          enableErfLookup
          enableSg26Lookup={false}
          erfSubmitLabel="Look Up Parcel"
          initialErf={activeErfNumber}
          initialSuburb={activeSuburb}
          initialSg26={activeSg26}
          onParcelResolved={handleParcelResolved}
          onMissingZoning={handleMissingZoning}
          onParcelCleared={handleParcelCleared}
        />

        {/* Campus Walk-Band Catchment Panel (Mode A Public Summary) */}
        <section
          aria-labelledby="pbsa-public-catchment-heading"
          className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                id="pbsa-public-catchment-heading"
                className="text-lg font-bold text-fg-primary flex items-center gap-2"
              >
                <Compass className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                University Campus Walk Bands &amp; Transit Proximity
              </h2>
              <p className="text-xs text-fg-secondary mt-1">
                5, 10, and 15-minute routed pedestrian walk bands to UCT, CPUT, UWC, and
                Stellenbosch University computed server-side with aggregate transit counts.
              </p>
            </div>
            {activeOrigin && (
              <button
                type="button"
                onClick={() =>
                  void fetchPublicAccessibility(
                    activeSg26 || (activeErfNumber ? `ERF-${activeErfNumber}` : 'PUBLIC-PBSA-SCREENER'),
                    activeOrigin
                  )
                }
                disabled={isLoadingAccessibility}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary hover:bg-muted disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isLoadingAccessibility ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh Catchment
              </button>
            )}
          </div>

          {isLoadingAccessibility ? (
            <div
              role="status"
              className="rounded-xl border border-border-default bg-muted/60 p-4 text-xs text-fg-secondary flex items-center gap-2"
            >
              <Loader2 className="w-4 h-4 animate-spin text-primary-600 shrink-0" aria-hidden="true" />
              Querying pedestrian routing network for 5, 10, and 15-minute university walk bands...
            </div>
          ) : accessibilitySummary && accessibilitySummary.status === 'available' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                    Nearest Walkable Campus
                  </p>
                  <p className="mt-1 text-base font-bold text-fg-primary">
                    {accessibilitySummary.nearestWalkableCampus
                      ? accessibilitySummary.nearestWalkableCampus.campusName
                      : 'None within 15-min walk'}
                  </p>
                  <p className="text-xs font-mono text-fg-secondary mt-0.5">
                    {accessibilitySummary.nearestWalkableCampus
                      ? `${accessibilitySummary.nearestWalkableCampus.walkBandMinutes}-min walk band (${accessibilitySummary.nearestWalkableCampus.institution})`
                      : 'Verify shuttle or public transit corridor'}
                  </p>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
                    <Bus className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    MyCiTi Stops (15-min)
                  </p>
                  <p className="mt-1 text-2xl font-extrabold font-mono text-fg-primary">
                    {accessibilitySummary.amenitiesWithin15MinWalk.mycitiBusStops}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Transit Score:{' '}
                    <span className="font-mono font-semibold text-fg-primary">
                      {accessibilitySummary.transitScore15Min ?? 'N/A'}
                    </span>
                  </p>
                </div>

                <div className="rounded-xl border border-border-default bg-canvas p-4">
                  <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
                    <Train className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    Rail Stations (15-min)
                  </p>
                  <p className="mt-1 text-2xl font-extrabold font-mono text-fg-primary">
                    {accessibilitySummary.amenitiesWithin15MinWalk.railStations}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Walk Score:{' '}
                    <span className="font-mono font-semibold text-fg-primary">
                      {accessibilitySummary.walkScore15Min ?? 'N/A'}
                    </span>
                  </p>
                </div>
              </div>

              {(accessibilitySummary.campusesWithin15Min?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-2">
                  {accessibilitySummary.campusesWithin15Min!.map((campus) => (
                    <span
                      key={campus.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-state-success-border bg-state-success-bg px-3 py-1 text-xs font-semibold text-state-success"
                    >
                      <GraduationCap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {campus.campusName} · {campus.walkBandMinutes}-min walk
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              role="status"
              className="rounded-xl border border-border-default bg-muted/60 p-4 flex items-start gap-3 text-xs text-fg-secondary"
            >
              <ShieldAlert className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-fg-primary">
                  {accessibilitySummary || accessibilityError
                    ? 'Campus Catchment Unavailable — No Synthetic Radial Buffer Generated'
                    : 'Look up a Cape Town parcel above to evaluate routed 5, 10, and 15-minute university walk bands'}
                </p>
                <p>
                  {accessibilitySummary?.unavailableReason ||
                    accessibilityError ||
                    'CapeWise only displays routed pedestrian walk bands when verified parcel coordinates and street-network routing are available. DMS 2015 compliance and bed-yield underwriting below remain fully functional.'}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Main 2-Column Screener Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Inputs */}
          <section
            aria-labelledby="pbsa-inputs-heading"
            className="lg:col-span-5 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
          >
            <div className="space-y-1">
              <h2
                id="pbsa-inputs-heading"
                className="text-lg font-bold text-fg-primary flex items-center gap-2"
              >
                <Calculator className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                2. Zoning &amp; Student Housing Inputs
              </h2>
              <p className="text-xs text-fg-secondary">
                No default zoning codes or NSFAS rent caps are assumed. Enter your parcel zoning and
                underwriting assumptions for instant compliance and bed-yield results.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="pbsa-screener-zone"
                  className="block text-xs font-semibold text-fg-secondary mb-1.5"
                >
                  Base DMS 2015 Zoning
                </label>
                <select
                  id="pbsa-screener-zone"
                  value={zoneCode}
                  onChange={(e) => handleZoneChange(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <option value="">Select base zoning (required for compliance)</option>
                  {hasCustomZoneInSelect && (
                    <option value={zoneCode}>{zoneCode} (Resolved Parcel Zoning)</option>
                  )}
                  {PBSA_DMS_ZONE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="pbsa-screener-use"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    DMS 2015 Use Pathway
                  </label>
                  <select
                    id="pbsa-screener-use"
                    value={requestedUse}
                    onChange={(e) => setRequestedUse(e.target.value as PbsaRequestedUse)}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {REQUESTED_USE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="pbsa-screener-parking"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Item 137 Parking Zone
                  </label>
                  <select
                    id="pbsa-screener-parking"
                    value={parkingZone}
                    onChange={(e) => setParkingZone(e.target.value as PbsaParkingZone)}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {PARKING_AREA_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="pbsa-screener-valuation"
                  className="block text-xs font-semibold text-fg-secondary mb-1.5"
                >
                  Municipal Roll Valuation / Development Cost (ZAR)
                </label>
                <input
                  id="pbsa-screener-valuation"
                  type="number"
                  min={0}
                  step={100000}
                  value={valuationInput}
                  onChange={(e) => handleValuationChange(e.target.value)}
                  placeholder="e.g. 12000000"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="pbsa-screener-beds"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Proposed Bed Count
                  </label>
                  <input
                    id="pbsa-screener-beds"
                    type="number"
                    min={1}
                    max={1000}
                    step={1}
                    value={bedCountInput}
                    onChange={(e) => setBedCountInput(e.target.value)}
                    placeholder="e.g. 40"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pbsa-screener-rent"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Monthly Rent / Bed (ZAR)
                  </label>
                  <input
                    id="pbsa-screener-rent"
                    type="number"
                    min={1}
                    step={100}
                    value={monthlyRentInput}
                    onChange={(e) => setMonthlyRentInput(e.target.value)}
                    placeholder="e.g. 5200"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="pbsa-screener-months"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Academic Months (1–12)
                  </label>
                  <input
                    id="pbsa-screener-months"
                    type="number"
                    min={1}
                    max={12}
                    step={1}
                    value={academicMonthsInput}
                    onChange={(e) => setAcademicMonthsInput(e.target.value)}
                    placeholder="e.g. 10"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pbsa-screener-opex"
                    className="block text-xs font-semibold text-fg-secondary mb-1.5"
                  >
                    Operating Expense Ratio (%)
                  </label>
                  <input
                    id="pbsa-screener-opex"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={opexRatioInput}
                    onChange={(e) => setOpexRatioInput(e.target.value)}
                    placeholder="e.g. 30"
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="pbsa-screener-nsfas"
                  className="block text-xs font-semibold text-fg-secondary mb-1.5"
                >
                  Optional NSFAS Annual Accommodation Cap / Bed (ZAR)
                </label>
                <input
                  id="pbsa-screener-nsfas"
                  type="number"
                  min={1}
                  step={500}
                  value={nsfasCapInput}
                  onChange={(e) => setNsfasCapInput(e.target.value)}
                  placeholder="Leave blank if unconfigured — user-supplied only"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>
          </section>

          {/* Right Column: Compliance, Yield, and Commercial Conversion */}
          <div className="lg:col-span-7 space-y-6">
            {/* DMS 2015 Compliance & Item 137 Parking */}
            <section
              aria-labelledby="pbsa-screener-compliance-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    CoCT DMS 2015 Schedule 3 &amp; Item 137
                  </p>
                  <h2
                    id="pbsa-screener-compliance-heading"
                    className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                  >
                    <Scale className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                    PBSA Land-Use Rights &amp; Parking Schedule
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${complianceBadge.classes}`}
                >
                  {compliance.status === 'PERMITTED_PRIMARY' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {complianceBadge.label}
                </span>
              </div>

              {compliance.status === 'ZONING_UNAVAILABLE' ? (
                <div
                  role="status"
                  className="rounded-xl border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3 text-xs text-state-warning"
                >
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-bold">Base Zoning Required for Compliance Determination</p>
                    <p>{compliance.summary}</p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                        Statutory Classification
                      </span>
                      <span className="font-mono text-xs font-bold text-primary-600 dark:text-primary-400">
                        {compliance.zoningCode}
                      </span>
                    </div>
                    <p className="text-base font-bold text-fg-primary">
                      {compliance.applicableUseCategory}
                    </p>
                    <p className="text-xs text-fg-secondary leading-relaxed">{compliance.summary}</p>
                    <div className="pt-2 border-t border-border-default text-[11px] font-mono text-fg-secondary space-y-0.5">
                      <p>
                        Boarding house: {compliance.boardingHouseRight} · Institution:{' '}
                        {compliance.institutionRight}
                      </p>
                      <p>Reference: {compliance.policyReference}</p>
                      <p>Application: {compliance.requiredApplication}</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                        <Car className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                        Item 137 Off-Street Parking
                      </span>
                      <span className="font-mono text-xs font-semibold text-fg-secondary">
                        {parkingZone}
                      </span>
                    </div>
                    {compliance.parking ? (
                      <>
                        <p className="text-2xl font-extrabold font-mono text-fg-primary">
                          {compliance.parking.totalBaysRequired}{' '}
                          <span className="text-sm font-semibold text-fg-secondary">
                            {compliance.parking.totalBaysRequired === 1
                              ? 'bay required'
                              : 'bays required'}
                          </span>
                        </p>
                        <p className="text-xs text-fg-secondary">{compliance.parking.rationale}</p>
                        <p className="text-[11px] font-mono text-fg-secondary">
                          Ratio: {compliance.parking.ratioPerUnit} bays /{' '}
                          {compliance.parking.unitBasis}
                          {parsedBedCount === null ? ' (enter bed count to scale total)' : ''}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-fg-secondary">
                        Parking bays unavailable without verified zoning.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {compliance.conditions.length > 0 && (
                <ul className="space-y-1.5 text-xs text-fg-secondary pt-1">
                  {compliance.conditions.map((condition) => (
                    <li key={condition} className="flex items-start gap-2">
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{condition}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* NSFAS Academic-Year Per-Bed Yield & Rates Shock */}
            <section
              aria-labelledby="pbsa-screener-yield-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                  Academic-Year Underwriting &amp; FY2026/27 Rates Reclassification
                </p>
                <h2
                  id="pbsa-screener-yield-heading"
                  className="text-xl font-extrabold text-fg-primary flex items-center gap-2"
                >
                  <TrendingUp className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  NSFAS Per-Bed Yield &amp; Rates Shock
                </h2>
              </div>

              {yieldEvaluation.status === 'COMPUTED' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-xl border border-border-default bg-canvas p-3">
                      <span className="block text-fg-secondary">Gross Academic Revenue</span>
                      <span className="mt-0.5 block font-mono font-bold text-fg-primary text-sm">
                        {formatZar(yieldEvaluation.grossAcademicRevenueZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-3">
                      <span className="block text-fg-secondary">Annual Rent / Bed</span>
                      <span className="mt-0.5 block font-mono font-bold text-fg-primary text-sm">
                        {formatZar(yieldEvaluation.annualRentPerBedZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-3">
                      <span className="block text-fg-secondary">Annual Rates Shock</span>
                      <span className="mt-0.5 block font-mono font-bold text-state-warning text-sm">
                        +{formatZar(yieldEvaluation.annualNetIncomeImpactZar, WHOLE_ZAR_OPTIONS)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-3">
                      <span className="block text-fg-secondary">NSFAS Variance / Bed</span>
                      {yieldEvaluation.nsfasComparison.status === 'CONFIGURED' ? (
                        <span
                          className={`mt-0.5 block font-mono font-bold text-sm ${
                            yieldEvaluation.nsfasComparison.withinCap
                              ? 'text-state-success'
                              : 'text-state-error'
                          }`}
                        >
                          {yieldEvaluation.nsfasComparison.variancePerBedZar > 0 ? '+' : ''}
                          {formatZar(
                            yieldEvaluation.nsfasComparison.variancePerBedZar,
                            WHOLE_ZAR_OPTIONS
                          )}
                        </span>
                      ) : (
                        <span className="mt-0.5 block font-mono font-semibold text-fg-secondary text-sm">
                          Not configured
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {[
                      {
                        label: 'Residential Rates Case',
                        scenario: yieldEvaluation.residentialRatesCase,
                      },
                      {
                        label: 'Commercial Rates Case',
                        scenario: yieldEvaluation.commercialRatesCase,
                      },
                    ].map(({ label, scenario }) => {
                      const isCommercial = scenario.ratingCategory === 'commercial';
                      return (
                        <div
                          key={scenario.ratingCategory}
                          className={`rounded-xl border p-4 space-y-2 ${
                            isCommercial
                              ? 'border-state-warning-border bg-state-warning-bg'
                              : 'border-state-success-border bg-state-success-bg'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                              {label}
                            </span>
                            <span className="font-mono text-xs font-extrabold text-fg-primary">
                              {scenario.impliedCapRatePct !== null
                                ? `${scenario.impliedCapRatePct.toFixed(2)}% Cap`
                                : 'Enter valuation'}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-xs font-mono text-fg-primary">
                            <div>
                              <span className="block text-[11px] font-sans text-fg-secondary">
                                Annual NOI
                              </span>
                              <span className="font-bold">
                                {formatZar(scenario.netOperatingIncomeZar, WHOLE_ZAR_OPTIONS)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[11px] font-sans text-fg-secondary">
                                Net / Bed / Yr
                              </span>
                              <span className="font-bold">
                                {formatZar(scenario.perBedNetAnnualIncomeZar, WHOLE_ZAR_OPTIONS)}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[11px] font-sans text-fg-secondary">
                                Rates / Yr
                              </span>
                              <span className="font-bold">
                                {formatZar(scenario.annualMunicipalRatesZar, WHOLE_ZAR_OPTIONS)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Cap-Rate Sensitivity Schedule */}
                  <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2 overflow-x-auto">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Cap-Rate Sensitivity (8%–12% Implied Asset Value)
                    </h3>
                    <table className="w-full text-left text-xs font-mono">
                      <caption className="sr-only">
                        Implied PBSA asset value across 8% to 12% cap rates
                      </caption>
                      <thead>
                        <tr className="border-b border-border-default text-fg-secondary">
                          <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                            Cap Rate
                          </th>
                          <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                            Value (Res. Rates)
                          </th>
                          <th scope="col" className="py-2 pr-4 font-sans font-semibold">
                            Value (Com. Rates)
                          </th>
                          <th scope="col" className="py-2 font-sans font-semibold">
                            Value / Bed (Com.)
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {yieldEvaluation.capRateSensitivity.map((row) => (
                          <tr key={row.capRatePct} className="border-b border-border-default/60">
                            <td className="py-2 pr-4 font-semibold text-fg-primary">
                              {row.capRatePct.toFixed(1)}%
                            </td>
                            <td className="py-2 pr-4 text-fg-primary">
                              {formatZar(row.impliedAssetValueResidentialZar, WHOLE_ZAR_OPTIONS)}
                            </td>
                            <td className="py-2 pr-4 text-fg-primary">
                              {formatZar(row.impliedAssetValueCommercialZar, WHOLE_ZAR_OPTIONS)}
                            </td>
                            <td className="py-2 text-fg-primary">
                              {formatZar(row.impliedValuePerBedCommercialZar, WHOLE_ZAR_OPTIONS)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div
                  role="status"
                  className="rounded-xl border border-border-default bg-muted/60 p-4 flex items-start gap-3 text-xs text-fg-secondary"
                >
                  <Calculator className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold text-fg-primary">
                      Enter bed count, monthly rent per bed, academic months, and operating expense
                      ratio to compute PBSA yield
                    </p>
                    <p>{yieldEvaluation.reason}</p>
                  </div>
                </div>
              )}
            </section>

            {/* Tier 2 Feasibility Dossier CTA */}
            <section
              aria-labelledby="pbsa-tier2-cta-heading"
              className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="space-y-1">
                <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
                  Self-Serve Parcel Feasibility · {tier2Spec.shortLabel}
                </p>
                <h2
                  id="pbsa-tier2-cta-heading"
                  className="text-lg sm:text-xl font-extrabold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  {tier2Spec.title}
                </h2>
              </div>

              <p className="text-sm text-fg-primary leading-relaxed">{tier2Spec.summary}</p>
              <p className="text-xs text-fg-secondary">
                Statutory basis: {tier2Spec.statutoryBasis}. Pre-filled with your active parcel
                context and student accommodation screening metadata for one-time purchase at{' '}
                <strong className="font-mono text-fg-primary">R{tier2Spec.priceZar}</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsCheckoutOpen(true)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-3 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Order {tier2Spec.shortLabel} Feasibility Dossier
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPdf()}
                  disabled={isExportingPdf}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Download Indicative PDF
                </button>
              </div>
            </section>

            {/* Portfolio Operator Pro / Team Subscription Upsell */}
            <section
              aria-labelledby="pbsa-subscription-upsell-heading"
              className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="pbsa-subscription-upsell-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <Building2 className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  Evaluating Multiple Student Housing Erven?
                </h2>
                <span className="text-xs font-mono font-semibold text-primary-600 dark:text-primary-400">
                  From R{proPlan.monthlyPriceZar}/mo
                </span>
              </div>

              <p className="text-xs text-fg-secondary leading-relaxed">
                Unlock recurring feasibility exports, saved campus watchlists, and interactive GIS
                layer screening across Rondebosch, Observatory, Mowbray, Bellville, and Stellenbosch.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border-default bg-canvas p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-fg-primary">{proPlan.name}</span>
                    <span className="font-mono text-sm font-extrabold text-fg-primary">
                      R{proPlan.monthlyPriceZar}/mo
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">{proPlan.tagline}</p>
                  <p className="text-[11px] font-mono text-fg-secondary">
                    Up to {proPlan.maxUsers} seats · {proPlan.exportQuota} monthly exports
                  </p>
                  <Link
                    to={user ? '/app/settings?tab=billing' : '/sign-up?plan=pro'}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated hover:border-primary-500 px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    {user ? `Upgrade to ${proPlan.name}` : `Start ${proPlan.name} Plan`}
                  </Link>
                </div>

                <div className="rounded-xl border border-primary-500/40 bg-canvas p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-fg-primary">{teamPlan.name}</span>
                    <span className="font-mono text-sm font-extrabold text-fg-primary">
                      R{teamPlan.monthlyPriceZar}/mo
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">{teamPlan.tagline}</p>
                  <p className="text-[11px] font-mono text-fg-secondary">
                    Up to {teamPlan.maxUsers} seats · {teamPlan.exportQuota} monthly exports
                  </p>
                  <Link
                    to={user ? '/app/settings?tab=billing' : '/sign-up?plan=team'}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-3 py-2 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    {user ? `Upgrade to ${teamPlan.name}` : `Start ${teamPlan.name} Plan`}
                  </Link>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Mandatory Statutory, NSFAS & POPIA Disclaimers (Rendered Verbatim) */}
        <footer className="rounded-2xl border border-border-default bg-elevated p-5 space-y-3 text-xs text-fg-secondary">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{PBSA_STATUTORY_SAFE_HARBOR_NOTICE}</p>
          </div>
          <div className="flex items-start gap-2.5 pt-2 border-t border-border-default">
            <ShieldAlert className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <p>{PBSA_NSFAS_DISCLAIMER}</p>
          </div>
          <div className="flex items-start gap-2.5 pt-2 border-t border-border-default">
            <Info className="w-4 h-4 text-fg-secondary shrink-0 mt-0.5" aria-hidden="true" />
            <p>{popiaWarrantyNotice}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border-default">
            <Link
              to={mapHref}
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
            >
              Interactive GIS Map
            </Link>
            <Link
              to="/str-screener"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
            >
              STR Screener
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
            >
              Rates Calculator
            </Link>
            <Link
              to="/pricing"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
            >
              Compare Plans
            </Link>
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
            sg26={activeSg26 || undefined}
            user={user}
            initialProfile="TIER_2_FEASIBILITY"
            metadata={checkoutMetadata}
          />
        </Suspense>
      )}
    </div>
  );
};
