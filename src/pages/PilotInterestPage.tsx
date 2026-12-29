/**
 * ============================================================
 * FILE: src/pages/PilotInterestPage.tsx
 * PURPOSE:
 *   Public B2B qualification form and single-parcel checkout handoff at /pilot.
 *   Routes single-parcel buyers directly into live PayFast checkout via
 *   CommercialSnapshotCheckoutModal while capturing qualified Team,
 *   Enterprise white-label, and partner programme enquiries into
 *   POST /api/leads/interest.
 *
 * RESPONSIBILITIES:
 *   - Expose an instant checkout banner wired to CommercialSnapshotCheckoutModal
 *     for visitors purchasing a single-parcel dossier today
 *   - Collect a valid email address, selected B2B intent, optional vertical,
 *     and optional parcel reference (erf number + suburb)
 *   - Pre-fill intent, vertical, erf, and sanitized source from query parameters
 *   - Post to /api/leads/interest and surface truthful loading, success and
 *     error states (retry is re-submitting the same form)
 *   - Never claim an invented SLA, delivery time, or municipal endorsement
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/pilot') under PublicLayout. Linked from /partners,
 *   in-app upgrade prompts, and enterprise onboarding CTAs.
 *
 * KEY ELEMENTS:
 *   - PilotInterestPage (exported React.FC)
 *   - INTENTS: radio options aligned with server LEAD_INTENTS
 *   - VERTICAL_OPTIONS: optional B2B vertical selector
 *   - handleSubmit: client-side email precheck, POST, and state transition
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState), react-dom (createPortal)
 *   - react-router (Link, useSearchParams)
 *   - lucide-react (Mail, MapPin, CheckCircle2, AlertTriangle, ArrowRight, CreditCard)
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *
 * DATA FLOW:
 *   Input: optional query params (intent, vertical, erf, source) plus user-entered
 *     email, intent, vertical, erf number, suburb, and note.
 *   Output: opens CommercialSnapshotCheckoutModal for instant single-parcel
 *     PayFast checkout, or posts to POST /api/leads/interest (rate-limited,
 *     guest-reachable).
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed stale offline-checkout notice, added live PayFast
 *     instant checkout banner wired to CommercialSnapshotCheckoutModal, and
 *     expanded intents with white_label_enterprise, partner_program, and
 *     optional vertical pre-fill.
 *   - 2026-12-21: Added query parameter pre-fill for intent, erf, and sanitized
 *     source so in-app upgrade prompts land on /pilot with context preserved.
 *   - 2026-11-28 (growth/reliability loop C8): introduced /pilot lead capture.
 *
 * AI AGENT NOTES:
 *   - Keep the copy free of invented response times, staffed-hours or SLA claims.
 *   - The server validates the email independently. The client-side check exists
 *     only to save a round trip; it is not the guard.
 *   - surface-* and primary-* tokens only. surface-950 is sanctioned here because
 *     PublicLayout applies .public-editorial (LPD-005).
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router';
import {
  Mail,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  CreditCard,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const INTENTS = [
  {
    id: 'single_dossier',
    label: 'Single-parcel feasibility dossier',
    hint: `One erf, statutory feasibility and advisory rates scorecard (instant checkout from R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}, or enquire below).`,
  },
  {
    id: 'team_workspace',
    label: 'Dedicated tenant workspace',
    hint: 'Multi-seat team collaboration, role permissions, and verifiable exports for a firm.',
  },
  {
    id: 'white_label_enterprise',
    label: 'Enterprise white-label branding & rollout',
    hint: 'Custom agency or firm logo, colours, disclaimer on exported PDFs, API access, and up to 50 seats.',
  },
  {
    id: 'partner_program',
    label: 'Partner programme enquiry',
    hint: 'Estate agencies, conveyancing practices, and town planning firms exploring ongoing rollout.',
  },
  {
    id: 'general',
    label: 'General enquiry',
    hint: 'Anything else about CapeWise urban property intelligence.',
  },
] as const;

const VERTICAL_OPTIONS = [
  { value: '', label: 'Select your practice area (optional)' },
  { value: 'estate_agency', label: 'Estate Agency' },
  { value: 'conveyancer', label: 'Conveyancer / Legal' },
  { value: 'town_planner', label: 'Town Planner / GIS' },
  { value: 'property_developer', label: 'Property Developer' },
  { value: 'municipal_valuer', label: 'Municipal Valuer' },
  { value: 'other', label: 'Other' },
] as const;

type Status = 'idle' | 'submitting' | 'success' | 'error';

const VALID_INTENT_IDS = new Set<string>(INTENTS.map((option) => option.id));
const VALID_VERTICAL_VALUES = new Set<string>(
  VERTICAL_OPTIONS.map((option) => option.value).filter(Boolean)
);

function resolveInitialIntent(rawIntent: string | null): string {
  const candidate = rawIntent?.trim() ?? '';
  return VALID_INTENT_IDS.has(candidate) ? candidate : 'single_dossier';
}

function resolveInitialVertical(rawVertical: string | null): string {
  const cleaned = (rawVertical ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
  return VALID_VERTICAL_VALUES.has(cleaned) ? cleaned : '';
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
    title: 'Team, White-Label & Dossier Enquiries — CapeWise GIS',
    description:
      'Buy a single-parcel feasibility dossier immediately with PayFast, or enquire about Team, Enterprise white-label branding, and partner rollouts.',
  });

  const authContext = useOptionalAuth();
  const [searchParams] = useSearchParams();
  const leadSource = sanitizeLeadSource(searchParams.get('source'));

  const [email, setEmail] = useState('');
  const [intent, setIntent] = useState<string>(() => resolveInitialIntent(searchParams.get('intent')));
  const [vertical, setVertical] = useState<string>(() =>
    resolveInitialVertical(searchParams.get('vertical'))
  );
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
          ...(vertical ? { vertical } : {}),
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
          <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Enquiries &amp; Checkout</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Mail className="w-4 h-4" aria-hidden="true" />
            Team, White-Label &amp; Dossier Enquiries
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Buy a dossier or request a team rollout
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Need one parcel dossier today? Open instant PayFast checkout below. For multi-seat
            Team workspaces, Enterprise white-label PDF branding, or partner rollouts, leave your
            details and we will reply by email. Rate figures in every report are advisory and must
            be confirmed against the current municipal valuation roll.
          </p>
        </header>

        {/* Instant Single-Parcel PayFast Checkout Banner */}
        <section
          aria-labelledby="instant-checkout-banner-heading"
          className="rounded-xl border border-primary-500/40 bg-surface-900 p-5 space-y-4"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                Instant PayFast Checkout
              </div>
              <h2
                id="instant-checkout-banner-heading"
                className="text-lg font-bold text-surface-50"
              >
                Purchasing a single parcel dossier?
              </h2>
              <p className="text-xs sm:text-sm text-surface-300 leading-relaxed">
                Order Tier 1 (R{DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}) or Tier 2 (R
                {DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}) directly online with PayFast — no
                account required.
              </p>
            </div>
            <button
              type="button"
              data-testid="pilot-instant-checkout-btn"
              onClick={() => setCheckoutOpen(true)}
              className="inline-flex shrink-0 min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Buy instant dossier
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs text-surface-300">
            Evaluating multi-seat firm plans?{' '}
            <Link
              to="/partners"
              className="font-semibold text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Compare Team &amp; Enterprise on the Partners hub
            </Link>
            .
          </p>
        </section>

        {status === 'success' ? (
          <div
            role="status"
            className="rounded-lg border border-surface-700 bg-surface-900 p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-state-success">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              <h2 className="text-lg font-semibold">Request recorded</h2>
            </div>
            <p className="text-sm text-surface-300 leading-relaxed">
              Your enquiry has been recorded. A reply will be sent to the email address you
              provided. No payment has been taken from this form.
            </p>
            <div className="flex flex-wrap gap-4 pt-2">
              <Link
                to="/partners"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-500 px-4 text-sm font-semibold text-surface-950 hover:bg-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Explore Partners hub <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-surface-700 px-4 text-sm font-semibold text-surface-200 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Open the live map
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="pilot-email" className="block text-sm font-semibold text-surface-100">
                Work email address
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

            <div className="space-y-2">
              <label
                htmlFor="pilot-vertical"
                className="block text-sm font-semibold text-surface-100"
              >
                Practice area / vertical{' '}
                <span className="font-normal text-surface-300">(optional)</span>
              </label>
              <select
                id="pilot-vertical"
                name="vertical"
                value={vertical}
                onChange={(e) => setVertical(e.target.value)}
                className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {VERTICAL_OPTIONS.map((option) => (
                  <option key={option.value || 'none'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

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
                Team size or requirements{' '}
                <span className="font-normal text-surface-300">(optional)</span>
              </label>
              <textarea
                id="pilot-note"
                name="note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Seat count, white-label branding needs, zoning questions, or timing."
                className="w-full rounded-md border border-border-control bg-surface-900 px-3 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>

            {status === 'error' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-state-error/40 bg-surface-900 p-3"
              >
                <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0 text-state-error" aria-hidden="true" />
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
              <MapPin className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              We store only what you type here plus the page it came from — no account, no payment
              details, no location tracking.
            </p>
          </form>
        )}
      </div>

      {checkoutOpen &&
        (typeof document !== 'undefined'
          ? createPortal(
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={checkoutOpen}
                  onClose={() => setCheckoutOpen(false)}
                  user={authContext?.user ?? null}
                  erfNumber={erfNumber}
                  suburb={suburb}
                  initialProfile="TIER_1_FACTUAL"
                />
              </Suspense>,
              document.body
            )
          : (
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={checkoutOpen}
                  onClose={() => setCheckoutOpen(false)}
                  user={authContext?.user ?? null}
                  erfNumber={erfNumber}
                  suburb={suburb}
                  initialProfile="TIER_1_FACTUAL"
                />
              </Suspense>
            ))}
    </div>
  );
};
