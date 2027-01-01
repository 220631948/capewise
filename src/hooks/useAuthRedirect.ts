/**
 * ============================================================
 * FILE: src/hooks/useAuthRedirect.ts
 * PURPOSE:
 *   Shared React hook and imperative helpers that capture the active
 *   return destination (pathname, search, hash, and allowlisted routeState)
 *   into sessionStorage, URL ?returnTo=, and router state before navigating
 *   or linking to canonical /sign-in or /sign-up routes.
 *
 * RESPONSIBILITIES:
 *   - Build /sign-in?returnTo=... and /sign-up?returnTo=... paths via buildAuthEntryPath
 *   - Persist full return context (including allowlisted routeState) in sessionStorage
 *   - Provide Link-compatible { to, state, onClick } props via getAuthLinkProps()
 *   - Provide imperative redirectToAuth / redirectToSignIn / redirectToSignUp helpers
 *   - Provide top-level redirectToAuth() for non-hook listeners (e.g. useCommercialCheckoutRouting)
 *   - Provide saveCurrentWindowReturnContext() for non-router fallback paths
 *   - Never encode auth-only routes (/sign-in, /sign-up, /register-tenant) as return targets
 *
 * ARCHITECTURE ROLE:
 *   Single auth-redirect entry point shared across TenantAuthGuard,
 *   PermitRightsMatrixView, ParcelPlanningTab, SecondDwellingScreenerPanel,
 *   OmniSearchPalette, ApiErrorBanner, useCommercialCheckoutRouting, and
 *   PublicLayout.
 *
 * KEY ELEMENTS:
 *   - AuthRouteTarget ('/sign-in' | '/sign-up')
 *   - AuthRedirectOptions, AuthLinkPropsOptions, AuthLinkProps
 *   - useAuthRedirect
 *   - redirectToAuth
 *   - saveCurrentWindowReturnContext
 *   - buildAuthLinkState
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - react-router (useLocation, useNavigate, type NavigateFunction)
 *   - @/utils/authReturnContext (saveAuthReturnContext, normalizeReturnTarget)
 *   - @/utils/returnPath (AuthEntryRoute, ReturnLocationLike, buildAuthEntryPath, formatReturnPath, isAuthOnlyPath, isAuthRoutePath)
 *
 * DATA FLOW:
 *   Input: Current React Router location or explicit return target
 *   Output: Persisted sessionStorage snapshot + canonical /sign-in or /sign-up URL with ?returnTo= and state.from
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Unified URL ?returnTo= standardization with sessionStorage
 *     return-context capture across hook and imperative auth redirect helpers.
 *   - 2026-12-30: Created shared auth-redirect hook and helpers.
 *
 * AI AGENT NOTES:
 *   - Never navigate to legacy aliases (/signin, /login, /signup); always
 *     target canonical /sign-in or /sign-up.
 *   - Always delegate path validation and encoding to src/utils/returnPath.ts.
 * ============================================================
 */

import { useCallback } from 'react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router';
import {
  normalizeReturnTarget,
  saveAuthReturnContext,
} from '@/utils/authReturnContext';
import {
  buildAuthEntryPath,
  formatReturnPath,
  isAuthOnlyPath,
  isAuthRoutePath,
  type AuthEntryRoute,
  type ReturnLocationLike,
} from '@/utils/returnPath';

export type AuthRouteTarget = AuthEntryRoute;

export interface AuthRedirectOptions {
  returnTo?: ReturnLocationLike | string | null | unknown;
  target?: ReturnLocationLike | string | null;
  replace?: boolean;
  search?: string;
}

export interface AuthLinkPropsOptions {
  returnTo?: unknown;
  captureReturn?: boolean;
  onClick?: () => void;
}

export interface AuthLinkProps {
  to: string;
  state?: unknown;
  onClick?: () => void;
}

function isAuthLinkPropsOptions(value: unknown): value is AuthLinkPropsOptions {
  if (!value || typeof value !== 'object' || 'pathname' in value) {
    return false;
  }
  return 'returnTo' in value || 'captureReturn' in value || 'onClick' in value;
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
  const effectiveReturnTo =
    options?.returnTo !== undefined ? options.returnTo : options?.target;

  if (effectiveReturnTo !== undefined) {
    saveAuthReturnContext(effectiveReturnTo);
  }

  const to = options?.search
    ? `${target}${options.search}`
    : effectiveReturnTo !== undefined
      ? buildAuthEntryPath(target, effectiveReturnTo)
      : target;
  const state = buildAuthLinkState(effectiveReturnTo, options?.existingState);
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

  const resolveEffectiveTarget = useCallback(
    (overrideTarget?: unknown): unknown => {
      if (overrideTarget !== undefined) {
        return overrideTarget;
      }
      if (isAuthOnlyPath(location.pathname)) {
        const fromSearch = formatReturnPath(location);
        if (fromSearch) return fromSearch;
        const stateFrom = (location.state as { from?: unknown } | null)?.from;
        return formatReturnPath(stateFrom) ? stateFrom : null;
      }
      return location;
    },
    [location],
  );

  const captureReturnContext = useCallback(
    (returnTo?: unknown): boolean => {
      const effectiveTarget = resolveEffectiveTarget(returnTo);
      return saveAuthReturnContext(effectiveTarget);
    },
    [resolveEffectiveTarget],
  );

  const getAuthPath = useCallback(
    (authRoute: AuthEntryRoute, overrideTarget?: ReturnLocationLike | string | null): string => {
      const effectiveTarget = resolveEffectiveTarget(overrideTarget);
      return buildAuthEntryPath(authRoute, effectiveTarget);
    },
    [resolveEffectiveTarget],
  );

  const getAuthLinkProps = useCallback(
    (
      authRoute: AuthEntryRoute,
      optionsOrTarget?: AuthLinkPropsOptions | ReturnLocationLike | string | null,
    ): AuthLinkProps => {
      const opts = isAuthLinkPropsOptions(optionsOrTarget) ? optionsOrTarget : undefined;
      const overrideTarget = opts ? opts.returnTo : optionsOrTarget;
      const shouldCapture = opts?.captureReturn !== false;
      const effectiveTarget = resolveEffectiveTarget(overrideTarget);
      const to = shouldCapture
        ? buildAuthEntryPath(authRoute, effectiveTarget)
        : authRoute;
      const safeTarget = shouldCapture ? formatReturnPath(effectiveTarget) : null;
      const state = safeTarget
        ? { from: effectiveTarget }
        : !shouldCapture
          ? location.state
          : undefined;

      return {
        to,
        ...(state !== undefined ? { state } : {}),
        onClick: () => {
          if (shouldCapture && effectiveTarget) {
            saveAuthReturnContext(effectiveTarget);
          }
          opts?.onClick?.();
        },
      };
    },
    [resolveEffectiveTarget, location.state],
  );

  const redirectToAuthRoute = useCallback(
    (authRoute: AuthEntryRoute, options?: AuthRedirectOptions) => {
      const explicitTarget =
        options?.returnTo !== undefined ? options.returnTo : options?.target;
      const effectiveTarget = resolveEffectiveTarget(explicitTarget);
      if (effectiveTarget) {
        saveAuthReturnContext(effectiveTarget);
      }
      const to = options?.search
        ? `${authRoute}${options.search}`
        : buildAuthEntryPath(authRoute, effectiveTarget);
      const safeTarget = formatReturnPath(effectiveTarget);
      const state = safeTarget ? { from: effectiveTarget } : undefined;
      navigate(to, {
        replace: options?.replace,
        ...(state !== undefined ? { state } : {}),
      });
    },
    [resolveEffectiveTarget, navigate],
  );

  const redirectToSignIn = useCallback(
    (options?: AuthRedirectOptions) => {
      redirectToAuthRoute('/sign-in', options);
    },
    [redirectToAuthRoute],
  );

  const redirectToSignUp = useCallback(
    (options?: AuthRedirectOptions) => {
      redirectToAuthRoute('/sign-up', options);
    },
    [redirectToAuthRoute],
  );

  return {
    captureReturnContext,
    getAuthPath,
    getAuthLinkProps,
    redirectToAuth: redirectToAuthRoute,
    redirectToSignIn,
    redirectToSignUp,
  };
}
