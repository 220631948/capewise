/**
 * ============================================================
 * FILE: src/server/commercial/paymentWebhookPipeline.ts
 * PURPOSE:
 *   Shared payment webhook preflight, raw-body capture, payload normalization,
 *   and bounded Firestore timeout handling for both POST /api/billing/webhook
 *   and POST /api/commercial/webhook/payment.
 *
 * RESPONSIBILITIES:
 *   - Capture exact raw request bytes via express.json verify hook for webhook paths
 *   - Enforce a single real-provider guard (rejecting missing provider or MockPaymentProvider with 503 PSP_NOT_CONFIGURED)
 *   - Verify cryptographic PSP signatures (raw bytes for Stripe, parsed fields for PayFast)
 *   - Normalize both PayFast flat form/JSON fields and Stripe event objects into one typed union
 *   - Bound Firestore webhook reads/transactions with a configurable timeout mapping FIRESTORE_TIMEOUT to HTTP 503
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side webhook security & normalization boundary imported by server.ts
 *   for both billing and commercial payment webhook endpoints.
 *
 * KEY ELEMENTS:
 *   - captureWebhookRawBody
 *   - preflightPaymentWebhook
 *   - normalizePaymentWebhookPayload
 *   - withWebhookFirestoreTimeout, resolveWebhookFirestoreTimeoutMs, isFirestoreTimeoutError
 *   - sendWebhookErrorResponse
 *
 * DEPENDENCIES:
 *   - express (Request, Response types)
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/services/billing/planCatalog.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Incoming HTTP webhook -> captureWebhookRawBody -> preflightPaymentWebhook ->
 *   NormalizedWebhookPayload -> route fulfillment wrapped in withWebhookFirestoreTimeout
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added credit_pack webhook normalization and subscription billingCycle
 *     propagation after merging master (#2061).
 *   - 2026-12-30: Extracted shared webhook preflight, Stripe raw-body verification,
 *     Stripe/PayFast normalization, and 503 FIRESTORE_TIMEOUT handling for parity
 *     across /api/billing/webhook and /api/commercial/webhook/payment.
 * ============================================================
 */

import type express from 'express';
import type http from 'node:http';
import {
  MockPaymentProvider,
  type DossierProfile,
  type IPaymentProvider,
  type PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import { isPlanTier, type BillingCycle } from '../../services/billing/types.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const WEBHOOK_RAW_BODY_PATHS = new Set<string>([
  '/api/billing/webhook',
  '/api/commercial/webhook/payment',
]);

export const DEFAULT_WEBHOOK_FIRESTORE_TIMEOUT_MS = 10_000;
export const FIRESTORE_TIMEOUT_ERROR = 'FIRESTORE_TIMEOUT';

export type WebhookRouteKind = 'billing' | 'commercial';
export type NormalizedWebhookStatus = 'COMPLETE' | 'CANCELLED' | 'FAILED';

export interface WebhookRequestWithRawBody extends express.Request {
  rawBody?: Buffer;
}

export interface NormalizedCreditPackWebhookPayload {
  kind: 'credit_pack';
  providerName: string;
  tenantId: string;
  packId: string;
  gatewayPaymentId: string;
  status: NormalizedWebhookStatus;
}

export interface NormalizedSubscriptionWebhookPayload {
  kind: 'subscription';
  providerName: string;
  tenantId: string;
  planId: string;
  billingCycle: BillingCycle;
  gatewayPaymentId: string;
  status: NormalizedWebhookStatus;
  amountZar: number;
  subscriptionToken: string | null;
}

export interface NormalizedParcelWebhookPayload {
  kind: 'parcel';
  providerName: string;
  pspReference: string;
  sessionId: string;
  status: NormalizedWebhookStatus;
  amountZar: number;
  rawBuyerEmail: string;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  uid?: string;
  sg26?: string;
  metadata?: Record<string, unknown>;
}

export type NormalizedWebhookPayload =
  | NormalizedCreditPackWebhookPayload
  | NormalizedSubscriptionWebhookPayload
  | NormalizedParcelWebhookPayload;

export interface WebhookPreflightSuccess {
  ok: true;
  provider: IPaymentProvider;
  normalized: NormalizedWebhookPayload;
  rawPayload: Record<string, unknown>;
}

export interface WebhookPreflightFailure {
  ok: false;
  status: number;
  body: { error: string; code?: string };
}

export type WebhookPreflightResult = WebhookPreflightSuccess | WebhookPreflightFailure;

export function isWebhookPreflightFailure(
  result: WebhookPreflightResult
): result is WebhookPreflightFailure {
  return !result.ok;
}

/**
 * express.json({ verify }) callback that preserves the exact raw request bytes
 * on `req.rawBody` for payment webhook routes so Stripe HMAC verification never
 * depends on JSON.stringify re-serialization.
 */
export function captureWebhookRawBody(
  req: http.IncomingMessage,
  _res: http.ServerResponse,
  buf: Buffer
): void {
  const expressReq = req as WebhookRequestWithRawBody;
  const rawUrl = expressReq.originalUrl || req.url || '';
  const pathname = rawUrl.split('?')[0];
  if (WEBHOOK_RAW_BODY_PATHS.has(pathname)) {
    expressReq.rawBody = Buffer.from(buf);
  }
}

/**
 * Resolve the Firestore timeout budget (in ms) for webhook operations.
 * Supports test-only override via WEBHOOK_FIRESTORE_TIMEOUT_MS (clamped to 10ms..60000ms).
 */
export function resolveWebhookFirestoreTimeoutMs(
  env: Record<string, string | undefined> = process.env
): number {
  const raw = env.WEBHOOK_FIRESTORE_TIMEOUT_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 60_000) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_WEBHOOK_FIRESTORE_TIMEOUT_MS;
}

/**
 * Race a Firestore read/transaction against a bounded timeout so unreachable
 * Firestore backends never hang a webhook handler indefinitely.
 */
export async function withWebhookFirestoreTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number = resolveWebhookFirestoreTimeoutMs()
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(FIRESTORE_TIMEOUT_ERROR));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function isFirestoreTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.message === FIRESTORE_TIMEOUT_ERROR;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Unified error response mapper for both webhook routes.
 * Always maps FIRESTORE_TIMEOUT to HTTP 503 so PSPs can safely retry.
 */
export function sendWebhookErrorResponse(
  res: express.Response,
  err: unknown,
  options: {
    routeKind: WebhookRouteKind;
    fallbackHandler?: (res: express.Response, err: Error & { status?: number; code?: string }) => void;
  }
): express.Response | void {
  if (isFirestoreTimeoutError(err)) {
    return res.status(503).json({
      error: 'Payment ledger temporarily unavailable',
      code: FIRESTORE_TIMEOUT_ERROR,
    });
  }
  if (options.fallbackHandler) {
    let normalizedErr: Error & { status?: number; code?: string };
    if (err instanceof Error) {
      normalizedErr = err as Error & { status?: number; code?: string };
    } else if (isRecord(err)) {
      const msg = typeof err.message === 'string' ? err.message : String(err);
      normalizedErr = Object.assign(new Error(msg), {
        status: typeof err.status === 'number' ? err.status : undefined,
        code: typeof err.code === 'string' ? err.code : undefined,
      });
    } else {
      normalizedErr = new Error(String(err));
    }
    return options.fallbackHandler(res, normalizedErr);
  }
  return sendSafeError(res, err, { message: 'Failed to process webhook' });
}

function isStripeEventPayload(payload: Record<string, unknown>, providerName?: string): boolean {
  const hasDataObject = isRecord(payload.data) && isRecord(payload.data.object);
  if (providerName === 'stripe') {
    return hasDataObject;
  }
  return typeof payload.id === 'string' && payload.id.startsWith('evt_') && hasDataObject;
}

function normalizeStripeStatus(eventType: string, obj: Record<string, unknown>): NormalizedWebhookStatus {
  const normalizedType = eventType.toLowerCase();
  if (
    normalizedType === 'customer.subscription.deleted' ||
    normalizedType === 'checkout.session.expired'
  ) {
    return 'CANCELLED';
  }
  if (
    normalizedType === 'invoice.payment_failed' ||
    normalizedType === 'payment_intent.payment_failed' ||
    normalizedType === 'checkout.session.async_payment_failed'
  ) {
    return 'FAILED';
  }

  const objStatus = String(obj.status || '').trim().toLowerCase();
  const paymentStatus = String(obj.payment_status || '').trim().toLowerCase();
  if (objStatus === 'canceled' || objStatus === 'cancelled' || objStatus === 'expired') {
    return 'CANCELLED';
  }
  if (paymentStatus === 'unpaid' && normalizedType !== 'checkout.session.completed') {
    return 'FAILED';
  }
  if (
    normalizedType === 'checkout.session.completed' ||
    normalizedType === 'checkout.session.async_payment_succeeded' ||
    normalizedType === 'payment_intent.succeeded' ||
    normalizedType === 'invoice.paid' ||
    normalizedType === 'invoice.payment_succeeded' ||
    paymentStatus === 'paid' ||
    objStatus === 'complete' ||
    objStatus === 'succeeded' ||
    !normalizedType
  ) {
    return 'COMPLETE';
  }
  return 'FAILED';
}

function normalizeStripeAmountZar(
  obj: Record<string, unknown>,
  metadata: Record<string, unknown>,
  defaultAmountZar: number
): number {
  const minorUnits =
    typeof obj.amount_total === 'number'
      ? obj.amount_total
      : typeof obj.amount_paid === 'number'
        ? obj.amount_paid
        : typeof obj.amount_received === 'number'
          ? obj.amount_received
          : typeof obj.amount === 'number'
            ? obj.amount
            : undefined;
  if (minorUnits !== undefined && Number.isFinite(minorUnits)) {
    return Math.round(minorUnits) / 100;
  }
  if (metadata.amountZar !== undefined && Number.isFinite(Number(metadata.amountZar))) {
    return Number(metadata.amountZar);
  }
  return defaultAmountZar;
}

function normalizeDossierProfile(raw: unknown): DossierProfile {
  return String(raw || '').trim() === 'TIER_2_FEASIBILITY'
    ? 'TIER_2_FEASIBILITY'
    : 'TIER_1_FACTUAL';
}

/**
 * Normalize either a Stripe event object or PayFast flat ITN/JSON payload into a
 * single typed webhook payload structure.
 */
export function normalizePaymentWebhookPayload(
  payload: Record<string, unknown>,
  options: {
    routeKind: WebhookRouteKind;
    providerName: string;
  }
): NormalizedWebhookPayload {
  const { routeKind, providerName } = options;

  if (isStripeEventPayload(payload, providerName)) {
    const eventType = String(payload.type || '').trim();
    const obj: Record<string, unknown> =
      isRecord(payload.data) && isRecord(payload.data.object) ? payload.data.object : {};
    const metadata: Record<string, unknown> = isRecord(obj.metadata) ? obj.metadata : {};
    const status = normalizeStripeStatus(eventType, obj);

    const isCreditPack =
      routeKind === 'billing' &&
      (String(metadata.type || metadata.kind || '').toLowerCase() === 'credit_pack' ||
        Boolean(metadata.packId || metadata.pack_id));

    if (isCreditPack) {
      const tenantId = String(metadata.tenantId || metadata.tenant_id || '').trim();
      const packId = String(metadata.packId || metadata.pack_id || '').trim();
      const gatewayPaymentId = String(
        obj.payment_intent || payload.id || obj.id || metadata.reference || ''
      ).trim();

      return {
        kind: 'credit_pack',
        providerName,
        tenantId,
        packId,
        gatewayPaymentId,
        status,
      };
    }

    const isSubscription =
      routeKind === 'billing' &&
      (eventType.startsWith('customer.subscription.') ||
        eventType.startsWith('invoice.') ||
        String(obj.mode || '').toLowerCase() === 'subscription' ||
        String(metadata.type || metadata.kind || '').toLowerCase() === 'subscription' ||
        (typeof (metadata.tenantId || metadata.tenant_id) === 'string' &&
          isPlanTier(metadata.planId || metadata.plan_id)));

    if (isSubscription) {
      const tenantId = String(metadata.tenantId || metadata.tenant_id || '').trim();
      const planId = String(metadata.planId || metadata.plan_id || '').trim();
      const billingCycle: BillingCycle =
        String(metadata.billingCycle || metadata.billing_cycle || '').toLowerCase() === 'annual'
          ? 'annual'
          : 'monthly';
      const gatewayPaymentId = String(
        obj.payment_intent || payload.id || obj.id || metadata.reference || ''
      ).trim();
      const subscriptionToken =
        typeof obj.subscription === 'string' && obj.subscription.trim()
          ? obj.subscription.trim()
          : obj.object === 'subscription' && typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim()
            : null;

      return {
        kind: 'subscription',
        providerName,
        tenantId,
        planId,
        billingCycle,
        gatewayPaymentId,
        status,
        amountZar: normalizeStripeAmountZar(obj, metadata, 0),
        subscriptionToken,
      };
    }

    const pspReference = String(
      obj.payment_intent || payload.id || obj.id || metadata.reference || `stripe_${Date.now()}`
    ).trim();
    const sessionId = String(obj.id || metadata.reference || pspReference).trim();
    const customerDetails = isRecord(obj.customer_details) ? obj.customer_details : undefined;
    const rawBuyerEmail = String(
      customerDetails?.email ||
        obj.customer_email ||
        obj.receipt_email ||
        metadata.buyer_email ||
        metadata.buyerEmail ||
        ''
    ).trim();
    const buyerEmail = rawBuyerEmail || (routeKind === 'billing' ? 'buyer@example.com' : '');
    const erfNumber = String(
      metadata.erfNumber || metadata.erf_number || metadata.sg26 || (routeKind === 'billing' ? 'Parcel' : '')
    ).trim();
    const suburb = String(metadata.suburb || 'Cape Town').trim();
    const profile = normalizeDossierProfile(metadata.profile);
    const sg26Raw = metadata.sg26 ? String(metadata.sg26).trim() : '';
    const uidRaw = metadata.uid || metadata.anonymous_uid ? String(metadata.uid || metadata.anonymous_uid).trim() : '';

    return {
      kind: 'parcel',
      providerName,
      pspReference,
      sessionId,
      status,
      amountZar: normalizeStripeAmountZar(obj, metadata, routeKind === 'billing' ? 199 : 0),
      rawBuyerEmail,
      buyerEmail,
      erfNumber,
      suburb,
      profile,
      uid: uidRaw || undefined,
      sg26: sg26Raw || undefined,
      metadata,
    };
  }

  // PayFast flat form/JSON payload normalization
  const isCreditPackWebhook =
    routeKind === 'billing' && payload.custom_str3 === 'credit_pack';

  if (isCreditPackWebhook) {
    const tenantId = String(payload.custom_str1 || payload.tenantId || '').trim();
    const packId = String(payload.custom_str2 || payload.packId || '').trim();
    const gatewayPaymentId = String(
      payload.pf_payment_id || payload.m_payment_id || payload.pspReference || ''
    ).trim();
    const rawStatus = String(payload.payment_status || payload.status || 'FAILED').trim().toUpperCase();
    const status: NormalizedWebhookStatus =
      rawStatus === 'COMPLETE' ? 'COMPLETE' : rawStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

    return {
      kind: 'credit_pack',
      providerName,
      tenantId,
      packId,
      gatewayPaymentId,
      status,
    };
  }

  const isSubscriptionWebhook =
    routeKind === 'billing' &&
    (payload.custom_str3 === 'subscription' ||
      String(payload.subscription_type || '') === '1' ||
      (typeof payload.custom_str1 === 'string' && isPlanTier(payload.custom_str2)));

  if (isSubscriptionWebhook) {
    const tenantId = String(payload.custom_str1 || payload.tenantId || '').trim();
    const planId = String(payload.custom_str2 || payload.planId || '').trim();
    const billingCycle: BillingCycle =
      payload.custom_str4 === 'annual' ||
      payload.billingCycle === 'annual' ||
      String(payload.frequency || '') === '6'
        ? 'annual'
        : 'monthly';
    const gatewayPaymentId = String(
      payload.pf_payment_id || payload.m_payment_id || payload.pspReference || ''
    ).trim();
    const rawStatus = String(payload.payment_status || payload.status || 'FAILED').trim().toUpperCase();
    const status: NormalizedWebhookStatus =
      rawStatus === 'COMPLETE' ? 'COMPLETE' : rawStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

    return {
      kind: 'subscription',
      providerName,
      tenantId,
      planId,
      billingCycle,
      gatewayPaymentId,
      status,
      amountZar: Number(payload.amount_gross || payload.amountZar || 0),
      subscriptionToken: typeof payload.token === 'string' ? payload.token : null,
    };
  }

  const rawStatus = String(payload.payment_status || payload.status || 'FAILED').trim().toUpperCase();
  const status: NormalizedWebhookStatus =
    rawStatus === 'COMPLETE' ? 'COMPLETE' : rawStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

  // Unified single-parcel PayFast normalization (custom_str1..custom_str5 = erfNumber, suburb, profile, sg26, uid)
  const pspReference = String(
    payload.pf_payment_id || payload.pspReference || payload.m_payment_id || ''
  ).trim();
  const rawMPaymentId = String(payload.m_payment_id || '').trim();
  const derivedSessionId = rawMPaymentId
    ? rawMPaymentId.startsWith('pf_')
      ? rawMPaymentId
      : `pf_${rawMPaymentId}`
    : '';
  const sessionId = String(payload.sessionId || derivedSessionId || pspReference).trim();
  const amountZar = Number(payload.amount_gross ?? payload.amountZar ?? (routeKind === 'billing' ? 199 : 0));
  const rawBuyerEmail = String(payload.email_address || payload.buyerEmail || '').trim();
  const buyerEmail = rawBuyerEmail || (routeKind === 'billing' ? 'buyer@example.com' : '');
  const erfNumber = String(payload.custom_str1 || payload.erfNumber || '').trim();
  const suburb = String(payload.custom_str2 || payload.suburb || 'Cape Town').trim() || 'Cape Town';
  const profile = normalizeDossierProfile(payload.custom_str3 || payload.profile);
  const sg26 =
    payload.custom_str4 || payload.sg26
      ? String(payload.custom_str4 || payload.sg26).trim()
      : undefined;
  const uid =
    payload.custom_str5 || payload.uid
      ? String(payload.custom_str5 || payload.uid).trim()
      : undefined;

  return {
    kind: 'parcel',
    providerName,
    pspReference,
    sessionId,
    status,
    amountZar,
    rawBuyerEmail,
    buyerEmail,
    erfNumber,
    suburb,
    profile,
    uid,
    sg26,
    metadata: isRecord(payload.metadata) ? payload.metadata : undefined,
  };
}

/**
 * Shared webhook preflight executed by both POST /api/billing/webhook and
 * POST /api/commercial/webhook/payment:
 *   1. Enforces a real, non-mock PSP (503 PSP_NOT_CONFIGURED otherwise).
 *   2. Rejects empty or non-object webhook bodies (400).
 *   3. Verifies cryptographic signature using raw request bytes for Stripe
 *      or parsed fields for PayFast.
 *   4. Normalizes PayFast and Stripe payloads into one typed union.
 */
export async function preflightPaymentWebhook(params: {
  req: WebhookRequestWithRawBody;
  paymentService: PaymentGatewayService | null;
  routeKind: WebhookRouteKind;
  invalidSignatureStatus?: 400 | 401;
}): Promise<WebhookPreflightResult> {
  const { req, paymentService, routeKind } = params;
  const invalidSignatureStatus =
    params.invalidSignatureStatus ?? (routeKind === 'commercial' ? 401 : 400);

  if (!paymentService) {
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Payment gateway not configured',
        code: 'PSP_NOT_CONFIGURED',
      },
    };
  }

  // MockPaymentProvider.verifyWebhook accepts any payload, so webhooks are
  // only verifiable against a real PSP. Without one, both routes fail closed.
  const provider = paymentService.getProvider();
  if (!provider || provider instanceof MockPaymentProvider) {
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Payment gateway not configured',
        code: 'PSP_NOT_CONFIGURED',
      },
    };
  }

  const payload = req.body;
  if (!isRecord(payload) || Object.keys(payload).length === 0) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'Missing webhook payload',
        code: 'MISSING_WEBHOOK_PAYLOAD',
      },
    };
  }

  const isValid = await paymentService.verifyWebhookSignature(
    req.headers as Record<string, unknown>,
    payload,
    req.rawBody
  );
  if (!isValid) {
    return {
      ok: false,
      status: invalidSignatureStatus,
      body:
        routeKind === 'commercial'
          ? { error: 'Invalid webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' }
          : { error: 'Invalid payment signature' },
    };
  }

  const normalized = normalizePaymentWebhookPayload(payload, {
    routeKind,
    providerName: provider.name || 'payfast',
  });

  return {
    ok: true,
    provider,
    normalized,
    rawPayload: payload,
  };
}
