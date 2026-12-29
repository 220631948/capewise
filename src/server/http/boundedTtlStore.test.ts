/**
 * ============================================================
 * FILE: src/server/http/boundedTtlStore.test.ts
 * PURPOSE:
 *   Unit tests for BoundedTtlStore and estimateJsonBytes in
 *   src/server/http/boundedTtlStore.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify true LRU recency refresh and capacity eviction ordering
 *   - Verify maxTotalBytes, maxEntryBytes, and reject-on-capacity behavior
 *   - Verify periodic .unref() TTL sweep reclaims idle entries without new reads
 *   - Verify onEvict callback receives exact eviction reasons and tolerates
 *     re-entrant delete() calls and thrown errors
 *   - Verify getStats() occupancy counters stay accurate across all operations
 *
 * ARCHITECTURE ROLE:
 *   Focused unit test suite for the shared bounded TTL-LRU store utility.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BoundedTtlStore,
  estimateJsonBytes,
  type BoundedTtlEvictionReason,
} from './boundedTtlStore.ts';

describe('BoundedTtlStore', () => {
  test('enforces maxEntries with true LRU recency refresh and invokes onEvict', () => {
    const evicted: Array<{ key: string; value: string; reason: BoundedTtlEvictionReason }> = [];
    const store = new BoundedTtlStore<string, string>({
      name: 'lru-test',
      maxEntries: 2,
      ttlMs: 60_000,
      onEvict: (key, value, reason) => {
        evicted.push({ key, value, reason });
      },
    });

    assert.equal(store.set('a', 'alpha'), true);
    assert.equal(store.set('b', 'beta'), true);
    // Access 'a' so 'b' becomes least-recently-used.
    assert.equal(store.get('a'), 'alpha');

    assert.equal(store.set('c', 'gamma'), true);

    assert.equal(store.size, 2);
    assert.equal(store.has('b'), false);
    assert.equal(store.get('a'), 'alpha');
    assert.equal(store.get('c'), 'gamma');
    assert.deepEqual(evicted, [{ key: 'b', value: 'beta', reason: 'capacity' }]);

    const stats = store.getStats();
    assert.equal(stats.entries, 2);
    assert.equal(stats.evictions, 1);
    assert.equal(stats.capacityEvictions, 1);
    assert.equal(stats.expiredEvictions, 0);
    assert.equal(stats.byteEvictions, 0);
  });

  test('enforces maxTotalBytes with byte-driven LRU eviction and accurate byte tracking', () => {
    const evicted: Array<{ key: string; reason: BoundedTtlEvictionReason }> = [];
    const store = new BoundedTtlStore<string, string>({
      name: 'byte-lru-test',
      maxEntries: 10,
      maxTotalBytes: 100,
      estimateBytes: (value) => Buffer.byteLength(value, 'utf8'),
      ttlMs: 60_000,
      onEvict: (key, _value, reason) => {
        evicted.push({ key, reason });
      },
    });

    assert.equal(store.set('k1', 'a'.repeat(40)), true);
    assert.equal(store.set('k2', 'b'.repeat(40)), true);
    assert.equal(store.bytes, 80);

    // Adding 50 bytes must evict k1 (40B) so total is 90B <= 100B.
    assert.equal(store.set('k3', 'c'.repeat(50)), true);
    assert.equal(store.has('k1'), false);
    assert.equal(store.has('k2'), true);
    assert.equal(store.has('k3'), true);
    assert.equal(store.bytes, 90);
    assert.deepEqual(evicted, [{ key: 'k1', reason: 'bytes' }]);

    // Single entry larger than maxTotalBytes must be rejected without evicting existing entries.
    assert.equal(store.set('huge', 'x'.repeat(101)), false);
    assert.equal(store.size, 2);
    assert.equal(store.bytes, 90);

    // Deleting decrements tracked bytes cleanly and does not trigger onEvict.
    assert.equal(store.delete('k2'), true);
    assert.equal(store.bytes, 50);
    assert.equal(evicted.length, 1);
  });

  test('rejects writes in onCapacity=reject mode once active entries saturate budget, but accepts after TTL expiry', () => {
    let nowMs = 1_000;
    const evicted: Array<{ key: string; reason: BoundedTtlEvictionReason }> = [];
    const store = new BoundedTtlStore<string, string>({
      name: 'reject-mode',
      maxEntries: 2,
      maxTotalBytes: 100,
      ttlMs: 500,
      onCapacity: 'reject',
      now: () => nowMs,
      onEvict: (key, _val, reason) => {
        evicted.push({ key, reason });
      },
    });

    assert.equal(store.set('k1', 'v1', { byteLength: 60 }), true);
    // Exceeds 100-byte total budget while k1 is still active -> rejected.
    assert.equal(store.set('k2', 'v2', { byteLength: 60 }), false);
    assert.equal(store.size, 1);
    assert.equal(store.has('k1'), true);

    // Advance past k1 TTL: set() sweeps expired k1 first, then accepts k2.
    nowMs = 1_600;
    assert.equal(store.set('k2', 'v2', { byteLength: 60 }), true);
    assert.equal(store.size, 1);
    assert.equal(store.has('k1'), false);
    assert.equal(store.has('k2'), true);
    assert.deepEqual(evicted, [{ key: 'k1', reason: 'expired' }]);
  });

  test('reclaims expired entries automatically via periodic .unref() sweep without new requests', async () => {
    const evicted: Array<{ key: string; reason: BoundedTtlEvictionReason }> = [];
    const store = new BoundedTtlStore<string, string>({
      name: 'periodic-sweep',
      maxEntries: 5,
      ttlMs: 25,
      sweepIntervalMs: 15,
      onEvict: (key, _val, reason) => {
        evicted.push({ key, reason });
      },
    });

    try {
      store.set('idle-1', 'v1');
      store.set('idle-2', 'v2');
      assert.equal(store.size, 2);

      // Do not call get/has/set; wait for periodic background sweep.
      await new Promise((resolve) => setTimeout(resolve, 75));

      assert.equal(store.size, 0);
      assert.equal(evicted.length, 2);
      assert.ok(evicted.every((e) => e.reason === 'expired'));
      assert.equal(store.getStats().expiredEvictions, 2);
    } finally {
      store.destroy();
    }
  });

  test('isolates re-entrant delete() and thrown errors inside onEvict', () => {
    let calls = 0;
    const store = new BoundedTtlStore<string, string>({
      name: 'reentrant-evict',
      maxEntries: 1,
      maxTotalBytes: 100,
      ttlMs: 60_000,
      onEvict: (key) => {
        calls += 1;
        store.delete(key);
        throw new Error('cleanup hook error');
      },
    });

    assert.equal(store.set('k1', 'v1', { byteLength: 40 }), true);
    assert.equal(store.set('k2', 'v2', { byteLength: 30 }), true);

    assert.equal(calls, 1);
    assert.equal(store.size, 1);
    assert.equal(store.bytes, 30);
    assert.equal(store.get('k2'), 'v2');
  });

  test('estimateJsonBytes returns positive conservative estimate for nested GeoJSON-like payloads', () => {
    const small = estimateJsonBytes({ a: 1 });
    const larger = estimateJsonBytes({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      properties: { erfNumber: '12345', suburb: 'Sea Point', description: 'x'.repeat(200) },
    });
    assert.ok(small > 0);
    assert.ok(larger > small + 400);
  });
});
