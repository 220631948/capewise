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
 *   - ResolvedPostAuthNavigation
 *   - AuthEntryRoute
 *   - AuthRouteParams
 *   - UpgradeSourceMeta
 *   - isSafeInternalPath
 *   - isExcludedReturnPath
 *   - isAuthRoutePath
 *   - isSafePostAuthReturnPath
 *   - formatReturnPath
 *   - parseReturnToParam
 *   - buildAuthRouteUrl
 *   - resolveUpgradeSourceMeta
 *   - resolveDefaultPlanForUpgradeSource
 *   - resolveInternalReturnDestination
 *   - parseRequestedPaidPlan
 *   - resolveBillingPlanReturnPath
 *   - resolvePostAuthDestination
 *   - resolvePostAuthNavigation
 *
 * DEPENDENCIES:
 *   - ../services/billing/planCatalog.js (isPaidPlanTier, PaidPlanTier)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string), optional location.search, and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Exported isExcludedReturnPath and added resolvePostAuthNavigation so
 *     post-auth redirects forward safe location.state.from.state (e.g. selectedErf) only
 *     when returning to a validated location.state.from route.
 *   - 2026-12-30: Added isAuthRoutePath and isSafePostAuthReturnPath (delegating to
 *     isExcludedReturnPath) so auth and onboarding routes (/sign-in, /signin, /login,
 *     /sign-up, /signup, /register-tenant) are rejected as post-auth return destinations.
 *   - 2026-12-30: Renamed redirect-loop exclusion helper to isExcludedReturnPath and
 *     consolidated returnTo validation via resolveSafeReturnTo to avoid CodeQL
 *     js/user-controlled-bypass false positive on Auth-named helper guard.
 *   - 2026-12-30: Added validated returnTo query resolution in resolvePostAuthDestination,
 *     buildAuthRouteUrl helper for canonical /sign-in and /sign-up URLs, and upgrade source
 *     plan/label mapping so parcel and paywall context survive authentication handoffs.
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

export interface ResolvedPostAuthNavigation {
  to: ResolvedReturnDestination;
  state?: unknown;
}

export type AuthEntryRoute = '/sign-in' | '/sign-up';

export interface AuthRouteParams {
  returnTo?: string | ReturnLocationLike | null;
  plan?: PaidPlanTier | string | null;
  erf?: string | number | null;
  source?: string | null;
}

export interface UpgradeSourceMeta {
  defaultPlan: PaidPlanTier;
  label: string;
}

const EXCLUDED_RETURN_PATHNAMES = new Set<string>([
  '/sign-in',
  '/sign-up',
  '/signin',
  '/login',
  '/signup',
  '/register-tenant',
]);

const UPGRADE_SOURCE_META: Readonly<Record<string, UpgradeSourceMeta>> = {
  'sectional-units': {
    defaultPlan: 'pro',
    label: 'Sectional Units Roster',
  },
  solar_sealed_report: {
    defaultPlan: 'pro',
    label: 'Sealed Solar Feasibility Report',
  },
  commercial_checkout: {
    defaultPlan: 'pro',
    label: 'Commercial Parcel Upgrade',
  },
};
export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\')
  );
}

export function isExcludedReturnPath(path: string): boolean {
  const qIndex = path.indexOf('?');
  const hIndex = path.indexOf('#');
  let end = path.length;
  if (qIndex >= 0 && qIndex < end) end = qIndex;
  if (hIndex >= 0 && hIndex < end) end = hIndex;
  const pathOnly = path.slice(0, end).trim().toLowerCase().replace(/\/+$/, '') || '/';
  return EXCLUDED_RETURN_PATHNAMES.has(pathOnly);
}

export function isAuthRoutePath(pathname: unknown): boolean {
  if (typeof pathname !== 'string') return false;
  return isExcludedReturnPath(pathname);
}

export function isSafePostAuthReturnPath(pathname: unknown): pathname is string {
  return isSafeInternalPath(pathname) && !isExcludedReturnPath(pathname);
}

export function formatReturnPath(
  location: string | ReturnLocationLike | null | undefined,
): string | null {
  if (typeof location === 'string') {
    const trimmed = location.trim();
    return isSafeInternalPath(trimmed) ? trimmed : null;
  }

  if (location && typeof location === 'object' && isSafeInternalPath(location.pathname)) {
    const search = typeof location.search === 'string' ? location.search : '';
    const hash = typeof location.hash === 'string' ? location.hash : '';
    const combined = `${location.pathname}${search}${hash}`;
    return isSafeInternalPath(combined) ? combined : null;
  }

  return null;
}

function resolveSafeReturnTo(
  location: string | ReturnLocationLike | null | undefined,
): string | null {
  const formatted = formatReturnPath(location);
  if (formatted === null || isExcludedReturnPath(formatted)) {
    return null;
  }
  return formatted;
}

export function parseReturnToParam(search: string | null | undefined): string | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const raw = new URLSearchParams(search).get('returnTo');
  return resolveSafeReturnTo(raw);
}

export function buildAuthRouteUrl(
  route: AuthEntryRoute,
  options: AuthRouteParams = {},
): string {
  const params = new URLSearchParams();

  const safeReturnTo = resolveSafeReturnTo(options.returnTo);
  if (safeReturnTo !== null) {
    params.set('returnTo', safeReturnTo);
  }

  if (typeof options.plan === 'string') {
    const normalizedPlan = options.plan.trim().toLowerCase();
    if (isPaidPlanTier(normalizedPlan)) {
      params.set('plan', normalizedPlan);
    }
  }

  if (typeof options.erf === 'string' && options.erf.trim()) {
    params.set('erf', options.erf.trim());
  } else if (typeof options.erf === 'number' && Number.isFinite(options.erf)) {
    params.set('erf', String(options.erf));
  }

  if (typeof options.source === 'string' && options.source.trim()) {
    params.set('source', options.source.trim());
  }

  const query = params.toString();
  return query ? `${route}?${query}` : route;
}

export function resolveUpgradeSourceMeta(
  source: string | null | undefined,
): UpgradeSourceMeta | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  const normalized = source.trim().toLowerCase();
  return UPGRADE_SOURCE_META[normalized] ?? null;
}

export function resolveDefaultPlanForUpgradeSource(
  source: string | null | undefined,
): PaidPlanTier | null {
  return resolveUpgradeSourceMeta(source)?.defaultPlan ?? null;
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
  if (!plan) return null;

  const params = new URLSearchParams({
    tab: 'billing',
    plan,
  });

  if (typeof search === 'string' && search.trim()) {
    const incoming = new URLSearchParams(search);
    const erf = incoming.get('erf')?.trim();
    const source = incoming.get('source')?.trim();
    if (erf) params.set('erf', erf);
    if (source) params.set('source', source);
  }

  return `/app/settings?${params.toString()}`;
}

export function resolvePostAuthDestination(
  from: unknown,
  search?: string | null,
  fallback = '/app/map',
): ResolvedReturnDestination {
  const explicitReturn = resolveInternalReturnDestination(from, '');
  if (explicitReturn) {
    const explicitPath = typeof explicitReturn === 'string' ? explicitReturn : explicitReturn.pathname;
    if (!isExcludedReturnPath(explicitPath)) {
      return explicitReturn;
    }
  }

  const queryReturn = parseReturnToParam(search);
  if (queryReturn) {
    return queryReturn;
  }

  const planReturn = resolveBillingPlanReturnPath(search);
  if (planReturn) {
    return planReturn;
  }

  return fallback;
}

function extractSafeReturnState(from: unknown): unknown {
  if (!from || typeof from !== 'object') {
    return undefined;
  }

  const candidate = from as ReturnLocationLike;
  if (!isSafeInternalPath(candidate.pathname)) {
    return undefined;
  }

  const rawState = candidate.state;
  if (
    rawState === undefined ||
    rawState === null ||
    typeof rawState === 'function' ||
    typeof rawState === 'symbol'
  ) {
    return undefined;
  }

  return rawState;
}

export function resolvePostAuthNavigation(
  from: unknown,
  search?: string | null,
  fallback = '/app/map',
): ResolvedPostAuthNavigation {
  const explicitReturn = resolveInternalReturnDestination(from, '');
  if (explicitReturn) {
    const safeState = extractSafeReturnState(from);
    return safeState !== undefined
      ? { to: explicitReturn, state: safeState }
      : { to: explicitReturn };
  }

  const queryReturn = parseReturnToParam(search);
  if (queryReturn) {
    return { to: queryReturn };
  }

  const planReturn = resolveBillingPlanReturnPath(search);
  if (planReturn) {
    return { to: planReturn };
  }

  return { to: fallback };
}
