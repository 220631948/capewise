/**
 * ============================================================
 * FILE: src/components/ui/EmptyState.tsx
 * PURPOSE:
 *   Reusable empty-state panel shown when lists/tables have no data,
 *   rendering a dashed-border card with icon, title, description, and
 *   an optional action button.
 *
 * RESPONSIBILITIES:
 *   - Render centered empty-state layout with icon/title/description
 *   - Support both preferred action object and legacy actionLabel props
 *   - Announce state to screen readers via role="status"
 *
 * ARCHITECTURE ROLE:
 *   Shared feedback surface for empty data scenarios across pages.
 *
 * KEY ELEMENTS:
 *   - EmptyState component
 *   - EmptyStateProps interface (icon, title, description, action, actionLabel, onAction, onActionClick)
 *
 * DEPENDENCIES:
 *   - lucide-react (LayoutGrid default icon)
 *   - ./Button
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     icon/title/description/action props
 *   Output:
 *     Rendered empty-state card with optional action button
 *
 * CHANGE NOTES:
 *   - Legacy actionLabel/onAction/onActionClick kept for backwards compatibility
 *   - Added dark variants: border-surface-200→dark:border-surface-700, bg-surface-50→dark:bg-surface-900, text-surface-900→dark:text-surface-50 etc
 *
 * AI AGENT NOTES:
 *   - Prefer the single `action` object for new call sites
 * ============================================================
 */

import React from 'react';
import { cn } from '@/lib/utils';
import { LayoutGrid } from 'lucide-react';
import { Button } from './Button';

interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  actionLabel?: string;
  onAction?: () => void;
  onActionClick?: () => void;
  className?: string;
}

export function EmptyState({
  className,
  icon: Icon = LayoutGrid,
  title,
  description,
  action,
  actionLabel,
  onAction,
  onActionClick,
  ...props
}: EmptyStateProps) {
  const finalActionLabel = action?.label || actionLabel;
  const finalOnAction = action?.onClick || onActionClick || onAction;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center p-8 sm:p-12 text-center border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl bg-surface-50/50 dark:bg-surface-900/50",
        className
      )}
      {...props}
    >
      <div className="h-12 w-12 rounded-full bg-surface-100 dark:bg-surface-800 flex items-center justify-center mb-4">
        <Icon className="h-6 w-6 text-surface-400 dark:text-surface-300" />
      </div>
      <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-50 mb-1">{title}</h2>
      <p className="text-surface-600 dark:text-surface-300 max-w-sm mb-6">{description}</p>
      {finalActionLabel && finalOnAction && (
        <Button variant="secondary" onClick={finalOnAction}>
          {finalActionLabel}
        </Button>
      )}
    </div>
  );
}
