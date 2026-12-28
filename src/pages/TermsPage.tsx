/**
 * ============================================================
 * FILE: src/pages/TermsPage.tsx
 * PURPOSE:
 *   Public Terms of Use, ECTA Section 43(1) supplier & electronic transaction
 *   disclosures, ECTA Section 44 cooling-off and digital-delivery refund terms,
 *   and CPA Section 41 clarity & statutory advisory disclaimers for CapeWise GIS.
 *
 * RESPONSIBILITIES:
 *   - Remove pre-launch draft notice when statutoryLegalConfig is valid
 *   - Render ECTA Section 43(1) supplier identity, CIPC number, domicilium
 *     citandi et executandi, VAT registration number, VAT-inclusive ZAR pricing,
 *     payment security details, and Section 43(2) pre-payment order review right
 *   - State ECTA Section 44 cooling-off period and digital-delivery refund terms
 *   - State CPA Section 41 clear advisory/non-reliance boundaries for rates, zoning, and AI output
 *   - Route support/legal enquiries to /support and link /privacy and /paia
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/terms') under PublicLayout; static legal/trust page.
 *
 * KEY ELEMENTS:
 *   - TermsPage (exported component, accepts optional statutoryConfig for tests)
 *   - ECTA Section 43(1) Supplier Particulars & Payment Security section
 *   - ECTA Section 44 Cooling-Off & Digital-Delivery Refund Terms section
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/config/statutoryLegalConfig
 *
 * DATA FLOW:
 *   Input: optional statutoryConfig prop (defaults to getStatutoryLegalConfig()).
 *   Output: rendered Terms of Use page.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Backed supplier identity, domicilium, and VAT particulars by
 *     statutoryLegalConfig, removed pre-launch draft banner when valid, and
 *     added ECTA Section 43(1) payment security and Section 44 cooling-off/refund terms.
 *   - 2026-11-11: Initial pre-launch draft created for Slice 1A legal readiness.
 *
 * AI AGENT NOTES:
 *   - Keep Section 43, Section 44, and Section 41 spelled out (avoid §N shorthand).
 *   - Never invent CIPC registration numbers, VAT numbers, or personal emails.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { Scale, AlertTriangle, Info, ArrowRight, Link as LinkIcon, ShieldCheck } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  getStatutoryLegalConfig,
  type StatutoryLegalConfig,
} from '@/config/statutoryLegalConfig';

export interface TermsPageProps {
  statutoryConfig?: StatutoryLegalConfig;
}

export const TermsPage: React.FC<TermsPageProps> = ({ statutoryConfig }) => {
  const legal = statutoryConfig ?? getStatutoryLegalConfig();

  useRouteMeta({
    title: 'Terms of Use — CapeWise GIS',
    description:
      'CapeWise Terms of Use, ECTA Section 43 supplier and payment security disclosures, ECTA Section 44 cooling-off and refund terms, and CPA Section 41 statutory property intelligence disclaimers.',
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
            Terms of Use &amp; Statutory Disclosures
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Terms of Use
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Governing access to CapeWise urban property intelligence tools, paid property dossiers,
            monthly ZAR workspace subscriptions, municipal rates estimators, and spatial analytics
            across Cape Town and the Western Cape.
          </p>
        </header>

        {!legal.isComplete && (
          <div
            role="note"
            aria-label="Statutory Configuration Notice"
            className="flex items-start gap-3 rounded-xl border border-state-warning-border bg-state-warning-bg p-4 text-sm text-state-warning"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 text-state-warning mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-state-warning">
                Statutory Entity Particulars Pending Environment Configuration
              </p>
              <p className="text-xs leading-relaxed text-state-warning/90">
                Supplier legal particulars are loaded from validated deployment environment variables.
                Configure all required statutory environment variables before enabling production
                paid checkouts.
              </p>
            </div>
          </div>
        )}

        {/* Section 1: ECTA Section 43(1) Supplier Particulars & Payment Security */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            1. ECTA Section 43(1) Supplier Identity, Domicilium &amp; Payment Security
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            In compliance with Section 43(1) of the Electronic Communications and Transactions Act,
            2002 (Act No. 25 of 2002) (ECTA), the following supplier particulars, pricing terms, and
            payment security safeguards apply to all electronic transactions concluded on CapeWise:
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg border border-surface-800 bg-surface-950 p-4 text-sm">
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Full Supplier Legal Name
              </dt>
              <dd className="mt-1 text-surface-100 font-medium">
                {legal.entityName ?? 'Pending environment configuration'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                CIPC Registration Number
              </dt>
              <dd className="mt-1 text-surface-100 font-mono">
                {legal.cipcNumber ?? 'Pending environment configuration'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Physical Address &amp; Domicilium Citandi et Executandi
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.physicalAddress ?? 'Cape Town, Western Cape, Republic of South Africa (full street address pending environment configuration)'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                SARS VAT Registration Number
              </dt>
              <dd className="mt-1 text-surface-100 font-mono">
                {legal.vatNumber ?? 'Not VAT registered / pending configuration'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Statutory Notice &amp; Support Email
              </dt>
              <dd className="mt-1 text-surface-100 break-all">
                {legal.supportEmail ? (
                  <a
                    href={`mailto:${legal.supportEmail}`}
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    {legal.supportEmail}
                  </a>
                ) : (
                  <Link
                    to="/support"
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    Support &amp; FAQ
                  </Link>
                )}
              </dd>
            </div>
          </dl>

          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Full VAT-Inclusive ZAR Pricing:</strong> All
              one-time property dossiers (Tier 1 R199 and Tier 2 R450) and monthly workspace
              subscriptions are quoted in South African Rand (ZAR), inclusive of 15% South African
              VAT where VAT registration is active, with no hidden surcharge.
            </li>
            <li>
              <strong className="text-surface-100">Payment Security Procedures:</strong> Payments are
              processed over TLS-encrypted connections via PCI-DSS Level 1 certified payment gateways
              (PayFast and, where enabled, Stripe). CapeWise never collects, processes, or stores raw
              payment card numbers or CVV codes on its servers.
            </li>
            <li>
              <strong className="text-surface-100">Pre-Payment Order Review (ECTA Section 43(2)):</strong>{' '}
              Before redirecting to the payment gateway, every paid dossier and subscription checkout
              presents a complete order summary allowing you to review total VAT-inclusive ZAR
              pricing, correct any input errors, or cancel the transaction prior to payment.
            </li>
            <li>
              <strong className="text-surface-100">Delivery &amp; Record of Transaction:</strong>{' '}
              Paid sealed dossiers are delivered electronically via a 24-hour authenticated download
              link and receipt sent to your buyer email address. Subscription invoices and receipts
              remain downloadable inside Workspace Settings.
            </li>
            <li>
              <strong className="text-surface-100">Acceptable Use:</strong> Users may not circumvent
              authentication, scrape private tenant records, overload public tile proxies, or strip
              required upstream open-data attributions.
            </li>
          </ul>
        </section>

        {/* Section 2: ECTA Section 44 Cooling-Off & Digital-Delivery Refund Terms */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-state-success shrink-0" />
            <h2 className="text-xl font-bold text-surface-50">
              2. ECTA Section 44 Cooling-Off Period &amp; Digital-Delivery Refund Policy
            </h2>
          </div>
          <p className="text-sm text-surface-300 leading-relaxed">
            In accordance with Section 44 of ECTA, consumers who conclude an electronic transaction
            are entitled to cancel the transaction without reason and without penalty within{' '}
            <strong className="text-surface-100">7 calendar days</strong> after the date of receipt
            of the goods or conclusion of the service agreement, and to receive a full refund within{' '}
            <strong className="text-surface-100">30 days</strong> of cancellation (Section 44(3)),
            subject to the statutory exclusions in Section 42(2) of ECTA.
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Immediately Delivered Sealed Digital Dossiers:</strong>{' '}
              Paid property dossiers are bespoke, cryptographically sealed digital records generated
              on demand for your specified erf number. Once the sealed PDF dossier has been generated
              and downloaded, the digital service is deemed performed. If a dossier fails to generate,
              contains a verified technical delivery defect, or cannot be downloaded within the 24-hour
              window due to a platform fault, we will re-issue the download link or issue a full ZAR
              refund upon request via{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ
              </Link>
              .
            </li>
            <li>
              <strong className="text-surface-100">Monthly ZAR Workspace Subscriptions:</strong>{' '}
              You may cancel recurring auto-renewal at any time from Workspace Settings &rarr; Billing
              &amp; Plans. Cancellation stops future billing at the end of the current paid billing
              period. New subscribers who have not consumed paid export quota may exercise their
              7-day Section 44 cooling-off cancellation for a full refund.
            </li>
          </ul>
        </section>

        {/* Section 3: CPA Section 41 Advisory Disclaimer */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">
            3. Statutory, Valuation &amp; AI Advisory Disclaimer (CPA Section 41)
          </h2>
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

        {/* Section 4: Related Governance Pages */}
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

        <p className="text-xs text-surface-300 font-mono text-center">
          {legal.entityName ?? 'CapeWise Urban Property Intelligence'} &middot; Effective date: {legal.effectiveDate}
        </p>
      </div>
    </div>
  );
};
