/**
 * ============================================================
 * FILE: src/pages/LandDisposalsPage.tsx
 * PURPOSE:
 *   Public route (/land-disposals) exposing CapeWise's live City of
 *   Cape Town municipal land auctions screener under .public-editorial
 *   styling with guest R450 Tier 2 Feasibility Dossier checkout and
 *   Pro/Team deal pipeline conversion.
 *
 * RESPONSIBILITIES:
 *   - Set SEO metadata via useRouteMeta
 *   - Parse and sync q, suburb, method, price, and erf URL search params
 *   - Render breadcrumb, single <h1>, PublicLandDisposalsPanel, and footer links
 *   - Preserve advisory MATR, GV2025, and CoCT Open Data Policy disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public page route ('/land-disposals') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - LandDisposalsPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/planning/PublicLandDisposalsPanel
 *   - @/utils/landDisposalsUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (q, suburb, method, price, erf)
 *   Output: Rendered .public-editorial municipal land auctions screener
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /land-disposals municipal auctions screener.
 *
 * AI AGENT NOTES:
 *   - Keep page lazy-loaded in src/App.tsx so `/` eager JS bundle stays within budget.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Landmark, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  PublicLandDisposalsPanel,
  type LandDisposalsStateSnapshot,
  type PublicLandDisposalsPanelProps,
} from '@/components/planning/PublicLandDisposalsPanel';
import {
  buildLandDisposalsSearchParams,
  parseDisposalPriceBand,
  parseDisposalQueryParam,
} from '@/utils/landDisposalsUrl';

export interface LandDisposalsPageProps {
  /** Optional dependency overrides forwarded to PublicLandDisposalsPanel for tests. */
  loadDisposalsFn?: PublicLandDisposalsPanelProps['loadDisposalsFn'];
  screenParcelFn?: PublicLandDisposalsPanelProps['screenParcelFn'];
}

export const LandDisposalsPage: React.FC<LandDisposalsPageProps> = ({
  loadDisposalsFn,
  screenParcelFn,
}) => {
  useRouteMeta({
    title: 'Cape Town Municipal Land Auctions & Disposals Screener — CapeWise GIS',
    description:
      'Screen live City of Cape Town MATR municipal land disposals by suburb, disposal method, and reserve price with indicative MyCiTi PT2 parking relief, Section 13quat UDZ badges, and sealed feasibility dossiers.',
  });

  const [searchParams, setSearchParams] = useSearchParams();

  const initialQuery = parseDisposalQueryParam(searchParams.get('q'));
  const initialSuburb = parseDisposalQueryParam(searchParams.get('suburb')) || 'all';
  const initialMethod = parseDisposalQueryParam(searchParams.get('method')) || 'all';
  const initialPriceBand = parseDisposalPriceBand(searchParams.get('price'));
  const initialErf = parseDisposalQueryParam(searchParams.get('erf'));

  const handleStateChange = useCallback(
    (state: LandDisposalsStateSnapshot) => {
      const nextParams = buildLandDisposalsSearchParams({
        q: state.q,
        suburb: state.suburb,
        method: state.method,
        price: state.price,
        erf: state.erf,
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
        className="mb-8 max-w-6xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Land Disposals</span>
      </nav>

      <div className="max-w-6xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Landmark className="w-4 h-4" aria-hidden="true" />
            Live CoCT MATR Auction Board · Free Public Screener
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Municipal Land Auctions Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Browse live City of Cape Town MATR land disposals by suburb, disposal method, and
            reserve price band. Preview free indicative MyCiTi PT2 parking relief and Section
            13quat UDZ tax signals, or order a sealed feasibility dossier before auction day.
          </p>
        </header>

        <PublicLandDisposalsPanel
          initialQuery={initialQuery}
          initialSuburb={initialSuburb}
          initialMethod={initialMethod}
          initialPriceBand={initialPriceBand}
          initialErf={initialErf}
          onStateChange={handleStateChange}
          loadDisposalsFn={loadDisposalsFn}
          screenParcelFn={screenParcelFn}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            City of Cape Town Open Data Policy attribution applies. All MATR and GV2025 indicators
            are advisory only and do not replace official municipal auction packs or title deeds.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second Dwelling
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

export default LandDisposalsPage;
