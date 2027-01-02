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
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/rates/RatesCalculatorPanel
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *
 * DATA FLOW:
 *   Input: URL query parameters (val, cat) optional
 *   Output: Rendered .public-editorial rates calculator experience
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Wired PublicParcelContext with strict URL-over-storage precedence,
 *     tracked live activeValuationZar and sg26, and updated /str-screener and /app/map
 *     links via PublicParcelContext and publicParcelHandoff builders.
 *   - 2026-12-28: Added zoning & consent-use screening cross-link card forwarding erf/suburb
 *     to /app/map and lazy-loaded R450 TIER_2_FEASIBILITY checkout modal when an erf is present.
 *   - 2026-12-28: Wired lazy CommercialSnapshotCheckoutModal via useOptionalAuth and
 *     onRequestDossier handoff from RatesCalculatorPanel.
 *   - 2026-11-11: Created for Slice 1A public CoCT FY2026/27 rates calculator route.
 *
 * AI AGENT NOTES:
 *   - Do not fabricate statutory assurances; keep CPA/statutory disclaimers visible.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, Link as LinkIcon, MapPin, FileText, ArrowRight } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Button } from '@/components/ui/Button';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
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
import {
  buildMapPlanningHandoffPath,
  buildStrScreenerHandoffPath,
} from '@/utils/publicParcelHandoff';
import { PublicScreenerHandoffStrip } from '@/components/commercial/PublicScreenerHandoffStrip';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export const RatesCalculatorPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town FY2026/27 Municipal Rates Calculator — CapeWise GIS',
    description:
      'Estimate City of Cape Town FY2026/27 post-SAPOA property rates, residential threshold exemptions, and utility availability charges.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const user = useOptionalAuth()?.user ?? null;
  const publicParcel = useOptionalPublicParcel();
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [dossierTarget, setDossierTarget] = useState<{
    erfNumber: string;
    suburb: string;
    initialProfile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  }>({
    erfNumber: '',
    suburb: '',
    initialProfile: 'TIER_1_FACTUAL',
  });
  const hasExplicitUrlParams =
    searchParams.has('val') ||
    searchParams.has('cat') ||
    searchParams.has('meter') ||
    searchParams.has('erf') ||
    searchParams.has('suburb') ||
    searchParams.has('sg26');

  const urlValuationZar = parseRatesValuation(searchParams.get('val'));
  const initialCategory = parseRatesCategory(searchParams.get('cat'));
  const initialMeterSizeMm = parseRatesMeterSize(searchParams.get('meter'));
  const urlErf = searchParams.get('erf')?.trim() || undefined;
  const urlSuburb = searchParams.get('suburb')?.trim() || undefined;
  const urlSg26 = searchParams.get('sg26')?.trim().toUpperCase() || undefined;

  const initialResolutionRef = useRef<ReturnType<typeof resolveInitialPublicParcel> | null>(null);
  if (initialResolutionRef.current === null) {
    initialResolutionRef.current = resolveInitialPublicParcel(
      {
        erf: urlErf ?? null,
        suburb: urlSuburb ?? null,
        sg26: urlSg26 ?? null,
        valuationZar: urlValuationZar ?? null,
      },
      publicParcel?.parcel
    );
  }
  const initialResolved = initialResolutionRef.current;

  const initialValuationZar = initialResolved.parcel.valuationZar ?? undefined;
  const initialErf = initialResolved.parcel.erf ?? undefined;
  const initialSuburb = initialResolved.parcel.suburb ?? undefined;
  const initialSg26 = initialResolved.parcel.sg26 ?? undefined;
  const initialZoning = initialResolved.parcel.zoning ?? undefined;

  const [activeErf, setActiveErf] = useState<string>(initialErf ?? '');
  const [activeSuburb, setActiveSuburb] = useState<string>(initialSuburb ?? '');
  const [activeSg26, setActiveSg26] = useState<string>(initialSg26 ?? '');
  const [activeValuationZar, setActiveValuationZar] = useState<number | undefined>(
    initialValuationZar
  );

  const hasSyncedInitialUrlRef = useRef(false);
  useEffect(() => {
    if (hasSyncedInitialUrlRef.current || !publicParcel) return;
    hasSyncedInitialUrlRef.current = true;
    if (initialResolved.hasExplicitParcelIdentityInUrl) {
      publicParcel.replaceParcel(initialResolved.parcel);
    } else if (initialResolved.usedUrlOverride) {
      publicParcel.setParcel({
        valuationZar: initialResolved.parcel.valuationZar,
      });
    }
  }, [publicParcel, initialResolved]);

  const handleStateChange = useCallback(
    (state: RatesCalculatorStateSnapshot) => {
      setActiveValuationZar(
        typeof state.marketValueZar === 'number' &&
          Number.isFinite(state.marketValueZar) &&
          state.marketValueZar >= 0
          ? state.marketValueZar
          : undefined
      );
      setActiveErf((state.erfNumber ?? '').trim());
      setActiveSuburb((state.suburb ?? '').trim());
      setActiveSg26((state.sg26 ?? '').trim().toUpperCase());
      const nextParams = buildRatesCalculatorSearchParams({
        val: state.marketValueZar,
        cat: state.category,
        meter: state.meterSizeMm,
        erf: state.erfNumber ?? null,
        suburb: state.suburb ?? null,
        sg26: state.sg26 ?? null,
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

  const handleLiveValuationChange = useCallback(
    (nextVal: number) => {
      setActiveValuationZar(nextVal);
      publicParcel?.setParcel({ valuationZar: nextVal });
    },
    [publicParcel]
  );

  const handleLiveParcelChange = useCallback(
    (next: { erfNumber: string; suburb: string; sg26: string }) => {
      setActiveErf(next.erfNumber.trim());
      setActiveSuburb(next.suburb.trim());
      setActiveSg26(next.sg26.trim().toUpperCase());
    },
    []
  );

  const mapScreenerHref = useMemo(() => {
    if (publicParcel) {
      return publicParcel.buildMapLink({
        erf: activeErf || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
        tab: 'planning',
      });
    }
    return buildMapPlanningHandoffPath(
      {
        erf: activeErf || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
      },
      { alwaysIncludePlanningTab: true }
    );
  }, [publicParcel, activeErf, activeSuburb, activeSg26]);

  const strScreenerHref = useMemo(() => {
    const val = activeValuationZar !== undefined ? Math.round(activeValuationZar) : null;
    if (publicParcel) {
      return publicParcel.buildStrScreenerLink({
        val,
        erf: activeErf || null,
        suburb: activeSuburb || null,
        sg26: activeSg26 || null,
      });
    }
    return buildStrScreenerHandoffPath({
      val,
      erf: activeErf || null,
      suburb: activeSuburb || null,
      sg26: activeSg26 || null,
    });
  }, [publicParcel, activeValuationZar, activeErf, activeSuburb, activeSg26]);

  const handleRequestDossier = useCallback(
    (context: { erfNumber: string; suburb: string }) => {
      setDossierTarget({
        erfNumber: context.erfNumber.trim(),
        suburb: context.suburb.trim(),
        initialProfile: 'TIER_1_FACTUAL',
      });
      setCheckoutOpen(true);
    },
    []
  );

  const handleOrderFeasibilityDossier = useCallback(() => {
    setDossierTarget({
      erfNumber: activeErf,
      suburb: activeSuburb,
      initialProfile: 'TIER_2_FEASIBILITY',
    });
    setCheckoutOpen(true);
  }, [activeErf, activeSuburb]);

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
          <LinkIcon className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Rates Calculator</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-600 dark:text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Calculator className="w-4 h-4" />
            Free Public Municipal Tool · 2026/27
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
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
          initialSg26={initialSg26}
          zoning={initialZoning}
          hasExplicitUrlParams={hasExplicitUrlParams || Boolean(publicParcel?.hasActiveParcel)}
          onStateChange={handleStateChange}
          onValuationChange={handleLiveValuationChange}
          onParcelChange={handleLiveParcelChange}
          onRequestDossier={handleRequestDossier}
        />

        <section
          aria-labelledby="rates-zoning-crosslink-heading"
          className="rounded-xl border border-border-default bg-elevated p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                <MapPin className="w-3.5 h-3.5" />
                Zoning &amp; Consent-Use Screening
              </div>
              <h2
                id="rates-zoning-crosslink-heading"
                className="text-base sm:text-lg font-bold text-fg-primary"
              >
                Checking a commercial lease, home business, or crèche?
              </h2>
              <p className="text-xs sm:text-sm text-fg-secondary leading-relaxed max-w-2xl">
                Verify whether your planned land use is permitted as of right or needs a City of
                Cape Town Consent Use application on the live map, or order a sealed R450
                Feasibility Dossier{activeErf ? ` for Erf ${activeErf}${activeSuburb ? ` (${activeSuburb})` : ''}` : ''}.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Link
                to={mapScreenerHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border-default bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-muted/80 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Check Zoning on Live Map
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={!activeErf}
                onClick={handleOrderFeasibilityDossier}
                className="min-h-[44px] px-4 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary disabled:opacity-50 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 mr-1.5" />
                Order R450 Feasibility Dossier
              </Button>
            </div>
          </div>
          {!activeErf && (
            <p className="text-xs text-fg-muted">
              Enter an Erf number in the calculator above to unlock direct R450 Feasibility Dossier
              checkout for that parcel.
            </p>
          )}
        </section>

        <aside
          aria-label="Seller Section 118 clearance and compliance screener"
          className="rounded-xl border border-primary-500/30 bg-elevated p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-sm font-bold text-fg-primary">
              Preparing to sell a Cape Town property?
            </h2>
            <p className="text-xs text-fg-secondary">
              Estimate your indicative Section 118 advance rates clearance buffer (2 to 5 months)
              and check which of the five transfer Compliance Certificates apply before listing.
            </p>
          </div>
          <Link
            to={(() => {
              const params = new URLSearchParams();
              if (initialValuationZar !== undefined) {
                params.set('val', String(Math.round(initialValuationZar)));
              }
              if (initialCategory) {
                params.set('cat', initialCategory);
              }
              if (activeErf) {
                params.set('erf', activeErf);
              }
              if (activeSuburb) {
                params.set('suburb', activeSuburb);
              }
              const query = params.toString();
              return query ? `/sell-ready?${query}` : '/sell-ready';
            })()}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Open Sell-Ready Screener
          </Link>
        </aside>

        <aside
          aria-label="Short-term rental compliance screener"
          className="rounded-xl border border-primary-500/30 bg-elevated p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-sm font-bold text-fg-primary">
              Hosting on Airbnb or running a short-term rental?
            </h2>
            <p className="text-xs text-fg-secondary">
              Screen your indicative DMS 2015 zoning pathway and see the FY2026/27
              residential-to-commercial municipal rates shock for your property.
            </p>
          </div>
          <Link
            to={strScreenerHref}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-xs font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Open STR Screener
          </Link>
        </aside>

        <PublicScreenerHandoffStrip
          currentRoute="/rates"
          parcelOverride={{
            erf: activeErf || null,
            suburb: activeSuburb || null,
            sg26: activeSg26 || null,
            valuationZar: activeValuationZar ?? null,
          }}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Estimates are advisory only and do not replace official City of Cape Town municipal
            valuation notices.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/terms" className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4">
              Terms of Use
            </Link>
            <Link to="/privacy" className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4">
              Privacy Policy
            </Link>
            <Link to="/paia" className="inline-flex min-h-[44px] items-center text-primary-600 dark:text-primary-400 hover:text-primary-500 dark:hover:text-primary-300 underline underline-offset-4">
              PAIA Manual
            </Link>
          </div>
        </footer>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={dossierTarget.erfNumber}
            suburb={dossierTarget.suburb}
            initialProfile={dossierTarget.initialProfile}
          />
        </Suspense>
      )}
    </div>
  );
};
