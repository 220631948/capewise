/**
 * ============================================================
 * FILE: src/pages/PrivacyPage.tsx
 * PURPOSE:
 *   Public privacy policy page implementing POPIA Section 18 transparency
 *   disclosures, data subject rights (including right to object under
 *   Section 11(3) and Section 69), Information Regulator (South Africa)
 *   complaint particulars, and the complete POPIA Section 72 cross-border
 *   processing register.
 *
 * RESPONSIBILITIES:
 *   - Render Responsible Party legal identity, CIPC number, physical address,
 *     and Information Officer contact from centralized statutoryLegalConfig
 *   - List data categories collected, retention periods, and deletion mechanics
 *   - Disclose mandatory vs. voluntary fields (POPIA Section 18(1)(d)-(e))
 *   - Disclose data subject rights including right to object (Section 11(3)/69)
 *     and Information Regulator complaint channels (Section 18(1)(h)(v))
 *   - List all active Section 72 processors (including Azure, Firebase,
 *     Firestore, Gemini, Algolia, GA4, Sentry, PayFast, Stripe, BigQuery, Resend)
 *   - Provide clear links back to Home (/), PAIA Manual (/paia), Terms (/terms),
 *     and Support (/support)
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/privacy') under PublicLayout; legal & trust disclosure page.
 *
 * KEY ELEMENTS:
 *   - PrivacyPage (exported component, accepts optional statutoryConfig for tests)
 *   - POPIA Section 18 Responsible Party & Mandatory/Voluntary disclosures
 *   - POPIA Section 72 Cross-Border Processing Register table
 *   - Information Regulator (South Africa) complaint details
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useRouteMeta
 *   - @/config/statutoryLegalConfig
 *   - @/components/ui/Badge, @/components/ui/Table
 *
 * DATA FLOW:
 *   Input: optional statutoryConfig prop (defaults to getStatutoryLegalConfig()).
 *   Output: rendered POPIA privacy policy page.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Centralized Responsible Party / Information Officer particulars
 *     from statutoryLegalConfig, added POPIA Section 18 mandatory/voluntary,
 *     right-to-object, and Information Regulator disclosures, removed the
 *     contradictory no-third-parties row, and added Sentry, PayFast, Stripe,
 *     BigQuery, and Resend to the Section 72 cross-border register.
 *   - 2026-11-30: Replaced page-owned <main id="main-content"> with <div>;
 *     PublicLayout owns the sole top-level <main> landmark.
 *   - 2026-11-07: Elevated text-surface-500/400 to text-surface-300/200 for WCAG 2.2 AA contrast.
 *   - 2026-11-04: Created public privacy policy page.
 *
 * AI AGENT NOTES:
 *   - Keep Section numbers spelled out (never use §N shorthand).
 *   - Never hardcode placeholder CIPC numbers, fake VAT numbers, or unverified personal emails.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Badge } from '@/components/ui/Badge';
import { Table, TableHead } from '@/components/ui/Table';
import {
  getStatutoryLegalConfig,
  INFORMATION_REGULATOR_SA,
  type StatutoryLegalConfig,
} from '@/config/statutoryLegalConfig';
import { ShieldCheck, Mail, Clock, Trash2, ExternalLink, Link as LinkIcon, Building2, Scale } from 'lucide-react';

export interface PrivacyPageProps {
  statutoryConfig?: StatutoryLegalConfig;
}

export const PrivacyPage: React.FC<PrivacyPageProps> = ({ statutoryConfig }) => {
  const legal = statutoryConfig ?? getStatutoryLegalConfig();

  useRouteMeta({
    title: 'Privacy Policy — CapeWise GIS',
    description:
      'POPIA Section 18 and Section 72 privacy notice for CapeWise: Responsible Party details, data categories, mandatory vs. voluntary fields, right to object, Information Regulator contacts, and cross-border processors.',
  });

  return (
    <div className="min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-3xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-6 items-center gap-1 py-1 hover:text-surface-100 transition-colors target-min-24 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Privacy</span>
      </nav>

      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-3">
          <Badge variant="success" className="gap-2 px-3 py-1.5 text-xs font-semibold tracking-wide uppercase">
            <ShieldCheck className="w-4 h-4" />
            Public Privacy Policy
          </Badge>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Privacy &amp; Your Data
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            CapeWise is an urban property intelligence platform for Cape Town and the Western
            Cape. This notice is published in accordance with Section 18 and Section 72 of the
            Protection of Personal Information Act, 2013 (Act No. 4 of 2013) (POPIA) so you know
            what we collect, why we collect it, who receives it, and how to exercise your rights.
          </p>
        </header>

        {/* Responsible Party & Information Officer (POPIA Section 18(1)(b)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-primary-400 shrink-0" />
            <h2 className="text-xl font-bold text-surface-50">
              Responsible Party &amp; Information Officer (POPIA Section 18)
            </h2>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Responsible Party (Legal Entity)
              </dt>
              <dd className="mt-1 text-surface-100 font-medium">
                {legal.entityName ?? 'Pending environment configuration — see Support'}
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
                Registered Physical Address
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.physicalAddress ?? 'Cape Town, Western Cape, Republic of South Africa (full street address pending environment configuration)'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Information Officer
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.informationOfficerName ?? 'Designated Information Officer (pending environment configuration)'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Information Officer Contact
              </dt>
              <dd className="mt-1 text-surface-100 break-all">
                {legal.informationOfficerEmail ? (
                  <a
                    href={`mailto:${legal.informationOfficerEmail}`}
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    {legal.informationOfficerEmail}
                  </a>
                ) : (
                  <Link
                    to="/support"
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    Contact via Support &amp; FAQ
                  </Link>
                )}
                {legal.informationOfficerPhone ? (
                  <span className="block text-xs text-surface-300 mt-0.5">
                    Tel: {legal.informationOfficerPhone}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>
        </section>

        {/* Data categories */}
        <section className="space-y-6">
          <h2 className="text-xl font-bold text-surface-50">What we collect</h2>
          <div className="space-y-4">
            <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-state-success">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-semibold text-surface-200">Firebase Auth profile</h3>
                  <p className="text-sm text-surface-300">
                    Email address, display name, and workspace role (Platform Administrator, Workspace Administrator, or Property Analyst). Collected when you sign in.
                  </p>
                  <p className="text-xs text-surface-300 mt-1">
                    <strong>Retained:</strong> Until you delete your account.{' '}
                    <strong>Deleted:</strong> via account deletion (see below).
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-state-success">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-semibold text-surface-200">Map &amp; view preferences</h3>
                  <p className="text-sm text-surface-300">
                    View state (latitude, longitude, zoom), base map, theme, layer opacities. Stored in Firestore under <code className="font-mono text-surface-200">userPreferences/{'uid'}</code>.
                  </p>
                  <p className="text-xs text-surface-300 mt-1">
                    <strong>Retained:</strong> Until you delete your account or clear preferences.{' '}
                    <strong>Deleted:</strong> via account deletion or sign-out.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-state-success">
                  <LinkIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-semibold text-surface-200">Parcels you search &amp; commercial dossier orders</h3>
                  <p className="text-sm text-surface-300">
                    Erf numbers and parcel queries you look up on the map, plus buyer email, billing reference, and cryptographic seal identifiers when you purchase a paid dossier or workspace subscription.
                  </p>
                  <p className="text-xs text-surface-300 mt-1">
                    <strong>Retained:</strong> Map search history is session-only unless saved to a project or bookmark; tax invoice and transaction ledger records are retained for 5 years as required by the Tax Administration Act, 2011.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-state-success">
                  <ExternalLink className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-semibold text-surface-200">Datasets you upload</h3>
                  <p className="text-sm text-surface-300">
                    Custom spatial files you upload via the data import flow. Stored in your private Azure Blob container path ({'users/{uid}/'}), accessed via short-lived SAS tokens.
                  </p>
                  <p className="text-xs text-surface-300 mt-1">
                    <strong>Retained:</strong> Until you delete the file or your account.{' '}
                    <strong>Deleted:</strong> via the upload manager or account deletion.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Mandatory vs Voluntary Information (POPIA Section 18(1)(d)-(e)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            Mandatory vs. Voluntary Information (POPIA Section 18(1)(d) and Section 18(1)(e))
          </h2>
          <div className="space-y-3 text-sm text-surface-300 leading-relaxed">
            <p>
              <strong className="text-surface-100">Mandatory information:</strong> Your email address
              and authentication credentials are required to create and secure an account. For paid
              property dossiers or subscriptions, your buyer email address, target erf number, and
              payment confirmation metadata are mandatory so our payment processor can complete the
              transaction and we can deliver your receipt and 24-hour sealed dossier download link.
              If you choose not to provide mandatory information, we cannot create an account,
              resolve your parcel, or complete a paid transaction.
            </p>
            <p>
              <strong className="text-surface-100">Voluntary information:</strong> Display name,
              saved map preferences, bookmarks, watchlists, custom uploaded spatial datasets, and
              optional product analytics consent (denied by default) are strictly voluntary. Declining
              voluntary fields does not prevent access to core municipal parcel tools or paid dossiers.
            </p>
          </div>
        </section>

        {/* Deletion & Data Subject Rights (POPIA Section 11(3), Section 23, Section 24, Section 69) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-state-error/20 flex items-center justify-center shrink-0 text-state-error">
              <Trash2 className="w-4 h-4" />
            </div>
            <div className="space-y-3">
              <h2 className="text-xl font-bold text-surface-50">
                Your Rights, Right to Object &amp; Deleting Your Data
              </h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                Under POPIA you have the right to request confirmation and access to your personal
                information (Section 23), request correction or deletion of inaccurate or excessive
                records (Section 24), withdraw consent at any time, and <strong className="text-surface-100">object to the processing of your personal information</strong> on reasonable grounds (Section 11(3)(a)) or at any time for purposes of direct marketing by unsolicited electronic communications (Section 11(3)(b) and Section 69).
              </p>
              <p className="text-sm text-surface-300 leading-relaxed">
                You can delete your account at any time from your profile settings. Account deletion
                removes your Firebase Auth profile, stored map preferences, saved projects, bookmarks,
                and uploaded datasets. Statutory tax and billing ledger entries are retained only for
                the period mandated by South African tax legislation.
              </p>
              <p className="text-xs text-surface-300">
                To exercise your right to object, access, or delete data, contact our Information Officer
                or visit{' '}
                <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                  Support &amp; FAQ
                </Link>
                .
              </p>
            </div>
          </div>
        </section>

        {/* Third parties */}
        <section className="space-y-6">
          <h2 id="privacy-data-recipients-heading" className="text-xl font-bold text-surface-50">
            Who receives your data
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            We do not sell or rent your personal information to advertisers or data brokers. Personal
            information is shared strictly with the operational operators and payment processors listed
            below and in the complete POPIA Section 72 Cross-Border Processing Register.
          </p>
          <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
            <Table disableWrapper aria-labelledby="privacy-data-recipients-heading" className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-surface-800">
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">Recipient</TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">What is shared</TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">Purpose</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                <tr>
                  <td className="py-3 text-surface-200 font-mono">City of Cape Town open data</td>
                  <td className="py-3 text-surface-300">Nothing from you</td>
                  <td className="py-3 text-surface-300">Read-only municipal layers (parcels, zoning, valuation) served to all users.</td>
                </tr>
                <tr>
                  <td className="py-3 text-surface-200 font-mono">Azure Blob Storage</td>
                  <td className="py-3 text-surface-300">Only datasets you choose to upload</td>
                  <td className="py-3 text-surface-300">Private storage under <code className="font-mono text-surface-200">users/{'uid'}/</code>; accessed via short-lived SAS tokens.</td>
                </tr>
                <tr>
                  <td className="py-3 text-surface-200 font-mono">Payment &amp; transactional operators (PayFast, Stripe, Resend)</td>
                  <td className="py-3 text-surface-300">Buyer email, order reference, and transaction amount</td>
                  <td className="py-3 text-surface-300">Secure payment processing, subscription billing, receipt delivery, and 24-hour dossier download links.</td>
                </tr>
                <tr>
                  <td className="py-3 text-surface-200 font-mono">Infrastructure, analytics &amp; reliability operators (Firebase, Firestore, BigQuery, Sentry, GA4, Gemini, Algolia)</td>
                  <td className="py-3 text-surface-300">Minimum scoped operational data (PII scrubbed before AI inference; GA4 denied unless consented)</td>
                  <td className="py-3 text-surface-300">Authentication, workspace persistence, spatial analytics, error monitoring, and parcel search — detailed in the Section 72 register below.</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </section>

        {/* POPIA Section 72 Cross-Border Transfers */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            POPIA Section 72 Cross-Border Processing Register
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Where cloud infrastructure or specialized operators process personal information outside the
            Republic of South Africa, transfers are governed by Section 72 of POPIA through binding
            operator agreements, Data Processing Addenda (DPAs), Standard Contractual Clauses, and
            technical safeguards including TLS encryption in transit and server-side PII scrubbing.
            Analytics and marketing cookies are denied by default, and no personal information is
            processed for automated profiling without your explicit consent.
          </p>

          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.2 SC 2.1.1 scrollable-region-focusable requires keyboard focus on overflow-x-auto table containers */}
          <div tabIndex={0} role="region" aria-label="POPIA Section 72 Cross-Border Processing Register" className="bg-surface-900 border border-surface-800 rounded-xl p-5 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
            <h3 id="popia-cross-border-register-heading" className="text-sm font-semibold text-surface-100 mb-3">
              Active Operators &amp; Cross-Border Safeguards
            </h3>
            <Table disableWrapper aria-labelledby="popia-cross-border-register-heading" className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-surface-800">
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">Processor / Service</TableHead>
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">Hosting Region</TableHead>
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">Data Scope</TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">Section 72 Safeguard</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Azure App Service &amp; Blob Storage</td>
                  <td className="py-2.5 pr-3 text-surface-300">Azure East US</td>
                  <td className="py-2.5 pr-3 text-surface-300">API runtime logs &amp; user-uploaded spatial files</td>
                  <td className="py-2.5 text-surface-300">Microsoft DPA / Standard Contractual Clauses &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Firebase Authentication</td>
                  <td className="py-2.5 pr-3 text-surface-300">us-west2 (Google Cloud)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Sign-in identity &amp; verified role claims</td>
                  <td className="py-2.5 text-surface-300">Google Cloud Data Processing Addendum &amp; adequate protection</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Cloud Firestore</td>
                  <td className="py-2.5 pr-3 text-surface-300">asia-southeast1 (Google Cloud)</td>
                  <td className="py-2.5 pr-3 text-surface-300">User preferences, saved dossiers &amp; org memberships</td>
                  <td className="py-2.5 text-surface-300">Tenant-scoped rules &amp; Google Cloud DPA</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google BigQuery</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud multi-region</td>
                  <td className="py-2.5 pr-3 text-surface-300">Aggregated spatial &amp; municipal analytics datasets</td>
                  <td className="py-2.5 text-surface-300">Google Cloud DPA, IAM least-privilege &amp; encryption at rest</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Gemini API</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud global endpoints</td>
                  <td className="py-2.5 pr-3 text-surface-300">Scrubbed parcel attributes only (via <code className="font-mono text-surface-200">scrubParcelData</code>)</td>
                  <td className="py-2.5 text-surface-300">Owner/contact PII stripped server-side before inference</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">PayFast</td>
                  <td className="py-2.5 pr-3 text-surface-300">South Africa</td>
                  <td className="py-2.5 pr-3 text-surface-300">Buyer email, ZAR amount, subscription &amp; dossier order references</td>
                  <td className="py-2.5 text-surface-300">Domestic SA processor; PCI-DSS Level 1 &amp; POPIA operator terms</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Stripe</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States / European Union</td>
                  <td className="py-2.5 pr-3 text-surface-300">Buyer email &amp; payment session metadata (where enabled)</td>
                  <td className="py-2.5 text-surface-300">PCI-DSS Level 1, Stripe DPA &amp; Standard Contractual Clauses</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Resend</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States / European Union</td>
                  <td className="py-2.5 pr-3 text-surface-300">Recipient email address for transactional receipts &amp; download links</td>
                  <td className="py-2.5 text-surface-300">Resend DPA, Standard Contractual Clauses &amp; TLS transport</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Sentry</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States / European Union</td>
                  <td className="py-2.5 pr-3 text-surface-300">Sanitized runtime error diagnostics &amp; stack traces (env-gated)</td>
                  <td className="py-2.5 text-surface-300">Sentry DPA, Standard Contractual Clauses &amp; PII scrubbing</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Algolia Search</td>
                  <td className="py-2.5 pr-3 text-surface-300">Managed search cluster</td>
                  <td className="py-2.5 pr-3 text-surface-300">Non-personal parcel search index queries</td>
                  <td className="py-2.5 text-surface-300">Contractual DPA; search queries excluded from personal profiles</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Analytics (GA4)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud (opt-in only)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Aggregated telemetry only after explicit consent</td>
                  <td className="py-2.5 text-surface-300">Denied by default under POPIA consent controls</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </section>

        {/* Information Regulator Complaint Details (POPIA Section 18(1)(h)(v)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-primary-400">
              <Scale className="w-4 h-4" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-surface-50">
                Lodging a Complaint with the Information Regulator
              </h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                If you believe your personal information has been processed unlawfully or your request
                was not resolved satisfactorily, you have the right under Section 18(1)(h)(v) and
                Section 74 of POPIA to lodge a complaint with the{' '}
                <strong className="text-surface-100">{INFORMATION_REGULATOR_SA.name}</strong>:
              </p>
              <ul className="space-y-1 text-xs text-surface-300 list-disc pl-5">
                <li>
                  <strong className="text-surface-100">Physical Address:</strong>{' '}
                  {INFORMATION_REGULATOR_SA.physicalAddress}
                </li>
                <li>
                  <strong className="text-surface-100">Postal Address:</strong>{' '}
                  {INFORMATION_REGULATOR_SA.postalAddress}
                </li>
                <li>
                  <strong className="text-surface-100">POPIA Complaints Email:</strong>{' '}
                  <a
                    href={`mailto:${INFORMATION_REGULATOR_SA.popiaComplaintsEmail}`}
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    {INFORMATION_REGULATOR_SA.popiaComplaintsEmail}
                  </a>
                </li>
                <li>
                  <strong className="text-surface-100">General Enquiries:</strong>{' '}
                  <a
                    href={`mailto:${INFORMATION_REGULATOR_SA.generalEnquiriesEmail}`}
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    {INFORMATION_REGULATOR_SA.generalEnquiriesEmail}
                  </a>
                </li>
                <li>
                  <strong className="text-surface-100">Website:</strong>{' '}
                  <a
                    href={INFORMATION_REGULATOR_SA.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                  >
                    {INFORMATION_REGULATOR_SA.websiteUrl}
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Contact */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 flex items-start gap-3">
          <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-primary-400">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-surface-50">Questions &amp; PAIA / Access Requests</h2>
            <p className="text-sm text-surface-300 mt-1">
              Review our{' '}
              <Link to="/paia" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                PAIA Section 51 Manual
              </Link>
              ,{' '}
              <Link to="/terms" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Terms of Use
              </Link>
              , or visit{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ
              </Link>{' '}
              to submit an access, correction, objection, or deletion request.
            </p>
          </div>
        </section>

        <p className="text-xs text-surface-300 font-mono text-center">
          {legal.entityName ?? 'CapeWise Urban Property Intelligence'} &middot; Effective date: {legal.effectiveDate}
        </p>
      </div>
    </div>
  );
};
