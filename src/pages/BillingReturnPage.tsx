/**
 * ============================================================
 * FILE: src/pages/BillingReturnPage.tsx
 * PURPOSE:
 *   Lightweight public return bridge route mounted at /billing/return.
 *   Receives payment provider popup returns without loading MapLibre or
 *   authenticated workspace layouts, posts a same-origin completion
 *   message to window.opener, and closes the popup window.
 *
 * RESPONSIBILITIES:
 *   - Parse return status (?status=success|cancelled), optional requestKey,
 *     and optional safe relative ?next= fallback path
 *   - Post a typed same-origin message to window.opener using
 *     window.location.origin as the strict targetOrigin
 *   - Call window.close() to dismiss the popup automatically
 *   - Redirect back to a safe relative ?next= path when opened in the same
 *     tab (e.g., popup-blocked fallback where window.opener is null)
 *   - Render minimal, accessible confirmation copy with manual close and
 *     return links if the browser blocks window.close() or COOP severs opener
 *
 * ARCHITECTURE ROLE:
 *   Standalone lazy public route mounted in src/App.tsx outside PublicLayout
 *   and AppRouteShell so popup returns never bundle MapLibre or app shells.
 *
 * KEY ELEMENTS:
 *   - BillingReturnPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useNavigate, useSearchParams)
 *   - @/hooks/useRouteMeta
 *   - @/utils/billingPopupBridge
 *
 * DATA FLOW:
 *   Input: /billing/return?status=success|cancelled&requestKey=...&next=...
 *   Output: Same-origin postMessage to window.opener + window.close() or fallback UI
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created lightweight popup return bridge route.
 *
 * AI AGENT NOTES:
 *   - Do not import MapLibre, PublicLayout, AppLayout, or workspace contexts here.
 *   - Do not render <main> directly (shell landmark allowlist is enforced by
 *     scripts/qa/verify-main-landmark-contract.test.mjs).
 * ============================================================
 */

import React, { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  BILLING_RETURN_MESSAGE_TYPE,
  isSafeRelativeReturnPath,
  type BillingPopupReturnMessage,
  type BillingReturnStatus,
} from '@/utils/billingPopupBridge';

export const BillingReturnPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const status: BillingReturnStatus =
    searchParams.get('status') === 'cancelled' ? 'cancelled' : 'success';
  const requestKey = searchParams.get('requestKey') || undefined;
  const rawNext = searchParams.get('next');
  const safeNextPath = isSafeRelativeReturnPath(rawNext) ? rawNext : null;

  useRouteMeta({
    title:
      status === 'cancelled'
        ? 'Checkout cancelled — CapeWise'
        : 'Returning to CapeWise — Payment submitted',
    description: 'Returning you to your CapeWise session after payment.',
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const opener = window.opener as Window | null;
    if (opener && !opener.closed) {
      const payload: BillingPopupReturnMessage = {
        type: BILLING_RETURN_MESSAGE_TYPE,
        status,
        ...(requestKey ? { requestKey } : {}),
      };
      try {
        opener.postMessage(payload, window.location.origin);
      } catch {
        // Opener may be unavailable due to browser security policy; polling backup handles settlement
      }
      try {
        window.close();
      } catch {
        // Browser may block script-initiated close; manual button remains visible
      }
      return;
    }

    if (safeNextPath) {
      navigate(safeNextPath, { replace: true });
    }
  }, [status, requestKey, safeNextPath, navigate]);

  const handleCloseWindow = () => {
    if (typeof window !== 'undefined') {
      try {
        window.close();
      } catch {
        // Ignore if browser blocks window.close()
      }
    }
  };

  const fallbackPath = safeNextPath || '/app/map';

  return (
    <div className="min-h-screen bg-surface-50 text-surface-900 flex items-center justify-center p-6">
      <div
        role="status"
        aria-live="polite"
        data-testid="billing-return-bridge"
        className="w-full max-w-md rounded-2xl border border-surface-200 bg-surface-100 p-6 text-center space-y-4 shadow-sm"
      >
        <p
          className={`text-xs font-semibold uppercase tracking-wider ${
            status === 'cancelled' ? 'text-state-warning' : 'text-state-success'
          }`}
        >
          {status === 'cancelled' ? 'Checkout Cancelled' : 'Payment Submitted'}
        </p>

        <h1 className="text-xl font-bold text-surface-900">
          {status === 'cancelled'
            ? 'You cancelled checkout'
            : 'Returning to CapeWise'}
        </h1>

        <p className="text-sm text-surface-600 leading-relaxed">
          {status === 'cancelled'
            ? 'No payment was completed. You can close this window and continue in CapeWise.'
            : 'Your payment has been submitted and your main CapeWise tab is confirming access. You can close this window if it does not close automatically.'}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={handleCloseWindow}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-surface-50 hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Close window
          </button>

          <Link
            to={fallbackPath}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-300 bg-surface-50 px-5 py-2.5 text-sm font-semibold text-surface-800 hover:bg-surface-200 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Return to CapeWise
          </Link>
        </div>
      </div>
    </div>
  );
};
