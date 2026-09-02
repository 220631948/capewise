/**
 * ============================================================
 * FILE: src/components/ui/ErrorState.tsx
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
 *   - Uses red color family directly (not state-error tokens) in current styling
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
  className?: string;
}

export function ErrorState({
  className,
  title = "Something went wrong",
  description,
  error,
  onRetry,
  ...props
}: ErrorStateProps) {
  const displayDescription = description || 
    (error ? (error instanceof Error ? error.message : String(error)) : "We encountered an issue loading this information. Please try again.");

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={cn(
        "flex flex-col items-center justify-center p-6 sm:p-8 text-center rounded-xl bg-red-50 border border-red-100",
        className
      )}
      {...props}
    >
      <div className="h-10 w-10 rounded-full bg-red-100 flex items-center justify-center mb-3">
        <AlertCircle className="h-5 w-5 text-red-600" />
      </div>
      <h3 className="text-base font-semibold text-red-900 mb-1">{title}</h3>
      <p className="text-red-700 text-sm max-w-sm mb-4">{displayDescription}</p>
      {onRetry && (
        <Button variant="destructive" size="sm" onClick={onRetry} className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Retry
        </Button>
      )}
    </div>
  );
}
