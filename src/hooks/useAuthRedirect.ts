/**
 * ============================================================
 * FILE: src/hooks/useAuthRedirect.ts
 * PURPOSE:
 *   Shared React hook and imperative helpers that capture the active
 *   return destination (pathname, search, hash, and allowlisted routeState)
 *   into sessionStorage and router state before navigating to canonical
 *   /sign-in or /sign-up routes.
 *
 * RESPONSIBILITIES:
 *   - Provide useAuthRedirect() for components inside a React Router tree
 *   - Provide declarative getAuthLinkProps() for <Link> elements so anchor
 *     semantics and href="/sign-in" | "/sign-up" stay intact
 *   - Provide imperative redirectToAuth() for hooks/listeners that receive
 *     NavigateFunction directly (e.g. useCommercialCheckoutRouting)
 *   - Provide saveCurrentWindowReturnContext() for non-router fallback paths
 *
 * ARCHITECTURE ROLE:
 *   Single auth-redirect entry point shared across TenantAuthGuard,
 *   PermitRightsMatrixView, ParcelPlanningTab, SecondDwellingScreenerPanel,
 *   OmniSearchPalette, ApiErrorBanner, useCommercialCheckoutRouting, and
 *   PublicLayout.
 *
 * KEY ELEMENTS:
 *   - AuthRouteTarget ('/sign-in' | '/sign-up')
 *   - useAuthRedirect
 *   - redirectToAuth
 *   - saveCurrentWindowReturnContext
 *   - buildAuthLinkState
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - react-router (useLocation, useNavigate, type NavigateFunction)
 *   - @/utils/authReturnContext (saveAuthReturnContext, normalizeReturnTarget)
 *   - @/utils/returnPath (isAuthRoutePath)
 *
 * DATA FLOW:
 *   Input: Current router location or explicit return destination
 *   Output: Persisted sessionStorage snapshot + canonical /sign-in or /sign-up navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared auth-redirect hook and helpers.
 *
 * AI AGENT NOTES:
 *   - Never navigate to legacy aliases (/signin, /login, /signup); always
 *     target canonical /sign-in or /sign-up.
 * ============================================================
 */

import { useCallback } from 'react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router';
import {
  normalizeReturnTarget,
  saveAuthReturnContext,
} from '@/utils/authReturnContext';
import {
  buildAuthRouteUrl,
  isAuthRoutePath,
  type ReturnLocationLike,
} from '@/utils/returnPath';

export type AuthRouteTarget = '/sign-in' | '/sign-up';

export interface AuthRedirectOptions {
  returnTo?: unknown;
  replace?: boolean;
  search?: string;
}

export interface AuthLinkPropsOptions {
  returnTo?: unknown;
  captureReturn?: boolean;
  onClick?: () => void;
}

export function buildAuthLinkState(
  returnTo: unknown,
  existingState?: unknown,
): unknown {
  if (typeof returnTo === 'string') {
    if (isAuthRoutePath(returnTo)) {
      return existingState;
    }
    const normalized = normalizeReturnTarget(returnTo);
    return normalized ? { from: normalized } : existingState;
  }

  if (returnTo && typeof returnTo === 'object') {
    const candidate = returnTo as { pathname?: unknown };
    if (isAuthRoutePath(candidate.pathname)) {
      return existingState;
    }
    return { from: returnTo };
  }

  return existingState;
}

export function redirectToAuth(
  navigate: NavigateFunction,
  target: AuthRouteTarget,
  options?: AuthRedirectOptions & { existingState?: unknown },
): void {
  if (options?.returnTo !== undefined) {
    saveAuthReturnContext(options.returnTo);
  }
  const to = options?.search
    ? `${target}${options.search}`
    : options?.returnTo !== undefined
      ? buildAuthRouteUrl(target, {
          returnTo: options.returnTo as string | ReturnLocationLike | null,
        })
      : target;
  const state = buildAuthLinkState(options?.returnTo, options?.existingState);
  navigate(to, {
    replace: options?.replace,
    ...(state !== undefined ? { state } : {}),
  });
}

export function saveCurrentWindowReturnContext(): boolean {
  if (typeof window === 'undefined' || !window.location) {
    return false;
  }
  return saveAuthReturnContext({
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  });
}

export function useAuthRedirect() {
  const navigate = useNavigate();
  const location = useLocation();

  const captureReturnContext = useCallback(
    (returnTo?: unknown): boolean => {
      return saveAuthReturnContext(returnTo !== undefined ? returnTo : location);
    },
    [location],
  );

  const redirectToSignIn = useCallback(
    (options?: AuthRedirectOptions) => {
      const returnTarget = options?.returnTo !== undefined ? options.returnTo : location;
      redirectToAuth(navigate, '/sign-in', {
        returnTo: returnTarget,
        replace: options?.replace,
        search: options?.search,
        existingState: location.state,
      });
    },
    [navigate, location],
  );

  const redirectToSignUp = useCallback(
    (options?: AuthRedirectOptions) => {
      const returnTarget = options?.returnTo !== undefined ? options.returnTo : location;
      redirectToAuth(navigate, '/sign-up', {
        returnTo: returnTarget,
        replace: options?.replace,
        search: options?.search,
        existingState: location.state,
      });
    },
    [navigate, location],
  );

  const getAuthLinkProps = useCallback(
    (target: AuthRouteTarget, options?: AuthLinkPropsOptions) => {
      const shouldCapture = options?.captureReturn !== false;
      const returnTarget = options?.returnTo !== undefined ? options.returnTo : location;
      const state = shouldCapture
        ? buildAuthLinkState(returnTarget, location.state)
        : location.state;

      return {
        to: target,
        ...(state !== undefined ? { state } : {}),
        onClick: () => {
          if (shouldCapture) {
            saveAuthReturnContext(returnTarget);
          }
          options?.onClick?.();
        },
      };
    },
    [location],
  );

  return {
    captureReturnContext,
    redirectToSignIn,
    redirectToSignUp,
    getAuthLinkProps,
  };
}
