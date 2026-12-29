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
 *   - 2026-12-28: Added `buildSearchSignInReturnDestination`, `parseSearchSignInHandoff`, and
 *     `stripSearchSignInHandoffParams` to preserve map search query and filter mode across `/sign-in`
 *     through open-redirect-safe internal return validation.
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

export const SEARCH_HANDOFF_QUERY_PARAM = 'searchQuery';
export const SEARCH_HANDOFF_MODE_PARAM = 'searchMode';

export interface SearchSignInReturnDestinationInput {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
  query?: string;
  filterMode?: string;
}

export function buildSearchSignInReturnDestination(
  input: SearchSignInReturnDestinationInput,
  fallbackPathname = '/app/map',
): ResolvedReturnDestination {
  const safeBase = resolveInternalReturnDestination(
    {
      pathname: input.pathname,
      search: input.search,
      hash: input.hash,
    },
    fallbackPathname,
  );

  const pathname = typeof safeBase === 'string' ? safeBase : safeBase.pathname;
  const baseSearch = typeof safeBase === 'string' ? '' : safeBase.search;
  const hash = typeof safeBase === 'string' ? '' : safeBase.hash;

  const params = new URLSearchParams(baseSearch);
  const trimmedQuery = typeof input.query === 'string' ? input.query.trim() : '';
  const trimmedMode = typeof input.filterMode === 'string' ? input.filterMode.trim() : '';

  if (trimmedQuery) {
    params.set(SEARCH_HANDOFF_QUERY_PARAM, trimmedQuery);
  } else {
    params.delete(SEARCH_HANDOFF_QUERY_PARAM);
  }

  if (trimmedMode) {
    params.set(SEARCH_HANDOFF_MODE_PARAM, trimmedMode);
  } else {
    params.delete(SEARCH_HANDOFF_MODE_PARAM);
  }

  const nextSearch = params.toString();
  return resolveInternalReturnDestination(
    {
      pathname,
      search: nextSearch ? `?${nextSearch}` : '',
      hash,
    },
    fallbackPathname,
  );
}

export function parseSearchSignInHandoff<TMode extends string>(
  search: string,
  allowedModes: readonly TMode[],
): { query: string; filterMode: TMode | null } | null {
  const params = new URLSearchParams(search);
  const rawQuery = params.get(SEARCH_HANDOFF_QUERY_PARAM);
  const rawMode = params.get(SEARCH_HANDOFF_MODE_PARAM);

  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const filterMode =
    typeof rawMode === 'string' && (allowedModes as readonly string[]).includes(rawMode)
      ? (rawMode as TMode)
      : null;

  if (!query && !filterMode) return null;
  return { query, filterMode };
}

export function stripSearchSignInHandoffParams(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(SEARCH_HANDOFF_QUERY_PARAM);
  params.delete(SEARCH_HANDOFF_MODE_PARAM);
  const next = params.toString();
  return next ? `?${next}` : '';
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
