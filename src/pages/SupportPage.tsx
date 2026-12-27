/**
 * ============================================================
 * FILE: src/pages/SupportPage.tsx
 * PURPOSE:
 *   Public support & FAQ page with persistent ticket intake. Allows public
 *   visitors and signed-in analysts to submit general, parcel data, account
 *   deletion, or POPIA/PAIA enquiries and read interactive FAQ answers.
 *
 * RESPONSIBILITIES:
 *   - Render an interactive support submission form backed by POST /api/support/tickets
 *   - Prefill category, erf number, and suburb from URL query parameters
 *   - Validate email and message client-side with accessible inline errors
 *   - Display a confirmation card with the unique ticket reference ID on success
 *   - Render accessible, stateful FAQ disclosure panels with accurate aria-expanded
 *   - Link to /privacy, /verify, /sources, and /app/map with no dead ends
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/support') under PublicLayout. Guest-reachable without
 *   sign-in; attaches verified Firebase Bearer token when a signed-in user
 *   submits from the workspace.
 *
 * KEY ELEMENTS:
 *   - SupportPage (exported component)
 *   - Interactive support ticket form (#support-form)
 *   - Stateful FAQ disclosure accordion
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - @/hooks/useRouteMeta
 *   - @/lib/firebase (auth)
 *   - @/lib/supportTickets (SUPPORT_CATEGORY_OPTIONS, isValidSupportEmail, parseSupportSearchParams)
 *
 * DATA FLOW:
 *   Input: URL query params (category, erf, suburb) + user form input.
 *   Output: POST /api/support/tickets -> confirmation card with referenceId.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Added interactive support ticket form with URL query prefill,
 *     fixed FAQ disclosure state and aria-expanded toggling, and replaced the
 *     self-referential /support link with an in-page #support-form anchor.
 *   - 2026-11-07: Standardized FAQ link classes and elevated muted text to text-surface-200/300 for WCAG 2.2 AA compliance.
 *   - 2026-11-04: Created to satisfy visitor job "find an answer."
 *
 * AI AGENT NOTES:
 *   - Keep answers and form copy factual; no invented response times, phone
 *     numbers, or SLA guarantees.
 *   - surface-950 is sanctioned here because PublicLayout applies .public-editorial.
 *   - All buttons, links, and form inputs must maintain min-h-[44px] touch targets.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import {
  SUPPORT_CATEGORY_OPTIONS,
  getSupportCategoryLabel,
  getSupportStatusLabel,
  isValidSupportEmail,
  parseSupportSearchParams,
  type SupportTicketCategory,
  type SupportTicketSummary,
} from '@/lib/supportTickets';
import {
  HelpCircle,
  MapPin,
  BookOpen,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  Send,
  Mail,
  Clock,
  RefreshCw,
} from 'lucide-react';

type FAQ = {
  q: string;
  a: React.ReactNode;
};

type SubmitStatus = 'idle' | 'submitting' | 'success' | 'error';

const linkClass =
  'text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

export const SupportPage: React.FC = () => {
  useRouteMeta({
    title: 'Support & FAQ — CapeWise GIS',
    description:
      'Submit a support, parcel data, account deletion, or POPIA/PAIA enquiry, and browse answers to common CapeWise questions.',
  });

  const optionalAuth = useOptionalAuth();
  const activeUser = optionalAuth?.user ?? auth?.currentUser ?? null;

  const [searchParams] = useSearchParams();
  const initialPrefill = parseSupportSearchParams(searchParams);

  const [email, setEmail] = useState<string>(() => activeUser?.email || '');
  const [category, setCategory] = useState<SupportTicketCategory>(initialPrefill.category);
  const [erfNumber, setErfNumber] = useState<string>(initialPrefill.erfNumber);
  const [suburb, setSuburb] = useState<string>(initialPrefill.suburb);
  const [message, setMessage] = useState<string>('');
  const [status, setStatus] = useState<SubmitStatus>('idle');
  const [referenceId, setReferenceId] = useState<string>('');
  const [receiptSent, setReceiptSent] = useState<boolean | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState<string>('');
  const [submittedCategory, setSubmittedCategory] = useState<SupportTicketCategory>(
    initialPrefill.category,
  );
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; message?: string }>({});
  const [openFaqs, setOpenFaqs] = useState<Record<number, boolean>>({});
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState<boolean>(false);
  const [ticketsError, setTicketsError] = useState<string>('');
  const [ticketsRefreshKey, setTicketsRefreshKey] = useState<number>(0);

  const formRef = useRef<HTMLFormElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (activeUser?.email) {
      setEmail((prev) => (prev.trim() ? prev : activeUser.email || ''));
    }
  }, [activeUser?.email]);

  useEffect(() => {
    if (!activeUser || typeof activeUser.getIdToken !== 'function') {
      setTickets([]);
      setTicketsLoading(false);
      setTicketsError('');
      return;
    }

    let cancelled = false;
    setTicketsLoading(true);
    setTicketsError('');

    const loadTickets = async () => {
      try {
        const token = await activeUser.getIdToken();
        if (!token || cancelled) {
          if (!cancelled) setTicketsLoading(false);
          return;
        }
        const response = await fetch('/api/support/tickets', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        const payload = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) {
          throw new Error(payload?.error || 'Could not load your recent support requests.');
        }
        setTickets(Array.isArray(payload?.tickets) ? payload.tickets : []);
      } catch (err: any) {
        if (!cancelled) {
          setTicketsError(
            err?.message === 'Failed to fetch'
              ? 'Could not reach the server to load your support history.'
              : err?.message || 'Could not load your recent support requests.',
          );
        }
      } finally {
        if (!cancelled) {
          setTicketsLoading(false);
        }
      }
    };

    void loadTickets();
    return () => {
      cancelled = true;
    };
  }, [activeUser, ticketsRefreshKey]);

  useEffect(() => {
    const parsed = parseSupportSearchParams(searchParams);
    if (searchParams.has('category')) {
      setCategory(parsed.category);
    }
    if (searchParams.has('erf') || searchParams.has('erfNumber')) {
      setErfNumber(parsed.erfNumber);
    }
    if (searchParams.has('suburb')) {
      setSuburb(parsed.suburb);
    }
  }, [searchParams]);

  const toggleFaq = (idx: number) => {
    setOpenFaqs((prev) => ({
      ...prev,
      [idx]: !prev[idx],
    }));
  };

  const handleFocusSupportForm = (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (status === 'success') {
      setStatus('idle');
    }
    const target = formRef.current ?? document.getElementById('support-form');
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    window.setTimeout(() => {
      emailInputRef.current?.focus();
    }, 50);
  };

  const faqs: FAQ[] = [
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
          <a href="#support-form" onClick={handleFocusSupportForm} className={linkClass}>
            the support form above
          </a>{' '}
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
          Go to your{' '}
          <Link to="/app/profile" className={linkClass}>
            profile settings
          </Link>{' '}
          after signing in to submit an account deletion request, or select &ldquo;Account
          deletion&rdquo; in the support form on this page. Account deletion removes your Firebase
          Auth profile, map preferences, saved projects, bookmarks, and uploaded datasets. For
          detail, see{' '}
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
          Browsing parcels, the data catalog, and report verification are free, and every new
          workspace starts on the Pilot (Free) tier with 2 seats and 5 monthly exports. Workspace
          owners can upgrade to self-serve monthly ZAR plans — Pro (R299/mo), Team (R660/mo), or
          Enterprise (R1,990/mo) — download VAT-ready receipts, or cancel auto-renewal anytime from{' '}
          <Link to="/app/settings?tab=billing" className={linkClass}>
            Tenant Settings &rarr; Billing &amp; Plans
          </Link>
          .
        </>
      ),
    },
    {
      q: 'How do I contact support?',
      a: (
        <>
          Submit your enquiry using the support form on this page, or open Support &amp; Data
          Requests in your profile settings. Every submission is recorded with a reference ID so it
          can be tracked electronically.
        </>
      ),
    },
  ];

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'submitting') return;

    const trimmedEmail = email.trim();
    const trimmedMessage = message.trim();
    const nextErrors: { email?: string; message?: string } = {};

    if (!isValidSupportEmail(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address (for example, name@example.com) so we can reply.';
    }
    if (trimmedMessage.length === 0) {
      nextErrors.message = 'Enter a message describing your question or issue.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      if (nextErrors.email) {
        emailInputRef.current?.focus();
      } else if (nextErrors.message) {
        messageInputRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setErrorMessage('');
    setStatus('submitting');

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (activeUser && typeof activeUser.getIdToken === 'function') {
        try {
          const token = await activeUser.getIdToken();
          if (token) {
            headers.Authorization = `Bearer ${token}`;
          }
        } catch {
          // Guest-reachable endpoint: continue without auth header if token lookup fails.
        }
      }

      const response = await fetch('/api/support/tickets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: trimmedEmail,
          category,
          erfNumber: erfNumber.trim(),
          suburb: suburb.trim(),
          message: trimmedMessage,
          source: 'support_page',
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'We could not record your support request.');
      }

      const newRefId = String(payload.referenceId || payload.id || '');
      const didSendReceipt = Boolean(payload.receiptSent);
      setReferenceId(newRefId);
      setReceiptSent(didSendReceipt);
      setSubmittedEmail(trimmedEmail);
      setSubmittedCategory(category);
      setStatus('success');
      setMessage('');

      if (activeUser && newRefId) {
        const createdTicket: SupportTicketSummary = {
          id: newRefId,
          referenceId: newRefId,
          category,
          status: 'open',
          erfNumber: erfNumber.trim() || null,
          suburb: suburb.trim() || null,
          source: 'support_page',
          receiptSent: didSendReceipt,
          createdAt: new Date().toISOString(),
        };
        setTickets((prev) => [createdTicket, ...prev.filter((item) => item.id !== newRefId)]);
      }
    } catch (err: any) {
      setStatus('error');
      setErrorMessage(
        err?.message === 'Failed to fetch'
          ? 'We could not reach the server. Check your connection and try again.'
          : err?.message || 'We could not record your support request.',
      );
    }
  };

  const selectedCategoryOption =
    SUPPORT_CATEGORY_OPTIONS.find((opt) => opt.value === category) ?? SUPPORT_CATEGORY_OPTIONS[0];
  const submittedCategoryLabel =
    SUPPORT_CATEGORY_OPTIONS.find((opt) => opt.value === submittedCategory)?.label ??
    'Support request';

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
          <BookOpen className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Support</span>
      </nav>

      <div className="max-w-3xl mx-auto space-y-10">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <HelpCircle className="w-4 h-4" aria-hidden="true" />
            Support &amp; FAQ
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Help &amp; Support
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            Submit a support enquiry, report a parcel data discrepancy, or log a POPIA, PAIA, or
            account deletion request. You can also browse common answers below or review{' '}
            <Link to="/privacy" className={linkClass}>
              Privacy &amp; Your Data
            </Link>{' '}
            and{' '}
            <Link to="/verify" className={linkClass}>
              Verify Report
            </Link>
            .
          </p>
        </header>

        {/* Support Ticket Intake Form */}
        <section
          aria-labelledby="support-form-heading"
          className="bg-surface-900 border border-surface-800 rounded-xl p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-1">
            <h2 id="support-form-heading" className="text-xl font-bold text-surface-50">
              Submit a support request
            </h2>
            <p className="text-sm text-surface-300">
              Your request is saved with a reference ID so our team can track and reply by email.
            </p>
          </div>

          {status === 'success' ? (
            <div
              id="support-form"
              role="status"
              className="rounded-lg border border-surface-700 bg-surface-950/60 p-6 space-y-4"
            >
              <div className="flex items-center gap-2 text-state-success">
                <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h3 className="text-lg font-semibold text-surface-50">Support request recorded</h3>
              </div>
              <p className="text-sm text-surface-300 leading-relaxed">
                Your <span className="font-medium text-surface-100">{submittedCategoryLabel}</span>{' '}
                request has been logged. Keep the reference ID below for your records.
              </p>
              <div
                data-testid="support-receipt-status"
                className="flex items-start gap-2 rounded-md border border-surface-700 bg-surface-900/70 px-4 py-3 text-sm text-surface-200"
              >
                <Mail className="w-4 h-4 mt-0.5 shrink-0 text-primary-400" aria-hidden="true" />
                <span>
                  {receiptSent
                    ? `A confirmation email with your reference ID has been sent to ${submittedEmail}.`
                    : 'Your request is saved in our queue. Email receipt delivery is currently unavailable, so please save the reference ID below.'}
                </span>
              </div>
              <div className="rounded-md border border-surface-700 bg-surface-900 px-4 py-3">
                <span className="block text-xs font-mono uppercase tracking-wider text-surface-300">
                  Ticket reference ID
                </span>
                <span
                  data-testid="support-ticket-reference"
                  className="block mt-1 font-mono text-base font-semibold text-primary-400 break-all"
                >
                  {referenceId}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStatus('idle');
                    setReferenceId('');
                    setReceiptSent(null);
                    setErrorMessage('');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary-500 px-4 text-sm font-semibold text-surface-950 hover:bg-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Submit another request
                </button>
                <Link
                  to="/app/map"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-surface-700 px-4 text-sm font-semibold text-surface-200 hover:text-surface-50 hover:border-surface-600 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Open the map
                </Link>
              </div>
            </div>
          ) : (
            <form
              id="support-form"
              ref={formRef}
              onSubmit={handleSubmit}
              noValidate
              className="space-y-5"
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <label
                    htmlFor="support-email"
                    className="block text-sm font-semibold text-surface-100"
                  >
                    Email address <span className="text-state-error" aria-hidden="true">*</span>
                  </label>
                  <input
                    ref={emailInputRef}
                    id="support-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email && isValidSupportEmail(e.target.value)) {
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next.email;
                          return next;
                        });
                      }
                    }}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? 'support-email-error' : undefined}
                    className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-950/60 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                  {fieldErrors.email && (
                    <p id="support-email-error" role="alert" className="text-xs text-state-error">
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="support-category"
                    className="block text-sm font-semibold text-surface-100"
                  >
                    Enquiry category <span className="text-state-error" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="support-category"
                    name="category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                    aria-describedby="support-category-hint"
                    className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-950/60 px-3 text-sm text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {SUPPORT_CATEGORY_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        className="bg-surface-900 text-surface-100"
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <p id="support-category-hint" className="text-xs text-surface-300">
                    {selectedCategoryOption.hint}
                  </p>
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <label
                    htmlFor="support-erf"
                    className="block text-sm font-semibold text-surface-100"
                  >
                    Erf number <span className="font-normal text-surface-300">(optional)</span>
                  </label>
                  <input
                    id="support-erf"
                    name="erfNumber"
                    type="text"
                    maxLength={32}
                    value={erfNumber}
                    onChange={(e) => setErfNumber(e.target.value)}
                    placeholder="e.g. 12345"
                    className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-950/60 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="support-suburb"
                    className="block text-sm font-semibold text-surface-100"
                  >
                    Suburb <span className="font-normal text-surface-300">(optional)</span>
                  </label>
                  <input
                    id="support-suburb"
                    name="suburb"
                    type="text"
                    maxLength={120}
                    value={suburb}
                    onChange={(e) => setSuburb(e.target.value)}
                    placeholder="e.g. Sea Point"
                    className="w-full min-h-[44px] rounded-md border border-border-control bg-surface-950/60 px-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="support-message"
                  className="block text-sm font-semibold text-surface-100"
                >
                  Message <span className="text-state-error" aria-hidden="true">*</span>
                </label>
                <textarea
                  ref={messageInputRef}
                  id="support-message"
                  name="message"
                  rows={4}
                  maxLength={2000}
                  required
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (fieldErrors.message && e.target.value.trim().length > 0) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.message;
                        return next;
                      });
                    }
                  }}
                  placeholder="Describe your question, the parcel discrepancy you observed, or your compliance request."
                  aria-invalid={Boolean(fieldErrors.message)}
                  aria-describedby={fieldErrors.message ? 'support-message-error' : undefined}
                  className="w-full rounded-md border border-border-control bg-surface-950/60 p-3 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
                {fieldErrors.message && (
                  <p id="support-message-error" role="alert" className="text-xs text-state-error">
                    {fieldErrors.message}
                  </p>
                )}
              </div>

              {status === 'error' && errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-state-error/60 bg-surface-950/60 p-3 text-sm text-state-error"
                >
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <button
                  type="submit"
                  disabled={status === 'submitting'}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-500 px-5 text-sm font-semibold text-surface-950 hover:bg-primary-400 disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  {status === 'submitting' ? 'Submitting…' : 'Submit support request'}
                </button>
                <p className="text-xs text-surface-300">
                  Required fields are marked with <span className="text-state-error">*</span>.
                </p>
              </div>
            </form>
          )}
        </section>

        {/* Signed-in user's recent support ticket history */}
        {activeUser && (
          <section
            aria-labelledby="support-history-heading"
            className="bg-surface-900 border border-surface-800 rounded-xl p-6 sm:p-8 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <h2 id="support-history-heading" className="text-xl font-bold text-surface-50">
                  Your recent support requests
                </h2>
                <p className="text-sm text-surface-300">
                  Requests submitted while signed in remain listed here with their reference IDs and current status.
                </p>
              </div>
              {!ticketsLoading && (
                <button
                  type="button"
                  onClick={() => setTicketsRefreshKey((prev) => prev + 1)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-surface-700 px-3 text-xs font-semibold text-surface-200 hover:text-surface-50 hover:border-surface-600 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Refresh
                </button>
              )}
            </div>

            {ticketsLoading ? (
              <p className="text-sm text-surface-300">Loading your recent support requests…</p>
            ) : ticketsError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-state-error/60 bg-surface-950/60 p-3 text-sm text-state-error"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {ticketsError}
                </span>
                <button
                  type="button"
                  onClick={() => setTicketsRefreshKey((prev) => prev + 1)}
                  className="inline-flex min-h-[44px] items-center rounded-md border border-surface-700 px-3 text-xs font-semibold text-surface-100 hover:border-surface-500 cursor-pointer"
                >
                  Try again
                </button>
              </div>
            ) : tickets.length === 0 ? (
              <p className="text-sm text-surface-300">
                You have not submitted any support requests while signed in yet.
              </p>
            ) : (
              <ul className="space-y-3" data-testid="support-ticket-history">
                {tickets.map((ticket) => {
                  const formattedDate = ticket.createdAt
                    ? new Date(ticket.createdAt).toLocaleDateString('en-ZA', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })
                    : null;
                  const parcelParts = [
                    ticket.erfNumber ? `Erf ${ticket.erfNumber}` : null,
                    ticket.suburb || null,
                  ].filter(Boolean);

                  return (
                    <li
                      key={ticket.id}
                      data-testid="support-history-item"
                      className="rounded-lg border border-surface-800 bg-surface-950/60 p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-primary-400 break-all">
                          {ticket.referenceId}
                        </span>
                        <span className="inline-flex items-center rounded-full border border-surface-700 bg-surface-900 px-2.5 py-0.5 text-xs font-semibold text-surface-100">
                          {getSupportStatusLabel(ticket.status)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-surface-300">
                        <span className="font-medium text-surface-200">
                          {getSupportCategoryLabel(ticket.category)}
                        </span>
                        {parcelParts.length > 0 && <span>{parcelParts.join(' · ')}</span>}
                        {formattedDate && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            {formattedDate}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                          {ticket.receiptSent ? 'Email receipt sent' : 'Queued'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* Interactive FAQ Disclosures */}
        <section className="space-y-3" aria-labelledby="faq-heading">
          <h2 id="faq-heading" className="text-xl font-bold text-surface-50">
            Frequently asked questions
          </h2>
          <div className="space-y-3">
            {faqs.map(({ q, a }, idx) => {
              const isOpen = Boolean(openFaqs[idx]);
              return (
                <div
                  key={idx}
                  className="bg-surface-900 border border-surface-800 rounded-xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => toggleFaq(idx)}
                    className="flex w-full min-h-[44px] items-center justify-between gap-3 px-5 py-4 text-left hover:bg-surface-800/50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    aria-expanded={isOpen}
                    aria-controls={`faq-${idx}`}
                  >
                    <span className="flex items-center gap-3">
                      <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-surface-200">{q}</span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-surface-300 shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    id={`faq-${idx}`}
                    hidden={!isOpen}
                    className="px-5 pb-4 text-surface-300 text-sm leading-relaxed"
                  >
                    {a}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-surface-900 border border-surface-800 rounded-xl p-6 flex items-start gap-3">
          <div className="w-8 h-8 rounded bg-surface-950 flex items-center justify-center shrink-0 text-primary-400">
            <BookOpen className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-semibold text-surface-200">Related resources</h3>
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
