/*
 * FILE: src/utils/apiConfig.ts
 * PURPOSE: Central API base URL resolver and fetch/XHR interceptor for dev/prod routing.
 * LAST-VERIFIED: 2026-10-31
 * CHANGE NOTES:
 *   - 2026-12-27: Attached x-request-id, W3C traceparent, and Sentry trace headers
 *     (sentry-trace, baggage) on /api/* requests inside installApiFetchInterceptor
 *     for end-to-end SPA -> Express -> Sentry correlation.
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

import { getTraceData } from '@sentry/react';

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
async function resolveApiIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken(forceRefresh)) ?? null;
  } catch {
    return null;
  }
}

// Add the Firebase ID token as a Bearer token on authenticated /api/* calls.
function withAuthHeader(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  if (idTokenCache) headers.set('Authorization', `Bearer ${idTokenCache}`);
  return { ...init, headers };
}

// Cache the ID token briefly to avoid repeated getIdToken() calls within a session.
let idTokenCache: string | null = null;
let idTokenCacheTs = 0;
const ID_TOKEN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function setCachedIdToken(token: string): void {
  idTokenCache = token;
  idTokenCacheTs = Date.now();
}

async function getCachedIdToken(): Promise<string | null> {
  const now = Date.now();
  if (idTokenCache && now - idTokenCacheTs < ID_TOKEN_CACHE_TTL_MS) {
    return idTokenCache;
  }
  const token = await resolveApiIdToken();
  idTokenCache = token;
  idTokenCacheTs = now;
  return token;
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
    return headers;
  };

  const firstToken = forceRefresh ? null : await getCachedIdToken();
  let response = await fetch(input, { ...requestInit, headers: buildHeaders(firstToken) });

  // A 401/403 is the only signal we treat as a stale-claim candidate. Anything
  // else (5xx, offline, malformed body) is a real failure and must not be masked
  // by a token refresh that cannot help it.
  if (response.status === 401 || response.status === 403) {
    const freshToken = await resolveApiIdToken(true);
    if (freshToken && freshToken !== firstToken) {
      // The forced token is now the credential we hold; write it back into the
      // shared cache. Without this the next ordinary getCachedIdToken() replays
      // the stale token inside its 5-minute TTL, so every subsequent admin call
      // pays its own 403-and-retry round trip.
      setCachedIdToken(freshToken);
      // Re-issue the request with the refreshed credential. Body streams cannot
      // be reused, so re-send from the original init each time.
      response = await fetch(input, { ...requestInit, headers: buildHeaders(freshToken) });
    }
  }

  return response;
}

const SENTRY_TRACE_RE = /^([0-9a-f]{32})-([0-9a-f]{16})(?:-([01]))?$/i;

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateRequestId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req-${randomHex(16)}`;
}

export function traceparentFromSentryTrace(sentryTrace?: string): string | null {
  if (!sentryTrace) return null;
  const match = SENTRY_TRACE_RE.exec(sentryTrace.trim());
  if (!match) return null;
  const [, traceId, spanId, sampled] = match;
  const flags = sampled === '0' ? '00' : '01';
  return `00-${traceId.toLowerCase()}-${spanId.toLowerCase()}-${flags}`;
}

export function generateW3cTraceparent(): string {
  return `00-${randomHex(16)}-${randomHex(8)}-01`;
}

export interface TraceHeaderProvider {
  (): { 'sentry-trace'?: string; baggage?: string };
}

/**
 * Attach distributed correlation headers (`x-request-id`, W3C `traceparent`,
 * and Sentry `sentry-trace` / `baggage`) without overwriting caller-supplied values.
 */
export function attachCorrelationHeaders(
  headers: Headers,
  traceDataProvider: TraceHeaderProvider = () => getTraceData(),
): Headers {
  if (!headers.has('x-request-id')) {
    headers.set('x-request-id', generateRequestId());
  }

  let sentryTrace: string | undefined;
  let baggage: string | undefined;
  try {
    const traceData = traceDataProvider();
    sentryTrace = traceData?.['sentry-trace']?.trim() || undefined;
    baggage = traceData?.baggage?.trim() || undefined;
  } catch {
    // Tracing headers are best-effort; never block API requests.
  }

  if (sentryTrace && !headers.has('sentry-trace')) {
    headers.set('sentry-trace', sentryTrace);
  }
  if (baggage && !headers.has('baggage')) {
    headers.set('baggage', baggage);
  }
  if (!headers.has('traceparent')) {
    const derived = traceparentFromSentryTrace(headers.get('sentry-trace') ?? sentryTrace);
    headers.set('traceparent', derived ?? generateW3cTraceparent());
  }

  return headers;
}

// Install fetch/XHR interceptor to rewrite /api/* calls to backend and attach Bearer auth
let interceptorInstalled = false;
export function installApiFetchInterceptor() {
  if (interceptorInstalled) return;
  if (typeof window === 'undefined') return;
  
  const { apiBase, apiOrigin, apiOriginPrefix } = getCachedApiConfig();
  interceptorInstalled = true;

  const attachBearerIfMissing = async (baseHeaders?: HeadersInit): Promise<Headers> => {
    const headers = new Headers(baseHeaders);
    attachCorrelationHeaders(headers);
    if (!headers.has('Authorization')) {
      const token = await getCachedIdToken();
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
            return originalFetch(new Request(resolveApiUrl(url), { ...input, headers }), init);
          })();
        }
        if (apiOriginPrefix && url.startsWith(apiOriginPrefix)) {
          return (async () => {
            const headers = await attachBearerIfMissing(init?.headers ?? input.headers);
            return originalFetch(new Request(resolveApiUrl(url.substring(apiOrigin!.length)), { ...input, headers }), init);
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
  if (!apiBase) return;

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
