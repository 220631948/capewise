/**
 * ============================================================
 * FILE: src/server/http/boundedTtlStore.ts
 * PURPOSE:
 *   Shared bounded TTL + LRU in-memory store for Express backend routes and
 *   session registries. Caps heap growth deterministically via entry-count and
 *   optional total-byte ceilings, runs a periodic `.unref()` TTL sweep so idle
 *   entries are reclaimed without waiting for new requests, invokes `onEvict`
 *   cleanup hooks, and exposes lightweight occupancy counters.
 *
 * RESPONSIBILITIES:
 *   - Enforce `maxEntries` and optional `maxTotalBytes` / `maxEntryBytes` caps
 *   - Refresh LRU recency on `get()` hits and evict least-recently-used entries
 *     (or reject writes when configured with `onCapacity: 'reject'`)
 *   - Reclaim expired entries proactively via an `.unref()` periodic sweep timer
 *     and lazily on `get()`, `has()`, `set()`, and iteration
 *   - Invoke `onEvict(key, value, reason)` safely after accounting updates so
 *     re-entrant `delete()` calls inside cleanup hooks are harmless no-ops
 *   - Expose `getStats()` occupancy counters (entries, estimatedBytes, evictions)
 *   - Provide `estimateJsonBytes()` for lightweight heap-size estimation without
 *     allocating temporary serialized JSON strings
 *
 * ARCHITECTURE ROLE:
 *   Shared HTTP/server infrastructure module under `src/server/http/` modeled on
 *   `ProxyLruCache` (`src/server/http/proxyCoordinator.ts`). Zero external
 *   dependencies.
 *
 * KEY ELEMENTS:
 *   - BoundedTtlStore<K, V>
 *   - BoundedTtlStoreOptions<K, V>, BoundedTtlStoreSetOptions
 *   - BoundedTtlStoreStats, BoundedTtlEvictionReason
 *   - estimateJsonBytes
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / Node.js timers)
 *
 * DATA FLOW:
 *   Input: Key-value entries with TTL, optional byte estimates, and cleanup hooks
 *   Output: Bounded in-memory lookup/iteration with deterministic eviction and stats
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation replacing five unbounded Express Maps.
 *
 * AI AGENT NOTES:
 *   - Always `.unref()` sweep intervals so timers never block graceful shutdown
 *     or unit test exit.
 *   - Never invoke `onEvict` from explicit `delete()` or `clear()` calls so
 *     transport/session close callbacks cannot trigger recursive close loops.
 * ============================================================
 */

export type BoundedTtlEvictionReason = 'expired' | 'capacity' | 'bytes';

export type BoundedTtlCapacityPolicy = 'evict' | 'reject';

export interface BoundedTtlStoreOptions<K, V> {
  name?: string;
  maxEntries: number;
  maxTotalBytes?: number;
  maxEntryBytes?: number;
  ttlMs: number;
  sweepIntervalMs?: number;
  estimateBytes?: (value: V, key: K) => number;
  onCapacity?: BoundedTtlCapacityPolicy;
  onEvict?: (key: K, value: V, reason: BoundedTtlEvictionReason) => void;
  now?: () => number;
}

export interface BoundedTtlStoreSetOptions {
  ttlMs?: number;
  byteLength?: number;
  nowMs?: number;
}

export interface BoundedTtlStoreStats {
  name: string;
  entries: number;
  estimatedBytes: number;
  evictions: number;
  expiredEvictions: number;
  capacityEvictions: number;
  byteEvictions: number;
  maxEntries: number;
  maxTotalBytes: number | null;
}

interface StoredEntry<V> {
  value: V;
  byteLength: number;
  expiresAt: number;
}

function normalizeNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Lightweight recursive estimator for in-memory JSON-like payloads.
 * Avoids allocating a temporary serialized string via `JSON.stringify` on large
 * GIS feature arrays while giving a conservative UTF-8 byte estimate.
 */
export function estimateJsonBytes(value: unknown, maxDepth = 12): number {
  if (value === null || value === undefined) return 4;
  if (typeof value === 'boolean') return 4;
  if (typeof value === 'number') return 8;
  if (typeof value === 'string') return value.length * 2 + 16;
  if (Buffer.isBuffer(value)) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (maxDepth <= 0) return 32;

  if (Array.isArray(value)) {
    let total = 32;
    for (let i = 0; i < value.length; i += 1) {
      total += estimateJsonBytes(value[i], maxDepth - 1);
    }
    return total;
  }

  if (typeof value === 'object') {
    let total = 48;
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      total += key.length * 2 + 8 + estimateJsonBytes(obj[key], maxDepth - 1);
    }
    return total;
  }

  return 16;
}

export class BoundedTtlStore<K, V> {
  private readonly store = new Map<K, StoredEntry<V>>();
  private totalBytes = 0;
  private expiredEvictionsCount = 0;
  private capacityEvictionsCount = 0;
  private byteEvictionsCount = 0;

  private readonly name: string;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number | null;
  private readonly maxEntryBytes: number | null;
  private readonly ttlMs: number;
  private readonly estimateBytes: ((value: V, key: K) => number) | null;
  private readonly onCapacity: BoundedTtlCapacityPolicy;
  private readonly onEvict:
    | ((key: K, value: V, reason: BoundedTtlEvictionReason) => void)
    | null;
  private readonly nowFn: () => number;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: BoundedTtlStoreOptions<K, V>) {
    this.name = options.name ?? 'BoundedTtlStore';
    this.maxEntries = normalizeNonNegativeInt(options.maxEntries);
    this.maxTotalBytes =
      typeof options.maxTotalBytes === 'number' && Number.isFinite(options.maxTotalBytes)
        ? normalizeNonNegativeInt(options.maxTotalBytes)
        : null;
    this.maxEntryBytes =
      typeof options.maxEntryBytes === 'number' && Number.isFinite(options.maxEntryBytes)
        ? normalizeNonNegativeInt(options.maxEntryBytes)
        : null;
    this.ttlMs = normalizeNonNegativeInt(options.ttlMs);
    this.estimateBytes = options.estimateBytes ?? null;
    this.onCapacity = options.onCapacity ?? 'evict';
    this.onEvict = options.onEvict ?? null;
    this.nowFn = options.now ?? Date.now;

    if (
      typeof options.sweepIntervalMs === 'number' &&
      Number.isFinite(options.sweepIntervalMs) &&
      options.sweepIntervalMs > 0
    ) {
      const interval = setInterval(() => {
        this.sweep();
      }, options.sweepIntervalMs);
      if (typeof interval.unref === 'function') {
        interval.unref();
      }
      this.sweepTimer = interval;
    }
  }

  get size(): number {
    return this.store.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get evictions(): number {
    return (
      this.expiredEvictionsCount +
      this.capacityEvictionsCount +
      this.byteEvictionsCount
    );
  }

  getStats(): BoundedTtlStoreStats {
    return {
      name: this.name,
      entries: this.store.size,
      estimatedBytes: this.totalBytes,
      evictions: this.evictions,
      expiredEvictions: this.expiredEvictionsCount,
      capacityEvictions: this.capacityEvictionsCount,
      byteEvictions: this.byteEvictionsCount,
      maxEntries: this.maxEntries,
      maxTotalBytes: this.maxTotalBytes,
    };
  }

  private evictEntry(
    key: K,
    entry: StoredEntry<V>,
    reason: BoundedTtlEvictionReason,
  ): void {
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.byteLength);
    if (reason === 'expired') {
      this.expiredEvictionsCount += 1;
    } else if (reason === 'capacity') {
      this.capacityEvictionsCount += 1;
    } else {
      this.byteEvictionsCount += 1;
    }

    if (this.onEvict) {
      try {
        this.onEvict(key, entry.value, reason);
      } catch {
        // Isolate cleanup hook failures so store accounting stays consistent.
      }
    }
  }

  private resolveByteLength(
    key: K,
    value: V,
    explicitByteLength?: number,
  ): number {
    if (typeof explicitByteLength === 'number') {
      return normalizeNonNegativeInt(explicitByteLength);
    }
    if (this.estimateBytes) {
      return normalizeNonNegativeInt(this.estimateBytes(value, key));
    }
    return 0;
  }

  get(key: K, nowMs?: number): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;

    const currentNow = nowMs ?? this.nowFn();
    if (currentNow >= entry.expiresAt) {
      this.evictEntry(key, entry, 'expired');
      return undefined;
    }

    // Refresh LRU recency by moving key to the most-recently-used tail.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  has(key: K, nowMs?: number): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;

    const currentNow = nowMs ?? this.nowFn();
    if (currentNow >= entry.expiresAt) {
      this.evictEntry(key, entry, 'expired');
      return false;
    }

    return true;
  }

  set(key: K, value: V, options: BoundedTtlStoreSetOptions = {}): boolean {
    if (this.maxEntries <= 0) {
      return false;
    }

    const currentNow = options.nowMs ?? this.nowFn();
    const byteLength = this.resolveByteLength(key, value, options.byteLength);

    if (this.maxEntryBytes !== null && byteLength > this.maxEntryBytes) {
      return false;
    }
    if (this.maxTotalBytes !== null && byteLength > this.maxTotalBytes) {
      return false;
    }

    const existing = this.store.get(key);
    const projectedEntries = this.store.size - (existing ? 1 : 0) + 1;
    const projectedBytes =
      this.totalBytes - (existing ? existing.byteLength : 0) + byteLength;

    const needsSpace =
      projectedEntries > this.maxEntries ||
      (this.maxTotalBytes !== null && projectedBytes > this.maxTotalBytes);

    if (needsSpace) {
      // Reclaim expired entries first before evicting or rejecting active entries.
      this.sweep(currentNow);
    }

    const refreshedExisting = this.store.get(key);
    const entriesAfterSweep = this.store.size - (refreshedExisting ? 1 : 0) + 1;
    const bytesAfterSweep =
      this.totalBytes - (refreshedExisting ? refreshedExisting.byteLength : 0) + byteLength;

    if (this.onCapacity === 'reject') {
      if (
        entriesAfterSweep > this.maxEntries ||
        (this.maxTotalBytes !== null && bytesAfterSweep > this.maxTotalBytes)
      ) {
        return false;
      }
    }

    if (refreshedExisting) {
      this.store.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - refreshedExisting.byteLength);
    }

    while (
      this.store.size >= this.maxEntries ||
      (this.maxTotalBytes !== null && this.totalBytes + byteLength > this.maxTotalBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestEntry = this.store.get(oldestKey);
      if (!oldestEntry) {
        this.store.delete(oldestKey);
        continue;
      }
      const reason: BoundedTtlEvictionReason =
        this.store.size >= this.maxEntries ? 'capacity' : 'bytes';
      this.evictEntry(oldestKey, oldestEntry, reason);
    }

    const effectiveTtl =
      typeof options.ttlMs === 'number'
        ? normalizeNonNegativeInt(options.ttlMs)
        : this.ttlMs;

    this.store.set(key, {
      value,
      byteLength,
      expiresAt: currentNow + effectiveTtl,
    });
    this.totalBytes += byteLength;
    return true;
  }

  delete(key: K): boolean {
    const existing = this.store.get(key);
    if (!existing) return false;
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.byteLength);
    return true;
  }

  clear(): void {
    this.store.clear();
    this.totalBytes = 0;
  }

  sweep(nowMs?: number): number {
    const currentNow = nowMs ?? this.nowFn();
    let evicted = 0;
    for (const [key, entry] of Array.from(this.store.entries())) {
      if (currentNow >= entry.expiresAt) {
        this.evictEntry(key, entry, 'expired');
        evicted += 1;
      }
    }
    return evicted;
  }

  *keys(nowMs?: number): IterableIterator<K> {
    this.sweep(nowMs);
    for (const key of this.store.keys()) {
      yield key;
    }
  }

  *values(nowMs?: number): IterableIterator<V> {
    this.sweep(nowMs);
    for (const entry of this.store.values()) {
      yield entry.value;
    }
  }

  *entries(nowMs?: number): IterableIterator<[K, V]> {
    this.sweep(nowMs);
    for (const [key, entry] of this.store.entries()) {
      yield [key, entry.value];
    }
  }

  destroy(): void {
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }
}
