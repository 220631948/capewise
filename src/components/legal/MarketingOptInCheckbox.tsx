/**
 * ============================================================
 * FILE: src/components/legal/MarketingOptInCheckbox.tsx
 * PURPOSE:
 *   Reusable, WCAG 2.2 AA accessible POPIA Section 69 marketing opt-in
 *   checkbox for lead capture and onboarding forms. Always defaults to
 *   unchecked and is kept strictly separate from mandatory legal terms.
 *
 * RESPONSIBILITIES:
 *   - Render an optional, never-pre-checked checkbox with >= 44x44px touch
 *     target and visible keyboard focus ring.
 *   - Capture explicit opt-in consent for direct electronic marketing
 *     communications in line with POPIA Section 69.
 *   - Link to /privacy so visitors can review how marketing preferences and
 *     withdrawal requests are handled.
 *
 * ARCHITECTURE ROLE:
 *   Shared marketing consent control consumed by PilotInterestPage and
 *   SignUpPage.
 *
 * KEY ELEMENTS:
 *   - MarketingOptInCheckbox (exported React.FC)
 *   - MarketingOptInCheckboxProps
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: checked boolean (default false), onCheckedChange callback
 *   Output: controlled boolean opt-in preference to parent form
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created reusable MarketingOptInCheckbox for explicit
 *     POPIA Section 69 consent capture.
 * ============================================================
 */

import React from 'react';
import { cn } from '@/lib/utils';

export interface MarketingOptInCheckboxProps {
  id: string;
  checked?: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Visual surface context: 'editorial' for dark public/auth cards, 'surface' for adaptive app surfaces */
  variant?: 'editorial' | 'surface';
  className?: string;
}

export const MarketingOptInCheckbox: React.FC<MarketingOptInCheckboxProps> = ({
  id,
  checked = false,
  onCheckedChange,
  disabled = false,
  variant = 'editorial',
  className,
}) => {
  const isEditorial = variant === 'editorial';

  const containerClasses = isEditorial
    ? 'rounded-xl border border-surface-700/80 bg-surface-900/50 p-3'
    : 'rounded-lg border border-border-default bg-elevated/40 p-3';

  const labelClasses = isEditorial
    ? 'text-xs leading-relaxed text-surface-300 cursor-pointer select-none'
    : 'text-xs leading-relaxed text-fg-secondary cursor-pointer select-none';

  const linkClasses = isEditorial
    ? 'font-medium text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-sm'
    : 'font-medium text-primary-600 underline underline-offset-2 hover:text-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-sm';

  return (
    <div className={cn('flex items-start gap-2', containerClasses, className)}>
      <label className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center cursor-pointer -m-1.5">
        <input
          type="checkbox"
          id={id}
          checked={Boolean(checked)}
          disabled={disabled}
          onChange={(e) => onCheckedChange(e.target.checked)}
          aria-label="Opt in to CapeWise product updates and commercial news by email"
          className="h-5 w-5 rounded border border-border-control accent-primary-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        />
      </label>
      <label htmlFor={id} className={cn('pt-1', labelClasses)}>
        <span className="font-medium">(Optional)</span> Send me CapeWise product updates and
        commercial news by email (POPIA Section 69 direct marketing opt-in). You can withdraw
        consent at any time as explained in our{' '}
        <a
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className={linkClasses}
        >
          Privacy Policy
        </a>
        .
      </label>
    </div>
  );
};
