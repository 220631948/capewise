/**
 * ============================================================
 * FILE: src/services/billing/PromoAndReferralService.ts
 * PURPOSE:
 *   Server-authoritative promo/partner coupon validation and workspace
 *   referral attribution ("Give R50 off, get 1 free Tier 1 dossier credit").
 *
 * RESPONSIBILITIES:
 *   - Validate partner promo codes against active dates, redemption caps,
 *     minimum order thresholds, order applicability, and non-stacking rules
 *   - Generate and persist unique workspace referral codes per tenant
 *   - Validate referral codes with self-referral blocking (tenantId + email)
 *     and one-time redemption enforcement per referred tenant or email
 *   - Atomically settle referral rewards (+1 Tier 1 dossier credit) and
 *     promo redemption counts strictly after COMPLETE webhook confirmation
 *
 * ARCHITECTURE ROLE:
 *   Domain service called by POST /api/billing/create-checkout-session,
 *   POST /api/billing/validate-code, GET /api/billing/subscription, and
 *   POST /api/billing/webhook in server.ts.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_PROMO_CODES, REFERRAL_DISCOUNT_ZAR, REFERRAL_REWARD_CREDITS
 *   - PromoAndReferralService (validateCheckoutCodes, getOrCreateReferralCode,
 *     recordPromoRedemption, settleReferralReward)
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - ./TenantCreditLedger.js
 *
 * DATA FLOW:
 *   Input: Raw promoCode/referralCode, orderType, orderSubtotalZar, tenantId, buyerEmail
 *   Output: Structured validation result with server-computed discountZar or 400 error code
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial promo code and referral attribution service.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { TenantCreditBalance } from './TenantCreditLedger.js';

export type DiscountOrderType = 'subscription' | 'credit_pack' | 'single_dossier';

export interface PromoCodeDefinition {
  code: string;
  label: string;
  discountType: 'percent' | 'fixed_zar';
  discountValue: number;
  activeFrom: string;
  activeUntil: string;
  maxRedemptions: number;
  redemptionsCount: number;
  minOrderZar: number;
  appliesTo: readonly DiscountOrderType[];
  active: boolean;
}

export interface ReferralProfile {
  code: string;
  tenantId: string;
  ownerEmail?: string | null;
  totalReferrals: number;
  earnedCredits: number;
  discountZar: number;
  rewardCredits: number;
  createdAt: string;
  updatedAt: string;
}

export type CodeValidationErrorCode =
  | 'CODES_NOT_STACKABLE'
  | 'INVALID_PROMO_CODE'
  | 'PROMO_CODE_INACTIVE'
  | 'PROMO_CODE_NOT_STARTED'
  | 'PROMO_CODE_EXPIRED'
  | 'PROMO_CODE_EXHAUSTED'
  | 'PROMO_CODE_NOT_APPLICABLE'
  | 'PROMO_MIN_ORDER_NOT_MET'
  | 'INVALID_REFERRAL_CODE'
  | 'SELF_REFERRAL_NOT_ALLOWED'
  | 'REFERRAL_MIN_ORDER_NOT_MET'
  | 'REFERRAL_ALREADY_REDEEMED';

export interface CodeValidationResult {
  valid: boolean;
  codeType?: 'promo' | 'referral';
  code?: string;
  label?: string;
  discountZar: number;
  finalAmountZar: number;
  referrerTenantId?: string;
  errorCode?: CodeValidationErrorCode;
  errorMessage?: string;
}

export const REFERRAL_DISCOUNT_ZAR = 50;
export const REFERRAL_REWARD_CREDITS = 1;
export const REFERRAL_MIN_ORDER_ZAR = 199;

export const DEFAULT_PROMO_CODES: Readonly<Record<string, PromoCodeDefinition>> = {
  PARTNER10: {
    code: 'PARTNER10',
    label: 'Partner 10% Discount',
    discountType: 'percent',
    discountValue: 10,
    activeFrom: '2026-01-01T00:00:00.000Z',
    activeUntil: '2028-12-31T23:59:59.000Z',
    maxRedemptions: 500,
    redemptionsCount: 0,
    minOrderZar: 299,
    appliesTo: ['subscription', 'credit_pack'],
    active: true,
  },
  CONVEYANCER15: {
    code: 'CONVEYANCER15',
    label: 'Conveyancer Partner 15% Off',
    discountType: 'percent',
    discountValue: 15,
    activeFrom: '2026-01-01T00:00:00.000Z',
    activeUntil: '2028-12-31T23:59:59.000Z',
    maxRedemptions: 250,
    redemptionsCount: 0,
    minOrderZar: 500,
    appliesTo: ['subscription', 'credit_pack'],
    active: true,
  },
  LAUNCH50: {
    code: 'LAUNCH50',
    label: 'R50 Launch Partner Credit',
    discountType: 'fixed_zar',
    discountValue: 50,
    activeFrom: '2026-01-01T00:00:00.000Z',
    activeUntil: '2028-12-31T23:59:59.000Z',
    maxRedemptions: 1000,
    redemptionsCount: 0,
    minOrderZar: 199,
    appliesTo: ['subscription', 'credit_pack', 'single_dossier'],
    active: true,
  },
};

export interface PromoAndReferralServiceDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
    };
    runTransaction: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
}

export function normalizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function hashNormalizedEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

/**
 * Derives a deterministic 6-character uppercase hex referral code (`CW-REF-XXXXXX`)
 * from a non-secret workspace tenantId using 32-bit FNV-1a (non-cryptographic
 * identifier slug, not a password or credential hash).
 */
export function deriveTenantReferralCode(tenantId: string): string {
  const input = `capewise:ref:${tenantId.trim()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
  return `CW-REF-${hex.slice(0, 6)}`;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export class PromoAndReferralService {
  constructor(private readonly deps: PromoAndReferralServiceDeps) {}

  /**
   * Fetch or create the workspace's unique referral code.
   */
  async getOrCreateReferralCode(
    tenantId: string,
    ownerEmail?: string | null,
    now: Date = new Date()
  ): Promise<ReferralProfile> {
    const cleanTenantId = tenantId.trim();
    const nowIso = now.toISOString();
    const tenantRefDoc = this.deps.db.collection('tenant_referrals').doc(cleanTenantId);
    const existingSnap = await tenantRefDoc.get();
    if (existingSnap.exists) {
      const data = existingSnap.data() || {};
      return {
        code: String(data.code),
        tenantId: cleanTenantId,
        ownerEmail: data.ownerEmail ?? ownerEmail ?? null,
        totalReferrals: Math.max(0, Number(data.totalReferrals || 0)),
        earnedCredits: Math.max(0, Number(data.earnedCredits || 0)),
        discountZar: REFERRAL_DISCOUNT_ZAR,
        rewardCredits: REFERRAL_REWARD_CREDITS,
        createdAt: String(data.createdAt || nowIso),
        updatedAt: String(data.updatedAt || nowIso),
      };
    }

    const code = deriveTenantReferralCode(cleanTenantId);
    const profile: ReferralProfile = {
      code,
      tenantId: cleanTenantId,
      ownerEmail: ownerEmail ? ownerEmail.trim().toLowerCase() : null,
      totalReferrals: 0,
      earnedCredits: 0,
      discountZar: REFERRAL_DISCOUNT_ZAR,
      rewardCredits: REFERRAL_REWARD_CREDITS,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const codeDocRef = this.deps.db.collection('referral_codes').doc(code);
    await Promise.all([
      tenantRefDoc.set(profile, { merge: true }),
      codeDocRef.set(
        {
          code,
          tenantId: cleanTenantId,
          ownerEmail: profile.ownerEmail,
          createdAt: nowIso,
        },
        { merge: true }
      ),
    ]);

    return profile;
  }

  /**
   * Validate promoCode and/or referralCode server-side against an authoritative order subtotal.
   * Enforces non-stacking, date windows, redemption caps, min order, self-referral blocking,
   * and one-time referral redemption per tenant or email.
   */
  async validateCheckoutCodes(params: {
    promoCode?: unknown;
    referralCode?: unknown;
    orderType: DiscountOrderType;
    orderSubtotalZar: number;
    tenantId?: string;
    buyerEmail?: string;
    now?: Date;
  }): Promise<CodeValidationResult> {
    const promoCode = normalizeCode(params.promoCode);
    const referralCode = normalizeCode(params.referralCode);
    const subtotalZar = Math.max(0, Math.round(params.orderSubtotalZar * 100) / 100);
    const now = params.now ?? new Date();

    if (!promoCode && !referralCode) {
      return {
        valid: true,
        discountZar: 0,
        finalAmountZar: subtotalZar,
      };
    }

    // Non-stacking constraint
    if (promoCode && referralCode) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: subtotalZar,
        errorCode: 'CODES_NOT_STACKABLE',
        errorMessage: 'Promo codes and referral codes cannot be combined on the same order.',
      };
    }

    if (promoCode) {
      return this.validatePromoCode({
        code: promoCode,
        orderType: params.orderType,
        orderSubtotalZar: subtotalZar,
        now,
      });
    }

    return this.validateReferralCode({
      code: referralCode,
      orderSubtotalZar: subtotalZar,
      tenantId: params.tenantId,
      buyerEmail: params.buyerEmail,
    });
  }

  private async loadPromoDefinition(code: string): Promise<PromoCodeDefinition | null> {
    const snap = await this.deps.db.collection('promo_codes').doc(code).get();
    if (snap.exists) {
      const data = snap.data() || {};
      return {
        code,
        label: String(data.label || code),
        discountType: data.discountType === 'fixed_zar' ? 'fixed_zar' : 'percent',
        discountValue: Number(data.discountValue || 0),
        activeFrom: String(data.activeFrom || '2026-01-01T00:00:00.000Z'),
        activeUntil: String(data.activeUntil || '2028-12-31T23:59:59.000Z'),
        maxRedemptions: Number(data.maxRedemptions || 0),
        redemptionsCount: Number(data.redemptionsCount || 0),
        minOrderZar: Number(data.minOrderZar || 0),
        appliesTo: Array.isArray(data.appliesTo)
          ? (data.appliesTo as DiscountOrderType[])
          : ['subscription', 'credit_pack', 'single_dossier'],
        active: data.active !== false,
      };
    }

    return DEFAULT_PROMO_CODES[code] ?? null;
  }

  private async validatePromoCode(params: {
    code: string;
    orderType: DiscountOrderType;
    orderSubtotalZar: number;
    now: Date;
  }): Promise<CodeValidationResult> {
    const promo = await this.loadPromoDefinition(params.code);
    if (!promo) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'INVALID_PROMO_CODE',
        errorMessage: `Promo code "${params.code}" is not valid.`,
      };
    }

    if (!promo.active) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_CODE_INACTIVE',
        errorMessage: `Promo code "${params.code}" is no longer active.`,
      };
    }

    const nowMs = params.now.getTime();
    const fromMs = new Date(promo.activeFrom).getTime();
    const untilMs = new Date(promo.activeUntil).getTime();

    if (Number.isFinite(fromMs) && nowMs < fromMs) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_CODE_NOT_STARTED',
        errorMessage: `Promo code "${params.code}" is not active yet.`,
      };
    }

    if (Number.isFinite(untilMs) && nowMs > untilMs) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_CODE_EXPIRED',
        errorMessage: `Promo code "${params.code}" has expired.`,
      };
    }

    if (promo.maxRedemptions > 0 && promo.redemptionsCount >= promo.maxRedemptions) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_CODE_EXHAUSTED',
        errorMessage: `Promo code "${params.code}" has reached its redemption limit.`,
      };
    }

    if (!promo.appliesTo.includes(params.orderType)) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_CODE_NOT_APPLICABLE',
        errorMessage: `Promo code "${params.code}" does not apply to this checkout type.`,
      };
    }

    if (params.orderSubtotalZar < promo.minOrderZar) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'PROMO_MIN_ORDER_NOT_MET',
        errorMessage: `Promo code "${params.code}" requires a minimum order of R${promo.minOrderZar}.`,
      };
    }

    const rawDiscount =
      promo.discountType === 'percent'
        ? (params.orderSubtotalZar * promo.discountValue) / 100
        : promo.discountValue;
    const discountZar = Math.min(
      params.orderSubtotalZar,
      Math.max(0, Math.round(rawDiscount * 100) / 100)
    );
    const finalAmountZar = Math.max(0, Math.round((params.orderSubtotalZar - discountZar) * 100) / 100);

    return {
      valid: true,
      codeType: 'promo',
      code: promo.code,
      label: promo.label,
      discountZar,
      finalAmountZar,
    };
  }

  private async validateReferralCode(params: {
    code: string;
    orderSubtotalZar: number;
    tenantId?: string;
    buyerEmail?: string;
  }): Promise<CodeValidationResult> {
    const codeSnap = await this.deps.db.collection('referral_codes').doc(params.code).get();
    if (!codeSnap.exists) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'INVALID_REFERRAL_CODE',
        errorMessage: `Referral code "${params.code}" was not found.`,
      };
    }

    const refData = codeSnap.data() || {};
    const referrerTenantId = String(refData.tenantId || '').trim();
    const referrerEmail = typeof refData.ownerEmail === 'string' ? refData.ownerEmail.trim().toLowerCase() : '';
    const buyerTenantId = typeof params.tenantId === 'string' ? params.tenantId.trim() : '';
    const buyerEmail = typeof params.buyerEmail === 'string' ? params.buyerEmail.trim().toLowerCase() : '';

    // Self-referral blocking
    if (
      (buyerTenantId && referrerTenantId && buyerTenantId === referrerTenantId) ||
      (buyerEmail && referrerEmail && buyerEmail === referrerEmail)
    ) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'SELF_REFERRAL_NOT_ALLOWED',
        errorMessage: 'You cannot redeem your own workspace referral code.',
      };
    }

    if (params.orderSubtotalZar < REFERRAL_MIN_ORDER_ZAR) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'REFERRAL_MIN_ORDER_NOT_MET',
        errorMessage: `Referral codes apply to qualifying orders of at least R${REFERRAL_MIN_ORDER_ZAR}.`,
      };
    }

    // One-time redemption check per referred tenant or email
    const checks: Promise<any>[] = [];
    if (buyerTenantId) {
      checks.push(
        this.deps.db.collection('referral_redemptions').doc(`tenant_${sanitizeId(buyerTenantId)}`).get()
      );
    }
    if (buyerEmail) {
      checks.push(
        this.deps.db.collection('referral_redemptions').doc(`email_${hashNormalizedEmail(buyerEmail)}`).get()
      );
    }

    const snapshots = await Promise.all(checks);
    if (snapshots.some((s) => s.exists)) {
      return {
        valid: false,
        discountZar: 0,
        finalAmountZar: params.orderSubtotalZar,
        errorCode: 'REFERRAL_ALREADY_REDEEMED',
        errorMessage: 'A referral discount has already been redeemed for this workspace or email.',
      };
    }

    const discountZar = Math.min(params.orderSubtotalZar, REFERRAL_DISCOUNT_ZAR);
    const finalAmountZar = Math.max(0, Math.round((params.orderSubtotalZar - discountZar) * 100) / 100);

    return {
      valid: true,
      codeType: 'referral',
      code: params.code,
      label: `Referral Discount (R${REFERRAL_DISCOUNT_ZAR} off)`,
      discountZar,
      finalAmountZar,
      referrerTenantId,
    };
  }

  /**
   * Atomically increments promo code redemption count once per gatewayPaymentId.
   */
  async recordPromoRedemption(params: {
    code: string;
    gatewayPaymentId: string;
    tenantId?: string;
    now?: Date;
  }): Promise<{ recorded: boolean; alreadyProcessed: boolean }> {
    const code = normalizeCode(params.code);
    const gatewayPaymentId = params.gatewayPaymentId.trim();
    if (!code || !gatewayPaymentId) {
      return { recorded: false, alreadyProcessed: false };
    }

    const nowIso = (params.now ?? new Date()).toISOString();
    const promoRef = this.deps.db.collection('promo_codes').doc(code);
    const markerRef = this.deps.db
      .collection('promo_redemptions')
      .doc(`promo_${sanitizeId(gatewayPaymentId)}`);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [markerSnap, promoSnap] = await Promise.all([
        transaction.get(markerRef),
        transaction.get(promoRef),
      ]);

      if (markerSnap.exists) {
        return { recorded: false, alreadyProcessed: true };
      }

      const basePromo = promoSnap.exists
        ? (promoSnap.data() as PromoCodeDefinition)
        : DEFAULT_PROMO_CODES[code];
      if (!basePromo) {
        return { recorded: false, alreadyProcessed: false };
      }

      transaction.set(markerRef, {
        code,
        gatewayPaymentId,
        tenantId: params.tenantId || null,
        createdAt: nowIso,
      });

      transaction.set(
        promoRef,
        {
          ...basePromo,
          redemptionsCount: Math.max(0, Number(basePromo.redemptionsCount || 0)) + 1,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      return { recorded: true, alreadyProcessed: false };
    });
  }

  /**
   * Atomically settles a referral reward (+1 free Tier 1 dossier credit to the referring
   * workspace) strictly after a qualifying COMPLETE payment webhook settles.
   * Enforces idempotency, self-referral blocking, and one-time redemption per tenant/email.
   */
  async settleReferralReward(params: {
    referralCode: string;
    gatewayPaymentId: string;
    referredTenantId?: string;
    referredEmail?: string;
    now?: Date;
  }): Promise<{
    rewarded: boolean;
    alreadyProcessed: boolean;
    reason?: string;
    referrerTenantId?: string;
    referrerBalance?: TenantCreditBalance;
  }> {
    const code = normalizeCode(params.referralCode);
    const gatewayPaymentId = params.gatewayPaymentId.trim();
    if (!code || !gatewayPaymentId) {
      return { rewarded: false, alreadyProcessed: false, reason: 'MISSING_FIELDS' };
    }

    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const codeRef = this.deps.db.collection('referral_codes').doc(code);
    const rewardEntryId = `referral_reward_${sanitizeId(gatewayPaymentId)}`;
    const rewardEntryRef = this.deps.db.collection('tenant_credit_entries').doc(rewardEntryId);

    const referredTenantId = params.referredTenantId?.trim() || '';
    const referredEmail = params.referredEmail?.trim().toLowerCase() || '';
    const tenantRedemptionRef = referredTenantId
      ? this.deps.db.collection('referral_redemptions').doc(`tenant_${sanitizeId(referredTenantId)}`)
      : null;
    const emailRedemptionRef = referredEmail
      ? this.deps.db.collection('referral_redemptions').doc(`email_${hashNormalizedEmail(referredEmail)}`)
      : null;

    return this.deps.db.runTransaction(async (transaction: any) => {
      const codeSnap = await transaction.get(codeRef);
      if (!codeSnap.exists) {
        return { rewarded: false, alreadyProcessed: false, reason: 'INVALID_REFERRAL_CODE' };
      }

      const refData = codeSnap.data() || {};
      const referrerTenantId = String(refData.tenantId || '').trim();
      const referrerEmail = typeof refData.ownerEmail === 'string' ? refData.ownerEmail.trim().toLowerCase() : '';

      if (
        !referrerTenantId ||
        (referredTenantId && referredTenantId === referrerTenantId) ||
        (referredEmail && referrerEmail && referredEmail === referrerEmail)
      ) {
        return { rewarded: false, alreadyProcessed: false, reason: 'SELF_REFERRAL_NOT_ALLOWED' };
      }

      const balanceRef = this.deps.db.collection('tenant_credits').doc(referrerTenantId);
      const referrerStatsRef = this.deps.db.collection('tenant_referrals').doc(referrerTenantId);

      const readList = [
        transaction.get(rewardEntryRef),
        transaction.get(balanceRef),
        transaction.get(referrerStatsRef),
        ...(tenantRedemptionRef ? [transaction.get(tenantRedemptionRef)] : []),
        ...(emailRedemptionRef ? [transaction.get(emailRedemptionRef)] : []),
      ];

      const snaps = await Promise.all(readList);
      const existingEntrySnap = snaps[0];
      const balanceSnap = snaps[1];
      const referrerStatsSnap = snaps[2];
      const redemptionSnaps = snaps.slice(3);

      if (existingEntrySnap.exists) {
        return {
          rewarded: false,
          alreadyProcessed: true,
          referrerTenantId,
          referrerBalance: balanceSnap.exists ? (balanceSnap.data() as TenantCreditBalance) : undefined,
        };
      }

      if (redemptionSnaps.some((s) => s.exists)) {
        return {
          rewarded: false,
          alreadyProcessed: true,
          reason: 'REFERRAL_ALREADY_REDEEMED',
          referrerTenantId,
        };
      }

      const prevBalance = balanceSnap.exists ? balanceSnap.data() : {};
      const nextAvailable = Math.max(0, Number(prevBalance?.availableCredits || 0)) + REFERRAL_REWARD_CREDITS;
      const nextLifetimeCredited =
        Math.max(0, Number(prevBalance?.lifetimeCredited || 0)) + REFERRAL_REWARD_CREDITS;
      const prevLifetimeDebited = Math.max(0, Number(prevBalance?.lifetimeDebited || 0));

      const nextBalance: TenantCreditBalance = {
        tenantId: referrerTenantId,
        availableCredits: nextAvailable,
        lifetimeCredited: nextLifetimeCredited,
        lifetimeDebited: prevLifetimeDebited,
        updatedAt: nowIso,
      };

      const entry = {
        id: rewardEntryId,
        tenantId: referrerTenantId,
        type: 'referral_reward',
        delta: REFERRAL_REWARD_CREDITS,
        balanceAfter: nextAvailable,
        referenceId: gatewayPaymentId,
        description: `Referral reward (${code}): +${REFERRAL_REWARD_CREDITS} free Tier 1 dossier credit`,
        createdAt: nowIso,
      };

      const prevStats = referrerStatsSnap.exists ? referrerStatsSnap.data() : {};
      const nextStats = {
        ...prevStats,
        code,
        tenantId: referrerTenantId,
        totalReferrals: Math.max(0, Number(prevStats?.totalReferrals || 0)) + 1,
        earnedCredits: Math.max(0, Number(prevStats?.earnedCredits || 0)) + REFERRAL_REWARD_CREDITS,
        discountZar: REFERRAL_DISCOUNT_ZAR,
        rewardCredits: REFERRAL_REWARD_CREDITS,
        updatedAt: nowIso,
      };

      const redemptionRecord = {
        referralCode: code,
        referrerTenantId,
        referredTenantId: referredTenantId || null,
        gatewayPaymentId,
        rewardCredits: REFERRAL_REWARD_CREDITS,
        status: 'settled',
        settledAt: nowIso,
      };

      transaction.set(rewardEntryRef, entry);
      transaction.set(balanceRef, nextBalance, { merge: true });
      transaction.set(referrerStatsRef, nextStats, { merge: true });
      if (tenantRedemptionRef) {
        transaction.set(tenantRedemptionRef, redemptionRecord);
      }
      if (emailRedemptionRef) {
        transaction.set(emailRedemptionRef, redemptionRecord);
      }

      return {
        rewarded: true,
        alreadyProcessed: false,
        referrerTenantId,
        referrerBalance: nextBalance,
      };
    });
  }
}
