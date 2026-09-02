/**
 * ============================================================
 * FILE: src/components/ui/EmptyState.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
        "flex flex-col items-center justify-center p-8 sm:p-12 text-center border-2 border-dashed border-surface-200 rounded-xl bg-surface-50/50",
        className
      )}
      {...props}
    >
      <div className="h-12 w-12 rounded-full bg-surface-100 flex items-center justify-center mb-4">
        <Icon className="h-6 w-6 text-surface-400" />
      </div>
      <h2 className="text-lg font-semibold text-surface-900 mb-1">{title}</h2>
      <p className="text-surface-600 max-w-sm mb-6">{description}</p>
      {finalActionLabel && finalOnAction && (
        <Button variant="secondary" onClick={finalOnAction}>
          {finalActionLabel}
        </Button>
      )}
    </div>
  );
}
