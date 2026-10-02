/**
 * ============================================================
 * FILE: src/utils/apiConfig.ts
 * PURPOSE:
 *   Centralized API base URL resolver and browser fetch interceptor
 *   enabling seamless communication between the Firebase-hosted SPA
 *   (capewise-fd-dev.web.app) and the production backend API running
 *   on Azure App Service (capewise-fd-dev-api.azurewebsites.net).
 *
 * RESPONSIBILITIES:
 *   - Resolve VITE_API_BASE_URL from Vite environment variables.
 *   - Provide getApiBaseUrl() and resolveApiUrl() utilities.
 *   - Install an automatic browser fetch proxy interceptor that re-routes
 *     relative `/api/*` and same-origin `/api/*` calls to the configured
 *     production backend host.
 *   - Preserve same-origin behavior during local development when
 *     VITE_API_BASE_URL is unset.
 *
 * ARCHITECTURE ROLE:
 *   Bridge between frontend HTTP clients and the cross-origin backend API.
 *   Installed at browser bootstrap in src/main.tsx.
 *
 * KEY ELEMENTS:
 *   - getApiBaseUrl()
 *   - resolveApiUrl()
 *   - installApiFetchInterceptor()
 *
 * DEPENDENCIES:
 *   - import.meta.env.VITE_API_BASE_URL
 *
 * DATA FLOW:
 *   Input:
 *     Relative or same-origin API fetch URLs (e.g. '/api/proxy', '/api/gemini')
 *   Output:
 *     Fully-qualified backend URLs (e.g. 'https://capewise-fd-dev-api.azurewebsites.net/api/proxy')
 *
 * CHANGE NOTES:
 *   - Created to resolve the production Firebase Hosting -> Azure App Service backend gap.
 *   - Handles string URLs, relative paths, and Request objects.
 *   - 2026-09-09: Strictly return empty base URL when origin is localhost or 127.0.0.1
 *     so local dev hits the local Express server on port 3000 directly.
 *
 * AI AGENT NOTES:
 *   - In local development, localhost/127.0.0.1 always uses same-origin routes.
 * ============================================================
 */

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    // When running locally (dev or preview), rely on Vite proxy to localhost:3088
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
      return '';
    }
  }
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
  if (envUrl) {
    return String(envUrl).trim().replace(/\/+$/, '');
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base) return path;
  if (path.startsWith('http://') || path.startsWith('https://')) {
    if (typeof window !== 'undefined' && path.startsWith(window.location.origin + '/api/')) {
      return path.replace(window.location.origin, base);
    }
    return path;
  }
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

let interceptorInstalled = false;

export function installApiFetchInterceptor(): void {
  if (interceptorInstalled || typeof window === 'undefined') return;
  const base = getApiBaseUrl();
  if (!base) return;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let resolvedInput: RequestInfo | URL = input;

    if (typeof input === 'string') {
      if (input.startsWith('/api/')) {
        resolvedInput = `${base}${input}`;
      } else if (input.startsWith(window.location.origin + '/api/')) {
        resolvedInput = input.replace(window.location.origin, base);
      }
    } else if (input instanceof URL) {
      if (input.pathname.startsWith('/api/') && input.origin === window.location.origin) {
        resolvedInput = new URL(`${base}${input.pathname}${input.search}`);
      }
    } else if (typeof Request !== 'undefined' && input instanceof Request) {
      try {
        const parsedUrl = new URL(input.url);
        if (parsedUrl.pathname.startsWith('/api/') && parsedUrl.origin === window.location.origin) {
          resolvedInput = new Request(`${base}${parsedUrl.pathname}${parsedUrl.search}`, input);
        }
      } catch {
        // Fallback to unmodified request if URL parsing fails
      }
    }

    return originalFetch(resolvedInput, init);
  };

  interceptorInstalled = true;
  console.info(`[API] Cross-origin API fetch interceptor active -> ${base}`);
}
