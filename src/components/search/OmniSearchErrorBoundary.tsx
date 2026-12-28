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
import { captureExceptionLazy, type SentryErrorReporter } from '@/lib/sentry';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';

export interface OmniSearchErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onClose?: () => void;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: SentryErrorReporter;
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
    const context = {
      tags: {
        boundary: 'omni-search',
      },
      extra: {
        componentStack,
      },
    };

    if (this.props.reportError) {
      this.props.reportError(error, context);
    } else {
      void captureExceptionLazy(error, context);
    }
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
          className="w-full max-w-md rounded-2xl border border-state-error/30 bg-surface-50 p-6 text-surface-900 shadow-2xl space-y-4"
        >
          <div className="space-y-1.5">
            <p className="text-xs font-mono font-bold uppercase tracking-wider text-state-error">
              Search Recovery
            </p>
            <h2 className="text-base font-display font-bold text-surface-900">
              Search palette unavailable
            </h2>
            <p className="text-xs leading-relaxed text-surface-600">
              An unexpected error interrupted the search palette. Retry to reload search or close to continue working.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-fill px-4 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
            >
              Retry
            </button>
            {this.props.onClose && (
              <button
                type="button"
                onClick={this.props.onClose}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-200 bg-surface-100 px-4 py-2 text-xs font-semibold text-surface-900 hover:bg-surface-200 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
              >
                Close
              </button>
            )}
          </div>
        </div>
      );

      if (this.props.onClose) {
        return (
          <Dialog
            open={true}
            onOpenChange={(open) => {
              if (!open) this.props.onClose?.();
            }}
          >
            <DialogContent
              size="md"
              align="top"
              hideCloseButton
              data-overlay-modal-lock="true"
              className="p-0 gap-0 border-none bg-transparent shadow-none"
            >
              <DialogTitle className="sr-only">Search palette unavailable</DialogTitle>
              <DialogDescription className="sr-only">
                The search palette encountered an unexpected error. Retry or close to return to the map.
              </DialogDescription>
              {card}
            </DialogContent>
          </Dialog>
        );
      }

      return card;
    }
    return this.props.children;
  }
}

export default OmniSearchErrorBoundary;
