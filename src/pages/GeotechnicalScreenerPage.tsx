/**
 * ============================================================
 * FILE: src/pages/GeotechnicalScreenerPage.tsx
 * PURPOSE:
 *   Public and app-compatible route (/geotechnical) exposing CapeWise's
 *   deterministic Cape Town geotechnical, NHBRC / SANS 10400-H foundation
 *   site class, and basement excavation risk screener under AppRouteShell.
 *
 * RESPONSIBILITIES:
 *   - Render guest-accessible geotechnical & basement excavation screener
 *   - Parse and sync sg26, erf, suburb, depth, basements, retaining, slope,
 *     lng, and lat query parameters via useSearchParams
 *   - Provide breadcrumb navigation and footer links to /micro-developer,
 *     /rates, /terms, /privacy, and /paia
 *   - Keep prominent indicative PrEng / PrSciNat safe-harbor disclaimers visible
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public/app interactive tool route ('/geotechnical') under
 *   AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - GeotechnicalScreenerPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/GeotechnicalScreeningCard
 *   - @/utils/geotechnicalScreenerUrl
 *
 * DATA FLOW:
 *   Input:  URL query parameters (sg26, erf, suburb, depth, basements,
 *           retaining, slope, lng, lat)
 *   Output: Rendered geotechnical & excavation screener with live URL sync
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created standalone /geotechnical route modelled on
 *     MicroDeveloperScreenerPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Keep advisory/indicative disclaimers visible; outputs do not replace a
 *     registered PrEng or PrSciNat geotechnical investigation.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Link as LinkIcon, Mountain } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  GeotechnicalScreeningCard,
  type GeotechnicalStateSnapshot,
} from '@/components/planning/GeotechnicalScreeningCard';
import {
  buildGeotechnicalSearchParams,
  parseGeotechnicalBasements,
  parseGeotechnicalCoordinate,
  parseGeotechnicalDepth,
  parseGeotechnicalRetainingHeight,
  parseGeotechnicalSlope,
} from '@/utils/geotechnicalScreenerUrl';

export const GeotechnicalScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Geotechnical & Basement Excavation Screener — CapeWise GIS',
    description:
      'Screen Cape Town parcels for regional bedrock geology (Malmesbury shale, Table Mountain sandstone, Cape Granite, Cape Flats sand), indicative NHBRC / SANS 10400-H site classes, shoring guidance, wellpoint dewatering risk, and DMS Item 126 retaining wall triggers.',
  });

  const [searchParams, setSearchParams] = useSearchParams();

  const initialSg26 = searchParams.get('sg26')?.trim().toUpperCase() || undefined;
  const initialErf = searchParams.get('erf')?.trim() || undefined;
  const initialSuburb = searchParams.get('suburb')?.trim() || undefined;
  const initialDepth = parseGeotechnicalDepth(searchParams.get('depth'));
  const initialBasements = parseGeotechnicalBasements(searchParams.get('basements'));
  const initialRetaining = parseGeotechnicalRetainingHeight(searchParams.get('retaining'));
  const initialSlope = parseGeotechnicalSlope(searchParams.get('slope'));
  const initialLng = parseGeotechnicalCoordinate(searchParams.get('lng'), 'lng');
  const initialLat = parseGeotechnicalCoordinate(searchParams.get('lat'), 'lat');

  const initialCoordinates: readonly [number, number] | null =
    initialLng !== undefined && initialLat !== undefined
      ? [initialLng, initialLat]
      : null;

  const handleStateChange = useCallback(
    (state: GeotechnicalStateSnapshot) => {
      const nextParams = buildGeotechnicalSearchParams({
        sg26: state.sg26 ?? null,
        erf: state.erf ?? null,
        suburb: state.suburb ?? null,
        depth: state.depth,
        basements: state.basements,
        retaining: state.retaining,
        slope: state.slope,
        lng: state.lng,
        lat: state.lat,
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
        <span className="text-fg-secondary">Geotechnical &amp; Excavation Screener</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Mountain className="w-4 h-4" aria-hidden="true" />
            PermitWise Geotechnical Engine · SANS 10400-H &amp; DMS Item 126
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cape Town Geotechnical &amp; Basement Excavation Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Screen Cape Peninsula and Cape Flats parcels for regional bedrock geology, indicative
            NHBRC and SANS 10400-H foundation site classes, shoring method guidance, seasonal
            water-table dewatering triggers, and CoCT MPBL Schedule 3 (DMS) Item 126 retaining
            structure gates.
          </p>
        </header>

        <GeotechnicalScreeningCard
          initialCoordinates={initialCoordinates}
          initialSuburb={initialSuburb}
          initialSg26={initialSg26}
          initialErf={initialErf}
          initialExcavationDepthM={initialDepth ?? 3.5}
          initialBasementLevels={initialBasements ?? 1}
          initialRetainingHeightM={initialRetaining ?? 1.0}
          initialSlopePercentage={initialSlope ?? 8}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Indicative desktop geotechnical screening only — cannot replace a registered PrEng
            (ECSA) or PrSciNat (SACNASP) intrusive geotechnical investigation, borehole log, or
            SANS 10400-H rational foundation design.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/micro-developer"
              className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Micro-Developer Screener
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
