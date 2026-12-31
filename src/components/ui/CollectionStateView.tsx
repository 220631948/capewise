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
 *   - 2026-12-31: Forwarded optional headingLevel to ErrorState and ensured custom loadingFallback renders inside a role="status" live region.
 *   - 2026-12-24: Made onRetry required on CollectionStateViewProps to enforce retry contracts.
 *   - 2026-12-21: Created shared wrapper over ErrorState with strict state order.
 *
 * AI AGENT NOTES:
 *   - Never reorder the loading -> error -> empty -> ready precedence.
 * ============================================================
 */
import React from 'react';
import { ErrorState } from './ErrorState';
import { PageLoadingState } from './PageLoadingState';
import { type HeadingLevel } from './SectionHeading';
import { Skeleton } from './Skeleton';
import { cn } from '@/lib/utils';

export interface CollectionStateViewProps {
  isLoading: boolean;
  error?: string | Error | null;
  isEmpty?: boolean;
  onRetry: () => void;
  errorTitle?: string;
  errorDescription?: string;
  headingLevel?: HeadingLevel;
  loadingFallback?: React.ReactNode;
  emptyFallback?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

function hasStatusRegion(node: React.ReactNode): boolean {
  if (!React.isValidElement(node)) return false;
  if (node.type === PageLoadingState) return true;
  const props = node.props as { role?: string } | null;
  return props?.role === 'status';
}

export function CollectionStateView({
  isLoading,
  error,
  isEmpty = false,
  onRetry,
  errorTitle = 'Unable to load data',
  errorDescription,
  headingLevel,
  loadingFallback,
  emptyFallback,
  className,
  children,
}: CollectionStateViewProps) {
  if (isLoading) {
    if (loadingFallback !== undefined) {
      if (hasStatusRegion(loadingFallback)) {
        return <>{loadingFallback}</>;
      }
      return (
        <div role="status" aria-live="polite">
          {loadingFallback}
        </div>
      );
    }
    return (
      <div
        role="status"
        aria-live="polite"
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
        headingLevel={headingLevel}
        className={className}
      />
    );
  }

  if (isEmpty && emptyFallback !== undefined) {
    return <>{emptyFallback}</>;
  }

  return <>{children}</>;
}
