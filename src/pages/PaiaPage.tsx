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
 *   - 2026-12-29: Summarized third-party recipient categories, cross-border counts,
 *     and active processors directly from src/config/subprocessorRegister.ts, and
 *     documented commercial checkout, transactional email, geocoding, and workspace
 *     integration record categories in Section 2.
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
import { getSubprocessorSummary } from '@/config/subprocessorRegister';

const SUBPROCESSOR_SUMMARY = getSubprocessorSummary();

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
              finalisation and Information Regulator officer filing. Confirmed statutory contact details
              and formal prescribed forms will be updated here upon commercial release.
            </p>
          </div>
        </div>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <h2 className="text-xl font-bold text-surface-50">1. Information Officer &amp; Request Channel</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            CapeWise is currently operating in pre-launch evaluation mode. Requests for access to records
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
          <h2 className="text-xl font-bold text-surface-50">2. Categories of Records Held</h2>
          <ul className="space-y-2.5 text-sm text-surface-300 list-disc pl-5">
            <li>
              <strong className="text-surface-100">Account &amp; Tenant Administration:</strong> Firebase
              Authentication identity records, assigned role claims, and user workspace preferences stored
              under tenant-scoped access controls.
            </li>
            <li>
              <strong className="text-surface-100">User-Uploaded Spatial Files:</strong> Datasets uploaded
              by authenticated users into private storage partitions under Azure Blob Storage.
            </li>
            <li>
              <strong className="text-surface-100">Public Municipal &amp; Open Geospatial Data:</strong>{' '}
              Publicly accessible City of Cape Town open data layers, valuation roll extracts, and
              published tariff schedules (sourced from official public portals, not held as private owner records).
            </li>
            <li>
              <strong className="text-surface-100">Commercial Checkout &amp; Payment Records:</strong>{' '}
              Payment references, buyer email addresses, order metadata, and sealed dossier entitlements
              processed through Stripe and PayFast.
            </li>
            <li>
              <strong className="text-surface-100">Transactional Email &amp; Workspace Integrations:</strong>{' '}
              Workspace invitation and commercial dossier recovery email delivery records (via Resend or
              configured outbound webhooks) and user-initiated workspace integration requests such as
              Google Meet space creation.
            </li>
            <li>
              <strong className="text-surface-100">Geocoding &amp; Mapping Lookups:</strong>{' '}
              Address strings, bulk CSV address enrichment queries, coordinates, and place or route
              lookups routed to OpenCage, OpenStreetMap Nominatim, and Google Maps Platform.
            </li>
          </ul>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-state-success shrink-0 mt-0.5" />
            <div className="space-y-3">
              <h2 className="text-xl font-bold text-surface-50">
                3. Third-Party Recipients, Cross-Border Transfers &amp; Related Notices
              </h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                CapeWise currently discloses{' '}
                <strong className="text-surface-100">{SUBPROCESSOR_SUMMARY.totalCount} active processors</strong>{' '}
                across {SUBPROCESSOR_SUMMARY.categories.length} functional recipient categories:{' '}
                <strong className="text-surface-100">
                  {SUBPROCESSOR_SUMMARY.crossBorderCount} cross-border processors
                </strong>{' '}
                (governed under POPIA Section 72) and{' '}
                <strong className="text-surface-100">
                  {SUBPROCESSOR_SUMMARY.localSouthAfricaCount} South African local processor
                </strong>
                .
              </p>
              <ul className="space-y-2 text-sm text-surface-300 list-disc pl-5">
                {SUBPROCESSOR_SUMMARY.categories.map((group) => (
                  <li key={group.category}>
                    <strong className="text-surface-100">{group.categoryLabel}:</strong>{' '}
                    {group.processorNames.join(', ')}
                  </li>
                ))}
              </ul>
              <p className="text-sm text-surface-300 leading-relaxed">
                For full details on hosting regions, data scopes, trigger conditions, POPIA Section 72
                safeguards, retention periods, and cookie consent defaults, consult the{' '}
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
