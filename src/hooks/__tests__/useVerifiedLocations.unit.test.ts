/**
 * ============================================================
 * FILE: src/hooks/__tests__/useVerifiedLocations.unit.test.ts
 * PURPOSE:
 *   Unit tests for the tenant-keyed verified-locations client cache
 *   (`createVerifiedLocationsCache` in src/hooks/useVerifiedLocations.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify tenant isolation in the client cache (tenant A vs tenant B)
 *   - Verify explicit invalidation clears only the target tenant and notifies subscribers
 *   - Verify failed fetches are NEVER cached as [] and subsequent retries succeed
 *   - Verify in-flight invalidation prevents stale responses from polluting the cache
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVerifiedLocationsCache,
  type VerifiedLocation,
} from '../useVerifiedLocations';

function makeLocation(tenantId: string, featureId: string, reason: string): VerifiedLocation {
  return {
    id: `${tenantId}_schools_${featureId}`,
    tenantId,
    layerId: 'schools',
    featureId,
    originalCoords: [18.42, -33.92],
    newCoords: [18.43, -33.93],
    reason,
    verifiedBy: 'uid-analyst',
    verifiedAt: '2026-12-28T10:00:00.000Z',
  };
}

test('tenant-keyed cache isolates tenants and deduplicates concurrent reads', async () => {
  let fetchCount = 0;
  const cache = createVerifiedLocationsCache(async (tenantKey) => {
    fetchCount += 1;
    return [makeLocation(tenantKey, '1', `Override for ${tenantKey}`)];
  });

  const getToken = async () => 'test-token';

  const [a1, a2] = await Promise.all([
    cache.fetchForTenant('tenant-a', getToken),
    cache.fetchForTenant('tenant-a', getToken),
  ]);
  assert.equal(fetchCount, 1, 'concurrent calls for same tenant should deduplicate');
  assert.equal(a1[0].tenantId, 'tenant-a');
  assert.deepEqual(a1, a2);

  const b1 = await cache.fetchForTenant('tenant-b', getToken);
  assert.equal(fetchCount, 2, 'switching tenant must fetch separate tenant cache entry');
  assert.equal(b1[0].tenantId, 'tenant-b');
  assert.equal(cache.getCached('tenant-a')?.[0].tenantId, 'tenant-a');
  assert.equal(cache.getCached('tenant-b')?.[0].tenantId, 'tenant-b');
});

test('invalidate clears target tenant cache, notifies subscribers, and triggers fresh fetch', async () => {
  let version = 1;
  const cache = createVerifiedLocationsCache(async (tenantKey) => [
    makeLocation(tenantKey, '1', `Reason v${version}`),
  ]);

  const notifications: Array<string | undefined> = [];
  const unsubscribe = cache.subscribe((tenantKey) => notifications.push(tenantKey));

  const getToken = async () => 'test-token';
  const initial = await cache.fetchForTenant('tenant-a', getToken);
  assert.equal(initial[0].reason, 'Reason v1');

  await cache.fetchForTenant('tenant-b', getToken);

  version = 2;
  cache.invalidate('tenant-a');
  assert.deepEqual(notifications, ['tenant-a']);
  assert.equal(cache.getCached('tenant-a'), undefined);
  assert.ok(cache.getCached('tenant-b'), 'invalidating tenant-a must not evict tenant-b');

  const refreshed = await cache.fetchForTenant('tenant-a', getToken);
  assert.equal(refreshed[0].reason, 'Reason v2');

  unsubscribe();
});

test('failed fetch is never cached as empty array and retry succeeds', async () => {
  let attempt = 0;
  const cache = createVerifiedLocationsCache(async (tenantKey) => {
    attempt += 1;
    if (attempt === 1) {
      throw new Error('Network unavailable');
    }
    return [makeLocation(tenantKey, '9', 'Recovered after retry')];
  });

  const getToken = async () => 'test-token';

  await assert.rejects(
    () => cache.fetchForTenant('tenant-a', getToken),
    /Network unavailable/,
  );
  assert.equal(
    cache.getCached('tenant-a'),
    undefined,
    'failed fetch must not cache []',
  );

  const recovered = await cache.fetchForTenant('tenant-a', getToken);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].reason, 'Recovered after retry');
});

test('invalidation while fetch is in flight prevents stale result from being cached', async () => {
  let resolveFirst!: (val: VerifiedLocation[]) => void;
  let calls = 0;

  const cache = createVerifiedLocationsCache(async (tenantKey) => {
    calls += 1;
    if (calls === 1) {
      return new Promise<VerifiedLocation[]>((resolve) => {
        resolveFirst = resolve;
      });
    }
    return [makeLocation(tenantKey, '1', 'Fresh post-save data')];
  });

  const getToken = async () => 'test-token';
  const firstPromise = cache.fetchForTenant('tenant-a', getToken);

  // Invalidate while first request is still in flight (e.g. saveVerification completed)
  cache.invalidate('tenant-a');

  resolveFirst([makeLocation('tenant-a', '1', 'Stale pre-save data')]);
  await firstPromise;

  assert.equal(
    cache.getCached('tenant-a'),
    undefined,
    'stale in-flight response must not populate cache after invalidation',
  );

  const second = await cache.fetchForTenant('tenant-a', getToken);
  assert.equal(second[0].reason, 'Fresh post-save data');
});
