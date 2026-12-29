/**
 * ============================================================
 * FILE: src/pages/SecondDwellingCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/second-dwelling) exposing CapeWise's standalone
 *   client-only City of Cape Town SR1 and SR2 second-dwelling eligibility
 *   calculator under .public-editorial styling.
 *
 * RESPONSIBILITIES:
 *   - Render public-accessible second-dwelling screener under PublicLayout
 *   - Parse and sync URL query parameters (zoning, area, gfa, parking)
 *     safely with fallback defaults on invalid or negative values
 *   - Provide navigation breadcrumb back to Home and legal links to
 *     /terms, /privacy, and /paia
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/second-dwelling') under PublicLayout, mirroring
 *   RatesCalculatorPage (/rates).
 *
 * KEY ELEMENTS:
 *   - SecondDwellingCalculatorPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/SecondDwellingCalculatorPanel
 *   - @/utils/secondDwellingCalculatorUrl
 *
 * DATA FLOW:
 *   Input: optional URL query parameters (zoning, area, gfa, parking)
 *   Output: Rendered .public-editorial client-only second-dwelling calculator
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created standalone client-only /second-dwelling route.
 *
 * AI AGENT NOTES:
 *   - Keep 100% client-side with zero backend API calls.
 *   - Spell out statutory sections ("Section 35", "Item 139"); never use §N markers.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Home, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  SecondDwellingCalculatorPanel,
  type SecondDwellingCalculatorStateSnapshot,
} from '@/components/planning/SecondDwellingCalculatorPanel';
import {
  buildSecondDwellingSearchParams,
  parseSecondDwellingArea,
  parseSecondDwellingGfa,
  parseSecondDwellingParking,
  parseSecondDwellingZoning,
} from '@/utils/secondDwellingCalculatorUrl';

export const SecondDwellingCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Second-Dwelling Eligibility Calculator — CapeWise GIS',
    description:
      'Screen indicative City of Cape Town SR1 and SR2 second-dwelling floor area caps, height limits, coverage, setbacks, PT2 parking relief, and MPBL Item 139 Development Charges advisories.',
  });

  const [searchParams, setSearchParams] = useSearchParams();

  const initialZoning = parseSecondDwellingZoning(searchParams.get('zoning'));
  const initialAreaSqm = parseSecondDwellingArea(searchParams.get('area'));
  const initialExistingGfaSqm = parseSecondDwellingGfa(searchParams.get('gfa'));
  const initialParkingZone = parseSecondDwellingParking(
    searchParams.get('parking')
  );

  const handleStateChange = useCallback(
    (state: SecondDwellingCalculatorStateSnapshot) => {
      const nextParams = buildSecondDwellingSearchParams({
        zoning: state.zoning,
        area: state.area,
        gfa: state.gfa,
        parking: state.parking,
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
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Second-Dwelling Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Home className="w-4 h-4" aria-hidden="true" />
            Free Public Planning Tool · DMS 2015 / MPBL Section 35
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Second-Dwelling Eligibility Calculator
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Screen indicative City of Cape Town SR1 and SR2 cottage and
            second-dwelling limits from manual erf inputs — including floor
            space caps, coverage and setback bands, height limits, and PT2
            parking relief.
          </p>
        </header>

        <SecondDwellingCalculatorPanel
          initialZoning={initialZoning}
          initialAreaSqm={initialAreaSqm}
          initialExistingGfaSqm={initialExistingGfaSqm}
          initialParkingZone={initialParkingZone}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-3">
          <span>
            Indicative screening only — not a municipal zoning certificate, town
            planning advice, or official Development Charges quote.
          </span>
          <div className="flex flex-wrap items-center gap-4">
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
