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
 *   - 2026-12-27: Narrowed `title` prop to `string` and added optional
 *     `titleAs?: 'div' | 'h2' | 'h3' | 'h4'` (default `'div'`) and
 *     `titleClassName` to prevent arbitrary JSX heading injection.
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
  'flex items-start gap-2.5 rounded-lg border p-3 text-xs',
  {
    variants: {
      variant: {
        error: '',
        warning: '',
        success: '',
        info: '',
      },
      emphasis: {
        subtle: '',
        solid: '',
      },
    },
    compoundVariants: [
      {
        variant: 'error',
        emphasis: 'subtle',
        className: 'bg-state-error-bg border-state-error-border text-state-error',
      },
      {
        variant: 'warning',
        emphasis: 'subtle',
        className: 'bg-state-warning-bg border-state-warning-border text-state-warning',
      },
      {
        variant: 'success',
        emphasis: 'subtle',
        className: 'bg-state-success-bg border-state-success-border text-state-success',
      },
      {
        variant: 'info',
        emphasis: 'subtle',
        className: 'bg-state-info-bg border-state-info-border text-state-info',
      },
      {
        variant: 'error',
        emphasis: 'solid',
        className: 'bg-state-error-solid border-state-error-border text-state-error-on-solid',
      },
      {
        variant: 'warning',
        emphasis: 'solid',
        className: 'bg-state-warning-solid border-state-warning-border text-state-warning-on-solid',
      },
      {
        variant: 'success',
        emphasis: 'solid',
        className: 'bg-state-success-solid border-state-success-border text-state-success-on-solid',
      },
      {
        variant: 'info',
        emphasis: 'solid',
        className: 'bg-state-info-solid border-state-info-border text-state-info-on-solid',
      },
    ],
    defaultVariants: {
      variant: 'error',
      emphasis: 'subtle',
    },
  }
);

export type InlineAlertVariant = NonNullable<VariantProps<typeof inlineAlertVariants>['variant']>;
export type InlineAlertTitleTag = 'div' | 'h2' | 'h3' | 'h4';
export type InlineAlertEmphasis = NonNullable<VariantProps<typeof inlineAlertVariants>['emphasis']>;

const subtleIconColorMap: Record<InlineAlertVariant, string> = {
  error: 'text-state-error',
  warning: 'text-state-warning',
  success: 'text-state-success',
  info: 'text-state-info',
};

const solidIconColorMap: Record<InlineAlertVariant, string> = {
  error: 'text-state-error-on-solid',
  warning: 'text-state-warning-on-solid',
  success: 'text-state-success-on-solid',
  info: 'text-state-info-on-solid',
};

function renderDefaultIcon(variant: InlineAlertVariant, emphasis: InlineAlertEmphasis): React.ReactNode {
  const colorClass = emphasis === 'solid' ? solidIconColorMap[variant] : subtleIconColorMap[variant];
  const iconClass = cn('h-4 w-4 shrink-0 mt-0.5', colorClass);
  switch (variant) {
    case 'error':
      return <AlertCircle className={iconClass} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={iconClass} aria-hidden="true" />;
    case 'success':
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
    case 'info':
      return <Info className={iconClass} aria-hidden="true" />;
  }
}

export interface InlineAlertProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: InlineAlertVariant;
  emphasis?: InlineAlertEmphasis;
  title?: string;
  /** Semantic element used to render `title` when `titleAsHeading` is false. Defaults to `'div'` to avoid breaking page heading outlines. */
  titleAs?: InlineAlertTitleTag;
  /** Render `title` using context-driven `SectionHeading` instead of `titleAs`. Defaults to `false`. */
  titleAsHeading?: boolean;
  /** Optional className overrides applied to the title element. */
  titleClassName?: string;
  /** Custom decorative icon element, or `false` to omit the icon. */
  icon?: React.ReactNode | false;
  /** Optional dismiss handler; when provided, renders an accessible dismiss button. */
  onDismiss?: () => void;
  /** Accessible label for the dismiss button. Defaults to "Dismiss alert". */
  dismissLabel?: string;
  /** Whether auto-dismissal is currently turned off (pinned open). */
  keepOpen?: boolean;
  /** Optional handler to toggle turning off auto-dismissal; renders a keyboard-focusable control when provided. */
  onToggleKeepOpen?: () => void;
  /** Visible label for the keep-open toggle button. Defaults to "Keep open" (or "Keeping open" when active). */
  keepOpenLabel?: string;
  ref?: React.Ref<HTMLDivElement>;
}

export const InlineAlert = ({
  className,
  variant = 'error',
  emphasis = 'subtle',
  title,
  titleAs = 'div',
  titleAsHeading = false,
  titleClassName,
  icon,
  onDismiss,
  dismissLabel = 'Dismiss alert',
  keepOpen = false,
  onToggleKeepOpen,
  keepOpenLabel,
  role,
  children,
  ref,
  ...props
}: InlineAlertProps) => {
  const resolvedRole = role ?? (variant === 'error' ? 'alert' : 'status');
  const resolvedIcon = icon === false ? null : (icon ?? renderDefaultIcon(variant, emphasis));
  const dismissColorClass = emphasis === 'solid' ? solidIconColorMap[variant] : subtleIconColorMap[variant];
  const TitleTag = titleAs;
  const resolvedKeepOpenLabel = keepOpenLabel ?? (keepOpen ? 'Keeping open' : 'Keep open');

  return (
    <div
      ref={ref}
      role={resolvedRole}
      className={cn(inlineAlertVariants({ variant, emphasis }), className)}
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
            <TitleTag className={cn('font-semibold', titleClassName)}>{title}</TitleTag>
          )
        )}
        {children}
      </div>
      {(onToggleKeepOpen || onDismiss) && (
        <div className="flex shrink-0 items-center gap-1">
          {onToggleKeepOpen && (
            <button
              type="button"
              onClick={onToggleKeepOpen}
              aria-pressed={keepOpen}
              className={cn(
                'inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded border border-current/25 px-2 py-0.5 text-[11px] font-medium leading-none transition-opacity hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                keepOpen && 'underline',
                dismissColorClass
              )}
            >
              {resolvedKeepOpenLabel}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className={cn(
                'inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded p-0.5 text-base leading-none transition-opacity hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                dismissColorClass
              )}
            >
              <span aria-hidden="true">&times;</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
InlineAlert.displayName = 'InlineAlert';
