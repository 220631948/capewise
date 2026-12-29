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
 *   - @/contexts/AuthContext (useOptionalAuth, ensureAuthInitialized, authReadyPromise)
 *   - @/lib/firebaseLazy (getLoadedFirebaseModule)
 *   - @/hooks/useRouteMeta
 *   - @/components/rates/RatesCalculatorPanel
 *
 * DATA FLOW:
 *   Input: URL query parameters (val, cat, meter, erf, suburb) optional + optional auth context
 *   Output: Rendered .public-editorial rates calculator experience with auth-aware snapshot saving
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Created for Slice 1A public CoCT FY2026/27 rates calculator route.
 *   - 2026-12-28: Wired SSR-safe useOptionalAuth() + lazy ensureAuthInitialized() so
 *     signed-in visitors can save snapshots directly on /rates under editorial styling.
 *
 * AI AGENT NOTES:
 *   - Do not fabricate statutory assurances; keep CPA/statutory disclaimers visible.
 * ============================================================
 */

import React, { useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, Link as LinkIcon } from 'lucide-react';
import {
  authReadyPromise,
  ensureAuthInitialized,
  useOptionalAuth,
} from '@/contexts/AuthContext';
import { getLoadedFirebaseModule } from '@/lib/firebaseLazy';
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

const AUTH_INIT_SETTLE_TIMEOUT_MS = 1500;

export const RatesCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town FY2026/27 Municipal Rates Calculator — CapeWise GIS',
    description:
      'Estimate City of Cape Town FY2026/27 post-SAPOA property rates, residential threshold exemptions, and utility availability charges.',
  });

  const auth = useOptionalAuth();
  const authUserRef = useRef(auth?.user ?? null);
  authUserRef.current = auth?.user ?? null;
  const canSaveSnapshots = Boolean(auth?.user);
  const isAuthInitializing = Boolean(auth && !auth.user && (auth.loading || !auth.isAuthReady));

  const handleEnsureCanSaveSnapshot = useCallback(async (): Promise<boolean> => {
    if (authUserRef.current) return true;
    if (!auth) return false;

    await ensureAuthInitialized();
    if (authUserRef.current) return true;

    const loadedFirebase = getLoadedFirebaseModule();
    if (loadedFirebase?.auth?.currentUser) {
      return true;
    }

    if (loadedFirebase && !auth.isAuthReady) {
      await Promise.race([
        authReadyPromise,
        new Promise<void>((resolve) => setTimeout(resolve, AUTH_INIT_SETTLE_TIMEOUT_MS)),
      ]);
    }

    return Boolean(authUserRef.current || getLoadedFirebaseModule()?.auth?.currentUser);
  }, [auth]);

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
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Rates Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Calculator className="w-4 h-4" />
            Free Public Municipal Tool · 2026/27
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cape Town Municipal Rates Calculator
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed max-w-2xl">
            Calculate estimated monthly and annual City of Cape Town property rates under the
            2026/27 post-SAPOA uniform rating factors, including the R 620,000 statutory
            residential exemption threshold.
          </p>
        </header>

        <RatesCalculatorPanel
          variant="editorial"
          canSaveSnapshots={canSaveSnapshots}
          onEnsureCanSaveSnapshot={isAuthInitializing ? handleEnsureCanSaveSnapshot : undefined}
          initialValuationZar={initialValuationZar}
          initialCategory={initialCategory}
          initialMeterSizeMm={initialMeterSizeMm}
          erfNumber={initialErf}
          initialSuburb={initialSuburb}
          hasExplicitUrlParams={hasExplicitUrlParams}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-xs text-surface-300 flex flex-wrap items-center justify-between gap-3">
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
