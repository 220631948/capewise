/**
 * ============================================================
 * FILE: src/utils/__tests__/buyerIntent.unit.test.ts
 * PURPOSE:
 *   Unit tests for the sessionStorage buyer intent bridge
 *   (src/utils/buyerIntent.ts), verifying TTL expiration, storage error
 *   resilience, open-redirect rejection, consumption clearing, and
 *   post-auth destination resolution precedence.
 *
 * RESPONSIBILITIES:
 *   - Verify save/read/consume/clear lifecycle with valid fields
 *   - Verify 30-minute expiration window clears stale intent
 *   - Verify private-browsing / throwing sessionStorage degrades cleanly
 *   - Verify unsafe returnPath vectors are rejected via isSafeInternalPath
 *   - Verify precedence: location.state?.from -> sessionStorage -> /app/map
 *   - Verify /app/settings destinations receive pending plan/erf/suburb/source params
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test and test:discover.
 *
 * KEY ELEMENTS:
 *   - saveBuyerIntent, readBuyerIntent, consumeBuyerIntent, clearBuyerIntent
 *   - peekAuthReturnDestination, consumeAuthReturnDestination
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/buyerIntent
 *
 * DATA FLOW:
 *   Input: Stubbed Storage implementations and candidate intent payloads
 *   Output: TAP assertions verifying buyer intent invariants
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests for buyerIntent sessionStorage bridge.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUYER_INTENT_STORAGE_KEY,
  BUYER_INTENT_TTL_MS,
  clearBuyerIntent,
  consumeAuthReturnDestination,
  consumeBuyerIntent,
  peekAuthReturnDestination,
  readBuyerIntent,
  saveBuyerIntent,
  type BuyerIntentStorageLike,
} from '@/utils/buyerIntent';

function createMemoryStorage(): BuyerIntentStorageLike & { dump: () => Map<string, string> } {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    dump: () => store,
  };
}

describe('buyerIntent sessionStorage bridge', () => {
  it('saves, reads, and consumes validated buyer intent records', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    const saved = saveBuyerIntent(
      {
        returnPath: '/app/settings?tab=billing',
        plan: 'pro',
        erf: ' 1029 ',
        suburb: 'Sea Point',
        source: 'landing_pricing',
      },
      { storage, now },
    );

    assert.deepEqual(saved, {
      returnPath: '/app/settings?tab=billing',
      plan: 'pro',
      erf: '1029',
      suburb: 'Sea Point',
      source: 'landing_pricing',
      createdAt: now,
    });

    const read = readBuyerIntent({ storage, now: now + 5_000 });
    assert.deepEqual(read, saved);

    const consumed = consumeBuyerIntent({ storage, now: now + 5_000 });
    assert.deepEqual(consumed, saved);
    assert.equal(storage.getItem(BUYER_INTENT_STORAGE_KEY), null);
    assert.equal(readBuyerIntent({ storage, now: now + 5_000 }), null);
  });

  it('expires stored intent after 30 minutes and removes stale entries', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    saveBuyerIntent(
      {
        returnPath: '/app/map?erf=1029',
        erf: '1029',
        source: 'api_error_banner',
      },
      { storage, now },
    );

    assert.ok(
      readBuyerIntent({ storage, now: now + BUYER_INTENT_TTL_MS }),
      'intent at exact 30-minute boundary should still be valid',
    );

    const expired = readBuyerIntent({ storage, now: now + BUYER_INTENT_TTL_MS + 1 });
    assert.equal(expired, null);
    assert.equal(
      storage.getItem(BUYER_INTENT_STORAGE_KEY),
      null,
      'expired record must be evicted from storage',
    );
  });

  it('rejects open-redirect returnPath values on both save and read', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    assert.equal(
      saveBuyerIntent({ returnPath: '//evil.example/phish' }, { storage, now }),
      null,
    );
    assert.equal(
      saveBuyerIntent({ returnPath: 'https://evil.example/app/map' }, { storage, now }),
      null,
    );
    assert.equal(
      saveBuyerIntent({ returnPath: '/\\evil.example' }, { storage, now }),
      null,
    );

    // Tampered storage payload with unsafe returnPath must be dropped on read
    storage.setItem(
      BUYER_INTENT_STORAGE_KEY,
      JSON.stringify({
        returnPath: '//evil.example/steal',
        plan: 'pro',
        createdAt: now,
      }),
    );
    assert.equal(readBuyerIntent({ storage, now }), null);
    assert.equal(storage.getItem(BUYER_INTENT_STORAGE_KEY), null);
  });

  it('degrades cleanly when sessionStorage is unavailable or throws', () => {
    const throwingStorage: BuyerIntentStorageLike = {
      getItem: () => {
        throw new Error('SecurityError: storage denied');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError: storage denied');
      },
    };

    assert.equal(
      saveBuyerIntent({ returnPath: '/app/map?erf=1029', plan: 'pro' }, { storage: throwingStorage }),
      null,
    );
    assert.equal(readBuyerIntent({ storage: throwingStorage }), null);
    assert.equal(consumeBuyerIntent({ storage: throwingStorage }), null);
    assert.doesNotThrow(() => clearBuyerIntent({ storage: throwingStorage }));
    assert.equal(
      consumeAuthReturnDestination(null, { storage: throwingStorage }),
      '/app/map',
    );

    // Null storage (SSR / private mode)
    assert.equal(saveBuyerIntent({ returnPath: '/app/map' }, { storage: null }), null);
    assert.equal(readBuyerIntent({ storage: null }), null);
  });

  it('clears malformed JSON records safely on read', () => {
    const storage = createMemoryStorage();
    storage.setItem(BUYER_INTENT_STORAGE_KEY, '{not-valid-json');
    assert.equal(readBuyerIntent({ storage }), null);
    assert.equal(storage.getItem(BUYER_INTENT_STORAGE_KEY), null);
  });

  it('resolves auth destinations in strict order: location.state.from -> sessionStorage -> /app/map', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    saveBuyerIntent(
      {
        returnPath: '/app/settings?tab=billing',
        plan: 'pro',
        source: 'landing_pricing',
      },
      { storage, now },
    );

    // 1. location.state.from wins over sessionStorage and clears stale storage
    const fromState = consumeAuthReturnDestination(
      { pathname: '/app/parcel/555', search: '?tab=planning', hash: '#rights' },
      { storage, now },
    );
    assert.deepEqual(fromState, {
      pathname: '/app/parcel/555',
      search: '?tab=planning',
      hash: '#rights',
    });
    assert.equal(storage.getItem(BUYER_INTENT_STORAGE_KEY), null);

    // 2. Without location.state.from, sessionStorage intent is used and enriched for /app/settings
    saveBuyerIntent(
      {
        returnPath: '/app/settings?tab=billing',
        plan: 'team',
        erf: '1029',
        suburb: 'Sea Point',
        source: 'sectional-units',
      },
      { storage, now },
    );

    // Peek must not clear storage
    const peeked = peekAuthReturnDestination(null, { storage, now });
    assert.equal(
      peeked,
      '/app/settings?tab=billing&plan=team&erf=1029&suburb=Sea+Point&source=sectional-units',
    );
    assert.ok(storage.getItem(BUYER_INTENT_STORAGE_KEY));

    const fromStorage = consumeAuthReturnDestination(null, { storage, now });
    assert.equal(
      fromStorage,
      '/app/settings?tab=billing&plan=team&erf=1029&suburb=Sea+Point&source=sectional-units',
    );
    assert.equal(storage.getItem(BUYER_INTENT_STORAGE_KEY), null);

    // 3. Fallback when both are absent
    assert.equal(consumeAuthReturnDestination(null, { storage, now }), '/app/map');
  });

  it('clears stored intent explicitly via clearBuyerIntent (used on sign-out)', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    saveBuyerIntent({ returnPath: '/app/map?erf=2048', erf: '2048' }, { storage, now });
    assert.ok(readBuyerIntent({ storage, now }));

    clearBuyerIntent({ storage });
    assert.equal(readBuyerIntent({ storage, now }), null);
  });
});
