/**
 * ============================================================
 * FILE: src/services/branding/clientBranding.ts
 * PURPOSE:
 *   Stateless client-side HTTP fetcher and value-equality utilities for
 *   resolving active tenant branding from GET /api/tenants/branding.
 *
 * RESPONSIBILITIES:
 *   - Fetch authenticated tenant branding configuration from /api/tenants/branding
 *     with AbortSignal support and zero module-level mutable state
 *   - Fall back safely to canonical CapeWise branding when unauthenticated,
 *     aborted, offline, or when the request fails
 *   - Provide value-equality comparison for ResolvedPdfBranding memoization
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-side transport adapter consumed by TenantBrandingProvider
 *   (src/contexts/TenantBrandingContext.tsx). All session-scoped caching,
 *   in-flight deduplication, and request cancellation live in the React provider.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_DEFAULT_BRANDING
 *   - fetchTenantBranding
 *   - areResolvedPdfBrandingsEqual
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - ./pdfBrandingAdapter (resolvePdfBranding)
 *   - ./types (BrandingResolvedColors, ResolvedPdfBranding, TenantBrandingConfig)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed module-level brandingCache, inflightRequest,
 *     invalidateTenantBrandingCache, and standalone useTenantBranding hook;
 *     moved session-scoped state and AbortController lifecycle into
 *     TenantBrandingProvider (src/contexts/TenantBrandingContext.tsx).
 *   - 2026-12-26: Created client-side branding loader and React hook.
 * ============================================================
 */

import { auth } from '@/lib/firebase';
import { resolvePdfBranding } from './pdfBrandingAdapter';
import type {
  BrandingResolvedColors,
  ResolvedPdfBranding,
  TenantBrandingConfig,
} from './types';

export const CANONICAL_DEFAULT_BRANDING: ResolvedPdfBranding = resolvePdfBranding(null);

export interface FetchTenantBrandingOptions {
  getIdToken?: () => Promise<string | null>;
  signal?: AbortSignal;
}

function areColorsEqual(a: BrandingResolvedColors, b: BrandingResolvedColors): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b;
}

function areBytesEqual(a?: Uint8Array | null, b?: Uint8Array | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function areResolvedPdfBrandingsEqual(
  a: ResolvedPdfBranding,
  b: ResolvedPdfBranding
): boolean {
  if (a === b) return true;
  return (
    a.isWhiteLabeled === b.isWhiteLabeled &&
    a.displayName === b.displayName &&
    a.displayNameUpper === b.displayNameUpper &&
    a.badgeText === b.badgeText &&
    a.primaryColorHex === b.primaryColorHex &&
    a.secondaryColorHex === b.secondaryColorHex &&
    a.logoUrl === b.logoUrl &&
    a.customDisclaimer === b.customDisclaimer &&
    a.filenamePrefix === b.filenamePrefix &&
    areColorsEqual(a.primaryRgb, b.primaryRgb) &&
    areColorsEqual(a.primaryDarkRgb, b.primaryDarkRgb) &&
    areColorsEqual(a.primaryOnColorRgb, b.primaryOnColorRgb) &&
    areColorsEqual(a.primaryOnColorMutedRgb, b.primaryOnColorMutedRgb) &&
    areColorsEqual(a.primaryDarkOnColorRgb, b.primaryDarkOnColorRgb) &&
    areColorsEqual(a.primaryDarkOnColorMutedRgb, b.primaryDarkOnColorMutedRgb) &&
    areColorsEqual(a.headerTextRgb, b.headerTextRgb) &&
    areColorsEqual(a.headerSubtextRgb, b.headerSubtextRgb) &&
    areColorsEqual(a.darkHeaderTextRgb, b.darkHeaderTextRgb) &&
    areColorsEqual(a.darkHeaderSubtextRgb, b.darkHeaderSubtextRgb) &&
    areBytesEqual(a.logoPngBytes, b.logoPngBytes)
  );
}

export async function fetchTenantBranding(
  options?: FetchTenantBrandingOptions
): Promise<ResolvedPdfBranding> {
  if (options?.signal?.aborted) {
    return CANONICAL_DEFAULT_BRANDING;
  }

  const currentUser = auth?.currentUser ?? null;

  try {
    const idToken = options?.getIdToken
      ? await options.getIdToken()
      : typeof currentUser?.getIdToken === 'function'
        ? await currentUser.getIdToken()
        : null;

    if (options?.signal?.aborted || !idToken || typeof fetch !== 'function') {
      return CANONICAL_DEFAULT_BRANDING;
    }

    const res = await fetch('/api/tenants/branding', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: options?.signal,
    });

    if (options?.signal?.aborted || !res.ok) {
      return CANONICAL_DEFAULT_BRANDING;
    }

    const payload = (await res.json().catch(() => null)) as {
      branding?: Partial<TenantBrandingConfig>;
      enterpriseEligible?: boolean;
    } | null;

    if (options?.signal?.aborted) {
      return CANONICAL_DEFAULT_BRANDING;
    }

    return resolvePdfBranding(payload?.branding ?? null, {
      enterpriseEligible: payload?.enterpriseEligible !== false,
    });
  } catch {
    return CANONICAL_DEFAULT_BRANDING;
  }
}
