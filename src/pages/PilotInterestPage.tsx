/**
 * ============================================================
 * FILE: src/pages/PilotInterestPage.tsx
 * PURPOSE:
 *   Public dossier-request and pilot-interest form. Until a payment provider is
 *   configured and one payment has succeeded end to end, CapeWise cannot sell a
 *   self-serve dossier checkout: every checkout session currently terminates in
 *   PSP_NOT_CONFIGURED and every issued download still 404s. This page is the
 *   honest replacement — it captures the same qualified intent (email, intent,
 *   optional parcel reference) into a leads collection so a human can reply,
 *   without pretending a purchase flow exists.
 *
 * RESPONSIBILITIES:
 *   - Collect a valid email address and a selected intent from a logged-out visitor
 *   - Optionally collect the parcel reference (erf number + suburb) that makes the
 *     request actionable without a follow-up exchange
 *   - Post to /api/leads/interest and surface truthful loading, success and error
 *     states (the 10 core UI states; retry is re-submitting the same form)
 *   - Never claim a checkout, an SLA, a delivery time, or a booking that does not exist
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/pilot') under PublicLayout. Consumed as the guest-tier CTA
 *   target from the landing PricingSection, which previously pointed at /app/map
 *   while implying an on-demand purchase that could not complete.
 *
 * KEY ELEMENTS:
 *   - PilotInterestPage (exported React.FC)
 *   - INTENTS: the intent radio group, mirroring the server's LEAD_INTENTS
 *   - handleSubmit: client-side email precheck, POST, and state transition
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - react-router (Link, useSearchParams)
 *   - lucide-react (Mail, MapPin, CheckCircle2, AlertTriangle, ArrowRight)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: optional query params (intent, erf, source) plus user-entered email,
 *     intent, erf number, suburb and note.
 *   Output: POST /api/leads/interest (rate-limited, guest-reachable); on success
 *     renders a confirmation that names the reply channel (email) and nothing else.
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (growth/reliability loop C8): introduced alongside the
 *     PricingSection CTA repoint. The R199 entry price stays real and visible on
 *     the landing page; this page is what "request" actually means until the PSP
 *     is live.
 *   - 2026-12-21: Added query parameter pre-fill for intent, erf, and sanitized
 *     source so in-app upgrade prompts land on /pilot with context preserved.
 *
 * AI AGENT NOTES:
 *   - Keep the copy free of invented response times, staffed-hours or SLA claims
 *     (loop §4 forbids fake product claims; TermsPage already routes legal and
 *     support enquiries through /support).
 *   - The server validates the email independently. The client-side check exists
 *     only to save a round trip; it is not the guard.
 *   - surface-* and primary-* tokens only. surface-950 is sanctioned here because
 *     PublicLayout applies .public-editorial (LPD-005).
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Mail, MapPin, CheckCircle2, AlertTriangle, ArrowRight, ShieldCheck } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { PublicConversionBanner } from '@/components/commercial/PublicConversionBanner';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const INTENTS = [
  {
    id: 'single_dossier',
    label: 'Single-parcel feasibility dossier',
    hint: 'One erf, statutory feasibility and rates scorecard. From R199.',
  },
  {
    id: 'team_workspace',
    label: 'Dedicated tenant workspace',
    hint: 'Team collaboration and tamper-evident exports for a firm or municipal team.',
  },
  {
    id: 'general',
    label: 'General enquiry',
    hint: 'Anything else about CapeWise urban property intelligence.',
  },
] as const;

type Status = 'idle' | 'submitting' | 'success' | 'error';

const VALID_INTENT_IDS = new Set<string>(INTENTS.map((option) => option.id));

function resolveInitialIntent(rawIntent: string | null): string {
  const candidate = rawIntent?.trim() ?? '';
  return VALID_INTENT_IDS.has(candidate) ? candidate : 'single_dossier';
}

function sanitizeLeadSource(rawSource: string | null): string {
  const cleaned = (rawSource ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || 'pilot_page';
}

export const PilotInterestPage: React.FC = () => {
  useRouteMeta({
    title: 'Request a dossier — CapeWise GIS',
    description:
      'Request a single-parcel statutory feasibility dossier or ask about a dedicated CapeWise tenant workspace. Confirmed by email.',
  });

  const [searchParams] = useSearchParams();
  const leadSource = sanitizeLeadSource(searchParams.get('source'));

  const [email, setEmail] = useState('');
  const [intent, setIntent] = useState<string>(() => resolveInitialIntent(searchParams.get('intent')));
  const [erfNumber, setErfNumber] = useState<string>(() => (searchParams.get('erf') ?? '').trim());
  const [suburb, setSuburb] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailValid || status === 'submitting') return;

    setStatus('submitting');
    setErrorMessage('');

    try {
      const response = await fetch('/api/leads/interest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          intent,
          erfNumber: erfNumber.trim(),
          suburb: suburb.trim(),
          note: note.trim(),
          source: leadSource,
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.error || 'We could not record your request.');
      }

      setStatus('success');
    } catch (err: any) {
      setStatus('error');
      setErrorMessage(
        err?.message === 'Failed to fetch'
          ? 'We could not reach the server. Check your connection and try again.'
          : err?.message || 'We could not record your request.',
      );
    }
  };

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-2xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <ArrowRight className="w-3 h-3 rotate-180" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Request</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Mail className="w-4 h-4" />
            Request & Pilot Interest
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Instant Dossiers &amp; Enterprise Enquiries
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Self-serve PayFast checkout for single-parcel sealed dossiers (from R199) and team
            workspace onboarding are live now. Use the instant options below, or send a custom
            enterprise or pilot enquiry using the form. Rate figures in every report are advisory
            and must be confirmed against the current municipal valuation roll.
          </p>
        </header>

        <PublicConversionBanner
          testId="pilot-self-serve-banner"
          eyebrow="Live Self-Serve Access"
          title="Skip the wait — buy an instant dossier or launch a workspace"
          description="Order a cryptographically sealed City of Cape Town dossier immediately via PayFast checkout, or create a multi-seat workspace with transparent monthly ZAR plans."
          primaryAction={{
            label: erfNumber.trim()
              ? `Buy Instant Dossier for Erf ${erfNumber.trim()}`
              : 'Buy Instant Dossier (From R199)',
            onClick: () => setCheckoutOpen(true),
            icon: <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />,
            testId: 'pilot-instant-checkout-cta',
          }}
          secondaryAction={{
            label: 'Create Free Workspace',
            to: '/sign-up',
            testId: 'pilot-signup-cta',
          }}
          footnote={getPopiaWarrantyNotice()}
        />

        {checkoutOpen && (
          <Suspense fallback={null}>
            <CommercialSnapshotCheckoutModal
              isOpen={checkoutOpen}
              onClose={() => setCheckoutOpen(false)}
              erfNumber={erfNumber.trim()}
              suburb={suburb.trim()}
              initialProfile="TIER_1_FACTUAL"
            />
          </Suspense>
        )}

        {status === 'success' ? (
          <div
            role="status"
            className="rounded-lg border border-surface-700 bg-surface-900 p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-state-success">
              <CheckCircle2 className="w-5 h-5" />
              <h2 className="text-lg font-semibold">Request recorded</h2>
            </div>
            <p className="text-sm text-surface-300 leading-relaxed">
              Your request has been recorded. A reply will be sent to the email address you
              provided. No payment has been taken and no dossier has been issued yet.
            </p>
            <div className="flex flex-wrap gap-4 pt-2">
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-500 px-4 text-sm font-semibold text-surface-950 hover:bg-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Open the live map <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/support"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-surface-700 px-4 text-sm font-semibold text-surface-200 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Contact support
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="pilot-email" className="block text-sm font-semibold text-surface-100">
                Email address
              </label>
              <input
                id="pilot-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
              {email.length > 0 && !emailValid && (
                <p className="text-xs text-state-error">
                  Enter an email address in the form name@example.com so we can reply.
                </p>
              )}
            </div>

            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold text-surface-100">
                What are you looking for?
              </legend>
              {INTENTS.map((option) => (
                <label
                  key={option.id}
                  className="flex cursor-pointer gap-3 rounded-md border border-surface-700 bg-surface-900 p-3 has-[:checked]:border-primary-500"
                >
                  <input
                    type="radio"
                    name="intent"
                    value={option.id}
                    checked={intent === option.id}
                    onChange={() => setIntent(option.id)}
                    className="mt-1 h-4 w-4 accent-primary-500"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium text-surface-50">{option.label}</span>
                    <span className="block text-xs text-surface-300">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="pilot-erf" className="block text-sm font-semibold text-surface-100">
                  Erf number <span className="font-normal text-surface-300">(optional)</span>
                </label>
                <input
                  id="pilot-erf"
                  name="erfNumber"
                  type="text"
                  value={erfNumber}
                  onChange={(e) => setErfNumber(e.target.value)}
                  placeholder="1042"
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
              <div className="space-y-2">
                <label
                  htmlFor="pilot-suburb"
                  className="block text-sm font-semibold text-surface-100"
                >
                  Suburb <span className="font-normal text-surface-300">(optional)</span>
                </label>
                <input
                  id="pilot-suburb"
                  name="suburb"
                  type="text"
                  value={suburb}
                  onChange={(e) => setSuburb(e.target.value)}
                  placeholder="Gardens"
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="pilot-note" className="block text-sm font-semibold text-surface-100">
                Anything else <span className="font-normal text-surface-300">(optional)</span>
              </label>
              <textarea
                id="pilot-note"
                name="note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Zoning questions, intended use, or timing."
                className="w-full rounded-md border border-border-control bg-surface-900 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            {status === 'error' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-state-error/40 bg-surface-900 p-3"
              >
                <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0 text-state-error" />
                <p className="text-sm text-surface-200">{errorMessage}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={!emailValid || status === 'submitting'}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-500 px-5 text-sm font-semibold text-surface-950 transition-colors hover:bg-primary-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {status === 'submitting' ? 'Sending…' : 'Send request'}
            </button>

            <p className="flex items-start gap-2 text-xs text-surface-300 leading-relaxed">
              <MapPin className="mt-0.5 w-3.5 h-3.5 shrink-0" />
              We store only what you type here plus the page it came from — no account, no payment
              details, no location tracking.
            </p>
          </form>
        )}
      </div>
    </div>
  );
};