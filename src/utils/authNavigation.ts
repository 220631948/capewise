/**
 * ============================================================
 * FILE: src/utils/authNavigation.ts
 * PURPOSE:
 *   Shared auth-navigation helper that records validated buyer intent in
 *   sessionStorage before routing guests or expired sessions to /sign-in
 *   or /sign-up.
 *
 * RESPONSIBILITIES:
 *   - Build safe internal return paths from router or window locations
 *   - Prevent auth redirect loops by excluding /sign-in, /sign-up, and aliases
 *   - Validate every stored path via isSafeInternalPath before writing intent
 *   - Provide helpers for SPA navigation (useNavigate), Link onClick handlers,
 *     and hard redirects (window.location.href)
 *
 * ARCHITECTURE ROLE:
 *   Shared navigation utility used by PricingSection, useCommercialCheckoutRouting,
 *   PermitRightsMatrixView, ParcelPlanningTab, OmniSearchPalette, and ApiErrorBanner.
 *
 * KEY ELEMENTS:
 *   - AuthTargetRoute
 *   - buildCurrentReturnPath
 *   - recordBuyerIntentForAuth
 *   - navigateToAuthWithIntent
 *   - redirectToAuthWithIntent
 *
 * DEPENDENCIES:
 *   - react-router (NavigateFunction)
 *   - @/utils/returnPath (isSafeInternalPath)
 *   - @/utils/buyerIntent (saveBuyerIntent, BuyerIntentInput, BuyerIntentOptions)
 *
 * DATA FLOW:
 *   Input: NavigateFunction / target route / BuyerIntentInput
 *   Output: Persisted sessionStorage buyer intent + clean navigation to /sign-in or /sign-up
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created shared auth-navigation helper to keep auth URLs clean
 *     while preserving buyer plan and parcel context.
 *   - 2026-12-28: Run return-path safety and auth-route checks unconditionally
 *     in recordBuyerIntentForAuth to resolve CodeQL js/user-controlled-bypass.
 * ============================================================
 */

import type { NavigateFunction } from 'react-router';
import { isSafeInternalPath } from '@/utils/returnPath';
import {
  saveBuyerIntent,
  type BuyerIntentInput,
  type BuyerIntentOptions,
  type BuyerIntentRecord,
} from '@/utils/buyerIntent';

export type AuthTargetRoute = '/sign-in' | '/sign-up';

const AUTH_ROUTE_PATHNAMES = new Set([
  '/sign-in',
  '/sign-up',
  '/signin',
  '/login',
  '/signup',
]);

export interface LocationPartsLike {
  pathname?: string | null;
  search?: string | null;
  hash?: string | null;
}

export function isAuthRoutePath(pathname: unknown): boolean {
  if (typeof pathname !== 'string') return false;
  const base = pathname.split(/[?#]/, 1)[0].toLowerCase();
  return AUTH_ROUTE_PATHNAMES.has(base);
}

/**
 * Builds a validated internal path (`pathname + search + hash`) from a router
 * location or window.location. Returns null if unsafe or if already on an auth route.
 */
export function buildCurrentReturnPath(locationLike?: LocationPartsLike | null): string | null {
  const loc =
    locationLike ??
    (typeof window !== 'undefined' && window.location
      ? {
          pathname: window.location.pathname,
          search: window.location.search,
          hash: window.location.hash,
        }
      : null);

  if (!loc || typeof loc.pathname !== 'string') return null;

  const pathname = loc.pathname;
  if (!isSafeInternalPath(pathname) || isAuthRoutePath(pathname)) {
    return null;
  }

  const search = typeof loc.search === 'string' ? loc.search : '';
  const hash = typeof loc.hash === 'string' ? loc.hash : '';
  const fullPath = `${pathname}${search}${hash}`;
  return isSafeInternalPath(fullPath) ? fullPath : null;
}

function extractParcelParamsFromPath(path: string | null): { erf: string | null; suburb: string | null } {
  if (!path) return { erf: null, suburb: null };
  const withoutHash = path.split('#', 1)[0];
  const queryIdx = withoutHash.indexOf('?');
  if (queryIdx < 0) return { erf: null, suburb: null };
  const params = new URLSearchParams(withoutHash.slice(queryIdx + 1));
  const erf = params.get('erf') || params.get('erfNumber');
  const suburb = params.get('suburb');
  return {
    erf: erf && erf.trim() ? erf.trim() : null,
    suburb: suburb && suburb.trim() ? suburb.trim() : null,
  };
}

/**
 * Records validated buyer intent in sessionStorage (for `<Link onClick>` triggers
 * where React Router handles navigation).
 */
export function recordBuyerIntentForAuth(
  intent: BuyerIntentInput,
  options?: BuyerIntentOptions,
): BuyerIntentRecord | null {
  const rawReturnPath =
    intent.returnPath !== undefined && intent.returnPath !== null
      ? intent.returnPath
      : buildCurrentReturnPath();
  const isSafe = isSafeInternalPath(rawReturnPath);
  const isAuth = isAuthRoutePath(rawReturnPath);
  const candidateReturnPath = isSafe && !isAuth ? rawReturnPath : null;

  const inferred = extractParcelParamsFromPath(candidateReturnPath);

  const normalizedInput: BuyerIntentInput = {};
  if (candidateReturnPath) normalizedInput.returnPath = candidateReturnPath;
  if (intent.plan) normalizedInput.plan = intent.plan;
  if (intent.erf || inferred.erf) normalizedInput.erf = intent.erf || inferred.erf;
  if (intent.suburb || inferred.suburb) normalizedInput.suburb = intent.suburb || inferred.suburb;
  if (intent.source) normalizedInput.source = intent.source;

  return saveBuyerIntent(normalizedInput, options);
}

/**
 * Saves validated buyer intent to sessionStorage and navigates via React Router
 * to a clean `/sign-in` or `/sign-up` URL.
 */
export function navigateToAuthWithIntent(
  navigate: NavigateFunction,
  target: AuthTargetRoute,
  intent: BuyerIntentInput = {},
  options?: BuyerIntentOptions & { replace?: boolean },
): BuyerIntentRecord | null {
  const saved = recordBuyerIntentForAuth(intent, options);
  navigate(target, options?.replace ? { replace: true } : undefined);
  return saved;
}

/**
 * Saves validated buyer intent to sessionStorage (capturing the current browser
 * route if `returnPath` is not provided) before performing a hard browser redirect
 * to `/sign-in` or `/sign-up`.
 */
export function redirectToAuthWithIntent(
  target: AuthTargetRoute,
  intent: BuyerIntentInput = {},
  options?: BuyerIntentOptions & {
    locationLike?: LocationPartsLike | null;
    redirect?: (url: string) => void;
  },
): BuyerIntentRecord | null {
  const returnPath =
    intent.returnPath !== undefined && intent.returnPath !== null
      ? intent.returnPath
      : buildCurrentReturnPath(options?.locationLike);

  const nextIntent: BuyerIntentInput = { ...intent };
  if (returnPath) {
    nextIntent.returnPath = returnPath;
  }

  const saved = recordBuyerIntentForAuth(nextIntent, options);

  if (options?.redirect) {
    options.redirect(target);
  } else if (typeof window !== 'undefined' && window.location) {
    window.location.href = target;
  }

  return saved;
}
