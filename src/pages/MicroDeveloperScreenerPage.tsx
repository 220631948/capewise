/**
 * ============================================================
 * FILE: src/pages/MicroDeveloperScreenerPage.tsx
 * PURPOSE:
 *   Public route (/micro-developer) exposing CapeWise's City of Cape Town
 *   Small-Scale Rental Unit (SSRU) and PT1/PT2 micro-developer yield
 *   screener under AppRouteShell.
 *
 * RESPONSIBILITIES:
 *   - Render guest-accessible SSRU & PT1/PT2 micro-developer screener
 *   - Parse and sync zone, area, gfa, parking, unitSize, sg26, erf, and
 *     suburb query parameters via useSearchParams
 *   - Provide breadcrumb navigation and footer links to /second-dwelling,
 *     /rates, /terms, /privacy, and /paia
 *   - Keep prominent indicative statutory disclaimers visible
 *
 * ARCHITECTURE ROLE:
 *   Public interactive tool route ('/micro-developer') under AppRouteShell.
 *
 * KEY ELEMENTS:
 *   - MicroDeveloperScreenerPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/MicroDeveloperScreenerPanel
 *   - @/utils/microDeveloperScreenerUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (zone, area, gfa, parking, unitSize, sg26, erf, suburb)
 *   Output: Rendered micro-developer SSRU yield screener with URL sync
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for public /micro-developer SSRU & PT1/PT2 yield screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep advisory/indicative disclaimers visible; outputs do not replace a
 *     municipal zoning certificate, town planning opinion, or municipal DC calculation.
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Building2, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { PublicScreenerHandoffStrip } from '@/components/commercial/PublicScreenerHandoffStrip';
import {
  MicroDeveloperScreenerPanel,
  type MicroDeveloperStateSnapshot,
} from '@/components/planning/MicroDeveloperScreenerPanel';
import {
  buildMicroDeveloperSearchParams,
  parseMicroDeveloperParkingZone,
  parseMicroDeveloperUnitSize,
  parseMicroDeveloperZone,
  parseScreenerErfArea,
  parseScreenerExistingGfa,
} from '@/utils/microDeveloperScreenerUrl';

export const MicroDeveloperScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Micro-Developer SSRU & PT1/PT2 Yield Screener — CapeWise GIS',
    description:
      'Screen indicative City of Cape Town Small-Scale Rental Unit (SSRU) capacity across SR1, SR2, and GR1-GR6 zones with DMS Table 13 PT1/PT2 parking relief, six-service MPBL Item 139 Development Charges, and rental yield payback.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const publicParcel = useOptionalPublicParcel();

  const urlZone = parseMicroDeveloperZone(searchParams.get('zone'));
  const urlErfAreaSqm = parseScreenerErfArea(searchParams.get('area'));
  const initialExistingGfaSqm = parseScreenerExistingGfa(searchParams.get('gfa'));
  const initialParkingZone = parseMicroDeveloperParkingZone(searchParams.get('parking'));
  const initialUnitSizeSqm = parseMicroDeveloperUnitSize(searchParams.get('unitSize'));
  const urlSg26 = searchParams.get('sg26')?.trim().toUpperCase() || undefined;
  const urlErf = searchParams.get('erf')?.trim() || undefined;
  const urlSuburb = searchParams.get('suburb')?.trim() || undefined;

  const initialResolutionRef = useRef<ReturnType<typeof resolveInitialPublicParcel> | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveInitialPublicParcel(
      {
        erf: urlErf ?? null,
        suburb: urlSuburb ?? null,
        sg26: urlSg26 ?? null,
        zoning: urlZone ?? null,
        extentM2: urlErfAreaSqm ?? null,
      },
      publicParcel?.parcel
    );
  }
  const initialResolved = initialResolutionRef.current;

  const initialZone = parseMicroDeveloperZone(initialResolved.parcel.zoning ?? null);
  const initialErfAreaSqm = initialResolved.parcel.extentM2 ?? undefined;
  const initialSg26 = initialResolved.parcel.sg26 ?? undefined;
  const initialErf = initialResolved.parcel.erf ?? undefined;
  const initialSuburb = initialResolved.parcel.suburb ?? undefined;

  const [activeParcelMeta, setActiveParcelMeta] = useState<{
    erf?: string;
    suburb?: string;
    sg26?: string;
    zoning?: string;
    extentM2?: number;
  }>({
    erf: initialErf,
    suburb: initialSuburb,
    sg26: initialSg26,
    zoning: initialZone,
    extentM2: initialErfAreaSqm,
  });

  const hasSyncedInitialUrlRef = useRef(false);
  useEffect(() => {
    if (hasSyncedInitialUrlRef.current || !publicParcel) return;
    hasSyncedInitialUrlRef.current = true;
    if (initialResolved.hasExplicitParcelIdentityInUrl) {
      publicParcel.replaceParcel(initialResolved.parcel);
    } else if (initialResolved.usedUrlOverride) {
      publicParcel.setParcel({
        zoning: initialResolved.parcel.zoning,
        extentM2: initialResolved.parcel.extentM2,
      });
    }
  }, [publicParcel, initialResolved]);

  const handleStateChange = useCallback(
    (state: MicroDeveloperStateSnapshot) => {
      setActiveParcelMeta({
        erf: state.erf ?? undefined,
        suburb: state.suburb ?? undefined,
        sg26: state.sg26 ?? undefined,
        zoning: state.zone ?? undefined,
        extentM2: state.area ?? undefined,
      });
      if (publicParcel && (state.erf || state.suburb || state.sg26 || state.zone || state.area)) {
        publicParcel.setParcel({
          erf: state.erf ?? undefined,
          suburb: state.suburb ?? undefined,
          sg26: state.sg26 ?? undefined,
          zoning: state.zone ?? undefined,
          extentM2: state.area ?? undefined,
        });
      }
      const nextParams = buildMicroDeveloperSearchParams({
        zone: state.zone,
        area: state.area,
        gfa: state.gfa,
        parking: state.parking,
        unitSize: state.unitSize,
        sg26: state.sg26 ?? null,
        erf: state.erf ?? null,
        suburb: state.suburb ?? null,
      });
      setSearchParams(
        (prev) => {
          if (prev.toString() === nextParams.toString()) {
            return prev;
          }
          return nextParams;
        },
        { replace: true }
      );
    },
    [publicParcel, setSearchParams]
  );

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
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
        <span className="text-fg-secondary">Micro-Developer Yield Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Free Public Micro-Developer Tool · CoCT DMS 2015
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Micro-Developer SSRU &amp; PT1/PT2 Yield Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Model indicative Small-Scale Rental Unit (SSRU) capacity across SR1, SR2, and GR1–GR6
            erven — combining DMS 2015 bulk envelopes, Table 13 PT1/PT2 parking relief, six-service
            FY 2025/26 MPBL Item 139 Development Charge rebates, and rental yield payback.
          </p>
        </header>

        <MicroDeveloperScreenerPanel
          initialZone={initialZone}
          initialErfAreaSqm={initialErfAreaSqm}
          initialExistingGfaSqm={initialExistingGfaSqm}
          initialParkingZone={initialParkingZone}
          initialUnitSizeSqm={initialUnitSizeSqm}
          initialSg26={initialSg26}
          initialErf={initialErf}
          initialSuburb={initialSuburb}
          onStateChange={handleStateChange}
        />

        <PublicScreenerHandoffStrip
          currentRoute="/micro-developer"
          parcelOverride={{
            erf: activeParcelMeta.erf ?? null,
            suburb: activeParcelMeta.suburb ?? null,
            sg26: activeParcelMeta.sg26 ?? null,
            zoning: activeParcelMeta.zoning ?? null,
            extentM2: activeParcelMeta.extentM2 ?? null,
          }}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Indicative planning and financial screening only — does not replace an official City of
            Cape Town zoning certificate, registered town planning opinion, or municipal civil
            engineering Development Charges assessment.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second-Dwelling Screener
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};
