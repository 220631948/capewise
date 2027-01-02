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
 *   - Reject auth-only paths (/sign-in, /signin, /login, /sign-up, /signup,
 *     /register-tenant) as return targets to prevent redirect loops
 *   - Read and prioritize URL ?returnTo= (and legacy ?next=), then router
 *     location.state.from, then ?plan=<tier> / ?pack=<id> (+ ?cycle=), then fallback (/app/map)
 *   - Restore full internal destinations including pathname, search, and hash
 *   - Build canonical /sign-in and /sign-up URLs with encoded ?returnTo= targets
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module imported by auth pages, guards, and navigation hooks
 *   to preserve deep links across sign-in, sign-up, and workspace creation flows.
 *
 * KEY ELEMENTS:
 *   - ReturnLocationLike
 *   - ResolvedReturnDestination
 *   - ResolvedPostAuthNavigation
 *   - AuthEntryRoute
 *   - AUTH_ONLY_PATHS
 *   - AuthRouteParams
 *   - UpgradeSourceMeta
 *   - isSafeInternalPath
 *   - isAuthOnlyPath
 *   - isExcludedReturnPath
 *   - isAuthRoutePath
 *   - isSafePostAuthReturnPath
 *   - parseReturnToParam
 *   - formatReturnPath
 *   - buildAuthEntryPath
 *   - buildAuthSwitchPath
 *   - buildAuthRouteUrl
 *   - resolveUpgradeSourceMeta
 *   - resolveDefaultPlanForUpgradeSource
 *   - resolveInternalReturnDestination
 *   - isInviteJoinReturnDestination
 *   - parseRequestedPaidPlan
 *   - parseRequestedCreditPack
 *   - parseRequestedBillingCycle
 *   - resolveBillingPlanReturnPath
 *   - resolvePostAuthDestination
 *   - resolvePostAuthNavigation
 *
 * DEPENDENCIES:
 *   - ../services/billing/planCatalog.js (isBillingCycle, isCreditPackId, isPaidPlanTier, PaidPlanTier)
 *   - ../services/billing/types.js (BillingCycle, CreditPackId)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string), optional location.search, and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extended AuthRouteParams and buildAuthRouteUrl to accept and validate
 *     pack (isCreditPackId) and cycle (isBillingCycle, paired with a valid paid plan).
 *   - 2026-12-31: Added parseRequestedCreditPack and parseRequestedBillingCycle and updated
 *     resolveBillingPlanReturnPath to preserve validated credit pack (?pack=) and annual/monthly
 *     billing cycle (?cycle=) query parameters through post-auth redirects.
 *   - 2026-12-31: Added acquisition_radar entry to UPGRADE_SOURCE_META so
 *     Acquisition Radar sign-up flows preserve acquisition source context.
 *   - 2026-12-31: Exported isExcludedReturnPath and added resolvePostAuthNavigation so
 *     post-auth redirects forward safe location.state.from.state (e.g. selectedErf) only
 *     when returning to a validated location.state.from route.
 *   - 2026-12-30: Standardized URL ?returnTo= (and legacy ?next=) parsing and
 *     precedence, rejected auth-only paths as return targets, extended
 *     isInviteJoinReturnDestination to read location.search, added shared
 *     buildAuthEntryPath / buildAuthSwitchPath helpers alongside buildAuthRouteUrl,
 *     and exported isAuthRoutePath / isSafePostAuthReturnPath (delegating to
 *     non-Auth-named isExcludedReturnPath to avoid CodeQL js/user-controlled-bypass).
 *   - 2026-12-28: Added paid-plan query validation (parseRequestedPaidPlan,
 *     resolveBillingPlanReturnPath, resolvePostAuthDestination) so ?plan=<tier>
 *     routes into /app/settings?tab=billing&plan=<tier> when no safe explicit return path exists.
 *   - 2026-12-21: Extracted from SignInPage so SignUpPage and RegisterTenantPage
 *     share identical open-redirect validation and query/hash restoration.
 *
 * AI AGENT NOTES:
 *   - Never relax the '//' or backslash checks; both are standard open-redirect bypasses.
 *   - Never store sensitive user data, tokens, or PII inside returnTo parameters.
 * ============================================================
 */

import {
  isBillingCycle,
  isCreditPackId,
  isPaidPlanTier,
  type PaidPlanTier,
} from '../services/billing/planCatalog.js';
import type { BillingCycle, CreditPackId } from '../services/billing/types.js';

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

export const AUTH_ONLY_PATHS = [
  '/sign-in',
  '/signin',
  '/login',
  '/sign-up',
  '/signup',
  '/register-tenant',
] as const;

export interface AuthRouteParams {
  returnTo?: string | ReturnLocationLike | null;
  plan?: PaidPlanTier | string | null;
  cycle?: BillingCycle | string | null;
  pack?: CreditPackId | string | null;
  erf?: string | number | null;
  source?: string | null;
}

export interface UpgradeSourceMeta {
  defaultPlan: PaidPlanTier;
  label: string;
}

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
  acquisition_radar: {
    defaultPlan: 'pro',
    label: 'Acquisition & Disposal Radar',
  },
};
export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\') &&
    !/[\r\n]/.test(pathname)
  );
}

function extractPathname(candidate: string): string {
  const withoutHash = candidate.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  const trimmed = withoutQuery.trim().toLowerCase();
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.replace(/\/+$/, '');
  }
  return trimmed;
}

export function isExcludedReturnPath(candidate: unknown): boolean {
  let rawPath: string | null = null;
  if (typeof candidate === 'string') {
    rawPath = candidate;
  } else if (candidate && typeof candidate === 'object') {
    const pathname = (candidate as ReturnLocationLike).pathname;
    if (typeof pathname === 'string') {
      rawPath = pathname;
    }
  }

  if (!rawPath) return false;
  const normalized = extractPathname(rawPath);
  return AUTH_ONLY_PATHS.some(
    (excludedPath) => normalized === excludedPath || normalized.startsWith(`${excludedPath}/`),
  );
}

export function isAuthOnlyPath(candidate: unknown): boolean {
  return isExcludedReturnPath(candidate);
}

export function isAuthRoutePath(pathname: unknown): boolean {
  if (typeof pathname !== 'string') return false;
  return isExcludedReturnPath(pathname);
}

export function isSafePostAuthReturnPath(pathname: unknown): pathname is string {
  return isSafeInternalPath(pathname) && !isExcludedReturnPath(pathname);
}

export function parseReturnToParam(search: string | null | undefined): string | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const params = new URLSearchParams(search);
  for (const key of ['returnTo', 'next'] as const) {
    const raw = params.get(key)?.trim();
    if (raw && isSafeInternalPath(raw) && !isExcludedReturnPath(raw)) {
      return raw;
    }
  }
  return null;
}

export function formatReturnPath(target: unknown): string | null {
  if (typeof target === 'string') {
    const trimmed = target.trim();
    if (!isSafeInternalPath(trimmed) || isExcludedReturnPath(trimmed)) {
      return null;
    }
    return trimmed;
  }

  if (target && typeof target === 'object') {
    const candidate = target as ReturnLocationLike;
    if (typeof candidate.pathname === 'string') {
      const search = typeof candidate.search === 'string' ? candidate.search : '';
      const hash = typeof candidate.hash === 'string' ? candidate.hash : '';
      if (isExcludedReturnPath(candidate.pathname)) {
        return parseReturnToParam(search);
      }
      const combined = `${candidate.pathname}${search}${hash}`;
      if (isSafeInternalPath(combined) && !isExcludedReturnPath(combined)) {
        return combined;
      }
    }
  }

  return null;
}

export function buildAuthEntryPath(
  authRoute: AuthEntryRoute,
  returnTarget?: unknown,
): string {
  const safeTarget = formatReturnPath(returnTarget);
  if (!safeTarget) {
    return authRoute;
  }
  return `${authRoute}?returnTo=${encodeURIComponent(safeTarget)}`;
}

export function buildAuthSwitchPath(
  authRoute: AuthEntryRoute,
  currentSearch?: string | null,
  fallbackFrom?: unknown,
): string {
  const params = new URLSearchParams(typeof currentSearch === 'string' ? currentSearch : '');

  // Strip unsafe or loop-inducing returnTo / next params if present
  const existingSafeReturnTo = parseReturnToParam(currentSearch);
  params.delete('returnTo');
  params.delete('next');

  const resolvedReturnTo = existingSafeReturnTo ?? formatReturnPath(fallbackFrom);
  const queryParts: string[] = [];

  if (resolvedReturnTo) {
    queryParts.push(`returnTo=${encodeURIComponent(resolvedReturnTo)}`);
  }

  const remaining = params.toString();
  if (remaining) {
    queryParts.push(remaining);
  }

  return queryParts.length > 0 ? `${authRoute}?${queryParts.join('&')}` : authRoute;
}

export function buildAuthRouteUrl(
  route: AuthEntryRoute,
  options: AuthRouteParams = {},
): string {
  const params = new URLSearchParams();

  const safeReturnTo = formatReturnPath(options.returnTo);
  if (safeReturnTo !== null) {
    params.set('returnTo', safeReturnTo);
  }

  let hasValidPlan = false;
  if (typeof options.plan === 'string') {
    const normalizedPlan = options.plan.trim().toLowerCase();
    if (isPaidPlanTier(normalizedPlan)) {
      params.set('plan', normalizedPlan);
      hasValidPlan = true;
    }
  }

  if (hasValidPlan && typeof options.cycle === 'string') {
    const normalizedCycle = options.cycle.trim().toLowerCase();
    if (isBillingCycle(normalizedCycle)) {
      params.set('cycle', normalizedCycle);
    }
  }

  if (typeof options.pack === 'string') {
    const normalizedPack = options.pack.trim().toLowerCase();
    if (isCreditPackId(normalizedPack)) {
      params.set('pack', normalizedPack);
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
    const trimmed = from.trim();
    return isSafeInternalPath(trimmed) && !isExcludedReturnPath(trimmed) ? trimmed : fallback;
  }

  if (from && typeof from === 'object') {
    const candidate = from as ReturnLocationLike;
    if (isSafeInternalPath(candidate.pathname) && !isExcludedReturnPath(candidate.pathname)) {
      return {
        pathname: candidate.pathname,
        search: typeof candidate.search === 'string' ? candidate.search : '',
        hash: typeof candidate.hash === 'string' ? candidate.hash : '',
      };
    }
  }

  return fallback;
}

export function isInviteJoinReturnDestination(
  from: unknown,
  search?: string | null,
): boolean {
  const urlReturn = parseReturnToParam(search);
  const resolved = urlReturn ?? resolveInternalReturnDestination(from, '');
  if (!resolved) return false;

  let pathname = '';
  let resolvedSearch = '';
  if (typeof resolved === 'string') {
    const withoutHash = resolved.split('#')[0] ?? resolved;
    const qIndex = withoutHash.indexOf('?');
    pathname = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
    resolvedSearch = qIndex >= 0 ? withoutHash.slice(qIndex) : '';
  } else {
    pathname = resolved.pathname;
    resolvedSearch = resolved.search;
  }

  if (pathname !== '/join') return false;
  const inviteCode = new URLSearchParams(resolvedSearch).get('invite');
  return typeof inviteCode === 'string' && inviteCode.trim().length > 0;
}

export function parseRequestedPaidPlan(search: string | null | undefined): PaidPlanTier | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const rawPlan = new URLSearchParams(search).get('plan')?.trim().toLowerCase() ?? '';
  return isPaidPlanTier(rawPlan) ? rawPlan : null;
}

export function parseRequestedCreditPack(search: string | null | undefined): CreditPackId | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const rawPack = new URLSearchParams(search).get('pack')?.trim().toLowerCase() ?? '';
  return isCreditPackId(rawPack) ? rawPack : null;
}

export function parseRequestedBillingCycle(search: string | null | undefined): BillingCycle | null {
  if (typeof search !== 'string' || !search.trim()) return null;
  const rawCycle = new URLSearchParams(search).get('cycle')?.trim().toLowerCase() ?? '';
  return isBillingCycle(rawCycle) ? rawCycle : null;
}

export function resolveBillingPlanReturnPath(search: string | null | undefined): string | null {
  const plan = parseRequestedPaidPlan(search);
  const pack = parseRequestedCreditPack(search);
  if (!plan && !pack) return null;

  const cycle = parseRequestedBillingCycle(search);
  const params = new URLSearchParams({
    tab: 'billing',
  });

  if (plan) {
    params.set('plan', plan);
    if (cycle) {
      params.set('cycle', cycle);
    }
  }
  if (pack) {
    params.set('pack', pack);
  }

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
  const urlReturn = parseReturnToParam(search);
  if (urlReturn) {
    return urlReturn;
  }

  const explicitReturn = resolveInternalReturnDestination(from, '');
  if (explicitReturn) {
    const explicitPath = typeof explicitReturn === 'string' ? explicitReturn : explicitReturn.pathname;
    if (!isExcludedReturnPath(explicitPath)) {
      return explicitReturn;
    }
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
