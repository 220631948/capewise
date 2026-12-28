/**
 * ============================================================
 * FILE: src/components/map/MapErrorBoundary.tsx
 * PURPOSE:
 *   Error boundary for MapPage and related map components to prevent full app
 *   crash on rendering errors.
 *
 * RESPONSIBILITIES:
 *   - Catch React errors in map subtree
 *   - Report errors to Sentry via captureException
 *   - Show sanitized, design-token fallback UI with in-place Retry
 * ============================================================
 */
import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { captureExceptionLazy, type SentryErrorReporter } from '@/lib/sentry';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  fallbackTitle?: string;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: SentryErrorReporter;
}

interface State {
  hasError: boolean;
  error?: Error | null;
}

export class MapErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const componentStack = info?.componentStack || 'No stack';
    console.error('[MapErrorBoundary] Map render error:', error, componentStack);
    const context = {
      tags: {
        boundary: 'map',
      },
      extra: {
        componentStack,
        fallbackTitle: this.props.fallbackTitle,
      },
    };

    if (this.props.reportError) {
      this.props.reportError(error, context);
    } else {
      void captureExceptionLazy(error, context);
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div
          role="alert"
          aria-live="assertive"
          className="flex h-full min-h-[400px] items-center justify-center bg-surface-100 p-6"
        >
          <div className="w-full max-w-md rounded-2xl border border-surface-200 bg-surface-50 p-6 text-center shadow-md space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-state-error/30 bg-state-error/10 text-state-error">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-display font-semibold text-surface-900">
                {this.props.fallbackTitle || 'Map failed to load'}
              </h2>
              <p className="text-sm text-surface-600">
                An unexpected rendering issue interrupted the map view. Retry to reload the map canvas.
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-fill px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-fill-hover shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default MapErrorBoundary;
