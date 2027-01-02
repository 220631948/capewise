/**
 * ============================================================
 * FILE: src/utils/mapsMediaAuth.ts
 * PURPOSE:
 *   Client-side helper and React hook for requesting and caching
 *   short-lived HMAC-signed media tokens from POST /api/maps/media-token
 *   so native <img> and tile URLs authenticate without placing Firebase
 *   ID tokens in query strings and while preserving browser HTTP caching.
 *
 * RESPONSIBILITIES:
 *   - Request scoped HMAC media tokens via authenticated fetch
 *   - Cache tokens in memory per scope with pre-expiry refresh buffer
 *   - Deduplicate concurrent in-flight token requests per scope
 *   - Append `mediaToken` query parameter safely to relative or absolute URLs
 *   - Expose `useMapsMediaToken(scope)` hook for React components
 *
 * ARCHITECTURE ROLE:
 *   Consumed by StreetViewCard, GoogleStreetView, and FeaturePopup when
 *   constructing <img src="/api/streetview/static?..."> URLs.
 *
 * KEY ELEMENTS:
 *   - MapsMediaScope
 *   - getMapsMediaToken, appendMediaToken, clearMapsMediaTokenCache
 *   - useMapsMediaToken
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - browser fetch (intercepted by installApiFetchInterceptor for Bearer auth)
 *
 * DATA FLOW:
 *   Input:  MapsMediaScope ('streetview:static' | 'maps:tiles' | 'maps:places:photo')
 *   Output: Short-lived HMAC token string or null when unauthenticated/unavailable.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Resolved media URLs via resolveApiUrl() inside appendMediaToken()
 *     so native <img> requests target the active Azure API origin on Firebase Hosting.
 *   - 2026-12-26: Created to support HMAC-signed binary media proxy URLs
 *     while keeping Firebase ID tokens strictly in Authorization headers.
 *
 * AI AGENT NOTES:
 *   - Never place Firebase ID tokens in URL query parameters.
 * ============================================================
 */

import { useEffect, useState } from 'react';
import { resolveApiUrl } from '@/utils/apiConfig';

export type MapsMediaScope = 'streetview:static' | 'maps:tiles' | 'maps:places:photo';

interface CachedMediaToken {
  token: string;
  expiresAtMs: number;
}

const REFRESH_BUFFER_MS = 60_000; // Refresh 60s before expiry
const tokenCache = new Map<MapsMediaScope, CachedMediaToken>();
const inFlightRequests = new Map<MapsMediaScope, Promise<string | null>>();

export function clearMapsMediaTokenCache(): void {
  tokenCache.clear();
  inFlightRequests.clear();
}

export async function getMapsMediaToken(scope: MapsMediaScope): Promise<string | null> {
  const cached = tokenCache.get(scope);
  if (cached && cached.expiresAtMs - Date.now() > REFRESH_BUFFER_MS) {
    return cached.token;
  }

  const existing = inFlightRequests.get(scope);
  if (existing) {
    return existing;
  }

  const request = (async (): Promise<string | null> => {
    try {
      const response = await fetch('/api/maps/media-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as {
        token?: unknown;
        expiresAt?: unknown;
        expiresInSeconds?: unknown;
      };
      if (typeof data.token !== 'string' || !data.token.trim()) {
        return null;
      }
      const parsedExpiry =
        typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : Number.NaN;
      const ttlMs =
        typeof data.expiresInSeconds === 'number' && Number.isFinite(data.expiresInSeconds)
          ? data.expiresInSeconds * 1000
          : 5 * 60 * 1000;
      const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + ttlMs;
      tokenCache.set(scope, { token: data.token, expiresAtMs });
      return data.token;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(scope);
    }
  })();

  inFlightRequests.set(scope, request);
  return request;
}

export function appendMediaToken(url: string, token: string | null): string {
  const resolvedUrl = resolveApiUrl(url);
  if (!token) return resolvedUrl;
  const separator = resolvedUrl.includes('?') ? '&' : '?';
  return `${resolvedUrl}${separator}mediaToken=${encodeURIComponent(token)}`;
}

export function useMapsMediaToken(scope: MapsMediaScope): {
  token: string | null;
  loading: boolean;
} {
  const cached = tokenCache.get(scope);
  const initialToken =
    cached && cached.expiresAtMs - Date.now() > REFRESH_BUFFER_MS ? cached.token : null;

  const [token, setToken] = useState<string | null>(initialToken);
  const [loading, setLoading] = useState<boolean>(initialToken === null);

  useEffect(() => {
    let cancelled = false;
    const current = tokenCache.get(scope);
    if (current && current.expiresAtMs - Date.now() > REFRESH_BUFFER_MS) {
      setToken(current.token);
      setLoading(false);
      return;
    }

    setLoading(true);
    void getMapsMediaToken(scope).then((resolved) => {
      if (!cancelled) {
        setToken(resolved);
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [scope]);

  return { token, loading };
}
