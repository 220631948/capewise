/**
 * ============================================================
 * FILE: src/components/ui/StatusBadge.tsx
 * PURPOSE:
 *   Accessible semantic status badge primitive built on Badge.
 *   Pairs sanctioned state-* / surface-* design tokens with distinct
 *   lucide-react icon shapes (aria-hidden="true") and visible status
 *   text so status is never conveyed by color alone (WCAG 2.2 SC 1.4.1).
 *
 * RESPONSIBILITIES:
 *   - Map semantic states (success, warning, destructive, info, loading, neutral)
 *     to distinct lucide-react icons and paired Badge token variants
 *   - Support compact pill sizing ("sm" | "md") for dense diagnostic rows and cards
 *   - Support a compact icon-indicator appearance ("icon") for dense 44x44 icon
 *     buttons whose parent aria-label already carries the full accessible name
 *   - Avoid emitting role="status" by default so static lists do not flood
 *     screen readers on initial render
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitive; re-exported through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - StatusBadge component (named export)
 *   - StatusBadgeProps, StatusBadgeState, StatusBadgeSize, StatusBadgeAppearance
 *
 * DEPENDENCIES:
 *   - @/components/ui/Badge
 *   - lucide-react (CheckCircle2, AlertTriangle, AlertCircle, Loader2, Info, Check)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: state, size, appearance, optional custom icon, children, span props
 *   Output: Styled accessible status pill or compact icon-indicator span
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created StatusBadge primitive to eliminate color-only status
 *     dots across WatchlistsPage, SpatialDiagnosticsOverlay, and LayerPanel.
 *
 * AI AGENT NOTES:
 *   - Always use sanctioned state-* and surface-* tokens via Badge.
 *   - Decorative icons must keep aria-hidden="true".
 *   - Do not add role="status" by default; callers opt in only for live regions.
 * ============================================================
 */

import * as React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Info,
  Loader2,
  type LucideIcon,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';

export type StatusBadgeState =
  | 'success'
  | 'warning'
  | 'destructive'
  | 'info'
  | 'loading'
  | 'neutral';

export type StatusBadgeSize = 'sm' | 'md';
export type StatusBadgeAppearance = 'pill' | 'icon';

interface StateVisualConfig {
  badgeVariant: NonNullable<BadgeProps['variant']>;
  Icon: LucideIcon;
  spin?: boolean;
  iconIndicatorClass: string;
}

const STATE_VISUAL_MAP: Record<StatusBadgeState, StateVisualConfig> = {
  success: {
    badgeVariant: 'success',
    Icon: CheckCircle2,
    iconIndicatorClass: 'border-state-success-border bg-state-success-bg text-state-success',
  },
  warning: {
    badgeVariant: 'warning',
    Icon: AlertTriangle,
    iconIndicatorClass: 'border-state-warning-border bg-state-warning-bg text-state-warning',
  },
  destructive: {
    badgeVariant: 'destructive',
    Icon: AlertCircle,
    iconIndicatorClass: 'border-state-error-border bg-state-error-bg text-state-error',
  },
  info: {
    badgeVariant: 'info',
    Icon: Info,
    iconIndicatorClass: 'border-state-info-border bg-state-info-bg text-state-info',
  },
  loading: {
    badgeVariant: 'warning',
    Icon: Loader2,
    spin: true,
    iconIndicatorClass: 'border-state-warning-border bg-state-warning-bg text-state-warning',
  },
  neutral: {
    badgeVariant: 'outline',
    Icon: Check,
    iconIndicatorClass: 'border-surface-300 bg-surface-100 text-surface-700 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200',
  },
};

export interface StatusBadgeProps extends Omit<BadgeProps, 'variant'> {
  state: StatusBadgeState;
  size?: StatusBadgeSize;
  appearance?: StatusBadgeAppearance;
  /** Optional custom decorative icon element. */
  icon?: React.ReactNode;
}

export function StatusBadge({
  state,
  size = 'md',
  appearance = 'pill',
  icon,
  className,
  children,
  ...props
}: StatusBadgeProps) {
  const { badgeVariant, Icon, spin, iconIndicatorClass } = STATE_VISUAL_MAP[state];

  if (appearance === 'icon') {
    const iconSizeClass = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';
    return (
      <span
        aria-hidden="true"
        data-status-state={state}
        className={cn(
          'inline-flex items-center justify-center rounded-full border p-0.5 leading-none',
          iconIndicatorClass,
          className
        )}
        {...props}
      >
        {icon ?? (
          <Icon
            className={cn(iconSizeClass, 'shrink-0', spin && 'motion-safe:animate-spin')}
            aria-hidden="true"
          />
        )}
      </span>
    );
  }

  const sizeClass =
    size === 'sm'
      ? 'gap-1 px-1.5 py-0.5 text-[11px] leading-tight'
      : 'gap-1.5 px-2.5 py-0.5 text-xs';
  const iconSizeClass = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';

  return (
    <Badge
      variant={badgeVariant}
      data-status-state={state}
      className={cn(
        'whitespace-nowrap font-semibold',
        sizeClass,
        state === 'neutral' && 'bg-surface-100 text-surface-700 dark:bg-surface-800 dark:text-surface-200',
        className
      )}
      {...props}
    >
      {icon ?? (
        <Icon
          className={cn(iconSizeClass, 'shrink-0', spin && 'motion-safe:animate-spin')}
          aria-hidden="true"
        />
      )}
      {children}
    </Badge>
  );
}
StatusBadge.displayName = 'StatusBadge';
