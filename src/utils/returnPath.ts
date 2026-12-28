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
 *   - formatInternalReturnPath
 *   - parseReturnToParam
 *   - buildAuthUrlWithReturnTo
 *   - resolveInternalReturnDestination
 *   - resolveAuthReturnDestination
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: router location.state?.from (object or string), location.search (?returnTo=), and fallback path
 *   Output: safe React Router navigation target ({ pathname, search, hash } | string)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added ?returnTo= query encoding, parsing, and state-first/query-second
 *     resolution helpers validated through isSafeInternalPath.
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

const AUTH_ROUTE_PATHS = new Set(['/sign-in', '/sign-up', '/signup']);

export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\')
  );
}

export function formatInternalReturnPath(
  from: ReturnLocationLike | string | null | undefined,
): string | null {
  if (typeof from === 'string') {
    const trimmed = from.trim();
    return isSafeInternalPath(trimmed) ? trimmed : null;
  }

  if (from && typeof from === 'object') {
    const candidate = from as ReturnLocationLike;
    if (isSafeInternalPath(candidate.pathname)) {
      const search = typeof candidate.search === 'string' ? candidate.search : '';
      const hash = typeof candidate.hash === 'string' ? candidate.hash : '';
      const combined = `${candidate.pathname}${search}${hash}`;
      return isSafeInternalPath(combined) ? combined : null;
    }
  }

  return null;
}

export function parseReturnToParam(
  search: string | URLSearchParams | null | undefined,
): string | null {
  if (!search) return null;
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const raw = params.get('returnTo');
  if (!raw) return null;
  const trimmed = raw.trim();
  return isSafeInternalPath(trimmed) ? trimmed : null;
}

export function buildAuthUrlWithReturnTo(
  authPath: string,
  from: ReturnLocationLike | string | null | undefined,
): string {
  const formatted = formatInternalReturnPath(from);
  if (!formatted) return authPath;

  const qIndex = formatted.indexOf('?');
  const hIndex = formatted.indexOf('#');
  const endOfPathname =
    qIndex >= 0 && hIndex >= 0
      ? Math.min(qIndex, hIndex)
      : qIndex >= 0
        ? qIndex
        : hIndex >= 0
          ? hIndex
          : formatted.length;
  const pathname = formatted.slice(0, endOfPathname);
  const queryPart =
    qIndex >= 0
      ? formatted.slice(qIndex, hIndex > qIndex ? hIndex : undefined)
      : '';

  let target = formatted;
  if (AUTH_ROUTE_PATHS.has(pathname)) {
    const existingReturnTo = parseReturnToParam(queryPart);
    if (!existingReturnTo) return authPath;
    target = existingReturnTo;
  }

  const separator = authPath.includes('?') ? '&' : '?';
  return `${authPath}${separator}returnTo=${encodeURIComponent(target)}`;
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

export function resolveAuthReturnDestination(
  from: unknown,
  search?: string | URLSearchParams | null,
  fallback = '/app/map',
): ResolvedReturnDestination {
  const stateDestination = resolveInternalReturnDestination(from, '');
  if (stateDestination) {
    return stateDestination;
  }

  const queryReturnTo = parseReturnToParam(search);
  if (queryReturnTo) {
    return queryReturnTo;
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
