/*
 * FILE: src/utils/apiConfig.ts
 * PURPOSE: Central API base URL resolver and fetch/XHR interceptor for dev/prod routing.
 * LAST-VERIFIED: 2026-10-31
 * CHANGE NOTES:
 *   - 2026-12-28: Added single-flight 401 token refresh (`refreshIdTokenSingleFlight`)
 *     and one-shot replay to `installApiFetchInterceptor`, exported shared token
 *     cache helpers for `AuthContext` and `robustFetch`, and wired unrecovered
 *     401/403/5xx reporting into `useApiErrorStore` with safe idempotent `onRetry`.
 *   - 2026-12-28: Exported shared isAbortError(err: unknown) helper so frontend hooks and
 *     workspace components reuse one canonical AbortError check without extra top-level imports.
 *   - 2026-12-21: installApiFetchInterceptor now wraps window.fetch even when apiBase is empty
 *     (same-origin deployments) so /api/* requests always attach the Firebase Bearer token, while
 *     preserving any caller-supplied Authorization header (such as a refreshed token from fetchWithAuthRetry).
 *   - 2026-11-27: (ADM-002) fetchWithAuthRetry added. A cached ID token that predates a
 *     server-minted custom claim (e.g. super_admin) carries no role, so the identity
 *     resolver returns role=null -> HTTP 403. Firebase only re-reads claims on a forced
 *     refresh, so this helper force-refreshes exactly once and retries once, and only when
 *     the first response is 401/403. A successful forced refresh is also written back into
 *     the shared idTokenCache, otherwise the stale token keeps replaying for the rest of
 *     its 5-minute TTL and each subsequent admin call repeats the 403/retry round trip.
 *     Never call getIdToken() directly for /api/admin/*. Characterised by
 *     scripts/fetchWithAuthRetry.test.ts (needs --experimental-test-module-mocks).
 *   - 2026-11-27: (ADM-001) SSR/non-browser branch no longer falls back to
 *     'http://localhost:5000'. It returns VITE_API_BASE_URL or '' — a missing base
 *     yields relative paths resolved against the caller's own origin instead of
 *     silently proxying production traffic to a developer machine.
 *   - 2026-11-07: getApiBaseUrl dynamically derives origin and port from window.location in local dev/testing instead of hardcoding port 5000.
 *   - 2026-10-31: Optimized interceptor (OPT-035) - hoisted base URL, early returns
 *   - 2026-11-02: Production now returns VITE_API_BASE_URL (Azure backend) instead of '' so the
 *     fetch interceptor rewrites /api/* to capewise-fd-dev-api.azurewebsites.net; previously
 *     relative /api paths 404ed on Firebase Hosting (static, no /api proxy).
 */

import { ApiError, useApiErrorStore } from '@/lib/apiError';
import { getActiveViewAsToken, VIEW_AS_HEADER_NAME } from '@/utils/viewAsTokenStore';

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export function getApiBaseUrl(): string {
  // In production (Firebase Hosting) route /api/* to the Azure backend via VITE_API_BASE_URL.
  // Firebase Hosting is static and does NOT proxy /api/* to App Service, so relative /api paths
  // would 404 on web.app. Returning the Azure base lets installApiFetchInterceptor rewrite them.
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && !window.location.hostname.match(/^\d+\.\d+\.\d+\.\d+$/)) {
    return (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || 'https://capewise-fd-dev-api.azurewebsites.net';
  }
  // For local dev or IP access, use the server origin and port that served the client
  if (typeof window !== 'undefined') {
    const { protocol, hostname, port } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
      if (port) {
        return `${protocol}//${hostname}:${port}`;
      }
      return `${protocol}//${hostname}`;
    }
  }
  // SSR or other non-browser environments: an explicit VITE_API_BASE_URL is the only
  // valid base. An empty string makes resolveApiUrl return relative paths, which the
  // caller resolves against its own origin - a loopback default would silently proxy
  // production traffic to a developer machine.
  return process.env.VITE_API_BASE_URL || '';
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base) return path;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (path.startsWith('/')) return `${base}${path}`;
  return `${base}/${path}`;
}

// PERF-035: Hoist base URL and cache for hot path optimization
let cachedApiBaseUrl: string | null = null;
let cachedApiOrigin: string | null = null;
let cachedApiOriginPrefix: string | null = null;

function getCachedApiConfig() {
  if (cachedApiBaseUrl !== null) {
    return {
      apiBase: cachedApiBaseUrl,
      apiOrigin: cachedApiOrigin,
      apiOriginPrefix: cachedApiOriginPrefix
    };
  }
  
  cachedApiBaseUrl = getApiBaseUrl();
  if (typeof window !== 'undefined') {
    cachedApiOrigin = window.location.origin;
    cachedApiOriginPrefix = cachedApiOrigin ? `${cachedApiOrigin}/api/` : null;
  } else {
    cachedApiOrigin = null;
    cachedApiOriginPrefix = null;
  }
  
  return {
    apiBase: cachedApiBaseUrl,
    apiOrigin: cachedApiOrigin,
    apiOriginPrefix: cachedApiOriginPrefix
  };
}

// Lazy ID-token resolver for authenticated /api/* calls to the Azure backend.
// Dynamic import avoids any module-load ordering issues with firebase.ts.
type IdTokenResolver = (forceRefresh?: boolean) => Promise<string | null>;

async function defaultResolveApiIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken(forceRefresh)) ?? null;
  } catch {
    return null;
  }
}

let activeIdTokenResolver: IdTokenResolver = defaultResolveApiIdToken;

async function resolveApiIdToken(forceRefresh = false): Promise<string | null> {
  try {
    return await activeIdTokenResolver(forceRefresh);
  } catch {
    return null;
  }
}

// Cache the ID token briefly to avoid repeated getIdToken() calls within a session.
let idTokenCache: string | null = null;
let idTokenCacheTs = 0;
const ID_TOKEN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let inFlightTokenRefresh: Promise<string | null> | null = null;
let inFlightTokenRefreshSeq = 0;

export function setCachedIdToken(token: string): void {
  idTokenCache = token;
  idTokenCacheTs = Date.now();
}

export function clearCachedIdToken(): void {
  idTokenCache = null;
  idTokenCacheTs = 0;
}

export async function getCachedIdToken(): Promise<string | null> {
  const now = Date.now();
  if (idTokenCache && now - idTokenCacheTs < ID_TOKEN_CACHE_TTL_MS) {
    return idTokenCache;
  }
  const token = await resolveApiIdToken(false);
  idTokenCache = token;
  idTokenCacheTs = now;
  return token;
}

/**
 * Single-flight forced Firebase ID token refresh shared across
 * installApiFetchInterceptor, fetchWithAuthRetry, robustFetch, and AuthContext.
 * Concurrent 401s or Firestore auth-required events share one getIdToken(true)
 * call and write the refreshed credential back into idTokenCache.
 */
export async function refreshIdTokenSingleFlight(): Promise<string | null> {
  if (inFlightTokenRefresh) {
    return inFlightTokenRefresh;
  }

  const refreshSeq = ++inFlightTokenRefreshSeq;
  const refreshPromise = (async () => {
    const freshToken = await resolveApiIdToken(true);
    if (freshToken) {
      setCachedIdToken(freshToken);
    } else {
      clearCachedIdToken();
    }
    return freshToken;
  })();

  inFlightTokenRefresh = refreshPromise;
  try {
    return await refreshPromise;
  } finally {
    if (inFlightTokenRefreshSeq === refreshSeq) {
      inFlightTokenRefresh = null;
    }
  }
}

const SAFE_IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isSafeIdempotentMethod(method?: string | null): boolean {
  return SAFE_IDEMPOTENT_METHODS.has((method || 'GET').toUpperCase());
}

export function isNonReplayableBody(body: BodyInit | null | undefined): boolean {
  if (body === null || body === undefined) return false;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    return true;
  }
  return typeof (body as { getReader?: unknown }).getReader === 'function';
}

// Tracks RequestInit objects created by callers that manage their own retry
// and error-banner lifecycle (robustFetch, fetchWithAuthRetry first attempt)
// so installApiFetchInterceptor still rewrites URLs and attaches cached Bearer
// tokens without double-retrying 401s or flashing premature banners.
const managedApiFetchInits = new WeakSet<RequestInit>();

export function markManagedApiFetchInit(init: RequestInit): void {
  managedApiFetchInits.add(init);
}

const SILENT_PROBE_PATHS = new Set([
  '/api/health',
  '/api/cadastre/tiles/health',
]);

const GUEST_OPTIONAL_AUTH_PATHS = new Set([
  '/api/billing/entitlements/status',
  '/api/tenants/branding',
]);

function cancelUnreadResponseBody(response: Response): void {
  try {
    if (response.body && typeof response.body.cancel === 'function' && !response.bodyUsed) {
      response.body.cancel().catch(() => {});
    }
  } catch {
    // Ignore stream cancellation failures on synthetic or non-standard Response objects
  }
}

function reportApiInterceptorError(
  apiPath: string,
  status: number,
  hadAuthHeader: boolean,
  onRetry?: () => void,
): void {
  const pathname = apiPath.split(/[?#]/)[0] || apiPath;
  if (SILENT_PROBE_PATHS.has(pathname)) {
    return;
  }
  if (status === 401 && !hadAuthHeader && GUEST_OPTIONAL_AUTH_PATHS.has(pathname)) {
    return;
  }

  const store = useApiErrorStore.getState();
  const existing = store.error;

  if (status === 401) {
    if (existing?.isAuthError) return;
    store.setApiError(new ApiError(`HTTP 401 from ${pathname}`, 401));
    return;
  }

  if (status === 403) {
    if (existing?.isAuthError || existing?.isAuthzError) return;
    store.setApiError(new ApiError(`HTTP 403 from ${pathname}`, 403));
    return;
  }

  if (status >= 500 && status < 600) {
    if (existing?.isAuthError) return;
    store.setApiError(new ApiError(`HTTP ${status} from ${pathname}`, status), onRetry);
  }
}

/**
 * ADM-002: Fetch an authenticated /api/* resource, recovering once from a stale
 * cached ID token.
 *
 * Root cause this closes: a custom claim (e.g. super_admin) minted server-side
 * after the browser cached its ID token leaves that token without the claim.
 * Firebase only re-reads claims when the token is force-refreshed, so every
 * `auth.currentUser.getIdToken()` replay returns the pre-claim token and the
 * server's identity resolver sees no role -> HTTP 403. A hard page reload masks
 * it because the app remount re-runs the claims-hydration loop.
 *
 * The retry is silent and one-shot on purpose: it makes the propagation window
 * invisible to a legitimately-privileged user without adding UI states, and it
 * costs an extra token round-trip only on the failure path. A genuine
 * authorization failure still surfaces, because the retry also fails.
 *
 * `forceRefresh` exists so callers that already hold a token (query params,
 * non-Header transports) can force one explicitly.
 */
export async function fetchWithAuthRetry(
  input: string,
  init?: RequestInit & { forceRefresh?: boolean },
): Promise<Response> {
  const { forceRefresh, ...requestInit } = init ?? {};
  const buildHeaders = (token: string | null): Headers => {
    const headers = new Headers(requestInit.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const viewAsToken = getActiveViewAsToken();
    if (viewAsToken && !headers.has(VIEW_AS_HEADER_NAME)) {
      headers.set(VIEW_AS_HEADER_NAME, viewAsToken);
    }
    return headers;
  };

  const firstToken = forceRefresh ? null : await getCachedIdToken();
  const firstInit: RequestInit = { ...requestInit, headers: buildHeaders(firstToken) };
  markManagedApiFetchInit(firstInit);
  let response = await fetch(input, firstInit);

  // A 401/403 is the only signal we treat as a stale-claim candidate. Anything
  // else (5xx, offline, malformed body) is a real failure and must not be masked
  // by a token refresh that cannot help it.
  if (response.status === 401 || response.status === 403) {
    const freshToken = await refreshIdTokenSingleFlight();
    if (freshToken && freshToken !== firstToken) {
      cancelUnreadResponseBody(response);
      // Re-issue the request with the refreshed credential. Body streams cannot
      // be reused, so re-send from the original init each time.
      response = await fetch(input, { ...requestInit, headers: buildHeaders(freshToken) });
    }
  }

  return response;
}

// Install fetch/XHR interceptor to rewrite /api/* calls to backend and attach Bearer auth
let interceptorInstalled = false;
let savedOriginalFetch: typeof window.fetch | null = null;

/**
 * Test-only hook to inject a deterministic Firebase ID token resolver without
 * requiring experimental Node ESM module mocking.
 */
export function _setIdTokenResolverForTesting(resolver: IdTokenResolver | null): void {
  activeIdTokenResolver = resolver ?? defaultResolveApiIdToken;
}

/**
 * Test-only hook to reset cached config, token state, and window.fetch patch
 * between isolated unit test cases.
 */
export function _resetApiFetchInterceptorForTesting(): void {
  if (typeof window !== 'undefined' && savedOriginalFetch) {
    window.fetch = savedOriginalFetch;
  }
  savedOriginalFetch = null;
  interceptorInstalled = false;
  cachedApiBaseUrl = null;
  cachedApiOrigin = null;
  cachedApiOriginPrefix = null;
  idTokenCache = null;
  idTokenCacheTs = 0;
  inFlightTokenRefresh = null;
  inFlightTokenRefreshSeq += 1;
  activeIdTokenResolver = defaultResolveApiIdToken;
}

export function installApiFetchInterceptor() {
  if (interceptorInstalled) return;
  if (typeof window === 'undefined') return;

  const { apiBase, apiOrigin, apiOriginPrefix } = getCachedApiConfig();
  interceptorInstalled = true;

  const attachBearerIfMissing = async (baseHeaders?: HeadersInit): Promise<Headers> => {
    const headers = new Headers(baseHeaders);
    if (!headers.has('Authorization')) {
      const token = await getCachedIdToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
    }
    const viewAsToken = getActiveViewAsToken();
    if (viewAsToken && !headers.has(VIEW_AS_HEADER_NAME)) {
      headers.set(VIEW_AS_HEADER_NAME, viewAsToken);
    }
    return headers;
  };

  // Patch fetch (always active for both same-origin and cross-origin deployments so
  // /api/* requests carry Firebase Bearer credentials even when apiBase is empty).
  const originalFetch = window.fetch.bind(window);
  savedOriginalFetch = window.fetch;

  const executeInterceptedApiFetch = async (
    apiPath: string,
    init?: RequestInit,
    requestInput?: Request,
  ): Promise<Response> => {
    const resolvedUrl = resolveApiUrl(apiPath);
    const isManaged = Boolean(init && managedApiFetchInits.has(init));
    const method = init?.method ?? requestInput?.method ?? 'GET';
    const signal = init?.signal ?? requestInput?.signal;

    let canReplay = !isNonReplayableBody(init?.body) && !(requestInput && requestInput.bodyUsed);
    let retryRequestClone: Request | null = null;
    if (requestInput && canReplay) {
      try {
        retryRequestClone = requestInput.clone();
      } catch {
        canReplay = false;
        retryRequestClone = null;
      }
    }

    const headers = await attachBearerIfMissing(init?.headers ?? requestInput?.headers);
    const usedAuthHeader = headers.get('Authorization');

    const sendRequest = (reqHeaders: Headers, useClone: boolean): Promise<Response> => {
      if (requestInput) {
        const sourceRequest = useClone ? retryRequestClone : requestInput;
        if (!sourceRequest) {
          return Promise.reject(new Error('Cannot replay consumed Request body'));
        }
        return originalFetch(new Request(resolvedUrl, { ...sourceRequest, headers: reqHeaders }), init);
      }
      return originalFetch(resolvedUrl, { ...init, headers: reqHeaders });
    };

    let response = await sendRequest(headers, false);

    // Single-flight 401 refresh and one-shot replay for non-managed /api/* requests.
    // Never retry 403 or 429, and never replay consumed/non-cloneable body streams.
    if (response.status === 401 && !isManaged) {
      const freshToken = await refreshIdTokenSingleFlight();
      const freshAuthHeader = freshToken ? `Bearer ${freshToken}` : null;
      if (freshToken && freshAuthHeader && freshAuthHeader !== usedAuthHeader && canReplay && !signal?.aborted) {
        cancelUnreadResponseBody(response);
        const retryHeaders = new Headers(init?.headers ?? requestInput?.headers);
        retryHeaders.set('Authorization', freshAuthHeader);
        const viewAsToken = getActiveViewAsToken();
        if (viewAsToken && !retryHeaders.has(VIEW_AS_HEADER_NAME)) {
          retryHeaders.set(VIEW_AS_HEADER_NAME, viewAsToken);
        }
        response = await sendRequest(retryHeaders, true);
      }
    }

    if (
      !isManaged &&
      (response.status === 401 ||
        response.status === 403 ||
        (response.status >= 500 && response.status < 600))
    ) {
      let onRetry: (() => void) | undefined;
      if (
        response.status >= 500 &&
        response.status < 600 &&
        isSafeIdempotentMethod(method) &&
        canReplay &&
        !signal?.aborted
      ) {
        onRetry = () => {
          if (requestInput) {
            if (!retryRequestClone) return;
            try {
              const nextClone = retryRequestClone.clone();
              const retryHeaders = new Headers(init?.headers ?? nextClone.headers);
              retryHeaders.delete('Authorization');
              void window.fetch(new Request(apiPath, { ...nextClone, headers: retryHeaders }), init).catch(() => {});
            } catch {
              // Ignore non-cloneable request on manual retry
            }
            return;
          }
          const retryHeaders = new Headers(init?.headers);
          retryHeaders.delete('Authorization');
          void window.fetch(apiPath, { ...init, headers: retryHeaders }).catch(() => {});
        };
      }
      reportApiInterceptorError(apiPath, response.status, Boolean(usedAuthHeader), onRetry);
    }

    return response;
  };

  window.fetch = function(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      if (typeof input === 'string') {
        // Early exits for performance
        if (input.startsWith('/api/')) {
          return executeInterceptedApiFetch(input, init);
        }
        if (apiOriginPrefix && input.startsWith(apiOriginPrefix)) {
          return executeInterceptedApiFetch(input.substring(apiOrigin!.length), init);
        }
        return originalFetch(input, init);
      } else if (input instanceof URL) {
        if (apiOrigin && input.origin === apiOrigin && input.pathname.startsWith('/api/')) {
          const relative = input.pathname + input.search + input.hash;
          return executeInterceptedApiFetch(relative, init);
        }
        return originalFetch(input, init);
      } else if (input instanceof Request) {
        const url = input.url;
        if (url.startsWith('/api/')) {
          return executeInterceptedApiFetch(url, init, input);
        }
        if (apiOriginPrefix && url.startsWith(apiOriginPrefix)) {
          return executeInterceptedApiFetch(url.substring(apiOrigin!.length), init, input);
        }
        return originalFetch(input, init);
      }
    } catch {
      // Fall through to original
    }
    return originalFetch(input, init);
  };
  
  // Patch XHR URL rewriting only when an explicit cross-origin apiBase is configured
  if (!apiBase || typeof XMLHttpRequest === 'undefined') return;

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ) {
    const callOriginal = (targetUrl: string | URL) =>
      async === undefined
        ? originalOpen.call(this, method, targetUrl, true)
        : originalOpen.call(this, method, targetUrl, async, username, password);
    try {
      if (typeof url === 'string') {
        if (url.startsWith('/api/')) {
          return callOriginal(resolveApiUrl(url));
        }
        if (apiOriginPrefix && url.startsWith(apiOriginPrefix)) {
          return callOriginal(resolveApiUrl(url.substring(apiOrigin!.length)));
        }
      } else if (url instanceof URL) {
        if (apiOrigin && url.origin === apiOrigin && url.pathname.startsWith('/api/')) {
          const relative = url.pathname + url.search + url.hash;
          return callOriginal(resolveApiUrl(relative));
        }
      }
    } catch {
      // Fall through
    }
    return callOriginal(url);
  };
}
