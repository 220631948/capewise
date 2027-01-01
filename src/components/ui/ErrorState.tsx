/**
 * ============================================================
 * FILE: src/components/ui/ErrorState.tsx
 * PURPOSE:
 *   Reusable error-state panel rendered when data loading fails,
 *   showing a title, description/error message, and a required retry
 *   button.
 *
 * RESPONSIBILITIES:
 *   - Render alert-styled error layout (role="alert")
 *   - Derive description from props or Error object/message
 *   - Render required Retry action wired to onRetry
 *
 * ARCHITECTURE ROLE:
 *   Shared failure surface used across data-dependent pages.
 *
 * KEY ELEMENTS:
 *   - ErrorState component
 *   - ErrorStateProps interface (title, description, error, required onRetry)
 *
 * DEPENDENCIES:
 *   - lucide-react (AlertCircle, RefreshCw)
 *   - ./Button
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     title/description/error/onRetry props
 *   Output:
 *     Rendered red-tinted error card with required retry button
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added optional headingLevel prop defaulting to HeadingLevelContext via useHeadingLevel().
 *   - 2026-12-24: Made onRetry required on ErrorStateProps so dead-end error views fail typecheck.
 *   - Migrated from raw red-50/100/600/700/900 to semantic state-error tokens (bg-state-error/10 etc)
 *   - Now uses surface-agnostic state-error with dark-aware opacity for 100% token compliance
 *
 * AI AGENT NOTES:
 *   - Extend description to show error details when provided
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from './Button';
import { clampHeadingLevel, useHeadingLevel, type HeadingLevel } from './SectionHeading';

export interface ErrorStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  error?: string | Error | null;
  onRetry: () => void;
  headingLevel?: HeadingLevel;
  headingAs?: `h${HeadingLevel}`;
  className?: string;
}

export function ErrorState({
  className,
  title = "Something went wrong",
  description,
  error,
  onRetry,
  headingLevel,
  headingAs,
  ...props
}: ErrorStateProps) {
  const contextHeadingLevel = useHeadingLevel();
  const resolvedHeadingLevel =
    headingLevel !== undefined
      ? clampHeadingLevel(headingLevel)
      : headingAs !== undefined
        ? clampHeadingLevel(Number(headingAs.slice(1)))
        : contextHeadingLevel;
  const HeadingTag = `h${resolvedHeadingLevel}` as `h${HeadingLevel}`;

  const displayDescription = description || 
    (error ? (error instanceof Error ? error.message : String(error)) : "We encountered an issue loading this information. Please try again.");

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={cn(
        "flex flex-col items-center justify-center p-6 sm:p-8 text-center rounded-xl bg-state-error-bg border border-state-error-border",
        className
      )}
      {...props}
    >
      <div className="h-10 w-10 rounded-full bg-state-error/15 flex items-center justify-center mb-3">
        <AlertCircle className="h-5 w-5 text-state-error" />
      </div>
      <HeadingTag className="text-base font-semibold text-state-error mb-1">{title}</HeadingTag>
      <p className="text-state-error text-sm max-w-sm mb-4">{displayDescription}</p>
      <Button variant="destructive" size="sm" onClick={onRetry} className="gap-2">
        <RefreshCw className="h-4 w-4" />
        Retry
      </Button>
    </div>
  );
}
