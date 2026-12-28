/**
 * ============================================================
 * FILE: src/services/branding/enterpriseEligibility.ts
 * PURPOSE:
 *   Server-side helpers to determine whether a tenant is eligible for
 *   Enterprise white-label branding removal and to resolve authoritative
 *   server-side PDF branding from TenantBrandingStore.
 *
 * RESPONSIBILITIES:
 *   - Check /subscriptions/{tenantId} and /tenants/{tenantId} for Enterprise tier
 *   - Combine /tenants/{tenantId}/settings/branding with Enterprise eligibility
 *   - Cache resolved server PDF branding per db instance (60s TTL, 256 LRU cap, single-flight)
 *   - Fail closed to canonical CapeWise branding on missing db, non-Enterprise tier, or Firestore errors
 *
 * ARCHITECTURE ROLE:
 *   Server-only domain helper consumed by tenant branding API routes and
 *   server-side PDF report generators (planning dossier, solar dossier,
 *   valuation appeal packet).
 *
 * KEY ELEMENTS:
 *   - isTenantEnterpriseEligible(db, tenantId)
 *   - resolveServerTenantBranding(db, tenantId)
 *   - invalidateServerTenantBrandingCache(tenantId?, db?)
 *
 * DEPENDENCIES:
 *   - ./pdfBrandingAdapter.js
 *   - ./types.js
 *   - ../billing/SubscriptionStore.js
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for unified Enterprise branding enforcement.
 *   - 2026-12-27: Added WeakMap-scoped bounded LRU TTL (60s, 256 entries) and
 *     single-flight coalescing cache plus invalidateServerTenantBrandingCache.
 * ============================================================
 */

import { resolvePdfBranding } from './pdfBrandingAdapter.js';
import type { ResolvedPdfBranding, TenantBrandingConfig } from './types.js';
import { SubscriptionStore } from '../billing/SubscriptionStore.js';

const SERVER_BRANDING_CACHE_TTL_MS = 60_000;
const SERVER_BRANDING_CACHE_MAX_ENTRIES = 256;

interface ServerBrandingCacheEntry {
  branding: ResolvedPdfBranding;
  fetchedAt: number;
}

interface ServerBrandingDbCache {
  entries: Map<string, ServerBrandingCacheEntry>;
  inflight: Map<string, Promise<ResolvedPdfBranding>>;
}

const serverBrandingCaches = new WeakMap<object, ServerBrandingDbCache>();
const trackedDbRefs = new Set<WeakRef<object>>();

function getOrCreateDbCache(db: object): ServerBrandingDbCache {
  let cache = serverBrandingCaches.get(db);
  if (!cache) {
    cache = {
      entries: new Map(),
      inflight: new Map(),
    };
    serverBrandingCaches.set(db, cache);
    trackedDbRefs.add(new WeakRef(db));
  }
  return cache;
}

function getCachedServerBranding(
  cache: ServerBrandingDbCache,
  tenantId: string,
  now: number
): ResolvedPdfBranding | null {
  const entry = cache.entries.get(tenantId);
  if (!entry) return null;
  if (now - entry.fetchedAt >= SERVER_BRANDING_CACHE_TTL_MS) {
    cache.entries.delete(tenantId);
    return null;
  }
  // Refresh LRU recency
  cache.entries.delete(tenantId);
  cache.entries.set(tenantId, entry);
  return entry.branding;
}

function setCachedServerBranding(
  cache: ServerBrandingDbCache,
  tenantId: string,
  branding: ResolvedPdfBranding,
  now: number
): void {
  cache.entries.delete(tenantId);
  while (cache.entries.size >= SERVER_BRANDING_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.entries.keys().next().value;
    if (oldestKey === undefined) break;
    cache.entries.delete(oldestKey);
  }
  cache.entries.set(tenantId, { branding, fetchedAt: now });
}

export function invalidateServerTenantBrandingCache(
  tenantId?: string,
  db?: object
): string | undefined {
  const normalizedTenantId =
    typeof tenantId === 'string' && tenantId.trim() ? tenantId.trim() : undefined;

  const evictFromCache = (cache: ServerBrandingDbCache): string | undefined => {
    if (normalizedTenantId !== undefined) {
      const existing = cache.entries.get(normalizedTenantId);
      cache.entries.delete(normalizedTenantId);
      cache.inflight.delete(normalizedTenantId);
      return existing?.branding.logoUrl;
    }
    cache.entries.clear();
    cache.inflight.clear();
    return undefined;
  };

  if (db && typeof db === 'object') {
    const cache = serverBrandingCaches.get(db);
    return cache ? evictFromCache(cache) : undefined;
  }

  let evictedLogoUrl: string | undefined;
  for (const ref of trackedDbRefs) {
    const targetDb = ref.deref();
    if (!targetDb) {
      trackedDbRefs.delete(ref);
      continue;
    }
    const cache = serverBrandingCaches.get(targetDb);
    if (!cache) continue;
    const logoUrl = evictFromCache(cache);
    if (!evictedLogoUrl && logoUrl) {
      evictedLogoUrl = logoUrl;
    }
  }
  return evictedLogoUrl;
}

async function checkTenantEnterpriseEligibility(
  db: any,
  tenantId: string
): Promise<{ eligible: boolean; failed: boolean }> {
  try {
    const subStore = new SubscriptionStore({ db });
    const subscription = await subStore.getSubscription(tenantId);
    if (
      subscription &&
      subscription.planId === 'enterprise' &&
      subscription.status === 'active'
    ) {
      return { eligible: true, failed: false };
    }
  } catch {
    // Fall through to tenant document check if subscriptions collection is unavailable in a stub.
  }

  try {
    const tenantSnap = await db.collection('tenants').doc(tenantId).get();
    if (tenantSnap?.exists) {
      const data = tenantSnap.data?.() as Record<string, unknown> | undefined;
      if (data?.tier === 'enterprise') {
        return { eligible: true, failed: false };
      }
    }
    return { eligible: false, failed: false };
  } catch {
    return { eligible: false, failed: true };
  }
}

async function fetchTenantBrandingDoc(
  db: any,
  tenantId: string
): Promise<{ config: TenantBrandingConfig | null; isDefault: boolean; failed: boolean }> {
  try {
    const docRef = db.collection('tenants').doc(tenantId).collection('settings').doc('branding');
    const snap = await docRef.get();
    if (!snap?.exists) {
      return { config: null, isDefault: true, failed: false };
    }
    return {
      config: snap.data() as TenantBrandingConfig,
      isDefault: false,
      failed: false,
    };
  } catch {
    return { config: null, isDefault: true, failed: true };
  }
}

export async function isTenantEnterpriseEligible(
  db: any,
  tenantId?: string | null
): Promise<boolean> {
  if (!db || !tenantId) {
    return false;
  }

  const { eligible } = await checkTenantEnterpriseEligibility(db, tenantId);
  return eligible;
}

export async function resolveServerTenantBranding(
  db: any,
  tenantId?: string | null
): Promise<ResolvedPdfBranding> {
  const normalizedTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!db || typeof db !== 'object' || !normalizedTenantId) {
    return resolvePdfBranding(null, { enterpriseEligible: false });
  }

  const cache = getOrCreateDbCache(db);
  const cached = getCachedServerBranding(cache, normalizedTenantId, Date.now());
  if (cached) {
    return cached;
  }

  const existingInflight = cache.inflight.get(normalizedTenantId);
  if (existingInflight) {
    return existingInflight;
  }

  const resolvePromise: Promise<ResolvedPdfBranding> = (async (): Promise<ResolvedPdfBranding> => {
    try {
      const [eligibility, brandingResult] = await Promise.all([
        checkTenantEnterpriseEligibility(db, normalizedTenantId),
        fetchTenantBrandingDoc(db, normalizedTenantId),
      ]);

      if (eligibility.failed || brandingResult.failed) {
        return resolvePdfBranding(null, { enterpriseEligible: false });
      }

      const resolved =
        !eligibility.eligible || brandingResult.isDefault || !brandingResult.config
          ? resolvePdfBranding(null, { enterpriseEligible: eligibility.eligible })
          : resolvePdfBranding(brandingResult.config, {
              enterpriseEligible: eligibility.eligible,
            });

      if (cache.inflight.get(normalizedTenantId) === resolvePromise) {
        setCachedServerBranding(cache, normalizedTenantId, resolved, Date.now());
      }
      return resolved;
    } catch {
      return resolvePdfBranding(null, { enterpriseEligible: false });
    } finally {
      if (cache.inflight.get(normalizedTenantId) === resolvePromise) {
        cache.inflight.delete(normalizedTenantId);
      }
    }
  })();

  cache.inflight.set(normalizedTenantId, resolvePromise);
  return resolvePromise;
}
