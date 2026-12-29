/*
 * FILE: src/utils/apiConfig.ts
 * PURPOSE: Central API base URL resolver and fetch/XHR interceptor for dev/prod routing.
 * LAST-VERIFIED: 2026-10-31
 * CHANGE NOTES:
 *   - 2026-12-28: Removed the separate 5-minute module-level idTokenCache in favor of
 *     Firebase Auth's SDK-managed getIdToken(forceRefresh) lifecycle and exported
 *     clearIdTokenCache(). Fixed fetchWithAuthRetry({ forceRefresh: true }) to eagerly
 *     fetch and send a fresh token on the first attempt, and fixed Request cloning in
 *     installApiFetchInterceptor so POST/PUT/DELETE Request objects preserve method,
 *     headers, and body instead of spreading into bodyless GET requests.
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
import { getLoadedFirebaseModule } from '@/lib/firebaseLazy';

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

type IdTokenResolver = (forceRefresh?: boolean) => Promise<string | null>;

let customTokenResolverForTesting: IdTokenResolver | null = null;

/**
 * Test-only hook allowing unit tests to inject a deterministic token resolver
 * without eagerly bundling Firebase or requiring experimental ESM module mocks.
 */
export function __setApiIdTokenResolverForTesting(resolver: IdTokenResolver | null): void {
  customTokenResolverForTesting = resolver;
}

/**
 * Clears any loaded Firebase ID/access token caches synchronously.
 * Token caching is delegated to Firebase Auth's SDK-managed lifecycle rather
 * than a separate module-level TTL cache in apiConfig.ts.
 */
export function clearIdTokenCache(): void {
  getLoadedFirebaseModule()?.clearIdTokenCache();
}

// Lazy ID-token resolver for authenticated /api/* calls to the Azure backend.
// Delegates directly to Firebase Auth's SDK-managed getIdToken(forceRefresh)
// lifecycle; dynamic import avoids any module-load ordering or bundle issues.
async function resolveApiIdToken(forceRefresh = false): Promise<string | null> {
  try {
    if (customTokenResolverForTesting) {
      return (await customTokenResolverForTesting(forceRefresh)) ?? null;
    }
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken(forceRefresh)) ?? null;
  } catch {
    return null;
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
 * `forceRefresh` calls `resolveApiIdToken(true)` before the first attempt so
 * callers that know claims just changed send a newly minted Bearer token
 * immediately without paying a 403 retry round-trip.
 */
export async function fetchWithAuthRetry(
  input: string,
  init?: RequestInit & { forceRefresh?: boolean },
): Promise<Response> {
  const { forceRefresh, ...requestInit } = init ?? {};
  const buildHeaders = (token: string | null): Headers => {
    const headers = new Headers(requestInit.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  };

  const firstToken = await resolveApiIdToken(Boolean(forceRefresh));
  let response = await fetch(input, { ...requestInit, headers: buildHeaders(firstToken) });

  // A 401/403 is the only signal we treat as a stale-claim candidate. Anything
  // else (5xx, offline, malformed body) is a real failure and must not be masked
  // by a token refresh that cannot help it.
  if (response.status === 401 || response.status === 403) {
    const freshToken = await resolveApiIdToken(true);
    if (freshToken && freshToken !== firstToken) {
      // Re-issue the request with the refreshed credential. Body streams cannot
      // be reused, so re-send from the original init each time.
      response = await fetch(input, { ...requestInit, headers: buildHeaders(freshToken) });
    }
  }

  return response;
}

type RequestInitWithDuplex = RequestInit & { duplex?: 'half' };

function cloneRequestWithUrlAndHeaders(
  input: Request,
  rewrittenUrl: string,
  headers: Headers,
  init?: RequestInit,
): Request {
  const method = (init?.method ?? input.method).toUpperCase();
  const body = init?.body !== undefined ? init.body : input.body;
  const includeBody = method !== 'GET' && method !== 'HEAD' && body !== null && body !== undefined;

  const requestInit: RequestInitWithDuplex = {
    method,
    headers,
    mode: init?.mode ?? (input.mode === 'navigate' ? 'same-origin' : input.mode),
    credentials: init?.credentials ?? input.credentials,
    cache: init?.cache ?? input.cache,
    redirect: init?.redirect ?? input.redirect,
    referrer: init?.referrer ?? input.referrer,
    referrerPolicy: init?.referrerPolicy ?? input.referrerPolicy,
    integrity: init?.integrity ?? input.integrity,
    keepalive: init?.keepalive ?? input.keepalive,
    signal: init?.signal ?? input.signal,
  };

  if (includeBody) {
    requestInit.body = body;
    if (body === input.body) {
      requestInit.duplex = 'half';
    }
  }

  return new Request(rewrittenUrl, requestInit);
}

// Install fetch/XHR interceptor to rewrite /api/* calls to backend and attach Bearer auth
let interceptorInstalled = false;

/**
 * Test-only hook to reset cached interceptor state between unit test cases.
 */
export function __resetApiFetchInterceptorForTesting(): void {
  interceptorInstalled = false;
  cachedApiBaseUrl = null;
  cachedApiOrigin = null;
  cachedApiOriginPrefix = null;
}

export function installApiFetchInterceptor() {
  if (interceptorInstalled) return;
  if (typeof window === 'undefined') return;
  
  const { apiBase, apiOrigin, apiOriginPrefix } = getCachedApiConfig();
  interceptorInstalled = true;

  const attachBearerIfMissing = async (baseHeaders?: HeadersInit): Promise<Headers> => {
    const headers = new Headers(baseHeaders);
    if (!headers.has('Authorization')) {
      const token = await resolveApiIdToken(false);
      if (token) headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  };
  
  // Patch fetch (always active for both same-origin and cross-origin deployments so
  // /api/* requests carry Firebase Bearer credentials even when apiBase is empty).
  const originalFetch = window.fetch.bind(window);
  window.fetch = function(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      if (typeof input === 'string') {
        // Early exits for performance
        if (input.startsWith('/api/')) {
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers);
            return originalFetch(resolveApiUrl(input), { ...init, headers });
          })();
        }
        if (apiOriginPrefix && input.startsWith(apiOriginPrefix)) {
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers);
            return originalFetch(resolveApiUrl(input.substring(apiOrigin!.length)), { ...init, headers });
          })();
        }
        return originalFetch(input, init);
      } else if (input instanceof URL) {
        if (apiOrigin && input.origin === apiOrigin && input.pathname.startsWith('/api/')) {
          const relative = input.pathname + input.search + input.hash;
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers);
            return originalFetch(resolveApiUrl(relative), { ...init, headers });
          })();
        }
        return originalFetch(input, init);
      } else if (input instanceof Request) {
        const url = input.url;
        if (url.startsWith('/api/')) {
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers ?? input.headers);
            return originalFetch(cloneRequestWithUrlAndHeaders(input, resolveApiUrl(url), headers, init));
          })();
        }
        if (apiOriginPrefix && url.startsWith(apiOriginPrefix)) {
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers ?? input.headers);
            const rewrittenUrl = resolveApiUrl(url.substring(apiOrigin!.length));
            return originalFetch(cloneRequestWithUrlAndHeaders(input, rewrittenUrl, headers, init));
          })();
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
  XMLHttpRequest.prototype.open = function(method: string, url: string | URL, ...rest: any[]) {
    try {
      if (typeof url === 'string') {
        if (url.startsWith('/api/')) {
          return originalOpen.apply(this, [method, resolveApiUrl(url), ...rest] as any);
        }
        if (apiOriginPrefix && url.startsWith(apiOriginPrefix)) {
          return originalOpen.apply(this, [method, resolveApiUrl(url.substring(apiOrigin!.length)), ...rest] as any);
        }
      } else if (url instanceof URL) {
        if (apiOrigin && url.origin === apiOrigin && url.pathname.startsWith('/api/')) {
          const relative = url.pathname + url.search + url.hash;
          return originalOpen.apply(this, [method, resolveApiUrl(relative), ...rest] as any);
        }
      }
    } catch (e) {
      // Fall through
    }
    return originalOpen.apply(this, [method, url, ...rest] as any);
  };
}
