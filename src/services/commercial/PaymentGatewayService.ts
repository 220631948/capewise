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
 *   - 2026-12-28 (Tier 1 upgrade credit timed leases): added transactional
 *     reserveUpgradeCredit (30-minute reservation lease on PAID TIER_1_FACTUAL orders),
 *     compensating lease release on provider failure, getUpgradeEligibility,
 *     releaseUpgradeReservation, and atomic webhook upgrade settlement in
 *     processWebhookPayment (ignoring client-supplied priorPaidAmountZar/upgradeFromOrderId).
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
  uid?: string;
  sg26?: string;
  upgradeFromOrderId?: string;
  priorPaidAmountZar?: number;
  metadata?: Record<string, any>;
}

export const UPGRADE_RESERVATION_TTL_MS = 30 * 60 * 1000;

export interface ActiveUpgradeReservation {
  reference: string;
  checkoutUrl: string | null;
  sessionId: string | null;
  expiresAt: string;
}

export interface UpgradeEligibilityResult {
  eligible: boolean;
  amountZar: number;
  priorPaidAmountZar: number;
  upgradeFromOrderId: string | null;
  activeReservation: ActiveUpgradeReservation | null;
}

export class UpgradeReservationActiveError extends Error {
  public readonly code = 'UPGRADE_RESERVATION_ACTIVE';
  public readonly reference: string;
  public readonly checkoutUrl: string | null;
  public readonly reservationExpiresAt: string;

  constructor(params: {
    reference: string;
    checkoutUrl: string | null;
    reservationExpiresAt: string;
    message?: string;
  }) {
    super(
      params.message ||
        'An upgrade checkout session is already pending for this parcel. Complete or cancel the open session before starting a new one.'
    );
    this.name = 'UpgradeReservationActiveError';
    this.reference = params.reference;
    this.checkoutUrl = params.checkoutUrl;
    this.reservationExpiresAt = params.reservationExpiresAt;
  }
}

export interface CheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
  amountZar: number;
  currency: 'ZAR';
  profile: DossierProfile;
  isUpgrade: boolean;
  isMock?: boolean;
  pspReference?: string;
  upgradeFromOrderId?: string | null;
  reservationExpiresAt?: string | null;
  reusedExistingSession?: boolean;
}

export interface WebhookPayload {
  pspReference: string;
  sessionId: string;
  amountZar: number;
  status: 'COMPLETE' | 'FAILED' | 'CANCELLED';
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  uid?: string;
  sg26?: string;
  sealId?: string;
  merchantReference?: string;
  metadata?: Record<string, any>;
}

export interface WebhookProcessResult {
  success: boolean;
  alreadyProcessed: boolean;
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

interface FirestoreDocRefLike {
  id?: string;
}

interface FirestoreDocSnapshotLike {
  id: string;
  exists?: boolean;
  ref?: FirestoreDocRefLike;
  data: () => Record<string, unknown> | undefined;
}

interface FirestoreQuerySnapshotLike {
  empty: boolean;
  docs: FirestoreDocSnapshotLike[];
}

interface FirestoreQueryLike {
  where: (field: string, op: string, val: unknown) => FirestoreQueryLike;
  get: () => Promise<FirestoreQuerySnapshotLike>;
}

interface FirestoreTransactionLike {
  get: (target: unknown) => Promise<unknown>;
  set: (docRef: unknown, data: Record<string, unknown>, options?: unknown) => unknown;
  update?: (docRef: unknown, patch: Record<string, unknown>) => unknown;
}

interface Tier1CandidateDoc {
  id: string;
  ref: unknown;
  data: Record<string, unknown>;
}

export interface PaymentGatewayServiceDeps {
  provider?: IPaymentProvider | null;
  db: {
    collection: (name: string) => {
      doc: (id: string) => unknown;
      where?: (field: string, op: string, val: unknown) => unknown;
    };
    runTransaction: <T>(updateFunction: (transaction: FirestoreTransactionLike) => Promise<T>) => Promise<T>;
  };
  secretKey: string;
  now?: () => number;
}

type ReserveUpgradeCreditResult =
  | { status: 'none' }
  | {
      status: 'reused';
      tier1OrderId: string;
      priorPaidAmountZar: number;
      reference: string;
      checkoutUrl: string;
      sessionId: string;
      reservationExpiresAt: string;
    }
  | {
      status: 'reserved';
      tier1OrderId: string;
      tier1DocRef: unknown;
      priorPaidAmountZar: number;
      reservationExpiresAt: string;
    };

function normalizeEmail(email?: string | null): string {
  return typeof email === 'string' ? email.toLowerCase().trim() : '';
}

function appendQueryParam(url: string, key: string, value: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
}

async function patchDocInTransaction(
  transaction: FirestoreTransactionLike,
  docRef: unknown,
  existingData: Record<string, unknown>,
  patch: Record<string, unknown>
): Promise<void> {
  if (typeof transaction.update === 'function') {
    await transaction.update(docRef, patch);
  } else {
    await transaction.set(docRef, { ...existingData, ...patch });
  }
}

export class PaymentGatewayService {
  private provider?: IPaymentProvider;
  private db: PaymentGatewayServiceDeps['db'];
  private secretKey: string;
  private now: () => number;

  constructor(deps: PaymentGatewayServiceDeps) {
    this.provider = deps.provider ?? undefined;
    this.db = deps.db;
    this.secretKey = deps.secretKey;
    this.now = deps.now ?? (() => Date.now());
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
   * Check whether a Tier 1 commercial_transactions record belongs to the requesting buyer.
   */
  private matchesBuyerIdentity(
    docData: Record<string, unknown>,
    params: { uid?: string; buyerEmail?: string }
  ): boolean {
    const reqUid = typeof params.uid === 'string' ? params.uid.trim() : '';
    const docUid = typeof docData.uid === 'string' ? docData.uid.trim() : '';
    const reqEmail = normalizeEmail(params.buyerEmail);
    const docEmail = normalizeEmail(typeof docData.buyerEmail === 'string' ? docData.buyerEmail : '');

    if (reqUid && docUid) {
      return reqUid === docUid;
    }
    if (reqUid && !docUid) {
      return Boolean(reqEmail && docEmail && reqEmail === docEmail);
    }
    return Boolean(reqEmail && docEmail && reqEmail === docEmail);
  }

  /**
   * Query PAID TIER_1_FACTUAL orders for a parcel & buyer identity.
   * Uses `transaction.get(query)` when inside a transaction so reads are enlisted in Firestore.
   */
  private async findPaidTier1Candidates(
    params: { uid?: string; buyerEmail?: string; sg26?: string; erfNumber?: string; suburb?: string },
    transaction?: FirestoreTransactionLike
  ): Promise<Tier1CandidateDoc[]> {
    if (!this.db) return [];
    const col = this.db.collection('commercial_transactions');
    if (typeof col.where !== 'function') return [];

    const reqUid = typeof params.uid === 'string' ? params.uid.trim() : '';
    const reqEmail = normalizeEmail(params.buyerEmail);
    const reqSg26 = typeof params.sg26 === 'string' ? params.sg26.trim() : '';
    const reqErf = typeof params.erfNumber === 'string' ? params.erfNumber.trim() : '';
    const reqSuburb = typeof params.suburb === 'string' ? params.suburb.trim().toLowerCase() : '';

    if (!reqSg26 && !reqErf) return [];
    if (!reqUid && !reqEmail) return [];

    const queries: FirestoreQueryLike[] = [];
    const buildBaseQuery = (): FirestoreQueryLike => {
      let q = (col.where!('profile', '==', 'TIER_1_FACTUAL') as FirestoreQueryLike).where('status', '==', 'PAID');
      if (reqSg26) {
        q = q.where('sg26', '==', reqSg26);
      } else if (reqErf) {
        q = q.where('erfNumber', '==', reqErf);
      }
      return q;
    };

    if (reqUid) {
      queries.push(buildBaseQuery().where('uid', '==', reqUid));
    }
    if (reqEmail) {
      queries.push(buildBaseQuery().where('buyerEmail', '==', reqEmail));
    }

    const seen = new Map<string, Tier1CandidateDoc>();
    for (const q of queries) {
      const snap = (transaction ? await transaction.get(q) : await q.get()) as FirestoreQuerySnapshotLike | null;
      if (!snap || snap.empty) continue;
      for (const doc of snap.docs) {
        if (seen.has(doc.id)) continue;
        const data = doc.data();
        if (!data) continue;
        if (data.status !== 'PAID' || data.profile !== 'TIER_1_FACTUAL') continue;
        if (reqSg26 && data.sg26 !== reqSg26) continue;
        if (!reqSg26 && reqSuburb && typeof data.suburb === 'string' && data.suburb.trim().toLowerCase() !== reqSuburb) {
          continue;
        }
        if (!this.matchesBuyerIdentity(data, { uid: reqUid || undefined, buyerEmail: reqEmail || undefined })) {
          continue;
        }
        seen.set(doc.id, {
          id: doc.id,
          ref: doc.ref ?? col.doc(doc.id),
          data,
        });
      }
    }

    return Array.from(seen.values());
  }

  /**
   * Read-only lookup for UI upgrade pricing preview and active reservation state.
   */
  public async getUpgradeEligibility(params: {
    uid?: string;
    buyerEmail?: string;
    sg26?: string;
    erfNumber?: string;
    suburb?: string;
  }): Promise<UpgradeEligibilityResult> {
    const defaultResult: UpgradeEligibilityResult = {
      eligible: false,
      amountZar: 450,
      priorPaidAmountZar: 0,
      upgradeFromOrderId: null,
      activeReservation: null,
    };

    if (!this.db) return defaultResult;

    try {
      const candidates = await this.findPaidTier1Candidates(params);
      const nowMs = this.now();

      // Check for an active reservation on an unconsumed Tier 1 order first
      for (const candidate of candidates) {
        const d = candidate.data;
        if (d.upgradedToOrderId) continue;
        const expiresIso = typeof d.reservationExpiresAt === 'string' ? d.reservationExpiresAt : '';
        const expiresMs = expiresIso ? Date.parse(expiresIso) : NaN;
        if (d.reservedByReference && Number.isFinite(expiresMs) && expiresMs > nowMs) {
          const priorPaid = Number(d.amountZar) > 0 ? Number(d.amountZar) : 199;
          const { amountZar } = this.calculatePriceZar('TIER_2_FEASIBILITY', priorPaid);
          return {
            eligible: true,
            amountZar,
            priorPaidAmountZar: priorPaid,
            upgradeFromOrderId: candidate.id,
            activeReservation: {
              reference: String(d.reservedByReference),
              checkoutUrl: typeof d.reservedCheckoutUrl === 'string' ? d.reservedCheckoutUrl : null,
              sessionId: typeof d.reservedSessionId === 'string' ? d.reservedSessionId : null,
              expiresAt: expiresIso,
            },
          };
        }
      }

      // Otherwise find any unconsumed Tier 1 order with no active lease
      for (const candidate of candidates) {
        const d = candidate.data;
        if (d.upgradedToOrderId) continue;
        const priorPaid = Number(d.amountZar) > 0 ? Number(d.amountZar) : 199;
        const { amountZar } = this.calculatePriceZar('TIER_2_FEASIBILITY', priorPaid);
        return {
          eligible: true,
          amountZar,
          priorPaidAmountZar: priorPaid,
          upgradeFromOrderId: candidate.id,
          activeReservation: null,
        };
      }
    } catch (err) {
      console.warn('[PaymentGatewayService] getUpgradeEligibility query error:', err);
    }

    return defaultResult;
  }

  /**
   * Transactionally locate an eligible PAID TIER_1_FACTUAL order and acquire a
   * 30-minute reservation lease before initiating a Tier 2 upgrade checkout session.
   */
  private async reserveUpgradeCredit(params: {
    reference: string;
    uid?: string;
    buyerEmail: string;
    sg26?: string;
  }): Promise<ReserveUpgradeCreditResult> {
    if (!this.db || !params.sg26) {
      return { status: 'none' };
    }
    const col = this.db.collection('commercial_transactions');
    if (typeof col.where !== 'function') {
      return { status: 'none' };
    }

    return this.db.runTransaction(async (transaction: FirestoreTransactionLike): Promise<ReserveUpgradeCreditResult> => {
      const candidates = await this.findPaidTier1Candidates(
        {
          uid: params.uid,
          buyerEmail: params.buyerEmail,
          sg26: params.sg26,
        },
        transaction
      );

      const nowMs = this.now();
      let eligibleCandidate: Tier1CandidateDoc | null = null;

      for (const candidate of candidates) {
        const d = candidate.data;
        if (d.upgradedToOrderId) continue;

        const expiresIso = typeof d.reservationExpiresAt === 'string' ? d.reservationExpiresAt : '';
        const expiresMs = expiresIso ? Date.parse(expiresIso) : NaN;
        const hasActiveLease = Boolean(
          d.reservedByReference && Number.isFinite(expiresMs) && expiresMs > nowMs
        );

        if (hasActiveLease) {
          const priorPaid = Number(d.amountZar) > 0 ? Number(d.amountZar) : 199;
          if (typeof d.reservedCheckoutUrl === 'string' && d.reservedCheckoutUrl.trim()) {
            return {
              status: 'reused',
              tier1OrderId: candidate.id,
              priorPaidAmountZar: priorPaid,
              reference: String(d.reservedByReference),
              checkoutUrl: d.reservedCheckoutUrl,
              sessionId:
                typeof d.reservedSessionId === 'string' && d.reservedSessionId.trim()
                  ? d.reservedSessionId
                  : `pf_${String(d.reservedByReference)}`,
              reservationExpiresAt: expiresIso,
            };
          }
          throw new UpgradeReservationActiveError({
            reference: String(d.reservedByReference),
            checkoutUrl: null,
            reservationExpiresAt: expiresIso,
          });
        }

        if (!eligibleCandidate) {
          eligibleCandidate = candidate;
        }
      }

      if (!eligibleCandidate) {
        return { status: 'none' };
      }

      const reservationExpiresAt = new Date(nowMs + UPGRADE_RESERVATION_TTL_MS).toISOString();
      await patchDocInTransaction(transaction, eligibleCandidate.ref, eligibleCandidate.data, {
        reservedByReference: params.reference,
        reservedCheckoutUrl: null,
        reservedSessionId: null,
        reservationExpiresAt,
      });

      const priorPaidAmountZar =
        Number(eligibleCandidate.data.amountZar) > 0 ? Number(eligibleCandidate.data.amountZar) : 199;

      return {
        status: 'reserved',
        tier1OrderId: eligibleCandidate.id,
        tier1DocRef: eligibleCandidate.ref,
        priorPaidAmountZar,
        reservationExpiresAt,
      };
    });
  }

  /**
   * Release a reservation lease (used on provider failure compensation or user checkout cancel).
   */
  public async releaseUpgradeReservation(params: {
    reference: string;
    uid?: string;
    buyerEmail?: string;
  }): Promise<{ released: boolean; orderId?: string }> {
    const cleanRef = typeof params.reference === 'string' ? params.reference.trim() : '';
    if (!cleanRef || !this.db) return { released: false };
    const col = this.db.collection('commercial_transactions');
    if (typeof col.where !== 'function') return { released: false };

    return this.db.runTransaction(async (transaction: FirestoreTransactionLike) => {
      const normalizedRef = cleanRef.startsWith('pf_ord_') ? cleanRef.slice(3) : cleanRef;
      const byRefSnap = (await transaction.get(
        col.where!('reservedByReference', '==', normalizedRef)
      )) as FirestoreQuerySnapshotLike | null;
      let matchedDoc: Tier1CandidateDoc | null = null;
      if (byRefSnap && !byRefSnap.empty) {
        const doc = byRefSnap.docs[0];
        const data = doc.data();
        if (data) {
          matchedDoc = { id: doc.id, ref: doc.ref ?? col.doc(doc.id), data };
        }
      } else {
        const bySessionSnap = (await transaction.get(
          col.where!('reservedSessionId', '==', cleanRef)
        )) as FirestoreQuerySnapshotLike | null;
        if (bySessionSnap && !bySessionSnap.empty) {
          const doc = bySessionSnap.docs[0];
          const data = doc.data();
          if (data) {
            matchedDoc = { id: doc.id, ref: doc.ref ?? col.doc(doc.id), data };
          }
        }
      }

      if (!matchedDoc || matchedDoc.data.upgradedToOrderId) {
        return { released: false };
      }

      if (params.uid || params.buyerEmail) {
        if (!this.matchesBuyerIdentity(matchedDoc.data, { uid: params.uid, buyerEmail: params.buyerEmail })) {
          return { released: false };
        }
      }

      await patchDocInTransaction(transaction, matchedDoc.ref, matchedDoc.data, {
        reservedByReference: null,
        reservedCheckoutUrl: null,
        reservedSessionId: null,
        reservationExpiresAt: null,
      });

      return { released: true, orderId: matchedDoc.id };
    });
  }

  /**
   * Create an unauthenticated or authenticated commercial checkout session.
   * Server computes all upgrade pricing strictly from a leased Tier 1 order and
   * ignores any client-supplied priorPaidAmountZar or upgradeFromOrderId.
   */
  async createCheckoutSession(params: CreateCheckoutParams): Promise<CheckoutSessionResult> {
    if (!this.provider) {
      throw new Error('PSP_NOT_CONFIGURED');
    }

    const reference = `ord_${crypto.randomBytes(16).toString('hex')}`;
    let lease: ReserveUpgradeCreditResult = { status: 'none' };

    if (params.profile === 'TIER_2_FEASIBILITY' && params.sg26) {
      lease = await this.reserveUpgradeCredit({
        reference,
        uid: params.uid,
        buyerEmail: params.buyerEmail,
        sg26: params.sg26,
      });

      if (lease.status === 'reused') {
        const { amountZar } = this.calculatePriceZar('TIER_2_FEASIBILITY', lease.priorPaidAmountZar);
        return {
          sessionId: lease.sessionId,
          checkoutUrl: lease.checkoutUrl,
          amountZar,
          currency: 'ZAR',
          profile: params.profile,
          isUpgrade: true,
          isMock: this.provider.name === 'mock',
          pspReference: lease.reference,
          upgradeFromOrderId: lease.tier1OrderId,
          reservationExpiresAt: lease.reservationExpiresAt,
          reusedExistingSession: true,
        };
      }
    }

    // Strictly ignore client-supplied priorPaidAmountZar / upgradeFromOrderId;
    // compute price solely from the server-verified leased Tier 1 order.
    const verifiedPriorPaidZar = lease.status === 'reserved' ? lease.priorPaidAmountZar : undefined;
    const { amountZar, isUpgrade } = this.calculatePriceZar(params.profile, verifiedPriorPaidZar);

    const itemName =
      params.profile === 'TIER_1_FACTUAL'
        ? `CapeWise Factual Snapshot (Erf ${params.erfNumber} ${params.suburb})`
        : `CapeWise Feasibility Dossier (Erf ${params.erfNumber} ${params.suburb})`;

    const cancelUrl =
      lease.status === 'reserved'
        ? appendQueryParam(params.cancelUrl, 'leaseRef', reference)
        : params.cancelUrl;

    let session: { sessionId: string; checkoutUrl: string };
    try {
      session = await this.provider.createSession({
        amountZar,
        reference,
        buyerEmail: params.buyerEmail,
        itemName,
        returnUrl: params.returnUrl,
        cancelUrl,
        notifyUrl: params.notifyUrl,
        customFields: {
          erfNumber: params.erfNumber,
          suburb: params.suburb,
          profile: params.profile,
          sg26: params.sg26,
        },
      });
    } catch (providerErr) {
      if (lease.status === 'reserved') {
        await this.releaseLeaseByDocRef(lease.tier1DocRef, reference).catch((releaseErr) => {
          console.warn('[PaymentGatewayService] Failed to release lease after provider error:', releaseErr);
        });
      }
      throw providerErr;
    }

    if (lease.status === 'reserved') {
      try {
        await this.db.runTransaction(async (transaction: FirestoreTransactionLike) => {
          const snap = (await transaction.get(lease.tier1DocRef)) as FirestoreDocSnapshotLike;
          if (!snap.exists) return;
          const data = snap.data();
          if (!data || data.reservedByReference !== reference || data.upgradedToOrderId) return;
          await patchDocInTransaction(transaction, lease.tier1DocRef, data, {
            reservedCheckoutUrl: session.checkoutUrl,
            reservedSessionId: session.sessionId,
          });
        });
      } catch (persistErr) {
        console.warn('[PaymentGatewayService] Failed to persist reservedCheckoutUrl:', persistErr);
      }
    }

    return {
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      amountZar,
      currency: 'ZAR',
      profile: params.profile,
      isUpgrade,
      isMock: this.provider.name === 'mock',
      pspReference: reference,
      upgradeFromOrderId: lease.status === 'reserved' ? lease.tier1OrderId : null,
      reservationExpiresAt: lease.status === 'reserved' ? lease.reservationExpiresAt : null,
      reusedExistingSession: false,
    };
  }

  private async releaseLeaseByDocRef(tier1DocRef: unknown, expectedReference: string): Promise<void> {
    await this.db.runTransaction(async (transaction: FirestoreTransactionLike) => {
      const snap = (await transaction.get(tier1DocRef)) as FirestoreDocSnapshotLike;
      if (!snap.exists) return;
      const data = snap.data();
      if (!data || data.reservedByReference !== expectedReference || data.upgradedToOrderId) return;
      await patchDocInTransaction(transaction, tier1DocRef, data, {
        reservedByReference: null,
        reservedCheckoutUrl: null,
        reservedSessionId: null,
        reservationExpiresAt: null,
      });
    });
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
   * Atomically process incoming PSP webhook with Firestore idempotency guarantee.
   * For Tier 2 upgrades, confirms the incoming reference matches the leased
   * reservedByReference on the Tier 1 order, verifies amountZar matches R251,
   * and atomically sets upgradedToOrderId while clearing lease fields.
   */
  async processWebhookPayment(payload: WebhookPayload): Promise<WebhookProcessResult> {
    if (payload.status !== 'COMPLETE') {
      return {
        success: false,
        alreadyProcessed: false,
        message: 'PAYMENT_NOT_COMPLETE',
      };
    }
    const col = this.db.collection('commercial_transactions');
    const txRef = col.doc(payload.pspReference);

    return this.db.runTransaction(async (transaction: FirestoreTransactionLike) => {
      const existingDoc = (await transaction.get(txRef)) as FirestoreDocSnapshotLike;
      if (existingDoc.exists) {
        const data = existingDoc.data();
        if (data && (data.status === 'PAID' || data.status === 'PROCESSING')) {
          return {
            success: true,
            alreadyProcessed: true,
            message: 'Transaction already processed',
            entitlementToken: typeof data.entitlementToken === 'string' ? data.entitlementToken : undefined,
            orderId:
              (typeof data.orderId === 'string' && data.orderId) ||
              (typeof data.pspReference === 'string' && data.pspReference) ||
              undefined,
            sealId: typeof data.sealId === 'string' ? data.sealId : undefined,
          };
        }
      }

      // Check for a leased Tier 1 order when settling a Tier 2 feasibility purchase
      let leasedTier1: Tier1CandidateDoc | null = null;
      if (payload.profile === 'TIER_2_FEASIBILITY' && typeof col.where === 'function') {
        const candidateRefs = Array.from(
          new Set(
            [payload.pspReference, payload.merchantReference]
              .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
              .map((v) => v.trim())
          )
        );

        for (const refVal of candidateRefs) {
          const snap = (await transaction.get(
            col.where!('reservedByReference', '==', refVal)
          )) as FirestoreQuerySnapshotLike | null;
          if (snap && !snap.empty) {
            const doc = snap.docs[0];
            const data = doc.data();
            if (data) {
              leasedTier1 = { id: doc.id, ref: doc.ref ?? col.doc(doc.id), data };
              break;
            }
          }
        }

        if (!leasedTier1 && payload.sessionId) {
          const snap = (await transaction.get(
            col.where!('reservedSessionId', '==', payload.sessionId)
          )) as FirestoreQuerySnapshotLike | null;
          if (snap && !snap.empty) {
            const doc = snap.docs[0];
            const data = doc.data();
            if (data) {
              leasedTier1 = { id: doc.id, ref: doc.ref ?? col.doc(doc.id), data };
            }
          }
        }

        if (leasedTier1) {
          const tier1Data = leasedTier1.data;
          if (tier1Data.status !== 'PAID' || tier1Data.profile !== 'TIER_1_FACTUAL') {
            return {
              success: false,
              alreadyProcessed: false,
              message: 'UPGRADE_RESERVATION_MISMATCH',
            };
          }
          if (tier1Data.upgradedToOrderId) {
            return {
              success: false,
              alreadyProcessed: false,
              message: 'UPGRADE_CREDIT_ALREADY_CONSUMED',
            };
          }
          const matchesRef =
            candidateRefs.includes(String(tier1Data.reservedByReference || '')) ||
            (Boolean(payload.sessionId) && tier1Data.reservedSessionId === payload.sessionId);
          if (!matchesRef) {
            return {
              success: false,
              alreadyProcessed: false,
              message: 'UPGRADE_RESERVATION_MISMATCH',
            };
          }

          const priorPaid = Number(tier1Data.amountZar) > 0 ? Number(tier1Data.amountZar) : 199;
          const { amountZar: expectedUpgradeAmount } = this.calculatePriceZar(
            'TIER_2_FEASIBILITY',
            priorPaid
          );
          if (Math.abs(Number(payload.amountZar) - expectedUpgradeAmount) > 0.01) {
            return {
              success: false,
              alreadyProcessed: false,
              message: 'UPGRADE_AMOUNT_MISMATCH',
            };
          }
        } else if (Number(payload.amountZar) < 450) {
          // Discounted Tier 2 webhook without a matching leased Tier 1 order must fail closed
          return {
            success: false,
            alreadyProcessed: false,
            message: 'UPGRADE_RESERVATION_MISMATCH',
          };
        }
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const dummySealId = payload.sealId || crypto.createHash('sha256').update(payload.pspReference).digest('hex');
      const normalizedBuyerEmail = normalizeEmail(payload.buyerEmail);
      const entitlementToken = this.issueEntitlementToken({
        sealId: dummySealId,
        buyerEmail: normalizedBuyerEmail,
        uid: payload.uid,
        sg26: payload.sg26,
        profile: payload.profile,
        durationHours: 24,
      });

      const orderData = {
        pspReference: payload.pspReference,
        sessionId: payload.sessionId,
        amountZar: payload.amountZar,
        buyerEmail: normalizedBuyerEmail,
        uid: payload.uid || null,
        sg26: payload.sg26 || null,
        erfNumber: payload.erfNumber,
        suburb: payload.suburb,
        profile: payload.profile,
        status: 'PAID',
        entitlementToken,
        sealId: dummySealId,
        paidAt: nowIso,
        expiresAt: new Date(nowMs + 24 * 3600 * 1000).toISOString(),
        upgradedToOrderId: null,
        upgradedFromOrderId: leasedTier1 ? leasedTier1.id : null,
        reservedByReference: null,
        reservedCheckoutUrl: null,
        reservedSessionId: null,
        reservationExpiresAt: null,
      };

      if (leasedTier1) {
        await patchDocInTransaction(transaction, leasedTier1.ref, leasedTier1.data, {
          upgradedToOrderId: payload.pspReference,
          upgradedAt: nowIso,
          reservedByReference: null,
          reservedCheckoutUrl: null,
          reservedSessionId: null,
          reservationExpiresAt: null,
        });
      }

      await transaction.set(txRef, orderData);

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
