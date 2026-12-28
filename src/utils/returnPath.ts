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
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string) and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extended resolveInternalReturnDestination and
 *     isInviteJoinReturnDestination with validated ?returnTo= query fallback
 *     and added buildSignInReturnUrl for route-safe sign-in redirects.
 *   - 2026-12-21: Extracted from SignInPage so SignUpPage and RegisterTenantPage
 *     share identical open-redirect validation and query/hash restoration.
 *
 * AI AGENT NOTES:
 *   - Never relax the '//' or backslash checks; both are standard open-redirect bypasses.
 * ============================================================
 */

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

export function extractReturnToFromSearch(search: unknown): string | null {
  if (typeof search !== 'string' || !search) return null;
  const params = new URLSearchParams(search);
  const returnTo = params.get('returnTo');
  if (!returnTo) return null;
  return isSafeInternalPath(returnTo) ? returnTo : null;
}

export function buildSignInReturnUrl(locationLike: ReturnLocationLike): string {
  if (!isSafeInternalPath(locationLike.pathname)) {
    return '/sign-in';
  }
  const pathname = locationLike.pathname;
  if (pathname === '/sign-in' || pathname === '/signin' || pathname === '/login') {
    return '/sign-in';
  }
  const search = typeof locationLike.search === 'string' ? locationLike.search : '';
  const hash = typeof locationLike.hash === 'string' ? locationLike.hash : '';
  const combined = `${pathname}${search}${hash}`;
  if (!isSafeInternalPath(combined)) {
    return '/sign-in';
  }
  return `/sign-in?returnTo=${encodeURIComponent(combined)}`;
}

export function resolveInternalReturnDestination(
  from: unknown,
  fallback = '/app/map',
  search?: string,
): ResolvedReturnDestination {
  if (typeof from === 'string') {
    if (isSafeInternalPath(from)) {
      return from;
    }
  } else if (from && typeof from === 'object') {
    const candidate = from as ReturnLocationLike;
    if (isSafeInternalPath(candidate.pathname)) {
      return {
        pathname: candidate.pathname,
        search: typeof candidate.search === 'string' ? candidate.search : '',
        hash: typeof candidate.hash === 'string' ? candidate.hash : '',
      };
    }
  }

  const queryReturnTo = extractReturnToFromSearch(search);
  if (queryReturnTo) {
    return queryReturnTo;
  }

  return fallback;
}

export function isInviteJoinReturnDestination(from: unknown, search?: string): boolean {
  const resolved = resolveInternalReturnDestination(from, '', search);
  if (!resolved) return false;

  let pathname = '';
  let resolvedSearch = '';
  if (typeof resolved === 'string') {
    const hashIndex = resolved.indexOf('#');
    const withoutHash = hashIndex >= 0 ? resolved.slice(0, hashIndex) : resolved;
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
