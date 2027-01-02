/**
 * ============================================================
 * FILE: src/pages/AdaptiveReuseScreenerPage.tsx
 * PURPOSE:
 *   Public route (/adaptive-reuse) mounted under AppRouteShell allowing
 *   unauthenticated commercial landlords, developers, and architects to
 *   screen Cape Town office-to-residential adaptive reuse feasibility
 *   (GB1-GB7 and MU1-MU3 DMS 2015 rights, floor-plate daylighting, PT1/PT2
 *   parking bay deltas, surrendered-office MPBL Item 139 Development Charge
 *   credits, and SARS Section 13quat UDZ refurbishment vs. new-erection NPV
 *   tax shields) without signing in.
 *
 * RESPONSIBILITIES:
 *   - Render guest-compatible adaptive reuse screener using semantic theme
 *     tokens from src/index.css and 44px minimum interactive touch targets
 *   - Mount PublicParcelLookupCard for Cape Town street address, Erf + suburb,
 *     and SG26 parcel lookup, syncing non-PII parcel identity with
 *     PublicParcelContext (URL-over-storage precedence)
 *   - Parse and sync non-PII query parameters (zone, gla, retGla, units,
 *     depth, parking, dcCredit, capex, udzMode, erf, suburb, sg26) via
 *     src/utils/adaptiveReuseScreenerUrl.ts
 *   - Never fabricate a default zoning code or WGS84 coordinates when parcel
 *     lookup or URL parameters omit them (strict fail-closed underwriting)
 *   - Mount AdaptiveReuseWorkbench with hero savings strip, shareable URL
 *     copy, Tier 2 Feasibility Dossier checkout modal, and Team / credit pack
 *     upsell rail
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED and WD_STAT_01_NO_PI_CLEARED
 *     advisory disclaimers prominently visible
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition & feasibility screening route ('/adaptive-reuse')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - AdaptiveReuseScreenerPage (exported React component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/PublicParcelContext (resolveInitialPublicParcel, useOptionalPublicParcel)
 *   - @/components/commercial/PublicParcelLookupCard
 *   - @/components/planning/AdaptiveReuseWorkbench
 *   - @/services/planning/AdaptiveReuseFeasibilityService (CONVERSION_CORRIDOR_ZONES)
 *   - @/utils/adaptiveReuseScreenerUrl
 *
 * DATA FLOW:
 *   Input: Optional non-PII URL query parameters, PublicParcelContext, or
 *          live PublicParcelLookupCard resolution
 *   Output: Deterministic adaptive reuse screening, synced shareable URL,
 *           Tier 2 Feasibility Dossier checkout handoff, and Team upsell links
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for public /adaptive-reuse acquisition funnel.
 *
 * AI AGENT NOTES:
 *   - POPIA guardrail: never store or serialize buyer email or owner identity
 *     in URL query params or PublicParcelContext.
 *   - Strict fail-closed: never default missing zoning to GB7/MU2 or invent
 *     WGS84 coordinates.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Building2, Compass, MapPin, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import {
  PublicParcelLookupCard,
  type ResolvedPublicParcel,
} from '@/components/commercial/PublicParcelLookupCard';
import {
  AdaptiveReuseWorkbench,
  type AdaptiveReuseAssumptionsSnapshot,
} from '@/components/planning/AdaptiveReuseWorkbench';
import { CONVERSION_CORRIDOR_ZONES } from '@/services/planning/AdaptiveReuseFeasibilityService';
import {
  buildAdaptiveReuseSearchParams,
  parseAdaptiveReuseSearchParams,
} from '@/utils/adaptiveReuseScreenerUrl';
import type { ParcelRecord } from '@/types/domain';

const URL_SYNC_DEBOUNCE_MS = 250;

export const AdaptiveReuseScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Adaptive Reuse & Office Conversion Screener — CapeWise GIS',
    description:
      'Screen Cape Town GB1-GB7 and MU1-MU3 office-to-residential conversions for as-of-right flats, surrendered-office Development Charge credits, PT1/PT2 parking deltas, and SARS Section 13quat UDZ tax shields.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const publicParcel = useOptionalPublicParcel();

  const initialQueryRef = useRef<ReturnType<typeof parseAdaptiveReuseSearchParams> | null>(null);
  if (initialQueryRef.current === null) {
    initialQueryRef.current = parseAdaptiveReuseSearchParams(searchParams);
  }
  const initialQuery = initialQueryRef.current;

  const initialResolutionRef = useRef<ReturnType<typeof resolveInitialPublicParcel> | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveInitialPublicParcel(
      {
        erf: initialQuery.erf ?? null,
        suburb: initialQuery.suburb ?? null,
        sg26: initialQuery.sg26 ?? null,
        zoning: initialQuery.zone ?? null,
      },
      publicParcel?.parcel,
    );
  }
  const initialResolved = initialResolutionRef.current;

  const [activeErf, setActiveErf] = useState<string>(initialResolved.parcel.erf ?? '');
  const [activeSuburb, setActiveSuburb] = useState<string>(initialResolved.parcel.suburb ?? '');
  const [activeSg26, setActiveSg26] = useState<string>(initialResolved.parcel.sg26 ?? '');
  const [activeZoning, setActiveZoning] = useState<string | null>(
    initialResolved.parcel.zoning ?? null,
  );
  const [activeExtentM2, setActiveExtentM2] = useState<number | null>(
    initialResolved.parcel.extentM2 ?? null,
  );

  const [assumptions, setAssumptions] = useState<AdaptiveReuseAssumptionsSnapshot>({
    baselineOfficeGlaM2: initialQuery.gla ?? 5000,
    proposedCommercialGlaM2: initialQuery.retGla ?? 0,
    proposedResidentialUnits: initialQuery.units ?? 60,
    floorPlateDepthMeters: initialQuery.depth ?? 13.5,
    parkingZone: initialQuery.parking ?? 'PT1',
    enableConversionCredit: initialQuery.dcCredit ?? true,
    refurbishmentCapexZar: initialQuery.capex ?? 60_000_000,
    udzPurchaseMode: initialQuery.udzMode ?? 'direct_cost',
  });

  // Sync URL-provided parcel identity into PublicParcelContext once on mount
  const hasSyncedInitialUrlRef = useRef(false);
  useEffect(() => {
    if (hasSyncedInitialUrlRef.current || !publicParcel) return;
    hasSyncedInitialUrlRef.current = true;
    if (initialResolved.hasExplicitParcelIdentityInUrl) {
      publicParcel.replaceParcel(initialResolved.parcel);
    } else if (initialResolved.usedUrlOverride) {
      publicParcel.setParcel({
        zoning: initialResolved.parcel.zoning,
      });
    }
  }, [publicParcel, initialResolved]);

  const handleParcelResolved = useCallback((parcel: ResolvedPublicParcel) => {
    setActiveErf(parcel.erfNumber);
    setActiveSuburb(parcel.suburb);
    setActiveSg26(parcel.sg26Code ?? '');
    setActiveZoning(parcel.zoning || null);
    setActiveExtentM2(parcel.extentM2);
  }, []);

  const handleMissingZoning = useCallback(
    (notice: { sg26: string | null; erfNumber: string | null; suburb: string | null }) => {
      if (notice.erfNumber !== null) setActiveErf(notice.erfNumber);
      if (notice.suburb !== null) setActiveSuburb(notice.suburb);
      if (notice.sg26 !== null) setActiveSg26(notice.sg26);
      setActiveZoning(null);
    },
    [],
  );

  const handleParcelCleared = useCallback(() => {
    setActiveErf('');
    setActiveSuburb('');
    setActiveSg26('');
    setActiveZoning(null);
    setActiveExtentM2(null);
  }, []);

  const handleAssumptionsChange = useCallback((next: AdaptiveReuseAssumptionsSnapshot) => {
    setAssumptions((prev) => {
      if (
        prev.baselineOfficeGlaM2 === next.baselineOfficeGlaM2 &&
        prev.proposedCommercialGlaM2 === next.proposedCommercialGlaM2 &&
        prev.proposedResidentialUnits === next.proposedResidentialUnits &&
        prev.floorPlateDepthMeters === next.floorPlateDepthMeters &&
        prev.parkingZone === next.parkingZone &&
        prev.enableConversionCredit === next.enableConversionCredit &&
        prev.refurbishmentCapexZar === next.refurbishmentCapexZar &&
        prev.udzPurchaseMode === next.udzPurchaseMode
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  // Debounced non-PII URL parameter synchronization
  useEffect(() => {
    const timer = setTimeout(() => {
      const nextParams = buildAdaptiveReuseSearchParams({
        zone: activeZoning,
        gla: assumptions.baselineOfficeGlaM2,
        retGla: assumptions.proposedCommercialGlaM2,
        units: assumptions.proposedResidentialUnits,
        depth: assumptions.floorPlateDepthMeters,
        parking: assumptions.parkingZone,
        dcCredit: assumptions.enableConversionCredit,
        capex: assumptions.refurbishmentCapexZar,
        udzMode: assumptions.udzPurchaseMode,
        erf: activeErf || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
      });

      const currentQuery = searchParams.toString();
      const nextQuery = nextParams.toString();
      if (currentQuery !== nextQuery) {
        setSearchParams(nextParams, { replace: true });
      }
    }, URL_SYNC_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [
    activeZoning,
    activeErf,
    activeSuburb,
    activeSg26,
    assumptions,
    searchParams,
    setSearchParams,
  ]);

  const workbenchFeature = useMemo<ParcelRecord | null>(() => {
    if (!activeErf && !activeSg26 && !activeZoning && activeExtentM2 === null) {
      return null;
    }
    return {
      id: activeSg26 || (activeErf ? `erf-${activeErf}` : 'adaptive-reuse-scenario'),
      erfNumber: activeErf || undefined,
      suburb: activeSuburb || undefined,
      zoning: activeZoning ?? undefined,
      areaSqm: activeExtentM2 ?? undefined,
    } as ParcelRecord;
  }, [activeErf, activeSg26, activeSuburb, activeZoning, activeExtentM2]);

  const ratesHref = publicParcel?.buildRatesLink() ?? '/rates';
  const mapHref = publicParcel?.buildMapLink({ tab: 'planning' }) ?? '/app/map?tab=planning';

  return (
    <div className="min-h-full bg-canvas text-fg-primary">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Top Breadcrumb & Hero Header */}
        <header className="space-y-3">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
            <Link
              to="/"
              className="hover:text-fg-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              CapeWise
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-fg-primary">Adaptive Reuse Screener</span>
          </nav>

          <div className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-semibold text-primary-600 dark:text-primary-400">
              <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Public Commercial Conversion Screener · No Sign-In Required</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-fg-primary">
              Cape Town Office-to-Residential Adaptive Reuse Screener
            </h1>

            <p className="text-sm text-fg-secondary max-w-3xl leading-relaxed">
              Screen Cape Town commercial buildings in <span className="font-mono font-semibold text-fg-primary">GB1–GB7</span> and{' '}
              <span className="font-mono font-semibold text-fg-primary">MU1–MU3</span> corridors for
              as-of-right flats, surrendered-office MPBL Item 139 Development Charge credits,
              PT1/PT2 parking bay deltas, floor-plate daylighting, and SARS Section 13quat UDZ tax
              shields.
            </p>
          </div>
        </header>

        {/* Step 1: Unified Guest Parcel Lookup */}
        <PublicParcelLookupCard
          idPrefix="adaptive-reuse"
          heading="Look up a Cape Town commercial parcel"
          description="Search by Cape Town street address, Erf + suburb, or 21/26-character SG26 parcel code to hydrate verified DMS 2015 zoning and carry parcel context across CapeWise tools."
          variant="default"
          enableErfLookup
          enableSg26Lookup
          initialErf={activeErf}
          initialSuburb={activeSuburb}
          initialSg26={activeSg26}
          hasActiveParcel={Boolean(activeErf || activeSg26 || activeSuburb)}
          onParcelResolved={handleParcelResolved}
          onMissingZoning={handleMissingZoning}
          onParcelCleared={handleParcelCleared}
        />

        {/* Optional Explicit DMS Corridor Zone Selector (Fail-Closed by Default) */}
        <section
          aria-label="Explicit DMS 2015 zoning corridor selector"
          className="rounded-xl border border-border-default bg-elevated p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="space-y-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>Scenario DMS 2015 Zoning Code (Optional)</span>
            </h2>
            <p className="text-xs text-fg-secondary">
              Select a known DMS corridor zone to model conversion rights without a live lookup.
              Leave unset to keep strict fail-closed unverified screening active.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="adaptive-reuse-zone-select" className="sr-only">
              DMS 2015 Zoning Code
            </label>
            <select
              id="adaptive-reuse-zone-select"
              value={activeZoning ?? ''}
              onChange={(e) => {
                const next = e.target.value.trim().toUpperCase();
                setActiveZoning(next || null);
                publicParcel?.setParcel({ zoning: next || null });
              }}
              className="min-h-[44px] min-w-[220px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <option value="">Unverified / No Zone Selected</option>
              {CONVERSION_CORRIDOR_ZONES.map((zoneCode) => (
                <option key={zoneCode} value={zoneCode}>
                  {zoneCode} — Conversion Corridor
                </option>
              ))}
              {activeZoning &&
                !(CONVERSION_CORRIDOR_ZONES as readonly string[]).includes(activeZoning) && (
                  <option value={activeZoning}>{activeZoning} (Parcel Record)</option>
                )}
            </select>
          </div>
        </section>

        {/* Step 2: Adaptive Reuse Feasibility Workbench */}
        <AdaptiveReuseWorkbench
          feature={workbenchFeature}
          suburbLabel={activeSuburb || undefined}
          zoningOverride={activeZoning}
          erfNumber={activeErf || null}
          sg26={activeSg26 || null}
          sourceRoute="/adaptive-reuse"
          initialAssumptions={{
            baselineOfficeGlaM2: initialQuery.gla,
            proposedCommercialGlaM2: initialQuery.retGla,
            proposedResidentialUnits: initialQuery.units,
            floorPlateDepthMeters: initialQuery.depth,
            parkingZone: initialQuery.parking,
            enableConversionCredit: initialQuery.dcCredit,
            refurbishmentCapexZar: initialQuery.capex,
            udzPurchaseMode: initialQuery.udzMode,
          }}
          onAssumptionsChange={handleAssumptionsChange}
        />

        {/* Cross-Tool Navigation Footer */}
        <footer className="rounded-xl border border-border-default bg-elevated p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 text-xs text-fg-secondary">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={mapHref}
              className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Inspect on Interactive Map</span>
            </Link>
            <Link
              to={ratesHref}
              className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-fg-primary hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Rates Calculator</span>
            </Link>
            <Link
              to="/inclusionary-housing"
              className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-fg-primary hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Inclusionary Housing Screener</span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link to="/terms" className="hover:text-fg-primary hover:underline underline-offset-4">
              Terms
            </Link>
            <Link to="/privacy" className="hover:text-fg-primary hover:underline underline-offset-4">
              Privacy
            </Link>
            <Link to="/paia" className="hover:text-fg-primary hover:underline underline-offset-4">
              PAIA
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default AdaptiveReuseScreenerPage;
