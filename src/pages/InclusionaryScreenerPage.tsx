/**
 * ============================================================
 * FILE: src/pages/InclusionaryScreenerPage.tsx
 * PURPOSE:
 *   Public route (/inclusionary-housing) mounted under AppRouteShell allowing
 *   prospective Cape Town developers, town planners, and investors to screen
 *   inclusionary housing density bonuses, Social Housing Restructuring Zone
 *   (SHRZ) and UDZ corridor eligibility, PT1/PT2 parking relief, six-service
 *   MPBL Item 139 Development Charge (DC) rebates, and SARS Section
 *   13quat(3A)(a) 7-year low-cost residential tax NPV without signing in.
 *
 * RESPONSIBILITIES:
 *   - Render public inclusionary housing & SHRZ screener using semantic
 *     theme tokens from src/index.css
 *   - Provide guest Erf lookup backed by lookupCommercialErf with 409 suburb
 *     disambiguation chips and fail-closed WGS84 coordinate validation
 *   - Provide a manual modeling fallback (DMS 2015 base zone, Erf area, and
 *     indicative Cape Town SHRZ corridor preset from COCT_SHRZ_BOUNDARIES)
 *     when no live parcel is resolved, without fabricating parcel coordinates
 *   - Sync non-PII screening parameters (erf, suburb, zone, area, setAside,
 *     bonus, parking, corridor) to URL search params with a debounce timer
 *   - Reuse InclusionaryIncentiveCalculator and its Eddy-style conversion rail
 *     (Tier 2 Feasibility Dossier R450 lazy checkout modal, prepaid credit
 *     packs, and Team workspace links from planCatalog.ts)
 *   - Surface draft-policy, indicative-boundary, and POPIA warranty notices
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & feasibility screening route ('/inclusionary-housing')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - InclusionaryScreenerPage (exported React component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/ui/useToast
 *   - @/components/planning/InclusionaryIncentiveCalculator
 *   - @/services/planning/InclusionaryIncentiveService
 *   - @/services/commercial/commercialErfLookupClient (lookupCommercialErf)
 *   - @/components/commercial/DossierTierComparisonTable (getPopiaWarrantyNotice)
 *   - @/data/coctShrzBoundaries (COCT_SHRZ_BOUNDARIES, COCT_SHRZ_METADATA)
 *   - @/utils/inclusionaryScreenerUrl
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Optional URL query params, live Erf lookup response, or manual
 *          DMS 2015 + indicative SHRZ corridor modeling inputs
 *   Output: Stacked inclusionary incentive breakdown, shareable URL state,
 *           and lazy-loaded Tier 2 Feasibility Dossier checkout handoff
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for public /inclusionary-housing screener.
 *
 * AI AGENT NOTES:
 *   - Never store buyer emails or personal owner data in URL query params.
 *   - Never fabricate coordinates when a live parcel lookup omits or returns
 *     invalid coordinates; let InclusionaryIncentiveService fail closed.
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED, ANNEXURE6_FIXED_UTILITIES_VERIFIED,
 *     and WD_STAT_01_NO_PI_CLEARED respected via getPopiaWarrantyNotice().
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Info,
  Link2,
  Link as LinkIcon,
  MapPin,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useToast } from '@/components/ui/useToast';
import {
  InclusionaryIncentiveCalculator,
  type InclusionaryParcelContext,
  type InclusionaryScenarioSyncState,
} from '@/components/planning/InclusionaryIncentiveCalculator';
import {
  DEFAULT_INCLUSIONARY_ASSUMPTIONS,
  type InclusionaryParkingZone,
} from '@/services/planning/InclusionaryIncentiveService';
import { lookupCommercialErf } from '@/services/commercial/commercialErfLookupClient';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';
import { COCT_SHRZ_BOUNDARIES, COCT_SHRZ_METADATA } from '@/data/coctShrzBoundaries';
import {
  buildInclusionaryScreenerPath,
  buildInclusionaryScreenerSearchParams,
  getShrzCorridorReferenceCoord,
  INCLUSIONARY_MANUAL_ZONES,
  parseInclusionaryArea,
  parseInclusionaryBonus,
  parseInclusionaryCorridor,
  parseInclusionaryParkingZone,
  parseInclusionarySetAside,
  parseInclusionaryZone,
} from '@/utils/inclusionaryScreenerUrl';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

const DEFAULT_MANUAL_ZONE = 'GR4';
const DEFAULT_MANUAL_AREA_SQM = 1200;
const DEFAULT_CORRIDOR_ID = COCT_SHRZ_BOUNDARIES[0]?.id ?? 'shrz-cct-inner-city-woodstock';
const AREA_QUICK_STEPS = [600, 1200, 2500, 5000] as const;
const URL_SYNC_DEBOUNCE_MS = 250;

interface ResolvedInclusionaryParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
  coordinates: [number, number] | null;
}

export const InclusionaryScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Inclusionary Housing & SHRZ Screener — CapeWise GIS',
    description:
      'Screen Cape Town inclusionary housing bonus bulk, Social Housing Restructuring Zone (SHRZ) and UDZ overlap, PT1/PT2 parking savings, MPBL Item 139 DC rebates, and Section 13quat(3A)(a) tax NPV.',
  });

  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';
  const initialZone = parseInclusionaryZone(searchParams.get('zone')) ?? DEFAULT_MANUAL_ZONE;
  const initialArea = parseInclusionaryArea(searchParams.get('area')) ?? DEFAULT_MANUAL_AREA_SQM;
  const initialSetAside =
    parseInclusionarySetAside(searchParams.get('setAside')) ??
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.setAsideSharePct;
  const initialBonus =
    parseInclusionaryBonus(searchParams.get('bonus')) ??
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.bonusFloorFactorPct;
  const initialParking: InclusionaryParkingZone =
    parseInclusionaryParkingZone(searchParams.get('parking')) ??
    DEFAULT_INCLUSIONARY_ASSUMPTIONS.parkingZone;
  const initialCorridor =
    parseInclusionaryCorridor(searchParams.get('corridor')) ?? DEFAULT_CORRIDOR_ID;

  // Guest Erf lookup state
  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [activeErfNumber, setActiveErfNumber] = useState<string>(initialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedInclusionaryParcel | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const lookupRequestIdRef = useRef<number>(0);

  // Manual modeling fallback state
  const [manualZone, setManualZone] = useState<string>(initialZone);
  const [rawManualArea, setRawManualArea] = useState<string>(String(initialArea));
  const [selectedCorridorId, setSelectedCorridorId] = useState<string>(initialCorridor);

  // Calculator assumptions synced for URL sharing
  const [syncedAssumptions, setSyncedAssumptions] = useState<InclusionaryScenarioSyncState>({
    setAsideSharePct: initialSetAside,
    bonusFloorFactorPct: initialBonus,
    parkingZone: initialParking,
  });

  const handleAssumptionsChange = useCallback((next: InclusionaryScenarioSyncState) => {
    setSyncedAssumptions((prev) => {
      if (
        prev.setAsideSharePct === next.setAsideSharePct &&
        prev.bonusFloorFactorPct === next.bonusFloorFactorPct &&
        prev.parkingZone === next.parkingZone
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const parsedManualArea = useMemo(() => {
    const trimmed = rawManualArea.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? numeric : null;
  }, [rawManualArea]);

  const selectedCorridor = useMemo(
    () => COCT_SHRZ_BOUNDARIES.find((zone) => zone.id === selectedCorridorId) ?? null,
    [selectedCorridorId]
  );

  // Debounced URL query-parameter sync (strictly non-PII)
  useEffect(() => {
    const timer = setTimeout(() => {
      const nextParams = buildInclusionaryScreenerSearchParams({
        erf: activeErfNumber || null,
        suburb: activeSuburb || null,
        zone: resolvedParcel?.zoning || manualZone,
        area: resolvedParcel?.extentM2 ?? parsedManualArea,
        setAside: syncedAssumptions.setAsideSharePct,
        bonus: syncedAssumptions.bonusFloorFactorPct,
        parking: syncedAssumptions.parkingZone,
        corridor: resolvedParcel ? null : selectedCorridorId,
      });

      const currentQuery = searchParams.toString();
      const nextQuery = nextParams.toString();
      if (currentQuery !== nextQuery) {
        setSearchParams(nextParams, { replace: true });
      }
    }, URL_SYNC_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [
    activeErfNumber,
    activeSuburb,
    resolvedParcel,
    manualZone,
    parsedManualArea,
    syncedAssumptions,
    selectedCorridorId,
    searchParams,
    setSearchParams,
  ]);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up City of Cape Town parcel zoning.');
        setAmbiguousSuburbs([]);
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);

      try {
        const lookupResult = await lookupCommercialErf({
          erfNumber: erfQuery,
          suburb: suburbQuery || undefined,
          useResolvedApiUrl: true,
        });

        if (lookupRequestIdRef.current !== requestId) return;

        if (lookupResult.kind === 'fetch_unavailable') {
          setResolvedParcel(null);
          setErfLookupError(
            'Live parcel lookup is unavailable in this environment. Use the manual DMS 2015 and SHRZ corridor modeling fallback below.'
          );
          return;
        }

        if (lookupResult.kind === 'ambiguous') {
          if (lookupResult.suburbs.length > 0) {
            setAmbiguousSuburbs(lookupResult.suburbs);
          } else {
            setErfLookupError(
              'Multiple suburbs match this Erf number. Enter a suburb and try again, or use manual modeling below.'
            );
          }
          return;
        }

        if (lookupResult.kind === 'not_found') {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can model your site manually below without fabricating parcel coordinates.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or use the manual modeling fallback below.`
          );
          return;
        }

        if (lookupResult.kind === 'unavailable' || lookupResult.kind === 'network_error') {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. Use the manual DMS 2015 zone, erf area, and indicative SHRZ corridor fallback below.'
          );
          return;
        }

        const { parcel, payload } = lookupResult;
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
          erfNumber: parcel.erfNumber,
          suburb: parcel.suburb,
          zoning: parcel.zoning,
          extentM2: parcel.extentM2,
          address: parcel.address,
          coordinates: nextCoords,
        });
        setActiveErfNumber(parcel.erfNumber);
        setActiveSuburb(parcel.suburb);
        setErfInput(parcel.erfNumber);
        setSuburbInput(parcel.suburb);

        const parsedZone = parseInclusionaryZone(parcel.zoning);
        if (parsedZone) {
          setManualZone(parsedZone);
        }
        if (typeof parcel.extentM2 === 'number' && parcel.extentM2 > 0) {
          setRawManualArea(String(Math.round(parcel.extentM2)));
        }
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput]
  );

  const handleLookupFormSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void handleErfLookup();
  };

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const handleClearResolvedParcel = () => {
    setResolvedParcel(null);
    setErfLookupError(null);
    setAmbiguousSuburbs([]);
  };

  const handleCopyShareableLink = async () => {
    const sharePath = buildInclusionaryScreenerPath({
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
      zone: resolvedParcel?.zoning || manualZone,
      area: resolvedParcel?.extentM2 ?? parsedManualArea,
      setAside: syncedAssumptions.setAsideSharePct,
      bonus: syncedAssumptions.bonusFloorFactorPct,
      parking: syncedAssumptions.parkingZone,
      corridor: resolvedParcel ? null : selectedCorridorId,
    });
    const shareUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast({
          title: 'Scenario link copied',
          description: 'Copied your /inclusionary-housing scenario link to the clipboard.',
        });
        return;
      } catch {
        // Fall through to informative toast
      }
    }

    toast({
      title: 'Shareable scenario URL ready',
      description: sharePath,
    });
  };

  // Active parcel context passed to InclusionaryIncentiveCalculator.
  // Live resolved parcels NEVER receive fabricated coordinates if missing/invalid.
  const activeParcelContext: InclusionaryParcelContext = useMemo(() => {
    if (resolvedParcel) {
      return {
        erfNumber: resolvedParcel.erfNumber,
        suburb: resolvedParcel.suburb,
        allotmentArea: resolvedParcel.suburb,
        zoning: resolvedParcel.zoning,
        areaSqm: resolvedParcel.extentM2,
        coordinates: resolvedParcel.coordinates,
      };
    }

    const corridorCoord = getShrzCorridorReferenceCoord(selectedCorridorId);
    return {
      erfNumber: activeErfNumber || null,
      suburb: activeSuburb || selectedCorridor?.name || 'Cape Town (Manual Scenario)',
      allotmentArea: activeSuburb || null,
      zoning: manualZone,
      areaSqm: parsedManualArea,
      coordinates: corridorCoord,
    };
  }, [
    resolvedParcel,
    selectedCorridorId,
    selectedCorridor,
    activeErfNumber,
    activeSuburb,
    manualZone,
    parsedManualArea,
  ]);

  const initialAssumptions = useMemo(
    () => ({
      setAsideSharePct: initialSetAside,
      bonusFloorFactorPct: initialBonus,
      parkingZone: initialParking,
    }),
    [initialSetAside, initialBonus, initialParking]
  );

  const popiaNotice = getPopiaWarrantyNotice();

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      {/* Breadcrumb */}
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
        <span className="text-fg-secondary">Inclusionary Housing &amp; SHRZ Screener</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Page Header */}
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-3 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
              <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              Free Public Feasibility Screener · CoCT DMS 2015 &amp; SHRZ
            </div>
            <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
              Cape Town Inclusionary Housing &amp; SHRZ Screener
            </h1>
            <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
              Check indicative Social Housing Restructuring Zone (SHRZ) and UDZ corridor overlap,
              model draft inclusionary bonus bulk, PT1/PT2 parking relief, six-service MPBL Item 139
              Development Charge rebates, and SARS Section 13quat(3A)(a) 7-year low-cost residential
              tax NPV — no sign-in required.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              void handleCopyShareableLink();
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link2 className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            Copy Shareable Link
          </button>
        </header>

        {/* Guest Erf Lookup & Manual Modeling Fallback Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Guest Erf Lookup Card */}
          <section
            aria-labelledby="inclusionary-erf-lookup-heading"
            className="lg:col-span-6 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2
                id="inclusionary-erf-lookup-heading"
                className="text-base font-bold text-fg-primary flex items-center gap-2"
              >
                <Search className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                Live Cape Town Erf Lookup
              </h2>
              <p className="text-xs text-fg-secondary">
                Look up City of Cape Town base zoning, cadastral extent, and WGS84 coordinates for
                live SHRZ and UDZ spatial screening.
              </p>
            </div>

            <form onSubmit={handleLookupFormSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="inclusionary-erf-input"
                    className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                  >
                    Erf Number
                  </label>
                  <input
                    id="inclusionary-erf-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="e.g. 1234"
                    value={erfInput}
                    onChange={(e) => setErfInput(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="inclusionary-suburb-input"
                    className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                  >
                    Suburb / Allotment (Optional)
                  </label>
                  <input
                    id="inclusionary-suburb-input"
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. Woodstock"
                    value={suburbInput}
                    onChange={(e) => setSuburbInput(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={isLookingUpErf}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover disabled:opacity-60 px-5 py-2.5 text-sm font-bold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {isLookingUpErf ? 'Looking up Erf...' : 'Screen Erf'}
                </button>
                {resolvedParcel && (
                  <button
                    type="button"
                    onClick={handleClearResolvedParcel}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-control bg-canvas px-4 py-2 text-xs font-semibold text-fg-secondary hover:text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Switch to Manual Modeling
                  </button>
                )}
              </div>
            </form>

            {/* 409 Ambiguous Suburb Disambiguation */}
            {ambiguousSuburbs.length > 0 && (
              <div
                role="region"
                aria-label="Suburb disambiguation"
                className="rounded-xl border border-state-warning-border bg-state-warning-bg p-4 space-y-2.5"
              >
                <p className="text-xs font-semibold text-fg-primary">
                  Multiple suburbs match Erf {erfInput.trim()}. Select a suburb to continue:
                </p>
                <div className="flex flex-wrap gap-2">
                  {ambiguousSuburbs.map((suburbOption) => (
                    <button
                      key={suburbOption}
                      type="button"
                      onClick={() => handleSelectAmbiguousSuburb(suburbOption)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <MapPin className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                      {suburbOption}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Lookup Error / Fallback Guidance */}
            {erfLookupError && (
              <div
                role="alert"
                className="rounded-xl border border-state-warning-border bg-state-warning-bg p-3.5 text-xs text-fg-primary flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p>{erfLookupError}</p>
              </div>
            )}

            {/* Resolved Parcel Summary */}
            {resolvedParcel && (
              <div className="rounded-xl border border-state-success-border bg-state-success-bg p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-fg-primary">
                  <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
                  Resolved Live Parcel: Erf {resolvedParcel.erfNumber}
                  {resolvedParcel.suburb ? `, ${resolvedParcel.suburb}` : ''}
                </div>
                <p className="text-xs text-fg-secondary">
                  Zoning: <strong className="text-fg-primary">{resolvedParcel.zoning || 'Missing'}</strong>
                  {' • '}
                  Extent:{' '}
                  <strong className="text-fg-primary">
                    {typeof resolvedParcel.extentM2 === 'number'
                      ? `${Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²`
                      : 'Unavailable'}
                  </strong>
                  {resolvedParcel.address ? ` • ${resolvedParcel.address}` : ''}
                </p>
                {!resolvedParcel.coordinates && (
                  <p className="text-xs text-state-warning font-medium">
                    Parcel coordinates were omitted or invalid in the cadastre response. CapeWise
                    does not fabricate parcel coordinates; switch to Manual Modeling to evaluate an
                    indicative SHRZ corridor preset.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Manual Modeling Fallback Card */}
          <section
            aria-labelledby="inclusionary-manual-modeling-heading"
            className="lg:col-span-6 rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h2
                  id="inclusionary-manual-modeling-heading"
                  className="text-base font-bold text-fg-primary flex items-center gap-2"
                >
                  <SlidersHorizontal
                    className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0"
                    aria-hidden="true"
                  />
                  Manual Modeling Fallback
                </h2>
                <p className="text-xs text-fg-secondary">
                  {resolvedParcel
                    ? 'Currently screening the live resolved parcel. Clear the resolved parcel to model hypothetical parameters.'
                    : 'Model a Cape Town site using DMS 2015 zoning, Erf area, and an indicative SHRZ corridor preset.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* DMS 2015 Base Zone */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-manual-zone-select"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  DMS 2015 Base Zone
                </label>
                <select
                  id="inclusionary-manual-zone-select"
                  value={manualZone}
                  disabled={Boolean(resolvedParcel)}
                  onChange={(e) => setManualZone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2.5 text-sm text-fg-primary disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {INCLUSIONARY_MANUAL_ZONES.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Erf Area (m²) */}
              <div className="space-y-1.5">
                <label
                  htmlFor="inclusionary-manual-area-input"
                  className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
                  Erf Area (m²)
                </label>
                <input
                  id="inclusionary-manual-area-input"
                  type="number"
                  min={0}
                  max={500000}
                  step={50}
                  disabled={Boolean(resolvedParcel)}
                  value={rawManualArea}
                  onChange={(e) => setRawManualArea(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 py-2.5 text-sm font-mono text-fg-primary disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {/* Area quick steps */}
            {!resolvedParcel && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-fg-secondary">Quick extent:</span>
                {AREA_QUICK_STEPS.map((stepArea) => (
                  <button
                    key={stepArea}
                    type="button"
                    onClick={() => setRawManualArea(String(stepArea))}
                    className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      parsedManualArea === stepArea
                        ? 'border-primary-500 bg-primary-600/15 text-primary-700 dark:text-primary-300'
                        : 'border-border-control bg-canvas text-fg-secondary hover:bg-muted'
                    }`}
                  >
                    {stepArea.toLocaleString('en-ZA')} m²
                  </button>
                ))}
              </div>
            )}

            {/* Indicative Cape Town SHRZ Corridor Preset */}
            <div className="space-y-1.5">
              <label
                htmlFor="inclusionary-shrz-corridor-select"
                className="block text-xs font-semibold text-fg-secondary uppercase tracking-wider"
              >
                Indicative SHRZ Corridor Preset
              </label>
              <select
                id="inclusionary-shrz-corridor-select"
                value={selectedCorridorId}
                disabled={Boolean(resolvedParcel)}
                onChange={(e) => setSelectedCorridorId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3 py-2.5 text-sm text-fg-primary disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {COCT_SHRZ_BOUNDARIES.map((corridor) => (
                  <option key={corridor.id} value={corridor.id}>
                    {corridor.name}
                  </option>
                ))}
                <option value="none">No corridor preset (require live parcel coordinates)</option>
              </select>
              {selectedCorridor && !resolvedParcel && (
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {selectedCorridor.description} ({selectedCorridor.subcouncils.join(', ')}). Uses
                  an indicative corridor reference point — not a surveyed parcel centroid.
                </p>
              )}
            </div>
          </section>
        </div>

        {/* Main Deterministic Incentive Calculator + Conversion Rail */}
        <div className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 shadow-sm">
          <InclusionaryIncentiveCalculator
            parcel={activeParcelContext}
            initialAssumptions={initialAssumptions}
            onAssumptionsChange={handleAssumptionsChange}
            sourceRoute="/inclusionary-housing"
            checkoutSuburb={resolvedParcel?.suburb ?? activeSuburb}
          />
        </div>

        {/* Public Advisory & Sibling Screener Footer */}
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary space-y-3">
          <div className="flex items-center gap-2 text-fg-primary font-semibold">
            <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            Indicative Advisory &amp; Governance Notice
          </div>
          <p>{COCT_SHRZ_METADATA.disclaimer}</p>
          <p>{popiaNotice}</p>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-default">
            <span>
              Statutory references: City of Cape Town DMS 2015, MPBL Item 139, Social Housing Act
              No. 16 of 2008, and Income Tax Act No. 58 of 1962 Section 13quat(3A)(a).
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to="/hospitality-screener"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Hospitality Screener
              </Link>
              <Link
                to="/str-screener"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                STR Screener
              </Link>
              <Link
                to="/second-dwelling"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Second-Dwelling Screener
              </Link>
              <Link
                to="/rates"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Rates Calculator
              </Link>
              <Link
                to="/sources"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Data Catalog
              </Link>
              <Link
                to="/terms"
                className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:underline underline-offset-4"
              >
                Terms of Use
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default InclusionaryScreenerPage;
