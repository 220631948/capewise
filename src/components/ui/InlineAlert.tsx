/**
 * ============================================================
 * FILE: src/components/ui/InlineAlert.tsx
 * PURPOSE:
 *   Reusable inline status and error feedback banner primitive with
 *   accessible live-region semantics (role="alert" for errors,
 *   role="status" for warning, success, and info variants) and
 *   semantic state-* design tokens.
 *
 * RESPONSIBILITIES:
 *   - Render error, warning, success, and info variants using state-* tokens
 *   - Expose role="alert" for error variants (WCAG 2.2 SC 4.1.3 ARIA19)
 *   - Expose role="status" for warning/success/info variants (WCAG 2.2 SC 4.1.3 ARIA22)
 *   - Mark decorative variant icons with aria-hidden="true"
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive for local page, form, modal, and panel feedback.
 *   Global API and dataset status workflows remain owned by ApiErrorBanner
 *   and DataStatusBanner.
 *
 * KEY ELEMENTS:
 *   - InlineAlert component (named export)
 *   - InlineAlertProps, InlineAlertVariant types
 *
 * DEPENDENCIES:
 *   - class-variance-authority (cva)
 *   - lucide-react (AlertCircle, AlertTriangle, CheckCircle2, Info)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: variant, optional title, optional icon (or false), children, HTML div props
 *   Output: Accessible inline alert/status banner element
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created shared InlineAlert primitive to replace silent
 *     conditional inline error and status banners across the application.
 *
 * AI AGENT NOTES:
 *   - Use exclusively state-* and surface-* tokens so light, dark, and
 *     .public-editorial themes maintain WCAG AA contrast.
 * ============================================================
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SectionHeading } from '@/components/ui/SectionHeading';

const inlineAlertVariants = cva(
  'flex items-start rounded-lg border',
  {
    variants: {
      variant: {
        error: 'bg-state-error-bg border-state-error-border text-state-error',
        warning: 'bg-state-warning-bg border-state-warning-border text-state-warning',
        success: 'bg-state-success-bg border-state-success-border text-state-success',
        info: 'bg-state-info-bg border-state-info-border text-state-info',
      },
      density: {
        default: 'gap-2.5 p-3 text-xs',
        compact: 'gap-2 px-2.5 py-1.5 text-xs',
      },
    },
    defaultVariants: {
      variant: 'error',
      density: 'default',
    },
  }
);

export type InlineAlertVariant = NonNullable<VariantProps<typeof inlineAlertVariants>['variant']>;
export type InlineAlertDensity = NonNullable<VariantProps<typeof inlineAlertVariants>['density']>;

const defaultIconMap: Record<InlineAlertVariant, React.ReactNode> = {
  error: <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-state-error" aria-hidden="true" />,
  warning: <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-state-warning" aria-hidden="true" />,
  success: <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-state-success" aria-hidden="true" />,
  info: <Info className="h-4 w-4 shrink-0 mt-0.5 text-state-info" aria-hidden="true" />,
};

export interface InlineAlertProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: InlineAlertVariant;
  density?: InlineAlertDensity;
  title?: React.ReactNode;
  /** Render `title` using context-driven `SectionHeading` instead of a plain `div`. Defaults to `false`. */
  titleAsHeading?: boolean;
  /** Optional className overrides applied to the title element. */
  titleClassName?: string;
  /** Custom decorative icon element, or `false` to omit the icon. */
  icon?: React.ReactNode | false;
  /** Optional trailing action slot (e.g. Dismiss, Retry, or Sign In button). */
  action?: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

export const InlineAlert = ({
  className,
  variant = 'error',
  density = 'default',
  title,
  titleAsHeading = false,
  titleClassName,
  icon,
  action,
  role,
  children,
  ref,
  ...props
}: InlineAlertProps) => {
  const resolvedRole = role ?? (variant === 'error' ? 'alert' : 'status');
  const resolvedIcon = icon === false ? null : (icon ?? defaultIconMap[variant]);

  return (
    <div
      ref={ref}
      role={resolvedRole}
      className={cn(inlineAlertVariants({ variant, density }), className)}
      {...props}
    >
      {resolvedIcon}
      <div className="min-w-0 flex-1 space-y-1">
        {title && (
          titleAsHeading ? (
            <SectionHeading className={cn('font-semibold', titleClassName)}>
              {title}
            </SectionHeading>
          ) : (
            <div className={cn('font-semibold', titleClassName)}>{title}</div>
          )
        )}
        {children}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
};
InlineAlert.displayName = 'InlineAlert';
