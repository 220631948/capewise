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
 *   - Created for Days 8-15 UI state completion (Unauthorized, Forbidden,
 *     Partial failure)
 * ============================================================
 */
import React from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { useApiErrorStore } from '@/lib/apiError';

export const ApiErrorBanner: React.FC = () => {
  const error = useApiErrorStore((s) => s.error);
  const clearApiError = useApiErrorStore((s) => s.clearApiError);
  const dismiss = React.useCallback(() => clearApiError(), [clearApiError]);

  if (!error) return null;

  const isAuthError = error.isAuthError;   // 401 -> Unauthorized
  const isAuthzError = error.isAuthzError; // 403 -> Forbidden

  if (isAuthError) {
    return (
      <div
        role="alert"
        aria-live="polite"
        className="fixed top-4 left-1/2 -translate-x-1/2 z-[var(--z-toast,90)] max-w-md w-full rounded-xl border border-state-error/40 bg-state-error/10 px-4 py-3 flex items-start gap-3 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2"
      >
        <ShieldAlert className="shrink-0 w-5 h-5 text-state-error" aria-hidden="true" />
        <div className="flex flex-col min-w-0">
          <h3 className="font-semibold text-state-error">Session expired</h3>
          <p className="text-[11px] text-surface-500 leading-relaxed">
            Your session has expired or is not authenticated. Please sign in again to continue.
          </p>
        </div>
        <div className="ml-auto shrink-0 flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              dismiss();
              window.location.href = '/sign-in';
            }}
            className="text-xs text-state-error border-state-error/40 hover:bg-state-error/10"
          >
            Sign in
          </Button>
          <IconButton
            type="button"
            size="sm"
            variant="ghost"
            icon={X}
            label="Dismiss session expired alert"
            onClick={dismiss}
            className="text-surface-500 hover:text-surface-700 dark:hover:text-surface-200"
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
        className="fixed top-4 left-1/2 -translate-x-1/2 z-[var(--z-toast,90)] max-w-md w-full rounded-xl border border-state-error/40 bg-state-error/10 px-4 py-3 flex items-start gap-3 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2"
      >
        <AlertTriangle className="shrink-0 w-5 h-5 text-state-error" aria-hidden="true" />
        <div className="flex flex-col min-w-0">
          <h3 className="font-semibold text-state-error">Not authorized</h3>
          <p className="text-[11px] text-surface-500 leading-relaxed">
            You don't have permission to perform this action. Contact your tenant admin if you believe this is an error.
          </p>
        </div>
        <div className="ml-auto shrink-0 flex items-center gap-1.5">
          <IconButton
            type="button"
            size="sm"
            variant="ghost"
            icon={X}
            label="Dismiss authorization error alert"
            onClick={dismiss}
            className="text-surface-500 hover:text-surface-700 dark:hover:text-surface-200"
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
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[var(--z-toast,90)] max-w-md w-full rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3 flex items-start gap-3 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2"
    >
      <AlertTriangle className="shrink-0 w-5 h-5 text-state-warning" aria-hidden="true" />
      <div className="flex flex-col min-w-0">
        <h3 className="font-semibold text-state-warning">Some data unavailable</h3>
        <p className="text-[11px] text-surface-500 leading-relaxed">
          Part of this page could not load. The rest of the app remains usable — try again or check your connection.
        </p>
      </div>
      <div className="ml-auto shrink-0 flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            dismiss();
            window.location.reload();
          }}
          className="text-xs text-state-warning border-state-warning/40 hover:bg-state-warning/10"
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
          className="text-surface-500 hover:text-surface-700 dark:hover:text-surface-200"
        />
      </div>
    </div>
  );
};
