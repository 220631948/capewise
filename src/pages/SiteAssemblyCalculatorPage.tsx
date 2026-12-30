/**
 * ============================================================
 * FILE: src/pages/SiteAssemblyCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/site-assembly) exposing CapeWise's client-side City of
 *   Cape Town multi-erf site assembly & consolidation yield calculator
 *   under .public-editorial styling.
 *
 * RESPONSIBILITIES:
 *   - Render public-accessible site assembly calculator under PublicLayout
 *   - Parse and sync erven, boundary, and built URL query parameters
 *   - Provide breadcrumb navigation and cross-links to /second-dwelling,
 *     /rates, /terms, /privacy, and /paia
 *   - Keep prominent indicative statutory disclaimers visible
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/site-assembly') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyCalculatorPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/SiteAssemblyCalculatorPanel
 *   - @/utils/siteAssemblyCalculatorUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (erven, boundary, built)
 *   Output: Rendered .public-editorial site assembly calculator with URL sync
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /site-assembly consolidation calculator launch.
 *
 * AI AGENT NOTES:
 *   - Keep advisory/indicative disclaimers visible; manual inputs assume
 *     contiguity and do not replace a municipal zoning certificate or town
 *     planning opinion.
 * ============================================================
 */

import React, { useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Layers, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { SiteAssemblyCalculatorPanel } from '@/components/planning/SiteAssemblyCalculatorPanel';
import {
  buildSiteAssemblySearchParams,
  parseSiteAssemblyQuery,
  type SiteAssemblyCalculatorState,
} from '@/utils/siteAssemblyCalculatorUrl';

export const SiteAssemblyCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Site Assembly & Consolidation Calculator (DMS 2015) — CapeWise GIS',
    description:
      'Model 2 to 4 adjoining Cape Town erven locally to estimate DMS 2015 Item 21 bulk uplift, Item 22 dissolved setback gains, the 1,000 m² rezoning ladder, and MPBL Item 139 advisories.',
  });

  const [searchParams, setSearchParams] = useSearchParams();

  const initialState = useMemo(() => parseSiteAssemblyQuery(searchParams), [searchParams]);

  const handleStateChange = useCallback(
    (state: SiteAssemblyCalculatorState) => {
      const nextParams = buildSiteAssemblySearchParams(state);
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
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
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
        <span className="text-fg-secondary">Site Assembly Calculator</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Layers className="w-4 h-4" aria-hidden="true" />
            Free Public Consolidation Calculator · CoCT DMS 2015
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Site Assembly &amp; Consolidation Calculator
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Test multi-erf consolidation bulk uplift for 2 to 4 adjoining Cape Town properties
            before making an offer — including DMS 2015 Item 21 floor caps, Item 22 dissolved
            setback expansion, the 1,000 m² rezoning ladder (GR2, GR4, MU1, GB1), and MPBL Item 139
            Development Charges advisories.
          </p>
        </header>

        <SiteAssemblyCalculatorPanel
          initialState={initialState}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Indicative planning estimates only — manual inputs assume contiguity and do not replace
            an official City of Cape Town zoning certificate, town planning opinion, or municipal
            Development Charges calculation.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second Dwelling
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms of Use
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy Policy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};
