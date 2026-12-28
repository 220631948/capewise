/**
 * ============================================================
 * FILE: src/services/billing/SubscriptionEntitlementCache.ts
 * PURPOSE:
 *   Bounded short-TTL in-memory cache for tenant SubscriptionRecord lookups
 *   used by non-metered entitlement middleware to avoid per-request Firestore
 *   reads while bounding revocation latency to <= 30 seconds.
 *
 * RESPONSIBILITIES:
 *   - Cache SubscriptionRecord | null per tenantId with a strict <= 30s TTL
 *   - Provide immediate per-tenant invalidation invoked on all billing writes
 *   - Support injectable clock for deterministic unit tests
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side cache consumed by createRequireEntitlement (when
 *   enforceQuota is false) and invalidated by SubscriptionStore,
 *   SubscriptionWebhookProcessor, and SubscriptionExpirySweeper.
 *   Metered PDF export routes bypass this cache and execute live Firestore
 *   transactions.
 *
 * KEY ELEMENTS:
 *   - MAX_ENTITLEMENT_CACHE_TTL_MS (30_000)
 *   - SubscriptionEntitlementCache
 *   - subscriptionEntitlementCache (default singleton)
 *
 * DEPENDENCIES:
 *   - ./types.js (SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input: tenantId + optional async SubscriptionStore fetcher
 *   Output: Cached or freshly fetched SubscriptionRecord | null
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial 30-second bounded subscription entitlement cache.
 * ============================================================
 */

import type { SubscriptionRecord } from './types.js';

export const MAX_ENTITLEMENT_CACHE_TTL_MS = 30_000;

interface CacheEntry {
  value: SubscriptionRecord | null;
  expiresAtMs: number;
}

export interface SubscriptionEntitlementCacheOptions {
  ttlMs?: number;
  now?: () => number;
}

export class SubscriptionEntitlementCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: SubscriptionEntitlementCacheOptions = {}) {
    const requestedTtl =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs)
        ? options.ttlMs
        : MAX_ENTITLEMENT_CACHE_TTL_MS;
    this.ttlMs = Math.min(Math.max(1, requestedTtl), MAX_ENTITLEMENT_CACHE_TTL_MS);
    this.now = options.now ?? (() => Date.now());
  }

  getTtlMs(): number {
    return this.ttlMs;
  }

  get(tenantId: string): SubscriptionRecord | null | undefined {
    const key = tenantId.trim();
    if (!key) return undefined;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value ? { ...entry.value } : null;
  }

  set(tenantId: string, record: SubscriptionRecord | null): void {
    const key = tenantId.trim();
    if (!key) return;
    this.entries.set(key, {
      value: record ? { ...record } : null,
      expiresAtMs: this.now() + this.ttlMs,
    });
  }

  invalidate(tenantId: string): void {
    const key = tenantId.trim();
    if (!key) return;
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  async getOrFetch(
    tenantId: string,
    fetcher: (tenantId: string) => Promise<SubscriptionRecord | null>
  ): Promise<SubscriptionRecord | null> {
    const cached = this.get(tenantId);
    if (cached !== undefined) {
      return cached;
    }
    const fresh = await fetcher(tenantId);
    this.set(tenantId, fresh);
    return fresh ? { ...fresh } : null;
  }
}

export const subscriptionEntitlementCache = new SubscriptionEntitlementCache({
  ttlMs: MAX_ENTITLEMENT_CACHE_TTL_MS,
});
