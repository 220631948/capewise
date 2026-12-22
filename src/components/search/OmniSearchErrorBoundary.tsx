/**
 * ============================================================
 * FILE: src/components/search/OmniSearchErrorBoundary.tsx
 * PURPOSE:
 *   Dedicated React error boundary for the Omni-Search command palette portal.
 *   Reports caught crashes to Sentry via captureException, hides raw error
 *   messages from end users, and provides in-place Retry and Close actions.
 *
 * RESPONSIBILITIES:
 *   - Catch render errors inside the OmniSearchPalette modal subtree
 *   - Report caught errors to Sentry with omni-search boundary tags
 *   - Render a sanitized, design-token recovery card with >=44px touch targets
 *   - Allow in-place Retry and optional Close dismissal
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside OmniSearchPalette.tsx's createPortal wrapper.
 * ============================================================
 */
import React, { Component, type ErrorInfo } from 'react';
import { captureException } from '@/lib/sentry';

export interface OmniSearchErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onClose?: () => void;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: typeof captureException;
}

interface OmniSearchErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class OmniSearchErrorBoundary extends Component<
  OmniSearchErrorBoundaryProps,
  OmniSearchErrorBoundaryState
> {
  state: OmniSearchErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): OmniSearchErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    const componentStack = errorInfo?.componentStack || 'No stack';
    console.error('[OmniSearchErrorBoundary] Caught React error:', error);
    console.error('[OmniSearchErrorBoundary] Component stack:', componentStack);
    const reporter = this.props.reportError ?? captureException;
    reporter(error, {
      tags: {
        boundary: 'omni-search',
      },
      extra: {
        componentStack,
      },
    });
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const card = (
        <div
          role="alert"
          aria-live="assertive"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl border border-state-error/30 bg-surface-50 dark:bg-surface-900 p-6 text-surface-900 dark:text-surface-50 shadow-2xl space-y-4"
        >
          <div className="space-y-1.5">
            <p className="text-xs font-mono font-bold uppercase tracking-wider text-state-error">
              Search Recovery
            </p>
            <h2 className="text-base font-display font-bold text-surface-900 dark:text-surface-50">
              Search palette unavailable
            </h2>
            <p className="text-xs leading-relaxed text-surface-600 dark:text-surface-300">
              An unexpected error interrupted the search palette. Retry to reload search or close to continue working.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-600 px-4 py-2 text-xs font-semibold text-white hover:bg-primary-700 dark:bg-primary-500 dark:text-surface-900 dark:hover:bg-primary-400 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-900"
            >
              Retry
            </button>
            {this.props.onClose && (
              <button
                type="button"
                onClick={this.props.onClose}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-4 py-2 text-xs font-semibold text-surface-900 dark:text-surface-50 hover:bg-surface-200 dark:hover:bg-surface-700 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-900"
              >
                Close
              </button>
            )}
          </div>
        </div>
      );

      if (this.props.onClose) {
        return (
          <div
            data-overlay-modal-lock="true"
            className="fixed inset-0 z-modal flex items-start justify-center pt-16 sm:pt-24 px-4"
          >
            <div
              aria-hidden="true"
              className="fixed inset-0 bg-surface-900/75 backdrop-blur-sm"
              onClick={this.props.onClose}
            />
            <div className="relative z-10 w-full max-w-md">
              {card}
            </div>
          </div>
        );
      }

      return card;
    }
    return this.props.children;
  }
}

export default OmniSearchErrorBoundary;
