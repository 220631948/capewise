/**
 * ============================================================
 * FILE: src/hooks/useAuthRedirect.ts
 * PURPOSE:
 *   Shared React Router hook for navigating or linking to canonical
 *   /sign-in and /sign-up routes while preserving the active location
 *   (or an explicit return target) in both ?returnTo= and router state.
 *
 * RESPONSIBILITIES:
 *   - Build /sign-in?returnTo=... and /sign-up?returnTo=... paths via buildAuthEntryPath
 *   - Provide Link-compatible { to, state } props that survive reloads and SPA transitions
 *   - Provide imperative redirectToAuth / redirectToSignIn / redirectToSignUp helpers
 *   - Never encode auth-only routes (/sign-in, /sign-up, /register-tenant) as return targets
 *
 * ARCHITECTURE ROLE:
 *   Shared navigation hook used across planning panels, search palettes,
 *   public layouts, and error banners so every auth CTA preserves workflow context.
 *
 * KEY ELEMENTS:
 *   - AuthRedirectOptions
 *   - AuthLinkProps
 *   - useAuthRedirect
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - react-router (useLocation, useNavigate)
 *   - @/utils/returnPath (AuthEntryRoute, ReturnLocationLike, buildAuthEntryPath, formatReturnPath, isAuthOnlyPath)
 *
 * DATA FLOW:
 *   Input: Current React Router location (or explicit return target)
 *   Output: Canonical /sign-in or /sign-up URL with ?returnTo= and state.from
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared auth redirect hook for standardized URL returnTo handoff.
 *
 * AI AGENT NOTES:
 *   - Always delegate path validation and encoding to src/utils/returnPath.ts.
 * ============================================================
 */

import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  buildAuthEntryPath,
  formatReturnPath,
  isAuthOnlyPath,
  type AuthEntryRoute,
  type ReturnLocationLike,
} from '@/utils/returnPath';

export interface AuthRedirectOptions {
  target?: ReturnLocationLike | string | null;
  replace?: boolean;
}

export interface AuthLinkProps {
  to: string;
  state?: { from: unknown };
}

export function useAuthRedirect() {
  const location = useLocation();
  const navigate = useNavigate();

  const resolveEffectiveTarget = useCallback(
    (overrideTarget?: ReturnLocationLike | string | null): unknown => {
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

  const getAuthPath = useCallback(
    (authRoute: AuthEntryRoute, overrideTarget?: ReturnLocationLike | string | null): string => {
      const effectiveTarget = resolveEffectiveTarget(overrideTarget);
      return buildAuthEntryPath(authRoute, effectiveTarget);
    },
    [resolveEffectiveTarget],
  );

  const getAuthLinkProps = useCallback(
    (authRoute: AuthEntryRoute, overrideTarget?: ReturnLocationLike | string | null): AuthLinkProps => {
      const effectiveTarget = resolveEffectiveTarget(overrideTarget);
      const to = buildAuthEntryPath(authRoute, effectiveTarget);
      const safeTarget = formatReturnPath(effectiveTarget);
      if (!safeTarget) {
        return { to };
      }
      return {
        to,
        state: { from: effectiveTarget },
      };
    },
    [resolveEffectiveTarget],
  );

  const redirectToAuth = useCallback(
    (authRoute: AuthEntryRoute, options?: AuthRedirectOptions) => {
      const { to, state } = getAuthLinkProps(authRoute, options?.target);
      navigate(to, {
        state,
        replace: options?.replace,
      });
    },
    [getAuthLinkProps, navigate],
  );

  const redirectToSignIn = useCallback(
    (options?: AuthRedirectOptions) => {
      redirectToAuth('/sign-in', options);
    },
    [redirectToAuth],
  );

  const redirectToSignUp = useCallback(
    (options?: AuthRedirectOptions) => {
      redirectToAuth('/sign-up', options);
    },
    [redirectToAuth],
  );

  return {
    getAuthPath,
    getAuthLinkProps,
    redirectToAuth,
    redirectToSignIn,
    redirectToSignUp,
  };
}
