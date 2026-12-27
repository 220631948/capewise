/**
 * ============================================================
 * FILE: src/components/ui/StatusPill.tsx
 * PURPOSE:
 *   Reusable compact live-region status pill primitive for concise
 *   workflow state confirmations, map mode indicators, and saved
 *   version notices with WCAG 2.2 SC 4.1.3 live-region roles and
 *   semantic state-* design tokens.
 *
 * RESPONSIBILITIES:
 *   - Render info, success, warning, and error pill variants using state-* tokens
 *   - Expose role="status" by default for info/success/warning (WCAG 2.2 ARIA22)
 *   - Expose role="alert" for error variants (WCAG 2.2 ARIA19)
 *   - Support optional decorative icon slot and explicit role overrides
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive for compact inline status pills across map tools,
 *   planning wizards, and dossier workflows. Full-width or multi-line banners
 *   use InlineAlert.
 *
 * KEY ELEMENTS:
 *   - StatusPill component (named export)
 *   - StatusPillProps, StatusPillVariant types
 *
 * DEPENDENCIES:
 *   - class-variance-authority (cva)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: variant, optional icon, optional role, children, HTML span props
 *   Output: Accessible compact status/alert pill element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created shared StatusPill primitive to eliminate silent
 *     compact status pills across map and planning workflows.
 *
 * AI AGENT NOTES:
 *   - Use exclusively state-* and surface-* tokens so light, dark, and
 *     .public-editorial themes maintain WCAG AA contrast.
 *   - Any decorative icon passed via `icon` must carry `aria-hidden="true"`.
 * ============================================================
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const statusPillVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold',
  {
    variants: {
      variant: {
        info: 'bg-state-info-bg border-state-info-border text-state-info',
        success: 'bg-state-success-bg border-state-success-border text-state-success',
        warning: 'bg-state-warning-bg border-state-warning-border text-state-warning',
        error: 'bg-state-error-bg border-state-error-border text-state-error',
      },
    },
    defaultVariants: {
      variant: 'info',
    },
  }
);

export type StatusPillVariant = NonNullable<VariantProps<typeof statusPillVariants>['variant']>;

export interface StatusPillProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: StatusPillVariant;
  /** Optional decorative icon element (caller should set aria-hidden="true"). */
  icon?: React.ReactNode;
  ref?: React.Ref<HTMLSpanElement>;
}

export const StatusPill = ({
  className,
  variant = 'info',
  icon,
  role,
  children,
  ref,
  ...props
}: StatusPillProps) => {
  const resolvedRole = role ?? (variant === 'error' ? 'alert' : 'status');

  return (
    <span
      ref={ref}
      role={resolvedRole}
      className={cn(statusPillVariants({ variant }), className)}
      {...props}
    >
      {icon}
      {children}
    </span>
  );
};
StatusPill.displayName = 'StatusPill';
