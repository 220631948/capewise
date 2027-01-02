/**
 * ============================================================
 * FILE: src/components/ui/ApiErrorBanner.tsx
 * PURPOSE:
 *   Global API error banner that renders the missing 10-core-UI-state
 *   surfaces: Unauthorized (401), Forbidden (403), and Partial failure.
 *   Reads from the global apiErrorStore and displays an actionable
 *   banner when an API error is active.
 *
 * RESPONSIBILITIES:
 *   - Render Unauthorized state when ApiError.isAuthError (401)
 *   - Render Forbidden state when ApiError.isAuthzError (403)
 *   - Render Partial failure state for other non-auth errors
 *   - Provide dismiss action that clears the error state
 *   - Use surface-, state-, and focus-ring tokens only (no raw hex, LPD-005 safe)
 *
 * ARCHITECTURE ROLE:
 *   Mounted globally in AppLayout so any API error (401/403/other)
 *   from fetchJson is surfaced to the user instead of being silently
 *   caught by component try/catch blocks.
 *
 * KEY ELEMENTS:
 *   - ApiErrorBanner (exported functional React component)
 *   - Reads error from useApiErrorStore
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - @/lib/apiError (useApiErrorStore, ApiError)
 *   - @/components/ui/Button
 *   - lucide-react (AlertTriangle, ShieldAlert, X)
 *
 * DATA FLOW:
 *   Input: ApiError from global store (populated by fetchJson on error)
 *   Output: Dismissable banner with Unauthorized/Forbidden/Partial failure
 *           messaging and appropriate actions (sign in, retry, dismiss)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated 401 Sign in CTA to SPA useAuthRedirect inside Router
 *     context and combined saveCurrentWindowReturnContext with plain ReturnLocationLike
 *     payload in buildSessionExpiredSignInUrl fallback (preserving returnTo and
 *     sessionStorage context while resolving CodeQL js/user-controlled-bypass).
 *   - 2026-12-21: Converted from fixed top overlay to in-flow coordinated
 *     operational banner rendered in AppLayout's single operational banner slot
 *     below ImpersonationBanner; fixed useCallback hook order before early return.
 *   - Created for Days 8-15 UI state completion (Unauthorized, Forbidden,
 *     Partial failure)
 * ============================================================
 */
import React from 'react';
import { useInRouterContext } from 'react-router';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { useApiErrorStore } from '@/lib/apiError';
import {
  saveCurrentWindowReturnContext,
  useAuthRedirect,
} from '@/hooks/useAuthRedirect';
import { buildAuthRouteUrl, type ReturnLocationLike } from '@/utils/returnPath';

export function buildSessionExpiredSignInUrl(loc: ReturnLocationLike): string {
  return buildAuthRouteUrl('/sign-in', {
    returnTo: {
      pathname: loc.pathname,
      search: loc.search,
      hash: loc.hash,
    },
  });
}

const RouterSignInButton: React.FC<{ onBeforeNavigate: () => void }> = ({ onBeforeNavigate }) => {
  const { redirectToSignIn } = useAuthRedirect();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        onBeforeNavigate();
        redirectToSignIn();
      }}
      className="min-h-[44px] text-xs text-state-error border-state-error/40 hover:bg-state-error/10"
    >
      Sign in
    </Button>
  );
};

export const ApiErrorBanner: React.FC = () => {
  const inRouter = useInRouterContext();
  const error = useApiErrorStore((s) => s.error);
  const onRetry = useApiErrorStore((s) => s.onRetry);
  const clearApiError = useApiErrorStore((s) => s.clearApiError);
  const dismiss = React.useCallback(() => clearApiError(), [clearApiError]);
  const handleRetry = React.useCallback(() => {
    const retryHandler = onRetry;
    dismiss();
    if (retryHandler) {
      retryHandler();
    } else {
      window.location.reload();
    }
  }, [dismiss, onRetry]);

  if (!error) return null;

  const isAuthError = error.isAuthError;   // 401 -> Unauthorized
  const isAuthzError = error.isAuthzError; // 403 -> Forbidden

  if (isAuthError) {
    return (
      <div
        role="alert"
        aria-live="polite"
        className="w-full shrink-0 z-40 border-b border-state-error/40 bg-surface-50 dark:bg-surface-100 px-4 sm:px-6 py-2 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <ShieldAlert className="shrink-0 w-4 h-4 text-state-error" aria-hidden="true" />
          <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 min-w-0">
            <span className="text-xs font-semibold text-state-error shrink-0">Session expired</span>
            <p className="text-xs text-surface-600 truncate">
              Your session has expired or is not authenticated. Please sign in again to continue.
            </p>
          </div>
        </div>
        <div className="ml-auto shrink-0 flex items-center gap-1.5">
          {inRouter ? (
            <RouterSignInButton onBeforeNavigate={dismiss} />
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                dismiss();
                saveCurrentWindowReturnContext();
                const target =
                  typeof window !== 'undefined'
                    ? buildSessionExpiredSignInUrl({
                        pathname: window.location.pathname,
                        search: window.location.search,
                        hash: window.location.hash,
                      })
                    : '/sign-in';
                window.location.assign(target);
              }}
              className="min-h-[44px] text-xs text-state-error border-state-error/40 hover:bg-state-error/10"
            >
              Sign in
            </Button>
          )}
          <IconButton
            type="button"
            size="sm"
            variant="ghost"
            icon={X}
            label="Dismiss session expired alert"
            onClick={dismiss}
            className="text-surface-500 hover:text-surface-700"
          />
        </div>
      </div>
    );
  }

  if (isAuthzError) {
    return (
      <div
        role="alert"
        aria-live="polite"
        className="w-full shrink-0 z-40 border-b border-state-error/40 bg-surface-50 dark:bg-surface-100 px-4 sm:px-6 py-2 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <AlertTriangle className="shrink-0 w-4 h-4 text-state-error" aria-hidden="true" />
          <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 min-w-0">
            <span className="text-xs font-semibold text-state-error shrink-0">Not authorized</span>
            <p className="text-xs text-surface-600 truncate">
              You don&apos;t have permission to perform this action. Contact your tenant admin if you believe this is an error.
            </p>
          </div>
        </div>
        <div className="ml-auto shrink-0 flex items-center gap-1.5">
          <IconButton
            type="button"
            size="sm"
            variant="ghost"
            icon={X}
            label="Dismiss authorization error alert"
            onClick={dismiss}
            className="text-surface-500 hover:text-surface-700"
          />
        </div>
      </div>
    );
  }

  // Partial failure: some data loaded, some failed
  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full shrink-0 z-40 border-b border-state-warning/40 bg-surface-50 dark:bg-surface-100 px-4 sm:px-6 py-2 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        <AlertTriangle className="shrink-0 w-4 h-4 text-state-warning" aria-hidden="true" />
        <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 min-w-0">
          <span className="text-xs font-semibold text-state-warning shrink-0">Some data unavailable</span>
          <p className="text-xs text-surface-600 truncate">
            Part of this page could not load. The rest of the app remains usable — try again or check your connection.
          </p>
        </div>
      </div>
      <div className="ml-auto shrink-0 flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          onClick={handleRetry}
          className="min-h-[44px] text-xs text-state-warning border-state-warning/40 hover:bg-state-warning/10"
        >
          Retry
        </Button>
        <IconButton
          type="button"
          size="sm"
          variant="ghost"
          icon={X}
          label="Dismiss partial data error alert"
          onClick={dismiss}
          className="text-surface-500 hover:text-surface-700"
        />
      </div>
    </div>
  );
};
