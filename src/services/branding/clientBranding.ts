/**
 * ============================================================
 * FILE: src/services/branding/clientBranding.ts
 * PURPOSE:
 *   Client-side fetcher, cache, and React hook for resolving active tenant
 *   branding from GET /api/tenants/branding for browser PDF and printable
 *   report generators.
 *
 * RESPONSIBILITIES:
 *   - Fetch authenticated tenant branding configuration from /api/tenants/branding
 *   - Cache resolved branding in memory with explicit invalidation on save
 *   - Expose useTenantBranding() hook for printable React report components
 *   - Always fall back safely to canonical CapeWise branding when unauthenticated or offline
 *
 * ARCHITECTURE ROLE:
 *   Browser-side adapter connecting TenantSettingsPage saves with client-side
 *   PDF exports (pdfGenerator, PropertyPDFReport, DealMemoPDFReport, dossierPdfService).
 *
 * KEY ELEMENTS:
 *   - fetchActiveTenantBranding
 *   - invalidateTenantBrandingCache
 *   - useTenantBranding
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - @/lib/firebase (auth)
 *   - ./pdfBrandingAdapter (resolvePdfBranding)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created client-side branding loader and React hook.
 * ============================================================
 */

import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { resolvePdfBranding } from './pdfBrandingAdapter';
import type { ResolvedPdfBranding, TenantBrandingConfig } from './types';

import { apiFetch } from '@/lib/apiClient';
interface BrandingCacheEntry {
  uid: string;
  branding: ResolvedPdfBranding;
  fetchedAt: number;
}

const CACHE_TTL_MS = 60_000;
let brandingCache: BrandingCacheEntry | null = null;
let inflightRequest: Promise<ResolvedPdfBranding> | null = null;

export function invalidateTenantBrandingCache(): void {
  brandingCache = null;
  inflightRequest = null;
}

export async function fetchActiveTenantBranding(options?: {
  getIdToken?: () => Promise<string | null>;
  forceRefresh?: boolean;
}): Promise<ResolvedPdfBranding> {
  const defaultBranding = resolvePdfBranding(null);
  const currentUser = auth?.currentUser ?? null;
  const uid = currentUser?.uid ?? (options?.getIdToken ? 'injected' : '');

  if (!uid) {
    return defaultBranding;
  }

  if (
    !options?.forceRefresh &&
    brandingCache &&
    brandingCache.uid === uid &&
    Date.now() - brandingCache.fetchedAt < CACHE_TTL_MS
  ) {
    return brandingCache.branding;
  }

  if (!options?.forceRefresh && inflightRequest) {
    return inflightRequest;
  }

  const run = async (): Promise<ResolvedPdfBranding> => {
    try {
      const idToken = options?.getIdToken
        ? await options.getIdToken()
        : typeof currentUser?.getIdToken === 'function'
          ? await currentUser.getIdToken()
          : null;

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

      brandingCache = {
        uid,
        branding: resolved,
        fetchedAt: Date.now(),
      };
      return resolved;
    } catch {
      return defaultBranding;
    } finally {
      inflightRequest = null;
    }
  };

  inflightRequest = run();
  return inflightRequest;
}

export function useTenantBranding(
  explicitBranding?: ResolvedPdfBranding | Partial<TenantBrandingConfig> | null
): ResolvedPdfBranding {
  const [fetchedBranding, setFetchedBranding] = useState<ResolvedPdfBranding>(() =>
    resolvePdfBranding(explicitBranding ?? null)
  );

  useEffect(() => {
    if (explicitBranding) {
      setFetchedBranding(resolvePdfBranding(explicitBranding));
      return;
    }

    let cancelled = false;
    void fetchActiveTenantBranding().then((resolved) => {
      if (!cancelled) {
        setFetchedBranding(resolved);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [explicitBranding]);

  return explicitBranding ? resolvePdfBranding(explicitBranding) : fetchedBranding;
}
