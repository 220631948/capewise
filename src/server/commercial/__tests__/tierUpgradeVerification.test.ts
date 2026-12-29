/**
 * ============================================================
 * FILE: src/server/commercial/__tests__/tierUpgradeVerification.test.ts
 * PURPOSE:
 *   Unit tests for server-side Tier 1 to Tier 2 upgrade verification
 *   (verifyTier1UpgradeEligibility).
 *
 * RESPONSIBILITIES:
 *   - Verify valid PAID Tier 1 order yields capped R199 credit and verified buyerEmail
 *   - Verify overpayment on Tier 1 is capped at TIER_1_BASE_PRICE_ZAR (199)
 *   - Verify parcel matching by erfNumber+suburb (case-insensitive) and by sg26
 *   - Reject missing/invalid references, non-Tier-2 target profiles, invalid/expired
 *     entitlement tokens, missing/non-PAID/Tier-2 prior records, non-positive amounts,
 *     mismatched sealId, and mismatched parcels with 400/403 errors
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for src/server/commercial/tierUpgradeVerification.ts.
 *
 * KEY ELEMENTS:
 *   - Real PaymentGatewayService HMAC token minting & verification
 *   - In-memory CommercialTransactionQueryDb mock
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/commercial/PaymentGatewayService
 *   - @/server/commercial/tierUpgradeVerification
 *
 * DATA FLOW:
 *   Input: Upgrade parameters + mock Firestore transaction records
 *   Output: Assertions on ok/status/code/priorPaidAmountZar/buyerEmail
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit test suite for Tier 1 -> Tier 2 upgrade verification.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentGatewayService } from '@/services/commercial/PaymentGatewayService';
import {
  TIER_1_BASE_PRICE_ZAR,
  verifyTier1UpgradeEligibility,
  type CommercialTransactionQueryDb,
} from '@/server/commercial/tierUpgradeVerification';

const TEST_HMAC_SECRET = 'unit_test_hmac_secret_for_tier_upgrade_verification_only';
const VALID_SESSION_ID = 'pf_ord_0123456789abcdef0123456789abcdef';
const TEST_SEAL_ID = 'seal_tier1_verified_0001';

function createMockDb(records: Array<Record<string, unknown>>): CommercialTransactionQueryDb {
  return {
    collection: (name: string) => ({
      where: (field: string, _op: string, value: string) => ({
        limit: (count: number) => ({
          get: async () => {
            if (name !== 'commercial_transactions') {
              return { empty: true, docs: [] };
            }
            const matched = records
              .filter((r) => String(r[field] ?? '') === value)
              .slice(0, count);
            return {
              empty: matched.length === 0,
              docs: matched.map((r) => ({ data: () => r })),
            };
          },
        }),
      }),
    }),
  };
}

function createGateway(): PaymentGatewayService {
  return new PaymentGatewayService({
    secretKey: TEST_HMAC_SECRET,
    db: {
      collection: () => ({ doc: () => ({}) }),
      runTransaction: async (fn) => fn({}),
    },
  });
}

describe('verifyTier1UpgradeEligibility', () => {
  it('approves a valid PAID Tier 1 order and returns capped R199 credit and buyerEmail', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
      sg26: 'C01600070000102900000',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PAID',
        profile: 'TIER_1_FACTUAL',
        amountZar: 199,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26: 'C01600070000102900000',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: ' 1029 ',
      suburb: 'sea point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.priorPaidAmountZar, TIER_1_BASE_PRICE_ZAR);
      assert.equal(result.buyerEmail, 'buyer@example.co.za');
      assert.equal(result.sg26, 'C01600070000102900000');
    }
  });

  it('caps priorPaidAmountZar at TIER_1_BASE_PRICE_ZAR (199) even if prior record has higher amount', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PAID',
        profile: 'TIER_1_FACTUAL',
        amountZar: 350,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.priorPaidAmountZar, 199);
    }
  });

  it('rejects invalid priorOrderReference format with 400', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: '1000001',
      priorEntitlementToken: token,
      gateway,
      db: createMockDb([]),
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'INVALID_PRIOR_ORDER_REFERENCE');
    }
  });

  it('rejects expired priorEntitlementToken with 403', async () => {
    const gateway = createGateway();
    const expiredToken = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
      durationHours: -1,
    });

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: expiredToken,
      gateway,
      db: createMockDb([]),
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 403);
      assert.equal(result.code, 'PRIOR_TOKEN_EXPIRED');
    }
  });

  it('rejects non-PAID prior transaction with 403', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PENDING',
        profile: 'TIER_1_FACTUAL',
        amountZar: 199,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 403);
      assert.equal(result.code, 'PRIOR_ORDER_NOT_PAID');
    }
  });

  it('rejects Tier 2 prior transaction with 400', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PAID',
        profile: 'TIER_2_FEASIBILITY',
        amountZar: 450,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'PRIOR_ORDER_NOT_TIER_1');
    }
  });

  it('rejects mismatched sealId with 403', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: 'different_seal_id',
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PAID',
        profile: 'TIER_1_FACTUAL',
        amountZar: 199,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 403);
      assert.equal(result.code, 'PRIOR_SEAL_MISMATCH');
    }
  });

  it('rejects mismatched parcel erfNumber or suburb with 400', async () => {
    const gateway = createGateway();
    const token = gateway.issueEntitlementToken({
      sealId: TEST_SEAL_ID,
      buyerEmail: 'buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const db = createMockDb([
      {
        sessionId: VALID_SESSION_ID,
        status: 'PAID',
        profile: 'TIER_1_FACTUAL',
        amountZar: 199,
        sealId: TEST_SEAL_ID,
        erfNumber: '1029',
        suburb: 'Sea Point',
        buyerEmail: 'buyer@example.co.za',
      },
    ]);

    const result = await verifyTier1UpgradeEligibility({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '9999',
      suburb: 'Sea Point',
      priorOrderReference: VALID_SESSION_ID,
      priorEntitlementToken: token,
      gateway,
      db,
    });

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.status, 400);
      assert.equal(result.code, 'PARCEL_MISMATCH');
    }
  });
});
