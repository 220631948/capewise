/**
 * ============================================================
 * FILE: src/pages/RatesCalculatorPage.tsx
 * PURPOSE:
 *   Public route (/rates) exposing CapeWise's City of Cape Town FY2026/27
 *   post-SAPOA municipal rates calculator under .public-editorial styling.
 *
 * RESPONSIBILITIES:
 *   - Render public-accessible rates estimator under PublicLayout
 *   - Support optional ?val=&cat= query-string prefill cleanly
 *   - Provide links to /app/map, /terms, /privacy, and /paia
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/rates') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - RatesCalculatorPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/rates/RatesCalculatorPanel
 *
 * DATA FLOW:
 *   Input: URL query parameters (val, cat) optional
 *   Output: Rendered .public-editorial rates calculator experience
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Created for Slice 1A public CoCT FY2026/27 rates calculator route.
 *
 * AI AGENT NOTES:
 *   - Do not fabricate statutory assurances; keep CPA/statutory disclaimers visible.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  RatesCalculatorPanel,
  type RatesCalculatorStateSnapshot,
} from '@/components/rates/RatesCalculatorPanel';
import {
  buildRatesCalculatorSearchParams,
  parseRatesCategory,
  parseRatesMeterSize,
  parseRatesValuation,
} from '@/utils/ratesCalculatorUrl';

export const RatesCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town FY2026/27 Municipal Rates Calculator — CapeWise GIS',
    description:
      'Estimate City of Cape Town FY2026/27 post-SAPOA property rates, residential threshold exemptions, and utility availability charges.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const hasExplicitUrlParams =
    searchParams.has('val') ||
    searchParams.has('cat') ||
    searchParams.has('meter') ||
    searchParams.has('erf') ||
    searchParams.has('suburb');

  const initialValuationZar = parseRatesValuation(searchParams.get('val'));
  const initialCategory = parseRatesCategory(searchParams.get('cat'));
  const initialMeterSizeMm = parseRatesMeterSize(searchParams.get('meter'));
  const initialErf = searchParams.get('erf')?.trim() || undefined;
  const initialSuburb = searchParams.get('suburb')?.trim() || undefined;

  const handleStateChange = useCallback(
    (state: RatesCalculatorStateSnapshot) => {
      const nextParams = buildRatesCalculatorSearchParams({
        val: state.marketValueZar,
        cat: state.category,
        meter: state.meterSizeMm,
        erf: state.erfNumber ?? null,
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

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Rates Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Calculator className="w-4 h-4" />
            Free Public Municipal Tool · 2026/27
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Municipal Rates Calculator
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-2xl">
            Calculate estimated monthly and annual City of Cape Town property rates under the
            2026/27 post-SAPOA uniform rating factors, including the R 620,000 statutory
            residential exemption threshold.
          </p>
        </header>

        <RatesCalculatorPanel
          variant="editorial"
          initialValuationZar={initialValuationZar}
          initialCategory={initialCategory}
          initialMeterSizeMm={initialMeterSizeMm}
          erfNumber={initialErf}
          initialSuburb={initialSuburb}
          hasExplicitUrlParams={hasExplicitUrlParams}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Estimates are advisory only and do not replace official City of Cape Town municipal
            valuation notices.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/terms" className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4">
              Terms of Use
            </Link>
            <Link to="/privacy" className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4">
              Privacy Policy
            </Link>
            <Link to="/paia" className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4">
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};
