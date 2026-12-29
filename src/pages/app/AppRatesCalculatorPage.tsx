/**
 * ============================================================
 * FILE: src/pages/app/AppRatesCalculatorPage.tsx
 * PURPOSE:
 *   Authenticated workspace route (/app/rates) exposing CapeWise's City of
 *   Cape Town FY2026/27 post-SAPOA municipal rates calculator inside AppLayout
 *   with local snapshot saving, live Erf lookup, and /app/map parcel handoff.
 *
 * RESPONSIBILITIES:
 *   - Render RatesCalculatorPanel in authenticated 'workspace' variant
 *   - Parse and synchronize val, cat, meter, erf, and suburb URL query parameters
 *   - Use workspace surface tokens (surface-50..900) without .public-editorial or surface-950
 *
 * ARCHITECTURE ROLE:
 *   Authenticated workspace page route ('/app/rates') under AppRouteShell / AppLayout.
 *
 * KEY ELEMENTS:
 *   - AppRatesCalculatorPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/rates/RatesCalculatorPanel
 *   - @/utils/ratesCalculatorUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (val, cat, meter, erf, suburb) optional
 *   Output: Workspace rates calculator experience with URL sync and snapshot saving
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added useRouteMeta({ title }) for WCAG 2.2 SC 2.4.2 route-title coverage.
 *   - 2026-12-28: Created authenticated /app/rates workspace route to eliminate
 *     the /rates sign-in save loop and support direct /app/map?erf= handoff.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 and .public-editorial out of this authenticated workspace page.
 *   - Do not render a <main> landmark; AppLayout owns the single <main> landmark.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator } from 'lucide-react';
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

export const AppRatesCalculatorPage: React.FC = () => {
  useRouteMeta({ title: 'Rates Calculator — CapeWise GIS' });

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
    <div className="min-h-full bg-surface-50 text-surface-900 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="space-y-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-surface-100 border border-surface-200 text-primary-600 text-xs font-semibold tracking-wide uppercase">
            <Calculator className="w-4 h-4" aria-hidden="true" />
            Workspace Municipal Tool · 2026/27
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-surface-900">
            Cape Town Municipal Rates Calculator
          </h1>
          <p className="text-sm text-surface-600 leading-relaxed max-w-2xl">
            Estimate monthly and annual City of Cape Town property rates under the 2026/27
            post-SAPOA uniform rating factors, compare saved snapshots, and hand off resolved Erf
            parcels directly to the interactive map.
          </p>
        </header>

        <RatesCalculatorPanel
          variant="workspace"
          initialValuationZar={initialValuationZar}
          initialCategory={initialCategory}
          initialMeterSizeMm={initialMeterSizeMm}
          erfNumber={initialErf}
          initialSuburb={initialSuburb}
          hasExplicitUrlParams={hasExplicitUrlParams}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-surface-200 bg-surface-100/70 p-4 text-xs text-surface-600 flex flex-wrap items-center justify-between gap-3">
          <span>
            Estimates are advisory only and do not replace official City of Cape Town municipal
            valuation notices.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/app/appeals"
              className="inline-flex min-h-[44px] items-center text-primary-600 hover:text-primary-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Valuation Appeals
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-600 hover:text-primary-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms of Use
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};
