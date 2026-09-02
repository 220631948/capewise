/**
 * ============================================================
 * FILE: src/components/ui/Badge.tsx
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
 *
 * AI AGENT NOTES:
 *   - Add new variants to the variant record, not bespoke overrides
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
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
        {
          "border-transparent bg-surface-900 text-surface-50 hover:bg-surface-900/80": variant === 'default',
          "border-transparent bg-surface-100 text-surface-900 hover:bg-surface-100/80": variant === 'secondary',
          "border-surface-200 text-surface-950": variant === 'outline',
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
