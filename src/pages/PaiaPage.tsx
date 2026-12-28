/**
 * ============================================================
 * FILE: src/pages/PaiaPage.tsx
 * PURPOSE:
 *   Public Promotion of Access to Information Act (PAIA) Section 51(1)
 *   and POPIA transparency manual page.
 *
 * RESPONSIBILITIES:
 *   - Render complete PAIA Section 51(1) statutory manual sections:
 *     contact details & Information Officer (Section 51(1)(a)),
 *     Section 10 Regulator Guide (Section 51(1)(b)(i)),
 *     records automatically available (Section 51(1)(b)(ii) / Section 52),
 *     applicable legislation (Section 51(1)(b)(iii)),
 *     schedule of records available on request (Section 51(1)(b)(iv)),
 *     POPIA processing & information security measures (Section 51(1)(c)),
 *     and Form 2, Form 3, and prescribed fee procedures (Section 53 / Section 54)
 *   - Remove pre-launch draft notice when statutoryLegalConfig is valid
 *   - Never fabricate CIPC numbers or personal emails when env config is unset
 *   - Link cleanly to Privacy Policy (/privacy), Terms (/terms), Support (/support), and Home (/)
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/paia') under PublicLayout; static legal/statutory manual page.
 *
 * KEY ELEMENTS:
 *   - PaiaPage (exported component, accepts optional statutoryConfig for tests)
 *   - Accessible on-request record schedule table (<Table> + <TableHead>)
 *   - Form 2, Form 3, and prescribed fee guidance
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/config/statutoryLegalConfig
 *   - @/components/ui/Table
 *
 * DATA FLOW:
 *   Input: optional statutoryConfig prop (defaults to getStatutoryLegalConfig()).
 *   Output: rendered PAIA Section 51(1) manual page.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Expanded to complete PAIA Section 51(1) manual backed by
 *     statutoryLegalConfig and removed pre-launch draft banner when valid.
 *   - 2026-11-11: Initial pre-launch draft created for Slice 1A legal readiness.
 *
 * AI AGENT NOTES:
 *   - Keep Section numbers spelled out (avoid §N numeric symbol shorthand).
 *   - Never invent CIPC registration numbers or email addresses.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { FileText, AlertTriangle, ShieldCheck, ArrowRight, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Table, TableHead } from '@/components/ui/Table';
import {
  getStatutoryLegalConfig,
  INFORMATION_REGULATOR_SA,
  type StatutoryLegalConfig,
} from '@/config/statutoryLegalConfig';

export interface PaiaPageProps {
  statutoryConfig?: StatutoryLegalConfig;
}

const APPLICABLE_LEGISLATION: readonly string[] = [
  'Promotion of Access to Information Act, 2000 (Act No. 2 of 2000) (PAIA)',
  'Protection of Personal Information Act, 2013 (Act No. 4 of 2013) (POPIA)',
  'Electronic Communications and Transactions Act, 2002 (Act No. 25 of 2002) (ECTA)',
  'Consumer Protection Act, 2008 (Act No. 68 of 2008) (CPA)',
  'Companies Act, 2008 (Act No. 71 of 2008)',
  'Value-Added Tax Act, 1991 (Act No. 89 of 1991)',
  'Income Tax Act, 1962 (Act No. 58 of 1962)',
  'Tax Administration Act, 2011 (Act No. 28 of 2011)',
  'Local Government: Municipal Property Rates Act, 2004 (Act No. 6 of 2004) (MPRA)',
  'Spatial Planning and Land Use Management Act, 2013 (Act No. 16 of 2013) (SPLUMA)',
];

const ON_REQUEST_RECORDS: readonly {
  category: string;
  records: string;
  availability: string;
}[] = [
  {
    category: 'Corporate & Governance',
    records: 'CIPC registration certificates, Memorandum of Incorporation, directors registers, and statutory compliance filings',
    availability: 'On formal PAIA request (subject to Chapter 4 grounds of refusal)',
  },
  {
    category: 'Financial, Billing & Tax',
    records: 'Subscription transaction ledgers, SARS tax invoices, payment reconciliation records, and VAT filings',
    availability: 'On formal PAIA request (restricted to authorised account holders or statutory right)',
  },
  {
    category: 'Account & Tenant Administration',
    records: 'Firebase Authentication identity records, assigned role claims, organisation memberships, and workspace preferences',
    availability: 'Available to the data subject under POPIA Section 23 or via PAIA Form 2',
  },
  {
    category: 'User-Uploaded Spatial Datasets',
    records: 'Custom geospatial files uploaded by authenticated users into private Azure Blob Storage partitions',
    availability: 'Restricted to the owning tenant/user; third-party access refused under Section 64 and Section 68',
  },
  {
    category: 'Commercial Dossier Orders & Seals',
    records: 'Paid property dossier order records, cryptographic seal verification hashes, and entitlement audit trails',
    availability: 'On formal PAIA request (public seal authenticity check available at /verify)',
  },
  {
    category: 'Security & Audit Logs',
    records: 'Privileged operation audit trails, access logs, and incident response records',
    availability: 'Restricted; refused where disclosure compromises system security under Section 68',
  },
];

export const PaiaPage: React.FC<PaiaPageProps> = ({ statutoryConfig }) => {
  const legal = statutoryConfig ?? getStatutoryLegalConfig();

  useRouteMeta({
    title: 'PAIA Section 51 Manual — CapeWise GIS',
    description:
      'Promotion of Access to Information Act (PAIA) Section 51(1) manual, Section 10 Regulator Guide, record schedules, security measures, and Form 2/Form 3 request procedures for CapeWise.',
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
        <span className="text-surface-200">PAIA Manual</span>
      </nav>

      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <FileText className="w-4 h-4" />
            PAIA Section 51(1) &amp; POPIA Manual
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Promotion of Access to Information Act Manual
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Prepared in accordance with Section 51(1) of the Promotion of Access to Information Act,
            2000 (Act No. 2 of 2000) (PAIA) and read together with the Protection of Personal
            Information Act, 2013 (Act No. 4 of 2013) (POPIA).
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
                Corporate registration and Information Officer particulars are loaded from validated
                deployment environment variables. Configure the statutory legal environment variables
                before operating paid checkouts in production.
              </p>
            </div>
          </div>
        )}

        {/* Section 1: Private Body & Information Officer Contact Details (PAIA Section 51(1)(a)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            1. Private Body &amp; Information Officer Particulars (Section 51(1)(a))
          </h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Name of Private Body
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
                Physical Address (Street Address)
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.physicalAddress ?? 'Cape Town, Western Cape, Republic of South Africa (full street address pending environment configuration)'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Postal Address
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.postalAddress ?? 'Pending environment configuration'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Designated Information Officer
              </dt>
              <dd className="mt-1 text-surface-100">
                {legal.informationOfficerName ?? 'Pending environment configuration'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-mono uppercase tracking-wider text-surface-300">
                Information Officer Email &amp; Telephone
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
                  <span>Route via Support &amp; FAQ below</span>
                )}
                {legal.informationOfficerPhone ? (
                  <span className="block text-xs text-surface-300 mt-0.5">
                    Tel: {legal.informationOfficerPhone}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>
          <div className="pt-1">
            <Link
              to="/support"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-500/15 border border-primary-500/40 px-4 py-2 text-sm font-medium text-primary-300 hover:bg-primary-500/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Submit an Information Request via Support
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>

        {/* Section 2: Section 10 Guide of the Information Regulator (PAIA Section 51(1)(b)(i)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">
            2. Section 10 Guide of the Information Regulator (Section 51(1)(b)(i))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            In terms of Section 10 of PAIA, the{' '}
            <strong className="text-surface-100">{INFORMATION_REGULATOR_SA.name}</strong> has
            updated and made available a Guide on how to use PAIA in an easily comprehensible form
            and manner, available in all official South African languages and in Braille. The Guide
            explains the objects of PAIA and POPIA, how to obtain access to records, prescribed
            forms, fee structures, and available legal remedies.
          </p>
          <p className="text-sm text-surface-300 leading-relaxed">
            The Section 10 Guide may be inspected free of charge at our registered physical address
            during normal business hours, requested from our Information Officer, or obtained directly
            from the Information Regulator:
          </p>
          <ul className="space-y-1.5 text-xs text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Physical Address:</strong>{' '}
              {INFORMATION_REGULATOR_SA.physicalAddress}
            </li>
            <li>
              <strong className="text-surface-100">Postal Address:</strong>{' '}
              {INFORMATION_REGULATOR_SA.postalAddress}
            </li>
            <li>
              <strong className="text-surface-100">PAIA Complaints Email:</strong>{' '}
              <a
                href={`mailto:${INFORMATION_REGULATOR_SA.paiaComplaintsEmail}`}
                className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
              >
                {INFORMATION_REGULATOR_SA.paiaComplaintsEmail}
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
        </section>

        {/* Section 3: Automatically Available Records (PAIA Section 51(1)(b)(ii) / Section 52) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">
            3. Records Automatically Available Without a Request (Section 51(1)(b)(ii) &amp; Section 52)
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            The following categories of records are publicly accessible free of charge without having
            to submit a formal PAIA Form 2 request:
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Public Legal &amp; Governance Notices:</strong>{' '}
              This PAIA Section 51 Manual (<code className="font-mono text-surface-200">/paia</code>),
              Privacy Policy (<code className="font-mono text-surface-200">/privacy</code>), and Terms
              of Use (<code className="font-mono text-surface-200">/terms</code>).
            </li>
            <li>
              <strong className="text-surface-100">Public Municipal &amp; Open Data Catalog:</strong>{' '}
              City of Cape Town open-data attribution catalog (<code className="font-mono text-surface-200">/sources</code>),
              municipal rates estimator (<code className="font-mono text-surface-200">/rates</code>), and
              redacted sample property dossier PDF.
            </li>
            <li>
              <strong className="text-surface-100">Report Authenticity Verification:</strong>{' '}
              Public cryptographic seal verification portal (<code className="font-mono text-surface-200">/verify</code>).
            </li>
          </ul>
        </section>

        {/* Section 4: Schedule of Records Available Only on Request (PAIA Section 51(1)(b)(iv)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 id="paia-on-request-records-heading" className="text-xl font-bold text-surface-50">
            4. Schedule of Records Available Only on Request (Section 51(1)(b)(iv))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Records listed below are held internally and may be requested using the prescribed PAIA
            Form 2 procedure. Holding a record does not imply automatic access; every request is
            assessed against the mandatory and discretionary grounds of refusal in Chapter 4 of PAIA
            (including protection of third-party personal information, commercial confidentiality, and
            system security).
          </p>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.2 SC 2.1.1 scrollable-region-focusable requires keyboard focus on overflow-x-auto table containers */}
          <div tabIndex={0} role="region" aria-label="Schedule of Records Available Only on Request" className="overflow-x-auto rounded-lg border border-surface-800 bg-surface-950 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
            <Table
              disableWrapper
              aria-labelledby="paia-on-request-records-heading"
              className="w-full text-left text-xs"
            >
              <thead>
                <tr className="border-b border-surface-800">
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">
                    Subject Category
                  </TableHead>
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">
                    Records Held
                  </TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">
                    Access Basis
                  </TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                {ON_REQUEST_RECORDS.map((row) => (
                  <tr key={row.category}>
                    <td className="py-2.5 pr-3 text-surface-200 font-semibold align-top">
                      {row.category}
                    </td>
                    <td className="py-2.5 pr-3 text-surface-300 align-top">{row.records}</td>
                    <td className="py-2.5 text-surface-300 align-top">{row.availability}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </section>

        {/* Section 5: Applicable Legislation (PAIA Section 51(1)(b)(iii)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">
            5. Records Held in Terms of Applicable Legislation (Section 51(1)(b)(iii))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Records are maintained in accordance with the following South African legislation, to the
            extent applicable to our platform operations and commercial billing:
          </p>
          <ul className="space-y-1.5 text-sm text-surface-300 list-disc pl-5">
            {APPLICABLE_LEGISLATION.map((statute) => (
              <li key={statute}>{statute}</li>
            ))}
          </ul>
        </section>

        {/* Section 6: POPIA Processing & Information Security Measures (PAIA Section 51(1)(c)) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-3">
          <h2 className="text-xl font-bold text-surface-50">
            6. POPIA Processing &amp; Information Security Measures (Section 51(1)(c))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Personal information is processed for account authentication, tenant-isolated spatial
            workspace delivery, paid dossier fulfillment, SARS tax invoicing, and statutory compliance.
            Full categories of data subjects, recipients, and cross-border transfers under POPIA
            Section 72 are published in our{' '}
            <Link
              to="/privacy"
              className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
            >
              Privacy Policy
            </Link>
            .
          </p>
          <p className="text-sm text-surface-300 leading-relaxed">
            To protect the confidentiality, integrity, and availability of information in our
            custody, we maintain the following technical and organisational security safeguards:
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Encryption in Transit &amp; at Rest:</strong>{' '}
              HTTPS/TLS encryption across all client-to-API and processor connections, plus cloud
              provider encryption at rest.
            </li>
            <li>
              <strong className="text-surface-100">Tenant Isolation &amp; Role-Based Access Control:</strong>{' '}
              Server-verified identity tokens, strict tenant scoping, and anti-escalation database
              security rules.
            </li>
            <li>
              <strong className="text-surface-100">Short-Lived Storage Credentials &amp; PII Scrubbing:</strong>{' '}
              User-uploaded spatial files are isolated per user via short-lived SAS tokens, and owner
              PII is stripped server-side (<code className="font-mono text-surface-200">scrubParcelData</code>)
              before any AI inference.
            </li>
            <li>
              <strong className="text-surface-100">Cryptographic Integrity &amp; Audit Trails:</strong>{' '}
              Tamper-evident report sealing, rate limiting on authentication and billing routes, and
              immutable audit logging for privileged operations.
            </li>
          </ul>
        </section>

        {/* Section 7: Prescribed Request Procedure — Form 2, Form 3 & Fees (Section 53 & Section 54) */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            7. Request Procedure: Form 2, Form 3 &amp; Prescribed Fees (Section 53 &amp; Section 54)
          </h2>
          <div className="space-y-3 text-sm text-surface-300 leading-relaxed">
            <div>
              <h3 className="text-base font-semibold text-surface-100">
                Form 2 — Request for Access to Record (Regulation 7)
              </h3>
              <p className="mt-1">
                To request access to a record not automatically available, submit a completed{' '}
                <strong className="text-surface-100">Form 2</strong> (prescribed under the PAIA
                Regulations, 2021) to our Information Officer via email or via our Support channel.
                Your request must provide sufficient particulars to identify the requester, the
                record sought, the form of access required, and the right you are seeking to exercise
                or protect (together with an explanation of why the record is required for that right).
              </p>
            </div>
            <div>
              <h3 className="text-base font-semibold text-surface-100">
                Form 3 — Outcome of Request and of Fees Payable (Regulation 8)
              </h3>
              <p className="mt-1">
                We will notify you in writing of our decision within <strong className="text-surface-100">30 calendar days</strong>{' '}
                of receiving a complete Form 2 request using <strong className="text-surface-100">Form 3</strong>{' '}
                (subject to a single 30-day extension under Section 57 where permitted by law). Form 3
                specifies whether access is granted or refused, the applicable access fees (if any),
                and your right to lodge a complaint with the Information Regulator or approach a
                competent court within 180 days.
              </p>
            </div>
            <div>
              <h3 className="text-base font-semibold text-surface-100">
                Prescribed Fees (Section 54 &amp; PAIA Regulations)
              </h3>
              <ul className="mt-1 space-y-1.5 list-disc pl-5">
                <li>
                  <strong className="text-surface-100">Personal Requesters:</strong> A data subject
                  requesting access to their own personal information is exempt from the request fee.
                </li>
                <li>
                  <strong className="text-surface-100">Other Requesters:</strong> Non-personal or
                  third-party requests are subject to the prescribed request fee and access/reproduction
                  fees published in Annexure B of the PAIA Regulations, 2021 (as amended by the
                  Information Regulator).
                </li>
                <li>
                  <strong className="text-surface-100">Search &amp; Preparation Deposit:</strong>{' '}
                  Where searching for and preparing a record is estimated to exceed 6 hours, a deposit
                  of up to one-third of the payable access fee may be required before processing.
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Section 8: Availability & Related Governance */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-state-success shrink-0 mt-0.5" />
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-surface-50">
                8. Availability of Manual &amp; Related Governance
              </h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                This manual is available free of charge on this website (
                <code className="font-mono text-surface-200">/paia</code>), for inspection at our
                registered physical address during normal business hours, and on request from our
                Information Officer. For full details on cross-border processors (POPIA Section 72),
                retention periods, and electronic transaction disclosures, consult the{' '}
                <Link
                  to="/privacy"
                  className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                >
                  Privacy Policy
                </Link>{' '}
                and{' '}
                <Link
                  to="/terms"
                  className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
                >
                  Terms of Use
                </Link>
                .
              </p>
            </div>
          </div>
        </section>

        <p className="text-xs text-surface-300 font-mono text-center">
          {legal.entityName ?? 'CapeWise Urban Property Intelligence'} &middot; Effective date: {legal.effectiveDate}
        </p>
      </div>
    </div>
  );
};
