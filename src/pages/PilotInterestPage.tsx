/**
 * ============================================================
 * FILE: src/pages/PilotInterestPage.tsx
 * PURPOSE:
<<<<<<< HEAD
 *   Public checkout handoff and B2B partner/pilot qualification page mounted
 *   at /pilot under PublicLayout. Connects single-parcel buyers directly to
 *   live PayFast checkout via CommercialSnapshotCheckoutModal, routes
 *   workspace buyers to self-serve ZAR plans, and captures qualified B2B
 *   rollout enquiries (vertical, firm name, seat range, intent) via
 *   POST /api/leads/interest.
=======
 *   Public assisted-request and dedicated-workspace enquiry form (/pilot).
 *   Self-serve PayFast checkout is available for instant single-parcel dossiers
 *   at /pricing and for monthly ZAR workspace plans in Settings > Billing.
 *   This page captures assisted dossier requests, custom multi-parcel scopes,
 *   and dedicated tenant workspace enquiries into the leads collection so a
 *   human can confirm scope by email before any payment is arranged.
>>>>>>> origin/master
 *
 * RESPONSIBILITIES:
 *   - Provide an instant PayFast single-parcel checkout trigger via lazy
 *     CommercialSnapshotCheckoutModal without blocking manual enquiries
 *   - Route billing admins to /app/settings?tab=billing and guests to /sign-up
 *   - Collect email, intent (including B2B white_label_enterprise and
 *     partner_program), optional vertical, firmName, seatRange, erfNumber,
 *     suburb, and note with query-parameter pre-fill
 *   - Post to /api/leads/interest and surface truthful loading, success, and
 *     error states (role="status", role="alert", >=44px controls, semantic tokens)
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/pilot') under PublicLayout, linked from /partners/* pages
 *   and in-app upgrade prompts.
 *
 * KEY ELEMENTS:
 *   - PilotInterestPage (exported React.FC)
 *   - INTENTS, VERTICAL_OPTIONS, SEAT_RANGE_OPTIONS
 *   - Lazy CommercialSnapshotCheckoutModal portal trigger
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState), react-dom (createPortal)
 *   - react-router (Link, useSearchParams)
 *   - lucide-react (Mail, MapPin, CheckCircle2, AlertTriangle, ArrowRight, CreditCard, Building2)
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/roles (canManageBilling)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *
 * DATA FLOW:
 *   Input: optional query params (intent, vertical, erf, firm, seats, source)
 *     plus form inputs.
 *   Output: live PayFast checkout modal for single parcels, or POST /api/leads/interest
 *     for B2B qualification and manual enquiries.
 *
 * CHANGE NOTES:
<<<<<<< HEAD
 *   - 2026-12-28: Removed stale "Online checkout is not live yet" copy, added
 *     instant PayFast single-parcel checkout callout via CommercialSnapshotCheckoutModal,
 *     self-serve workspace links, B2B partner intents (white_label_enterprise,
 *     partner_program), and optional vertical/firmName/seatRange fields with
 *     query-parameter pre-fill.
=======
 *   - 2026-11-28 (growth/reliability loop C8): introduced alongside the
 *     PricingSection CTA repoint. The R199 entry price stays real and visible on
 *     the landing page; this page is what "request" actually means until the PSP
 *     is live.
 *   - 2026-12-29: Reconciled checkout availability copy with PricingSection and SupportPage
 *     (removed stale "Online checkout is not live yet" claim; directed instant self-serve
 *     buyers to /pricing and kept /pilot for assisted/custom workspace requests).
>>>>>>> origin/master
 *   - 2026-12-21: Added query parameter pre-fill for intent, erf, and sanitized
 *     source so in-app upgrade prompts land on /pilot with context preserved.
 *   - 2026-11-28 (growth/reliability loop C8): Initial /pilot lead capture page.
 *
 * AI AGENT NOTES:
 *   - Keep the copy free of invented response times, staffed-hours, or SLA claims.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve bundle boundaries.
 *   - surface-* and primary-* tokens only; never use raw neutral or monochrome palettes.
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
  Building2,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { canManageBilling } from '@/lib/roles';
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
    hint: `One erf, statutory feasibility and advisory rates scorecard. Instant PayFast checkout from R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}.`,
  },
  {
    id: 'team_workspace',
    label: 'Multi-seat Team workspace',
    hint: 'Collaborative workspace with role permissions, shared projects, and monthly export quotas.',
  },
  {
    id: 'white_label_enterprise',
    label: 'Enterprise white-label branding',
    hint: 'Custom firm PDF headers, corporate accent colours, branded filenames, and high-volume quotas.',
  },
  {
    id: 'partner_program',
    label: 'Vertical partner onboarding',
    hint: 'Tailored rollout for Cape Town estate agencies, conveyancers, or town planning consultancies.',
  },
  {
    id: 'general',
    label: 'General enquiry',
    hint: 'Anything else about CapeWise urban property intelligence.',
  },
] as const;

const VERTICAL_OPTIONS = [
  { id: '', label: 'Select industry vertical (optional)' },
  { id: 'estate-agencies', label: 'Estate Agencies & Brokerages' },
  { id: 'conveyancers', label: 'Conveyancers & Property Law' },
  { id: 'town-planners', label: 'Town Planners & GIS Consultancies' },
  { id: 'developers', label: 'Property Developers' },
  { id: 'valuers', label: 'Municipal & Property Valuers' },
  { id: 'other', label: 'Other Property Professional' },
] as const;

const SEAT_RANGE_OPTIONS = [
  { id: '', label: 'Select team size (optional)' },
  { id: '1-5', label: '1–5 seats' },
  { id: '6-15', label: '6–15 seats (Team)' },
  { id: '16-50', label: '16–50 seats (Enterprise)' },
  { id: '50+', label: '50+ seats (Multi-branch Enterprise)' },
] as const;

type Status = 'idle' | 'submitting' | 'success' | 'error';

const VALID_INTENT_IDS = new Set<string>(INTENTS.map((option) => option.id));
const VALID_VERTICAL_IDS = new Set<string>(
  VERTICAL_OPTIONS.map((option) => option.id).filter(Boolean)
);
const VALID_SEAT_RANGES = new Set<string>(
  SEAT_RANGE_OPTIONS.map((option) => option.id).filter(Boolean)
);

function resolveInitialIntent(rawIntent: string | null): string {
  const candidate = rawIntent?.trim() ?? '';
  return VALID_INTENT_IDS.has(candidate) ? candidate : 'single_dossier';
}

function resolveInitialVertical(rawVertical: string | null): string {
  const candidate = rawVertical?.trim().toLowerCase() ?? '';
  return VALID_VERTICAL_IDS.has(candidate) ? candidate : '';
}

function resolveInitialSeatRange(rawSeats: string | null): string {
  const candidate = rawSeats?.trim() ?? '';
  return VALID_SEAT_RANGES.has(candidate) ? candidate : '';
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
    title: 'Instant Dossier Checkout & Partner Onboarding — CapeWise GIS',
    description:
      'Buy a single-parcel Cape Town feasibility dossier instantly via PayFast, start a self-serve workspace, or qualify your firm for Team and Enterprise white-label onboarding.',
  });

  const authContext = useOptionalAuth();
  const user = authContext?.user ?? null;
  const isBillingAdmin =
    Boolean(user) &&
    canManageBilling(authContext?.role ?? null) &&
    typeof authContext?.hasPermission === 'function' &&
    authContext.hasPermission('manage_billing');

  const [searchParams] = useSearchParams();
  const leadSource = sanitizeLeadSource(searchParams.get('source'));

  const [email, setEmail] = useState('');
  const [intent, setIntent] = useState<string>(() => resolveInitialIntent(searchParams.get('intent')));
  const [vertical, setVertical] = useState<string>(() =>
    resolveInitialVertical(searchParams.get('vertical'))
  );
  const [firmName, setFirmName] = useState<string>(() => (searchParams.get('firm') ?? '').trim());
  const [seatRange, setSeatRange] = useState<string>(() =>
    resolveInitialSeatRange(searchParams.get('seats'))
  );
  const [erfNumber, setErfNumber] = useState<string>(() => (searchParams.get('erf') ?? '').trim());
  const [suburb, setSuburb] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const workspaceHref = isBillingAdmin ? '/app/settings?tab=billing' : '/sign-up';
  const workspaceLabel = isBillingAdmin
    ? 'Manage workspace plans in Billing'
    : 'Start self-serve workspace';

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
          vertical: vertical || null,
          firmName: firmName.trim(),
          seatRange: seatRange || null,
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
    } catch (err: unknown) {
      setStatus('error');
      const message = err instanceof Error ? err.message : '';
      setErrorMessage(
        message === 'Failed to fetch'
          ? 'We could not reach the server. Check your connection and try again.'
          : message || 'We could not record your request.'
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
        <span className="text-surface-200">Checkout &amp; Partner Onboarding</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Mail className="w-4 h-4" aria-hidden="true" />
            Instant Checkout &amp; B2B Onboarding
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Buy a dossier or request firm onboarding
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
<<<<<<< HEAD
            Purchase a single-parcel statutory feasibility dossier online right now with PayFast, or
            submit your firm&apos;s details below for Team and Enterprise white-label onboarding.
            Rate and zoning figures in every report are advisory and must be confirmed against
            current municipal records.
=======
            Need an assisted dossier, custom multi-parcel scope, or dedicated tenant workspace?
            Leave an email address below and we will confirm your request by email before any
            payment is arranged. For instant self-serve PayFast checkout (single-parcel dossiers
            from R199 or monthly ZAR workspace plans), visit{' '}
            <Link
              to="/pricing"
              className="text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Pricing
            </Link>
            . Rate figures in every report are advisory and must be confirmed against the current
            municipal valuation roll.
>>>>>>> origin/master
          </p>
        </header>

        {/* Live Instant PayFast Checkout & Self-Serve Workspace Callout */}
        <section
          aria-labelledby="instant-checkout-heading"
          className="rounded-2xl border border-primary-500/40 bg-surface-900/90 p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
                <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                Live PayFast Checkout
              </p>
              <h2
                id="instant-checkout-heading"
                className="text-lg font-bold text-surface-50"
              >
                Need one Cape Town parcel dossier immediately?
              </h2>
              <p className="text-xs sm:text-sm text-surface-300 leading-relaxed">
                Launch instant PayFast checkout from R{DOSSIER_TIERS.TIER_1_FACTUAL.priceZar} per
                parcel — no subscription required — or create a self-serve workspace for monthly ZAR
                plans.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-testid="pilot-instant-checkout-btn"
              onClick={() => setCheckoutOpen(true)}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-surface-50 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Buy instant dossier (PayFast)
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <Link
              to={workspaceHref}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-950 px-4 py-2.5 text-sm font-semibold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Building2 className="w-4 h-4 text-primary-400" aria-hidden="true" />
              {workspaceLabel}
            </Link>
            <Link
              to="/partners"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-surface-800 bg-surface-950/60 px-3.5 py-2 text-xs font-semibold text-primary-300 transition-colors hover:border-primary-500/50 hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Preview white-label branding
            </Link>
          </div>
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
              provided. No payment has been taken from this enquiry form.
            </p>
            <div className="flex flex-wrap gap-4 pt-2">
              <Link
                to="/partners"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-500 px-4 text-sm font-semibold text-surface-950 hover:bg-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Explore partner workflows <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-surface-700 px-4 text-sm font-semibold text-surface-200 hover:text-surface-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Open the live map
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
                Work or personal email address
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
                    <span className="block text-sm font-medium text-surface-50">
                      {option.label}
                    </span>
                    <span className="block text-xs text-surface-300">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            {/* B2B Firm & Vertical Qualification Fields */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label
                  htmlFor="pilot-vertical"
                  className="block text-sm font-semibold text-surface-100"
                >
                  Industry vertical <span className="font-normal text-surface-300">(optional)</span>
                </label>
                <select
                  id="pilot-vertical"
                  name="vertical"
                  value={vertical}
                  onChange={(e) => setVertical(e.target.value)}
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {VERTICAL_OPTIONS.map((option) => (
                    <option key={option.id || 'none'} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label
                  htmlFor="pilot-seat-range"
                  className="block text-sm font-semibold text-surface-100"
                >
                  Team seats <span className="font-normal text-surface-300">(optional)</span>
                </label>
                <select
                  id="pilot-seat-range"
                  name="seatRange"
                  value={seatRange}
                  onChange={(e) => setSeatRange(e.target.value)}
                  className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {SEAT_RANGE_OPTIONS.map((option) => (
                    <option key={option.id || 'none'} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="pilot-firm-name"
                className="block text-sm font-semibold text-surface-100"
              >
                Firm or agency name <span className="font-normal text-surface-300">(optional)</span>
              </label>
              <input
                id="pilot-firm-name"
                name="firmName"
                type="text"
                maxLength={120}
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                placeholder="Atlantic Seaboard Realty"
                className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-900 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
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
                Anything else <span className="font-normal text-surface-300">(optional)</span>
              </label>
              <textarea
                id="pilot-note"
                name="note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="White-label branding needs, zoning questions, or rollout timing."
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
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-md bg-primary-500 px-5 text-sm font-semibold text-surface-950 transition-colors hover:bg-primary-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {status === 'submitting' ? 'Sending…' : 'Send enquiry'}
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
                  user={user}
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
                  user={user}
                  erfNumber={erfNumber}
                  suburb={suburb}
                  initialProfile="TIER_1_FACTUAL"
                />
              </Suspense>
            ))}
    </div>
  );
};
