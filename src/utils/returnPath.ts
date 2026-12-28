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
 *   - resolveInternalReturnDestination
 *   - resolveSelectedPaidPlan
 *   - buildBillingPlanReturnPath
 *   - resolveAuthReturnDestination
 *   - buildAuthSwitchPath
 *
 * DEPENDENCIES:
 *   - @/services/billing/planCatalog (isPaidPlanTier, PaidPlanTier)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string), location.search, and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added validated ?plan=<tier> extraction and auth return-path resolution
 *     so paid plan CTAs land on /app/settings?tab=billing&plan=<tier> while preserving
 *     location.state.from precedence and strict open-redirect checks.
 *   - 2026-12-21: Extracted from SignInPage so SignUpPage and RegisterTenantPage
 *     share identical open-redirect validation and query/hash restoration.
 *
 * AI AGENT NOTES:
 *   - Never relax the '//' or backslash checks; both are standard open-redirect bypasses.
 * ============================================================
 */

import { isPaidPlanTier, type PaidPlanTier } from '@/services/billing/planCatalog';

export interface ReturnLocationLike {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
}

export type ResolvedReturnDestination =
  | string
  | {
      pathname: string;
      search: string;
      hash: string;
    };

export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\')
  );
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

export function resolveSelectedPaidPlan(search: string | null | undefined): PaidPlanTier | null {
  if (typeof search !== 'string' || search.length === 0) return null;
  const rawPlan = new URLSearchParams(search).get('plan');
  if (typeof rawPlan !== 'string') return null;
  const normalized = rawPlan.trim().toLowerCase();
  return isPaidPlanTier(normalized) ? normalized : null;
}

export function buildBillingPlanReturnPath(plan: PaidPlanTier): string {
  return `/app/settings?tab=billing&plan=${plan}`;
}

export function resolveAuthReturnDestination(
  from: unknown,
  search: string | null | undefined,
  fallback = '/app/map',
): ResolvedReturnDestination {
  const fromDestination = resolveInternalReturnDestination(from, '');
  if (fromDestination) {
    return fromDestination;
  }

  const selectedPlan = resolveSelectedPaidPlan(search);
  if (selectedPlan) {
    return buildBillingPlanReturnPath(selectedPlan);
  }

  return fallback;
}

export function buildAuthSwitchPath(
  pathname: '/sign-in' | '/sign-up',
  search: string | null | undefined,
): string {
  const selectedPlan = resolveSelectedPaidPlan(search);
  return selectedPlan ? `${pathname}?plan=${selectedPlan}` : pathname;
}
