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
 *   - 2026-12-27: Added safe ?returnTo= query and sessionStorage fallbacks
 *     (capewise_auth_return_path) with persist/read/clear helpers so auth page
 *     reloads preserve internal return destinations without relaxing open-redirect checks.
 *   - 2026-12-21: Extracted from SignInPage so SignUpPage and RegisterTenantPage
 *     share identical open-redirect validation and query/hash restoration.
 *
 * AI AGENT NOTES:
 *   - Never relax the '//' or backslash checks; both are standard open-redirect bypasses.
 * ============================================================
 */

export const RETURN_PATH_STORAGE_KEY = 'capewise_auth_return_path';

const AUTH_ROUTE_PATHS = new Set(['/sign-in', '/sign-up', '/signin', '/signup']);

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

export interface ResolveReturnDestinationOptions {
  search?: string | null;
  storage?: Pick<Storage, 'getItem'> | null;
  useSessionStorage?: boolean;
}

export function isSafeInternalPath(pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith('/') &&
    !pathname.startsWith('//') &&
    !pathname.includes('\\')
  );
}

function getDestinationPathname(destination: ResolvedReturnDestination): string {
  if (typeof destination === 'string') {
    const queryIdx = destination.indexOf('?');
    const hashIdx = destination.indexOf('#');
    const cutIdx =
      queryIdx >= 0 && hashIdx >= 0
        ? Math.min(queryIdx, hashIdx)
        : queryIdx >= 0
          ? queryIdx
          : hashIdx;
    return cutIdx >= 0 ? destination.slice(0, cutIdx) : destination;
  }
  return destination.pathname;
}

function isAuthRouteDestination(destination: ResolvedReturnDestination): boolean {
  return AUTH_ROUTE_PATHS.has(getDestinationPathname(destination));
}

function serializeReturnDestination(destination: ResolvedReturnDestination): string {
  if (typeof destination === 'string') {
    return destination;
  }
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

function resolveSessionStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function persistReturnDestination(
  from: unknown,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): string | null {
  const resolved = resolveInternalReturnDestination(from, '');
  if (!resolved || isAuthRouteDestination(resolved)) {
    return null;
  }
  const serialized = serializeReturnDestination(resolved);
  if (!isSafeInternalPath(serialized)) {
    return null;
  }
  const targetStorage = resolveSessionStorage(storage);
  if (!targetStorage) return null;
  try {
    targetStorage.setItem(RETURN_PATH_STORAGE_KEY, serialized);
    return serialized;
  } catch {
    return null;
  }
}

export function readStoredReturnDestination(
  storage?: Pick<Storage, 'getItem'> | null,
): string | null {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!targetStorage) return null;
  try {
    const stored = targetStorage.getItem(RETURN_PATH_STORAGE_KEY);
    if (!isSafeInternalPath(stored) || isAuthRouteDestination(stored)) {
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

export function clearStoredReturnDestination(
  storage?: Pick<Storage, 'removeItem'> | null,
): void {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!targetStorage) return;
  try {
    targetStorage.removeItem(RETURN_PATH_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted environments
  }
}

export function resolveInternalReturnDestination(
  from: unknown,
  fallback = '/app/map',
  options?: ResolveReturnDestinationOptions,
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

  if (options?.search) {
    const returnTo = new URLSearchParams(options.search).get('returnTo');
    if (isSafeInternalPath(returnTo) && !isAuthRouteDestination(returnTo)) {
      return returnTo;
    }
  }

  const shouldReadStorage =
    options !== undefined &&
    (options.useSessionStorage !== false || options.storage !== undefined);
  if (shouldReadStorage) {
    const stored = readStoredReturnDestination(options.storage);
    if (stored) {
      return stored;
    }
  }

  return fallback;
}

export function isInviteJoinReturnDestination(
  from: unknown,
  options?: ResolveReturnDestinationOptions,
): boolean {
  const resolved = resolveInternalReturnDestination(from, '', options);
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
