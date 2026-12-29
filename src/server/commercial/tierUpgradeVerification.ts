/**
 * ============================================================
 * FILE: src/server/commercial/tierUpgradeVerification.ts
 * PURPOSE:
 *   Server-side verification for single-parcel Tier 1 to Tier 2 dossier
 *   upgrades on POST /api/commercial/checkout/snapshot. Ensures upgrade
 *   credits (capped at the R199 Tier 1 base price) and fallback buyerEmail
 *   are derived strictly from a verified PAID Tier 1 record in
 *   commercial_transactions rather than client-supplied discounts.
 *
 * RESPONSIBILITIES:
 *   - Validate priorOrderReference using isValidOrderLookupToken
 *   - Verify priorEntitlementToken using PaymentGatewayService.verifyEntitlementToken
 *   - Query commercial_transactions by sessionId and confirm status === 'PAID',
 *     profile === 'TIER_1_FACTUAL', positive amountZar, matching sealId, and
 *     matching erfNumber/suburb (or sg26)
 *   - Cap priorPaidAmountZar at TIER_1_BASE_PRICE_ZAR (199)
 *
 * ARCHITECTURE ROLE:
 *   Server commercial security helper invoked by server.ts on
 *   POST /api/commercial/checkout/snapshot.
 *
 * KEY ELEMENTS:
 *   - TIER_1_BASE_PRICE_ZAR
 *   - verifyTier1UpgradeEligibility
 *
 * DEPENDENCIES:
 *   - node:crypto (timingSafeEqual)
 *   - ../../services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   Input: Checkout request parcel fields + priorOrderReference + priorEntitlementToken + gateway + db
 *   Output: Verified { priorPaidAmountZar, buyerEmail, sg26 } or structured 400/403 failure
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to enforce fail-closed server-side verification for R251 Tier 2 upgrades.
 *
 * AI AGENT NOTES:
 *   - Never accept or trust a client-supplied priorPaidAmountZar or discount amount.
 *   - Never relax sealId, status, profile, or parcel matching checks.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  isValidOrderLookupToken,
  type PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';

export const TIER_1_BASE_PRICE_ZAR = 199;

export interface CommercialTransactionQueryDb {
  collection: (name: string) => {
    where: (field: string, op: string, value: string) => {
      limit: (count: number) => {
        get: () => Promise<{
          empty: boolean;
          docs: Array<{ data: () => Record<string, unknown> }>;
        }>;
      };
    };
  };
}

export interface VerifyTier1UpgradeParams {
  profile: unknown;
  erfNumber: unknown;
  suburb: unknown;
  sg26?: unknown;
  priorOrderReference: unknown;
  priorEntitlementToken: unknown;
  gateway: Pick<PaymentGatewayService, 'verifyEntitlementToken'>;
  db: CommercialTransactionQueryDb;
}

export type VerifyTier1UpgradeResult =
  | {
      ok: true;
      priorPaidAmountZar: number;
      buyerEmail: string;
      sg26: string | null;
    }
  | {
      ok: false;
      status: 400 | 403;
      code: string;
      error: string;
    };

function normalizeParcelValue(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a prior Tier 1 order server-side before applying a Tier 2 upgrade credit.
 */
export async function verifyTier1UpgradeEligibility(
  params: VerifyTier1UpgradeParams
): Promise<VerifyTier1UpgradeResult> {
  const priorRef = typeof params.priorOrderReference === 'string' ? params.priorOrderReference.trim() : '';
  const priorToken =
    typeof params.priorEntitlementToken === 'string' ? params.priorEntitlementToken.trim() : '';

  if (!priorRef || !priorToken) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_UPGRADE_REQUEST',
      error: 'Both priorOrderReference and priorEntitlementToken are required to apply an upgrade credit.',
    };
  }

  if (params.profile !== 'TIER_2_FEASIBILITY') {
    return {
      ok: false,
      status: 400,
      code: 'UPGRADE_REQUIRES_TIER_2',
      error: 'Upgrade credits are only valid when purchasing a Tier 2 Feasibility Dossier.',
    };
  }

  if (!isValidOrderLookupToken(priorRef)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PRIOR_ORDER_REFERENCE',
      error: 'Invalid prior order reference.',
    };
  }

  const tokenVerification = params.gateway.verifyEntitlementToken(priorToken);
  if (!tokenVerification.valid) {
    if (tokenVerification.reason === 'TOKEN_EXPIRED') {
      return {
        ok: false,
        status: 403,
        code: 'PRIOR_TOKEN_EXPIRED',
        error: 'Your prior Tier 1 entitlement token has expired. Request a fresh link on Report Recovery to upgrade.',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'INVALID_PRIOR_TOKEN',
      error: 'Prior entitlement token could not be verified.',
    };
  }

  const tokenSealId = typeof tokenVerification.sealId === 'string' ? tokenVerification.sealId.trim() : '';
  if (!tokenSealId) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_PRIOR_TOKEN',
      error: 'Prior entitlement token is missing a valid seal identifier.',
    };
  }

  if (tokenVerification.profile && tokenVerification.profile !== 'TIER_1_FACTUAL') {
    return {
      ok: false,
      status: 400,
      code: 'PRIOR_ORDER_NOT_TIER_1',
      error: 'Only paid Tier 1 Fact Pack orders are eligible for a Tier 2 upgrade credit.',
    };
  }

  const snapshot = await params.db
    .collection('commercial_transactions')
    .where('sessionId', '==', priorRef)
    .limit(1)
    .get();

  if (snapshot.empty) {
    return {
      ok: false,
      status: 403,
      code: 'PRIOR_ORDER_NOT_FOUND',
      error: 'Prior Tier 1 order could not be found.',
    };
  }

  const priorTx = snapshot.docs[0].data() || {};

  if (priorTx.status !== 'PAID') {
    return {
      ok: false,
      status: 403,
      code: 'PRIOR_ORDER_NOT_PAID',
      error: 'Prior order must be paid before a Tier 2 upgrade credit can be applied.',
    };
  }

  if (priorTx.profile !== 'TIER_1_FACTUAL') {
    return {
      ok: false,
      status: 400,
      code: 'PRIOR_ORDER_NOT_TIER_1',
      error: 'Only paid Tier 1 Fact Pack orders are eligible for a Tier 2 upgrade credit.',
    };
  }

  const rawAmountZar = Number(priorTx.amountZar);
  if (!Number.isFinite(rawAmountZar) || rawAmountZar <= 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PRIOR_AMOUNT',
      error: 'Prior order does not have a valid paid amount.',
    };
  }

  const priorSealId = typeof priorTx.sealId === 'string' ? priorTx.sealId.trim() : '';
  if (!priorSealId || !constantTimeEquals(priorSealId, tokenSealId)) {
    return {
      ok: false,
      status: 403,
      code: 'PRIOR_SEAL_MISMATCH',
      error: 'Prior entitlement token does not match the referenced order.',
    };
  }

  const reqSg26 = normalizeParcelValue(params.sg26);
  const priorSg26 = normalizeParcelValue(priorTx.sg26);
  const reqErf = normalizeParcelValue(params.erfNumber);
  const priorErf = normalizeParcelValue(priorTx.erfNumber);
  const reqSuburb = normalizeParcelValue(params.suburb);
  const priorSuburb = normalizeParcelValue(priorTx.suburb);

  if (reqSg26 && priorSg26 && reqSg26 !== priorSg26) {
    return {
      ok: false,
      status: 400,
      code: 'PARCEL_MISMATCH',
      error: 'Upgrade checkout parcel does not match the prior Tier 1 order.',
    };
  }

  if (reqErf && priorErf && reqErf !== priorErf) {
    return {
      ok: false,
      status: 400,
      code: 'PARCEL_MISMATCH',
      error: 'Upgrade checkout parcel does not match the prior Tier 1 order.',
    };
  }

  if (reqSuburb && priorSuburb && reqSuburb !== priorSuburb) {
    return {
      ok: false,
      status: 400,
      code: 'PARCEL_MISMATCH',
      error: 'Upgrade checkout parcel does not match the prior Tier 1 order.',
    };
  }

  const sg26Matches = Boolean(reqSg26 && priorSg26 && reqSg26 === priorSg26);
  const erfAndSuburbMatch = Boolean(
    reqErf && priorErf && reqErf === priorErf && reqSuburb && priorSuburb && reqSuburb === priorSuburb
  );

  if (!sg26Matches && !erfAndSuburbMatch) {
    return {
      ok: false,
      status: 400,
      code: 'PARCEL_MISMATCH',
      error: 'Upgrade checkout parcel does not match the prior Tier 1 order.',
    };
  }

  const priorBuyerEmail = typeof priorTx.buyerEmail === 'string' ? priorTx.buyerEmail.trim() : '';
  const resolvedSg26 =
    typeof priorTx.sg26 === 'string' && priorTx.sg26.trim().length > 0 ? priorTx.sg26.trim() : null;

  return {
    ok: true,
    priorPaidAmountZar: Math.min(rawAmountZar, TIER_1_BASE_PRICE_ZAR),
    buyerEmail: priorBuyerEmail,
    sg26: resolvedSg26,
  };
}
