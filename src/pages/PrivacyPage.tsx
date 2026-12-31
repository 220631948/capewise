/**
 * ============================================================
 * FILE: src/pages/PrivacyPage.tsx
 * PURPOSE:
 *   Public privacy policy page. Explains what data CapeWise collects,
 *   how long it is retained, how a visitor can delete it, and what
 *   third parties (if any) receive it. Written so a first-time visitor
 *   can decide whether to trust the app with their data before signing up.
 *
 * RESPONSIBILITIES:
 *   - List data categories collected (Firebase Auth profile, map/view
 *     preferences, parcels searched, uploaded datasets)
 *   - State retention periods and deletion mechanics per category
 *   - State third-party sharing (CoCT open data read-only; Azure Blob
 *     for the visitor's own uploads only; GA4 denied by default; operational
 *     sub-processors listed in the POPIA Section 72 register)
 *   - POPIA consent posture (analytics consent denied until granted)
 *   - Provide clear links back to Home and to /support
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/privacy') under PublicLayout; marketing/trust page.
 *   No auth required; no backend call; static copy only.
 *
 * KEY ELEMENTS:
 *   - PrivacyPage (exported component)
 *   - Data category cards with retention + deletion sub-sections
 *   - Third-party sharing table
 *   - Contact / support link
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: none (static copy). Output: rendered policy page.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Expanded POPIA Section 72 register to all thirteen processors
 *     (adding Resend, Stripe, PayFast, OpenCage, OpenStreetMap Nominatim,
 *     Google Meet, and Google Maps Platform) and aligned third-party sharing
 *     and parcel search disclosures.
 *   - 2026-11-30: Replaced page-owned <main id="main-content"> with <div>;
 *     PublicLayout owns the sole top-level <main> landmark, fixing
 *     landmark-main-is-top-level / landmark-no-duplicate-main /
 *     landmark-unique on /privacy at all viewports.
 *   - 2026-11-07: Elevated text-surface-500/400 to text-surface-300/200 to meet WCAG 2.2 AA contrast requirements on dark backgrounds.
 *   - 2026-11-04: Created to satisfy visitor job "read the privacy policy
 *     with confidence." Retention/deletion periods added per user decision.
 *
 * AI AGENT NOTES:
 *   - Keep copy factual; no "approved/compliant" claims; no invented
 *     coverage or statutory assurances.
 *   - Every retention claim must match actual behavior in code
 *     (Firestore userPreferences/{uid}, Azure Blob uploads, Firebase Auth).
 *   - Link back to Home exists (footer nav + breadcrumb-style link).
 */

import React from 'react';
import { Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Badge } from '@/components/ui/Badge';
import { Table, TableHead } from '@/components/ui/Table';
import { ShieldCheck, Mail, Clock, Trash2, ExternalLink, Link as LinkIcon } from 'lucide-react';

export const PrivacyPage: React.FC = () => {
  useRouteMeta({
    title: 'Privacy Policy — CapeWise GIS',
    description:
      'What data CapeWise collects, how long it is retained, how to delete it, and who receives it. POPIA-aligned, consent-defaults-denied.',
  });

  return (
    <div className="min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav className="mb-8 flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider">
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
            Cape. This page explains what we collect, how long we keep it, how you can delete it,
            and who (if anyone) receives it — so you can decide whether to trust us with your data
            before you sign up.
          </p>
        </header>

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
                  <h3 className="font-semibold text-surface-200">Parcels you search</h3>
                  <p className="text-sm text-surface-300">
                    Erf numbers, addresses, and parcel queries you look up on the map. Used to render your results; address and place lookups query the geocoding and mapping providers disclosed in the Section 72 register below.
                  </p>
                  <p className="text-xs text-surface-300 mt-1">
                    <strong>Retained:</strong> Session only unless saved to a project or bookmark.{' '}
                    <strong>Deleted:</strong> on sign-out or project removal.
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

        {/* Deletion */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-state-error/20 flex items-center justify-center shrink-0 text-state-error">
              <Trash2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-semibold text-surface-200">Deleting your data</h3>
              <p className="text-sm text-surface-300">
                You can delete your account at any time from your profile settings. Account deletion removes your Firebase Auth profile, stored map preferences, saved projects, bookmarks, and uploaded datasets. Parcel search history is session-only and does not survive sign-out.
              </p>
              <p className="text-xs text-surface-300 mt-2">
                If you need help deleting data, contact support or see <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">Support &amp; FAQ</Link>.
              </p>
            </div>
          </div>
        </section>

        {/* Third parties */}
        <section className="space-y-6">
          <h2 id="privacy-data-recipients-heading" className="text-xl font-bold text-surface-50">Who receives your data</h2>
          <div className="bg-surface-900 border border-surface-800 rounded-xl p-5">
            <Table disableWrapper aria-labelledby="privacy-data-recipients-heading" className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-surface-800">
                  <TableHead className="h-auto px-0 pb-2 pr-4 text-surface-200 font-mono font-bold">Recipient</TableHead>
                  <TableHead className="h-auto px-0 pb-2 pr-4 text-surface-200 font-mono font-bold">What is shared</TableHead>
                  <TableHead className="h-auto px-0 pb-2 text-surface-200 font-mono font-bold">Purpose</TableHead>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800">
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">City of Cape Town open data</td>
                  <td className="py-3 pr-4 text-surface-300">Nothing from you</td>
                  <td className="py-3 text-surface-300">Read-only municipal layers (parcels, zoning, valuation) served to all users.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Azure Blob Storage</td>
                  <td className="py-3 pr-4 text-surface-300">Only datasets you choose to upload</td>
                  <td className="py-3 text-surface-300">Private storage under <code className="font-mono text-surface-200">users/{'uid'}/</code>; accessed via short-lived SAS tokens.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Google Analytics (GA4)</td>
                  <td className="py-3 pr-4 text-surface-300">Nothing unless you consent</td>
                  <td className="py-3 text-surface-300">Consent is denied by default; no beacon fires until you grant it in settings.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Operational sub-processors</td>
                  <td className="py-3 pr-4 text-surface-300">Transactional email, payment checkout, geocoding/mapping queries, and incrementally authorized, user-initiated Google Workspace integrations (Google Meet, Gmail, People/Contacts, Chat, Drive, Docs, Sheets, Slides, Calendar, Tasks, Forms, and Keep; see Section 72 register below)</td>
                  <td className="py-3 text-surface-300">Deliver invites, recovery links, commercial checkout, address/place lookups, requested meetings, exports, and user-initiated appraisals (including on-demand third-party contact lookups only when explicitly requested). We do not sell, rent, or share your personal data with advertisers or data brokers.</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </section>

        {/* POPIA */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-surface-50">POPIA, Section 18 Transparency &amp; Section 72 Cross-Border Transfers</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            CapeWise operates under the South African Protection of Personal Information Act, 2013 (POPIA). Analytics and marketing cookies are denied by default. No personal information is processed for automated profiling without your explicit consent, and you may withdraw consent at any time in settings. Formal Information Officer registration with the Information Regulator (South Africa) is tracked as part of pre-launch compliance prior to general commercial release.
          </p>

          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.2 SC 2.1.1 scrollable-region-focusable requires keyboard focus on overflow-x-auto table containers */}
          <div tabIndex={0} role="region" aria-label="POPIA Section 72 Cross-Border Processing Register" className="bg-surface-900 border border-surface-800 rounded-xl p-5 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
            <h3 id="popia-cross-border-register-heading" className="text-sm font-semibold text-surface-100 mb-3">
              POPIA Section 72 Cross-Border Processing Register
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
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Gemini API</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud global endpoints</td>
                  <td className="py-2.5 pr-3 text-surface-300">Scrubbed parcel attributes only (via <code className="font-mono text-surface-200">scrubParcelData</code>)</td>
                  <td className="py-2.5 text-surface-300">Owner/contact PII stripped server-side before inference</td>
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
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Resend</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States (Resend API)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Transactional workspace invite and commercial dossier recovery emails, subject lines, and single-use claim or download links</td>
                  <td className="py-2.5 text-surface-300">Resend Data Processing Addendum &amp; TLS encryption in transit</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Stripe</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States / Global (Stripe API)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Buyer email address, payment reference, order amount, and item metadata for international card checkout</td>
                  <td className="py-2.5 text-surface-300">Stripe Data Processing Agreement, Standard Contractual Clauses &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">PayFast</td>
                  <td className="py-2.5 pr-3 text-surface-300">South Africa (PayFast gateway)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Buyer email address, payment reference, order amount, item name, and parcel metadata (erf number, suburb, tier profile, SG26 code)</td>
                  <td className="py-2.5 text-surface-300">Domestic South African processing under POPIA &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">OpenCage</td>
                  <td className="py-2.5 pr-3 text-surface-300">European Union / Germany (OpenCage API)</td>
                  <td className="py-2.5 pr-3 text-surface-300">User-entered address strings, bulk CSV-uploaded addresses, and coordinates for forward and reverse geocoding</td>
                  <td className="py-2.5 text-surface-300">EU GDPR adequacy under POPIA Section 72 &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">OpenStreetMap Nominatim</td>
                  <td className="py-2.5 pr-3 text-surface-300">European Union / Global (OSM Foundation)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Free-text address queries, bulk CSV fallback addresses, and coordinates for geocoding lookups</td>
                  <td className="py-2.5 text-surface-300">Public geocoding service limited to address and coordinate queries without account identifiers &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Workspace APIs (Google Meet, Gmail, People/Contacts, Chat, Drive, Docs, Sheets, Slides, Calendar, Tasks, Forms, and Keep)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud global endpoints</td>
                  <td className="py-2.5 pr-3 text-surface-300">Incremental, per-feature OAuth access tokens held in memory only and revoked on sign-out for user-initiated actions: Google Meet spaces, Gmail appraisal dispatches (with recipient consent confirmation, POPIA Section 69 and ECTA Section 45 opt-out notices, and metadata-only audit logging), on-demand People/Contacts directory lookups (third-party contact names and email addresses processed only when explicitly requested by the user), Chat spaces and messages, Drive files and Picker attachments, Docs, Sheets, Slides, Calendar events, Tasks, Forms, and explicit opt-in Keep notes</td>
                  <td className="py-2.5 text-surface-300">Incremental per-feature OAuth opt-in consent (baseline sign-in requests profile and email only), no background contact harvesting, token revocation on sign-out, Google Cloud DPA &amp; TLS encryption</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Maps Platform (Places, Address Validation, and Routes)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud global endpoints</td>
                  <td className="py-2.5 pr-3 text-surface-300">Address autocomplete inputs, validation queries, parcel coordinates, place IDs, and origin-destination routes</td>
                  <td className="py-2.5 text-surface-300">Google Cloud Data Processing Addendum &amp; TLS encryption</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </section>

        {/* Contact */}
        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 flex items-start gap-3">
          <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-primary-400">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-semibold text-surface-200">Questions &amp; PAIA / Access Requests</h3>
            <p className="text-sm text-surface-300">
              Review our{' '}
              <Link to="/paia" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                PAIA Section 51 Manual
              </Link>{' '}
              or visit{' '}
              <Link to="/support" className="text-primary-400 hover:text-primary-300 underline underline-offset-4">
                Support &amp; FAQ
              </Link>{' '}
              to submit an access, correction, or deletion request.
            </p>
          </div>
        </section>

        <p className="text-xs text-surface-300 font-mono text-center">
          CapeWise Urban Property Intelligence &middot; Effective date: 4 November 2026
        </p>
      </div>
    </div>
  );
};
