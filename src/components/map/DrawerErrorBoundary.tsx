/**
 * ============================================================
 * FILE: src/components/map/DrawerErrorBoundary.tsx
 * PURPOSE:
 *   Dedicated React error boundary for RightDetailDrawer single-parcel and
 *   multi-parcel panels. Reports crashes to Sentry via captureException,
 *   renders a sanitized Retry fallback, and resets automatically when the
 *   active parcel or multi-parcel selection key changes.
 *
 * RESPONSIBILITIES:
 *   - Catch render errors in parcel analytics / portfolio drawer subtrees
 *   - Report errors to Sentry with parcel-drawer tags and resetKey context
 *   - Reset error state automatically when resetKey changes across parcel switches
 *   - Provide an accessible Retry button with >=44px touch target
 *
 * ARCHITECTURE ROLE:
 *   Mounted around single-parcel and multi-parcel panels in RightDetailDrawer.tsx.
 * ============================================================
 */
import React from 'react';
import { captureExceptionLazy, type SentryErrorReporter } from '@/lib/sentry';

export interface DrawerErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: SentryErrorReporter;
}

interface DrawerErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class DrawerErrorBoundary extends React.Component<
  DrawerErrorBoundaryProps,
  DrawerErrorBoundaryState
> {
  state: DrawerErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): DrawerErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    const componentStack = errorInfo?.componentStack || 'No stack';
    console.warn('DrawerErrorBoundary caught an error in detail panel:', error, errorInfo);
    const context = {
      tags: {
        boundary: 'parcel-drawer',
      },
      extra: {
        componentStack,
        resetKey: this.props.resetKey,
      },
    };

    if (this.props.reportError) {
      this.props.reportError(error, context);
    } else {
      void captureExceptionLazy(error, context);
    }
  }

  componentDidUpdate(prevProps: DrawerErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          aria-live="assertive"
          className="p-4 bg-state-error/10 border border-state-error/30 rounded-xl text-surface-900 text-xs space-y-2.5 m-4 shadow-xs"
        >
          <p className="font-bold text-state-error">Parcel Analytics Preview</p>
          <p className="text-[11px] leading-relaxed text-surface-600">
            Some analytical modules for this parcel could not be rendered, but all core spatial attributes remain intact.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, error: null })}
            className="px-3.5 py-2 min-h-[44px] bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary rounded-lg text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
          >
            Retry Analytics
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default DrawerErrorBoundary;
