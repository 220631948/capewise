/**
 * ============================================================
 * FILE: src/server/cache/boundedTtlCoalescingCache.ts
 * PURPOSE:
 *   Bounded in-process LRU TTL cache with single-flight in-flight promise
 *   coalescing for server-side upstream API lookups.
 *
 * RESPONSIBILITIES:
 *   - Cache resolved values with configurable default or per-entry TTLs.
 *   - Enforce a strict maximum entry count using Map insertion-order LRU eviction.
 *   - Coalesce concurrent requests for the same key onto a single in-flight promise.
 *   - Never cache rejected promises and always clear in-flight tracking on settle.
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side caching primitive used by CoCT erf lookups
 *   (src/server/commercial/coctErfLookupService.ts) and bulk CSV enrichment
 *   (src/server/services/csvEnrichmentService.ts).
 *
 * KEY ELEMENTS:
 *   - BoundedTtlCoalescingCache<T>
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ES standard library)
 *
 * DATA FLOW:
 *   Input: string cache key + async loader + optional per-entry TTL resolver
 *   Output: cached or freshly loaded Promise<T>
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from src/server/services/csvEnrichmentService.ts and
 *     extended with optional per-entry TTL overrides for short-lived negative caching.
 *
 * AI AGENT NOTES:
 *   - Keep memory strictly bounded via maxEntries to prevent leaks in long-running
 *     Express processes.
 * ============================================================
 */

const DEFAULT_CACHE_MAX_ENTRIES = 2000;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Bounded TTL cache with LRU refresh and in-flight promise coalescing.
 * Concurrent requests for the same key share a single upstream call.
 */
export class BoundedTtlCoalescingCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly maxEntries: number = DEFAULT_CACHE_MAX_ENTRIES,
    private readonly ttlMs: number = DEFAULT_CACHE_TTL_MS,
  ) {}

  get(key: string): { hit: true; value: T } | { hit: false } {
    const entry = this.entries.get(key);
    if (!entry) return { hit: false };
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return { hit: false };
    }
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { hit: true, value: entry.value };
  }

  set(key: string, value: T, ttlMs?: number): void {
    const effectiveTtlMs = ttlMs ?? this.ttlMs;
    if (effectiveTtlMs <= 0) {
      this.entries.delete(key);
      return;
    }
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, { value, expiresAt: Date.now() + effectiveTtlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Promise<T> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(key: string, promise: Promise<T>): void {
    this.inFlight.set(key, promise);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }

  getOrLoad(
    key: string,
    loader: () => Promise<T>,
    resolveTtlMs?: (value: T) => number | undefined,
  ): Promise<T> {
    const cached = this.get(key);
    if (cached.hit) return Promise.resolve(cached.value);

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const pending = loader()
      .then((value) => {
        const entryTtl = resolveTtlMs ? resolveTtlMs(value) : this.ttlMs;
        if (entryTtl === undefined || entryTtl > 0) {
          this.set(key, value, entryTtl);
        }
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, pending);
    return pending;
  }

  size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}
