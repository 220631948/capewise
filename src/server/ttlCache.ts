/**
 * ============================================================
 * FILE: src/server/ttlCache.ts
 * PURPOSE:
 *   Bounded in-memory LRU TTL cache for short-lived server-side
 *   security and entitlement metadata (auth revocation/status and
 *   per-tenant subscription lookups).
 *
 * RESPONSIBILITIES:
 *   - Enforce strict TTL expiration without ever serving stale entries
 *   - Enforce a fixed maximum entry count with O(1) LRU eviction
 *   - Support explicit key invalidation and full cache clearing
 *   - Parse and clamp configurable TTL values from environment variables
 *
 * ARCHITECTURE ROLE:
 *   Shared infrastructure for src/server/authStatusCache.ts and
 *   src/server/requireEntitlement.ts. Keeps high-traffic Express routes
 *   low-latency while bounding Firebase Auth and Firestore lookups.
 *   Note: In-process caching creates a bounded staleness window equal
 *   to the configured TTL across multiple Express instances unless
 *   upgraded to a shared distributed cache (e.g., Redis).
 *
 * KEY ELEMENTS:
 *   - BoundedTtlCache<K, V>
 *   - BoundedTtlCacheOptions, CacheLookupResult<V>
 *   - DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_SHORT_TTL_MS, MIN_SHORT_TTL_MS, MAX_SHORT_TTL_MS
 *   - resolveBoundedTtlMs
 *
 * DEPENDENCIES:
 *   - Zero external runtime dependencies
 *
 * DATA FLOW:
 *   Input: Key/value pairs stored with a short TTL (30-60s by default)
 *   Output: Cache hit with fresh value or miss (never serves expired data)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created bounded LRU TTL cache for auth status and
 *     subscription entitlement middleware.
 *
 * AI AGENT NOTES:
 *   - Never return expired entries on upstream errors; callers must
 *     fail closed on cache misses.
 *   - Keep this module side-effect free so unit tests can inject a
 *     deterministic clock via `now`.
 * ============================================================
 */

export const DEFAULT_CACHE_MAX_ENTRIES = 5_000;
export const MIN_SHORT_TTL_MS = 30_000;
export const MAX_SHORT_TTL_MS = 60_000;
export const DEFAULT_SHORT_TTL_MS = 45_000;

export interface BoundedTtlCacheOptions {
  ttlMs: number;
  maxEntries?: number;
  now?: () => number;
}

export type CacheLookupResult<V> =
  | { hit: true; value: V }
  | { hit: false };

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Parses a millisecond TTL string from environment configuration and clamps
 * it to [minMs, maxMs] (defaulting to [30_000, 60_000] ms).
 */
export function resolveBoundedTtlMs(
  rawValue: string | undefined,
  bounds: { defaultMs?: number; minMs?: number; maxMs?: number } = {},
): number {
  const defaultMs = bounds.defaultMs ?? DEFAULT_SHORT_TTL_MS;
  const minMs = bounds.minMs ?? MIN_SHORT_TTL_MS;
  const maxMs = bounds.maxMs ?? MAX_SHORT_TTL_MS;

  if (!rawValue) {
    return defaultMs;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultMs;
  }
  return Math.min(maxMs, Math.max(minMs, Math.floor(parsed)));
}

/**
 * Bounded in-memory LRU cache with strict TTL expiration.
 *
 * In-process caching creates a bounded staleness window equal to `ttlMs`
 * across multiple Express instances unless backed by a shared cache.
 */
export class BoundedTtlCache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: BoundedTtlCacheOptions) {
    this.ttlMs = Math.max(1, Math.floor(options.ttlMs));
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES));
    this.now = options.now ?? (() => Date.now());
  }

  get(key: K): CacheLookupResult<V> {
    const entry = this.entries.get(key);
    if (!entry) {
      return { hit: false };
    }
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return { hit: false };
    }
    // Refresh LRU recency by re-inserting at the tail of the Map
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { hit: true, value: entry.value };
  }

  set(key: K, value: V, ttlMsOverride?: number): void {
    const effectiveTtl =
      typeof ttlMsOverride === 'number' && Number.isFinite(ttlMsOverride) && ttlMsOverride > 0
        ? Math.floor(ttlMsOverride)
        : this.ttlMs;

    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else {
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }

    this.entries.set(key, {
      value,
      expiresAt: this.now() + effectiveTtl,
    });
  }

  delete(key: K): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
