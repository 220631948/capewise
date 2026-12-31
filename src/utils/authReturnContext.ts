/**
 * ============================================================
 * FILE: src/utils/authReturnContext.ts
 * PURPOSE:
 *   Session-scoped return-context store that persists full post-auth
 *   return destinations (pathname, search, hash, and allowlisted
 *   JSON-safe routeState such as selectedErf) in window.sessionStorage
 *   with TTL expiration and consume-once semantics.
 *
 * RESPONSIBILITIES:
 *   - Save, peek, consume, and clear validated return-context snapshots
 *     in window.sessionStorage wrapped in try/catch guards
 *   - Enforce a 15-minute TTL and consume-once semantics so stale or
 *     abandoned sign-in flows never hijack later sessions
 *   - Validate every restored pathname with isSafeInternalPath and reject
 *     auth routes (/sign-in, /signin, /login, /sign-up, /signup, /register-tenant)
 *   - Restrict stored routeState to a strict allowlist of JSON-serializable
 *     keys with geometry stripping and a maximum serialized byte cap
 *   - Resolve post-auth navigation targets with graceful fallback to
 *     location.state.from, ?plan=, and /app/map when storage is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-storage utility shared by useAuthRedirect, TenantAuthGuard,
 *   SignInPage, SignUpPage, RegisterTenantPage, and SignOutButton.
 *
 * KEY ELEMENTS:
 *   - AuthReturnContextSnapshot
 *   - ResolvedPostAuthNavigation
 *   - saveAuthReturnContext, peekAuthReturnContext, consumeAuthReturnContext, clearAuthReturnContext
 *   - sanitizeRouteState, normalizeReturnTarget
 *   - isPendingInviteJoinFlow, resolvePostAuthNavigation
 *
 * DEPENDENCIES:
 *   - ./returnPath.js (isSafeInternalPath, isAuthRoutePath, isInviteJoinReturnDestination, resolveBillingPlanReturnPath)
 *
 * DATA FLOW:
 *   Input: React Router Location or internal URL string before auth redirect
 *   Output: Validated { to, state } navigation payload after authentication
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created session-scoped auth return context store with
 *     TTL, route-state allowlist, byte cap, and consume-once semantics.
 *
 * AI AGENT NOTES:
 *   - Wrap all sessionStorage access in try/catch so disabled storage or
 *     quota errors never block authentication.
 *   - Never widen ALLOWED_ROUTE_STATE_KEYS to arbitrary user/auth tokens
 *     or raw polygon geometries.
 * ============================================================
 */

import {
  isAuthRoutePath,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseReturnToParam,
  resolveBillingPlanReturnPath,
  type ResolvedReturnDestination,
  type ReturnLocationLike,
} from './returnPath.js';

export const AUTH_RETURN_CONTEXT_STORAGE_KEY = 'capewise:auth-return-context:v1';
export const AUTH_RETURN_CONTEXT_TTL_MS = 15 * 60 * 1000;
export const AUTH_RETURN_ROUTE_STATE_MAX_BYTES = 16 * 1024;

const ALLOWED_ROUTE_STATE_KEYS = new Set<string>([
  'selectedErf',
  'mapHandoff',
  'savedMapId',
  'activateLayers',
  'showBuffer',
  'viewMode',
  'drawerTab',
  'focusErf',
  'queryErfNumber',
  'targetCoordinates',
  'targetZoom',
]);

const STRIPPED_NESTED_KEYS = new Set<string>([
  'geometry',
  'geojson',
  'geoJson',
  'polygon',
  'rings',
  'featureCollection',
]);

export interface AuthReturnContextSnapshot {
  pathname: string;
  search: string;
  hash: string;
  routeState?: Record<string, unknown>;
  createdAt: number;
}

export interface NormalizedReturnTarget {
  pathname: string;
  search: string;
  hash: string;
  routeState?: Record<string, unknown>;
}

export interface ResolvedPostAuthNavigation {
  to: ResolvedReturnDestination;
  state?: Record<string, unknown>;
}

export interface StorageAccessOptions {
  now?: number;
  storage?: Storage | null;
}

function getSessionStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) {
    return override;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function getUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return value.length * 2;
}

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (value === null) return null;

  const valueType = typeof value;
  if (valueType === 'string' || valueType === 'boolean') {
    return value;
  }
  if (valueType === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (valueType !== 'object') {
    return undefined;
  }

  if (Array.isArray(value)) {
    // Prevent storing huge coordinate arrays or geometry vertex lists
    if (value.length > 64) return undefined;
    const sanitizedItems: unknown[] = [];
    for (const item of value) {
      const sanitized = sanitizeJsonValue(item, depth + 1);
      if (sanitized !== undefined) {
        sanitizedItems.push(sanitized);
      }
    }
    return sanitizedItems;
  }

  const record = value as Record<string, unknown>;
  const sanitizedObj: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (STRIPPED_NESTED_KEYS.has(key)) continue;
    const sanitized = sanitizeJsonValue(entry, depth + 1);
    if (sanitized !== undefined) {
      sanitizedObj[key] = sanitized;
    }
  }
  return sanitizedObj;
}

export function sanitizeRouteState(rawState: unknown): Record<string, unknown> | undefined {
  if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
    return undefined;
  }

  const record = rawState as Record<string, unknown>;
  const filtered: Record<string, unknown> = {};
  let hasAnyKey = false;

  for (const key of ALLOWED_ROUTE_STATE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const sanitized = sanitizeJsonValue(record[key], 0);
    if (sanitized !== undefined) {
      filtered[key] = sanitized;
      hasAnyKey = true;
    }
  }

  if (!hasAnyKey) {
    return undefined;
  }

  try {
    const serialized = JSON.stringify(filtered);
    if (!serialized || getUtf8ByteLength(serialized) > AUTH_RETURN_ROUTE_STATE_MAX_BYTES) {
      return undefined;
    }
    return JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function splitInternalUrl(rawUrl: string): { pathname: string; search: string; hash: string } | null {
  if (!isSafeInternalPath(rawUrl)) {
    return null;
  }

  let working = rawUrl;
  let hash = '';
  const hashIdx = working.indexOf('#');
  if (hashIdx >= 0) {
    hash = working.slice(hashIdx);
    working = working.slice(0, hashIdx);
  }

  let search = '';
  const queryIdx = working.indexOf('?');
  if (queryIdx >= 0) {
    search = working.slice(queryIdx);
    working = working.slice(0, queryIdx);
  }

  if (!isSafeInternalPath(working) || isAuthRoutePath(working)) {
    return null;
  }

  return {
    pathname: working,
    search,
    hash,
  };
}

export function normalizeReturnTarget(target: unknown): NormalizedReturnTarget | null {
  if (typeof target === 'string') {
    return splitInternalUrl(target);
  }

  if (!target || typeof target !== 'object') {
    return null;
  }

  const candidate = target as ReturnLocationLike & { routeState?: unknown };
  if (!isSafeInternalPath(candidate.pathname) || isAuthRoutePath(candidate.pathname)) {
    return null;
  }

  const search = typeof candidate.search === 'string' ? candidate.search : '';
  const hash = typeof candidate.hash === 'string' ? candidate.hash : '';
  const rawRouteState =
    candidate.routeState !== undefined ? candidate.routeState : candidate.state;
  const routeState = sanitizeRouteState(rawRouteState);

  const normalized: NormalizedReturnTarget = {
    pathname: candidate.pathname,
    search,
    hash,
  };
  if (routeState) {
    normalized.routeState = routeState;
  }
  return normalized;
}

export function clearAuthReturnContext(options?: { storage?: Storage | null }): void {
  const storage = getSessionStorage(options?.storage);
  if (!storage) return;
  try {
    storage.removeItem(AUTH_RETURN_CONTEXT_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted browser contexts.
  }
}

export function saveAuthReturnContext(
  target: unknown,
  options?: StorageAccessOptions,
): boolean {
  const normalized = normalizeReturnTarget(target);
  if (!normalized) {
    return false;
  }

  const storage = getSessionStorage(options?.storage);
  if (!storage) {
    return false;
  }

  const now = options?.now ?? Date.now();
  const snapshot: AuthReturnContextSnapshot = {
    pathname: normalized.pathname,
    search: normalized.search,
    hash: normalized.hash,
    createdAt: now,
  };
  if (normalized.routeState) {
    snapshot.routeState = normalized.routeState;
  }

  try {
    storage.setItem(AUTH_RETURN_CONTEXT_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function peekAuthReturnContext(
  options?: StorageAccessOptions,
): AuthReturnContextSnapshot | null {
  const storage = getSessionStorage(options?.storage);
  if (!storage) {
    return null;
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(AUTH_RETURN_CONTEXT_STORAGE_KEY);
  } catch {
    return null;
  }

  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearAuthReturnContext({ storage });
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    clearAuthReturnContext({ storage });
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const now = options?.now ?? Date.now();
  const createdAt = record.createdAt;
  if (
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    now - createdAt > AUTH_RETURN_CONTEXT_TTL_MS ||
    createdAt > now + 60_000
  ) {
    clearAuthReturnContext({ storage });
    return null;
  }

  const normalized = normalizeReturnTarget(record);
  if (!normalized) {
    clearAuthReturnContext({ storage });
    return null;
  }

  const snapshot: AuthReturnContextSnapshot = {
    pathname: normalized.pathname,
    search: normalized.search,
    hash: normalized.hash,
    createdAt,
  };
  if (normalized.routeState) {
    snapshot.routeState = normalized.routeState;
  }
  return snapshot;
}

export function consumeAuthReturnContext(
  options?: StorageAccessOptions,
): AuthReturnContextSnapshot | null {
  const snapshot = peekAuthReturnContext(options);
  clearAuthReturnContext({ storage: options?.storage });
  return snapshot;
}

export function isPendingInviteJoinFlow(
  from: unknown,
  options?: StorageAccessOptions,
): boolean {
  if (isInviteJoinReturnDestination(from)) {
    return true;
  }
  const snapshot = peekAuthReturnContext(options);
  return snapshot ? isInviteJoinReturnDestination(snapshot) : false;
}

export interface ResolvePostAuthNavigationOptions extends StorageAccessOptions {
  from?: unknown;
  search?: string | null;
  fallback?: string;
  consume?: boolean;
}

export function resolvePostAuthNavigation(
  options: ResolvePostAuthNavigationOptions = {},
): ResolvedPostAuthNavigation {
  const fallback = options.fallback ?? '/app/map';
  const snapshot = options.consume
    ? consumeAuthReturnContext({ now: options.now, storage: options.storage })
    : peekAuthReturnContext({ now: options.now, storage: options.storage });

  if (snapshot) {
    const result: ResolvedPostAuthNavigation = {
      to: {
        pathname: snapshot.pathname,
        search: snapshot.search,
        hash: snapshot.hash,
      },
    };
    if (snapshot.routeState) {
      result.state = snapshot.routeState;
    }
    return result;
  }

  const normalizedFrom = normalizeReturnTarget(options.from);
  if (normalizedFrom) {
    const result: ResolvedPostAuthNavigation = {
      to: {
        pathname: normalizedFrom.pathname,
        search: normalizedFrom.search,
        hash: normalizedFrom.hash,
      },
    };
    if (normalizedFrom.routeState) {
      result.state = normalizedFrom.routeState;
    }
    return result;
  }

  const queryReturn = parseReturnToParam(options.search);
  if (queryReturn) {
    return { to: queryReturn };
  }

  const planReturn = resolveBillingPlanReturnPath(options.search);
  if (planReturn) {
    return { to: planReturn };
  }

  return { to: fallback };
}
