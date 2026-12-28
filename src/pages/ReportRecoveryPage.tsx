/**
 * ============================================================
 * FILE: src/pages/ReportRecoveryPage.tsx
 * PURPOSE:
 *   Public report recovery page mounted at /support/report-recovery under
 *   PublicLayout. Allows buyers whose 24-hour download link has expired to
 *   verify their purchase email and seal code and obtain a fresh short-lived
 *   download link.
 *
 * RESPONSIBILITIES:
 *   - Pre-fill sealId and display expired-link context from URL query params.
 *   - Submit buyerEmail + sealId to POST /api/commercial/recovery/request.
 *   - Display a uniform email delivery confirmation without leaking whether
 *     an order exists or exposing download links inline.
 *   - Provide links back to Home, Support, and Public Verification (/verify).
 *
 * ARCHITECTURE ROLE:
 *   Public support recovery route mounted in src/App.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - ReportRecoveryPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: buyerEmail, sealId / shortCode
 *   Output: Uniform confirmation notice for out-of-band email delivery
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to mount /support/report-recovery route.
 *   - 2026-12-24: Removed inline download link rendering in favor of out-of-band email delivery.
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-*, and focus-ring tokens only.
 *   - Never include internal governance markers in user-facing JSX copy.
 * ============================================================
 */

import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';

type RecoveryStatus = 'idle' | 'submitting' | 'submitted' | 'error';

const DEFAULT_CONFIRMATION_MESSAGE =
  'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.';

export const ReportRecoveryPage: React.FC = () => {
  useRouteMeta({
    title: 'Recover a report link — CapeWise GIS',
    description:
      'Request a fresh short-lived download link for a previously purchased CapeWise feasibility dossier after the 24-hour window expires.',
  });

  const [searchParams] = useSearchParams();
  const initialSealId = searchParams.get('sealId') || '';
  const expiredReason = searchParams.get('reason') === 'TOKEN_EXPIRED';

  const [buyerEmail, setBuyerEmail] = useState('');
  const [sealId, setSealId] = useState(initialSealId);
  const [status, setStatus] = useState<RecoveryStatus>('idle');
  const [message, setMessage] = useState('');

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(buyerEmail.trim());
  const sealValid = sealId.trim().length >= 6;

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailValid || !sealValid || status === 'submitting') return;

    setStatus('submitting');
    setMessage('');

    try {
      const response = await fetch(resolveApiUrl('/api/commercial/recovery/request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: buyerEmail.trim(),
          sealId: sealId.trim(),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || 'We could not process your recovery request right now.');
      }

      setStatus('submitted');
      setMessage(data?.message || DEFAULT_CONFIRMATION_MESSAGE);
    } catch (err: any) {
      setStatus('error');
      setMessage(
        err?.message === 'Failed to fetch'
          ? 'We could not reach the server. Check your connection and try again.'
          : err?.message || 'We could not process your recovery request right now.'
      );
    }
  };

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-2xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <Link
          to="/support"
          className="inline-flex min-h-[44px] items-center hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          Support
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Report Recovery</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Clock className="w-4 h-4" aria-hidden="true" />
            Report Link Recovery
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-fg-primary">
            Recover your sealed PDF dossier
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
            For security, dossier download links expire 24 hours after purchase. Enter the email
            address used at checkout and your seal ID or short code (for example{' '}
            <span className="font-mono text-fg-primary">CW-A1B2C3D4</span>) to verify your order
            and generate a fresh download link.
          </p>
        </header>

        {expiredReason && (
          <div
            role="status"
            className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 flex items-start gap-3 text-sm text-fg-primary"
          >
            <Clock className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              Your previous download link has expired after the 24-hour entitlement window. Verify
              your purchase details below to obtain a fresh link.
            </p>
          </div>
        )}

        {status === 'submitted' && (
          <div
            role="status"
            className="rounded-2xl border border-border-default bg-elevated p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-primary-400">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              <h2 className="text-base font-bold text-fg-primary">Recovery request received</h2>
            </div>
            <p className="text-sm text-fg-secondary leading-relaxed">{message}</p>
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex items-start gap-3 text-sm text-fg-primary"
          >
            <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <p>{message}</p>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-5"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="recovery-email"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Purchase Email Address
            </label>
            <input
              id="recovery-email"
              type="email"
              required
              autoComplete="email"
              value={buyerEmail}
              onChange={(e) => setBuyerEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-4 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="recovery-seal-id"
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Seal ID or Short Code
            </label>
            <input
              id="recovery-seal-id"
              type="text"
              required
              value={sealId}
              onChange={(e) => setSealId(e.target.value)}
              placeholder="CW-A1B2C3D4 or 64-character SHA-256 seal ID"
              className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-4 font-mono text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <button
            type="submit"
            disabled={!emailValid || !sealValid || status === 'submitting'}
            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-fg-primary hover:bg-primary-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {status === 'submitting' ? (
              <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            )}
            {status === 'submitting' ? 'Verifying purchase…' : 'Request fresh download link'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-4 text-xs text-fg-secondary">
          <Link
            to="/verify"
            className="inline-flex min-h-[44px] items-center gap-1 text-primary-400 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Verify a report seal <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <Link
            to="/support"
            className="inline-flex min-h-[44px] items-center gap-1 text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Support &amp; FAQ
          </Link>
        </div>
      </div>
    </div>
  );
};
