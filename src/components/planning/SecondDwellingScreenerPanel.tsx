/**
 * ============================================================
 * FILE: src/components/planning/SecondDwellingScreenerPanel.tsx
 * PURPOSE:
 *   Interactive public City of Cape Town DMS second-dwelling, third-dwelling,
 *   and 2025 SSRU densification screener panel supporting optional SG26 guest
 *   parcel prefill, manual erf evaluation across SR1/SR2/GR2/GR3/LB2/GB1,
 *   CoCT Development Charges Policy advisory, and R450 Tier 2 PermitWise dossier conversion.
 *
 * RESPONSIBILITIES:
 *   - Evaluate SR1, SR2, GR2, GR3, LB1, LB2, and GB1 inputs via DevelopmentRightsService.evaluateDevelopmentRights
 *   - Display CoCT DMS Item 53(a) floor-space rule (up to main dwelling GFA), Item 53(b) 6.0m
 *     free-standing roof height, unconstrained SR1 coverage (Item 22), setbacks, and Item 137 / PT2 parking
 *   - Surface 2019 third-dwelling (Item 54) and 2025 Small-Scale Rental Unit (SSRU) pathways
 *   - Support optional guest parcel prefill via GET /api/permitwise/parcels/:sg26/zoning-feasibility
 *     without fabricating missing zoning codes
 *   - Explain zone eligibility for non-eligible or unzoned parcels and invite
 *     visitors to inspect on /app/map or sign in for full matrix evaluation
 *   - Surface CoCT Development Charges Policy advisory across 5 engineering sectors
 *     without exposing tariff estimates
 *   - Render an Eddy-style legal-rental-unit conversion panel referencing
 *     DOSSIER_TIERS.TIER_2_FEASIBILITY (R450) and getPopiaWarrantyNotice()
 *
 * ARCHITECTURE ROLE:
 *   Shared editorial screener UI mounted inside SecondDwellingScreenerPage (/second-dwelling).
 *
 * KEY ELEMENTS:
 *   - SecondDwellingScreenerPanel (exported React.FC)
 *   - SecondDwellingStateSnapshot (interface)
 *   - COCT_DC_ENGINEERING_SECTORS (exported constant)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/services/planning/DevelopmentRightsService
 *   - @/services/permitwise/sg26 (isValidSg26)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice, SAMPLE_SEA_POINT_PDF_HREF)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy-loaded)
 *   - @/utils/secondDwellingScreenerUrl
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *
 * DATA FLOW:
 *   Input: initial query params (zone, area, gfa, parking, sg26, erf, suburb) + onStateChange callback
 *   Output: Instant CoCT DMS evaluation, guest parcel preview, shareable URL sync, and Tier 2 checkout modal
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /second-dwelling screener launch.
 *   - 2026-12-29: Replaced fabricated MPBL §35 / 120m² / 8.0m / MPBL Item 139 rules with canonical CoCT DMS model.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 out of this component (reserved for .public-editorial pages).
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve standalone chunk boundaries.
 *   - Keep advisory/indicative disclaimers and WD_STAT_01_NO_PI_CLEARED-compliant POPIA notice visible.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Car,
  CheckCircle2,
  Copy,
  FileDown,
  Home,
  Info,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  RefreshCw,
  Ruler,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { isValidSg26 } from '@/services/permitwise/sg26';
import type { DmsUseEntry } from '@/services/permitwise/dms2015RulesMatrix';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { resolveApiUrl } from '@/utils/apiConfig';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  buildSecondDwellingPath,
  isSecondDwellingEligibleZone,
  type ScreenerParkingZone,
} from '@/utils/secondDwellingScreenerUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface SecondDwellingStateSnapshot {
  zone: string;
  area: number;
  gfa: number | null;
  parking: ScreenerParkingZone;
  sg26?: string;
  erf?: string;
  suburb?: string;
}

export interface SecondDwellingScreenerPanelProps {
  initialZone?: string;
  initialErfAreaSqm?: number;
  initialExistingGfaSqm?: number;
  initialParkingZone?: ScreenerParkingZone;
  initialSg26?: string;
  initialErf?: string;
  initialSuburb?: string;
  onStateChange?: (state: SecondDwellingStateSnapshot) => void;
}

interface GuestFeasibilityPreview {
  sg26: string;
  zoningCode: string;
  zoningName: string;
  erfNumber?: number;
  allotmentArea?: string;
  erfAreaSqm?: number;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  requiresAuthForFullMatrix: boolean;
  signUpCtaMessage?: string;
  statutoryNotice?: string;
}

export const COCT_DC_ENGINEERING_SECTORS = [
  {
    code: 'BULK_POTABLE_WATER',
    label: 'Bulk potable water',
    detail: 'Municipal water reticulation and bulk supply capacity',
  },
  {
    code: 'SEWERAGE_CONVEYANCE_AND_TREATMENT',
    label: 'Sewerage conveyance & treatment',
    detail: 'Wastewater pipeline conveyance and treatment works load',
  },
  {
    code: 'ROADS_TRANSPORT_INFRASTRUCTURE',
    label: 'Roads & transport infrastructure',
    detail: 'Local street network and public transport trip generation',
  },
  {
    code: 'STORMWATER_MANAGEMENT',
    label: 'Stormwater management',
    detail: 'Impervious surface runoff and municipal drainage upgrades',
  },
  {
    code: 'ELECTRICAL_GRID_CAPACITY',
    label: 'Electrical grid capacity',
    detail: 'Low-voltage municipal electricity distribution connection',
  },
] as const;

const MANUAL_ZONE_OPTIONS = [
  { value: 'SR1', label: 'SR1 — Single Residential 1 (Conventional Housing)' },
  { value: 'SR2', label: 'SR2 — Single Residential 2 (Incremental Housing)' },
  { value: 'GR2', label: 'GR2 — General Residential 2 (Flats & Group Housing)' },
  { value: 'GR3', label: 'GR3 — General Residential 3 (Medium Density Flats)' },
  { value: 'LB2', label: 'LB2 — Local Business 2 (Local Neighbourhood Business)' },
  { value: 'GB1', label: 'GB1 — General Business 1 (Local Commercial)' },
  { value: 'GI1', label: 'GI1 — General Industrial 1 (Ineligible check)' },
] as const;

const PARKING_ZONE_OPTIONS: ReadonlyArray<{
  value: ScreenerParkingZone;
  label: string;
  summary: string;
}> = [
  { value: 'Standard', label: 'Standard Area', summary: '1 additional bay for 2nd dwelling' },
  { value: 'PT1', label: 'PT1 Transit Area', summary: '1 additional bay (0.5 rounded up)' },
  { value: 'PT2', label: 'PT2 High-Access Transit', summary: '0 bays required (PT2 relief)' },
];

const DEFAULT_ZONE = 'SR1';
const DEFAULT_ERF_AREA_SQM = 500;
const DEFAULT_PARKING_ZONE: ScreenerParkingZone = 'Standard';

export const SecondDwellingScreenerPanel: React.FC<SecondDwellingScreenerPanelProps> = ({
  initialZone,
  initialErfAreaSqm,
  initialExistingGfaSqm,
  initialParkingZone,
  initialSg26,
  initialErf,
  initialSuburb,
  onStateChange,
}) => {
  const auth = useOptionalAuth();

  const [zoningCode, setZoningCode] = useState<string>(initialZone ?? DEFAULT_ZONE);
  const [erfAreaInput, setErfAreaInput] = useState<string>(
    String(initialErfAreaSqm ?? DEFAULT_ERF_AREA_SQM)
  );
  const [existingGfaInput, setExistingGfaInput] = useState<string>(
    initialExistingGfaSqm !== undefined ? String(initialExistingGfaSqm) : ''
  );
  const [parkingZone, setParkingZone] = useState<ScreenerParkingZone>(
    initialParkingZone ?? DEFAULT_PARKING_ZONE
  );

  // Optional parcel lookup state
  const [sg26Input, setSg26Input] = useState<string>(initialSg26 ?? '');
  const [activeSg26, setActiveSg26] = useState<string | undefined>(initialSg26);
  const [activeErf, setActiveErf] = useState<string | undefined>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string | undefined>(initialSuburb);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupMissingZoning, setLookupMissingZoning] = useState(false);
  const [guestPreview, setGuestPreview] = useState<GuestFeasibilityPreview | null>(null);
  const lookupCounterRef = useRef(0);

  // Shareable URL copy feedback
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  // Tier 2 R450 checkout modal
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const parsedErfArea = useMemo(() => {
    const trimmed = erfAreaInput.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }, [erfAreaInput]);

  const parsedExistingGfa = useMemo(() => {
    const trimmed = existingGfaInput.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
  }, [existingGfaInput]);

  const hasValidZone = zoningCode.trim().length > 0 && !lookupMissingZoning;
  const isEligibleSecondDwellingZone = hasValidZone && isSecondDwellingEligibleZone(zoningCode);

  const evaluation = useMemo(() => {
    if (!hasValidZone || parsedErfArea <= 0) return null;
    return DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode,
      erfAreaSqm: parsedErfArea,
      existingGfaSqm: parsedExistingGfa,
      parkingZone,
    });
  }, [hasValidZone, zoningCode, parsedErfArea, parsedExistingGfa, parkingZone]);

  // Sync state to URL via parent callback (debounced gently so typing stays snappy)
  useEffect(() => {
    if (!onStateChange) return;
    const timer = setTimeout(() => {
      onStateChange({
        zone: lookupMissingZoning ? '' : zoningCode,
        area: parsedErfArea > 0 ? parsedErfArea : DEFAULT_ERF_AREA_SQM,
        gfa: parsedExistingGfa ?? null,
        parking: parkingZone,
        sg26: activeSg26,
        erf: activeErf,
        suburb: activeSuburb,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [
    onStateChange,
    zoningCode,
    lookupMissingZoning,
    parsedErfArea,
    parsedExistingGfa,
    parkingZone,
    activeSg26,
    activeErf,
    activeSuburb,
  ]);

  const handleParcelLookup = useCallback(async (rawSg26?: string) => {
    const candidate = (rawSg26 ?? sg26Input).trim().toUpperCase();
    setLookupError(null);
    setLookupMissingZoning(false);

    if (!candidate) {
      setLookupError('Enter a 21- or 26-character SG26 parcel code to hydrate zoning and extent.');
      return;
    }

    if (!isValidSg26(candidate)) {
      setLookupError(
        'Invalid SG26 format. Cape Town SG26 codes are 21 or 26 alphanumeric characters (for example C01600070000102900000).'
      );
      return;
    }

    const requestId = ++lookupCounterRef.current;
    setIsLookingUp(true);

    try {
      const url = resolveApiUrl(
        `/api/permitwise/parcels/${encodeURIComponent(candidate)}/zoning-feasibility`
      );
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (lookupCounterRef.current !== requestId) return;

      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (response.status === 400 && payload.code === 'MISSING_PARCEL_FACTS') {
        setGuestPreview(null);
        setActiveSg26(candidate);
        setLookupMissingZoning(true);
        setZoningCode('');
        setLookupError(
          typeof payload.error === 'string'
            ? payload.error
            : 'No verified DMS zoning code is indexed for this SG26 parcel. CapeWise does not fabricate a default zoning code.'
        );
        return;
      }

      if (!response.ok || payload.success === false) {
        setGuestPreview(null);
        setLookupError(
          typeof payload.error === 'string'
            ? payload.error
            : 'Parcel lookup could not be completed right now. You can still screen manual erf dimensions below.'
        );
        return;
      }

      const baseZone = payload.baseZone as
        | { code?: string; name?: string }
        | undefined;
      const resolvedZoneCode =
        typeof baseZone?.code === 'string' && baseZone.code.trim()
          ? baseZone.code.trim().toUpperCase()
          : '';

      if (!resolvedZoneCode) {
        setGuestPreview(null);
        setLookupMissingZoning(true);
        setZoningCode('');
        setLookupError(
          'Parcel record did not include a verified zoning code. CapeWise will not assume SR1.'
        );
        return;
      }

      const resolvedArea =
        typeof payload.erfAreaSqm === 'number' &&
        Number.isFinite(payload.erfAreaSqm) &&
        payload.erfAreaSqm > 0
          ? Math.round(payload.erfAreaSqm)
          : undefined;

      const resolvedErf =
        payload.erfNumber !== undefined && payload.erfNumber !== null
          ? String(payload.erfNumber)
          : undefined;
      const resolvedSuburb =
        typeof payload.allotmentArea === 'string' && payload.allotmentArea.trim()
          ? payload.allotmentArea.trim()
          : undefined;

      setGuestPreview({
        sg26: candidate,
        zoningCode: resolvedZoneCode,
        zoningName:
          typeof baseZone?.name === 'string' ? baseZone.name : resolvedZoneCode,
        erfNumber: typeof payload.erfNumber === 'number' ? payload.erfNumber : undefined,
        allotmentArea: resolvedSuburb,
        erfAreaSqm: resolvedArea,
        primaryUses: Array.isArray(payload.primaryUses)
          ? (payload.primaryUses as DmsUseEntry[])
          : [],
        additionalUses: Array.isArray(payload.additionalUses)
          ? (payload.additionalUses as DmsUseEntry[])
          : [],
        requiresAuthForFullMatrix: payload.requiresAuthForFullMatrix !== false,
        signUpCtaMessage:
          typeof payload.signUpCtaMessage === 'string'
            ? payload.signUpCtaMessage
            : undefined,
        statutoryNotice:
          typeof payload.statutoryNotice === 'string'
            ? payload.statutoryNotice
            : undefined,
      });

      setActiveSg26(candidate);
      setActiveErf(resolvedErf);
      setActiveSuburb(resolvedSuburb);
      setZoningCode(resolvedZoneCode);
      setLookupMissingZoning(false);
      if (resolvedArea !== undefined) {
        setErfAreaInput(String(resolvedArea));
      }
    } catch {
      if (lookupCounterRef.current !== requestId) return;
      setGuestPreview(null);
      setLookupError(
        'Unable to reach the parcel zoning service. Check your connection or screen manual erf dimensions below.'
      );
    } finally {
      if (lookupCounterRef.current === requestId) {
        setIsLookingUp(false);
      }
    }
  }, [sg26Input]);

  const handleManualZoneChange = (nextZone: string) => {
    setLookupMissingZoning(false);
    setLookupError(null);
    setZoningCode(nextZone);
  };

  const handleCopyShareLink = async () => {
    const sharePath = buildSecondDwellingPath({
      zone: lookupMissingZoning ? null : zoningCode,
      area: parsedErfArea > 0 ? parsedErfArea : DEFAULT_ERF_AREA_SQM,
      gfa: parsedExistingGfa ?? null,
      parking: parkingZone,
      sg26: activeSg26 ?? null,
      erf: activeErf ?? null,
      suburb: activeSuburb ?? null,
    });
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopyStatus('copied');
      setTimeout(() => setCopyStatus('idle'), 3000);
    } catch {
      setCopyStatus('error');
      setTimeout(() => setCopyStatus('idle'), 3000);
    }
  };

  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();
  const secondDwellingGuestEntry = useMemo(() => {
    if (!guestPreview) return null;
    return (
      guestPreview.additionalUses.find(
        (u) => u.useName.trim().toLowerCase() === 'second dwelling'
      ) ??
      guestPreview.primaryUses.find(
        (u) => u.useName.trim().toLowerCase() === 'second dwelling'
      ) ??
      null
    );
  }, [guestPreview]);

  const availableZoneOptions = useMemo(() => {
    const base = [...MANUAL_ZONE_OPTIONS] as Array<{ value: string; label: string }>;
    if (zoningCode && !base.some((opt) => opt.value === zoningCode)) {
      base.unshift({
        value: zoningCode,
        label: `${zoningCode} — Hydrated parcel zoning`,
      });
    }
    return base;
  }, [zoningCode]);

  return (
    <div className="space-y-6">
      {/* 1. Optional SG26 Guest Parcel Prefill */}
      <section
        aria-labelledby="parcel-prefill-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2
              id="parcel-prefill-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <Search className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
              Optional Guest Parcel Prefill (SG26 Lookup)
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Have a Cape Town 21- or 26-character SG26 parcel code? Look it up without signing in
              to hydrate its DMS 2015 zoning, erf extent, and bounded Second dwelling preview.
            </p>
          </div>
          <Link
            to="/app/map"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Find parcel on Live Map
          </Link>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleParcelLookup();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="flex-1">
            <label htmlFor="screener-sg26-input" className="sr-only">
              SG26 Parcel Code
            </label>
            <input
              id="screener-sg26-input"
              type="text"
              value={sg26Input}
              onChange={(e) => setSg26Input(e.target.value)}
              placeholder="e.g. C01600070000102900000"
              autoComplete="off"
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
          <button
            type="submit"
            disabled={isLookingUp}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 disabled:opacity-60 px-5 py-2 text-sm font-semibold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {isLookingUp ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Looking up...
              </>
            ) : (
              <>
                <Search className="w-4 h-4" aria-hidden="true" />
                Look up parcel
              </>
            )}
          </button>
        </form>

        {lookupError && (
          <div
            role="alert"
            className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3.5 text-xs text-fg-primary flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-fg-primary">
                  {lookupMissingZoning
                    ? 'Parcel zoning code not available'
                    : 'Parcel lookup notice'}
                </p>
                <p className="text-fg-secondary leading-relaxed">{lookupError}</p>
              </div>
            </div>
            {!lookupMissingZoning && (
              <button
                type="button"
                onClick={() => void handleParcelLookup()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
        )}

        {guestPreview && (
          <div
            role="status"
            className="rounded-lg border border-primary-500/30 bg-muted/80 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-600/20 border border-primary-500/40 px-2.5 py-0.5 font-mono font-bold text-primary-400">
                  {guestPreview.zoningCode}
                </span>
                <span className="font-semibold text-fg-primary">{guestPreview.zoningName}</span>
                {guestPreview.erfNumber !== undefined && (
                  <span className="text-fg-secondary font-mono">
                    · Erf {guestPreview.erfNumber}
                  </span>
                )}
                {guestPreview.allotmentArea && (
                  <span className="text-fg-secondary">· {guestPreview.allotmentArea}</span>
                )}
              </div>
              <span className="text-xs font-mono text-fg-secondary">{guestPreview.sg26}</span>
            </div>

            {secondDwellingGuestEntry && (
              <div className="rounded-lg border border-border-default bg-elevated p-3 text-xs space-y-1">
                <div className="flex items-center gap-2 font-semibold text-state-success">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Guest Preview: {secondDwellingGuestEntry.useName} (
                    {secondDwellingGuestEntry.sectionReference})
                  </span>
                </div>
                {secondDwellingGuestEntry.description && (
                  <p className="text-fg-secondary">{secondDwellingGuestEntry.description}</p>
                )}
              </div>
            )}

            {guestPreview.requiresAuthForFullMatrix && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-fg-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                  {guestPreview.signUpCtaMessage ||
                    'Sign in to unlock full statutory additional and consent use matrix with departure delta evaluation.'}
                </span>
                <Link
                  to="/sign-in"
                  className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Sign in for full matrix
                </Link>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Manual Erf & Zoning Inputs */}
      <section
        aria-labelledby="screener-inputs-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="screener-inputs-heading" className="text-base font-bold text-fg-primary">
              Erf Dimensions &amp; Zoning Inputs
            </h2>
            <p className="text-xs text-fg-secondary mt-0.5">
              Adjust zoning, erf size, existing main dwelling floor area, and PT parking zone for
              instant indicative CoCT DMS limits.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {copyStatus === 'copied'
              ? 'Link copied'
              : copyStatus === 'error'
                ? 'Copy failed'
                : 'Copy shareable link'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="screener-zone-select"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              DMS 2015 Zoning Code
            </label>
            <select
              id="screener-zone-select"
              value={lookupMissingZoning ? '' : zoningCode}
              onChange={(e) => handleManualZoneChange(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {lookupMissingZoning && (
                <option value="">Unzoned / missing parcel zoning</option>
              )}
              {availableZoneOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="screener-area-input"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Erf Area (m²)
            </label>
            <input
              id="screener-area-input"
              type="number"
              min={50}
              max={100000}
              step={10}
              value={erfAreaInput}
              onChange={(e) => setErfAreaInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              SR1 floor-space and building-line bands follow CoCT DMS Item 22 (no statutory SR1 coverage cap).
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="screener-gfa-input"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Existing Main Dwelling GFA (m², optional)
            </label>
            <input
              id="screener-gfa-input"
              type="number"
              min={0}
              max={10000}
              step={10}
              placeholder="Enter main dwelling GFA (DMS Item 53(a))"
              value={existingGfaInput}
              onChange={(e) => setExistingGfaInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              Under CoCT DMS Item 53(a), second-dwelling floor space may not exceed the main dwelling house.
            </p>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              Public Transport Parking Zone
            </legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Parking Zone">
              {PARKING_ZONE_OPTIONS.map((opt) => {
                const selected = parkingZone === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setParkingZone(opt.value)}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      selected
                        ? 'border-primary-500 bg-primary-600/20 text-fg-primary'
                        : 'border-border-default bg-muted text-fg-secondary hover:border-border-control'
                    }`}
                  >
                    <span className="block text-xs font-bold font-mono">{opt.value}</span>
                    <span className="block text-xs text-fg-secondary truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        </div>
      </section>

      {/* 3. Screening Results (Eligible DMS Zones vs Ineligible / Unzoned) */}
      {!isEligibleSecondDwellingZone ? (
        <section
          aria-labelledby="non-sr-heading"
          role="status"
          className="rounded-xl border border-state-warning/40 bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="w-5 h-5 text-state-warning shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <h2 id="non-sr-heading" className="text-lg font-bold text-fg-primary">
                Second-Dwelling Rights Not Permitted as of Right in This Zone
              </h2>
              <p className="text-sm text-fg-secondary leading-relaxed">
                {lookupMissingZoning
                  ? 'This parcel does not have an indexed zoning code, so CapeWise will not assume SR1 or fabricate second-dwelling rights.'
                  : `The selected zoning (${zoningCode}) does not permit a second dwelling as a primary or additional use right under the City of Cape Town DMS 2015 schedule. Eligible zones include SR1, SR2, GR2, GR3, LB1, LB2, and GB1.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 px-4 py-2 text-sm font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
              Inspect parcel on Live Map
            </Link>
            <Link
              to="/sign-in"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-4 py-2 text-sm font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              Sign in for full statutory matrix
            </Link>
          </div>
        </section>
      ) : evaluation && evaluation.secondaryDwelling ? (
        <section
          aria-labelledby="screening-results-heading"
          className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 rounded-full border border-state-success/40 bg-state-success/10 px-3 py-1 text-xs font-semibold text-state-success">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Eligible under {evaluation.secondaryDwelling.policyReference}
              </div>
              <h2
                id="screening-results-heading"
                className="text-xl font-extrabold text-fg-primary pt-1"
              >
                Indicative Second-Dwelling Envelope ({evaluation.zoningCode} ·{' '}
                {evaluation.erfAreaSqm.toLocaleString('en-ZA')}m² Erf)
              </h2>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 py-1.5 text-xs font-mono text-fg-secondary">
              <Home className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
              {evaluation.secondaryDwelling.status === 'primary_right'
                ? `Primary Right (${evaluation.secondaryDwelling.policyReference})`
                : `Additional Use Right (${evaluation.secondaryDwelling.policyReference})`}
            </span>
          </div>

          {/* Core Metric Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                <Maximize2 className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                Max Second-Dwelling Floor Space
              </div>
              <p className="text-2xl font-extrabold font-mono text-fg-primary">
                {evaluation.secondaryDwelling.maxFootprintSqm !== null
                  ? `${evaluation.secondaryDwelling.maxFootprintSqm}m²`
                  : '≤ Main dwelling'}
              </p>
              <p className="text-xs text-fg-secondary">
                {evaluation.secondaryDwelling.maxFootprintSqm !== null
                  ? `Up to ${evaluation.secondaryDwelling.maxFootprintSqm}m² main dwelling GFA (DMS Item 53(a))`
                  : 'May not exceed main dwelling floor space (DMS Item 53(a))'}
              </p>
            </div>

            <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                <Building2 className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                Site Coverage
              </div>
              <p className="text-2xl font-extrabold font-mono text-fg-primary">
                {evaluation.coveragePct !== null ? `${evaluation.coveragePct}%` : 'No statutory cap'}
              </p>
              <p className="text-xs text-fg-secondary">
                {evaluation.maxCoverageSqm !== null
                  ? `Max ${evaluation.maxCoverageSqm.toLocaleString('en-ZA')}m² combined footprint`
                  : 'Unconstrained under CoCT DMS Item 22 (governed by setbacks & floor space)'}
              </p>
            </div>

            <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                <Ruler className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                Free-Standing Roof Height
              </div>
              <p className="text-2xl font-extrabold font-mono text-fg-primary">
                {evaluation.secondaryDwelling.maxHeightRoofM.toFixed(1)}m
              </p>
              <p className="text-xs text-fg-secondary">
                6.0m top of roof free-standing (DMS Item 53(b)); attached follows base zone
              </p>
            </div>

            <div className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                <Car className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
                Parking ({evaluation.parkingStandard.zone} · Item 137)
              </div>
              <p className="text-2xl font-extrabold font-mono text-fg-primary">
                {evaluation.parkingStandard.secondaryDwellingBays}{' '}
                {evaluation.parkingStandard.secondaryDwellingBays === 1 ? 'bay' : 'bays'}
              </p>
              <p className="text-xs text-fg-secondary">
                {evaluation.parkingStandard.zone === 'PT2'
                  ? 'PT2 zero-bay parking relief applies (0 total bays)'
                  : `${evaluation.parkingStandard.totalBaysRequired} total bays (${evaluation.parkingStandard.mainDwellingBays} main + ${evaluation.parkingStandard.secondaryDwellingBays} second dwelling)`}
              </p>
            </div>
          </div>

          {/* Building Line Setbacks */}
          <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Statutory Building Line Setbacks (CoCT DMS {evaluation.zoningCode === 'SR1' ? 'Item 22' : evaluation.zoningCode})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div className="flex items-center justify-between rounded-lg border border-border-default bg-elevated px-3.5 py-2.5">
                <span className="text-xs text-fg-secondary">Street boundary</span>
                <span className="font-mono font-bold text-fg-primary">
                  {evaluation.setbacks.streetSetbackM.toFixed(1)}m
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border-default bg-elevated px-3.5 py-2.5">
                <span className="text-xs text-fg-secondary">Common boundary</span>
                <span className="font-mono font-bold text-fg-primary">
                  {evaluation.setbacks.commonSetbackM.toFixed(1)}m
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border-default bg-elevated px-3.5 py-2.5">
                <span className="text-xs text-fg-secondary">Rear boundary</span>
                <span className="font-mono font-bold text-fg-primary">
                  {evaluation.setbacks.rearSetbackM.toFixed(1)}m
                </span>
              </div>
            </div>
          </div>

          {/* 2019 Third-Dwelling & 2025 SSRU Densification Pathways */}
          {(evaluation.thirdDwelling || evaluation.ssruRights) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {evaluation.thirdDwelling && (
                <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                      Third Dwelling (2019 Amendment)
                    </h3>
                    <span className="rounded-full border border-state-success/40 bg-state-success/10 px-2 py-0.5 text-[11px] font-semibold text-state-success">
                      DMS Item 54
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {evaluation.thirdDwelling.policyReference}: {evaluation.thirdDwelling.floorSpaceRule}{' '}
                    Free-standing roof height limited to {evaluation.thirdDwelling.maxHeightRoofM.toFixed(1)}m;{' '}
                    {evaluation.thirdDwelling.parkingBaysRequired === 0
                      ? '0 additional bays in PT2.'
                      : `${evaluation.thirdDwelling.parkingBaysRequired} additional parking bay required.`}
                  </p>
                </div>
              )}
              {evaluation.ssruRights && (
                <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                      Small-Scale Rental Units (2025 SSRU)
                    </h3>
                    <span className="rounded-full border border-primary-500/40 bg-primary-600/20 px-2 py-0.5 text-[11px] font-semibold text-primary-400">
                      Up to {evaluation.ssruRights.maxUnitsIndicative}–{evaluation.ssruRights.designatedAreaMaxUnits} units
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {evaluation.ssruRights.summary}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Key Statutory Conditions */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              Key CoCT DMS Conditions ({evaluation.secondaryDwelling.policyReference})
            </h3>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-fg-secondary">
              {evaluation.secondaryDwelling.conditions.map((cond) => (
                <li
                  key={cond}
                  className="flex items-start gap-2 rounded-lg border border-border-default bg-muted/40 px-3 py-2"
                >
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{cond}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : (
        <section
          role="status"
          className="rounded-xl border border-border-default bg-elevated text-fg-secondary p-5 text-sm"
        >
          Enter a positive erf area in square metres to calculate indicative CoCT DMS limits.
        </section>
      )}

      {/* 4. CoCT Development Charges Policy Advisory */}
      <section
        aria-labelledby="dc-advisory-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start gap-3">
          <Info className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 id="dc-advisory-heading" className="text-base font-bold text-fg-primary">
              CoCT Development Charges Policy Advisory
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Adding a self-contained second dwelling, third dwelling, or rental units can trigger
              municipal Development Charges (DCs) under the City of Cape Town Development Charges
              Policy (with potential exemptions for qualifying Small-Scale Rental Units / SSRU)
              across five civil engineering sectors:
            </p>
          </div>
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {COCT_DC_ENGINEERING_SECTORS.map((sector) => (
            <li
              key={sector.code}
              className="rounded-lg border border-border-default bg-muted/50 p-3 space-y-0.5"
            >
              <span className="block text-xs font-bold text-fg-primary">{sector.label}</span>
              <span className="block text-xs text-fg-secondary">{sector.detail}</span>
            </li>
          ))}
        </ul>

        <p className="text-xs text-fg-secondary leading-relaxed border-t border-border-default pt-3">
          Development Charges (DCs) are statutory engineering capital contributions levied by the
          City of Cape Town under the CoCT Development Charges Policy (implemented under MPBL
          Section 66). Actual monetary liability and SSRU exemption eligibility are determined by
          municipal civil engineering calculations during building plan approval and are not a
          CapeWise tariff estimate.
        </p>
      </section>

      {/* 5. Eddy-Style Legal Rental Unit Conversion Panel (Tier 2 R450) */}
      <section
        aria-labelledby="tier2-conversion-heading"
        className="rounded-xl border border-primary-500/40 bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/40 bg-primary-600/20 px-3 py-1 text-xs font-semibold text-primary-400">
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Before You Pay an Architect · Full Feasibility Pack
            </div>
            <h2
              id="tier2-conversion-heading"
              className="text-xl font-extrabold text-fg-primary"
            >
              {tier2.title}
            </h2>
            <p className="text-sm text-fg-secondary leading-relaxed">
              Confirm whether your rental cottage or backyard unit clears environmental overlays,
              heritage protection zones, and Section 42 departure thresholds before committing
              architectural fees. {tier2.summary}
            </p>
          </div>

          <div className="rounded-xl border border-border-default bg-muted p-4 text-left md:text-right shrink-0 space-y-1">
            <span className="block text-xs font-mono uppercase tracking-wider text-fg-secondary">
              One-time parcel pack
            </span>
            <span className="block text-3xl font-extrabold font-mono text-fg-primary">
              R{tier2.priceZar}
            </span>
            <span className="block text-xs text-fg-secondary">{tier2.statutoryBasis}</span>
          </div>
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-fg-secondary">
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Buildable floor-area envelope, setbacks, and site coverage checks</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Environmental hazard &amp; hard-blocker screening (flood, heritage, overlays)</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Section 42 permanent departure delta analysis before plan submission</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            <span>Cryptographic verification seal publicly verifiable at /verify/:sealId</span>
          </li>
        </ul>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setCheckoutOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 px-5 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Get {tier2.shortLabel} PermitWise Pack
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
          <a
            href={SAMPLE_SEA_POINT_PDF_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            View Sample PDF (Sea Point)
          </a>
        </div>

        {/* POPIA & Advisory Statutory Notice */}
        <div className="rounded-lg border border-border-default bg-muted/50 p-3.5 text-xs text-fg-secondary space-y-2">
          <p className="flex items-start gap-2">
            <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{popiaNotice}</span>
          </p>
          <p className="leading-relaxed">
            Advisory &amp; Indicative Disclaimer: Screener outputs are indicative planning guidance
            based on the City of Cape Town Development Management Scheme (DMS 2015) and do not
            replace an official municipal zoning certificate, registered town planning opinion,
            title-deed restrictive condition check, or municipal Development Charges calculation.
          </p>
        </div>
      </section>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={activeErf ?? ''}
            suburb={activeSuburb ?? ''}
            user={auth?.user ?? null}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
