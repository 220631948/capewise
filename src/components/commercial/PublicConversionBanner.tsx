/**
 * ============================================================
 * FILE: src/components/commercial/PublicConversionBanner.tsx
 * PURPOSE:
 *   Reusable editorial conversion banner for public CapeWise routes
 *   (/rates, /verify/:sealId, /pilot, /commercial/success). Presents
 *   contextual paid dossier checkout and workspace signup calls to action
 *   styled with semantic src/index.css tokens and WCAG 2.2 AA touch targets.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible section with eyebrow badge, heading, and description
 *   - Render primary and optional secondary actions as either <button> or router <Link>
 *   - Enforce >=44px touch targets and visible focus-visible rings on all interactive controls
 *   - Support optional advisory/compliance footnote without internal jargon
 *
 * ARCHITECTURE ROLE:
 *   Shared commercial conversion primitive mounted across public utility,
 *   verification, pilot, and post-purchase fulfillment surfaces.
 *
 * KEY ELEMENTS:
 *   - PublicConversionAction (action descriptor union for button or link)
 *   - PublicConversionBannerProps
 *   - PublicConversionBanner (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *   - react-router (Link)
 *   - lucide-react (ArrowRight)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: copy, primary/secondary action descriptors, optional footnote and className
 *   Output: rendered conversion banner delegating clicks or route navigation to callers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created reusable public conversion banner for the public conversion loop.
 *   - 2026-12-28: Defaulted banner heading to <h2> (with optional headingLevel prop) to prevent
 *     heading-order violations directly below <h1> on /pilot and /verify.
 *
 * AI AGENT NOTES:
 *   - Use src/index.css semantic tokens only (surface-*, primary-*, state-*, focus-ring).
 *   - Do not use surface-950 here so the component can mount safely inside RatesCalculatorPanel.
 *   - Never include raw hex colors, slate-*, zinc-*, or governance markers in copy.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface PublicConversionAction {
  label: string;
  to?: string;
  onClick?: () => void;
  icon?: React.ReactNode;
  testId?: string;
}

export interface PublicConversionBannerProps {
  eyebrow?: string;
  title: string;
  description: string;
  primaryAction: PublicConversionAction;
  secondaryAction?: PublicConversionAction;
  footnote?: string;
  ariaLabel?: string;
  headingLevel?: 'h2' | 'h3';
  testId?: string;
  className?: string;
}

const PRIMARY_ACTION_CLASS =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-colors hover:bg-primary-500 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

const SECONDARY_ACTION_CLASS =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 py-2.5 text-sm font-semibold text-surface-100 transition-colors hover:bg-surface-700 hover:text-surface-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

function renderAction(action: PublicConversionAction, variant: 'primary' | 'secondary') {
  const className = variant === 'primary' ? PRIMARY_ACTION_CLASS : SECONDARY_ACTION_CLASS;
  const content = (
    <>
      {action.icon}
      <span>{action.label}</span>
      {variant === 'primary' && <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
    </>
  );

  if (action.to) {
    return (
      <Link to={action.to} data-testid={action.testId} className={className}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={action.onClick}
      data-testid={action.testId}
      className={className}
    >
      {content}
    </button>
  );
}

export const PublicConversionBanner: React.FC<PublicConversionBannerProps> = ({
  eyebrow,
  title,
  description,
  primaryAction,
  secondaryAction,
  footnote,
  ariaLabel,
  headingLevel = 'h2',
  testId,
  className,
}) => {
  const HeadingTag = headingLevel;
  return (
    <section
      aria-label={ariaLabel || title}
      data-testid={testId}
      className={cn(
        'rounded-2xl border border-primary-500/35 bg-surface-900/90 p-5 sm:p-6 shadow-xl shadow-primary-500/5 space-y-4',
        className
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="space-y-2 max-w-2xl">
          {eyebrow && (
            <span className="inline-flex items-center rounded-full border border-primary-500/40 bg-primary-500/15 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-primary-300">
              {eyebrow}
            </span>
          )}
          <HeadingTag className="font-display text-lg sm:text-xl font-bold text-surface-50 leading-snug">
            {title}
          </HeadingTag>
          <p className="text-xs sm:text-sm text-surface-200 leading-relaxed">{description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {renderAction(primaryAction, 'primary')}
          {secondaryAction && renderAction(secondaryAction, 'secondary')}
        </div>
      </div>

      {footnote && (
        <p className="border-t border-surface-800 pt-3 text-xs text-surface-300 leading-relaxed">
          {footnote}
        </p>
      )}
    </section>
  );
};
