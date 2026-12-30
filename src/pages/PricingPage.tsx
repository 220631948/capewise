/**
 * ============================================================
 * FILE: src/pages/PricingPage.tsx
 * PURPOSE:
 *   Public route (/pricing) presenting CapeWise ZAR workspace plans and
 *   single-parcel feasibility dossier pricing under PublicLayout, driven
 *   by the canonical PLAN_CATALOG and PUBLIC_CHECKOUT_MODE truth config.
 *
 * RESPONSIBILITIES:
 *   - Set route title, description, and canonical tag for /pricing
 *   - Render accessible breadcrumb, page h1, PricingSection, and public footer links
 *   - Maintain consistent checkout availability messaging via publicConversionTruth
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/pricing') under PublicLayout. Resolves direct visits to
 *   /pricing with HTTP 200 instead of falling through to NotFoundPage.
 *
 * KEY ELEMENTS:
 *   - PricingPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react (ArrowRight, Tag)
 *   - @/hooks/useRouteMeta
 *   - @/components/landing/PricingSection
 *   - @/config/publicConversionTruth (PUBLIC_CHECKOUT_MODE, type CheckoutMode)
 *
 * DATA FLOW:
 *   Input: optional checkoutModeOverride prop (for testing)
 *   Output: Rendered .public-editorial pricing page
 *
 * AI AGENT NOTES:
 *   - Keep prices sourced solely from PLAN_CATALOG via PricingSection.
 *   - Use semantic role tokens (bg-canvas, bg-elevated, text-fg-primary, text-fg-secondary,
 *     border-border-default) pinned under .public-editorial in src/index.css.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Tag } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { PricingSection } from '@/components/landing/PricingSection';
import {
  PUBLIC_CHECKOUT_MODE,
  type CheckoutMode,
} from '@/config/publicConversionTruth';

export interface PricingPageProps {
  checkoutModeOverride?: CheckoutMode;
}

export const PricingPage: React.FC<PricingPageProps> = ({ checkoutModeOverride }) => {
  const checkoutMode = checkoutModeOverride ?? PUBLIC_CHECKOUT_MODE;

  useRouteMeta({
    title: 'Pricing & ZAR Plans — CapeWise GIS',
    description:
      'Transparent ZAR plans for CapeWise urban property intelligence: Pilot (Free), Pro (R299/mo), Team (R660/mo), Enterprise (R1,990/mo), and single-parcel Cape Town dossiers from R199.',
    canonicalUrl: 'https://capewise.co.za/pricing',
  });

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-2">
        <nav
          aria-label="Breadcrumb"
          className="mb-6 flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-fg-secondary">Pricing</span>
        </nav>

        <header className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Tag className="w-4 h-4" aria-hidden="true" />
            {checkoutMode === 'live_checkout'
              ? 'ZAR Plans · Self-Serve Billing'
              : 'ZAR Plans · Pilot Access Open'}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            CapeWise Pricing &amp; ZAR Plans
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
            {checkoutMode === 'live_checkout'
              ? 'Compare transparent monthly ZAR workspace tiers and single-parcel feasibility dossiers with self-serve PayFast billing.'
              : 'Compare published monthly ZAR workspace tiers and single-parcel feasibility dossiers. Online checkout is not live yet — start on Pilot (Free) or request access by email before any payment is arranged.'}
          </p>
        </header>
      </div>

      <PricingSection checkoutModeOverride={checkoutMode} />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-12">
        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Need a custom municipal or multi-team pilot? Submit your parcel or workspace request by
            email.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/pilot"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Request Pilot Access
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              FY2026/27 Rates Calculator
            </Link>
            <Link
              to="/support"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Support &amp; FAQ
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
};
