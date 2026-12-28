/**
 * ============================================================
 * FILE: src/components/ui/Badge.tsx
 * PURPOSE:
 *   Small presentational badge/pill component for labeling status,
 *   counts, or categories across the application.
 *
 * RESPONSIBILITIES:
 *   - Render a rounded span with variant-specific color styling
 *   - Support default, secondary, outline, destructive, success, warning, and info variants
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
 *   - 2026-10-28: Enhanced secondary and outline variant borders and text contrast to guarantee WCAG AA >= 4.5:1 (DEFECT-A11Y-002)
 *   - 2026-11-07: destructive and success variants changed dark-mode text from
 *     rose-300 / emerald-300 (landing-only accent colors, LPD-010) to state-error /
 *     state-success so they use sanctioned tokens in authenticated app surfaces.
 *   - 2026-12-24: Added warning and info variants and migrated all status variants
 *     to paired bg-state-*-bg, border-state-*-border, and text-state-* tokens for
 *     WCAG 2.2 AA contrast across :root, .dark, and .public-editorial.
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
  variant?: 'default' | 'secondary' | 'outline' | 'destructive' | 'success' | 'warning' | 'info';
  size?: 'xs' | 'sm' | 'md';
  uppercase?: boolean;
  mono?: boolean;
  emphasis?: 'subtle' | 'solid';
  className?: string;
  children?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<BadgeProps['size']>, string> = {
  xs: 'gap-1 rounded px-1.5 py-0.5 text-caption font-bold tracking-wider',
  sm: 'gap-1 rounded px-2 py-0.5 text-[10px] font-bold tracking-wider',
  md: 'rounded-full px-2.5 py-0.5 text-xs font-medium',
};

export function Badge({
  className,
  variant = 'default',
  size = 'md',
  uppercase = false,
  mono = false,
  emphasis = 'subtle',
  children,
  ...props
}: BadgeProps) {
  const isSolid = emphasis === 'solid';
  return (
    <span
      className={cn(
        "inline-flex items-center border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
        SIZE_CLASSES[size],
        uppercase && 'uppercase',
        mono && 'font-mono',
        {
          "border-transparent bg-surface-900 bg-muted text-surface-50 hover:bg-surface-900/80 hover:bg-muted": variant === 'default',
          "border-transparent bg-muted/90 text-fg-primary font-semibold hover:bg-surface-200": variant === 'secondary',
          "border-border-default text-fg-primary font-medium": variant === 'outline',
          "border-state-error-border bg-state-error-bg text-state-error": variant === 'destructive' && !isSolid,
          "border-state-error-border bg-state-error-solid text-state-error-on-solid": variant === 'destructive' && isSolid,
          "border-state-success-border bg-state-success-bg text-state-success": variant === 'success' && !isSolid,
          "border-state-success-border bg-state-success-solid text-state-success-on-solid": variant === 'success' && isSolid,
          "border-state-warning-border bg-state-warning-bg text-state-warning": variant === 'warning' && !isSolid,
          "border-state-warning-border bg-state-warning-solid text-state-warning-on-solid": variant === 'warning' && isSolid,
          "border-state-info-border bg-state-info-bg text-state-info": variant === 'info' && !isSolid,
          "border-state-info-border bg-state-info-solid text-state-info-on-solid": variant === 'info' && isSolid,
        },
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
