/**
 * ============================================================
 * FILE: src/components/ui/ErrorState.tsx
 * PURPOSE:
 *   Reusable error-state panel rendered when data loading fails,
 *   showing a title, description/error message, and an optional retry
 *   button.
 *
 * RESPONSIBILITIES:
 *   - Render alert-styled error layout (role="alert")
 *   - Derive description from props or Error object/message
 *   - Render optional Retry action wired to onRetry
 *
 * ARCHITECTURE ROLE:
 *   Shared failure surface used across data-dependent pages.
 *
 * KEY ELEMENTS:
 *   - ErrorState component
 *   - ErrorStateProps interface (title, description, error, onRetry)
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
 *     Rendered red-tinted error card with optional retry button
 *
 * CHANGE NOTES:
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

interface ErrorStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  error?: string | Error | null;
  onRetry?: () => void;
  isRetrying?: boolean;
  className?: string;
}

export function ErrorState({
  className,
  title = "Something went wrong",
  description,
  error,
  onRetry,
  isRetrying = false,
  ...props
}: ErrorStateProps) {
  const displayDescription = description || 
    (error ? (error instanceof Error ? error.message : String(error)) : "We encountered an issue loading this information. Please try again.");

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={cn(
        "flex flex-col items-center justify-center p-6 sm:p-8 text-center rounded-xl bg-state-error/10 border border-state-error/20",
        className
      )}
      {...props}
    >
      <div className="h-10 w-10 rounded-full bg-state-error/15 flex items-center justify-center mb-3">
        <AlertCircle className="h-5 w-5 text-state-error" />
      </div>
      <h3 className="text-base font-semibold text-state-error mb-1">{title}</h3>
      <p className="text-state-error/80 text-sm max-w-sm mb-4">{displayDescription}</p>
      {onRetry && (
        <Button
          variant="destructive"
          size="sm"
          onClick={onRetry}
          loading={isRetrying}
          disabled={isRetrying}
          className="gap-2"
        >
          {!isRetrying && <RefreshCw className="h-4 w-4" />}
          {isRetrying ? "Retrying..." : "Retry"}
        </Button>
      )}
    </div>
  );
}
