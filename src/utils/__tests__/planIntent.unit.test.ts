/**
 * ============================================================
 * FILE: src/utils/__tests__/planIntent.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/planIntent.ts verifying strict PaidPlanTier
 *   validation, sessionStorage persistence and TTL expiration, logout
 *   storage purge compatibility, and post-auth redirect precedence.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_INTENT_STORAGE_KEY,
  PLAN_INTENT_TTL_MS,
  buildCheckoutHandoffPath,
  clearPendingPlanIntent,
  extractPaidPlanFromSearch,
  parsePaidPlanTier,
  readPendingPlanIntent,
  resolvePendingPlanIntent,
  resolvePostAuthDestination,
  savePendingPlanIntent,
} from '@/utils/planIntent';
import { purgeCapewiseStorage } from '@/lib/capewiseStorage';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('planIntent helper', () => {
  it('validates only canonical PaidPlanTier values via isPaidPlanTier', () => {
    assert.strictEqual(parsePaidPlanTier('pro'), 'pro');
    assert.strictEqual(parsePaidPlanTier('team'), 'team');
    assert.strictEqual(parsePaidPlanTier('enterprise'), 'enterprise');
    assert.strictEqual(parsePaidPlanTier(' TEAM '), 'team');
    assert.strictEqual(parsePaidPlanTier('free'), null);
    assert.strictEqual(parsePaidPlanTier('unknown'), null);
    assert.strictEqual(parsePaidPlanTier(''), null);
    assert.strictEqual(parsePaidPlanTier(null), null);
    assert.strictEqual(parsePaidPlanTier(123), null);

    assert.strictEqual(extractPaidPlanFromSearch('?plan=pro'), 'pro');
    assert.strictEqual(extractPaidPlanFromSearch('?plan=free'), null);
    assert.strictEqual(extractPaidPlanFromSearch('?foo=bar'), null);
  });

  it('persists plan intent with TTL, expires cleanly, and clears on logout purge', () => {
    const storage = createMemoryStorage();
    const baseNow = 1_700_000_000_000;

    assert.strictEqual(savePendingPlanIntent('free', { storage, now: baseNow }), null);
    assert.strictEqual(storage.getItem(PLAN_INTENT_STORAGE_KEY), null);

    assert.strictEqual(savePendingPlanIntent('team', { storage, now: baseNow }), 'team');
    assert.strictEqual(readPendingPlanIntent({ storage, now: baseNow + 1000 }), 'team');

    // After TTL expires, reading returns null and removes the stale key
    assert.strictEqual(
      readPendingPlanIntent({ storage, now: baseNow + PLAN_INTENT_TTL_MS + 1 }),
      null,
    );
    assert.strictEqual(storage.getItem(PLAN_INTENT_STORAGE_KEY), null);

    // Malformed JSON is cleaned up safely
    storage.setItem(PLAN_INTENT_STORAGE_KEY, '{not-json');
    assert.strictEqual(readPendingPlanIntent({ storage, now: baseNow }), null);
    assert.strictEqual(storage.getItem(PLAN_INTENT_STORAGE_KEY), null);

    // Logout storage purge clears capewise_pending_plan_intent automatically
    savePendingPlanIntent('enterprise', { storage, now: baseNow });
    purgeCapewiseStorage([storage]);
    assert.strictEqual(storage.getItem(PLAN_INTENT_STORAGE_KEY), null);
  });

  it('prefers URL ?plan= over sessionStorage and persists it for auth toggles / SSO', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    savePendingPlanIntent('pro', { storage, now });
    assert.strictEqual(resolvePendingPlanIntent('?plan=team', { storage, now }), 'team');
    assert.strictEqual(readPendingPlanIntent({ storage, now }), 'team');

    // Falls back to sessionStorage when URL lacks ?plan=
    assert.strictEqual(resolvePendingPlanIntent('', { storage, now }), 'team');

    clearPendingPlanIntent({ storage });
    assert.strictEqual(resolvePendingPlanIntent('', { storage, now }), null);
  });

  it('enforces post-auth redirect precedence: /join invite & deep-link > plan intent > /app/map, while rejecting open redirects', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;
    savePendingPlanIntent('team', { storage, now });

    // 1. /join invite flow always wins over stored and URL plan intent
    assert.deepStrictEqual(
      resolvePostAuthDestination({
        from: { pathname: '/join', search: '?invite=INV-123456', hash: '' },
        search: '?plan=enterprise',
        storage,
        now,
      }),
      { pathname: '/join', search: '?invite=INV-123456', hash: '' },
    );

    // 2. Explicit internal deep link wins over stored plan intent
    assert.deepStrictEqual(
      resolvePostAuthDestination({
        from: { pathname: '/app/parcel/12345', search: '?tab=zoning', hash: '#details' },
        search: '?plan=pro',
        storage,
        now,
      }),
      { pathname: '/app/parcel/12345', search: '?tab=zoning', hash: '#details' },
    );

    // 3. Open-redirect vector is rejected; valid plan intent still routes to checkout handoff
    assert.strictEqual(
      resolvePostAuthDestination({
        from: '//evil.example/phish',
        search: '',
        storage,
        now,
      }),
      buildCheckoutHandoffPath('team'),
    );

    // 4. Valid URL ?plan= routes to /app/billing/checkout?plan=<id>
    assert.strictEqual(
      resolvePostAuthDestination({
        from: null,
        search: '?plan=pro',
        storage,
        now,
      }),
      '/app/billing/checkout?plan=pro',
    );

    // 5. No explicit return path and no valid plan intent falls back to /app/map
    clearPendingPlanIntent({ storage });
    assert.strictEqual(
      resolvePostAuthDestination({
        from: null,
        search: '?plan=free',
        storage,
        now,
      }),
      '/app/map',
    );
  });
});
