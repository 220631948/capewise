/**
 * ============================================================
 * FILE: src/components/layout/RootErrorBoundary.tsx
 * PURPOSE:
 *   Top-level React error boundary mounted around <App /> in src/main.tsx.
 *   Replaces the legacy unstyled inline red reload screen with a design-token
 *   recovery view that reports crashes to Sentry and hides raw error stacks in
 *   production builds.
 *
 * RESPONSIBILITIES:
 *   - Catch unhandled React render errors that escape layout boundaries
 *   - Report errors to Sentry via captureException with root boundary metadata
 *   - Provide in-place Retry, Reload Page, and Home navigation recovery actions
 *   - Detect stale Vite dynamic import chunk failures and show network guidance
 *   - Never expose raw error messages or componentStack in production builds
 *
 * ARCHITECTURE ROLE:
 *   Final React safety net mounted in src/main.tsx outside BrowserRouter.
 *
 * KEY ELEMENTS:
 *   - RootErrorBoundary (exported class component)
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (AlertTriangle, RefreshCw, Home, WifiOff)
 *   - @/lib/sentry (captureException)
 *   - @/lib/chunkErrorRecovery (isChunkLoadError, hasAttemptedChunkReload)
 *
 * DATA FLOW:
 *   Input:
 *     children (the <App /> tree)
 *   Output:
 *     children on healthy render, or design-token recovery screen on caught error
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Extracted from src/main.tsx and migrated off inline red HTML
 *     onto CapeWise design tokens with production stack-trace gating.
 *
 * AI AGENT NOTES:
 *   - Runs outside BrowserRouter, so navigation uses window.location.assign('/').
 *   - Keep free of heavy dependencies so the entry chunk remains lean.
 * ============================================================
 */
import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home, WifiOff } from 'lucide-react';
import { captureException } from '@/lib/sentry';
import { isChunkLoadError, hasAttemptedChunkReload } from '@/lib/chunkErrorRecovery';

export interface RootErrorBoundaryProps {
  children: ReactNode;
  /** Override for testing production vs development stack visibility. */
  isProduction?: boolean;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: typeof captureException;
}

interface RootErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
}

const isProdEnvironment = (): boolean =>
  typeof import.meta !== 'undefined' && import.meta.env?.PROD === true;

export class RootErrorBoundary extends Component<
  RootErrorBoundaryProps,
  RootErrorBoundaryState
> {
  state: RootErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<RootErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    const componentStack = errorInfo?.componentStack || 'No stack';
    console.error(
      'RootErrorBoundary caught an error: ' +
        (error?.stack || error?.message || String(error))
    );
    console.error('RootErrorBoundary ComponentStack:\n' + componentStack);
    this.setState({ componentStack });

    const reporter = this.props.reportError ?? captureException;
    reporter(error, {
      tags: {
        boundary: 'root',
      },
      extra: {
        componentStack,
      },
    });
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, componentStack: null });
  };

  handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  handleGoHome = () => {
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isProd = this.props.isProduction ?? isProdEnvironment();
    const chunkError = isChunkLoadError(this.state.error);
    const reloadGuardTriggered = chunkError && hasAttemptedChunkReload();

    const heading = chunkError
      ? 'Unable to Load Application Module'
      : 'Something went wrong';

    const message = chunkError
      ? reloadGuardTriggered
        ? 'A required application file still could not be reached after an automatic refresh. Please check your network connection and reload the page.'
        : 'There was a problem loading the latest page files. Please check your connection and try again.'
      : 'We encountered an unexpected issue while rendering CapeWise. You can try again, reload the page, or return to the home screen.';

    return (
      <div
        role="alert"
        aria-live="assertive"
        className="min-h-screen w-full bg-surface-100 dark:bg-surface-900 text-surface-900 dark:text-surface-50 flex flex-col items-center justify-center p-6"
      >
        <div className="w-full max-w-lg rounded-2xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 p-6 sm:p-8 shadow-xl space-y-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-state-error/30 bg-state-error/10 text-state-error">
              {chunkError ? (
                <WifiOff className="h-6 w-6" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-state-error">
                {chunkError ? 'Network & Module Recovery' : 'CapeWise Recovery'}
              </p>
              <h1 className="text-xl font-display font-bold text-surface-900 dark:text-surface-50">
                {heading}
              </h1>
              <p className="text-sm leading-relaxed text-surface-600 dark:text-surface-300">
                {message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 dark:bg-primary-500 dark:text-surface-900 dark:hover:bg-primary-400 shadow-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-800"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Try Again</span>
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-surface-200 dark:border-surface-600 bg-surface-100 dark:bg-surface-700 px-4 py-2 text-sm font-semibold text-surface-900 dark:text-surface-50 hover:bg-surface-200 dark:hover:bg-surface-600 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-800"
            >
              <span>Reload Page</span>
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-surface-200 dark:border-surface-600 bg-transparent px-4 py-2 text-sm font-semibold text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-700 hover:text-surface-900 dark:hover:text-surface-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 dark:focus-visible:ring-offset-surface-800"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              <span>Return Home</span>
            </button>
          </div>

          {!isProd && this.state.error && (
            <details className="rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-900 p-3 text-xs text-surface-700 dark:text-surface-200">
              <summary className="cursor-pointer font-mono font-semibold text-surface-900 dark:text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
                Developer Error Details (hidden in production)
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] text-state-error">
                {this.state.error.toString()}
              </pre>
              {this.state.componentStack && (
                <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-surface-600 dark:text-surface-300">
                  {this.state.componentStack}
                </pre>
              )}
            </details>
          )}
        </div>
      </div>
    );
  }
}

export default RootErrorBoundary;
