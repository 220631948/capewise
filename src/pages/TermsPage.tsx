/**
 * ============================================================
 * FILE: src/pages/TermsPage.tsx
 * PURPOSE:
 *   Public Terms of Use, ECTA Section 43 disclosures, and CPA Section 41
 *   clarity & statutory advisory disclaimers for CapeWise GIS.
 *
 * RESPONSIBILITIES:
 *   - Display explicit pre-launch draft legal notice without fabricated CIPC or email details
 *   - State ECTA Section 43 electronic transaction disclosures
 *   - State CPA Section 41 clear advisory/non-reliance boundaries for rates, zoning, and AI output
 *   - Route support/legal enquiries to /support and link /privacy and /paia
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/terms') under PublicLayout; static legal/trust page.
 *
 * KEY ELEMENTS:
 *   - TermsPage (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: none. Output: static Terms of Use page.
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial pre-launch draft created for Slice 1A legal readiness.
 *
 * AI AGENT NOTES:
 *   - Keep Section 43 and Section 41 spelled out (avoid numeric symbol shorthand).
 *   - Never invent CIPC registration numbers or email addresses; route via /support.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { Scale, AlertTriangle, Info, ArrowRight, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const TermsPage: React.FC = () => {
  useRouteMeta({
    title: 'Terms of Use — CapeWise GIS',
    description:
      'CapeWise Terms of Use, ECTA Section 43 electronic service disclosures, and CPA Section 41 statutory property intelligence disclaimers.',
  });

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-3xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Terms of Use</span>
      </nav>

      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Scale className="w-4 h-4" />
            Terms of Use &amp; Statutory Boundaries
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Terms of Use
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Governing access to CapeWise urban property intelligence tools, municipal rates estimators,
            and spatial analytics across Cape Town and the Western Cape.
          </p>
        </header>

        <div
          role="note"
          aria-label="Pre-Launch Draft Notice"
          className="flex items-start gap-3 rounded-xl border border-state-warning-border bg-state-warning-bg p-4 text-sm text-state-warning"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 text-state-warning mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-state-warning">
              Pre-Launch Draft (Not Legal Advice — Pending Legal Review)
            </p>
            <p className="text-xs leading-relaxed text-state-warning/90">
              CapeWise is currently operating in pre-launch evaluation. Formal corporate registration
              particulars, billing terms, and commercial SLA schedules will be finalised before paid
              subscriptions launch.
            </p>
          </div>
        </div>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">1. Statutory, Valuation &amp; AI Advisory Disclaimer</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            In line with Section 41 of the Consumer Protection Act, 2008 (CPA), all municipal property
            rates figures, development bulk envelopes, spatial analyses, and AI-assisted research summaries
            displayed on CapeWise are decision-support estimates only.
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Not Official Certificates:</strong> Outputs do not
              replace official City of Cape Town valuation roll notices, Section 78 objection rulings,
              Surveyor-General diagrams, conveyancing title searches, or formal zoning certificates.
            </li>
            <li>
              <strong className="text-surface-100">Advisory AI Output:</strong> Where generative AI
              summaries appear, they are advisory-only and must be independently verified against
              primary municipal documents before financial or legal reliance.
            </li>
            <li>
              <strong className="text-surface-100">Simulated / Fixture Notice:</strong> Any clearly marked
              demo or fixture dataset is excluded from real market evidence and cannot be used for
              formal valuation or transaction underwriting.
            </li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">2. ECTA Section 43 Electronic Service Disclosures</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            In compliance with Section 43 of the Electronic Communications and Transactions Act, 2002
            (ECTA), service scope, open-data provenance, and user-support channels are documented openly
            prior to registration or paid commitment:
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Primary Place of Operation:</strong> Cape Town, Western
              Cape, Republic of South Africa.
            </li>
            <li>
              <strong className="text-surface-100">Support &amp; Notice Channel:</strong> All enquiries,
              dispute notices, and data requests may be lodged via the{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ page
              </Link>
              .
            </li>
            <li>
              <strong className="text-surface-100">Acceptable Use:</strong> Users may not circumvent
              authentication, scrape private tenant records, overload public tile proxies, or strip
              required upstream open-data attributions.
            </li>
          </ul>
        </section>

        <section id="refunds" className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">3. Refund &amp; Cancellation Terms</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            For single-parcel commercial dossiers and recurring workspace subscriptions, electronic
            cancellation and refund requests are handled in line with the Electronic Communications
            and Transactions Act (ECTA) and the Consumer Protection Act (CPA):
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Single-Parcel Dossiers:</strong> If a generated
              dossier fails to deliver or contains a verified technical defect, lodge a refund
              request via the{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ page
              </Link>{' '}
              with your order reference.
            </li>
            <li>
              <strong className="text-surface-100">Recurring Subscriptions:</strong> Workspace
              administrators may cancel auto-renewal at any time from Billing Settings; access
              continues until the end of the current paid billing period.
            </li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 flex items-start gap-3">
          <Info className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" />
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-surface-50">4. Related Governance Pages</h2>
            <p className="text-sm text-surface-300 leading-relaxed">
              Review how personal information is handled in our{' '}
              <Link to="/privacy" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link to="/paia" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                PAIA Section 51 Manual
              </Link>
              .
            </p>
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-surface-800 border border-surface-700 px-4 py-2 text-sm font-medium text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Open CoCT Municipal Rates Calculator
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
};
