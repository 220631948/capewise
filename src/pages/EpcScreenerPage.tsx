/**
 * ============================================================
 * FILE: src/pages/EpcScreenerPage.tsx
 * PURPOSE:
 *   Public route (/epc-screener) mounted under AppRouteShell allowing Cape Town
 *   commercial landlords, brokers, schools, and facility managers to screen
 *   mandatory DMRE GN 700 Energy Performance Certificate (EPC) applicability,
 *   indicative SANS 1544 Climatic Zone 4 (A–G) energy band, SANS 10400-XA
 *   rooftop solar offset, and EDGE 20% readiness without signing in.
 *
 * RESPONSIBILITIES:
 *   - Render compliance-deadline hero highlighting DMRE GN 700 thresholds
 *     (>1,000 m² public/organ-of-state; >2,000 m² private A1, A2, A3, G1),
 *     SANEDI display obligations, SANS 10400-XA solar offsets, and EDGE 20%
 *   - Support live Cape Town street address autocomplete and erf lookup via
 *     GET /api/commercial/lookup/erf (with 409 suburb disambiguation) plus
 *     manual net floor area and occupancy fallback
 *   - Run deterministic screening via screenParcelEpcCompliance() without
 *     suburbBillingSeries so public guest screenings fall back to
 *     zone4_occupancy_benchmark when user kWh is absent and never redistribute
 *     CoCT ODP suburb billing telemetry
 *   - Sync non-PII screening parameters (erf, suburb, occupancy, ownership,
 *     nfa, kwh) to shareable URL query params and retain parcel identity via
 *     PublicParcelContext across /epc-screener, /rates, /hospitality-screener,
 *     and /app/map
 *   - Lazy-load CommercialSnapshotCheckoutModal preselected to
 *     EPC_COMPLIANCE_PACK (with Tier 2 Feasibility bundle upsell), reading
 *     all pricing and labels from DOSSIER_TIERS
 *   - Display EPC_ADVISORY_DISCLAIMER and getPopiaWarrantyNotice() prominently
 *
 * ARCHITECTURE ROLE:
 *   Public commercial acquisition & DMRE EPC pre-screening route
 *   ('/epc-screener') under AppRouteShell.
 *
 * KEY ELEMENTS:
 *   - EpcScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal integration
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/contexts/PublicParcelContext (useOptionalPublicParcel, resolveInitialPublicParcel)
 *   - @/components/ui/useToast
 *   - @/services/permitwise/epcComplianceScreener
 *   - @/services/commercial/commercialErfLookupClient
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/utils/epcScreenerUrl
 *   - @/utils/hospitalityScreenerUrl (buildHospitalityScreenerPath)
 *   - @/utils/ratesCalculatorUrl (buildMapParcelPath, buildRatesCalculatorPath)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (erf, suburb, occupancy, ownership, nfa, kwh),
 *          PublicParcelContext state, and live erf lookup response
 *   Output: Deterministic DMRE EPC threshold determination, indicative SANS 1544
 *           Zone 4 band, SANS 10400-XA solar offset, EDGE 20% readiness,
 *           shareable URL, and lazy EPC_COMPLIANCE_PACK / TIER_2_FEASIBILITY checkout
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for public /epc-screener funnel and
 *     EPC_COMPLIANCE_PACK paid compliance pack SKU.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier prices; read all tier labels/prices from DOSSIER_TIERS.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to protect public bundle size.
 *   - Never pass CoCT ODP suburb billing telemetry into public guest screenings.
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
  FileCheck2,
  Info,
  Leaf,
  Link2,
  Link as LinkIcon,
  Loader2,
  MapPin,
  Search,
  Shield,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { useToast } from '@/components/ui/useToast';
import {
  EPC_ADVISORY_DISCLAIMER,
  EPC_OCCUPANCY_CLASSES,
  EPC_THRESHOLDS_M2,
  SANS_1544_BAND_SCALE,
  screenParcelEpcCompliance,
  type EpcEnergyBand,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from '@/services/permitwise/epcComplianceScreener';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import { CoctAddressAutocompleteInput } from '@/components/commercial/CoctAddressAutocompleteInput';
import { lookupCommercialErf } from '@/services/commercial/commercialErfLookupClient';
import {
  buildEpcScreenerPath,
  buildEpcScreenerSearchParams,
  parseEpcOccupancy,
  parseEpcOwnership,
  parseEpcPositiveNumber,
} from '@/utils/epcScreenerUrl';
import { buildHospitalityScreenerPath } from '@/utils/hospitalityScreenerUrl';
import { buildMapParcelPath, buildRatesCalculatorPath } from '@/utils/ratesCalculatorUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const DEFAULT_OCCUPANCY: EpcOccupancyClass = 'G1';
const DEFAULT_OWNERSHIP: EpcOwnershipType = 'private';
const DEFAULT_NFA_M2 = 2500;
const OCCUPANCY_OPTIONS: readonly EpcOccupancyClass[] = ['G1', 'A1', 'A2', 'A3'];
const NFA_QUICK_STEPS = [1200, 2500, 5000, 10000] as const;

interface ResolvedEpcParcel {
  erfNumber: string;
  suburb: string;
  sg26: string | null;
  zoning: string | null;
  extentM2: number | null;
  address: string;
}

function getBandStyle(band: EpcEnergyBand): string {
  switch (band) {
    case 'A':
    case 'B':
    case 'C':
      return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'D':
      return 'bg-state-info-bg text-state-info border-state-info-border';
    case 'E':
      return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    case 'F':
    case 'G':
    default:
      return 'bg-state-error-bg text-state-error border-state-error-border';
  }
}

export const EpcScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town DMRE EPC & SANS 10400-XA Compliance Screener — CapeWise GIS',
    description:
      'Screen Cape Town commercial offices, schools, venues, and public buildings for mandatory DMRE GN 700 EPC display rules, SANS 1544 Climatic Zone 4 energy band, solar offset, and EDGE 20% readiness.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const publicParcel = useOptionalPublicParcel();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialResolvedParcel = resolveInitialPublicParcel(
    {
      erf: searchParams.get('erf'),
      suburb: searchParams.get('suburb'),
    },
    publicParcel?.parcel
  );

  const initialOccupancy = parseEpcOccupancy(searchParams.get('occupancy')) ?? DEFAULT_OCCUPANCY;
  const initialOwnership = parseEpcOwnership(searchParams.get('ownership')) ?? DEFAULT_OWNERSHIP;
  const initialNfa = parseEpcPositiveNumber(searchParams.get('nfa'), 500_000) ?? DEFAULT_NFA_M2;
  const initialKwh = parseEpcPositiveNumber(searchParams.get('kwh'), 50_000_000);
  const initialErf = initialResolvedParcel.parcel.erf ?? '';
  const initialSuburb = initialResolvedParcel.parcel.suburb ?? '';

  const [occupancyClass, setOccupancyClass] = useState<EpcOccupancyClass>(initialOccupancy);
  const [ownershipType, setOwnershipType] = useState<EpcOwnershipType>(initialOwnership);
  const [rawNfa, setRawNfa] = useState<string>(String(initialNfa));
  const [rawKwh, setRawKwh] = useState<string>(initialKwh !== null ? String(initialKwh) : '');

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedEpcParcel | null>(() =>
    initialErf
      ? {
          erfNumber: initialErf,
          suburb: initialSuburb,
          sg26: initialResolvedParcel.parcel.sg26,
          zoning: initialResolvedParcel.parcel.zoning,
          extentM2: initialResolvedParcel.parcel.extentM2,
          address: initialSuburb ? `Erf ${initialErf}, ${initialSuburb}` : `Erf ${initialErf}`,
        }
      : null
  );
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('EPC_COMPLIANCE_PACK');
  const [lastCompletedSeal, setLastCompletedSeal] = useState<string | null>(null);

  const lookupRequestIdRef = useRef<number>(0);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const parsedNfa = parseEpcPositiveNumber(rawNfa, 500_000);
  const isNfaInvalid = rawNfa.trim() !== '' && parsedNfa === null;
  const effectiveNfaM2 = parsedNfa ?? DEFAULT_NFA_M2;

  const parsedKwh = parseEpcPositiveNumber(rawKwh, 50_000_000);
  const isKwhInvalid = rawKwh.trim() !== '' && parsedKwh === null;

  // Deterministic client-side DMRE EPC screening.
  // Deliberately omits suburbBillingSeries so public guest screenings always use
  // zone4_occupancy_benchmark when user kWh is absent and never redistribute CoCT ODP telemetry.
  const screening = useMemo(
    () =>
      screenParcelEpcCompliance({
        occupancyClass,
        ownershipType,
        netFloorAreaM2Override: effectiveNfaM2,
        parcelAreaM2: resolvedParcel?.extentM2 ?? null,
        zoningCode: resolvedParcel?.zoning ?? 'GB1',
        annualElectricityKwh: parsedKwh,
        suburbBillingSeries: null,
      }),
    [occupancyClass, ownershipType, effectiveNfaM2, resolvedParcel?.extentM2, resolvedParcel?.zoning, parsedKwh]
  );

  // Sync resolved URL parcel identity into PublicParcelContext on mount if URL explicitly carried one
  useEffect(() => {
    if (initialResolvedParcel.hasExplicitParcelIdentityInUrl && publicParcel) {
      publicParcel.setParcel({
        erf: initialResolvedParcel.parcel.erf,
        suburb: initialResolvedParcel.parcel.suburb,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced URL query synchronization (non-PII parameters only)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildEpcScreenerSearchParams({
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
        occupancy: occupancyClass,
        ownership: ownershipType,
        nfa: effectiveNfaM2,
        kwh: parsedKwh,
      });
      setSearchParams(nextParams, { replace: true });
    }, 250);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [
    activeErfNumber,
    activeSuburb,
    occupancyClass,
    ownershipType,
    effectiveNfaM2,
    parsedKwh,
    setSearchParams,
  ]);

  const handleErfLookup = useCallback(
    async (erfOverride?: string, suburbOverride?: string) => {
      const trimmedErf = (erfOverride ?? erfInput).trim();
      const trimmedSuburb = (suburbOverride ?? suburbInput).trim();
      if (!trimmedErf) {
        setErfLookupError('Enter a Cape Town erf number or select a street address to look up.');
        return;
      }

      const requestId = ++lookupRequestIdRef.current;
      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);

      try {
        const result = await lookupCommercialErf({
          erfNumber: trimmedErf,
          suburb: trimmedSuburb || undefined,
        });

        if (requestId !== lookupRequestIdRef.current) return;

        if (result.kind === 'ambiguous') {
          setAmbiguousSuburbs(result.suburbs);
          setErfLookupError(
            'Multiple suburbs match this erf number. Select the correct suburb below.'
          );
          return;
        }

        if (result.kind !== 'ok') {
          const message =
            result.kind === 'not_found' || result.kind === 'unavailable'
              ? result.errorMessage
              : null;
          setErfLookupError(
            message ||
              'Could not resolve that erf in Cape Town records. You can still screen manually below.'
          );
          return;
        }

        const p = result.parcel;
        const rawPayload = result.payload;
        const rawNestedParcel =
          rawPayload.parcel && typeof rawPayload.parcel === 'object'
            ? (rawPayload.parcel as Record<string, unknown>)
            : null;
        const rawSg26 =
          (typeof rawPayload.sg26 === 'string' && rawPayload.sg26) ||
          (typeof rawPayload.sg26Code === 'string' && rawPayload.sg26Code) ||
          (typeof rawNestedParcel?.sg26 === 'string' && rawNestedParcel.sg26) ||
          (typeof rawNestedParcel?.sg26Code === 'string' && rawNestedParcel.sg26Code) ||
          null;
        const resolvedErf = p.erfNumber || trimmedErf;
        const resolvedSuburb = p.suburb || trimmedSuburb;
        const nextParcel: ResolvedEpcParcel = {
          erfNumber: resolvedErf,
          suburb: resolvedSuburb,
          sg26: rawSg26,
          zoning: p.zoning || null,
          extentM2: typeof p.extentM2 === 'number' && p.extentM2 > 0 ? Math.round(p.extentM2) : null,
          address: p.address || (resolvedSuburb ? `Erf ${resolvedErf}, ${resolvedSuburb}` : `Erf ${resolvedErf}`),
        };

        setResolvedParcel(nextParcel);
        setErfInput(resolvedErf);
        setSuburbInput(resolvedSuburb);
        setActiveErfNumber(resolvedErf);
        setActiveSuburb(resolvedSuburb);

        publicParcel?.setParcel({
          erf: resolvedErf,
          suburb: resolvedSuburb || null,
          sg26: nextParcel.sg26,
          zoning: nextParcel.zoning,
          extentM2: nextParcel.extentM2,
        });
      } catch {
        if (requestId !== lookupRequestIdRef.current) return;
        setErfLookupError(
          'Live erf lookup is temporarily unavailable. Enter your net floor area and occupancy class manually below.'
        );
      } finally {
        if (requestId === lookupRequestIdRef.current) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, publicParcel]
  );

  const shareablePath = useMemo(
    () =>
      buildEpcScreenerPath({
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
        occupancy: occupancyClass,
        ownership: ownershipType,
        nfa: effectiveNfaM2,
        kwh: parsedKwh,
      }),
    [activeErfNumber, activeSuburb, occupancyClass, ownershipType, effectiveNfaM2, parsedKwh]
  );

  const handleCopyShareLink = async () => {
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${shareablePath}` : shareablePath;
    try {
      await navigator.clipboard?.writeText(fullUrl);
      toast({
        title: 'Shareable EPC screening link copied',
        description: 'Recipients will see the exact same DMRE EPC scenario and building parameters.',
      });
    } catch {
      toast({
        title: 'Shareable link ready',
        description: fullUrl,
      });
    }
  };

  const openCheckout = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  };

  const epcTier = DOSSIER_TIERS.EPC_COMPLIANCE_PACK;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  const ratesHref = publicParcel
    ? publicParcel.buildRatesLink({ erf: activeErfNumber || undefined, suburb: activeSuburb || undefined })
    : buildRatesCalculatorPath({ erf: activeErfNumber || null, suburb: activeSuburb || null });

  const hospitalityHref = buildHospitalityScreenerPath({
    erf: activeErfNumber || null,
    suburb: activeSuburb || null,
    zone: resolvedParcel?.zoning || null,
  });

  const mapHref = publicParcel
    ? publicParcel.buildMapLink({ erf: activeErfNumber || undefined, suburb: activeSuburb || undefined })
    : buildMapParcelPath(activeErfNumber || null, { suburb: activeSuburb || null });

  const activeErfForCheckout = activeErfNumber || erfInput.trim();
  const activeSuburbForCheckout = activeSuburb || suburbInput.trim();

  return (
    <div className="min-h-screen bg-canvas text-fg-primary">
      {/* Compliance-Deadline Hero */}
      <header className="border-b border-border-default bg-elevated">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-state-warning-border bg-state-warning-bg px-3 py-1 text-xs font-semibold text-state-warning">
              <Leaf className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>DMRE GN 700 Mandatory EPC Display &amp; SANEDI Submission</span>
            </span>
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Link2 className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Copy Shareable Link</span>
            </button>
          </div>

          <div className="max-w-3xl space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary sm:text-3xl">
              Cape Town DMRE EPC &amp; SANS 10400-XA Compliance Screener
            </h1>
            <p className="text-sm text-fg-secondary leading-relaxed sm:text-base">
              Screen Cape Town offices, schools, entertainment venues, and organ-of-state buildings
              against South Africa&apos;s mandatory Energy Performance Certificate (EPC) display
              thresholds, estimate your indicative SANS 1544 Climatic Zone 4 energy band (A–G), and
              check SANS 10400-XA solar offset and EDGE 20% readiness in seconds.
            </p>
          </div>

          {/* Key Statutory Threshold Summary Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
              <p className="text-xs font-semibold text-fg-primary">Public / Organ of State</p>
              <p className="text-lg font-bold font-mono text-primary-600">
                &gt; {EPC_THRESHOLDS_M2.public.toLocaleString('en-ZA')} m²
              </p>
              <p className="text-xs text-fg-secondary">
                Mandatory DMRE GN 700 EPC display &amp; SANEDI registry submission
              </p>
            </div>
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
              <p className="text-xs font-semibold text-fg-primary">Private A1, A2, A3 &amp; G1</p>
              <p className="text-lg font-bold font-mono text-primary-600">
                &gt; {EPC_THRESHOLDS_M2.private.toLocaleString('en-ZA')} m²
              </p>
              <p className="text-xs text-fg-secondary">
                Offices, schools, halls, cinemas &amp; commercial assembly buildings
              </p>
            </div>
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
              <p className="text-xs font-semibold text-fg-primary">SANS 10400-XA Solar Offset</p>
              <p className="text-lg font-bold font-mono text-primary-600">Zone 4 PV</p>
              <p className="text-xs text-fg-secondary">
                Cape Town coastal irradiance model &amp; rooftop PV offset score
              </p>
            </div>
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
              <p className="text-xs font-semibold text-fg-primary">EDGE Green Finance</p>
              <p className="text-lg font-bold font-mono text-primary-600">20% Target</p>
              <p className="text-xs text-fg-secondary">
                Indicative energy-reduction readiness for green bond &amp; ESG screening
              </p>
            </div>
          </div>

          {/* Mandatory Fail-Closed Advisory Disclaimer */}
          <div
            role="note"
            aria-label="Indicative EPC advisory disclaimer"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3.5 flex items-start gap-3"
          >
            <AlertTriangle className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 text-xs leading-relaxed">
              <p className="font-semibold text-state-warning">
                Indicative Advisory Screening Only — Not a Legal SANAS-Accredited EPC
              </p>
              <p className="text-fg-primary">{EPC_ADVISORY_DISCLAIMER}</p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Lookup & Building Inputs */}
          <div className="lg:col-span-5 space-y-6">
            {/* Step 1: Optional Live Cape Town Erf Lookup */}
            <section
              aria-labelledby="epc-lookup-heading"
              className="rounded-xl border border-border-default bg-elevated p-5 shadow-elevation-1 space-y-4"
            >
              <div className="space-y-1">
                <h2
                  id="epc-lookup-heading"
                  className="text-base font-semibold text-fg-primary flex items-center gap-2"
                >
                  <MapPin className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                  <span>1. Look Up Cape Town Parcel (Optional)</span>
                </h2>
                <p className="text-xs text-fg-secondary">
                  Search by street address or erf number to prefill parcel context, or skip straight
                  to manual building inputs below.
                </p>
              </div>

              <CoctAddressAutocompleteInput
                id="epc-screener-address"
                label="Search Cape Town street address"
                onSelectMatch={({ erfNumber, suburb }) => {
                  setErfInput(erfNumber);
                  setSuburbInput(suburb);
                  void handleErfLookup(erfNumber, suburb);
                }}
              />

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleErfLookup();
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="epc-erf-input"
                      className="block text-xs font-medium text-fg-primary"
                    >
                      Erf Number
                    </label>
                    <input
                      id="epc-erf-input"
                      type="text"
                      value={erfInput}
                      onChange={(e) => setErfInput(e.target.value)}
                      placeholder="e.g. 104958"
                      className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="epc-suburb-input"
                      className="block text-xs font-medium text-fg-primary"
                    >
                      Suburb (optional)
                    </label>
                    <input
                      id="epc-suburb-input"
                      type="text"
                      value={suburbInput}
                      onChange={(e) => setSuburbInput(e.target.value)}
                      placeholder="e.g. Claremont"
                      className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLookingUpErf}
                  className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-md border border-border-control bg-muted px-4 py-2 text-sm font-semibold text-fg-primary hover:bg-canvas disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {isLookingUpErf ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-4 w-4 text-primary-600" aria-hidden="true" />
                  )}
                  <span>{isLookingUpErf ? 'Looking up parcel…' : 'Look Up Erf'}</span>
                </button>
              </form>

              {erfLookupError && (
                <div
                  role="alert"
                  className="rounded-md border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{erfLookupError}</span>
                </div>
              )}

              {ambiguousSuburbs.length > 0 && (
                <div className="space-y-2 rounded-lg border border-state-warning-border bg-state-warning-bg p-3">
                  <p className="text-xs font-semibold text-state-warning">
                    Select suburb for Erf {erfInput}:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ambiguousSuburbs.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => {
                          setSuburbInput(sub);
                          void handleErfLookup(erfInput, sub);
                        }}
                        className="min-h-[36px] rounded-md border border-border-control bg-canvas px-3 py-1 text-xs font-semibold text-fg-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {resolvedParcel && (
                <div className="rounded-lg border border-state-success-border bg-state-success-bg p-3 text-xs space-y-1">
                  <p className="font-semibold text-state-success flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Active Parcel: {resolvedParcel.address}</span>
                  </p>
                  <p className="text-fg-secondary font-mono">
                    {resolvedParcel.zoning ? `Zoning: ${resolvedParcel.zoning}` : 'Zoning: Unverified'}
                    {resolvedParcel.extentM2
                      ? ` · Extent: ${resolvedParcel.extentM2.toLocaleString('en-ZA')} m²`
                      : ''}
                  </p>
                </div>
              )}
            </section>

            {/* Step 2: Building Parameters */}
            <section
              aria-labelledby="epc-params-heading"
              className="rounded-xl border border-border-default bg-elevated p-5 shadow-elevation-1 space-y-4"
            >
              <div className="space-y-1">
                <h2
                  id="epc-params-heading"
                  className="text-base font-semibold text-fg-primary flex items-center gap-2"
                >
                  <Building2 className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                  <span>2. Building Occupancy &amp; Floor Area</span>
                </h2>
                <p className="text-xs text-fg-secondary">
                  Adjust occupancy class, ownership, net floor area, and optional annual electricity
                  usage for instant deterministic screening.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="epc-screener-occupancy"
                  className="block text-xs font-medium text-fg-primary"
                >
                  SANS 10400-A Occupancy Class
                </label>
                <select
                  id="epc-screener-occupancy"
                  value={occupancyClass}
                  onChange={(e) => setOccupancyClass(e.target.value as EpcOccupancyClass)}
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {OCCUPANCY_OPTIONS.map((code) => (
                    <option key={code} value={code}>
                      {EPC_OCCUPANCY_CLASSES[code].label}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-fg-secondary">
                  {EPC_OCCUPANCY_CLASSES[occupancyClass].description}
                </p>
              </div>

              <fieldset className="space-y-1.5">
                <legend className="text-xs font-medium text-fg-primary">
                  Building Ownership (DMRE GN 700 Threshold)
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={ownershipType === 'private'}
                    onClick={() => setOwnershipType('private')}
                    className={`min-h-[44px] rounded-md border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      ownershipType === 'private'
                        ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                        : 'border-border-control bg-canvas text-fg-primary hover:bg-muted'
                    }`}
                  >
                    Private (&gt; 2,000 m²)
                  </button>
                  <button
                    type="button"
                    aria-pressed={ownershipType === 'public'}
                    onClick={() => setOwnershipType('public')}
                    className={`min-h-[44px] rounded-md border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      ownershipType === 'public'
                        ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                        : 'border-border-control bg-canvas text-fg-primary hover:bg-muted'
                    }`}
                  >
                    Public (&gt; 1,000 m²)
                  </button>
                </div>
              </fieldset>

              <div className="space-y-1.5">
                <label
                  htmlFor="epc-screener-nfa"
                  className="block text-xs font-medium text-fg-primary"
                >
                  Net Floor Area (m²)
                </label>
                <input
                  id="epc-screener-nfa"
                  type="number"
                  min="50"
                  step="50"
                  value={rawNfa}
                  onChange={(e) => setRawNfa(e.target.value)}
                  placeholder="e.g. 2500"
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {isNfaInvalid && (
                  <p role="alert" className="text-xs text-state-error">
                    Enter a positive floor area in m² (defaulting to {DEFAULT_NFA_M2.toLocaleString('en-ZA')} m²).
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {NFA_QUICK_STEPS.map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() => setRawNfa(String(step))}
                      className="min-h-[32px] rounded-md border border-border-control bg-muted px-2.5 py-1 text-xs font-mono font-medium text-fg-primary hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {step.toLocaleString('en-ZA')} m²
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="epc-screener-kwh"
                  className="block text-xs font-medium text-fg-primary"
                >
                  Annual Electricity Consumption (kWh/yr — optional)
                </label>
                <input
                  id="epc-screener-kwh"
                  type="number"
                  min="1"
                  step="1000"
                  value={rawKwh}
                  onChange={(e) => setRawKwh(e.target.value)}
                  placeholder="Leave blank for Zone 4 occupancy benchmark"
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {isKwhInvalid ? (
                  <p role="alert" className="text-xs text-state-error">
                    Enter a positive annual electricity figure in kWh/yr.
                  </p>
                ) : (
                  <p className="text-xs text-fg-secondary">
                    When omitted, CapeWise uses the SANS 1544 Climatic Zone 4 occupancy benchmark (
                    {EPC_OCCUPANCY_CLASSES[occupancyClass].indicativeBenchmarkKwhM2Yr} kWh/m²/yr).
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Right Column: Instant Screening Results & Commercial Pack CTA */}
          <div className="lg:col-span-7 space-y-6">
            {/* Mandatory EPC Status & Indicative Band */}
            <section
              aria-labelledby="epc-results-heading"
              className="rounded-xl border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2
                    id="epc-results-heading"
                    className="text-lg font-semibold text-fg-primary flex items-center gap-2"
                  >
                    <Zap className="h-5 w-5 text-primary-600 shrink-0" aria-hidden="true" />
                    <span>Indicative DMRE EPC &amp; Zone 4 Result</span>
                  </h2>
                  <p className="text-xs text-fg-secondary mt-0.5">
                    {EPC_OCCUPANCY_CLASSES[screening.occupancyClass].label} ·{' '}
                    {screening.ownershipType === 'public'
                      ? 'Public / Organ of State'
                      : 'Private Commercial'}{' '}
                    · {screening.netFloorAreaM2.toLocaleString('en-ZA')} m² NFA
                  </p>
                </div>

                <span
                  data-testid="epc-mandatory-status"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    screening.mandatoryEpcTriggered
                      ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                      : 'bg-state-success-bg text-state-success border-state-success-border'
                  }`}
                >
                  {screening.mandatoryEpcTriggered ? (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {screening.mandatoryEpcTriggered
                      ? 'Mandatory EPC Display Triggered'
                      : 'Below Mandatory EPC Threshold'}
                  </span>
                </span>
              </div>

              <p className="text-sm text-fg-secondary leading-relaxed">
                {screening.mandatoryStatusReason}
              </p>

              {/* Key Metric Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <span className="text-xs font-medium text-fg-secondary block">
                    Indicative SANS 1544 Band
                  </span>
                  <div className="flex items-baseline gap-2">
                    <span
                      data-testid="epc-energy-band"
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border text-xl font-bold font-mono ${getBandStyle(
                        screening.indicativeBand
                      )}`}
                    >
                      {screening.indicativeBand}
                    </span>
                    <span className="text-xs font-medium text-fg-secondary">
                      Zone 4 (Cape Town)
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <span className="text-xs font-medium text-fg-secondary block">
                    Energy Intensity
                  </span>
                  <span className="text-xl font-bold font-mono text-fg-primary block">
                    {screening.energyIntensityKwhM2Yr} kWh/m²/yr
                  </span>
                  <span className="text-xs text-fg-secondary block">
                    Zone 4 ref: {screening.zone4ReferenceKwhM2Yr} kWh/m²/yr
                  </span>
                </div>

                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <span className="text-xs font-medium text-fg-secondary block">
                    Consumption Provenance
                  </span>
                  <span
                    data-testid="epc-consumption-source"
                    className="text-sm font-semibold text-fg-primary block"
                  >
                    {screening.electricitySource === 'user_entered'
                      ? 'User-Supplied Annual kWh'
                      : 'Zone 4 Occupancy Benchmark'}
                  </span>
                  <span className="text-xs font-mono text-fg-secondary block">
                    {screening.annualElectricityKwh.toLocaleString('en-ZA')} kWh/yr
                  </span>
                </div>
              </div>

              {/* A–G Visual Band Scale */}
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-fg-secondary">
                  SANS 1544 Indicative Performance Scale (A = Most Efficient, G = Least Efficient)
                </p>
                <div className="grid grid-cols-7 gap-1.5" role="list" aria-label="SANS 1544 energy bands A to G">
                  {SANS_1544_BAND_SCALE.map((item) => {
                    const isActive = item.band === screening.indicativeBand;
                    return (
                      <div
                        key={item.band}
                        role="listitem"
                        aria-current={isActive ? 'true' : undefined}
                        className={`rounded-md border px-2 py-2 text-center font-mono text-xs font-bold transition-colors ${
                          isActive
                            ? `${getBandStyle(item.band)} ring-2 ring-[var(--focus-ring)]`
                            : 'border-border-default bg-canvas text-fg-secondary'
                        }`}
                      >
                        {item.band}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* SANS 10400-XA Solar Offset & EDGE 20% Readiness */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-2 border-t border-border-default">
                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                    <Sun className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                    <span>SANS 10400-XA Solar Offset</span>
                  </div>
                  <p className="text-xl font-bold font-mono text-fg-primary">
                    {screening.solarOffset.solarOffsetPercent}%{' '}
                    <span className="text-xs font-normal text-fg-secondary">
                      (Score {screening.solarOffset.sans10400XaSolarOffsetScore}/100)
                    </span>
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Est. {screening.solarOffset.estimatedAnnualPvKwh.toLocaleString('en-ZA')} kWh/yr
                    PV across {screening.solarOffset.usableRoofAreaM2.toLocaleString('en-ZA')} m²
                    usable roof
                  </p>
                </div>

                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                    <ShieldCheck className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                    <span>EDGE 20% Energy Reduction</span>
                  </div>
                  <p
                    className={`text-xl font-bold font-mono ${
                      screening.solarOffset.edge20PercentReady
                        ? 'text-state-success'
                        : 'text-state-warning'
                    }`}
                  >
                    {screening.solarOffset.edgeEnergyReductionPercent}%
                  </p>
                  <p className="text-xs text-fg-secondary">
                    {screening.solarOffset.edge20PercentReady
                      ? 'Indicatively meets the 20% EDGE energy reduction benchmark'
                      : 'Additional HVAC, lighting, or envelope upgrades required for 20% target'}
                  </p>
                </div>
              </div>
            </section>

            {/* Paid EPC Compliance Pack CTA + Tier 2 Bundle Upsell */}
            <section
              aria-labelledby="epc-pack-cta-heading"
              className="rounded-xl border border-primary-500/40 bg-elevated p-6 shadow-elevation-1 space-y-4"
            >
              <div className="space-y-1">
                <h2
                  id="epc-pack-cta-heading"
                  className="text-lg font-semibold text-fg-primary flex items-center gap-2"
                >
                  <FileCheck2 className="h-5 w-5 text-primary-600 shrink-0" aria-hidden="true" />
                  <span>Order a Sealed EPC Certificate-Readiness Pack</span>
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  Download a cryptographically sealed A4 PDF pack with verifiable short code
                  (/verify/:sealId), DMRE GN 700 threshold determination, SANS 1544 Zone 4 band,
                  SANS 10400-XA solar offset, EDGE 20% scorecard, and statutory citations for your
                  board, landlord, or SANAS-accredited EPC assessor brief.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-primary-500/50 bg-primary-500/5 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-fg-primary">{epcTier.title}</span>
                      <span className="font-mono text-sm font-bold text-primary-600">
                        R{epcTier.priceZar}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary leading-snug">{epcTier.summary}</p>
                  </div>
                  <button
                    type="button"
                    data-testid="epc-order-pack-cta"
                    onClick={() => openCheckout('EPC_COMPLIANCE_PACK')}
                    className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-fill px-4 py-2.5 text-sm font-semibold text-fg-on-primary hover:bg-primary-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Order {epcTier.shortLabel}</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                <div className="rounded-lg border border-border-default bg-muted p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-fg-primary">{tier2.title}</span>
                      <span className="font-mono text-sm font-bold text-fg-primary">
                        R{tier2.priceZar}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary leading-snug">
                      Need full DMS 2015 zoning massing, hazard screening, and Section 42 departure
                      analysis alongside your compliance review?
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="epc-order-tier2-cta"
                    onClick={() => openCheckout('TIER_2_FEASIBILITY')}
                    className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-md border border-border-control bg-canvas px-4 py-2.5 text-sm font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <span>Order {tier2.shortLabel}</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {lastCompletedSeal && (
                <div
                  role="status"
                  className="rounded-md border border-state-success-border bg-state-success-bg p-3 text-xs text-state-success flex items-center justify-between gap-2"
                >
                  <span>
                    Sealed pack ready — Verification Code: <strong>{lastCompletedSeal}</strong>
                  </span>
                  <Link
                    to={`/verify/${encodeURIComponent(lastCompletedSeal)}`}
                    className="underline font-semibold"
                  >
                    Verify Seal
                  </Link>
                </div>
              )}

              <p className="flex items-start gap-2 text-xs text-fg-secondary leading-relaxed">
                <Shield className="h-4 w-4 shrink-0 mt-0.5 text-primary-600" aria-hidden="true" />
                <span>{getPopiaWarrantyNotice()}</span>
              </p>
            </section>

            {/* Cross-Tool Navigation (PublicParcelContext Handoff) */}
            <section
              aria-labelledby="epc-cross-tools-heading"
              className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
            >
              <h2
                id="epc-cross-tools-heading"
                className="text-sm font-semibold text-fg-primary flex items-center gap-2"
              >
                <LinkIcon className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                <span>Continue With This Parcel Across CapeWise Tools</span>
              </h2>
              <div className="flex flex-wrap gap-2">
                <Link
                  to={ratesHref}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Rates Calculator</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  to={hospitalityHref}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Hospitality Screener</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  to={mapHref}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span>Open on Interactive Map</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </section>

            {/* Verified Statutory Citations */}
            <section
              aria-labelledby="epc-citations-heading"
              className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
            >
              <h2
                id="epc-citations-heading"
                className="text-sm font-semibold text-fg-primary flex items-center gap-2"
              >
                <Info className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                <span>Statutory References</span>
              </h2>
              <ul className="space-y-2 text-xs text-fg-secondary">
                {[screening.citations.sans1544, screening.citations.sans10400Xa].map((cite) => (
                  <li
                    key={cite.key}
                    className="rounded-md border border-border-default bg-muted p-3 space-y-1"
                  >
                    <p className="font-semibold text-fg-primary">{cite.checklistLabel}</p>
                    <p>{cite.fullCitation}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </main>

      {/* Lazy-loaded Commercial Checkout Modal */}
      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={activeErfForCheckout}
            suburb={activeSuburbForCheckout}
            sg26={resolvedParcel?.sg26 ?? undefined}
            initialProfile={checkoutProfile}
            initialPrivacyMode="no_pi"
            metadata={{
              occupancyClass: screening.occupancyClass,
              ownershipType: screening.ownershipType,
              netFloorAreaM2: screening.netFloorAreaM2,
              ...(parsedKwh !== null ? { annualElectricityKwh: parsedKwh } : {}),
            }}
            onComplete={(result) => {
              setLastCompletedSeal(result.shortCode);
              setCheckoutOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
