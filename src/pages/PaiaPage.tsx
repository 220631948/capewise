/**
 * ============================================================
 * FILE: src/pages/PaiaPage.tsx
 * PURPOSE:
 *   Public Promotion of Access to Information Act (PAIA) Section 51
 *   and POPIA transparency manual page.
 *
 * RESPONSIBILITIES:
 *   - Present PAIA Section 51 access-to-information manual disclosures
 *   - Display explicit pre-launch draft legal notice without fabricated CIPC or email fields
 *   - Explain how to submit access, correction, or deletion requests via /support
 *   - Link cleanly to Privacy Policy (/privacy) and Home (/)
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/paia') under PublicLayout; static legal/trust page.
 *
 * KEY ELEMENTS:
 *   - PaiaPage (exported component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: none. Output: static PAIA disclosure page.
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial pre-launch draft created for Slice 1A legal readiness.
 *
 * AI AGENT NOTES:
 *   - Keep Section 51 and Section 18 spelled out (avoid numeric symbol shorthand).
 *   - Never invent CIPC registration numbers or email addresses; route via /support.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { FileText, AlertTriangle, ShieldCheck, ArrowRight, Link as LinkIcon } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Table, TableHead } from '@/components/ui/Table';

export const PaiaPage: React.FC = () => {
  useRouteMeta({
    title: 'PAIA Section 51 Manual — CapeWise GIS',
    description:
      'Promotion of Access to Information Act (PAIA) Section 51 manual and POPIA access request procedures for CapeWise.',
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
            PAIA Section 51 &amp; POPIA Disclosure
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Promotion of Access to Information Act Manual
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Prepared in accordance with Section 51 of the Promotion of Access to Information Act, 2000
            (Act No. 2 of 2000) and read together with the Protection of Personal Information Act, 2013
            (POPIA).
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
              This manual is a pre-launch transparency draft published prior to formal corporate registration
              finalisation and Information Regulator officer filing. Paid commercial checkouts remain gated
              until confirmed statutory particulars (legal entity name, CIPC registration number, physical
              address, Information Officer contact, and VAT status) are published upon commercial release.
            </p>
          </div>
        </div>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">1. Information Officer &amp; Request Channel</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            CapeWise is currently operating in pre-launch evaluation mode. Registered legal entity
            particulars, CIPC registration number, physical domicilium address, and named Information
            Officer details will be published here once formal registration with CIPC and the Information
            Regulator (South Africa) is complete. Until commercial release, requests for access to records
            under PAIA Section 51, or data subject access, correction, and deletion requests under
            POPIA Section 18 and Section 24, are handled through our verified support channel.
          </p>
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

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">2. PAIA Section 10 Guide (Information Regulator)</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            In terms of Section 10(1) of PAIA (as amended by POPIA), the Information Regulator (South Africa)
            has updated and made available the revised Guide on how to use PAIA in an easily comprehensible
            form and manner, in official South African languages, explaining how any person may exercise
            their rights under PAIA and POPIA.
          </p>
          <ul className="space-y-1.5 text-xs text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Website:</strong>{' '}
              <a
                href="https://inforegulator.org.za"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-400 hover:text-primary-300 underline underline-offset-4"
              >
                https://inforegulator.org.za
              </a>
            </li>
            <li>
              <strong className="text-surface-100">Physical Address:</strong> JD House, 27 Stiemens Street,
              Braamfontein, Johannesburg, 2001 (P.O. Box 31533, Braamfontein, Johannesburg, 2017)
            </li>
            <li>
              <strong className="text-surface-100">PAIA Complaints &amp; Enquiries:</strong>{' '}
              <code className="font-mono text-surface-200">PAIAComplaints@inforegulator.org.za</code> /{' '}
              <code className="font-mono text-surface-200">enquiries@inforegulator.org.za</code>
            </li>
          </ul>
          <p className="text-xs text-surface-300 leading-relaxed">
            You may also request assistance obtaining the Section 10 Guide via our{' '}
            <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
              Support &amp; FAQ
            </Link>{' '}
            channel.
          </p>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            3. Records Automatically Available Without a Formal Request (PAIA Section 51(1)(b)(ii))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            The following categories of records are publicly accessible on CapeWise without submitting a
            formal PAIA access request:
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Public Platform &amp; Legal Disclosures:</strong>{' '}
              Home page, data source attributions (<Link to="/sources" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">/sources</Link>),
              municipal rates estimator (<Link to="/rates" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">/rates</Link>),
              Privacy Policy (<Link to="/privacy" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">/privacy</Link>),
              Terms of Use (<Link to="/terms" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">/terms</Link>),
              and this PAIA Section 51 Manual.
            </li>
            <li>
              <strong className="text-surface-100">Public Municipal &amp; Open Geospatial Layers:</strong>{' '}
              Read-only City of Cape Town open data layers, valuation roll extracts, and published tariff
              schedules sourced from official public portals.
            </li>
            <li>
              <strong className="text-surface-100">Report Seal Verification:</strong>{' '}
              Public cryptographic seal verification interface for confirming issued dossier integrity.
            </li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 id="paia-on-request-records-heading" className="text-xl font-bold text-surface-50">
            4. Schedule of Records Available on Request (PAIA Section 51(1)(b)(iv))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Records listed below are not automatically public and may be requested in terms of PAIA Section 50
            and Section 53 (subject to statutory grounds of refusal under Chapter 4 of Part 3 of PAIA and POPIA):
          </p>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.2 SC 2.1.1 scrollable-region-focusable requires keyboard focus on overflow-x-auto table containers */}
          <div tabIndex={0} role="region" aria-label="Schedule of Records Available on Request" className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
            <Table disableWrapper aria-labelledby="paia-on-request-records-heading" className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-surface-800">
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">Record Category</TableHead>
                  <TableHead className="h-auto px-0 pb-2 pr-3 text-surface-200 font-mono font-bold">Subjects / Scope</TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">Availability</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Account &amp; Tenant Administration</td>
                  <td className="py-2.5 pr-3 text-surface-300">Firebase Authentication identity records, assigned role claims, workspace memberships, and saved preferences</td>
                  <td className="py-2.5 text-surface-300">Data subject access / Form 2 request</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">User-Uploaded Spatial Files</td>
                  <td className="py-2.5 pr-3 text-surface-300">Custom geospatial datasets uploaded by authenticated users into private Azure Blob Storage partitions</td>
                  <td className="py-2.5 text-surface-300">Account holder self-service or Form 2 request</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Commercial &amp; Billing Records</td>
                  <td className="py-2.5 pr-3 text-surface-300">Subscription state, payment ledger records, receipts, and dossier entitlement logs (held once commercial billing opens)</td>
                  <td className="py-2.5 text-surface-300">Workspace billing admin or Form 2 request (post-launch)</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Operational &amp; Security Audit Logs</td>
                  <td className="py-2.5 pr-3 text-surface-300">Privileged action audit trails, security incident logs, and support request correspondence</td>
                  <td className="py-2.5 text-surface-300">Form 2 request (subject to third-party privacy &amp; security redaction)</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Corporate &amp; Compliance Governance</td>
                  <td className="py-2.5 pr-3 text-surface-300">Corporate registration filings, operator agreements, and internal compliance policies (finalised at commercial launch)</td>
                  <td className="py-2.5 text-surface-300">Form 2 request (subject to commercial confidentiality)</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            5. Applicable South African Legislation (PAIA Section 51(1)(b)(iii))
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            Records are held and platform operations are governed in accordance with applicable South African
            legislation, including (where applicable to pre-launch evaluation and upon commercial release):
          </p>
          <ul className="space-y-1.5 text-sm text-surface-300 list-disc pl-5">
            <li>Promotion of Access to Information Act, 2000 (Act No. 2 of 2000) (PAIA)</li>
            <li>Protection of Personal Information Act, 2013 (Act No. 4 of 2013) (POPIA)</li>
            <li>Electronic Communications and Transactions Act, 2002 (Act No. 25 of 2002) (ECTA)</li>
            <li>Consumer Protection Act, 2008 (Act No. 68 of 2008) (CPA)</li>
            <li>Companies Act, 2008 (Act No. 71 of 2008)</li>
            <li>Value-Added Tax Act, 1991 (Act No. 89 of 1991) and Tax Administration Act, 2011 (Act No. 28 of 2011)</li>
            <li>Local Government: Municipal Property Rates Act, 2004 (Act No. 6 of 2004) and Spatial Planning and Land Use Management Act, 2013 (Act No. 16 of 2013)</li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            6. Information Security Measures (PAIA Section 51(1)(c)(v) &amp; POPIA Section 19)
          </h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            CapeWise implements technical and organisational safeguards designed to protect the confidentiality,
            integrity, and availability of records and personal information:
          </p>
          <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Transport &amp; Storage Encryption:</strong> HTTPS/TLS
              encryption for all data in transit and cloud-managed encryption at rest across databases and
              object storage.
            </li>
            <li>
              <strong className="text-surface-100">Tenant Isolation &amp; Role-Based Access Control:</strong>{' '}
              Verified authentication claims, tenant-scoped Firestore security rules with role
              anti-escalation guards, and short-lived SAS tokens restricted to per-user storage prefixes.
            </li>
            <li>
              <strong className="text-surface-100">PII Minimisation &amp; Scrubbing:</strong>{' '}
              Server-side PII scrubbing (<code className="font-mono text-surface-200">scrubParcelData</code>)
              strips owner and contact details before external AI inference, and analytics consent defaults to denied.
            </li>
            <li>
              <strong className="text-surface-100">Application Defences &amp; Pre-Launch Gating:</strong>{' '}
              API rate limiting, strict Content Security Policy (CSP), and fail-closed statutory readiness
              gates blocking live commercial billing until corporate registration is complete.
            </li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">
            7. Request Procedure, Prescribed Forms (Form 2 &amp; Form 3) &amp; Fees
          </h2>
          <div className="space-y-3 text-sm text-surface-300 leading-relaxed">
            <p>
              <strong className="text-surface-100">Form 2 — Request for Access to Record:</strong>{' '}
              To request access to a record not automatically available, complete prescribed{' '}
              <strong className="text-surface-100">Form 2</strong> (Regulation 7 of the PAIA Regulations,
              2021), identifying the requester, the specific record requested, the right to be exercised or
              protected (where required under PAIA Section 50), and your preferred form of access. Submit
              completed requests via{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ
              </Link>{' '}
              during pre-launch evaluation.
            </p>
            <p>
              <strong className="text-surface-100">Form 3 — Outcome of Request and of Fees Payable:</strong>{' '}
              Within 30 calendar days of receiving a compliant request, CapeWise will notify you of the
              decision using prescribed <strong className="text-surface-100">Form 3</strong> (Regulation 8),
              stating whether access is granted or refused, the reasons for any refusal, and any prescribed
              access or reproduction fees payable.
            </p>
            <p>
              <strong className="text-surface-100">Prescribed Fees &amp; Remedies:</strong>{' '}
              Personal requesters requesting access to their own personal information are not charged a
              request fee. Other requests are subject to the prescribed request and access fee schedule
              published under the PAIA Regulations. If you are dissatisfied with a decision or deemed
              refusal, you may lodge a complaint with the Information Regulator (South Africa) at{' '}
              <code className="font-mono text-surface-200">PAIAComplaints@inforegulator.org.za</code> or
              apply to a court with jurisdiction in terms of PAIA Section 78.
            </p>
          </div>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-state-success shrink-0 mt-0.5" />
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-surface-50">8. Relationship to Privacy &amp; Terms</h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                For full details on cross-border processors (POPIA Section 72), Section 18 mandatory versus
                voluntary notices, retention periods, and cookie consent defaults, consult the{' '}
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
      </div>
    </div>
  );
};
