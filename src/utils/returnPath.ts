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

/**
 * Resolves a safe internal return destination from router location state first,
 * then falls back to an optional `?next=` query parameter. Any external or
 * malformed candidate is rejected by `resolveInternalReturnDestination`.
 */
export function resolveReturnDestinationWithQuery(
  fromState: unknown,
  search: string,
  fallback = '/app/map',
): ResolvedReturnDestination {
  if (fromState !== undefined && fromState !== null) {
    const fromResolved = resolveInternalReturnDestination(fromState, '');
    if (fromResolved) {
      return fromResolved;
    }
  }

  const nextParam = new URLSearchParams(search).get('next');
  if (nextParam) {
    return resolveInternalReturnDestination(nextParam, fallback);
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
