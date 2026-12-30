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
 *   - Pre-fill sealId or orderRef/erfNumber and display expired-link context from URL query params.
 *   - Allow buyers to toggle between recovering with a seal code or with an Erf number / payment reference.
 *   - Submit buyerEmail + lookup identifier to POST /api/commercial/recovery/request.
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
 *   Input: buyerEmail + (sealId / shortCode OR erfNumber / paymentReference)
 *   Output: Uniform confirmation notice for out-of-band email delivery
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Pre-fill sealId from localStorage browser cache when URL query omits
 *     lookup parameters; added lookup mode toggle for Erf number / payment reference
 *     fallback recovery and URL query pre-fill for orderRef / paymentReference / erfNumber.
 *   - 2026-12-24: Removed inline download link rendering in favor of out-of-band email delivery.
 *   - 2026-12-21: Created to mount /support/report-recovery route.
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
import { readCachedCommercialSeal } from '@/lib/commercialSealCache';
import { resolveApiUrl } from '@/utils/apiConfig';

type RecoveryStatus = 'idle' | 'submitting' | 'submitted' | 'error';
type RecoveryLookupMode = 'seal' | 'order';

const DEFAULT_CONFIRMATION_MESSAGE =
  'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.';

export const ReportRecoveryPage: React.FC = () => {
  useRouteMeta({
    title: 'Recover a report link — CapeWise GIS',
    description:
      'Request a fresh short-lived download link for a previously purchased CapeWise feasibility dossier after the 24-hour window expires.',
  });

  const [searchParams] = useSearchParams();
  const urlSealId = searchParams.get('sealId')?.trim() || '';
  const initialOrderRef =
    searchParams.get('orderRef') || searchParams.get('paymentReference') || '';
  const initialErfNumber = searchParams.get('erfNumber') || '';
  const hasUrlOrderLookup = Boolean(initialOrderRef || initialErfNumber);
  const cachedSeal = !urlSealId && !hasUrlOrderLookup ? readCachedCommercialSeal() : null;
  const initialSealId = urlSealId || cachedSeal?.sealId || cachedSeal?.shortCode || '';
  const expiredReason = searchParams.get('reason') === 'TOKEN_EXPIRED';

  const [lookupMode, setLookupMode] = useState<RecoveryLookupMode>(
    !initialSealId && (initialOrderRef || initialErfNumber) ? 'order' : 'seal'
  );
  const [buyerEmail, setBuyerEmail] = useState('');
  const [sealId, setSealId] = useState(initialSealId);
  const [erfNumber, setErfNumber] = useState(initialErfNumber);
  const [paymentReference, setPaymentReference] = useState(initialOrderRef);
  const [status, setStatus] = useState<RecoveryStatus>('idle');
  const [message, setMessage] = useState('');

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(buyerEmail.trim());
  const sealValid = sealId.trim().length >= 6;
  const orderLookupValid =
    erfNumber.trim().length >= 1 || paymentReference.trim().length >= 4;
  const identifierValid = lookupMode === 'seal' ? sealValid : orderLookupValid;

  const handleSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailValid || !identifierValid || status === 'submitting') return;

    setStatus('submitting');
    setMessage('');

    const requestBody: Record<string, string> = {
      buyerEmail: buyerEmail.trim(),
    };
    if (lookupMode === 'seal') {
      requestBody.sealId = sealId.trim();
    } else {
      if (erfNumber.trim()) {
        requestBody.erfNumber = erfNumber.trim();
      }
      if (paymentReference.trim()) {
        requestBody.paymentReference = paymentReference.trim();
      }
    }

    try {
      const response = await fetch(resolveApiUrl('/api/commercial/recovery/request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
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
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-2xl mx-auto flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <Link
          to="/support"
          className="inline-flex min-h-[44px] items-center hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          Support
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-surface-200">Report Recovery</span>
      </nav>

      <div className="max-w-2xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-900 border border-surface-700 text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Clock className="w-4 h-4" aria-hidden="true" />
            Report Link Recovery
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Recover your sealed PDF dossier
          </h1>
          <p className="text-sm sm:text-base text-surface-300 leading-relaxed">
            For security, dossier download links expire 24 hours after purchase. Enter the email
            address used at checkout along with your seal code (for example{' '}
            <span className="font-mono text-surface-100">CW-A1B2C3D4</span>) or your Erf number or
            payment reference to receive a fresh 1-hour download link by email.
          </p>
        </header>

        {expiredReason && (
          <div
            role="status"
            className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 flex items-start gap-3 text-sm text-surface-100"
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
            className="rounded-2xl border border-surface-700 bg-surface-900 p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-primary-400">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              <h2 className="text-base font-bold text-surface-50">Recovery request received</h2>
            </div>
            <p className="text-sm text-surface-300 leading-relaxed">{message}</p>
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex items-start gap-3 text-sm text-surface-100"
          >
            <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <p>{message}</p>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-surface-800 bg-surface-900 p-6 sm:p-8 space-y-5"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="recovery-email"
              className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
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
              className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wider text-surface-300">
              Lookup Method
            </span>
            <div
              role="group"
              aria-label="Recovery lookup method"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={lookupMode === 'seal'}
                onClick={() => setLookupMode('seal')}
                className={`min-h-[44px] rounded-xl border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  lookupMode === 'seal'
                    ? 'border-primary-500 bg-primary-600/20 text-surface-50'
                    : 'border-surface-700 bg-surface-950 text-surface-300 hover:bg-surface-800 hover:text-surface-100'
                }`}
              >
                Use Seal Code
              </button>
              <button
                type="button"
                aria-pressed={lookupMode === 'order'}
                onClick={() => setLookupMode('order')}
                className={`min-h-[44px] rounded-xl border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  lookupMode === 'order'
                    ? 'border-primary-500 bg-primary-600/20 text-surface-50'
                    : 'border-surface-700 bg-surface-950 text-surface-300 hover:bg-surface-800 hover:text-surface-100'
                }`}
              >
                Don&apos;t have a seal code? Use Erf or Reference
              </button>
            </div>
          </div>

          {lookupMode === 'seal' ? (
            <div className="space-y-1.5">
              <label
                htmlFor="recovery-seal-id"
                className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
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
                className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 font-mono text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-surface-300 leading-relaxed">
                Enter your property Erf number, your PayFast or order payment reference, or both.
              </p>
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-erf-number"
                  className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
                >
                  Erf Number
                </label>
                <input
                  id="recovery-erf-number"
                  type="text"
                  value={erfNumber}
                  onChange={(e) => setErfNumber(e.target.value)}
                  placeholder="e.g. 55443"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 font-mono text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-payment-ref"
                  className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
                >
                  Payment or Order Reference
                </label>
                <input
                  id="recovery-payment-ref"
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="e.g. pf_ord_... or PayFast payment ID"
                  className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-950 px-4 font-mono text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={!emailValid || !identifierValid || status === 'submitting'}
            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-surface-50 hover:bg-primary-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {status === 'submitting' ? (
              <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            )}
            {status === 'submitting' ? 'Verifying purchase…' : 'Request fresh download link'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-4 text-xs text-surface-300">
          <Link
            to="/verify"
            className="inline-flex min-h-[44px] items-center gap-1 text-primary-400 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Verify a report seal <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <Link
            to="/support"
            className="inline-flex min-h-[44px] items-center gap-1 text-surface-300 hover:text-surface-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Support &amp; FAQ
          </Link>
        </div>
      </div>
    </div>
  );
};
