/**
 * ============================================================
 * FILE: scripts/billing-annual-packs-promos-referrals.test.ts
 * PURPOSE:
 *   Comprehensive unit & domain tests covering:
 *   - Annual subscription catalog pricing (2 months free, ~17% savings)
 *   - Prepaid dossier credit pack catalog (5/10/25 packs, 15%/20%/30% off, 15% SA VAT)
 *   - TenantCreditLedger atomic credit/debit and webhook idempotency
 *   - PromoAndReferralService validation (caps, dates, min order, non-stacking,
 *     self-referral blocking, one-time redemption, post-settlement reward)
 *   - PaymentGatewayService annual subscription (frequency=6) & credit pack checkouts
 *   - SubscriptionWebhookProcessor annual 1-year period advancement & discount VAT receipt
 *   - BillingEntitlementResolver prepaid credit fallback when subscription is inactive/exhausted
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_CATALOG,
  CREDIT_PACK_CATALOG,
  getPlanPriceForInterval,
  getCreditPackDefinition,
  listCreditPacks,
} from '../src/services/billing/planCatalog.js';
import { TenantCreditLedger } from '../src/services/billing/TenantCreditLedger.js';
import {
  PromoAndReferralService,
  REFERRAL_DISCOUNT_ZAR,
  REFERRAL_REWARD_CREDITS,
} from '../src/services/billing/PromoAndReferralService.js';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.js';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.js';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver.js';

/**
 * Minimal in-memory Firestore mock supporting doc get/set/update and runTransaction.
 */
function createInMemoryFirestore() {
  const store = new Map<string, Map<string, Record<string, any>>>();

  function getCollectionMap(name: string): Map<string, Record<string, any>> {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  }

  function makeDocRef(colName: string, docId: string) {
    return {
      _colName: colName,
      _docId: docId,
      async get() {
        const data = getCollectionMap(colName).get(docId);
        return {
          exists: data !== undefined,
          id: docId,
          data: () => (data ? structuredClone(data) : undefined),
        };
      },
      async set(payload: Record<string, any>, opts?: { merge?: boolean }) {
        const col = getCollectionMap(colName);
        if (opts?.merge && col.has(docId)) {
          col.set(docId, { ...col.get(docId)!, ...structuredClone(payload) });
        } else {
          col.set(docId, structuredClone(payload));
        }
      },
      async update(payload: Record<string, any>) {
        const col = getCollectionMap(colName);
        const existing = col.get(docId) || {};
        col.set(docId, { ...existing, ...structuredClone(payload) });
      },
    };
  }

  const db = {
    collection(colName: string) {
      return {
        doc(docId: string) {
          return makeDocRef(colName, docId);
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const stagedWrites: Array<() => Promise<void>> = [];
      const tx = {
        async get(ref: ReturnType<typeof makeDocRef>) {
          return ref.get();
        },
        set(ref: ReturnType<typeof makeDocRef>, payload: Record<string, any>, opts?: { merge?: boolean }) {
          stagedWrites.push(() => ref.set(payload, opts));
        },
        update(ref: ReturnType<typeof makeDocRef>, payload: Record<string, any>) {
          stagedWrites.push(() => ref.update(payload));
        },
      };
      const result = await fn(tx);
      for (const apply of stagedWrites) {
        await apply();
      }
      return result;
    },
    _dump(colName: string, docId: string) {
      return getCollectionMap(colName).get(docId);
    },
  };

  return db;
}

describe('PLAN_CATALOG annual plans & CREDIT_PACK_CATALOG', () => {
  it('computes 2-months-free annual pricing for all paid plans', () => {
    assert.equal(PLAN_CATALOG.free.annualPriceZar, 0);
    assert.equal(PLAN_CATALOG.free.annualSavingsPercent, 0);

    assert.equal(PLAN_CATALOG.pro.annualPriceZar, 2990);
    assert.equal(PLAN_CATALOG.pro.annualSavingsZar, 598);
    assert.equal(PLAN_CATALOG.pro.annualSavingsPercent, 17);
    assert.equal(getPlanPriceForInterval('pro', 'monthly').amountZar, 299);
    assert.equal(getPlanPriceForInterval('pro', 'annual').amountZar, 2990);

    assert.equal(PLAN_CATALOG.team.annualPriceZar, 6600);
    assert.equal(PLAN_CATALOG.team.annualSavingsZar, 1320);
    assert.equal(PLAN_CATALOG.team.annualSavingsPercent, 17);
    assert.equal(getPlanPriceForInterval('team', 'annual').amountZar, 6600);

    assert.equal(PLAN_CATALOG.enterprise.annualPriceZar, 19900);
    assert.equal(PLAN_CATALOG.enterprise.annualSavingsZar, 3980);
    assert.equal(PLAN_CATALOG.enterprise.annualSavingsPercent, 17);
    assert.equal(getPlanPriceForInterval('enterprise', 'annual').amountZar, 19900);
  });

  it('exposes 3 prepaid dossier credit packs with authoritative discounts and 15% VAT breakdown', () => {
    const packs = listCreditPacks();
    assert.equal(packs.length, 3);
    assert.deepEqual(
      packs.map((p) => p.id),
      ['pack_5', 'pack_10', 'pack_25']
    );

    const p5 = getCreditPackDefinition('pack_5');
    assert.equal(p5.credits, 5);
    assert.equal(p5.savingsPercent, 15);
    assert.equal(p5.priceZar, 846);
    assert.equal(Math.round((p5.vatBreakdown.subtotalZar + p5.vatBreakdown.vatZar) * 100) / 100, p5.priceZar);

    const p10 = getCreditPackDefinition('pack_10');
    assert.equal(p10.credits, 10);
    assert.equal(p10.savingsPercent, 20);
    assert.equal(p10.priceZar, 1592);
    assert.equal(p10.popular, true);

    const p25 = getCreditPackDefinition('pack_25');
    assert.equal(p25.credits, 25);
    assert.equal(p25.savingsPercent, 30);
    assert.equal(p25.priceZar, 3483);
  });
});

describe('TenantCreditLedger atomic credit/debit & idempotency', () => {
  it('credits pack purchase once on COMPLETE ITN, writes VAT receipt, and ignores duplicate ITNs', async () => {
    const db = createInMemoryFirestore();
    const ledger = new TenantCreditLedger({ db });

    const first = await ledger.creditFromPackPurchase({
      tenantId: 'tenant-alpha',
      creditPackId: 'pack_10',
      gatewayPaymentId: 'PF-PACK-1001',
      status: 'COMPLETE',
      discountZar: 50,
      promoCode: 'LAUNCH50',
      now: new Date('2026-12-28T10:00:00.000Z'),
    });

    assert.equal(first.success, true);
    assert.equal(first.alreadyProcessed, false);
    assert.equal(first.balance?.availableCredits, 10);
    assert.equal(first.transaction?.amountZar, 1542); // 1592 - 50
    assert.equal(first.transaction?.discountZar, 50);
    assert.equal(first.transaction?.promoCode, 'LAUNCH50');
    assert.equal(first.transaction?.creditPackId, 'pack_10');

    // Duplicate webhook replay must NOT double-credit
    const replay = await ledger.creditFromPackPurchase({
      tenantId: 'tenant-alpha',
      creditPackId: 'pack_10',
      gatewayPaymentId: 'PF-PACK-1001',
      status: 'COMPLETE',
    });

    assert.equal(replay.success, true);
    assert.equal(replay.alreadyProcessed, true);
    assert.equal(replay.balance?.availableCredits, 10);

    const bal = await ledger.getBalance('tenant-alpha');
    assert.equal(bal.availableCredits, 10);
    assert.equal(bal.lifetimeCredited, 10);
  });

  it('atomically debits dossier credits, prevents negative balance, and is idempotent per fulfillmentId', async () => {
    const db = createInMemoryFirestore();
    const ledger = new TenantCreditLedger({ db });

    await ledger.creditReferralReward({
      referrerTenantId: 'tenant-ref',
      credits: 1,
      gatewayPaymentId: 'PF-REF-99',
    });

    const d1 = await ledger.debitForDossierFulfillment({
      tenantId: 'tenant-ref',
      fulfillmentId: 'fulfill-001',
      sg26: 'C01600070000123400000',
    });
    assert.equal(d1.debited, true);
    assert.equal(d1.alreadyDebited, false);
    assert.equal(d1.availableCredits, 0);

    // Same fulfillmentId replay is idempotent
    const d1Replay = await ledger.debitForDossierFulfillment({
      tenantId: 'tenant-ref',
      fulfillmentId: 'fulfill-001',
    });
    assert.equal(d1Replay.debited, true);
    assert.equal(d1Replay.alreadyDebited, true);
    assert.equal(d1Replay.availableCredits, 0);

    // Next fulfillment with 0 balance fails closed without going negative
    const d2 = await ledger.debitForDossierFulfillment({
      tenantId: 'tenant-ref',
      fulfillmentId: 'fulfill-002',
    });
    assert.equal(d2.debited, false);
    assert.equal(d2.insufficientCredits, true);
    assert.equal(d2.availableCredits, 0);
  });
});

describe('PromoAndReferralService validation & post-settlement rewards', () => {
  it('validates default promo codes, enforces min order/dates/caps/applicability, and rejects stacking', async () => {
    const db = createInMemoryFirestore();
    const svc = new PromoAndReferralService({ db });

    // Non-stacking enforcement
    const stacked = await svc.validateCheckoutCodes({
      promoCode: 'PARTNER10',
      referralCode: 'CW-REF-ABC123',
      orderType: 'subscription',
      orderSubtotalZar: 660,
    });
    assert.equal(stacked.valid, false);
    assert.equal(stacked.errorCode, 'CODES_NOT_STACKABLE');

    // Valid percentage promo on annual Pro plan (R2,990 -> 10% = R299 off)
    const partner10 = await svc.validateCheckoutCodes({
      promoCode: 'partner10',
      orderType: 'subscription',
      orderSubtotalZar: 2990,
      now: new Date('2026-12-28T10:00:00.000Z'),
    });
    assert.equal(partner10.valid, true);
    assert.equal(partner10.code, 'PARTNER10');
    assert.equal(partner10.discountZar, 299);
    assert.equal(partner10.finalAmountZar, 2691);

    // Minimum order check for CONVEYANCER15 (min R500)
    const minOrderFail = await svc.validateCheckoutCodes({
      promoCode: 'CONVEYANCER15',
      orderType: 'subscription',
      orderSubtotalZar: 299,
      now: new Date('2026-12-28T10:00:00.000Z'),
    });
    assert.equal(minOrderFail.valid, false);
    assert.equal(minOrderFail.errorCode, 'PROMO_MIN_ORDER_NOT_MET');

    // Expired promo check
    const expired = await svc.validateCheckoutCodes({
      promoCode: 'PARTNER10',
      orderType: 'subscription',
      orderSubtotalZar: 660,
      now: new Date('2030-01-01T00:00:00.000Z'),
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.errorCode, 'PROMO_CODE_EXPIRED');

    // Exhausted promo check via Firestore override
    await db.collection('promo_codes').doc('CAPPED50').set({
      code: 'CAPPED50',
      label: 'Capped Promo',
      discountType: 'fixed_zar',
      discountValue: 50,
      activeFrom: '2026-01-01T00:00:00.000Z',
      activeUntil: '2028-12-31T23:59:59.000Z',
      maxRedemptions: 1,
      redemptionsCount: 1,
      minOrderZar: 100,
      appliesTo: ['subscription', 'credit_pack'],
      active: true,
    });
    const exhausted = await svc.validateCheckoutCodes({
      promoCode: 'CAPPED50',
      orderType: 'credit_pack',
      orderSubtotalZar: 846,
      now: new Date('2026-12-28T10:00:00.000Z'),
    });
    assert.equal(exhausted.valid, false);
    assert.equal(exhausted.errorCode, 'PROMO_CODE_EXHAUSTED');
  });

  it('generates referral codes, blocks self-referrals, enforces one-time redemption, and credits referrer on COMPLETE settlement', async () => {
    const db = createInMemoryFirestore();
    const svc = new PromoAndReferralService({ db });
    const ledger = new TenantCreditLedger({ db });

    const profile = await svc.getOrCreateReferralCode('tenant-owner', 'owner@firm.co.za');
    assert.match(profile.code, /^CW-REF-[A-F0-9]{6}$/);

    // Self-referral by tenantId blocked
    const selfByTenant = await svc.validateCheckoutCodes({
      referralCode: profile.code,
      orderType: 'credit_pack',
      orderSubtotalZar: 846,
      tenantId: 'tenant-owner',
      buyerEmail: 'other@firm.co.za',
    });
    assert.equal(selfByTenant.valid, false);
    assert.equal(selfByTenant.errorCode, 'SELF_REFERRAL_NOT_ALLOWED');

    // Self-referral by email blocked
    const selfByEmail = await svc.validateCheckoutCodes({
      referralCode: profile.code,
      orderType: 'credit_pack',
      orderSubtotalZar: 846,
      tenantId: 'tenant-other',
      buyerEmail: 'OWNER@firm.co.za',
    });
    assert.equal(selfByEmail.valid, false);
    assert.equal(selfByEmail.errorCode, 'SELF_REFERRAL_NOT_ALLOWED');

    // Valid referral for a new colleague workspace
    const validRef = await svc.validateCheckoutCodes({
      referralCode: profile.code,
      orderType: 'credit_pack',
      orderSubtotalZar: 846,
      tenantId: 'tenant-colleague',
      buyerEmail: 'colleague@agency.co.za',
    });
    assert.equal(validRef.valid, true);
    assert.equal(validRef.codeType, 'referral');
    assert.equal(validRef.discountZar, REFERRAL_DISCOUNT_ZAR);
    assert.equal(validRef.finalAmountZar, 796);
    assert.equal(validRef.referrerTenantId, 'tenant-owner');

    // Settle reward on COMPLETE webhook
    const settled = await svc.settleReferralReward({
      referralCode: profile.code,
      referredTenantId: 'tenant-colleague',
      referredEmail: 'colleague@agency.co.za',
      gatewayPaymentId: 'PF-ORDER-555',
    });
    assert.equal(settled.rewarded, true);
    assert.equal(settled.alreadyProcessed, false);
    assert.equal(settled.referrerTenantId, 'tenant-owner');
    assert.equal(settled.referrerBalance?.availableCredits, REFERRAL_REWARD_CREDITS);

    // Duplicate webhook replay must NOT double-credit referrer
    const replay = await svc.settleReferralReward({
      referralCode: profile.code,
      referredTenantId: 'tenant-colleague',
      referredEmail: 'colleague@agency.co.za',
      gatewayPaymentId: 'PF-ORDER-555',
    });
    assert.equal(replay.rewarded, false);
    assert.equal(replay.alreadyProcessed, true);
    const referrerBal = await ledger.getBalance('tenant-owner');
    assert.equal(referrerBal.availableCredits, 1);

    // Second order by the same colleague tenant cannot reuse a referral code
    const secondAttempt = await svc.validateCheckoutCodes({
      referralCode: profile.code,
      orderType: 'subscription',
      orderSubtotalZar: 299,
      tenantId: 'tenant-colleague',
      buyerEmail: 'different@agency.co.za',
    });
    assert.equal(secondAttempt.valid, false);
    assert.equal(secondAttempt.errorCode, 'REFERRAL_ALREADY_REDEEMED');
  });
});

describe('PaymentGatewayService annual & credit pack checkouts', () => {
  it('builds PayFast frequency=6 annual checkout with server-computed discount and full recurring_amount', async () => {
    const db = createInMemoryFirestore();
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test-passphrase-123',
      sandbox: true,
    });
    const gateway = new PaymentGatewayService({
      provider,
      db,
      secretKey: 'test-hmac-secret',
    });

    const session = await gateway.createSubscriptionCheckoutSession({
      tenantId: 'tenant-annual',
      planId: 'pro',
      billingInterval: 'annual',
      buyerEmail: 'buyer@firm.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&checkout=success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&checkout=cancelled',
      notifyUrl: 'https://capewise.co.za/api/billing/webhook',
      discountZar: 299,
      promoCode: 'PARTNER10',
    });

    assert.equal(session.amountZar, 2691); // 2990 - 299
    assert.equal(session.listPriceZar, 2990);
    assert.equal(session.discountZar, 299);
    assert.equal(session.billingInterval, 'annual');
    const urlParams = new URL(session.checkoutUrl).searchParams;
    assert.equal(urlParams.get('subscription_type'), '1');
    assert.equal(urlParams.get('frequency'), '6');
    assert.equal(urlParams.get('amount'), '2691.00');
    assert.equal(urlParams.get('recurring_amount'), '2990.00');
    assert.equal(urlParams.get('custom_str4'), 'annual');
    assert.equal(urlParams.get('custom_str5'), 'promo:PARTNER10');
    assert.match(urlParams.get('item_name') || '', /Annual/);
    assert.ok(urlParams.get('signature'), 'PayFast signature must be present');
  });

  it('builds one-time PayFast credit pack checkout with custom_str3=credit_pack and no subscription_type', async () => {
    const db = createInMemoryFirestore();
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test-passphrase-123',
      sandbox: true,
    });
    const gateway = new PaymentGatewayService({
      provider,
      db,
      secretKey: 'test-hmac-secret',
    });

    const session = await gateway.createCreditPackCheckoutSession({
      tenantId: 'tenant-pack',
      creditPackId: 'pack_25',
      buyerEmail: 'buyer@firm.co.za',
      returnUrl: 'https://capewise.co.za/app/settings?tab=billing&checkout=success',
      cancelUrl: 'https://capewise.co.za/app/settings?tab=billing&checkout=cancelled',
      notifyUrl: 'https://capewise.co.za/api/billing/webhook',
      discountZar: 50,
      referralCode: 'CW-REF-ABCDEF',
    });

    assert.equal(session.amountZar, 3433); // 3483 - 50
    assert.equal(session.credits, 25);
    const urlParams = new URL(session.checkoutUrl).searchParams;
    assert.equal(urlParams.get('subscription_type'), null);
    assert.equal(urlParams.get('custom_str2'), 'pack_25');
    assert.equal(urlParams.get('custom_str3'), 'credit_pack');
    assert.equal(urlParams.get('custom_str5'), 'ref:CW-REF-ABCDEF');
    assert.equal(urlParams.get('amount'), '3433.00');
    assert.ok(urlParams.get('signature'), 'PayFast signature must be present');
  });
});

describe('SubscriptionWebhookProcessor annual interval & BillingEntitlementResolver credit_pack fallback', () => {
  it('advances currentPeriodEnd by 1 year and records annual VAT receipt on COMPLETE annual ITN', async () => {
    const db = createInMemoryFirestore();
    const processor = new SubscriptionWebhookProcessor({ db });

    const now = new Date('2026-12-28T00:00:00.000Z');
    const result = await processor.process({
      tenantId: 'tenant-yr',
      planId: 'team',
      billingInterval: 'annual',
      gatewayPaymentId: 'PF-ANNUAL-1',
      subscriptionToken: 'tok-annual-1',
      status: 'COMPLETE',
      discountZar: 660,
      promoCode: 'PARTNER10',
      now,
    });

    assert.equal(result.success, true);
    assert.equal(result.subscription?.billingInterval, 'annual');
    assert.equal(result.subscription?.annualPriceZar, 6600);
    assert.equal(result.subscription?.currentPeriodEnd, '2027-12-28T00:00:00.000Z');
    assert.equal(result.transaction?.amountZar, 5940); // 6600 - 660
    assert.equal(result.transaction?.billingInterval, 'annual');
    assert.equal(result.transaction?.promoCode, 'PARTNER10');
  });

  it('grants credit_pack entitlement when subscription is free/inactive or quota-exhausted and credits > 0', async () => {
    const resolver = new BillingEntitlementResolver({
      getSubscription: async () => null,
      getCreditBalance: async () => ({ availableCredits: 4 }),
    });

    const entitlement = await resolver.resolve({
      tenantId: 'tenant-credits-only',
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(entitlement.entitled, true);
    assert.equal(entitlement.entitlementSource, 'credit_pack');
    assert.equal(entitlement.availableCredits, 4);

    // Exhausted subscription falls back to credit_pack
    const exhaustedSubResolver = new BillingEntitlementResolver({
      getSubscription: async () => ({
        tenantId: 'tenant-exhausted',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 50,
        exportsUsed: 50,
        maxUsers: 5,
        monthlyPriceZar: 299,
      }),
      getCreditBalance: async () => ({ availableCredits: 2 }),
    });

    const fallback = await exhaustedSubResolver.resolve({
      tenantId: 'tenant-exhausted',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(fallback.entitled, true);
    assert.equal(fallback.entitlementSource, 'credit_pack');
    assert.equal(fallback.availableCredits, 2);
  });
});
