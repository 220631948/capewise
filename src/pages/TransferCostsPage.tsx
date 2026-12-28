/**
 * ============================================================
 * FILE: src/pages/TransferCostsPage.tsx
 * PURPOSE:
 *   Public route (/transfer-costs) exposing CapeWise's South African
 *   SARS Transfer Duty, Bond Registration, Conveyancing Fee, and City of
 *   Cape Town FY2026/27 Holding-Cost Calculator under .public-editorial styling.
 *
 * RESPONSIBILITIES:
 *   - Set dedicated SEO title & meta description via useRouteMeta()
 *   - Parse and sync shareable URL query parameters (price, deposit, rate, term, vat, erf, suburb, cat)
 *   - Render TransferCostsCalculatorPanel under PublicLayout
 *   - Provide breadcrumb navigation back to Home and cross-links to /rates and legal pages
 *
 * ARCHITECTURE ROLE:
 *   Public landing page route ('/transfer-costs') mounted under PublicLayout in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - TransferCostsPage
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/transfer/TransferCostsCalculatorPanel
 *   - @/utils/transferCostUrl
 *   - @/utils/transferCostCalculator (SARS_TRANSFER_DUTY_EFFECTIVE_LABEL)
 *
 * DATA FLOW:
 *   Input: Optional URL query params (price, deposit, rate, term, vat, erf, suburb, cat)
 *   Output: Rendered .public-editorial transfer duty & holding cost experience
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created public /transfer-costs route.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens from src/index.css under .public-editorial.
 *   - Keep CPA/statutory disclaimers visible; zero internal governance markers in copy.
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Calculator, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  TransferCostsCalculatorPanel,
  type TransferCostsStateSnapshot,
} from '@/components/transfer/TransferCostsCalculatorPanel';
import {
  buildTransferCostSearchParams,
  parseTransferCostSearchParams,
} from '@/utils/transferCostUrl';
import { SARS_TRANSFER_DUTY_EFFECTIVE_LABEL } from '@/utils/transferCostCalculator';

export const TransferCostsPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Transfer Duty, Bond & Holding Cost Calculator — CapeWise GIS',
    description:
      'Estimate South African SARS transfer duty, conveyancing and bond registration fees, monthly bond repayments, and City of Cape Town FY2026/27 municipal rates before you sign an Offer to Purchase.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const parsed = parseTransferCostSearchParams(searchParams);

  const handleStateChange = useCallback(
    (state: TransferCostsStateSnapshot) => {
      const nextParams = buildTransferCostSearchParams({
        price: state.purchasePriceZar,
        deposit: state.depositZar,
        rate: state.annualInterestRatePct,
        term: state.bondTermYears,
        vat: state.isVatInclusive,
        erf: state.erfNumber ?? null,
        suburb: state.suburb ?? null,
        cat: state.ratesCategory,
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
        className="mb-8 max-w-5xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-primary">Transfer &amp; Holding Costs</span>
      </nav>

      <div className="max-w-5xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Calculator className="w-4 h-4" aria-hidden="true" />
            Free Pre-Offer Buyer Tool · {SARS_TRANSFER_DUTY_EFFECTIVE_LABEL}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Cape Town Transfer Duty &amp; Holding Cost Calculator
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-3xl">
            Estimate upfront cash required for South African SARS transfer duty, conveyancing and
            bond registration fees, and Deeds Office levies alongside your monthly bond repayment
            and City of Cape Town FY2026/27 municipal property rates.
          </p>
        </header>

        <TransferCostsCalculatorPanel
          initialPriceZar={parsed.price}
          initialDepositZar={parsed.deposit}
          initialInterestRatePct={parsed.rate}
          initialBondTermYears={parsed.term}
          initialVatInclusive={parsed.vat}
          initialCategory={parsed.cat}
          initialErf={parsed.erf}
          initialSuburb={parsed.suburb}
          onStateChange={handleStateChange}
        />

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Need municipal rates and meter-size breakdowns only?{' '}
            <Link
              to="/rates"
              className="inline-prose-link text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Open the CoCT FY2026/27 Rates Calculator
            </Link>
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
