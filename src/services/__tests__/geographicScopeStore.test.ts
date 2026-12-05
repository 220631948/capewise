/**
 * ============================================================
 * FILE: src/services/__tests__/geographicScopeStore.test.ts
 * PURPOSE:
 *   Regression tests for the shared geographic scope store: additive
 *   add/remove/clear, snapshot stability, subscriber notification, and the
 *   per-suburb cache. Guards the Phase 4 defect where each component owned
 *   a private scope copy.
 *
 * RUN:
 *   npx tsx --test src/services/__tests__/geographicScopeStore.test.ts
 * ============================================================
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addSuburbToScope,
  clearGeographicScope,
  getActiveSuburbsSnapshot,
  getCachedSuburbResults,
  removeSuburbFromScope,
  resetGeographicScopeForTests,
  setCachedSuburbResults,
  subscribeToGeographicScope,
} from '../geographicScopeStore.ts';

beforeEach(() => {
  resetGeographicScopeForTests();
});

describe('geographicScopeStore', () => {
  it('adds suburbs additively and ignores duplicates/blank names', () => {
    addSuburbToScope('Sea Point');
    addSuburbToScope('  Sea Point  ');
    addSuburbToScope('   ');
    addSuburbToScope('Woodstock');
    assert.deepEqual(Array.from(getActiveSuburbsSnapshot()).sort(), ['Sea Point', 'Woodstock']);
  });

  it('returns a new snapshot reference on change', () => {
    const before = getActiveSuburbsSnapshot();
    addSuburbToScope('Athlone');
    assert.notEqual(getActiveSuburbsSnapshot(), before);
  });

  it('removes suburbs and clears back to citywide', () => {
    addSuburbToScope('Athlone');
    addSuburbToScope('Langa');
    removeSuburbFromScope('Athlone');
    assert.deepEqual(Array.from(getActiveSuburbsSnapshot()), ['Langa']);
    clearGeographicScope();
    assert.equal(getActiveSuburbsSnapshot().size, 0);
  });

  it('notifies subscribers on change and stops after unsubscribe', () => {
    let calls = 0;
    const unsubscribe = subscribeToGeographicScope(() => {
      calls += 1;
    });
    addSuburbToScope('Langa');
    assert.equal(calls, 1);
    addSuburbToScope('Langa');
    assert.equal(calls, 1, 'duplicate add must not publish');
    removeSuburbFromScope('Langa');
    assert.equal(calls, 2);
    unsubscribe();
    addSuburbToScope('Athlone');
    assert.equal(calls, 2);
  });

  it('shares one scope across independent readers', () => {
    addSuburbToScope('Woodstock');
    // Two "components" read the same module state, not private copies.
    assert.equal(getActiveSuburbsSnapshot(), getActiveSuburbsSnapshot());
    assert.ok(getActiveSuburbsSnapshot().has('Woodstock'));
  });

  it('stores per-suburb cache entries until reset', () => {
    setCachedSuburbResults('Langa', [{ id: 1 }]);
    assert.deepEqual(getCachedSuburbResults('Langa'), [{ id: 1 }]);
    resetGeographicScopeForTests();
    assert.equal(getCachedSuburbResults('Langa'), undefined);
    assert.equal(getActiveSuburbsSnapshot().size, 0);
  });
});
