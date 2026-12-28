/**
 * ============================================================
 * FILE: src/components/legal/LegalConsentCheckbox.tsx
 * PURPOSE:
 *   Reusable, WCAG 2.2 AA accessible legal terms acceptance checkbox with
 *   linked Terms of Use (/terms), Privacy Policy (/privacy), and optional
 *   refund disclosure (/terms#refunds) for paid checkout flows.
 *
 * RESPONSIBILITIES:
 *   - Render a controlled checkbox with a minimum 44x44px touch target and
 *     visible keyboard focus ring.
 *   - Display clear, visible links to /terms, /privacy, and optional refund
 *     disclosure for commercial/subscription checkout flows.
 *   - Support both dark editorial pages (SignUp, RegisterTenant, Join) and
 *     adaptive app surfaces (BillingPlansTab, CommercialSnapshotCheckoutModal).
 *
 * ARCHITECTURE ROLE:
 *   Shared legal compliance UI control consumed by commercial checkout,
 *   subscription billing, account signup, tenant registration, and invite
 *   redemption flows.
 *
 * KEY ELEMENTS:
 *   - LegalConsentCheckbox (exported React.FC)
 *   - LegalConsentCheckboxProps
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: checked boolean, onCheckedChange callback, optional variant/refund/advisory props
 *   Output: controlled boolean state updates to parent form
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created reusable LegalConsentCheckbox for centralized
 *     POPIA consent capture.
 * ============================================================
 */

import React from 'react';
import { cn } from '@/lib/utils';

export interface LegalConsentCheckboxProps {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Visual surface context: 'editorial' for dark public/auth cards, 'surface' for adaptive app modals/tabs */
  variant?: 'editorial' | 'surface';
  /** Include explicit refund terms link (/terms#refunds) for paid flows */
  includeRefundDisclosure?: boolean;
  /** Optional profile-specific or flow-specific advisory notice rendered alongside legal links */
  advisoryNote?: string;
  /** Optional validation error message */
  error?: string | null;
  /** Optional accessible label override for the checkbox input */
  ariaLabel?: string;
  className?: string;
}

export const LegalConsentCheckbox: React.FC<LegalConsentCheckboxProps> = ({
  id,
  checked,
  onCheckedChange,
  disabled = false,
  variant = 'surface',
  includeRefundDisclosure = false,
  advisoryNote,
  error,
  ariaLabel,
  className,
}) => {
  const isEditorial = variant === 'editorial';
  const errorId = error ? `${id}-error` : undefined;
  const legalNoteId = advisoryNote ? `${id}-legal-links` : undefined;
  const describedBy = [legalNoteId, errorId].filter(Boolean).join(' ') || undefined;

  const containerClasses = isEditorial
    ? 'rounded-xl border border-surface-700 bg-surface-900/70 p-3'
    : 'rounded-lg border border-border-default bg-elevated/50 p-3';

  const labelClasses = isEditorial
    ? 'text-xs leading-relaxed text-surface-200 cursor-pointer select-none'
    : 'text-xs leading-relaxed text-fg-secondary cursor-pointer select-none';

  const secondaryNoteClasses = isEditorial
    ? 'text-xs leading-relaxed text-surface-300'
    : 'text-xs leading-relaxed text-fg-secondary';

  const linkClasses = isEditorial
    ? 'font-medium text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-sm'
    : 'font-medium text-primary-600 underline underline-offset-2 hover:text-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-sm';

  const legalLinksContent = (
    <>
      {advisoryNote ? 'By checking this box, I agree to the ' : 'I agree to the '}
      <a
        href="/terms"
        target="_blank"
        rel="noopener noreferrer"
        className={linkClasses}
      >
        Terms of Use
      </a>
      {includeRefundDisclosure ? ', ' : ' and '}
      <a
        href="/privacy"
        target="_blank"
        rel="noopener noreferrer"
        className={linkClasses}
      >
        Privacy Policy
      </a>
      {includeRefundDisclosure ? (
        <>
          , and{' '}
          <a
            href="/terms#refunds"
            target="_blank"
            rel="noopener noreferrer"
            className={linkClasses}
          >
            Refund Terms
          </a>
        </>
      ) : null}
      .
    </>
  );

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className={cn('flex items-start gap-2', containerClasses)}>
        <label className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center cursor-pointer -m-1.5">
          <input
            type="checkbox"
            id={id}
            checked={checked}
            disabled={disabled}
            onChange={(e) => onCheckedChange(e.target.checked)}
            aria-label={ariaLabel}
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className="h-5 w-5 rounded border border-border-control accent-primary-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          />
        </label>
        <div className="pt-1 space-y-1">
          {advisoryNote ? (
            <>
              <label htmlFor={id} className={cn('block', labelClasses)}>
                {advisoryNote}
              </label>
              <p id={legalNoteId} className={secondaryNoteClasses}>
                {legalLinksContent}
              </p>
            </>
          ) : (
            <label htmlFor={id} className={cn('block', labelClasses)}>
              {legalLinksContent}
            </label>
          )}
        </div>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-state-error pl-1">
          {error}
        </p>
      ) : null}
    </div>
  );
};
