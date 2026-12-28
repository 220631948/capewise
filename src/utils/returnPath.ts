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
 *   - 2026-12-27: Extended resolveInternalReturnDestination and
 *     isInviteJoinReturnDestination to read a validated `returnTo` query
 *     parameter in addition to location.state?.from, and added buildAuthUrl /
 *     buildAuthSwitchTo helpers for preserving buyer and parcel context.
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

const AUTH_LOOP_PATHNAMES = new Set([
  '/sign-in',
  '/signin',
  '/login',
  '/sign-up',
  '/signup',
]);

export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.includes('//') &&
    !pathname.includes('\\')
  );
}

export function formatReturnLocation(
  from: ReturnLocationLike | string | null | undefined,
): string | null {
  if (typeof from === 'string') {
    const trimmed = from.trim();
    if (!isSafeInternalPath(trimmed)) return null;
    const pathnameOnly = trimmed.split(/[?#]/, 1)[0];
    if (AUTH_LOOP_PATHNAMES.has(pathnameOnly)) return null;
    return trimmed;
  }

  if (from && typeof from === 'object') {
    const candidate = from as ReturnLocationLike;
    if (!isSafeInternalPath(candidate.pathname)) return null;
    if (AUTH_LOOP_PATHNAMES.has(candidate.pathname)) return null;
    const search = typeof candidate.search === 'string' ? candidate.search : '';
    const hash = typeof candidate.hash === 'string' ? candidate.hash : '';
    const combined = `${candidate.pathname}${search}${hash}`;
    return isSafeInternalPath(combined) ? combined : null;
  }

  return null;
}

export function buildAuthUrl(
  authPath: '/sign-in' | '/sign-up',
  returnTo?: ReturnLocationLike | string | null,
  extraParams?: Record<string, string | null | undefined>,
): string {
  const params = new URLSearchParams();
  const safeReturnTo = formatReturnLocation(returnTo);
  if (safeReturnTo) {
    params.set('returnTo', safeReturnTo);
  }
  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) {
      if (key === 'returnTo') continue;
      if (typeof value === 'string' && value.trim()) {
        params.set(key, value.trim());
      }
    }
  }
  const query = params.toString();
  return query ? `${authPath}?${query}` : authPath;
}

export function buildAuthSwitchTo(
  targetPath: '/sign-in' | '/sign-up',
  currentSearch?: string,
): string {
  if (!currentSearch) return targetPath;
  const currentParams = new URLSearchParams(currentSearch);
  const nextParams = new URLSearchParams();

  for (const [key, value] of currentParams.entries()) {
    if (key === 'returnTo') {
      const safe = formatReturnLocation(value);
      if (safe) {
        nextParams.set('returnTo', safe);
      }
      continue;
    }
    if (value.trim()) {
      nextParams.append(key, value);
    }
  }

  const query = nextParams.toString();
  return query ? `${targetPath}?${query}` : targetPath;
}

function resolveStateReturnCandidate(from: unknown): ResolvedReturnDestination | null {
  if (typeof from === 'string') {
    return isSafeInternalPath(from) ? from : null;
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

  return null;
}

export function resolveInternalReturnDestination(
  from: unknown,
  fallback = '/app/map',
  search?: string,
): ResolvedReturnDestination {
  const stateCandidate = resolveStateReturnCandidate(from);
  if (stateCandidate) {
    return stateCandidate;
  }

  if (typeof search === 'string' && search.length > 0) {
    const returnTo = new URLSearchParams(search).get('returnTo');
    if (isSafeInternalPath(returnTo)) {
      return returnTo;
    }
  }

  return fallback;
}

export function isInviteJoinReturnDestination(from: unknown, search?: string): boolean {
  const resolved = resolveInternalReturnDestination(from, '', search);
  if (!resolved) return false;

  let pathname = '';
  let resolvedSearch = '';
  if (typeof resolved === 'string') {
    const qIndex = resolved.indexOf('?');
    pathname = qIndex >= 0 ? resolved.slice(0, qIndex) : resolved;
    resolvedSearch = qIndex >= 0 ? resolved.slice(qIndex) : '';
  } else {
    pathname = resolved.pathname;
    resolvedSearch = resolved.search;
  }

  if (pathname !== '/join') return false;
  const inviteCode = new URLSearchParams(resolvedSearch).get('invite');
  return typeof inviteCode === 'string' && inviteCode.trim().length > 0;
}
