/**
 * ============================================================
 * FILE: src/pages/SecondDwellingScreenerPage.tsx
 * PURPOSE:
 *   Public route (/second-dwelling) exposing CapeWise's City of Cape Town
 *   MPBL §35 second-dwelling screener and guest zoning preview under
 *   .public-editorial styling.
 *
 * RESPONSIBILITIES:
 *   - Render public-accessible second-dwelling screener under PublicLayout
 *   - Parse and sync zone, area, gfa, parking, sg26, erf, and suburb query params
 *   - Provide breadcrumb navigation and links to /rates, /terms, /privacy, and /paia
 *   - Keep prominent advisory and indicative statutory disclaimers visible
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/second-dwelling') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SecondDwellingScreenerPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/SecondDwellingScreenerPanel
 *   - @/utils/secondDwellingScreenerUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (zone, area, gfa, parking, sg26, erf, suburb)
 *   Output: Rendered .public-editorial second-dwelling screener with URL sync
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Wired PublicParcelContext with strict URL-over-storage precedence,
 *     tracked active erf/suburb/sg26 from panel state sync, and updated footer /rates
 *     link via PublicParcelContext and publicParcelHandoff.
 *   - 2026-12-28: Created for public /second-dwelling MPBL §35 screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep advisory/indicative disclaimers visible; outputs do not replace a
 *     municipal zoning certificate, town planning opinion, or municipal DC calculation.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Home, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  SecondDwellingScreenerPanel,
  type SecondDwellingStateSnapshot,
} from '@/components/planning/SecondDwellingScreenerPanel';
import {
  buildSecondDwellingSearchParams,
  parseScreenerErfArea,
  parseScreenerExistingGfa,
  parseScreenerParkingZone,
  parseScreenerZoning,
} from '@/utils/secondDwellingScreenerUrl';
import { buildRatesHandoffPath } from '@/utils/publicParcelHandoff';
import { PublicScreenerHandoffStrip } from '@/components/commercial/PublicScreenerHandoffStrip';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';

export const SecondDwellingScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Second-Dwelling Screener (MPBL §35) — CapeWise GIS',
    description:
      'Check indicative City of Cape Town SR1 and SR2 second-dwelling floor space caps, coverage ceilings, setbacks, height limits, PT2 parking relief, and MPBL Item 139 advisories.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const publicParcel = useOptionalPublicParcel();

  const urlZone = parseScreenerZoning(searchParams.get('zone'));
  const urlErfAreaSqm = parseScreenerErfArea(searchParams.get('area'));
  const initialExistingGfaSqm = parseScreenerExistingGfa(searchParams.get('gfa'));
  const initialParkingZone = parseScreenerParkingZone(searchParams.get('parking'));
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

  const initialZone = initialResolved.parcel.zoning ?? undefined;
  const initialErfAreaSqm = initialResolved.parcel.extentM2 ?? undefined;
  const initialSg26 = initialResolved.parcel.sg26 ?? undefined;
  const initialErf = initialResolved.parcel.erf ?? undefined;
  const initialSuburb = initialResolved.parcel.suburb ?? undefined;

  const [activeParcelMeta, setActiveParcelMeta] = useState<{
    erf?: string;
    suburb?: string;
    sg26?: string;
  }>({
    erf: initialErf,
    suburb: initialSuburb,
    sg26: initialSg26,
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
    (state: SecondDwellingStateSnapshot) => {
      setActiveParcelMeta({
        erf: state.erf?.trim() || undefined,
        suburb: state.suburb?.trim() || undefined,
        sg26: state.sg26?.trim().toUpperCase() || undefined,
      });
      const nextParams = buildSecondDwellingSearchParams({
        zone: state.zone || null,
        area: state.area,
        gfa: state.gfa,
        parking: state.parking,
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
    [setSearchParams]
  );

  const ratesHref = useMemo(() => {
    const erf = publicParcel ? publicParcel.parcel.erf : (activeParcelMeta.erf ?? null);
    const suburb = publicParcel ? publicParcel.parcel.suburb : (activeParcelMeta.suburb ?? null);
    const sg26 = publicParcel ? publicParcel.parcel.sg26 : (activeParcelMeta.sg26 ?? null);
    if (publicParcel) {
      return publicParcel.buildRatesLink({
        erf,
        suburb,
        sg26,
      });
    }
    return buildRatesHandoffPath({
      erf,
      suburb,
      sg26,
    });
  }, [publicParcel, activeParcelMeta]);

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Second-Dwelling Screener</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Home className="w-4 h-4" aria-hidden="true" />
            Free Public Planning Screener · CoCT DMS 2015
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Second-Dwelling Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-2xl">
            Screen indicative City of Cape Town MPBL §35 second-dwelling rights for SR1 and SR2
            residential properties — including the 120m² floor cap, height ceilings, 5-tier coverage
            and setbacks, PT2 parking relief, and MPBL Item 139 Development Charges advisory.
          </p>
        </header>

        <SecondDwellingScreenerPanel
          initialZone={initialZone}
          initialErfAreaSqm={initialErfAreaSqm}
          initialExistingGfaSqm={initialExistingGfaSqm}
          initialParkingZone={initialParkingZone}
          initialSg26={initialSg26}
          initialErf={initialErf}
          initialSuburb={initialSuburb}
          onStateChange={handleStateChange}
        />

        <PublicScreenerHandoffStrip
          currentRoute="/second-dwelling"
          parcelOverride={{
            erf: activeParcelMeta.erf ?? null,
            suburb: activeParcelMeta.suburb ?? null,
            sg26: activeParcelMeta.sg26 ?? null,
          }}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Indicative planning estimates only — does not replace an official City of Cape Town
            zoning certificate, town planning opinion, or municipal Development Charges calculation.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/inclusionary-housing"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Inclusionary &amp; SHRZ Screener
            </Link>
            <Link
              to={ratesHref}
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
