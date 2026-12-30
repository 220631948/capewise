/**
 * ============================================================
 * FILE: src/pages/app/AppRatesPage.tsx
 * PURPOSE:
 *   Authenticated workspace route (/app/rates) mounting RatesCalculatorPanel
 *   in workspace mode with URL query-parameter prefill and one-time snapshot
 *   autosave handoff from the public /rates calculator.
 *
 * RESPONSIBILITIES:
 *   - Set WCAG 2.2 SC 2.4.2 page title via useRouteMeta({ title })
 *   - Parse val, cat, meter, erf, suburb, and autosave query parameters
 *   - Render RatesCalculatorPanel with variant="workspace" using semantic workspace tokens
 *   - Strip autosave=1 from the URL via replace navigation after one-time snapshot save
 *   - Sync calculator edits back to URL search parameters without re-triggering autosave
 *   - Provide quick links to related workspace tools (/app/map, /app/appeals)
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded protected workspace page mounted under AppRouteShell and
 *   TenantAuthGuard via APP_ROUTE_TABLE / APP_ROUTE_COMPONENTS in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - AppRatesPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react (Calculator, Map, Scale)
 *   - @/hooks/useRouteMeta
 *   - @/components/rates/RatesCalculatorPanel
 *   - @/utils/ratesCalculatorUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (val, cat, meter, erf, suburb, autosave)
 *   Output: Workspace rates calculator with localStorage snapshot persistence
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated legacy surface-* utilities to semantic workspace tokens
 *     (bg-canvas, bg-elevated, bg-muted, text-fg-*, border-border-*) for ui:tokens parity.
 *   - 2026-12-28: Added useRouteMeta({ title }) for WCAG 2.2 SC 2.4.2 page title
 *     compliance and scripts/route-meta-coverage.static.test.ts parity.
 *   - 2026-12-28: Created protected /app/rates workspace route with URL snapshot
 *     handoff to resolve the /rates sign-in redirect loop.
 *
 * AI AGENT NOTES:
 *   - Use only semantic workspace tokens (bg-canvas/bg-elevated/bg-muted/text-fg-*) on this authenticated route.
 *   - Keep all rates formulas delegated to RatesCalculatorPanel / computeCoctRates().
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, Map as MapIcon, Scale } from 'lucide-react';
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

export const AppRatesPage: React.FC = () => {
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
  const shouldAutoSave = searchParams.get('autosave') === '1';

  const handleAutoSaveComplete = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('autosave')) {
          return prev;
        }
        const next = new URLSearchParams(prev);
        next.delete('autosave');
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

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
    <div className="min-h-full bg-canvas text-fg-primary py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-muted px-3 py-1 text-xs font-semibold uppercase tracking-wide text-primary-600">
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Workspace Rates Calculator · FY2026/27</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-fg-primary">
              Municipal Rates Calculator
            </h1>
            <p className="text-sm text-fg-secondary max-w-2xl">
              Estimate City of Cape Town FY2026/27 post-SAPOA property rates, compare saved
              valuation snapshots, and export CSV or PDF schedules from your workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapIcon className="h-4 w-4 text-primary-600" aria-hidden="true" />
              <span>Interactive Map</span>
            </Link>
            <Link
              to="/app/appeals"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Scale className="h-4 w-4 text-primary-600" aria-hidden="true" />
              <span>Valuation Appeals</span>
            </Link>
          </div>
        </header>

        <RatesCalculatorPanel
          variant="workspace"
          initialValuationZar={initialValuationZar}
          initialCategory={initialCategory}
          initialMeterSizeMm={initialMeterSizeMm}
          erfNumber={initialErf}
          initialSuburb={initialSuburb}
          hasExplicitUrlParams={hasExplicitUrlParams}
          autoSaveSnapshot={shouldAutoSave}
          onAutoSaveComplete={handleAutoSaveComplete}
          onStateChange={handleStateChange}
        />
      </div>
    </div>
  );
};
