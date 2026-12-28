/**
 * ============================================================
 * FILE: src/services/commercial/PaymentGatewayService.ts
 * PURPOSE:
 *   Pluggable commercial payment gateway service, signed entitlement token engine,
 *   webhook idempotency processor, and founder concierge fulfillment (PBI-039, PBI-032, PBI-R200).
 *
 * RESPONSIBILITIES:
 *   - Provider-agnostic payment abstraction (IPaymentProvider) with Mock and PayFast implementations.
 *   - Create checkout sessions for Profile A (R199) and Profile B (R450), including R251 upgrade deltas.
 *   - Stateless cryptographic HMAC-SHA256 24-hour entitlement token generation and verification.
 *   - Automated expired-token detection providing buyer email recovery coordinates.
 *   - Atomic Firestore transactional webhook idempotency (/commercial_transactions/{pspReference}).
 *   - Founder concierge order fulfillment with super_admin attribution and audit logging.
 *
 * ARCHITECTURE ROLE:
 *   Domain service for unauthenticated instant commercial snapshot & feasibility report monetization.
 *   Called by Express routes in server.ts and consumed by FeasibilityDossierExportModal.
 *
 * KEY ELEMENTS:
 *   - IPaymentProvider, MockPaymentProvider, PayFastPaymentProvider
 *   - PaymentGatewayService
 *   - issueEntitlementToken, verifyEntitlementToken
 *   - createCheckoutSession, processWebhookPayment, fulfillConciergeOrder
 *
 * DEPENDENCIES:
 *   - node:crypto (createHmac, timingSafeEqual)
 *
 * DATA FLOW:
 *   Input: Erf lookup metadata, buyer email, profile tier, return URLs.
 *   Output: Checkout session URL, HMAC download token, and transaction records.
 *
 * CHANGE NOTES:
 *   - 2026-12-28 (checkout intents & atomic credit consumption): added server-side
 *     `findEligibleTier1Upgrade` lookup, removed trust in caller-supplied
 *     `priorPaidAmountZar`/`upgradeFromOrderId` inside `createCheckoutSession`,
 *     persisted `checkout_intents/{reference}` records, and updated
 *     `processWebhookPayment` to verify intent amount and atomically mark prior
 *     Tier 1 orders with `upgradedToOrderId` and `consumedAt` inside one Firestore
 *     transaction (recording `CONFLICT` anomalies on replay or mismatch).
 *   - 2026-12-25 (order status lookup hardening): increased createCheckoutSession order
 *     reference and MockPaymentProvider sessionId entropy from 64-bit to 128-bit
 *     (16 random bytes / 32 hex chars), appended session_id to PayFast return_url before
 *     signing so /commercial/success polls with the high-entropy sessionId, and exported
 *     isValidOrderLookupToken to reject sequential numeric pf_payment_id lookups.
 *   - 2026-12-21 (entitlement token binding): added `doesProfileCover` and
 *     `doesEntitlementTokenMatchRequest` helpers to bind verified entitlement tokens
 *     to the active requester (uid or buyerEmail), parcel (sg26), and dossier tier (profile).
 *   - 2026-12-21: Hardened webhook signature verification to fail closed when signing
 *     secrets are unset (`PAYFAST_PASSPHRASE` / `STRIPE_WEBHOOK_SECRET`), switched
 *     PayFast and Stripe signature comparisons to `crypto.timingSafeEqual` with byte-length
 *     guards, decoupled Stripe webhook signing from `STRIPE_SECRET_KEY`, and added a
 *     5-minute timestamp tolerance check on Stripe webhook signatures.
 *   - 2026-10-30 (B-T1/B-T2 payment fail-closed): added `resolvePaymentProvider` (PayFast only
 *     with BOTH env creds, no defaults; Mock only under explicit MOCK_PAYFAST=true; else null),
 *     `resolvePaymentSecretKey` (one HMAC secret chain across all routes) and
 *     `buildPaymentGatewayService(db, env, {requireProvider})`. `provider` is now optional:
 *     without one, `verifyWebhookSignature` returns false (fail closed), `createCheckoutSession`
 *     throws `PSP_NOT_CONFIGURED`, and `processWebhookPayment` refuses any non-COMPLETE status
 *     before writing. Concierge fulfillment and token verification remain provider-independent.
 *   - 2026-10-28 (PBI-039 Commercial Wedge): Added uid and sg26 parameters to
 *     CreateCheckoutParams, WebhookPayload, and issueEntitlementToken. Added checkEntitlement
 *     method for 24h parcel access verification. Added PayFast MD5 signature generation
 *     in PayFastPaymentProvider.
 *   - 2026-10-24 (PBI-032 / PBI-039): Initial pluggable commercial gateway implementation.
 *
 * AI AGENT NOTES:
 *   - Never log raw credit card numbers or secret keys.
 *   - Ensure HMAC comparison uses timingSafeEqual to avoid timing attack vectors.
 *   - Provider resolution lives ONLY in `resolvePaymentProvider` — never re-add hardcoded
 *     credential defaults or a mock fallback for unconfigured environments.
 *   - The `status !== 'COMPLETE'` guard in `processWebhookPayment` is a security control
 *     (unauthenticated webhooks previously minted entitlement tokens); do not soften it.
 * ============================================================
 */

import crypto from 'node:crypto';
import { PLAN_CATALOG, isPaidPlanTier, type PaidPlanTier } from '../billing/planCatalog.js';
import {
  INVALID_REDIRECT_URL_CODE,
  getCheckoutUrlConfigFromEnv,
  validateCheckoutNotifyUrl,
  validateCheckoutRedirectUrl,
} from '../../server/http/checkoutUrls.ts';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

export interface CreateCheckoutParams {
  profile: DossierProfile;
  erfNumber: string;
  suburb: string;
  buyerEmail: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl?: string;
  uid?: string | null;
  sg26?: string | null;
  upgradeFromOrderId?: string | null;
  priorPaidAmountZar?: number;
  metadata?: Record<string, any>;
}

export interface UpgradeEligibilityQuote {
  upgradeEligible: boolean;
  upgradeAmountZar: number;
  priorPaidAmountZar: number;
  upgradeFromOrderId: string | null;
}

export interface CheckoutIntentRecord {
  reference: string;
  sessionId: string;
  amountZar: number;
  profile: DossierProfile;
  sg26: string | null;
  erfNumber: string;
  suburb: string;
  buyerEmail: string;
  uid: string | null;
  upgradeFromOrderId: string | null;
  priorPaidAmountZar: number;
  isUpgrade: boolean;
  status: 'PENDING' | 'COMPLETED' | 'CONFLICT';
  createdAt: string;
}

export interface CheckoutSessionResult {
  sessionId: string;
  reference: string;
  checkoutUrl: string;
  amountZar: number;
  currency: 'ZAR';
  profile: DossierProfile;
  isUpgrade: boolean;
  upgradeFromOrderId: string | null;
  priorPaidAmountZar: number;
  isMock?: boolean;
}

export interface WebhookPayload {
  pspReference: string;
  sessionId: string;
  checkoutReference?: string | null;
  amountZar: number;
  status: 'COMPLETE' | 'FAILED' | 'CANCELLED';
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  uid?: string | null;
  sg26?: string | null;
  sealId?: string | null;
  metadata?: Record<string, any>;
}

export interface WebhookProcessResult {
  success: boolean;
  alreadyProcessed: boolean;
  conflict?: boolean;
  message?: string;
  entitlementToken?: string;
  orderId?: string;
  sealId?: string;
}

export interface FulfillConciergeParams {
  adminUserId: string;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  reason: string;
  uid?: string;
  sg26?: string;
  sealId?: string;
}

export interface ConciergeFulfillResult {
  success: boolean;
  orderId: string;
  amountZar: 0;
  entitlementToken: string;
  sealId: string;
}

export interface TokenVerificationResult {
  valid: boolean;
  reason?: 'TOKEN_EXPIRED' | 'INVALID_SIGNATURE' | 'MALFORMED';
  sealId?: string;
  buyerEmail?: string;
  uid?: string;
  sg26?: string;
  profile?: DossierProfile;
  expiresAt?: number;
}

export interface CreateSubscriptionCheckoutParams {
  planId: PaidPlanTier;
  tenantId: string;
  userId: string;
  buyerEmail: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl?: string;
}

export interface SubscriptionCheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
  amountZar: number;
  currency: 'ZAR';
  planId: PaidPlanTier;
  maxUsers: number;
  exportQuota: number;
  billingCycle: 'monthly';
  isMock?: boolean;
}

export interface PaymentSessionSubscriptionOptions {
  subscriptionType: 1;
  billingDate: string;
  recurringAmountZar: number;
  frequency: 3; // 3 = Monthly in PayFast recurring billing
  cycles: 0; // 0 = Indefinite until cancelled
}

export interface CreateProviderSessionParams {
  amountZar: number;
  reference: string;
  buyerEmail: string;
  itemName: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl?: string;
  customStr1?: string;
  customStr2?: string;
  customStr3?: string;
  customStr4?: string;
  customFields?: {
    erfNumber?: string;
    suburb?: string;
    profile?: DossierProfile;
    sg26?: string;
  };
  subscription?: PaymentSessionSubscriptionOptions;
}

const DOSSIER_PROFILE_RANK: Record<DossierProfile, number> = {
  TIER_1_FACTUAL: 1,
  TIER_2_FEASIBILITY: 2,
};

/**
 * Check whether an entitlement token's dossier profile covers the requested profile.
 * TIER_2_FEASIBILITY covers both TIER_2_FEASIBILITY and TIER_1_FACTUAL;
 * TIER_1_FACTUAL covers only TIER_1_FACTUAL. Unknown or missing profiles fail closed.
 */
export function doesProfileCover(
  tokenProfile: string | undefined,
  requestedProfile: string | undefined
): boolean {
  if (!tokenProfile || !requestedProfile) return false;
  const tokenRank = DOSSIER_PROFILE_RANK[tokenProfile as DossierProfile];
  const requestedRank = DOSSIER_PROFILE_RANK[requestedProfile as DossierProfile];
  if (!tokenRank || !requestedRank) return false;
  return tokenRank >= requestedRank;
}

export interface EntitlementBindingRequest {
  uid?: string;
  buyerEmail?: string;
  sg26?: string;
  profile?: DossierProfile | string;
}

/**
 * Verify that a cryptographically valid entitlement token is bound to the
 * active requester (uid or buyerEmail when uid is absent), parcel (sg26),
 * and dossier tier (profile). Fails closed on missing or mismatched claims.
 */
export function doesEntitlementTokenMatchRequest(
  verifyRes: TokenVerificationResult,
  request: EntitlementBindingRequest
): boolean {
  if (!verifyRes.valid) return false;

  // 1. Owner binding: match uid when present on token, otherwise fall back to buyerEmail
  const tokenUid = typeof verifyRes.uid === 'string' ? verifyRes.uid.trim() : '';
  const reqUid = typeof request.uid === 'string' ? request.uid.trim() : '';
  if (tokenUid) {
    if (!reqUid || tokenUid !== reqUid) return false;
  } else {
    const tokenEmail =
      typeof verifyRes.buyerEmail === 'string' ? verifyRes.buyerEmail.toLowerCase().trim() : '';
    const reqEmail =
      typeof request.buyerEmail === 'string' ? request.buyerEmail.toLowerCase().trim() : '';
    if (!tokenEmail || !reqEmail || tokenEmail !== reqEmail) return false;
  }

  // 2. Parcel binding: token sg26 must be present and match requested sg26
  const tokenSg26 = typeof verifyRes.sg26 === 'string' ? verifyRes.sg26.trim() : '';
  const reqSg26 = typeof request.sg26 === 'string' ? request.sg26.trim() : '';
  if (!tokenSg26 || !reqSg26 || tokenSg26 !== reqSg26) return false;

  // 3. Tier binding: token profile must cover requested profile
  if (!doesProfileCover(verifyRes.profile, request.profile)) return false;

  return true;
}

export interface PayFastSubscriptionActionResult {
  success: boolean;
  statusCode: number;
  message?: string;
  rawResponse?: unknown;
}

export interface IPaymentProvider {
  name: string;
  createSession(params: CreateProviderSessionParams): Promise<{ sessionId: string; checkoutUrl: string }>;
  verifyWebhook(headers: Record<string, any>, rawBody: any): Promise<boolean>;
  updateSubscriptionAmount?(params: {
    token: string;
    amountZar: number;
    frequency?: number;
    cycles?: number;
  }): Promise<PayFastSubscriptionActionResult>;
  cancelSubscription?(params: { token: string }): Promise<PayFastSubscriptionActionResult>;
  pauseSubscription?(params: { token: string; cycles?: number }): Promise<PayFastSubscriptionActionResult>;
  unpauseSubscription?(params: { token: string }): Promise<PayFastSubscriptionActionResult>;
}

const ORDER_LOOKUP_TOKEN_PATTERNS: readonly RegExp[] = [
  // PayFast commercial order sessions: 128-bit (32 hex) plus temporary 64-bit (16 hex) rollout compatibility
  /^pf_ord_(?:[0-9a-f]{32}|[0-9a-f]{16})$/i,
  // Local/dev mock checkout sessions: 128-bit (32 hex) plus temporary 64-bit (16 hex) rollout compatibility
  /^sess_(?:[0-9a-f]{32}|[0-9a-f]{16})$/i,
  // Stripe checkout session IDs
  /^cs_(?:live|test)_[A-Za-z0-9]{16,}$/,
];

/**
 * Validate that an order status lookup parameter is a high-entropy checkout session
 * token rather than a sequential gateway payment ID (such as PayFast's numeric
 * pf_payment_id) or an arbitrary Firestore document ID.
 */
export function isValidOrderLookupToken(reference: string): boolean {
  if (typeof reference !== 'string') return false;
  const trimmed = reference.trim();
  if (!trimmed) return false;
  return ORDER_LOOKUP_TOKEN_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function appendReturnSessionId(returnUrl: string, sessionId: string): string {
  try {
    const parsed = new URL(returnUrl);
    if (!parsed.searchParams.has('session_id')) {
      parsed.searchParams.set('session_id', sessionId);
    }
    return parsed.toString();
  } catch {
    if (/[?&]session_id=/.test(returnUrl)) {
      return returnUrl;
    }
    const separator = returnUrl.includes('?') ? '&' : '?';
    return `${returnUrl}${separator}session_id=${encodeURIComponent(sessionId)}`;
  }
}

export class MockPaymentProvider implements IPaymentProvider {
  name = 'mock';

  async createSession(params: CreateProviderSessionParams): Promise<{ sessionId: string; checkoutUrl: string }> {
    const sessionId = `sess_${crypto.randomBytes(16).toString('hex')}`;
    const separator = params.returnUrl.includes('?') ? '&' : '?';
    const checkoutUrl = `${params.returnUrl}${separator}session_id=${sessionId}&ref=${params.reference}`;
    return { sessionId, checkoutUrl };
  }

  async verifyWebhook(_headers: Record<string, any>, _rawBody: any): Promise<boolean> {
    return true;
  }

  async updateSubscriptionAmount(params: {
    token: string;
    amountZar: number;
    frequency?: number;
    cycles?: number;
  }): Promise<PayFastSubscriptionActionResult> {
    return {
      success: true,
      statusCode: 200,
      message: `Mock subscription ${params.token} updated to R${params.amountZar.toFixed(2)}`,
    };
  }

  async cancelSubscription(params: { token: string }): Promise<PayFastSubscriptionActionResult> {
    return {
      success: true,
      statusCode: 200,
      message: `Mock subscription ${params.token} canceled`,
    };
  }

  async pauseSubscription(params: { token: string; cycles?: number }): Promise<PayFastSubscriptionActionResult> {
    return {
      success: true,
      statusCode: 200,
      message: `Mock subscription ${params.token} paused`,
    };
  }

  async unpauseSubscription(params: { token: string }): Promise<PayFastSubscriptionActionResult> {
    return {
      success: true,
      statusCode: 200,
      message: `Mock subscription ${params.token} resumed`,
    };
  }
}

export class PayFastPaymentProvider implements IPaymentProvider {
  name = 'payfast';

  constructor(
    private config: {
      merchantId: string;
      merchantKey: string;
      passphrase?: string;
      isSandbox?: boolean;
      fetchFn?: typeof fetch;
    }
  ) {}

  /**
   * Build MD5 signature for PayFast Subscriptions API v1 requests.
   * Combines API headers (`merchant-id`, `timestamp`, `version`), optional body fields,
   * and `passphrase`, sorted alphabetically by key with URL encoding (%20 -> +).
   */
  public buildSubscriptionApiSignature(
    params: Record<string, string | number | undefined>
  ): string {
    const passphrase = this.config.passphrase?.trim();
    if (!passphrase) {
      throw new Error('PSP_NOT_CONFIGURED');
    }

    const signedEntries: Record<string, string> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        signedEntries[key] = String(value).trim();
      }
    }
    signedEntries.passphrase = passphrase;

    const paramString = Object.keys(signedEntries)
      .sort()
      .map(
        (key) =>
          `${key}=${encodeURIComponent(signedEntries[key]).replace(/%20/g, '+')}`
      )
      .join('&');

    return crypto.createHash('md5').update(paramString).digest('hex');
  }

  private assertSubscriptionApiCredentials(): {
    merchantId: string;
    merchantKey: string;
    passphrase: string;
  } {
    const merchantId = this.config.merchantId?.trim();
    const merchantKey = this.config.merchantKey?.trim();
    const passphrase = this.config.passphrase?.trim();
    if (!merchantId || !merchantKey || !passphrase) {
      throw new Error('PSP_NOT_CONFIGURED');
    }
    return { merchantId, merchantKey, passphrase };
  }

  private async requestSubscriptionApi(params: {
    token: string;
    action: 'update' | 'cancel' | 'pause' | 'unpause';
    method: 'PATCH' | 'PUT';
    body?: Record<string, string | number | undefined>;
    timestamp?: string;
  }): Promise<PayFastSubscriptionActionResult> {
    const { merchantId } = this.assertSubscriptionApiCredentials();
    const cleanToken = params.token.trim();
    if (!cleanToken) {
      return { success: false, statusCode: 400, message: 'MISSING_SUBSCRIPTION_TOKEN' };
    }

    const version = 'v1';
    const timestamp = params.timestamp || new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
    const cleanBody: Record<string, string | number> = {};
    if (params.body) {
      for (const [key, value] of Object.entries(params.body)) {
        if (value !== undefined && value !== null && String(value).trim() !== '') {
          cleanBody[key] = value;
        }
      }
    }

    const signature = this.buildSubscriptionApiSignature({
      'merchant-id': merchantId,
      version,
      timestamp,
      ...cleanBody,
    });

    const testingQuery = this.config.isSandbox ? '?testing=true' : '';
    const url = `https://api.payfast.co.za/subscriptions/${encodeURIComponent(cleanToken)}/${params.action}${testingQuery}`;
    const fetchImpl = this.config.fetchFn ?? fetch;

    const headers: Record<string, string> = {
      'merchant-id': merchantId,
      version,
      timestamp,
      signature,
    };

    let requestBody: string | undefined;
    if (Object.keys(cleanBody).length > 0) {
      headers['Content-Type'] = 'application/json';
      requestBody = JSON.stringify(cleanBody);
    }

    const response = await fetchImpl(url, {
      method: params.method,
      headers,
      body: requestBody,
      signal: AbortSignal.timeout(10000),
    });

    let parsedBody: any = null;
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = await response.text().catch(() => null);
    }

    const apiSuccess =
      response.ok &&
      (parsedBody === null ||
        typeof parsedBody !== 'object' ||
        parsedBody.status === undefined ||
        String(parsedBody.status).toLowerCase() === 'success');

    return {
      success: apiSuccess,
      statusCode: response.status,
      message:
        typeof parsedBody === 'object' && parsedBody !== null
          ? String(parsedBody?.data?.response || parsedBody?.data?.message || parsedBody?.status || '')
          : typeof parsedBody === 'string'
            ? parsedBody
            : undefined,
      rawResponse: parsedBody,
    };
  }

  async updateSubscriptionAmount(params: {
    token: string;
    amountZar: number;
    frequency?: number;
    cycles?: number;
  }): Promise<PayFastSubscriptionActionResult> {
    const amountCents = Math.round(params.amountZar * 100);
    return this.requestSubscriptionApi({
      token: params.token,
      action: 'update',
      method: 'PATCH',
      body: {
        amount: amountCents,
        ...(params.frequency !== undefined ? { frequency: params.frequency } : {}),
        ...(params.cycles !== undefined ? { cycles: params.cycles } : {}),
      },
    });
  }

  async cancelSubscription(params: { token: string }): Promise<PayFastSubscriptionActionResult> {
    return this.requestSubscriptionApi({
      token: params.token,
      action: 'cancel',
      method: 'PUT',
    });
  }

  async pauseSubscription(params: {
    token: string;
    cycles?: number;
  }): Promise<PayFastSubscriptionActionResult> {
    return this.requestSubscriptionApi({
      token: params.token,
      action: 'pause',
      method: 'PUT',
      body: params.cycles !== undefined ? { cycles: params.cycles } : undefined,
    });
  }

  async unpauseSubscription(params: { token: string }): Promise<PayFastSubscriptionActionResult> {
    return this.requestSubscriptionApi({
      token: params.token,
      action: 'unpause',
      method: 'PUT',
    });
  }

  async createSession(params: CreateProviderSessionParams): Promise<{ sessionId: string; checkoutUrl: string }> {
    const checkoutUrlConfig = getCheckoutUrlConfigFromEnv();
    const validatedReturnUrl = validateCheckoutRedirectUrl(params.returnUrl, checkoutUrlConfig);
    if (!validatedReturnUrl.ok) {
      const reason = 'reason' in validatedReturnUrl ? validatedReturnUrl.reason : 'Disallowed returnUrl';
      throw new Error(`${INVALID_REDIRECT_URL_CODE}: ${reason}`);
    }
    const validatedCancelUrl = validateCheckoutRedirectUrl(params.cancelUrl, checkoutUrlConfig);
    if (!validatedCancelUrl.ok) {
      const reason = 'reason' in validatedCancelUrl ? validatedCancelUrl.reason : 'Disallowed cancelUrl';
      throw new Error(`${INVALID_REDIRECT_URL_CODE}: ${reason}`);
    }
    let validatedNotifyUrl: string | undefined;
    if (params.notifyUrl !== undefined) {
      const notifyCheck = validateCheckoutNotifyUrl(params.notifyUrl, checkoutUrlConfig);
      if (!notifyCheck.ok) {
        const reason = 'reason' in notifyCheck ? notifyCheck.reason : 'Disallowed notifyUrl';
        throw new Error(`INVALID_NOTIFY_URL: ${reason}`);
      }
      validatedNotifyUrl = notifyCheck.url;
    }

    const baseUrl = this.config.isSandbox
      ? 'https://sandbox.payfast.co.za/eng/process'
      : 'https://www.payfast.co.za/eng/process';

    const sessionId = `pf_${params.reference}`;
    const returnUrlWithSession = appendReturnSessionId(validatedReturnUrl.url, sessionId);
    const orderedParams: Record<string, string> = {
      merchant_id: this.config.merchantId,
      merchant_key: this.config.merchantKey,
      return_url: returnUrlWithSession,
      cancel_url: validatedCancelUrl.url,
    };

    if (validatedNotifyUrl) {
      orderedParams.notify_url = validatedNotifyUrl;
    }

    orderedParams.email_address = params.buyerEmail;
    orderedParams.m_payment_id = params.reference;
    orderedParams.amount = params.amountZar.toFixed(2);
    orderedParams.item_name = params.itemName;

    const customStr1 = params.customStr1 ?? params.customFields?.erfNumber;
    const customStr2 = params.customStr2 ?? params.customFields?.suburb;
    const customStr3 = params.customStr3 ?? params.customFields?.profile;
    const customStr4 = params.customStr4 ?? params.customFields?.sg26;

    if (customStr1) orderedParams.custom_str1 = customStr1;
    if (customStr2) orderedParams.custom_str2 = customStr2;
    if (customStr3) orderedParams.custom_str3 = customStr3;
    if (customStr4) orderedParams.custom_str4 = customStr4;

    if (params.subscription) {
      orderedParams.subscription_type = String(params.subscription.subscriptionType);
      orderedParams.billing_date = params.subscription.billingDate;
      orderedParams.recurring_amount = params.subscription.recurringAmountZar.toFixed(2);
      orderedParams.frequency = String(params.subscription.frequency);
      orderedParams.cycles = String(params.subscription.cycles);
    }

    const searchParams = new URLSearchParams(orderedParams);

    if (this.config.passphrase) {
      const pfParamString = searchParams.toString() + `&passphrase=${encodeURIComponent(this.config.passphrase.trim())}`;
      const signature = crypto.createHash('md5').update(pfParamString).digest('hex');
      searchParams.append('signature', signature);
    }

    return {
      sessionId,
      checkoutUrl: `${baseUrl}?${searchParams.toString()}`,
    };
  }

  async verifyWebhook(_headers: Record<string, any>, rawBody: any): Promise<boolean> {
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) return false;
    if (!this.config.passphrase || !this.config.passphrase.trim()) return false;
    const { signature, ...rest } = rawBody;
    if (!signature || typeof signature !== 'string') return false;

    const passphraseSuffix = `&passphrase=${encodeURIComponent(this.config.passphrase.trim()).replace(/%20/g, '+')}`;

    const encodeEntry = (k: string) =>
      `${k}=${encodeURIComponent(String(rest[k]).trim()).replace(/%20/g, '+')}`;

    const nonEmptyKeys = Object.keys(rest).filter(
      (k) => rest[k] !== undefined && rest[k] !== null && String(rest[k]).trim() !== ''
    );

    const compareDigest = (paramString: string): boolean => {
      const calculated = crypto.createHash('md5').update(paramString).digest('hex');
      const expectedBuf = Buffer.from(calculated, 'utf-8');
      const providedBuf = Buffer.from(signature.toLowerCase().trim(), 'utf-8');
      return expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);
    };

    // Check PayFast ITN field order first, then sorted key order (for JSON webhook callers)
    const rawOrderString = nonEmptyKeys.map(encodeEntry).join('&') + passphraseSuffix;
    if (compareDigest(rawOrderString)) return true;

    const sortedOrderString = [...nonEmptyKeys].sort().map(encodeEntry).join('&') + passphraseSuffix;
    return compareDigest(sortedOrderString);
  }
}

/**
 * StripePaymentProvider — Stripe checkout session provider for PBI-039 (PBI-R200 commercial wedge).
 *
 * Uses Stripe Checkout to create payment sessions and Stripe webhook signatures (whsec_*) to verify
 * incoming webhook events. Requires STRIPE_SECRET_KEY for checkout sessions and STRIPE_WEBHOOK_SECRET
 * for webhook verification; otherwise webhook verification fails closed.
 */
export class StripePaymentProvider implements IPaymentProvider {
  name = 'stripe';

  constructor(
    private config: {
      secretKey: string;
      webhookSecret?: string;
    }
  ) {}

  async createSession(params: {
    amountZar: number;
    reference: string;
    buyerEmail: string;
    itemName: string;
    returnUrl: string;
    cancelUrl: string;
  }): Promise<{ sessionId: string; checkoutUrl: string }> {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        'payment_method_types[0]': 'card',
        'line_items[0][price_data][currency]': 'zar',
        'line_items[0][price_data][product_data][name]': params.itemName,
        'line_items[0][price_data][unit_amount]': Math.round(params.amountZar * 100).toString(),
        'line_items[0][quantity]': '1',
        mode: 'payment',
        success_url: params.returnUrl,
        cancel_url: params.cancelUrl,
        metadata: JSON.stringify({ reference: params.reference, buyer_email: params.buyerEmail }),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Stripe checkout session creation failed: ${response.status} ${errorText}`);
    }

    const session = await response.json();
    return {
      sessionId: session.id,
      checkoutUrl: session.url,
    };
  }

  async verifyWebhook(headers: Record<string, any>, rawBody: any): Promise<boolean> {
    if (!rawBody || !headers || typeof headers !== 'object') return false;
    if (!this.config.webhookSecret || !this.config.webhookSecret.trim()) return false;
    const signature = headers['stripe-signature'];
    if (typeof signature !== 'string' || !signature) return false;

    // Stripe webhook signature format: t=timestamp,v1=hmac,v0=...
    const parts = signature.split(',');
    let timestamp = '';
    let v1 = '';
    for (const part of parts) {
      const trimmed = part.trim();
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      if (key === 't') timestamp = value;
      if (key === 'v1') v1 = value;
    }
    if (!timestamp || !v1 || !/^\d+$/.test(timestamp)) return false;

    const parsedTimestamp = Number(timestamp);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(parsedTimestamp) || Math.abs(nowSeconds - parsedTimestamp) > 300) {
      return false;
    }

    const payload = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
    const signedPayload = `${timestamp}.${payload}`;
    const expectedSignature = crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(signedPayload)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
    const providedBuf = Buffer.from(v1, 'utf-8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }
}

/**
 * B-T1/B-T2 (2026-10-30): single env-aware payment provider resolution shared by every
 * gateway factory in server.ts. PayFast is used only when BOTH merchant id and key are set
 * (no credential defaults); Stripe is used when STRIPE_SECRET_KEY is set; the mock provider
 * exists only under an explicit MOCK_PAYFAST=true; otherwise resolution returns null and
 * money-moving routes must 503.
 *
 * Precedence: PayFast > Stripe > Mock > null.
 */
export function resolvePaymentProvider(
  env: Record<string, string | undefined> = process.env
): IPaymentProvider | null {
  const merchantId = env.PAYFAST_MERCHANT_ID;
  const merchantKey = env.PAYFAST_MERCHANT_KEY;
  if (merchantId && merchantKey) {
    return new PayFastPaymentProvider({
      merchantId,
      merchantKey,
      passphrase: env.PAYFAST_PASSPHRASE,
      isSandbox: env.PAYFAST_SANDBOX !== 'false',
    });
  }

  const stripeSecretKey = env.STRIPE_SECRET_KEY;
  if (stripeSecretKey) {
    return new StripePaymentProvider({
      secretKey: stripeSecretKey,
      webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    });
  }

  if (env.MOCK_PAYFAST === 'true' && env.NODE_ENV !== 'production') {
    return new MockPaymentProvider();
  }
  return null;
}

/** Single HMAC secret source so tokens minted on any route verify on every other route.
 * Returns undefined when no secret is configured — callers must fail closed. */
export function resolvePaymentSecretKey(
  env: Record<string, string | undefined> = process.env
): string | undefined {
  return env.PAYMENT_HMAC_SECRET || env.COMMERCIAL_SECRET_KEY;
}

export interface PaymentGatewayServiceBuildOptions {
  requireProvider?: boolean;
}

export function buildPaymentGatewayService(
  db: PaymentGatewayServiceDeps['db'],
  env: Record<string, string | undefined> = process.env,
  opts: PaymentGatewayServiceBuildOptions = {}
): PaymentGatewayService | null {
  const provider = resolvePaymentProvider(env);
  const secretKey = resolvePaymentSecretKey(env);
  if (!secretKey) {
    // Fail closed: no HMAC secret means tokens cannot be verified.
    return null;
  }
  if (!provider && opts.requireProvider) {
    return null;
  }
  return new PaymentGatewayService({
    provider,
    db,
    secretKey,
  });
}

export interface PaymentGatewayServiceDeps {
  provider?: IPaymentProvider | null;
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
    };
    runTransaction: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
  secretKey: string;
}

export class PaymentGatewayService {
  private provider?: IPaymentProvider;
  private db: PaymentGatewayServiceDeps['db'];
  private secretKey: string;

  constructor(deps: PaymentGatewayServiceDeps) {
    this.provider = deps.provider ?? undefined;
    this.db = deps.db;
    this.secretKey = deps.secretKey;
  }

  /**
   * Determine ZAR pricing based on profile and upgrade state.
   */
  public calculatePriceZar(profile: DossierProfile, priorPaidAmountZar?: number): { amountZar: number; isUpgrade: boolean } {
    const basePrice = profile === 'TIER_1_FACTUAL' ? 199 : 450;
    if (priorPaidAmountZar && priorPaidAmountZar > 0 && profile === 'TIER_2_FEASIBILITY') {
      const upgradeDelta = Math.max(0, basePrice - priorPaidAmountZar);
      return { amountZar: upgradeDelta, isUpgrade: true };
    }
    return { amountZar: basePrice, isUpgrade: false };
  }

  /**
   * Issue a cryptographic HMAC-SHA256 signed entitlement token.
   */
  public issueEntitlementToken(params: {
    sealId: string;
    buyerEmail: string;
    durationHours?: number;
    uid?: string;
    sg26?: string;
    profile?: DossierProfile;
  }): string {
    const durationHours = params.durationHours ?? 24;
    const expiresAt = Date.now() + durationHours * 3600 * 1000;
    const payload = JSON.stringify({
      sealId: params.sealId,
      buyerEmail: params.buyerEmail.toLowerCase().trim(),
      expiresAt,
      uid: params.uid,
      sg26: params.sg26,
      profile: params.profile,
    });

    const encodedPayload = Buffer.from(payload).toString('base64url');
    const signature = crypto
      .createHmac('sha256', this.secretKey)
      .update(encodedPayload)
      .digest('base64url');

    return `${encodedPayload}.${signature}`;
  }

  /**
   * Verify an HMAC-SHA256 entitlement token and check expiry.
   */
  public verifyEntitlementToken(token: string): TokenVerificationResult {    if (!token || typeof token !== 'string') {
      return { valid: false, reason: 'MALFORMED' };
    }

    const parts = token.split('.');
    if (parts.length !== 2) {
      return { valid: false, reason: 'MALFORMED' };
    }

    const [encodedPayload, providedSignature] = parts;

    const expectedSignature = crypto
      .createHmac('sha256', this.secretKey)
      .update(encodedPayload)
      .digest('base64url');

    const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
    const providedBuf = Buffer.from(providedSignature, 'utf-8');

    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }

    try {
      const decodedJson = Buffer.from(encodedPayload, 'base64url').toString('utf-8');
      const data = JSON.parse(decodedJson);

      const isExpired = Date.now() > data.expiresAt;
      if (isExpired) {
        return {
          valid: false,
          reason: 'TOKEN_EXPIRED',
          sealId: data.sealId,
          buyerEmail: data.buyerEmail,
          uid: data.uid,
          sg26: data.sg26,
          profile: data.profile,
          expiresAt: data.expiresAt,
        };
      }

      return {
        valid: true,
        sealId: data.sealId,
        buyerEmail: data.buyerEmail,
        uid: data.uid,
        sg26: data.sg26,
        profile: data.profile,
        expiresAt: data.expiresAt,
      };
    } catch {
      return { valid: false, reason: 'MALFORMED' };
    }
  }

  /**
   * Verify an incoming PSP webhook signature via the configured provider.
   * Public wrapper so route handlers can validate webhooks before processing.
   */
  public async verifyWebhookSignature(
    headers: Record<string, any>,
    rawBody: any
  ): Promise<boolean> {
    if (!this.provider) return false;
    return this.provider.verifyWebhook(headers, rawBody);
  }

  /**
   * Look up a PAID, unconsumed TIER_1_FACTUAL order in commercial_transactions
   * matching the parcel (`sg26`) and buyer identity (`uid` or normalized `buyerEmail`).
   * Server-side pricing authority for Tier 1 → Tier 2 R251 upgrade deltas.
   */
  public async findEligibleTier1Upgrade(params: {
    uid?: string | null;
    buyerEmail?: string | null;
    sg26?: string | null;
  }): Promise<UpgradeEligibilityQuote> {
    const defaultQuote: UpgradeEligibilityQuote = {
      upgradeEligible: false,
      upgradeAmountZar: 450,
      priorPaidAmountZar: 0,
      upgradeFromOrderId: null,
    };

    const normalizedSg26 = typeof params.sg26 === 'string' ? params.sg26.trim() : '';
    const normalizedUid = typeof params.uid === 'string' ? params.uid.trim() : '';
    const normalizedEmail = typeof params.buyerEmail === 'string' ? params.buyerEmail.toLowerCase().trim() : '';

    if (!this.db || !normalizedSg26 || (!normalizedUid && !normalizedEmail)) {
      return defaultQuote;
    }

    const col = this.db.collection('commercial_transactions');
    if (typeof col.where !== 'function') {
      return defaultQuote;
    }

    const matchesUnconsumedTier1 = (doc: {
      id: string;
      data: () => Record<string, unknown> | undefined;
    }): UpgradeEligibilityQuote | null => {
      const data = doc.data();
      if (!data || typeof data !== 'object') return null;
      if (data.status !== 'PAID' || data.profile !== 'TIER_1_FACTUAL') return null;
      if (String(data.sg26 || '').trim() !== normalizedSg26) return null;
      if (data.upgradedToOrderId || data.consumedAt) return null;

      // Cross-user guard: if both caller and stored order carry a uid, they must match.
      const storedUid = typeof data.uid === 'string' ? data.uid.trim() : '';
      if (normalizedUid && storedUid && storedUid !== normalizedUid) {
        return null;
      }

      const paidAmount = Number(data.amountZar ?? 0);
      if (!Number.isFinite(paidAmount) || paidAmount <= 0) return null;

      const creditableAmount = Math.min(paidAmount, 199);
      const { amountZar } = this.calculatePriceZar('TIER_2_FEASIBILITY', creditableAmount);
      return {
        upgradeEligible: true,
        upgradeAmountZar: amountZar,
        priorPaidAmountZar: creditableAmount,
        upgradeFromOrderId: doc.id || String(data.pspReference || ''),
      };
    };

    const queryByIdentity = async (field: 'uid' | 'buyerEmail', value: string): Promise<UpgradeEligibilityQuote | null> => {
      const snapshot = await col
        .where(field, '==', value)
        .where('sg26', '==', normalizedSg26)
        .where('profile', '==', 'TIER_1_FACTUAL')
        .where('status', '==', 'PAID')
        .get();

      if (!snapshot || snapshot.empty || !Array.isArray(snapshot.docs)) {
        return null;
      }
      for (const doc of snapshot.docs) {
        const match = matchesUnconsumedTier1(doc);
        if (match) return match;
      }
      return null;
    };

    try {
      if (normalizedUid) {
        const byUid = await queryByIdentity('uid', normalizedUid);
        if (byUid) return byUid;
      }
      if (normalizedEmail) {
        const byEmail = await queryByIdentity('buyerEmail', normalizedEmail);
        if (byEmail) return byEmail;
      }
    } catch (err) {
      console.warn('[PaymentGatewayService] findEligibleTier1Upgrade query error:', err);
    }

    return defaultQuote;
  }

  /**
   * Create an unauthenticated or authenticated commercial checkout session.
   * Server is the sole pricing authority: caller-supplied priorPaidAmountZar and
   * upgradeFromOrderId are ignored in favor of verified commercial_transactions lookups.
   */
  async createCheckoutSession(params: CreateCheckoutParams): Promise<CheckoutSessionResult> {
    if (!this.provider) {
      throw new Error('PSP_NOT_CONFIGURED');
    }

    const normalizedBuyerEmail = params.buyerEmail.toLowerCase().trim();
    const normalizedUid = typeof params.uid === 'string' && params.uid.trim() ? params.uid.trim() : null;
    const normalizedSg26 = typeof params.sg26 === 'string' && params.sg26.trim() ? params.sg26.trim() : null;

    let verifiedPriorPaidAmountZar = 0;
    let verifiedUpgradeFromOrderId: string | null = null;

    if (params.profile === 'TIER_2_FEASIBILITY' && normalizedSg26) {
      const eligibility = await this.findEligibleTier1Upgrade({
        uid: normalizedUid,
        buyerEmail: normalizedBuyerEmail,
        sg26: normalizedSg26,
      });
      if (eligibility.upgradeEligible && eligibility.upgradeFromOrderId) {
        verifiedPriorPaidAmountZar = eligibility.priorPaidAmountZar;
        verifiedUpgradeFromOrderId = eligibility.upgradeFromOrderId;
      }
    }

    const { amountZar, isUpgrade } = this.calculatePriceZar(
      params.profile,
      verifiedPriorPaidAmountZar > 0 ? verifiedPriorPaidAmountZar : undefined
    );
    const reference = `ord_${crypto.randomBytes(16).toString('hex')}`;
    const itemName =
      params.profile === 'TIER_1_FACTUAL'
        ? `CapeWise Factual Snapshot (Erf ${params.erfNumber} ${params.suburb})`
        : `CapeWise Feasibility Dossier (Erf ${params.erfNumber} ${params.suburb})`;

    const session = await this.provider.createSession({
      amountZar,
      reference,
      buyerEmail: normalizedBuyerEmail,
      itemName,
      returnUrl: params.returnUrl,
      cancelUrl: params.cancelUrl,
      notifyUrl: params.notifyUrl,
      customFields: {
        erfNumber: params.erfNumber,
        suburb: params.suburb,
        profile: params.profile,
        ...(normalizedSg26 ? { sg26: normalizedSg26 } : {}),
      },
    });

    const intentRecord: CheckoutIntentRecord = {
      reference,
      sessionId: session.sessionId,
      amountZar,
      profile: params.profile,
      sg26: normalizedSg26,
      erfNumber: params.erfNumber,
      suburb: params.suburb,
      buyerEmail: normalizedBuyerEmail,
      uid: normalizedUid,
      upgradeFromOrderId: verifiedUpgradeFromOrderId,
      priorPaidAmountZar: verifiedPriorPaidAmountZar,
      isUpgrade,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    await this.db.collection('checkout_intents').doc(reference).set(intentRecord);

    return {
      sessionId: session.sessionId,
      reference,
      checkoutUrl: session.checkoutUrl,
      amountZar,
      currency: 'ZAR',
      profile: params.profile,
      isUpgrade,
      upgradeFromOrderId: verifiedUpgradeFromOrderId,
      priorPaidAmountZar: verifiedPriorPaidAmountZar,
      isMock: this.provider.name === 'mock',
    };
  }

  /**
   * Create a recurring monthly ZAR subscription checkout session for a workspace tier.
   * Server computes all pricing, seat limits, and export quotas from PLAN_CATALOG.
   */
  async createSubscriptionCheckoutSession(
    params: CreateSubscriptionCheckoutParams
  ): Promise<SubscriptionCheckoutSessionResult> {
    if (!this.provider) {
      throw new Error('PSP_NOT_CONFIGURED');
    }
    if (!isPaidPlanTier(params.planId)) {
      throw new Error('INVALID_PLAN_TIER');
    }

    const plan = PLAN_CATALOG[params.planId];
    const reference = `sub_${params.tenantId.replace(/[^a-zA-Z0-9_-]/g, '')}_${crypto.randomBytes(6).toString('hex')}`;
    const billingDate = new Date().toISOString().slice(0, 10);
    const itemName = `CapeWise ${plan.name} Plan (Monthly)`;

    const session = await this.provider.createSession({
      amountZar: plan.monthlyPriceZar,
      reference,
      buyerEmail: params.buyerEmail,
      itemName,
      returnUrl: params.returnUrl,
      cancelUrl: params.cancelUrl,
      notifyUrl: params.notifyUrl,
      customStr1: params.tenantId,
      customStr2: plan.id,
      customStr3: 'subscription',
      subscription: {
        subscriptionType: 1,
        billingDate,
        recurringAmountZar: plan.monthlyPriceZar,
        frequency: 3,
        cycles: 0,
      },
    });

    return {
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      amountZar: plan.monthlyPriceZar,
      currency: 'ZAR',
      planId: params.planId,
      maxUsers: plan.maxUsers,
      exportQuota: plan.exportQuota,
      billingCycle: 'monthly',
      isMock: this.provider.name === 'mock',
    };
  }

  /**
   * Resolve checkout_intents document reference from webhook payload fields.
   */
  private resolveCheckoutIntentId(payload: WebhookPayload): string {
    if (typeof payload.checkoutReference === 'string' && payload.checkoutReference.trim()) {
      return payload.checkoutReference.trim();
    }
    if (typeof payload.sessionId === 'string' && payload.sessionId.startsWith('pf_ord_')) {
      return payload.sessionId.slice(3);
    }
    if (typeof payload.pspReference === 'string' && payload.pspReference.startsWith('ord_')) {
      return payload.pspReference;
    }
    return '';
  }

  /**
   * Atomically process incoming PSP webhook with Firestore idempotency guarantee,
   * checkout_intents verification, and single-use Tier 1 credit consumption.
   */
  async processWebhookPayment(payload: WebhookPayload): Promise<WebhookProcessResult> {
    if (payload.status !== 'COMPLETE') {
      return {
        success: false,
        alreadyProcessed: false,
        message: 'PAYMENT_NOT_COMPLETE',
      };
    }
    const txRef = this.db.collection('commercial_transactions').doc(payload.pspReference);
    const intentId = this.resolveCheckoutIntentId(payload);
    const intentRef = intentId ? this.db.collection('checkout_intents').doc(intentId) : null;

    return this.db.runTransaction(async (transaction: any) => {
      // 1. All transactional reads MUST occur before any writes.
      const existingDoc = await transaction.get(txRef);
      if (existingDoc.exists) {
        const data = existingDoc.data();
        if (data.status === 'PAID' || data.status === 'PROCESSING') {
          return {
            success: true,
            alreadyProcessed: true,
            message: 'Transaction already processed',
            entitlementToken: data.entitlementToken,
            orderId: data.orderId || data.pspReference,
            sealId: data.sealId,
          };
        }
        if (data.status === 'CONFLICT') {
          return {
            success: false,
            alreadyProcessed: true,
            conflict: true,
            message: data.conflictReason || 'UPGRADE_CREDIT_ALREADY_CONSUMED',
            orderId: data.orderId || data.pspReference,
          };
        }
      }

      const intentDoc = intentRef ? await transaction.get(intentRef) : null;
      const intentData: CheckoutIntentRecord | null =
        intentDoc && intentDoc.exists ? (intentDoc.data() as CheckoutIntentRecord) : null;

      const priorOrderId =
        intentData && typeof intentData.upgradeFromOrderId === 'string' && intentData.upgradeFromOrderId.trim()
          ? intentData.upgradeFromOrderId.trim()
          : null;
      const priorOrderRef = priorOrderId
        ? this.db.collection('commercial_transactions').doc(priorOrderId)
        : null;
      const priorOrderDoc = priorOrderRef ? await transaction.get(priorOrderRef) : null;
      const priorOrderData = priorOrderDoc && priorOrderDoc.exists ? priorOrderDoc.data() : null;

      const nowIso = new Date().toISOString();
      const receivedAmountZar = Number(payload.amountZar);

      const recordConflict = async (conflictReason: string, extra: Record<string, unknown> = {}) => {
        const conflictRecord = {
          pspReference: payload.pspReference,
          sessionId: payload.sessionId,
          checkoutReference: intentId || null,
          amountZar: receivedAmountZar,
          buyerEmail: (intentData?.buyerEmail || payload.buyerEmail || '').toLowerCase().trim(),
          uid: intentData?.uid ?? (payload.uid ? String(payload.uid).trim() : null),
          sg26: intentData?.sg26 ?? (payload.sg26 ? String(payload.sg26).trim() : null),
          erfNumber: intentData?.erfNumber || payload.erfNumber,
          suburb: intentData?.suburb || payload.suburb,
          profile: intentData?.profile || payload.profile,
          upgradeFromOrderId: priorOrderId,
          status: 'CONFLICT',
          conflictReason,
          reconciliationRequired: true,
          recordedAt: nowIso,
          ...extra,
        };
        await transaction.set(txRef, conflictRecord);
        if (intentRef && intentData) {
          await transaction.set(intentRef, {
            ...intentData,
            status: 'CONFLICT',
            conflictOrderId: payload.pspReference,
            conflictReason,
            updatedAt: nowIso,
          });
        }
        return {
          success: false,
          alreadyProcessed: false,
          conflict: true,
          message: conflictReason,
          orderId: payload.pspReference,
        };
      };

      // 2. Verify checkout intent amount and Tier 1 credit consumption invariants.
      if (intentData) {
        const expectedAmountZar = Number(intentData.amountZar);
        if (!Number.isFinite(receivedAmountZar) || Math.abs(receivedAmountZar - expectedAmountZar) > 0.01) {
          return recordConflict('AMOUNT_MISMATCH', {
            expectedAmountZar,
            receivedAmountZar,
          });
        }

        if (priorOrderId) {
          if (!priorOrderData || priorOrderData.status !== 'PAID' || priorOrderData.profile !== 'TIER_1_FACTUAL') {
            return recordConflict('INVALID_UPGRADE_SOURCE');
          }

          if (priorOrderData.upgradedToOrderId || priorOrderData.consumedAt) {
            return recordConflict('UPGRADE_CREDIT_ALREADY_CONSUMED', {
              existingUpgradedToOrderId: priorOrderData.upgradedToOrderId || null,
            });
          }

          const intentSg26 = intentData.sg26 ? intentData.sg26.trim() : '';
          const priorSg26 = typeof priorOrderData.sg26 === 'string' ? priorOrderData.sg26.trim() : '';
          if (!intentSg26 || intentSg26 !== priorSg26) {
            return recordConflict('UPGRADE_PARCEL_MISMATCH');
          }

          const intentUid = intentData.uid ? intentData.uid.trim() : '';
          const priorUid = typeof priorOrderData.uid === 'string' ? priorOrderData.uid.trim() : '';
          const intentEmail = intentData.buyerEmail.toLowerCase().trim();
          const priorEmail = String(priorOrderData.buyerEmail || '').toLowerCase().trim();
          const uidMatches = Boolean(intentUid && priorUid && intentUid === priorUid);
          const emailMatches = Boolean(
            intentEmail && priorEmail && intentEmail === priorEmail && (!intentUid || !priorUid || intentUid === priorUid)
          );
          if (!uidMatches && !emailMatches) {
            return recordConflict('UPGRADE_BUYER_MISMATCH');
          }
        }
      } else if (payload.profile === 'TIER_2_FEASIBILITY' && receivedAmountZar < 450) {
        // Defense-in-depth: never grant a discounted Tier 2 unlock without a verified checkout intent.
        return recordConflict('UNVERIFIED_DISCOUNTED_UPGRADE', {
          expectedAmountZar: 450,
          receivedAmountZar,
        });
      }

      // 3. Authoritative settlement metadata (prefer server-persisted checkout intent).
      const authoritativeBuyerEmail = (intentData?.buyerEmail || payload.buyerEmail).toLowerCase().trim();
      const authoritativeUid = intentData?.uid ?? (payload.uid ? String(payload.uid).trim() : null);
      const authoritativeSg26 = intentData?.sg26 ?? (payload.sg26 ? String(payload.sg26).trim() : null);
      const authoritativeProfile: DossierProfile = intentData?.profile || payload.profile;
      const authoritativeErfNumber = intentData?.erfNumber || payload.erfNumber;
      const authoritativeSuburb = intentData?.suburb || payload.suburb;

      const dummySealId = payload.sealId || crypto.createHash('sha256').update(payload.pspReference).digest('hex');
      const entitlementToken = this.issueEntitlementToken({
        sealId: dummySealId,
        buyerEmail: authoritativeBuyerEmail,
        uid: authoritativeUid || undefined,
        sg26: authoritativeSg26 || undefined,
        profile: authoritativeProfile,
        durationHours: 24,
      });

      const orderData = {
        pspReference: payload.pspReference,
        sessionId: payload.sessionId,
        checkoutReference: intentId || null,
        amountZar: receivedAmountZar,
        buyerEmail: authoritativeBuyerEmail,
        uid: authoritativeUid,
        sg26: authoritativeSg26,
        erfNumber: authoritativeErfNumber,
        suburb: authoritativeSuburb,
        profile: authoritativeProfile,
        upgradeFromOrderId: priorOrderId,
        isUpgrade: Boolean(priorOrderId),
        status: 'PAID',
        entitlementToken,
        sealId: dummySealId,
        paidAt: nowIso,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      };

      await transaction.set(txRef, orderData);

      if (priorOrderRef && priorOrderData) {
        await transaction.set(priorOrderRef, {
          ...priorOrderData,
          upgradedToOrderId: payload.pspReference,
          consumedAt: nowIso,
        });
      }

      if (intentRef && intentData) {
        await transaction.set(intentRef, {
          ...intentData,
          status: 'COMPLETED',
          orderId: payload.pspReference,
          completedAt: nowIso,
        });
      }

      return {
        success: true,
        alreadyProcessed: false,
        entitlementToken,
        orderId: payload.pspReference,
        sealId: dummySealId,
      };
    });
  }

  /**
   * Check if user has an active 24-hour entitlement for a given parcel & profile.
   */
  async checkEntitlement(params: {
    uid?: string;
    buyerEmail?: string;
    sg26: string;
    profile: DossierProfile;
  }): Promise<{ entitled: boolean; token?: string; expiresAt?: string; orderId?: string }> {
    if (!this.db) return { entitled: false };

    try {
      const col = this.db.collection('commercial_transactions');
      if (typeof (col as any).where === 'function') {
        const queryField = params.uid ? 'uid' : 'buyerEmail';
        const queryVal = params.uid || (params.buyerEmail ? params.buyerEmail.toLowerCase().trim() : '');
        if (!queryVal) return { entitled: false };

        const snapshot = await (col as any)
          .where(queryField, '==', queryVal)
          .where('sg26', '==', params.sg26)
          .where('profile', '==', params.profile)
          .where('status', '==', 'PAID')
          .get();

        if (snapshot && !snapshot.empty) {
          const nowIso = new Date().toISOString();
          for (const doc of snapshot.docs) {
            const data = doc.data();
            if (data.expiresAt && data.expiresAt > nowIso && data.entitlementToken) {
              return {
                entitled: true,
                token: data.entitlementToken,
                expiresAt: data.expiresAt,
                orderId: data.pspReference || doc.id,
              };
            }
          }
        }
      }
    } catch (err) {
      console.warn('[PaymentGatewayService] checkEntitlement query error:', err);
    }

    return { entitled: false };
  }

  /**
   * Founder Concierge fulfillment for EFT / SnapScan / VIP offline orders.
   * Writes audit record and commercial transaction atomically via Firestore
   * transaction to prevent partial fulfillment state.
   */
  async fulfillConciergeOrder(params: FulfillConciergeParams): Promise<ConciergeFulfillResult> {
    const orderId = `ord_concierge_${crypto.randomBytes(8).toString('hex')}`;
    const dummySealId = params.sealId || crypto.createHash('sha256').update(orderId).digest('hex');

    const entitlementToken = this.issueEntitlementToken({
      sealId: dummySealId,
      buyerEmail: params.buyerEmail,
      durationHours: 24,
    });

    const auditData = {
      orderId,
      adminUserId: params.adminUserId,
      buyerEmail: params.buyerEmail,
      erfNumber: params.erfNumber,
      suburb: params.suburb,
      profile: params.profile,
      reason: params.reason,
      sealId: dummySealId,
      entitlementToken,
      createdAt: new Date().toISOString(),
    };

    const txData = {
      pspReference: orderId,
      amountZar: 0,
      buyerEmail: params.buyerEmail,
      erfNumber: params.erfNumber,
      suburb: params.suburb,
      profile: params.profile,
      status: 'PAID',
      isConcierge: true,
      entitlementToken,
      paidAt: new Date().toISOString(),
    };

    const conciergeRef = this.db.collection('concierge_fulfillments').doc(orderId);
    const transactionRef = this.db.collection('commercial_transactions').doc(orderId);

    await this.db.runTransaction(async (transaction: any) => {
      // Check idempotency: if transaction already exists, skip
      const existing = await transaction.get(transactionRef);
      if (existing.exists) {
        throw new Error(`Concilerage order ${orderId} already fulfilled`);
      }

      transaction.set(conciergeRef, auditData);
      transaction.set(transactionRef, txData);
    });

    return {
      success: true,
      orderId,
      amountZar: 0,
      entitlementToken,
      sealId: dummySealId,
    };
  }
}
