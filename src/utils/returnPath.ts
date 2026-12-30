/**
 * ============================================================
 * FILE: src/utils/returnPath.ts
 * PURPOSE:
 *   Safe internal return-path validation and resolution helper shared
 *   across authentication and workspace-setup pages (SignInPage,
 *   SignUpPage, RegisterTenantPage).
 *
 * RESPONSIBILITIES:
 *   - Validate candidate return paths as internal paths starting with a
 *     single '/' and containing no '//' or backslashes (preventing open redirects)
 *   - Restore full internal destinations including pathname, search, and hash
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module imported by auth pages to preserve deep links
 *   across sign-in, sign-up, and workspace creation flows.
 *
 * KEY ELEMENTS:
 *   - ReturnLocationLike
 *   - ResolvedReturnDestination
 *   - isSafeInternalPath
 *   - isAuthRoutePath
 *   - isSafePostAuthReturnPath
 *   - resolveInternalReturnDestination
 *   - parseRequestedPaidPlan
 *   - resolveBillingPlanReturnPath
 *   - resolvePostAuthDestination
 *
 * DEPENDENCIES:
 *   - ../services/billing/planCatalog.js (isPaidPlanTier, PaidPlanTier)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string), optional location.search, and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added isAuthRoutePath and isSafePostAuthReturnPath so auth and
 *     onboarding routes (/sign-in, /signin, /login, /sign-up, /signup, /register-tenant)
 *     are rejected as post-auth return destinations without breaking open-redirect checks.
 *   - 2026-12-28: Added paid-plan query validation (parseRequestedPaidPlan,
 *     resolveBillingPlanReturnPath, resolvePostAuthDestination) so ?plan=<tier>
 *     routes into /app/settings?tab=billing&plan=<tier> when no safe explicit return path exists.
 *   - 2026-12-21: Extracted from SignInPage so SignUpPage and RegisterTenantPage
 *     share identical open-redirect validation and query/hash restoration.
 *
 * AI AGENT NOTES:
 *   - Never relax the '//' or backslash checks; both are standard open-redirect bypasses.
 * ============================================================
 */

import { isPaidPlanTier, type PaidPlanTier } from '../services/billing/planCatalog.js';

export interface ReturnLocationLike {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
  state?: unknown;
}

export type ResolvedReturnDestination =
  | string
  | {
      pathname: string;
      search: string;
      hash: string;
    };

const AUTH_ROUTE_PATHS = new Set<string>([
  '/sign-in',
  '/signin',
  '/login',
  '/sign-up',
  '/signup',
  '/register-tenant',
]);

export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\')
  );
}

function extractPathname(rawPath: string): string {
  const queryIndex = rawPath.indexOf('?');
  const hashIndex = rawPath.indexOf('#');
  let end = rawPath.length;
  if (queryIndex >= 0 && queryIndex < end) end = queryIndex;
  if (hashIndex >= 0 && hashIndex < end) end = hashIndex;
  return rawPath.slice(0, end);
}

export function isAuthRoutePath(pathname: unknown): boolean {
  if (typeof pathname !== 'string') return false;
  const pathOnly = extractPathname(pathname).trim().toLowerCase().replace(/\/+$/, '') || '/';
  return AUTH_ROUTE_PATHS.has(pathOnly);
}

export function isSafePostAuthReturnPath(pathname: unknown): pathname is string {
  return isSafeInternalPath(pathname) && !isAuthRoutePath(pathname);
}

export function resolveInternalReturnDestination(
  from: unknown,
  fallback = '/app/map',
): ResolvedReturnDestination {
  if (typeof from === 'string') {
    return isSafeInternalPath(from) ? from : fallback;
  }

  if (from && typeof from === 'object') {
    const candidate = from as ReturnLocationLike;
    if (isSafeInternalPath(candidate.pathname)) {
      return {
        pathname: candidate.pathname,
        search: typeof candidate.search === 'string' ? candidate.search : '',
        hash: typeof candidate.hash === 'string' ? candidate.hash : '',
      };
    }
  }

  return fallback;
}

export function isInviteJoinReturnDestination(from: unknown): boolean {
  const resolved = resolveInternalReturnDestination(from, '');
  if (!resolved) return false;

  let pathname = '';
  let search = '';
  if (typeof resolved === 'string') {
    const qIndex = resolved.indexOf('?');
    pathname = qIndex >= 0 ? resolved.slice(0, qIndex) : resolved;
    search = qIndex >= 0 ? resolved.slice(qIndex) : '';
  } else {
    pathname = resolved.pathname;
    search = resolved.search;
  }

  if (pathname !== '/join') return false;
  const inviteCode = new URLSearchParams(search).get('invite');
  return typeof inviteCode === 'string' && inviteCode.trim().length > 0;
}

export function parseRequestedPaidPlan(search: string | null | undefined): PaidPlanTier | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const rawPlan = new URLSearchParams(search).get('plan')?.trim().toLowerCase() ?? '';
  return isPaidPlanTier(rawPlan) ? rawPlan : null;
}

export function resolveBillingPlanReturnPath(search: string | null | undefined): string | null {
  const plan = parseRequestedPaidPlan(search);
  return plan ? `/app/settings?tab=billing&plan=${encodeURIComponent(plan)}` : null;
}

export function resolvePostAuthDestination(
  from: unknown,
  search?: string | null,
  fallback = '/app/map',
): ResolvedReturnDestination {
  const explicitReturn = resolveInternalReturnDestination(from, '');
  if (explicitReturn) {
    const explicitPath = typeof explicitReturn === 'string' ? explicitReturn : explicitReturn.pathname;
    if (!isAuthRoutePath(explicitPath)) {
      return explicitReturn;
    }
  }

  const planReturn = resolveBillingPlanReturnPath(search);
  if (planReturn) {
    return planReturn;
  }

  return fallback;
}
