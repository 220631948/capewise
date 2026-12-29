/**
 * ============================================================
 * FILE: src/components/commercial/ReassessmentCheckoutModal.tsx
 * PURPOSE:
 *   Accessible modal dialog for purchasing a server-priced R99 statutory
 *   reassessment dossier from a stale verification record on /verify/:sealId.
 *
 * RESPONSIBILITIES:
 *   - Display parcel summary, superseded seal reference, and server-fixed R99 price.
 *   - Collect buyer email with client-side format validation and accessible label.
 *   - Require explicit statutory disclaimer acknowledgement before checkout.
 *   - Submit POST /api/commercial/checkout/reassessment and redirect to checkoutUrl.
 *   - Preserve editable form inputs on error states with clear inline alerts.
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public checkout dialog consumed by src/pages/VerifyReportPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ReassessmentCheckoutModal
 *   - ReassessmentCheckoutModalProps
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui/Dialog
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created R99 reassessment checkout dialog for stale report verification.
 *   - 2026-12-29: Replaced polynomial email regex with linear-time email validation.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, CreditCard, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { resolveApiUrl } from '@/utils/apiConfig';

export interface ReassessmentCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  sealId: string;
  shortCode?: string;
  erfNumber?: string;
  allotmentArea?: string;
  zoningCode?: string;
  priceZar?: number;
  amendmentTitle?: string;
  onRedirect?: (checkoutUrl: string) => void;
}

const MAX_BUYER_EMAIL_LENGTH = 254;

function isValidBuyerEmail(email: string): boolean {
  if (email.length === 0 || email.length > MAX_BUYER_EMAIL_LENGTH) {
    return false;
  }
  for (let i = 0; i < email.length; i += 1) {
    const code = email.charCodeAt(i);
    if (code <= 32 || code === 127) {
      return false;
    }
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  if (dotIndex <= 0 || dotIndex === domain.length - 1) {
    return false;
  }
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => label.length > 0);
}

export const ReassessmentCheckoutModal: React.FC<ReassessmentCheckoutModalProps> = ({
  isOpen,
  onClose,
  sealId,
  shortCode,
  erfNumber,
  allotmentArea,
  zoningCode,
  priceZar = 99,
  amendmentTitle,
  onRedirect,
}) => {
  const [buyerEmail, setBuyerEmail] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setErrorMessage(null);
      setSubmitting(false);
      setAcknowledged(false);
    }
  }, [isOpen]);

  const emailValid = isValidBuyerEmail(buyerEmail.trim());
  const canSubmit = emailValid && acknowledged && !submitting;

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!emailValid) {
      setErrorMessage('Please enter a valid email address to receive your refreshed dossier.');
      return;
    }
    if (!acknowledged) {
      setErrorMessage('Please confirm the statutory disclaimer before proceeding to payment.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const origin = window.location.origin;
      const returnUrl = `${origin}/commercial/success`;
      const cancelUrl = `${origin}/verify/${encodeURIComponent(shortCode || sealId)}`;

      const response = await fetch(resolveApiUrl('/api/commercial/checkout/reassessment'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId,
          buyerEmail: buyerEmail.trim(),
          returnUrl,
          cancelUrl,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data?.error || 'Could not start reassessment checkout right now. Please try again.'
        );
      }

      if (!data?.checkoutUrl || typeof data.checkoutUrl !== 'string') {
        throw new Error('Checkout session did not return a payment URL.');
      }

      if (onRedirect) {
        onRedirect(data.checkoutUrl);
      } else {
        window.location.assign(data.checkoutUrl);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to start reassessment checkout. Please try again.';
      setErrorMessage(msg);
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent size="lg" className="bg-surface-900 border-surface-700 text-surface-100">
        <DialogHeader className="space-y-2 pr-10">
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary-600/15 border border-primary-500/30 px-3 py-1 text-xs font-semibold text-primary-300">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Statutory Reassessment · R{priceZar}
          </div>
          <DialogTitle className="text-xl font-bold text-surface-50">
            Refresh dossier for R{priceZar}
          </DialogTitle>
          <DialogDescription className="text-sm text-surface-300">
            Generate a newly sealed dossier evaluated against the current City of Cape Town
            Development Management Scheme, linked immutably to seal{' '}
            <span className="font-mono font-semibold text-surface-100">
              {shortCode || sealId.slice(0, 12)}
            </span>
            .
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-surface-700 bg-surface-800/60 p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-surface-400">Property</span>
            <span className="font-semibold text-surface-100">
              Erf {erfNumber || 'N/A'}
              {allotmentArea ? ` · ${allotmentArea}` : ''}
              {zoningCode ? ` (${zoningCode})` : ''}
            </span>
          </div>
          {amendmentTitle && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-surface-400">Current scheme</span>
              <span className="font-medium text-surface-200 text-right">{amendmentTitle}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-surface-800">
            <span className="text-surface-300 font-medium">Reassessment fee (incl. VAT)</span>
            <span className="text-base font-bold text-primary-400">R {priceZar}</span>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-state-error-border bg-state-error-bg p-3.5 flex items-start gap-2.5 text-state-error text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">{errorMessage}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="reassessment-buyer-email"
              className="block text-xs font-semibold text-surface-200"
            >
              Email address for receipt and download link
            </label>
            <input
              id="reassessment-buyer-email"
              name="buyerEmail"
              type="email"
              required
              autoComplete="email"
              value={buyerEmail}
              onChange={(e) => {
                setBuyerEmail(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder="you@firm.co.za"
              className="w-full min-h-[44px] rounded-lg bg-surface-800 border border-border-control px-3.5 py-2.5 text-sm text-surface-100 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          <label
            htmlFor="reassessment-statutory-ack"
            className="flex items-start gap-3 min-h-[44px] rounded-lg border border-surface-700 bg-surface-800/50 p-3 cursor-pointer"
          >
            <input
              id="reassessment-statutory-ack"
              name="statutoryAcknowledgement"
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => {
                setAcknowledged(e.target.checked);
                if (errorMessage) setErrorMessage(null);
              }}
              className="mt-1 h-4 w-4 shrink-0 rounded border-border-control text-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <span className="text-xs text-surface-300 leading-relaxed">
              I acknowledge that this refreshed dossier is an indicative statutory pre-feasibility
              record based on public City of Cape Town data and does not replace formal municipal
              approval or a SACPLAN-registered town planner certificate.
            </span>
          </label>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-700 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 disabled:bg-surface-800 disabled:text-surface-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Starting checkout…
                </>
              ) : (
                <>
                  <CreditCard className="w-4 h-4" aria-hidden="true" />
                  Continue to payment (R{priceZar})
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ReassessmentCheckoutModal;
