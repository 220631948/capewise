/**
 * ============================================================
 * FILE: src/components/ui/PageLoadingState.tsx
 * PURPOSE:
 *   Reusable accessible full-page and route-transition loading primitive
 *   that renders a semantic `<h1>` heading inside a polite status live
 *   region (`role="status"`, `aria-live="polite"`).
 *
 * RESPONSIBILITIES:
 *   - Expose a descriptive native `<h1>` during route `<Suspense>` and
 *     async workspace loading states (defaults to `sr-only` for visual parity)
 *   - Announce loading progress politely via `role="status"` and
 *     `aria-live="polite"` without stealing keyboard focus
 *   - Support both default spinner + optional status message layouts and
 *     custom skeleton `children`
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility primitive supporting WCAG 2.2 SC 1.3.1
 *   (Info and Relationships, Technique G141), SC 2.4.6 (Headings and
 *   Labels, Technique G130), and SC 4.1.3 (Status Messages, Technique ARIA22).
 *
 * KEY ELEMENTS:
 *   - PageLoadingState component
 *   - PageLoadingStateProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input: heading, optional message/children and surface/spinner classes
 *   Output: Accessible `role="status"` container with semantic `<h1>`
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created shared PageLoadingState accessibility primitive.
 * ============================================================
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

export interface PageLoadingStateProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Descriptive level-one heading for the view being loaded.
   * Rendered as a native `<h1>` inside the `role="status"` container.
   */
  heading: string;
  /**
   * When true, renders the `<h1>` visibly using `headingClassName`.
   * Defaults to false (`sr-only`) to keep spinner and skeleton layouts visually unchanged.
   */
  headingVisible?: boolean;
  /**
   * Optional visual classes applied when `headingVisible` is true.
   */
  headingClassName?: string;
  /**
   * Optional visible status message rendered beneath the default spinner
   * when custom `children` are not provided.
   */
  message?: string;
  /**
   * Optional classes applied to the default `message` paragraph.
   */
  messageClassName?: string;
  /**
   * Optional classes applied to the default spinner element.
   */
  spinnerClassName?: string;
  /**
   * Optional classes applied to the inner spinner/message stack wrapper.
   */
  contentClassName?: string;
  /**
   * Optional custom loading content (such as skeleton blocks) rendered
   * instead of the default centered spinner.
   */
  children?: React.ReactNode;
}

export function PageLoadingState({
  heading,
  headingVisible = false,
  headingClassName,
  message,
  messageClassName,
  spinnerClassName,
  contentClassName,
  className,
  children,
  ...props
}: PageLoadingStateProps) {
  const resolvedHeadingClassName = headingVisible
    ? cn('font-display', headingClassName)
    : 'sr-only';

  if (children !== undefined) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={className}
        {...props}
      >
        <h1 className={resolvedHeadingClassName}>{heading}</h1>
        {children}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex items-center justify-center', className)}
      {...props}
    >
      <h1 className={resolvedHeadingClassName}>{heading}</h1>
      <div className={cn('flex flex-col items-center', contentClassName)}>
        <div
          aria-hidden="true"
          className={cn(
            'animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600',
            spinnerClassName,
          )}
        />
        {message && (
          <p className={cn('text-xs text-surface-500 mt-2', messageClassName)}>
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
