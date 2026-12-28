/**
 * ============================================================
 * FILE: src/hooks/__tests__/useVerifiedLocations.test.ts
 * PURPOSE:
 *   Unit tests for useVerifiedLocations shared live listener store:
 *   verifies tenant-scoped subscription deduplication, real-time updates
 *   across multiple consumers, state clearing on sign-out and tenant switch,
 *   transient error recovery without caching [], and explicit query limit().
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_VERIFIED_LOCATIONS,
  createVerifiedLocationsStore,
  type VerifiedLocation,
} from '../useVerifiedLocations';

function makeLocation(tenantId: string, featureId: string, newLng: number): VerifiedLocation {
  return {
    id: `${tenantId}_schools_${featureId}`,
    tenantId,
    layerId: 'schools',
    featureId,
    originalCoords: [18.42, -33.92],
    newCoords: [newLng, -33.925],
    reason: 'Verified via survey',
    verifiedBy: 'u-analyst',
    verifiedAt: { seconds: 1735000000 },
  };
}

describe('useVerifiedLocations shared tenant-scoped live store', () => {
  it('shares a single live subscription across multiple layer/panel consumers and fans out live updates', () => {
    let subscribeCalls = 0;
    let unsubscribeCalls = 0;
    let emitNext: ((locs: VerifiedLocation[]) => void) | null = null;

    const store = createVerifiedLocationsStore({
      subscribe(_tenantId, onNext) {
        subscribeCalls += 1;
        emitNext = onNext;
        return () => {
          unsubscribeCalls += 1;
        };
      },
    });

    let layerNotifications = 0;
    let panelNotifications = 0;
    const unsubLayer = store.subscribe('tenant-A', () => {
      layerNotifications += 1;
    });
    const unsubPanel = store.subscribe('tenant-A', () => {
      panelNotifications += 1;
    });

    assert.equal(subscribeCalls, 1, 'multiple consumers in same tenant must share one listener');
    assert.equal(store.getSnapshot().loading, true);

    const first = makeLocation('tenant-A', '1', 18.43);
    emitNext?.([first]);
    assert.equal(store.getSnapshot().loading, false);
    assert.equal(store.getSnapshot().error, null);
    assert.deepEqual(store.getSnapshot().verifiedLocations, [first]);

    // Live update arrives without reload
    const updated = makeLocation('tenant-A', '1', 18.44);
    emitNext?.([updated]);
    assert.deepEqual(store.getSnapshot().verifiedLocations, [updated]);
    assert.ok(layerNotifications >= 2);
    assert.ok(panelNotifications >= 2);

    // Unsubscribing one consumer keeps the shared listener alive
    unsubLayer();
    assert.equal(unsubscribeCalls, 0);

    // Unsubscribing the last consumer tears down the listener and clears state
    unsubPanel();
    assert.equal(unsubscribeCalls, 1);
    assert.deepEqual(store.getSnapshot().verifiedLocations, []);
    assert.equal(store.getSnapshot().tenantId, null);
  });

  it('clears state immediately on tenant switch and sign-out', () => {
    const subscribedTenants: string[] = [];
    const unsubscribedTenants: string[] = [];
    const emitters = new Map<string, (locs: VerifiedLocation[]) => void>();

    const store = createVerifiedLocationsStore({
      subscribe(tenantId, onNext) {
        subscribedTenants.push(tenantId);
        emitters.set(tenantId, onNext);
        return () => {
          unsubscribedTenants.push(tenantId);
        };
      },
    });

    const unsubA = store.subscribe('tenant-A', () => {});
    emitters.get('tenant-A')?.([makeLocation('tenant-A', '1', 18.43)]);
    assert.equal(store.getSnapshot().verifiedLocations.length, 1);

    // Switch to tenant-B
    const unsubB = store.subscribe('tenant-B', () => {});
    assert.deepEqual(unsubscribedTenants, ['tenant-A']);
    assert.deepEqual(subscribedTenants, ['tenant-A', 'tenant-B']);
    assert.deepEqual(
      store.getSnapshot().verifiedLocations,
      [],
      'tenant switch must immediately clear previous tenant overrides'
    );
    assert.equal(store.getSnapshot().loading, true);

    // Stale emission from tenant-A must be ignored
    emitters.get('tenant-A')?.([makeLocation('tenant-A', '99', 18.49)]);
    assert.deepEqual(store.getSnapshot().verifiedLocations, []);

    // Tenant-B emission arrives
    const locB = makeLocation('tenant-B', '2', 18.45);
    emitters.get('tenant-B')?.([locB]);
    assert.deepEqual(store.getSnapshot().verifiedLocations, [locB]);

    // Sign-out clears everything
    store.clear();
    assert.deepEqual(store.getSnapshot().verifiedLocations, []);
    assert.equal(store.getSnapshot().tenantId, null);
    assert.equal(store.getSnapshot().loading, false);
    assert.deepEqual(unsubscribedTenants, ['tenant-A', 'tenant-B']);

    unsubA();
    unsubB();
  });

  it('recovers cleanly after a transient Firestore error instead of caching [] permanently', () => {
    let attempts = 0;
    let activeOnNext: ((locs: VerifiedLocation[]) => void) | null = null;
    let activeOnError: ((err: unknown) => void) | null = null;

    const store = createVerifiedLocationsStore({
      subscribe(_tenantId, onNext, onError) {
        attempts += 1;
        activeOnNext = onNext;
        activeOnError = onError;
        return () => {};
      },
    });

    const unsub1 = store.subscribe('tenant-A', () => {});
    assert.equal(attempts, 1);

    // Simulate transient error
    activeOnError?.(new Error('unavailable: transient network blip'));
    assert.equal(store.getSnapshot().loading, false);
    assert.equal(store.getSnapshot().error, 'unavailable: transient network blip');

    // A new consumer or retry must re-establish the listener instead of returning cached []
    const unsub2 = store.subscribe('tenant-A', () => {});
    assert.equal(attempts, 2, 'must re-subscribe after a transient error');

    const recovered = makeLocation('tenant-A', '7', 18.47);
    activeOnNext?.([recovered]);
    assert.equal(store.getSnapshot().error, null);
    assert.equal(store.getSnapshot().loading, false);
    assert.deepEqual(store.getSnapshot().verifiedLocations, [recovered]);

    unsub1();
    unsub2();
  });

  it('uses tenantId filter and explicit limit() in query builder source', () => {
    assert.ok(MAX_VERIFIED_LOCATIONS > 0 && MAX_VERIFIED_LOCATIONS <= 1000);
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useVerifiedLocations.ts'),
      'utf8'
    );
    assert.ok(source.includes("where('tenantId', '==', tenantId)"), 'query must filter by tenantId');
    assert.ok(source.includes('limit(maxResults)'), 'query must apply explicit limit()');
  });
});
