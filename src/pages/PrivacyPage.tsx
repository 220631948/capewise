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
 *   - Disclose active third-party services and POPIA Section 72 cross-border
 *     processors (Azure, Firebase, Gemini, Algolia, GA4, Sentry, Google Maps/
 *     Solar, Open-Meteo, OpenCage, OpenAQ, OpenStreetMap/Nominatim,
 *     Element84 STAC, Carto/OpenFreeMap)
 *   - POPIA consent posture with interactive analytics opt-in/opt-out switch
 *   - Provide clear links back to Home and to /support
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/privacy') under PublicLayout; marketing/trust page.
 *   No auth required; persists analytics consent choice in browser storage.
 *
 * KEY ELEMENTS:
 *   - PrivacyPage (exported component)
 *   - Data category cards with retention + deletion sub-sections
 *   - Third-party sharing table and POPIA Section 72 cross-border register
 *   - Analytics consent switch bound to setAnalyticsConsent()
 *   - Contact / support link
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useRouteMeta
 *   - @/components/ui/Switch, @/components/ui/Label
 *   - @/services/analytics/ga4AnalyticsHelper
 *
 * DATA FLOW:
 *   Input: persisted analytics consent state. Output: rendered policy page
 *   and consent state updates via setAnalyticsConsent().
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added interactive analytics consent switch bound to
 *     setAnalyticsConsent(); expanded third-party and POPIA Section 72
 *     cross-border tables to include Sentry, Google Maps/Solar APIs,
 *     Open-Meteo, OpenCage, OpenAQ, OpenStreetMap/Nominatim, Element84 STAC,
 *     and Carto/OpenFreeMap; removed contradictory "Other third parties: None" row.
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

import React, { useState } from 'react';
import { Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Badge } from '@/components/ui/Badge';
import { Label } from '@/components/ui/Label';
import { Switch } from '@/components/ui/Switch';
import { Table, TableHead } from '@/components/ui/Table';
import { getAnalyticsConsent, setAnalyticsConsent } from '@/services/analytics/ga4AnalyticsHelper';
import { ShieldCheck, Mail, Clock, Trash2, ExternalLink, Link as LinkIcon } from 'lucide-react';

export const PrivacyPage: React.FC = () => {
  const [analyticsConsent, setAnalyticsConsentState] = useState(() => getAnalyticsConsent());

  useRouteMeta({
    title: 'Privacy Policy — CapeWise GIS',
    description:
      'What data CapeWise collects, how long it is retained, how to delete it, and who receives it. POPIA-aligned, consent-defaults-denied.',
  });

  const handleAnalyticsConsentChange = (checked: boolean) => {
    setAnalyticsConsent(checked);
    setAnalyticsConsentState(checked ? 'granted' : 'denied');
  };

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
                    Erf numbers and parcel queries you look up on the map. Used only to render your results; not shared with third parties.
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
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.2 SC 2.1.1 scrollable-region-focusable requires keyboard focus on overflow-x-auto table containers */}
          <div tabIndex={0} role="region" aria-label="Who receives your data" className="bg-surface-900 border border-surface-800 rounded-xl p-5 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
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
                  <td className="py-3 text-surface-300">Consent is denied by default; the analytics script is not loaded until you opt in below or in settings.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Sentry</td>
                  <td className="py-3 pr-4 text-surface-300">Runtime error reports, stack traces, and performance traces</td>
                  <td className="py-3 text-surface-300">Application reliability monitoring and crash diagnostics.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Google Maps &amp; Solar APIs</td>
                  <td className="py-3 pr-4 text-surface-300">Requested map coordinates, place queries, and rooftop locations</td>
                  <td className="py-3 text-surface-300">Interactive mapping, place geocoding, and rooftop solar potential estimates.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Open-Meteo</td>
                  <td className="py-3 pr-4 text-surface-300">Selected site coordinates (latitude and longitude)</td>
                  <td className="py-3 text-surface-300">Local weather forecasts and solar irradiance lookups for property analysis.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">OpenCage</td>
                  <td className="py-3 pr-4 text-surface-300">Address strings or map coordinates entered for search</td>
                  <td className="py-3 text-surface-300">Forward and reverse geocoding for property and address lookups.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">OpenAQ</td>
                  <td className="py-3 pr-4 text-surface-300">Selected site coordinates and search radius</td>
                  <td className="py-3 text-surface-300">Ambient air quality readings near an inspected parcel.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">OpenStreetMap / Nominatim</td>
                  <td className="py-3 pr-4 text-surface-300">Address search strings and map coordinates</td>
                  <td className="py-3 text-surface-300">Open geocoding fallback and public place-name resolution.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Element84 STAC</td>
                  <td className="py-3 pr-4 text-surface-300">Parcel bounding boxes and date ranges</td>
                  <td className="py-3 text-surface-300">Sentinel-2 satellite imagery queries for vegetation (NDVI) analysis.</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 text-surface-200 font-mono">Carto &amp; OpenFreeMap</td>
                  <td className="py-3 pr-4 text-surface-300">Standard browser tile requests (map viewport tile coordinates and IP)</td>
                  <td className="py-3 text-surface-300">Base map vector and raster map tiles rendered in the map canvas.</td>
                </tr>
              </tbody>
            </Table>
          </div>
          <p className="text-xs text-surface-300">
            We do not sell, rent, or trade your personal data to advertisers or data brokers.
          </p>
        </section>

        {/* POPIA */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-surface-50">POPIA, Section 18 Transparency &amp; Section 72 Cross-Border Transfers</h2>
          <p className="text-sm text-surface-300 leading-relaxed">
            CapeWise operates under the South African Protection of Personal Information Act, 2013 (POPIA). Analytics and marketing cookies are denied by default. No personal information is processed for automated profiling without your explicit consent, and you may grant or withdraw consent at any time below or in settings. Formal Information Officer registration with the Information Regulator (South Africa) is tracked as part of pre-launch compliance prior to general commercial release.
          </p>

          {/* Analytics consent preference */}
          <div className="bg-surface-900 border border-surface-800 rounded-xl p-5 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Label
                  htmlFor="privacy-analytics-consent"
                  className="inline-flex min-h-11 items-center cursor-pointer text-sm font-semibold text-surface-100"
                >
                  Product Analytics (Google Analytics 4)
                </Label>
                <Badge
                  variant={analyticsConsent === 'granted' ? 'success' : 'secondary'}
                  className="font-mono text-[11px]"
                >
                  {analyticsConsent === 'granted' ? 'Enabled' : 'Denied by default'}
                </Badge>
              </div>
              <p id="privacy-analytics-consent-desc" className="text-xs text-surface-300 leading-relaxed">
                {analyticsConsent === 'granted'
                  ? 'Product analytics consent is granted in this browser. Toggle off at any time to stop further analytics events.'
                  : 'Consent is off. The Google Analytics script is not loaded and no analytics beacons are sent until you enable this switch.'}
              </p>
            </div>
            <Switch
              id="privacy-analytics-consent"
              checked={analyticsConsent === 'granted'}
              onCheckedChange={handleAnalyticsConsentChange}
              aria-describedby="privacy-analytics-consent-desc"
              className="focus-visible:ring-offset-surface-900"
            />
          </div>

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
                  <td className="py-2.5 text-surface-300">Denied by default; script load deferred until POPIA opt-in</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Sentry</td>
                  <td className="py-2.5 pr-3 text-surface-300">US / EU cloud ingest (Sentry)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Error stack traces, runtime telemetry &amp; scrubbed event payloads</td>
                  <td className="py-2.5 text-surface-300">Sentry DPA / SCCs, TLS encryption &amp; client/server payload scrubbing</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Google Maps &amp; Solar APIs</td>
                  <td className="py-2.5 pr-3 text-surface-300">Google Cloud global endpoints</td>
                  <td className="py-2.5 pr-3 text-surface-300">Map viewport coordinates, place lookups &amp; rooftop solar requests</td>
                  <td className="py-2.5 text-surface-300">Google Maps Platform terms, TLS encryption &amp; scoped API keys</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Open-Meteo</td>
                  <td className="py-2.5 pr-3 text-surface-300">European Union (Germany)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Non-personal site coordinates for weather &amp; solar irradiance</td>
                  <td className="py-2.5 text-surface-300">EU GDPR adequacy; no account identifiers transmitted</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">OpenCage</td>
                  <td className="py-2.5 pr-3 text-surface-300">European Union (Germany)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Address search queries &amp; map coordinates for geocoding</td>
                  <td className="py-2.5 text-surface-300">EU GDPR adequacy &amp; TLS encryption; no user profile data sent</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">OpenAQ</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States (AWS)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Non-personal parcel coordinates &amp; search radius</td>
                  <td className="py-2.5 text-surface-300">Public environmental API over TLS; no personal identifiers sent</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">OpenStreetMap / Nominatim</td>
                  <td className="py-2.5 pr-3 text-surface-300">European Union / UK (OSMF)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Address lookup strings &amp; coordinates for geocoding fallback</td>
                  <td className="py-2.5 text-surface-300">EU/UK adequacy &amp; TLS encryption; no account identifiers sent</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Element84 STAC</td>
                  <td className="py-2.5 pr-3 text-surface-300">United States (AWS us-west-2)</td>
                  <td className="py-2.5 pr-3 text-surface-300">Spatial bounding boxes &amp; dates for Sentinel-2 imagery metadata</td>
                  <td className="py-2.5 text-surface-300">Public Earth-observation catalog over TLS; no personal data sent</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-surface-200 font-mono">Carto &amp; OpenFreeMap</td>
                  <td className="py-2.5 pr-3 text-surface-300">Global CDN edge nodes</td>
                  <td className="py-2.5 pr-3 text-surface-300">Standard HTTPS tile requests (tile coordinates &amp; client IP)</td>
                  <td className="py-2.5 text-surface-300">TLS-encrypted static tile delivery; no CapeWise account data sent</td>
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
