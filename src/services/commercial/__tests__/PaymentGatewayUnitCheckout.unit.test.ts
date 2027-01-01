/**
 * ============================================================
 * FILE: src/services/commercial/__tests__/PaymentGatewayUnitCheckout.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying optional unit-level sectional title metadata
 *   (schemeNumber, sectionNumber) across PaymentGatewayService checkout
 *   session creation, PayFast custom_str5 encoding, webhook fulfillment,
 *   entitlement token issuance/verification, and erf-only backward compatibility.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PaymentGatewayService,
  MockPaymentProvider,
  PayFastPaymentProvider,
  encodeUnitCustomStr5,
  decodeUnitCustomStr5,
  doesEntitlementTokenMatchRequest,
} from '@/services/commercial/PaymentGatewayService';

const TEST_SECRET = 'unit_test_hmac_secret_for_sectional_title_checkout_only';

function createMemoryDb() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    store,
    collection(name: string) {
      return {
        doc(id: string) {
          const key = `${name}/${id}`;
          return {
            key,
            async get() {
              const data = store.get(key);
              return { exists: data !== undefined, data: () => data };
            },
            async set(val: Record<string, unknown>) {
              store.set(key, val);
            },
          };
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (ref: { set: (val: Record<string, unknown>) => Promise<void> }, val: Record<string, unknown>) => Promise<void>;
      }) => Promise<T>
    ): Promise<T> {
      const tx = {
        async get(ref: { get: () => Promise<unknown> }) {
          return ref.get();
        },
        async set(ref: { set: (val: Record<string, unknown>) => Promise<void> }, val: Record<string, unknown>) {
          return ref.set(val);
        },
      };
      return fn(tx);
    },
  };
}

describe('PaymentGatewayService unit-level sectional title checkout', () => {
  it('round-trips schemeNumber and sectionNumber through PayFast custom_str5 and omits when absent', () => {
    const encoded = encodeUnitCustomStr5('SS 124/2018', '12');
    assert.ok(encoded);
    const decoded = decodeUnitCustomStr5(encoded);
    assert.equal(decoded.schemeNumber, 'SS 124/2018');
    assert.equal(decoded.sectionNumber, '12');

    assert.equal(encodeUnitCustomStr5(undefined, undefined), undefined);
    assert.equal(encodeUnitCustomStr5('   ', ''), undefined);
    assert.deepEqual(decodeUnitCustomStr5(''), {});
  });

  it('creates Profile A (R199) and Profile B (R450) checkout sessions with unit metadata and preserves erf-only callers', async () => {
    const db = createMemoryDb();
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test-passphrase-value',
      isSandbox: true,
    });
    const service = new PaymentGatewayService({ provider, db, secretKey: TEST_SECRET });

    // Unit-level Profile A
    const unitSession = await service.createCheckoutSession({
      profile: 'TIER_1_FACTUAL',
      erfNumber: '1029',
      suburb: 'Sea Point',
      schemeNumber: 'SS 124/2018',
      sectionNumber: '12',
      buyerEmail: 'buyer@example.com',
      returnUrl: 'http://localhost:3000/commercial/success',
      cancelUrl: 'http://localhost:3000/commercial/cancel',
    });
    assert.equal(unitSession.amountZar, 199);
    const unitUrl = new URL(unitSession.checkoutUrl);
    assert.ok(unitUrl.searchParams.get('item_name')?.includes('SS 124/2018'));
    assert.ok(unitUrl.searchParams.get('item_name')?.includes('Section 12'));
    const decodedCustom5 = decodeUnitCustomStr5(unitUrl.searchParams.get('custom_str5'));
    assert.equal(decodedCustom5.schemeNumber, 'SS 124/2018');
    assert.equal(decodedCustom5.sectionNumber, '12');

    // Backward-compatible erf-only Profile B
    const erfOnlySession = await service.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      buyerEmail: 'buyer@example.com',
      returnUrl: 'http://localhost:3000/commercial/success',
      cancelUrl: 'http://localhost:3000/commercial/cancel',
    });
    assert.equal(erfOnlySession.amountZar, 450);
    const erfUrl = new URL(erfOnlySession.checkoutUrl);
    assert.equal(erfUrl.searchParams.get('custom_str5'), null);
    assert.equal(
      erfUrl.searchParams.get('item_name'),
      'CapeWise Feasibility Dossier (Erf 1029 Sea Point)'
    );
  });

  it('preserves schemeNumber and sectionNumber through webhook fulfillment and entitlement token verification', async () => {
    const db = createMemoryDb();
    const service = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db,
      secretKey: TEST_SECRET,
    });

    // Guard check: non-COMPLETE webhook still rejected
    const failedRes = await service.processWebhookPayment({
      pspReference: 'pf_fail_1',
      sessionId: 'sess_fail_1',
      amountZar: 199,
      status: 'FAILED',
      buyerEmail: 'buyer@example.com',
      erfNumber: '1029',
      suburb: 'Sea Point',
      schemeNumber: 'SS 124/2018',
      sectionNumber: '12',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(failedRes.success, false);
    assert.equal(failedRes.message, 'PAYMENT_NOT_COMPLETE');

    // Complete webhook mints unit-scoped entitlement token and stores unit fields
    const okRes = await service.processWebhookPayment({
      pspReference: 'pf_ok_unit_1',
      sessionId: 'sess_ok_unit_1',
      amountZar: 450,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '1029',
      suburb: 'Sea Point',
      sg26: 'C016000000000102900000',
      schemeNumber: 'SS 124/2018',
      sectionNumber: '12',
      profile: 'TIER_2_FEASIBILITY',
      sealId: 'seal_unit_test_001',
    });
    assert.equal(okRes.success, true);
    assert.ok(okRes.entitlementToken);

    const verified = service.verifyEntitlementToken(okRes.entitlementToken);
    assert.equal(verified.valid, true);
    assert.equal(verified.schemeNumber, 'SS 124/2018');
    assert.equal(verified.sectionNumber, '12');

    // Matching unit request succeeds
    assert.equal(
      doesEntitlementTokenMatchRequest(verified, {
        buyerEmail: 'buyer@example.com',
        sg26: 'C016000000000102900000',
        profile: 'TIER_2_FEASIBILITY',
        schemeNumber: 'SS 124/2018',
        sectionNumber: '12',
      }),
      true
    );

    // Different section number on same scheme is rejected
    assert.equal(
      doesEntitlementTokenMatchRequest(verified, {
        buyerEmail: 'buyer@example.com',
        sg26: 'C016000000000102900000',
        profile: 'TIER_2_FEASIBILITY',
        schemeNumber: 'SS 124/2018',
        sectionNumber: '14',
      }),
      false
    );

    const persisted = db.store.get('commercial_transactions/pf_ok_unit_1');
    assert.ok(persisted);
    assert.equal(persisted.schemeNumber, 'SS 124/2018');
    assert.equal(persisted.sectionNumber, '12');
  });
});
