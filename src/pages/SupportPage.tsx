/**
 * ============================================================
 * FILE: src/pages/SupportPage.tsx
 * PURPOSE:
 *   Public support & FAQ page. Answers the questions an existing user
 *   is most likely to ask (e.g. "how do I set a reminder?", "how do I
 *   delete my data?", "what does the verification seal mean?"). Each
 *   answer is short, factual, and links to the relevant page.
 *
 * RESPONSIBILITIES:
 *   - Render an FAQ list (question + answer pairs)
 *   - Link to /privacy for data questions
 *   - Link to /verify for seal verification questions
 *   - Link to Home and /app/map for task-oriented visitors
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/support') under PublicLayout; marketing/support page.
 *   No auth required; no backend call; static copy only.
 *
 * KEY ELEMENTS:
 *   - SupportPage (exported component)
 *   - FAQ item components (disclosure-style, open by default for scannability)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: none (static copy). Output: rendered FAQ page.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Standardized FAQ link classes and elevated muted text to text-surface-200/300 for WCAG 2.2 AA compliance.
 *   - 2026-11-04: Created to satisfy visitor job "find an answer."
 *     Questions drawn from existing user workflows (reminders, bookmarks,
 *     seal verification, data deletion).
 *
 * AI AGENT NOTES:
 *   - Keep answers factual; no invented features or SLA claims.
 *   - If a feature doesn't exist yet, say so rather than implying it does.
 *   - Every FAQ links back toward Home or an actionable page — no dead ends.
 */

import React from 'react';
import { Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { HelpCircle, MapPin, BookOpen } from 'lucide-react';

type FAQ = {
  q: string;
  a: React.ReactNode;
};

const linkClass =
  'text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

const FAQS: FAQ[] = [
  {
    q: 'How do I set a reminder for a parcel?',
    a: (
      <>
        Open the parcel on the map, then use the bookmark or draw tools to save it. CapeWise does
        not yet ship a notification/reminder service — saved parcels appear in your{' '}
        <Link to="/app/bookmarks" className={linkClass}>
          Bookmarks
        </Link>{' '}
        (after sign in) so you can return to them. If you need alerts for zoning changes or
        valuation updates, let us know via{' '}
        <Link to="/support" className={linkClass}>
          this page
        </Link>{' '}
        and we will prioritize it.
      </>
    ),
  },
  {
    q: 'Where are my saved maps and drawings?',
    a: (
      <>
        After signing in, go to{' '}
        <Link to="/app/saved-maps" className={linkClass}>
          Saved Maps
        </Link>{' '}
        or{' '}
        <Link to="/app/drawings" className={linkClass}>
          Drawings
        </Link>{' '}
        from the app header. Both are scoped to your tenant, so teammates in the same organization
        can see them too.
      </>
    ),
  },
  {
    q: 'What does the verification seal on a report mean?',
    a: (
      <>
        It means the report has been cryptographically sealed by CapeWise and its integrity can be
        publicly verified. Go to{' '}
        <Link to="/verify" className={linkClass}>
          Verify Report
        </Link>
        , enter the 8-digit shortcode printed on the PDF, or upload the PDF to check its SHA-256
        fingerprint. The seal confirms byte integrity — it does not certify the underlying data as
        legally approved.
      </>
    ),
  },
  {
    q: 'How do I delete my data?',
    a: (
      <>
        Go to your profile settings after signing in to delete your account. That removes your
        Firebase Auth profile, map preferences, saved projects, bookmarks, and uploaded datasets.
        For detail, see{' '}
        <Link to="/privacy" className={linkClass}>
          Privacy &amp; Your Data
        </Link>
        .
      </>
    ),
  },
  {
    q: 'What data sources does CapeWise use?',
    a: (
      <>
        City of Cape Town open data (parcels, zoning, valuation rolls), OpenStreetMap, and any
        datasets you upload yourself. Source limits and licensing are listed in the{' '}
        <Link to="/sources" className={linkClass}>
          Data Catalog
        </Link>
        .
      </>
    ),
  },
  {
    q: 'Is CapeWise free?',
    a: (
      <>
        Browsing parcels, the data catalog, and report verification are free. Some workspace
        features (saved maps, team collaboration, dossier export) require a tenant subscription.
        Checkout currently runs in a local dev mode; see your tenant settings for the live pricing
        surface when it is enabled.
      </>
    ),
  },
  {
    q: 'How do I contact support?',
    a: (
      <>
        Use this page to submit a question, or reach us through the profile settings in the app. We
        do not publish a phone number; all support is handled electronically so we can track and
        reply to every request.
      </>
    ),
  },
];

export const SupportPage: React.FC = () => {
  useRouteMeta({
    title: 'Support & FAQ — CapeWise GIS',
    description:
      'Answers to common questions: reminders, saved maps, verification seals, data deletion, sources, pricing, and contact. Public, no sign-in required.',
  });

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav className="mb-8 flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider">
        <Link
          to="/"
          className="inline-flex items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <BookOpen className="w-3 h-3" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Support</span>
      </nav>

      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-state-success/60 border border-state-success/80 text-state-success text-xs font-semibold tracking-wide uppercase">
            <HelpCircle className="w-4 h-4" />
            Support &amp; FAQ
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Help &amp; Frequently Asked Questions
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Short answers to the questions existing users ask most. Can&rsquo;t find what you need?
            Go to{' '}
            <Link to="/privacy" className={linkClass}>
              Privacy &amp; Your Data
            </Link>{' '}
            for data questions or{' '}
            <Link to="/verify" className={linkClass}>
              Verify Report
            </Link>{' '}
            for seal questions.
          </p>
        </header>

        <section className="space-y-3">
          <h2 className="text-xl font-bold text-surface-50">Frequently asked questions</h2>
          <div className="space-y-3">
            {FAQS.map(({ q, a }, idx) => (
              <div
                key={idx}
                className="bg-surface-900 border border-surface-800 rounded-xl overflow-hidden"
              >
                <button
                  className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-surface-800/50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  aria-expanded={true}
                  aria-controls={`faq-${idx}`}
                >
                  <MapPin className="w-4 h-4 text-primary-400 shrink-0" />
                  <span className="font-semibold text-surface-200">{q}</span>
                </button>
                <div
                  id={`faq-${idx}`}
                  className="px-5 pb-4 text-surface-300 text-sm leading-relaxed"
                >
                  {a}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 flex items-start gap-3">
          <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-primary-400">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-semibold text-surface-200">Still stuck?</h3>
            <p className="text-sm text-surface-300">
              Browse the{' '}
              <Link to="/sources" className={linkClass}>
                Data Catalog
              </Link>{' '}
              for source limits,{' '}
              <Link to="/app/map" className={linkClass}>
                open the map
              </Link>{' '}
              to start exploring, or{' '}
              <Link to="/privacy" className={linkClass}>
                read our privacy policy
              </Link>{' '}
              to understand how we handle your data.
            </p>
          </div>
        </section>

        <p className="text-xs text-surface-300 font-mono text-center">
          CapeWise Urban Property Intelligence &middot; Support
        </p>
      </div>
    </div>
  );
};
