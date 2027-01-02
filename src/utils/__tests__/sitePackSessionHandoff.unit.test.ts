/**
 * ============================================================
 * FILE: src/utils/__tests__/sitePackSessionHandoff.unit.test.ts
 * PURPOSE:
 *   Unit tests for sessionStorage handoff helpers bridging
 *   CommercialSnapshotCheckoutModal, CommercialSuccessPage,
 *   CadPreviewPage, and CadDxfExportCard.
 *
 * RESPONSIBILITIES:
 *   - Verify pending checkout context round-trip and 2-hour TTL expiry.
 *   - Verify verified 24-hour entitlement matching by sg26 and erf+suburb fallback.
 *   - Verify parcel isolation (parcel A entitlement never matches parcel B).
 *   - Verify removal of expired or revoked tokens.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/utils/sitePackSessionHandoff.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../sitePackSessionHandoff.ts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit test suite for Site Pack session handoff utility.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSitePackCheckoutContext,
  findSitePackEntitlementForParcel,
  readSitePackCheckoutContext,
  removeSitePackEntitlement,
  saveSitePackCheckoutContext,
  saveSitePackEntitlement,
} from '../sitePackSessionHandoff.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('sitePackSessionHandoff', () => {
  const g = globalThis as Record<string, unknown>;
  let prevSessionStorage: unknown;

  beforeEach(() => {
    prevSessionStorage = g.sessionStorage;
    g.sessionStorage = createMemoryStorage();
  });

  afterEach(() => {
    if (prevSessionStorage === undefined) {
      delete g.sessionStorage;
    } else {
      g.sessionStorage = prevSessionStorage;
    }
  });

  it('persists and reads pending checkout context and expires it after 2 hours', () => {
    const now = 1_700_000_000_000;
    saveSitePackCheckoutContext({
      originPath: '/cad-preview',
      erfNumber: '1029',
      suburb: 'Retreat',
      sg26: 'c01600070000102900000',
      zoningCode: 'sr1',
      coordinateMode: 'georeferenced_lo19',
      buyerEmail: 'architect@studio.co.za',
      savedAt: now,
    });

    const loaded = readSitePackCheckoutContext(now + 5 * 60 * 1000);
    assert.ok(loaded);
    assert.equal(loaded.originPath, '/cad-preview');
    assert.equal(loaded.erfNumber, '1029');
    assert.equal(loaded.sg26, 'C01600070000102900000');
    assert.equal(loaded.zoningCode, 'SR1');
    assert.equal(loaded.coordinateMode, 'georeferenced_lo19');
    assert.equal(loaded.buyerEmail, 'architect@studio.co.za');

    // Expired after >2 hours
    assert.equal(readSitePackCheckoutContext(now + 3 * 60 * 60 * 1000), null);

    saveSitePackCheckoutContext({
      originPath: '/app/map',
      erfNumber: '1029',
      suburb: 'Retreat',
      sg26: null,
      zoningCode: 'SR1',
      coordinateMode: 'local_metric',
      buyerEmail: 'planner@studio.co.za',
      savedAt: now,
    });
    clearSitePackCheckoutContext();
    assert.equal(readSitePackCheckoutContext(now), null);
  });

  it('matches verified entitlements strictly by parcel sg26 and isolates other parcels', () => {
    const now = 1_700_000_000_000;
    saveSitePackEntitlement({
      entitlementToken: 'sitepack-grant-parcel-a',
      sealId: 'seal-a',
      shortCode: 'CW-AAA11111',
      sg26: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Retreat',
      buyerEmail: 'buyer@studio.co.za',
      savedAt: now,
      expiresAt: now + 60_000,
    });

    const matched = findSitePackEntitlementForParcel(
      { sg26: 'c01600070000102900000', erfNumber: '1029', suburb: 'Retreat' },
      now + 1000
    );
    assert.ok(matched);
    assert.equal(matched.entitlementToken, 'sitepack-grant-parcel-a');
    assert.equal(matched.buyerEmail, 'buyer@studio.co.za');

    // Different parcel must NOT match
    const other = findSitePackEntitlementForParcel(
      { sg26: 'C01600070000142200000', erfNumber: '1422', suburb: 'Sea Point' },
      now + 1000
    );
    assert.equal(other, null);

    // Expired token is pruned
    const expired = findSitePackEntitlementForParcel(
      { sg26: 'C01600070000102900000' },
      now + 120_000
    );
    assert.equal(expired, null);
  });

  it('removes a specific parcel entitlement when invalidated', () => {
    const now = 1_700_000_000_000;
    saveSitePackEntitlement({
      entitlementToken: 'sitepack-grant-remove',
      sealId: 'seal-rm',
      sg26: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Retreat',
      savedAt: now,
      expiresAt: now + 86_400_000,
    });
    removeSitePackEntitlement({
      sg26: 'C01600070000102900000',
      entitlementToken: 'sitepack-grant-remove',
    });
    assert.equal(
      findSitePackEntitlementForParcel({ sg26: 'C01600070000102900000' }, now + 1000),
      null
    );
  });
});
