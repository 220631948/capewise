/**
 * ============================================================
 * FILE: src/components/ui/Badge.tsx
 * PURPOSE:
 *   Small presentational badge/pill component for labeling status,
 *   counts, or categories across the application.
 *
 * RESPONSIBILITIES:
 *   - Render a rounded span with variant-specific color styling
 *   - Support default, secondary, outline, destructive, and success variants
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitive; re-exported through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - Badge component
 *   - BadgeProps interface (variant, className, children)
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     variant, className, children, standard span HTML attributes
 *   Output:
 *     Styled <span> pill
 *
 * CHANGE NOTES:
 *   - Variant palette uses surface/state design tokens
 *   - Added dark variants for outline/secondary; focus-visible ring (2026-09)
 *
 * AI AGENT NOTES:
 *   - Add new variants to the variant record, not bespoke overrides
 *   - Focus ring uses --focus-ring
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  key?: React.Key;
  variant?: 'default' | 'secondary' | 'outline' | 'destructive' | 'success';
  className?: string;
  children?: React.ReactNode;
}

export function Badge({ className, variant = 'default', children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
        {
          "border-transparent bg-surface-900 dark:bg-surface-800 text-surface-50 hover:bg-surface-900/80 dark:hover:bg-surface-700": variant === 'default',
          "border-transparent bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100 hover:bg-surface-100/80": variant === 'secondary',
          "border-surface-200 dark:border-surface-700 text-surface-900 dark:text-surface-100": variant === 'outline',
          "border-transparent bg-state-error/10 text-state-error hover:bg-state-error/20": variant === 'destructive',
          "border-transparent bg-state-success/10 text-state-success hover:bg-state-success/20": variant === 'success',
        },
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
