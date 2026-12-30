/**
 * ============================================================
 * FILE: src/services/branding/clientBranding.ts
 * PURPOSE:
 *   Client-side fetcher, composite-session cache, and reactive React hook
 *   for resolving active tenant branding from GET /api/tenants/branding for
 *   browser PDF and printable report generators.
 *
 * RESPONSIBILITIES:
 *   - Derive a composite session key (`${uid}:${tenantId}:${impersonationSessionId}`)
 *     from live Firebase ID token claims
 *   - Scope in-memory cache entries and in-flight request deduplication by
 *     composite session key, rejecting late writes from invalidated or
 *     superseded sessions
 *   - Expose useTenantBranding() subscribed to active auth and impersonation
 *     state so mounted components refresh automatically on session transitions
 *   - Always fall back safely to canonical CapeWise branding when
 *     unauthenticated, offline, or non-enterprise
 *   - Load Firebase lazily via `@/lib/firebaseLazy` to keep `vendor-firebase`
 *     out of public route bundles
 *
 * ARCHITECTURE ROLE:
 *   Browser-side adapter connecting TenantSettingsPage saves, session
 *   transitions (TenantSwitcher, ImpersonationContext, AuthContext), and
 *   client-side PDF / printable report exports.
 *
 * KEY ELEMENTS:
 *   - fetchActiveTenantBranding
 *   - invalidateTenantBrandingCache
 *   - useTenantBranding
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/contexts/ImpersonationContext (useOptionalImpersonation)
 *   - @/lib/firebaseLazy (getLoadedFirebaseModule, loadFirebaseModule)
 *   - ./brandingCacheStore
 *   - ./pdfBrandingAdapter (resolvePdfBranding)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Keyed cache and in-flight deduplication by composite
 *     `${uid}:${tenantId}:${impersonationSessionId}` derived from live token
 *     claims, added generation + active-session verification before cache
 *     writes, switched to lazy Firebase loading, and subscribed
 *     useTenantBranding() to auth and impersonation state.
 *   - 2026-12-26: Created client-side branding loader and React hook.
 * ============================================================
 */

import { useEffect, useState } from 'react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useOptionalImpersonation } from '@/contexts/ImpersonationContext';
import { getLoadedFirebaseModule, loadFirebaseModule } from '@/lib/firebaseLazy';
import {
  deleteInflightBrandingRequest,
  getBrandingCacheEntry,
  getBrandingCacheGeneration,
  getInflightBrandingRequest,
  invalidateTenantBrandingCache,
  setBrandingCacheEntry,
  setInflightBrandingRequest,
} from './brandingCacheStore';
import { resolvePdfBranding } from './pdfBrandingAdapter';
import type { ResolvedPdfBranding, TenantBrandingConfig } from './types';

import { apiFetch } from '@/lib/apiClient';

export { invalidateTenantBrandingCache };

const CACHE_TTL_MS = 60_000;

interface FirebaseLikeUser {
  uid: string;
  getIdToken?: (forceRefresh?: boolean) => Promise<string>;
  getIdTokenResult?: (forceRefresh?: boolean) => Promise<{
    token?: string;
    claims?: Record<string, unknown>;
  }>;
}

interface ActiveSessionContext {
  sessionKey: string;
  currentUser: FirebaseLikeUser | null;
  prefetchedToken: string | null;
}

function readClaimString(
  claims: Record<string, unknown> | null | undefined,
  key: string
): string | null {
  if (!claims) return null;
  const value = claims[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function decodeJwtPayloadClaims(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : null;
    if (!jsonStr) return null;
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function buildBrandingSessionKey(
  uid: string,
  claims: Record<string, unknown> | null | undefined
): string {
  const tenantId = readClaimString(claims, 'tenantId') ?? 'none';
  const impersonationSessionId =
    readClaimString(claims, 'impersonationSessionId') ??
    readClaimString(claims, 'impersonatedBy') ??
    readClaimString(claims, 'impersonatingAdminUid') ??
    'none';
  return `${uid}:${tenantId}:${impersonationSessionId}`;
}

async function resolveCurrentFirebaseUser(
  allowLazyLoad: boolean
): Promise<FirebaseLikeUser | null> {
  const loaded = getLoadedFirebaseModule();
  if (loaded) {
    return (loaded.auth?.currentUser as FirebaseLikeUser | null) ?? null;
  }
  if (!allowLazyLoad) {
    return null;
  }
  try {
    const mod = await loadFirebaseModule();
    return (mod.auth?.currentUser as FirebaseLikeUser | null) ?? null;
  } catch {
    return null;
  }
}

async function resolveActiveSessionContext(options?: {
  getIdToken?: () => Promise<string | null>;
  forceRefresh?: boolean;
}): Promise<ActiveSessionContext | null> {
  const currentUser = await resolveCurrentFirebaseUser(!options?.getIdToken);

  if (currentUser?.uid) {
    let claims: Record<string, unknown> | null = null;
    let tokenFromResult: string | null = null;

    if (typeof currentUser.getIdTokenResult === 'function') {
      try {
        const result = await currentUser.getIdTokenResult();
        claims = (result?.claims as Record<string, unknown> | undefined) ?? null;
        tokenFromResult = typeof result?.token === 'string' ? result.token : null;
      } catch {
        claims = null;
      }
    }

    return {
      sessionKey: buildBrandingSessionKey(currentUser.uid, claims),
      currentUser,
      prefetchedToken: tokenFromResult,
    };
  }

  if (options?.getIdToken) {
    try {
      const injectedToken = await options.getIdToken();
      if (!injectedToken) {
        return null;
      }
      const jwtClaims = decodeJwtPayloadClaims(injectedToken);
      const uid =
        readClaimString(jwtClaims, 'user_id') ??
        readClaimString(jwtClaims, 'sub') ??
        'injected';
      return {
        sessionKey: buildBrandingSessionKey(uid, jwtClaims),
        currentUser: null,
        prefetchedToken: injectedToken,
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function fetchActiveTenantBranding(options?: {
  getIdToken?: () => Promise<string | null>;
  forceRefresh?: boolean;
}): Promise<ResolvedPdfBranding> {
  const defaultBranding = resolvePdfBranding(null);
  const sessionCtx = await resolveActiveSessionContext(options);

  if (!sessionCtx) {
    return defaultBranding;
  }

  const { sessionKey, currentUser, prefetchedToken } = sessionCtx;
  const cached = getBrandingCacheEntry(sessionKey);

  if (!options?.forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.branding;
  }

  const existingInflight = getInflightBrandingRequest(sessionKey);
  if (!options?.forceRefresh && existingInflight) {
    return existingInflight;
  }

  const requestGeneration = getBrandingCacheGeneration();

  const run = async (): Promise<ResolvedPdfBranding> => {
    try {
      const idToken = options?.getIdToken
        ? prefetchedToken ?? (await options.getIdToken())
        : typeof currentUser?.getIdToken === 'function'
          ? await currentUser.getIdToken()
          : prefetchedToken;

      if (!idToken || typeof fetch !== 'function') {
        return defaultBranding;
      }

      const res = await apiFetch('/api/tenants/branding', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!res.ok) {
        return defaultBranding;
      }

      const payload = (await res.json().catch(() => null)) as {
        branding?: Partial<TenantBrandingConfig>;
        enterpriseEligible?: boolean;
      } | null;

      const resolved = resolvePdfBranding(payload?.branding ?? null, {
        enterpriseEligible: payload?.enterpriseEligible !== false,
      });

      if (getBrandingCacheGeneration() === requestGeneration) {
        const liveSessionCtx = await resolveActiveSessionContext(options);
        if (liveSessionCtx && liveSessionCtx.sessionKey === sessionKey) {
          setBrandingCacheEntry({
            sessionKey,
            branding: resolved,
            fetchedAt: Date.now(),
          });
        }
      }

      return resolved;
    } catch {
      return defaultBranding;
    } finally {
      deleteInflightBrandingRequest(sessionKey, requestPromise);
    }
  };

  const requestPromise = run();
  setInflightBrandingRequest(sessionKey, requestPromise);
  return requestPromise;
}

export function useTenantBranding(
  explicitBranding?: ResolvedPdfBranding | Partial<TenantBrandingConfig> | null
): ResolvedPdfBranding {
  const authCtx = useOptionalAuth();
  const impersonationCtx = useOptionalImpersonation();
  const hasAuthProvider = authCtx !== null;
  const userUid = authCtx?.user?.uid ?? null;
  const tenantId =
    typeof authCtx?.claims?.tenantId === 'string' && authCtx.claims.tenantId.trim()
      ? authCtx.claims.tenantId.trim()
      : null;
  const isImpersonating = impersonationCtx?.isImpersonating ?? false;
  const impersonatingAdminUid = impersonationCtx?.impersonatingAdminUid ?? null;

  const hasExplicitBranding = Boolean(explicitBranding);
  const [fetchedBranding, setFetchedBranding] = useState<ResolvedPdfBranding>(() =>
    resolvePdfBranding(explicitBranding ?? null)
  );

  useEffect(() => {
    if (hasExplicitBranding) {
      return;
    }

    if (hasAuthProvider && !userUid) {
      setFetchedBranding(resolvePdfBranding(null));
      return;
    }

    let cancelled = false;
    setFetchedBranding(resolvePdfBranding(null));

    void fetchActiveTenantBranding().then((resolved) => {
      if (!cancelled) {
        setFetchedBranding(resolved);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [hasExplicitBranding, hasAuthProvider, userUid, tenantId, isImpersonating, impersonatingAdminUid]);

  return explicitBranding ? resolvePdfBranding(explicitBranding) : fetchedBranding;
}
