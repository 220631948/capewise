/**
 * ============================================================
 * FILE: src/services/commercial/__tests__/CommercialOrderService.test.ts
 * PURPOSE:
 *   Unit tests for CommercialOrderService and PaymentGatewayService upgrade
 *   delta / uid propagation logic.
 *
 * RESPONSIBILITIES:
 *   - Verify prior paid TIER_1_FACTUAL lookup by uid and by Firebase-verified email
 *   - Verify unverified email (verifiedEmail: null) cannot match another user's email purchase
 *   - Verify canonical parcel matching by sg26 with fallback to normalized erfNumber + suburb
 *   - Verify PaymentGatewayService.createCheckoutSession computes R251 (isUpgrade: true)
 *     vs R450 (isUpgrade: false) and propagates uid via PayFast custom_str5
 *   - Verify listPurchasedDossiersForUser sorts newest first, deduplicates uid + email,
 *     and computes upgrade eligibility per parcel
 *   - Verify verifyOrderOwnershipBySealId returns 403 for another user's sealId and 404 when missing
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/services/commercial/CommercialOrderService.ts and
 *   src/services/commercial/PaymentGatewayService.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  findPriorTier1PaidAmountZar,
  listPurchasedDossiersForUser,
  verifyOrderOwnershipBySealId,
  doesOrderMatchParcel,
  type CommercialOrderDb,
} from '../CommercialOrderService.ts';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
  MockPaymentProvider,
} from '../PaymentGatewayService.ts';

function createMockDb(records: Array<{ id: string; data: Record<string, unknown> }>): CommercialOrderDb {
  return {
    collection: (name: string) => ({
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          if (name !== 'commercial_transactions') {
            return { empty: true, docs: [] };
          }
          const matched = records.filter((r) => r.data[field] === value);
          return {
            empty: matched.length === 0,
            docs: matched.map((r) => ({ id: r.id, data: () => r.data })),
          };
        },
      }),
    }),
  };
}

describe('CommercialOrderService', () => {
  it('matches prior paid TIER_1_FACTUAL order by uid + sg26 and computes R251 upgrade delta', async () => {
    const db = createMockDb([
      {
        id: 'pf_1001',
        data: {
          pspReference: 'pf_1001',
          status: 'PAID',
          uid: 'user-abc',
          buyerEmail: 'buyer@example.com',
          sg26: 'C01600070000102900000',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-t1-1029',
          shortCode: 'CW-1029T1',
          paidAt: '2026-12-20T10:00:00.000Z',
        },
      },
    ]);

    const prior = await findPriorTier1PaidAmountZar(
      db,
      { uid: 'user-abc', verifiedEmail: null },
      { sg26: 'c01600070000102900000', erfNumber: '1029', suburb: 'Sea Point' }
    );
    assert.strictEqual(prior.priorPaidAmountZar, 199);
    assert.strictEqual(prior.priorOrderId, 'pf_1001');

    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: { collection: () => ({ doc: () => ({}) }), runTransaction: async (fn) => fn({}) },
      secretKey: 'unit-test-hmac-secret-key-for-upgrade-check',
    });

    const session = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      sg26: 'C01600070000102900000',
      buyerEmail: 'buyer@example.com',
      uid: 'user-abc',
      priorPaidAmountZar: prior.priorPaidAmountZar,
      returnUrl: 'http://localhost:3000/commercial/success',
      cancelUrl: 'http://localhost:3000/commercial/cancel',
    });

    assert.strictEqual(session.amountZar, 251);
    assert.strictEqual(session.isUpgrade, true);
  });

  it('matches prior guest purchase by verified email + normalized erf/suburb fallback and rejects different parcel', async () => {
    const db = createMockDb([
      {
        id: 'pf_2001',
        data: {
          pspReference: 'pf_2001',
          status: 'PAID',
          uid: null,
          buyerEmail: 'guest.buyer@example.com',
          sg26: null,
          erfNumber: 'Erf 55443',
          suburb: '  claremont  ',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-t1-55443',
          paidAt: '2026-12-18T08:00:00.000Z',
        },
      },
    ]);

    // Same parcel via normalized erf + suburb with verified email
    const matched = await findPriorTier1PaidAmountZar(
      db,
      { uid: 'new-uid-999', verifiedEmail: 'guest.buyer@example.com' },
      { sg26: null, erfNumber: '55443', suburb: 'CLAREMONT' }
    );
    assert.strictEqual(matched.priorPaidAmountZar, 199);

    // Different parcel -> no discount (R450 full price)
    const differentParcel = await findPriorTier1PaidAmountZar(
      db,
      { uid: 'new-uid-999', verifiedEmail: 'guest.buyer@example.com' },
      { sg26: null, erfNumber: '99999', suburb: 'Claremont' }
    );
    assert.strictEqual(differentParcel.priorPaidAmountZar, 0);

    // Unverified email (verifiedEmail: null) -> cannot match guest order
    const unverified = await findPriorTier1PaidAmountZar(
      db,
      { uid: 'new-uid-999', verifiedEmail: null },
      { sg26: null, erfNumber: '55443', suburb: 'Claremont' }
    );
    assert.strictEqual(unverified.priorPaidAmountZar, 0);
  });

  it('propagates uid via PayFast custom_str5 in createCheckoutSession', async () => {
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: 'test-merchant-key',
      passphrase: 'test-passphrase-value',
      isSandbox: true,
    });
    const gateway = new PaymentGatewayService({
      provider,
      db: { collection: () => ({ doc: () => ({}) }), runTransaction: async (fn) => fn({}) },
      secretKey: 'unit-test-hmac-secret-key-for-payfast-uid',
    });

    const session = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      sg26: 'C01600070000102900000',
      buyerEmail: 'buyer@example.com',
      uid: 'uid-signed-in-42',
      priorPaidAmountZar: 199,
      returnUrl: 'http://localhost:3000/commercial/success',
      cancelUrl: 'http://localhost:3000/commercial/cancel',
    });

    assert.strictEqual(session.amountZar, 251);
    assert.strictEqual(session.isUpgrade, true);
    const parsedUrl = new URL(session.checkoutUrl);
    assert.strictEqual(parsedUrl.searchParams.get('custom_str5'), 'uid-signed-in-42');
    assert.strictEqual(parsedUrl.searchParams.get('amount'), '251.00');
  });

  it('lists PAID dossiers sorted newest first, deduplicates uid + email, and computes Tier 2 upgrade eligibility', async () => {
    const db = createMockDb([
      {
        id: 'tx_old_t1',
        data: {
          pspReference: 'tx_old_t1',
          status: 'PAID',
          uid: 'user-1',
          buyerEmail: 'owner@example.com',
          sg26: 'C01600070000102900000',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-old-1029',
          shortCode: 'CW-OLD1029',
          paidAt: '2026-12-01T09:00:00.000Z',
        },
      },
      {
        id: 'tx_upgraded_t1',
        data: {
          pspReference: 'tx_upgraded_t1',
          status: 'PAID',
          uid: null,
          buyerEmail: 'owner@example.com',
          sg26: 'C01600070000205000000',
          erfNumber: '2050',
          suburb: 'Camps Bay',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-t1-2050',
          shortCode: 'CW-2050T1',
          paidAt: '2026-12-10T09:00:00.000Z',
        },
      },
      {
        id: 'tx_newest_t2',
        data: {
          pspReference: 'tx_newest_t2',
          status: 'PAID',
          uid: 'user-1',
          buyerEmail: 'owner@example.com',
          sg26: 'C01600070000205000000',
          erfNumber: '2050',
          suburb: 'Camps Bay',
          profile: 'TIER_2_FEASIBILITY',
          amountZar: 251,
          sealId: 'seal-t2-2050',
          shortCode: 'CW-2050T2',
          paidAt: '2026-12-25T15:00:00.000Z',
        },
      },
      {
        id: 'tx_pending',
        data: {
          pspReference: 'tx_pending',
          status: 'PENDING',
          uid: 'user-1',
          buyerEmail: 'owner@example.com',
          erfNumber: '777',
          suburb: 'Rondebosch',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-pending',
          paidAt: '2026-12-29T10:00:00.000Z',
        },
      },
    ]);

    const orders = await listPurchasedDossiersForUser(db, {
      uid: 'user-1',
      verifiedEmail: 'owner@example.com',
    });

    assert.strictEqual(orders.length, 3, 'should exclude PENDING and deduplicate uid + email');
    assert.deepStrictEqual(
      orders.map((o) => o.sealId),
      ['seal-t2-2050', 'seal-t1-2050', 'seal-old-1029'],
      'must be sorted newest first by paidAt'
    );

    const t2Order = orders[0];
    assert.strictEqual(t2Order.canUpgradeToTier2, false);
    assert.strictEqual(t2Order.upgradePriceZar, null);

    const alreadyUpgradedT1 = orders[1];
    assert.strictEqual(
      alreadyUpgradedT1.canUpgradeToTier2,
      false,
      'Tier 1 parcel that already has a PAID Tier 2 order must not offer upgrade again'
    );

    const upgradeableT1 = orders[2];
    assert.strictEqual(upgradeableT1.canUpgradeToTier2, true);
    assert.strictEqual(upgradeableT1.upgradePriceZar, 251);
    assert.strictEqual(upgradeableT1.priorPaidAmountZar, 199);
  });

  it('enforces sealId ownership on refresh-download (allows owner, returns 403 for other user, 404 for unknown)', async () => {
    const db = createMockDb([
      {
        id: 'tx_owner',
        data: {
          pspReference: 'tx_owner',
          status: 'PAID',
          uid: 'user-owner',
          buyerEmail: 'owner@example.com',
          erfNumber: '1029',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal-owned-1',
          shortCode: 'CW-OWN1',
          paidAt: '2026-12-01T10:00:00.000Z',
        },
      },
    ]);

    const ownerByUid = await verifyOrderOwnershipBySealId(db, 'seal-owned-1', {
      uid: 'user-owner',
      verifiedEmail: null,
    });
    assert.strictEqual(ownerByUid.ok, true);

    const ownerByVerifiedEmail = await verifyOrderOwnershipBySealId(db, 'seal-owned-1', {
      uid: 'different-uid',
      verifiedEmail: 'owner@example.com',
    });
    assert.strictEqual(ownerByVerifiedEmail.ok, true);

    const otherUser = await verifyOrderOwnershipBySealId(db, 'seal-owned-1', {
      uid: 'attacker-uid',
      verifiedEmail: 'attacker@example.com',
    });
    assert.strictEqual(otherUser.ok, false);
    if (!otherUser.ok) {
      assert.strictEqual(otherUser.status, 403);
    }

    const unknownSeal = await verifyOrderOwnershipBySealId(db, 'seal-does-not-exist', {
      uid: 'user-owner',
      verifiedEmail: 'owner@example.com',
    });
    assert.strictEqual(unknownSeal.ok, false);
    if (!unknownSeal.ok) {
      assert.strictEqual(unknownSeal.status, 404);
    }
  });

  it('doesOrderMatchParcel compares sg26 first and falls back to normalized erf + suburb', () => {
    assert.strictEqual(
      doesOrderMatchParcel(
        { sg26: 'C01600070000102900000', erfNumber: '1029', suburb: 'Sea Point' },
        { sg26: 'c01600070000102900000', erfNumber: '1029', suburb: 'Other' }
      ),
      true
    );
    assert.strictEqual(
      doesOrderMatchParcel(
        { sg26: 'C01600070000102900000', erfNumber: '1029', suburb: 'Sea Point' },
        { sg26: 'C01600070000999900000', erfNumber: '1029', suburb: 'Sea Point' }
      ),
      false
    );
    assert.strictEqual(
      doesOrderMatchParcel(
        { sg26: null, erfNumber: 'Erf 1029', suburb: 'Sea  Point' },
        { sg26: null, erfNumber: '1029', suburb: 'SEA POINT' }
      ),
      true
    );
  });
});
