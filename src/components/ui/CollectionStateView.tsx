/**
 * ============================================================
 * FILE: src/components/ui/CollectionStateView.tsx
 * PURPOSE:
 *   Shared state-rendering wrapper for async collections across
 *   authenticated workspace pages. Enforces strict rendering
 *   precedence: loading -> error with retry -> empty -> ready content.
 *
 * RESPONSIBILITIES:
 *   - Render loading fallback while a collection request is in flight
 *   - Render accessible ErrorState (role="alert") with retry action on failure
 *   - Render empty fallback only when loading finished without error and data is empty
 *   - Render children when collection data is ready
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive wrapping ErrorState and EmptyState so workspace
 *   pages never mask backend failures behind empty states or demo fixtures.
 *
 * KEY ELEMENTS:
 *   - CollectionStateView component
 *   - CollectionStateViewProps interface
 *
 * DEPENDENCIES:
 *   - ./ErrorState
 *   - ./Skeleton
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     isLoading, error, isEmpty, onRetry, fallback slots, children
 *   Output:
 *     Deterministic state view following loading -> error -> empty -> ready
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Made onRetry required on CollectionStateViewProps to enforce retry contracts and prevent dead-end error views.
 *   - 2026-12-21: Created shared wrapper over ErrorState with strict state order.
 *
 * AI AGENT NOTES:
 *   - Never reorder the loading -> error -> empty -> ready precedence.
 * ============================================================
 */
import React from 'react';
import { ErrorState } from './ErrorState';
import { Skeleton } from './Skeleton';
import { cn } from '@/lib/utils';

export interface CollectionStateViewProps {
  isLoading: boolean;
  error?: string | Error | null;
  isEmpty?: boolean;
  onRetry: () => void;
  errorTitle?: string;
  errorDescription?: string;
  loadingFallback?: React.ReactNode;
  emptyFallback?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function CollectionStateView({
  isLoading,
  error,
  isEmpty = false,
  onRetry,
  errorTitle = 'Unable to load data',
  errorDescription,
  loadingFallback,
  emptyFallback,
  className,
  children,
}: CollectionStateViewProps) {
  if (isLoading) {
    if (loadingFallback !== undefined) {
      return <>{loadingFallback}</>;
    }
    return (
      <div
        role="status"
        aria-label="Loading"
        className={cn('space-y-3', className)}
      >
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title={errorTitle}
        description={errorDescription}
        error={error}
        onRetry={onRetry}
        className={className}
      />
    );
  }

  if (isEmpty && emptyFallback !== undefined) {
    return <>{emptyFallback}</>;
  }

  return <>{children}</>;
}
