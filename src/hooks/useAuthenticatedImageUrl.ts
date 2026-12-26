/**
 * ============================================================
 * FILE: src/hooks/useAuthenticatedImageUrl.ts
 * PURPOSE:
 *   React hook that fetches authenticated `/api/*` binary image resources
 *   using Firebase Bearer credentials (`fetchWithAuthRetry`), converts the
 *   response to a browser `Blob` object URL, and automatically revokes the
 *   object URL when the URL changes or the component unmounts.
 *
 * RESPONSIBILITIES:
 *   - Detect `/api/*` (and same-origin `/api/*`) image URLs vs external URLs
 *   - Fetch protected binary images with `Authorization: Bearer <token>`
 *   - Create and expose an object URL (`URL.createObjectURL`) for `<img>` tags
 *   - Abort in-flight requests and call `URL.revokeObjectURL` on cleanup
 *   - Support an optional fallback URL when authentication or fetch fails
 *
 * ARCHITECTURE ROLE:
 *   Shared media-loading hook consumed by GoogleStreetView, StreetViewCard,
 *   and FeaturePopup so binary Street View proxies can enforce `requireAuth()`
 *   without breaking `<img>` rendering or leaking object URLs.
 *
 * KEY ELEMENTS:
 *   - isProtectedApiUrl
 *   - useAuthenticatedImageUrl
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *
 * DATA FLOW:
 *   Input:  Protected `/api/*` URL (or external URL / null) and optional fallbackUrl
 *   Output: { objectUrl, loading, error }
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for authenticated binary image loading across Street View widgets.
 *
 * AI AGENT NOTES:
 *   - Always revoke every created `URL.createObjectURL` handle on dependency change
 *     and component unmount to prevent browser memory leaks.
 * ============================================================
 */

import { useEffect, useState } from 'react';
import { fetchWithAuthRetry } from '@/utils/apiConfig';

export interface UseAuthenticatedImageUrlOptions {
  fallbackUrl?: string | null;
}

export interface UseAuthenticatedImageUrlResult {
  objectUrl: string | null;
  loading: boolean;
  error: string | null;
}

export function isProtectedApiUrl(url: string): boolean {
  if (url.startsWith('/api/')) return true;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return url.startsWith(`${window.location.origin}/api/`);
  }
  return false;
}

export function useAuthenticatedImageUrl(
  url: string | null | undefined,
  options?: UseAuthenticatedImageUrlOptions,
): UseAuthenticatedImageUrlResult {
  const fallbackUrl = options?.fallbackUrl ?? null;
  const isProtected = Boolean(url && isProtectedApiUrl(url));

  const [state, setState] = useState<UseAuthenticatedImageUrlResult>(() => ({
    objectUrl: !url ? null : isProtected ? null : url,
    loading: isProtected,
    error: null,
  }));

  useEffect(() => {
    if (!url) {
      setState({ objectUrl: null, loading: false, error: null });
      return;
    }

    if (!isProtectedApiUrl(url)) {
      setState({ objectUrl: url, loading: false, error: null });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let createdObjectUrl: string | null = null;

    setState({ objectUrl: null, loading: true, error: null });

    const loadImage = async () => {
      try {
        const response = await fetchWithAuthRetry(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Image request failed with HTTP ${response.status}`);
        }
        const blob = await response.blob();
        if (cancelled) return;
        createdObjectUrl = URL.createObjectURL(blob);
        setState({ objectUrl: createdObjectUrl, loading: false, error: null });
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : 'Failed to load authenticated image';
        setState({ objectUrl: fallbackUrl, loading: false, error: message });
      }
    };

    void loadImage();

    return () => {
      cancelled = true;
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
        createdObjectUrl = null;
      }
    };
  }, [url, fallbackUrl]);

  return state;
}
