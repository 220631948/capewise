/**
 * ============================================================
 * FILE: src/store/__tests__/mapLayerStore.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared canonical active map layers external store
 *   (`src/store/mapLayerStore.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify canonicalization of legacy layer IDs and deduplication
 *   - Verify toggleLayer adds/removes layers, marks hasUserMutated, and notifies
 *     subscribers
 *   - Verify seedInitialLayers preserves non-map user toggles when force is false
 *     and honors URL/Lighthouse overrides when force is true
 *
 * ARCHITECTURE ROLE:
 *   Pure Node unit test suite for src/store/mapLayerStore.ts.
 *
 * KEY ELEMENTS:
 *   - mapLayerStore, canonicalizeLayerList
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../mapLayerStore
 *
 * DATA FLOW:
 *   Input:  Direct store mutations and seed calls
 *   Output: Assertions on canonical activeLayers and subscriber callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to verify shared active map layer state contract.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeLayerList, mapLayerStore } from '../mapLayerStore';

describe('mapLayerStore', () => {
  beforeEach(() => {
    mapLayerStore.resetForTesting(['erf_boundaries', 'zoning_dms']);
  });

  it('canonicalizes legacy layer aliases and deduplicates entries', () => {
    const canonical = canonicalizeLayerList([
      'wcgp-cadastre-vector',
      'erf_boundaries',
      'zoning_dms',
      '  suburb_boundaries  ',
    ]);
    assert.deepEqual(canonical, ['erf_boundaries', 'zoning_dms', 'suburb_boundaries']);
  });

  it('toggles layers on and off, notifies subscribers, and marks hasUserMutated', () => {
    let notifications = 0;
    const unsubscribe = mapLayerStore.subscribe(() => {
      notifications += 1;
    });

    try {
      assert.equal(mapLayerStore.getState().hasUserMutated, false);

      mapLayerStore.toggleLayer('suburb_boundaries');
      assert.deepEqual(mapLayerStore.getState().activeLayers, [
        'erf_boundaries',
        'zoning_dms',
        'suburb_boundaries',
      ]);
      assert.equal(mapLayerStore.getState().hasUserMutated, true);
      assert.equal(notifications, 1);

      mapLayerStore.toggleLayer('zoning_dms');
      assert.deepEqual(mapLayerStore.getState().activeLayers, [
        'erf_boundaries',
        'suburb_boundaries',
      ]);
      assert.equal(notifications, 2);
    } finally {
      unsubscribe();
    }
  });

  it('preserves user toggles on non-forced mount seeds while honoring forced URL overrides', () => {
    mapLayerStore.toggleLayer('suburb_boundaries');
    assert.deepEqual(mapLayerStore.getState().activeLayers, [
      'erf_boundaries',
      'zoning_dms',
      'suburb_boundaries',
    ]);

    // Non-forced cold-start seed (e.g. navigating from /app/dashboard -> /app/map) preserves toggle
    const preserved = mapLayerStore.seedInitialLayers(['erf_boundaries', 'zoning_dms'], {
      force: false,
    });
    assert.deepEqual(preserved, ['erf_boundaries', 'zoning_dms', 'suburb_boundaries']);

    // Forced URL ?layers= override wins
    const overridden = mapLayerStore.seedInitialLayers(['wcgp-cadastre-vector'], {
      force: true,
    });
    assert.deepEqual(overridden, ['erf_boundaries']);
  });
});
