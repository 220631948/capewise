/**
 * ============================================================
 * FILE: src/services/branding/brandingCacheStore.ts
 * PURPOSE:
 *   Zero-dependency in-memory cache and in-flight request registry for
 *   client-side tenant branding resolution, keyed by composite session
 *   identity (`${uid}:${tenantId}:${impersonationSessionId}`).
 *
 * RESPONSIBILITIES:
 *   - Store resolved tenant branding entries keyed by composite session key
 *   - Track in-flight fetch promises per composite session key
 *   - Maintain a monotonic cache generation counter to reject late writes
 *     from invalidated or superseded sessions
 *   - Expose invalidateTenantBrandingCache() without importing Firebase,
 *     React, or UI modules so eager global providers stay lean
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf state module imported by AuthContext, ImpersonationContext,
 *   and clientBranding to prevent circular imports and keep vendor-firebase
 *   out of public landing page bundles.
 *
 * KEY ELEMENTS:
 *   - BrandingCacheEntry
 *   - invalidateTenantBrandingCache
 *   - getBrandingCacheEntry / setBrandingCacheEntry
 *   - getInflightBrandingRequest / setInflightBrandingRequest / deleteInflightBrandingRequest
 *   - getBrandingCacheGeneration
 *
 * DEPENDENCIES:
 *   - ./types (type-only: ResolvedPdfBranding)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created keyed branding cache store with generation guard
 *     for strict multi-tenant session isolation.
 * ============================================================
 */

import type { ResolvedPdfBranding } from './types';

export interface BrandingCacheEntry {
  sessionKey: string;
  branding: ResolvedPdfBranding;
  fetchedAt: number;
}

const brandingCache = new Map<string, BrandingCacheEntry>();
const inflightRequests = new Map<string, Promise<ResolvedPdfBranding>>();
let cacheGeneration = 0;

export function invalidateTenantBrandingCache(): void {
  cacheGeneration += 1;
  brandingCache.clear();
  inflightRequests.clear();
}

export function getBrandingCacheGeneration(): number {
  return cacheGeneration;
}

export function getBrandingCacheEntry(sessionKey: string): BrandingCacheEntry | null {
  return brandingCache.get(sessionKey) ?? null;
}

export function setBrandingCacheEntry(entry: BrandingCacheEntry): void {
  brandingCache.set(entry.sessionKey, entry);
}

export function getInflightBrandingRequest(
  sessionKey: string
): Promise<ResolvedPdfBranding> | null {
  return inflightRequests.get(sessionKey) ?? null;
}

export function setInflightBrandingRequest(
  sessionKey: string,
  promise: Promise<ResolvedPdfBranding>
): void {
  inflightRequests.set(sessionKey, promise);
}

export function deleteInflightBrandingRequest(
  sessionKey: string,
  promise: Promise<ResolvedPdfBranding>
): void {
  if (inflightRequests.get(sessionKey) === promise) {
    inflightRequests.delete(sessionKey);
  }
}
