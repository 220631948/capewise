/**
 * ============================================================
 * FILE: src/components/auth/InPlaceReauthDialog.tsx
 * PURPOSE:
 *   Accessible in-place re-authentication dialog triggered from
 *   ApiErrorBanner when an authenticated session expires (unrecoverable 401).
 *   Lets users sign back in with email/password or Google OAuth without
 *   unmounting the active workspace or losing unsaved map drawings.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible Radix Dialog aligned with semantic design tokens
 *   - Authenticate via real Firebase email/password (signInWithRetry) or
 *     Google OAuth (signInWithGoogle) — never dev-login or demo shortcuts
 *   - Refresh and sync the shared ID-token cache on successful sign-in
 *   - Preserve the mounted route and replay pending failed requests when the
 *     same account and workspace sign back in
 *   - Enforce tenant isolation: clear tenant-scoped client stores and navigate
 *     safely to /app/map if a different account or workspace signs in
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside ApiErrorBanner so any unrecoverable 401 across /app/*
 *   surfaces an inline recovery dialog rather than a destructive redirect.
 *
 * KEY ELEMENTS:
 *   - InPlaceReauthDialog (exported React component)
 *   - ReauthSessionIdentity, ReauthOutcome, InPlaceReauthDialogProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react, react-router (UNSAFE_NavigationContext)
 *   - @/components/ui/Dialog, Button, Input
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/apiError (useApiErrorStore)
 *   - @/lib/mapLocalStateCleanup (clearAllMapLocalState)
 *   - @/contexts/CompareContext (clearPersistedCompareItems)
 *   - @/lib/capewiseStorage (purgeCapewiseStorage)
 *   - @/utils/apiConfig (setCachedIdToken, clearCachedIdToken)
 *   - @/utils/displayCopy (AUTH_COPY)
 *
 * DATA FLOW:
 *   Input:  open state, optional injected auth/navigation handlers for tests
 *   Output: refreshed token cache + pending retry replay (same user/tenant) or
 *           tenant state purge + /app/map navigation (different user/tenant)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created in-place re-authentication dialog for ApiErrorBanner.
 *
 * AI AGENT NOTES:
 *   - Never add dev-login or demo-credential shortcuts here.
 *   - Keep Firebase auth imports dynamic inside submit handlers so AppLayout
 *     does not pull vendor-firebase statically into the initial bundle.
 * ============================================================
 */
import React, { useContext, useEffect, useRef, useState } from 'react';
import { UNSAFE_NavigationContext } from 'react-router';
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useApiErrorStore } from '@/lib/apiError';
import { clearAllMapLocalState } from '@/lib/mapLocalStateCleanup';
import { clearPersistedCompareItems } from '@/contexts/CompareContext';
import { purgeCapewiseStorage } from '@/lib/capewiseStorage';
import { clearCachedIdToken, setCachedIdToken } from '@/utils/apiConfig';
import { AUTH_COPY } from '@/utils/displayCopy';

export interface ReauthSessionIdentity {
  uid: string | null;
  tenantId: string | null;
  email?: string | null;
}

export interface ReauthAuthenticatedResult {
  uid: string;
  tenantId: string | null;
  token: string | null;
}

export interface InPlaceReauthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Optional override for the mounted session identity (defaults to AuthContext).
   */
  currentSession?: ReauthSessionIdentity;
  /**
   * Optional dependency-injected email sign-in handler (defaults to Firebase signInWithRetry).
   */
  onEmailSignIn?: (email: string, password: string) => Promise<ReauthAuthenticatedResult>;
  /**
   * Optional dependency-injected Google OAuth handler (defaults to AuthContext.signInWithGoogle).
   */
  onGoogleSignIn?: () => Promise<ReauthAuthenticatedResult>;
  /**
   * Optional navigation handler used when a different user/tenant signs in.
   */
  onTenantSwitchNavigate?: (to: string) => void;
}

function getAuthErrorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : '';
}

function formatReauthError(error: unknown): string {
  const code = getAuthErrorCode(error);
  switch (code) {
    case 'auth/invalid-credential':
      return 'Invalid credentials. Please check your email and password and try again.';
    case 'auth/network-request-failed':
    case 'auth/internal-error':
    case 'auth/service-unavailable':
      return 'The sign-in service is temporarily unavailable. Please check your connection and try again.';
    case 'auth/user-not-found':
      return 'No account found for that email address. Check your spelling and try again.';
    case 'auth/wrong-password':
      return AUTH_COPY.wrongPasswordError;
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in was canceled before completing. Please try again.';
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'Unable to verify your credentials. Please try again.';
  }
}

function purgeTenantScopedClientState(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('capewise_cached_claims');
      localStorage.removeItem('capewise_last_token_refresh');
    }
  } catch {
    // Storage unavailable; continue cleanup.
  }

  clearAllMapLocalState();
  clearPersistedCompareItems();

  if (typeof window !== 'undefined') {
    const storages: Storage[] = [];
    try {
      storages.push(window.localStorage);
    } catch {
      // Restricted storage; skip.
    }
    try {
      storages.push(window.sessionStorage);
    } catch {
      // Restricted storage; skip.
    }
    purgeCapewiseStorage(storages);
  }
}

export const InPlaceReauthDialog: React.FC<InPlaceReauthDialogProps> = ({
  open,
  onOpenChange,
  currentSession,
  onEmailSignIn,
  onGoogleSignIn,
  onTenantSwitchNavigate,
}) => {
  const authContext = useOptionalAuth();
  const navigationContext = useContext(UNSAFE_NavigationContext);

  const mountedUid =
    currentSession !== undefined ? currentSession.uid : (authContext?.user?.uid ?? null);
  const mountedTenantId =
    currentSession !== undefined
      ? currentSession.tenantId
      : ((authContext?.claims?.tenantId as string | undefined) ??
        ((authContext?.user as { tenantId?: string | null } | null)?.tenantId ?? null));
  const mountedEmail =
    currentSession !== undefined ? (currentSession.email ?? '') : (authContext?.user?.email ?? '');

  // Snapshot the session that was mounted when the dialog opened so tenant-switch
  // detection remains accurate even after Firebase updates auth.currentUser.
  const previousSessionRef = useRef<ReauthSessionIdentity>({
    uid: mountedUid,
    tenantId: mountedTenantId,
    email: mountedEmail,
  });

  const [email, setEmail] = useState(mountedEmail || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isEmailLoading, setIsEmailLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  useEffect(() => {
    if (open) {
      previousSessionRef.current = {
        uid: mountedUid,
        tenantId: mountedTenantId,
        email: mountedEmail,
      };
      setEmail((prev) => prev || mountedEmail || '');
      setPassword('');
      setError('');
      setShowPassword(false);
    }
  }, [open, mountedUid, mountedTenantId, mountedEmail]);

  const completeReauth = (result: ReauthAuthenticatedResult) => {
    const prev = previousSessionRef.current;
    const isDifferentAccount = prev.uid !== null && result.uid !== prev.uid;
    const isDifferentTenant = prev.tenantId !== null && result.tenantId !== prev.tenantId;

    if (isDifferentAccount || isDifferentTenant) {
      // Tenant isolation: purge prior tenant caches and navigate safely to /app/map
      // without replaying requests captured under the previous identity.
      clearCachedIdToken();
      purgeTenantScopedClientState();
      if (result.token) {
        setCachedIdToken(result.token);
      }
      useApiErrorStore.getState().clearApiError();
      onOpenChange(false);

      if (onTenantSwitchNavigate) {
        onTenantSwitchNavigate('/app/map');
      } else if (navigationContext?.navigator) {
        navigationContext.navigator.replace('/app/map');
      } else if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState(null, '', '/app/map');
      }
      return;
    }

    // Same user & same workspace: update token cache, close dialog, keep mounted
    // route/drawings intact, and replay any pending failed request.
    if (result.token) {
      setCachedIdToken(result.token);
    }
    const pendingRetry = useApiErrorStore.getState().onRetry;
    useApiErrorStore.getState().clearApiError();
    onOpenChange(false);
    if (pendingRetry) {
      pendingRetry();
    }
  };

  const resolveFirebaseResult = async (): Promise<ReauthAuthenticatedResult> => {
    const { auth } = await import('@/lib/firebase');
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Could not verify your signed-in account. Please try again.');
    }
    const tokenResult = await currentUser.getIdTokenResult(true);
    const tenantId =
      (typeof tokenResult.claims?.tenantId === 'string' ? tokenResult.claims.tenantId : null) ??
      ((currentUser as { tenantId?: string | null }).tenantId ?? null);
    return {
      uid: currentUser.uid,
      tenantId,
      token: tokenResult.token ?? null,
    };
  };

  const handleEmailSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setIsEmailLoading(true);
    try {
      let result: ReauthAuthenticatedResult;
      if (onEmailSignIn) {
        result = await onEmailSignIn(email, password);
      } else {
        const [{ auth }, { signInWithRetry }] = await Promise.all([
          import('@/lib/firebase'),
          import('@/utils/authRetry'),
        ]);
        await signInWithRetry(auth, email, password);
        result = await resolveFirebaseResult();
      }
      completeReauth(result);
    } catch (err: unknown) {
      setError(formatReauthError(err));
    } finally {
      setIsEmailLoading(false);
    }
  };

  const handleGoogleSubmit = async () => {
    setError('');
    setIsGoogleLoading(true);
    try {
      let result: ReauthAuthenticatedResult;
      if (onGoogleSignIn) {
        result = await onGoogleSignIn();
      } else if (authContext?.signInWithGoogle) {
        const signedInUser = await authContext.signInWithGoogle();
        const tokenResult = await signedInUser.getIdTokenResult(true);
        result = {
          uid: signedInUser.uid,
          tenantId:
            (typeof tokenResult.claims?.tenantId === 'string'
              ? tokenResult.claims.tenantId
              : null) ??
            ((signedInUser as { tenantId?: string | null }).tenantId ?? null),
          token: tokenResult.token ?? null,
        };
      } else {
        const { signInWithGoogle } = await import('@/lib/firebase');
        const signedInUser = await signInWithGoogle();
        const tokenResult = await signedInUser.getIdTokenResult(true);
        result = {
          uid: signedInUser.uid,
          tenantId:
            (typeof tokenResult.claims?.tenantId === 'string'
              ? tokenResult.claims.tenantId
              : null) ??
            ((signedInUser as { tenantId?: string | null }).tenantId ?? null),
          token: tokenResult.token ?? null,
        };
      }
      completeReauth(result);
    } catch (err: unknown) {
      setError(formatReauthError(err));
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const isBusy = isEmailLoading || isGoogleLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" className="bg-elevated border-border-default text-fg-primary">
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary-600 mb-1">
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider">Session expired</span>
          </div>
          <DialogTitle>Sign in to continue</DialogTitle>
          <DialogDescription>
            Sign in again to keep your current view and unsaved work intact. Signing in with a
            different account will switch workspaces safely.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleEmailSubmit} className="space-y-4">
          {error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="p-3 rounded-lg bg-state-error/10 border border-state-error/40 text-state-error text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="reauth-email"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Email address
            </label>
            <Input
              id="reauth-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              required
              disabled={isBusy}
              className="min-h-[44px] bg-surface-50 border-border-default text-fg-primary"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="reauth-password"
              className="block text-xs font-semibold text-fg-secondary"
            >
              Password
            </label>
            <div className="relative">
              <Input
                id="reauth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError('');
                }}
                required
                disabled={isBusy}
                className="min-h-[44px] pr-12 bg-surface-50 border-border-default text-fg-primary"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-surface-500 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            disabled={isBusy}
            className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-500 text-surface-50 font-semibold"
          >
            {isEmailLoading ? AUTH_COPY.signInBusy : AUTH_COPY.signInAction}
          </Button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="grow border-t border-border-default" />
          <span className="mx-3 text-xs text-fg-secondary">or</span>
          <div className="grow border-t border-border-default" />
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={isBusy}
          onClick={handleGoogleSubmit}
          className="w-full min-h-[44px] border-border-default bg-surface-50 hover:bg-surface-100 text-fg-primary font-semibold"
        >
          {isGoogleLoading ? 'Connecting...' : 'Continue with Google'}
        </Button>

        <div className="flex items-center justify-center gap-1.5 text-xs text-fg-secondary pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-primary-600 shrink-0" aria-hidden="true" />
          <span>{AUTH_COPY.secureConnectionBadge}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
