/**
 * ============================================================
 * FILE: src/components/layout/RouteErrorBoundary.tsx
 * PURPOSE:
 *   Shared route-level React error boundary for AppLayout and PublicLayout.
 *   Contains isolated page render crashes inside the layout shell so navigation
 *   chrome stays usable, reports errors to Sentry with route metadata, and
 *   resets automatically on route pathname or search query changes.
 *
 * RESPONSIBILITIES:
 *   - Catch render errors thrown by routed <Outlet /> subtrees
 *   - Keep parent layout navigation (header, sidebar, footer) visible and interactive
 *   - Automatically clear error state when location.pathname or location.search changes
 *   - Report caught errors via captureException with route and shell metadata
 *   - Render a branded, WCAG 2.2 AA recovery card with in-place Retry and safe navigation
 *   - Show clear network/reload guidance for stale Vite chunk load failures
 *   - Hide raw exception messages and stack traces in production builds
 *
 * ARCHITECTURE ROLE:
 *   Mounted around <Outlet /> in src/layouts/AppLayout.tsx and src/layouts/PublicLayout.tsx.
 *
 * KEY ELEMENTS:
 *   - RouteErrorBoundary (functional wrapper reading useLocation)
 *   - RouteErrorBoundaryInner (class error boundary with resetKey auto-reset)
 *
 * DEPENDENCIES:
 *   - react, react-router (useLocation, Link)
 *   - lucide-react (AlertTriangle, RefreshCw, Home, Map, WifiOff)
 *   - @/components/ui/Button
 *   - @/lib/sentry (captureException)
 *   - @/lib/chunkErrorRecovery (isChunkLoadError, hasAttemptedChunkReload)
 *
 * DATA FLOW:
 *   Input:
 *     children, fallbackRoute, fallbackRouteLabel, shellName, optional resetKey
 *   Output:
 *     children on healthy render, or branded recovery card on caught error
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Stored returned Sentry eventId in state to surface incident
 *     reference IDs and added Contact Support (prefilled) and Recover a Report links.
 *   - 2026-12-21: Initial implementation to isolate route crashes inside layout shells,
 *     wire Sentry reporting, and preserve stale-chunk reload guidance.
 *
 * AI AGENT NOTES:
 *   - Do not use React key={resetKey} on the boundary itself, which would unmount
 *     healthy routes on query-string changes; reset state in componentDidUpdate only
 *     when hasError is true.
 *   - Never render raw error.message or componentStack when isProduction is true.
 * ============================================================
 */
import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { AlertTriangle, RefreshCw, Compass, Home, WifiOff, LifeBuoy, FileSearch } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { captureException } from '@/lib/sentry';
import { isChunkLoadError, hasAttemptedChunkReload } from '@/lib/chunkErrorRecovery';
import { buildSupportUrl } from '@/lib/supportTickets';

export interface RouteErrorBoundaryProps {
  children: ReactNode;
  fallbackRoute?: string;
  fallbackRouteLabel?: string;
  shellName?: string;
  resetKey?: string;
  onRetry?: () => void;
  /** Override for testing production vs development stack visibility. */
  isProduction?: boolean;
  /** Override for testing Sentry reporting without mutating ESM exports. */
  reportError?: typeof captureException;
}

interface RouteErrorBoundaryInnerProps extends RouteErrorBoundaryProps {
  routePath: string;
  routeSearch: string;
  effectiveResetKey: string;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  eventId: string | null;
}

const isProdEnvironment = (): boolean =>
  typeof import.meta !== 'undefined' && import.meta.env?.PROD === true;

class RouteErrorBoundaryInner extends Component<
  RouteErrorBoundaryInnerProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: null,
    eventId: null,
  };

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    const componentStack = errorInfo?.componentStack || 'No stack';
    this.setState({ componentStack });
    console.error(
      `[RouteErrorBoundary:${this.props.shellName || 'route'}] Caught route render error:`,
      error,
      componentStack
    );

    const reporter = this.props.reportError ?? captureException;
    const rawEventId = reporter(error, {
      tags: {
        boundary: 'route',
        shell: this.props.shellName || 'unknown',
      },
      extra: {
        route: this.props.routePath,
        search: this.props.routeSearch,
        componentStack,
      },
    });
    const eventId =
      typeof rawEventId === 'string' && rawEventId.trim().length > 0
        ? rawEventId.trim()
        : null;
    if (eventId) {
      this.setState({ eventId });
    }
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryInnerProps) {
    if (
      this.state.hasError &&
      prevProps.effectiveResetKey !== this.props.effectiveResetKey
    ) {
      this.setState({ hasError: false, error: null, componentStack: null, eventId: null });
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, componentStack: null, eventId: null });
    this.props.onRetry?.();
  };

  handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isProd = this.props.isProduction ?? isProdEnvironment();
    const isPublicEditorial = this.props.shellName === 'public-layout';
    const chunkError = isChunkLoadError(this.state.error);
    const reloadGuardTriggered = chunkError && hasAttemptedChunkReload();
    const fallbackRoute = this.props.fallbackRoute ?? '/app/map';
    const fallbackRouteLabel =
      this.props.fallbackRouteLabel ??
      (fallbackRoute === '/' ? 'Return to Home' : 'Return to Map');

    const title = chunkError
      ? 'Connection Interrupted'
      : 'This page ran into a problem';

    const description = chunkError
      ? reloadGuardTriggered
        ? 'A required application module still could not be loaded after an automatic refresh. Please check your internet connection and try again.'
        : 'A required page module could not be loaded. Check your connection or retry to fetch the latest version.'
      : 'An unexpected error prevented this view from rendering. Your navigation and session remain active—you can retry or switch to another page.';

    const cardClass = isPublicEditorial
      ? 'w-full max-w-lg rounded-2xl border border-surface-800 bg-surface-900 p-6 sm:p-8 shadow-xl text-surface-50'
      : 'w-full max-w-lg rounded-2xl border border-surface-200 bg-surface-50 p-6 sm:p-8 shadow-lg text-surface-900';

    const headingClass = isPublicEditorial
      ? 'text-lg font-display font-bold text-surface-50'
      : 'text-lg font-display font-bold text-surface-900';

    const bodyClass = isPublicEditorial
      ? 'text-sm leading-relaxed text-surface-200'
      : 'text-sm leading-relaxed text-surface-600';

    const primaryBtnClass = isPublicEditorial
      ? 'min-h-[44px] cursor-pointer bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-white border-0'
      : 'min-h-[44px] cursor-pointer';

    const secondaryBtnClass = isPublicEditorial
      ? 'min-h-[44px] cursor-pointer bg-surface-800 text-surface-50 hover:bg-surface-700 border border-surface-700'
      : 'min-h-[44px] cursor-pointer';

    const outlineBtnClass = isPublicEditorial
      ? 'min-h-[44px] cursor-pointer border-surface-700 bg-transparent text-surface-200 hover:bg-surface-800 hover:text-surface-50'
      : 'min-h-[44px] cursor-pointer';

    const supportUrl = buildSupportUrl({
      route: this.props.routePath,
      ref: this.state.eventId,
    });

    return (
      <div
        role="alert"
        aria-live="assertive"
        className="flex flex-1 min-h-[360px] w-full items-center justify-center p-6 sm:p-8"
      >
        <div className={cardClass}>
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
                {chunkError ? 'Module Load Error' : 'View Recovery'}
              </p>
              <h1 className={headingClass}>
                {title}
              </h1>
              <p className={bodyClass}>
                {description}
              </p>
            </div>
          </div>

          {this.state.eventId && (
            <div
              data-testid="error-incident-id"
              className={
                isPublicEditorial
                  ? 'mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-3 py-2 text-xs text-surface-200'
                  : 'mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-surface-200 bg-surface-100 px-3 py-2 text-xs text-surface-700'
              }
            >
              <span className="font-semibold uppercase tracking-wider text-[11px]">
                Incident ID
              </span>
              <code
                className={
                  isPublicEditorial
                    ? 'font-mono font-semibold text-surface-50 break-all'
                    : 'font-mono font-semibold text-surface-900 break-all'
                }
              >
                {this.state.eventId}
              </code>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={this.handleRetry}
              className={primaryBtnClass}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Retry</span>
            </Button>

            {chunkError && (
              <Button
                type="button"
                variant="secondary"
                onClick={this.handleReload}
                className={secondaryBtnClass}
              >
                <span>Reload Page</span>
              </Button>
            )}

            <Button
              variant="outline"
              asChild
              className={outlineBtnClass}
            >
              <Link to={fallbackRoute} onClick={this.handleRetry}>
                {fallbackRoute === '/' ? (
                  <Home className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Compass className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{fallbackRouteLabel}</span>
              </Link>
            </Button>

            <Button
              variant="outline"
              asChild
              className={outlineBtnClass}
            >
              <Link to={supportUrl} onClick={this.handleRetry}>
                <LifeBuoy className="h-4 w-4" aria-hidden="true" />
                <span>Contact Support</span>
              </Link>
            </Button>

            <Button
              variant="outline"
              asChild
              className={outlineBtnClass}
            >
              <Link to="/support/report-recovery" onClick={this.handleRetry}>
                <FileSearch className="h-4 w-4" aria-hidden="true" />
                <span>Recover a Report</span>
              </Link>
            </Button>
          </div>

          {!isProd && this.state.error && (
            <details
              className={
                isPublicEditorial
                  ? 'mt-6 rounded-xl border border-surface-800 bg-surface-800 p-3 text-xs text-surface-200'
                  : 'mt-6 rounded-xl border border-surface-200 bg-surface-100 p-3 text-xs text-surface-700'
              }
            >
              <summary
                className={
                  isPublicEditorial
                    ? 'cursor-pointer font-mono font-semibold text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded'
                    : 'cursor-pointer font-mono font-semibold text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded'
                }
              >
                Developer Diagnostics (hidden in production)
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] text-state-error">
                {this.state.error.toString()}
              </pre>
              {this.state.componentStack && (
                <pre
                  className={
                    isPublicEditorial
                      ? 'mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-surface-300'
                      : 'mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-surface-600'
                  }
                >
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

export const RouteErrorBoundary: React.FC<RouteErrorBoundaryProps> = ({
  children,
  resetKey,
  ...rest
}) => {
  const location = useLocation();
  const effectiveResetKey = resetKey ?? `${location.pathname}${location.search}`;

  return (
    <RouteErrorBoundaryInner
      {...rest}
      routePath={location.pathname}
      routeSearch={location.search}
      effectiveResetKey={effectiveResetKey}
    >
      {children}
    </RouteErrorBoundaryInner>
  );
};

export default RouteErrorBoundary;
