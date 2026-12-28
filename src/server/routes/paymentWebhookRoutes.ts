/**
 * ============================================================
 * FILE: src/server/routes/paymentWebhookRoutes.ts
 * PURPOSE:
 *   Shared payment webhook pipeline and Express route registration for
 *   POST /api/billing/webhook and POST /api/commercial/webhook/payment.
 *
 * RESPONSIBILITIES:
 *   - Capture exact raw request body bytes on payment webhook paths before
 *     JSON/URL-encoded parsing so Stripe HMAC signatures verify raw bytes
 *   - Enforce identical pre-processing guards on both payment webhook routes:
 *     reject empty/malformed payloads (400), reject unconfigured or mock
 *     payment providers (503 PSP_NOT_CONFIGURED), and verify cryptographic
 *     signatures before running any database or fulfillment call
 *   - Normalize PayFast ITN flat fields and Stripe event payloads into one
 *     typed representation for subscription and dossier fulfillment handlers
 *   - Bound Firestore and fulfillment calls with a shared 10-second timeout
 *     helper that maps FIRESTORE_TIMEOUT to HTTP 503 PAYMENT_BACKEND_TIMEOUT
 *
 * ARCHITECTURE ROLE:
 *   Modular Express route factory mounted by server.ts and exercised directly
 *   by HTTP contract tests without live PSP credentials or Firestore emulators.
 *
 * KEY ELEMENTS:
 *   - capturePaymentWebhookRawBody
 *   - withFirestoreTimeout / isFirestoreTimeoutError
 *   - normalizePaymentWebhookPayload
 *   - createBillingWebhookHandler / createCommercialPaymentWebhookHandler
 *   - registerPaymentWebhookRoutes
 *
 * DEPENDENCIES:
 *   - express
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/services/billing/SubscriptionWebhookProcessor.ts
 *   - src/services/billing/TransactionLedger.ts
 *   - src/services/billing/planCatalog.ts
 *   - src/services/reports/ReportSealStore.ts
 *   - src/server/commercial/commercialArtifactService.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Signed PayFast ITN form body or Stripe raw-body JSON event
 *   Output: Verified, idempotent subscription/dossier fulfillment JSON or
 *           fail-closed 400/401/503 error response with no entitlementToken
 *
 * CHANGE NOTES:
 *   - Extracted from server.ts to eliminate guard and timeout drift between
 *     /api/billing/webhook and /api/commercial/webhook/payment.
 * ============================================================
 */

import type { Express, Request, RequestHandler, Response } from 'express';
import {
  MockPaymentProvider,
  StripePaymentProvider,
  type DossierProfile,
  type IPaymentProvider,
  type PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import { isPlanTier, type PlanTier } from '../../services/billing/types.ts';
import { SubscriptionWebhookProcessor } from '../../services/billing/SubscriptionWebhookProcessor.ts';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
  type FulfillSealedDossierParams,
  type FulfillSealedDossierResult,
} from '../commercial/commercialArtifactService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const BILLING_WEBHOOK_PATH = '/api/billing/webhook';
export const COMMERCIAL_PAYMENT_WEBHOOK_PATH = '/api/commercial/webhook/payment';
export const PAYMENT_WEBHOOK_PATHS = new Set<string>([
  BILLING_WEBHOOK_PATH,
  COMMERCIAL_PAYMENT_WEBHOOK_PATH,
]);

export const DEFAULT_WEBHOOK_DB_TIMEOUT_MS = 10_000;
export const FIRESTORE_TIMEOUT_MESSAGE = 'FIRESTORE_TIMEOUT';

export interface PaymentWebhookRequest extends Request {
  rawBody?: string | Buffer;
}

export interface WebhookFirestoreDocRef {
  get: () => Promise<{ exists: boolean; data: () => unknown }>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

export interface WebhookFirestoreCollection {
  doc: (id: string) => WebhookFirestoreDocRef;
  where?: (field: string, op: string, val: unknown) => {
    where?: (field: string, op: string, val: unknown) => unknown;
    limit?: (count: number) => { get: () => Promise<{ empty: boolean; docs: Array<{ id?: string; data: () => unknown }> }> };
    get: () => Promise<{ empty: boolean; docs: Array<{ id?: string; data: () => unknown }> }>;
  };
}

export interface WebhookFirestoreLike {
  collection: (name: string) => WebhookFirestoreCollection;
  runTransaction: <T>(updateFunction: (transaction: unknown) => Promise<T>) => Promise<T>;
}

export interface LiveCoctParcelLookupResult {
  status: string;
  parcel?: {
    erfNumber?: string;
    suburb?: string;
    sg26Code?: string;
    extentM2?: number | null;
    zoning?: string;
    address?: string;
    coordinates?: [number, number] | null;
  };
}

export interface PaymentWebhookRouteDeps {
  getDb: () => WebhookFirestoreLike | null;
  getPaymentGatewayService: (db: WebhookFirestoreLike | null) => PaymentGatewayService | null;
  getCommercialPaymentGateway?: () => PaymentGatewayService | null;
  getCommercialBlobStore: () => ArtifactBlobStore | null;
  lookupLiveCoctErf?: (
    erfNumber: string,
    suburb?: string
  ) => Promise<LiveCoctParcelLookupResult | null>;
  fulfillSealedDossier?: (
    params: FulfillSealedDossierParams,
    deps: { sealStore: ReportSealStore; blobStore: ArtifactBlobStore }
  ) => Promise<FulfillSealedDossierResult>;
  firestoreTimeoutMs?: number;
  onCommercialError?: (res: Response, err: Error & { status?: number; code?: string }) => void;
}

export type NormalizedPaymentStatus = 'COMPLETE' | 'CANCELLED' | 'FAILED';

export interface NormalizedPaymentWebhook {
  provider: string;
  isStripeEvent: boolean;
  isSubscription: boolean;
  status: NormalizedPaymentStatus;
  rawStatus: string;
  pspReference: string;
  gatewayPaymentId: string;
  sessionId: string;
  amountZar: number | null;
  buyerEmail: string;
  uid?: string;
  tenantId: string;
  planId?: PlanTier;
  subscriptionToken: string | null;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26?: string;
  billingSg26?: string;
  billingItemName: string;
  metadata?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizePathname(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  return rawUrl.split('?')[0] || '';
}

/**
 * Express body-parser `verify` callback that captures the exact raw UTF-8
 * payload bytes for payment webhook routes before JSON or URL-encoded parsing.
 */
export function capturePaymentWebhookRawBody(
  req: Request,
  _res: Response,
  buf: Buffer,
  encoding?: BufferEncoding
): void {
  const pathname = normalizePathname(req.originalUrl || req.url);
  if (!PAYMENT_WEBHOOK_PATHS.has(pathname)) {
    return;
  }
  (req as PaymentWebhookRequest).rawBody = buf.toString(encoding || 'utf8');
}

export function isFirestoreTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.message === FIRESTORE_TIMEOUT_MESSAGE;
}

/**
 * Race an async Firestore or fulfillment operation against a bounded timeout,
 * clearing the timer as soon as the operation settles to avoid dangling handles.
 */
export async function withFirestoreTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number = DEFAULT_WEBHOOK_DB_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(FIRESTORE_TIMEOUT_MESSAGE)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function getResolvedProvider(paymentService: PaymentGatewayService): IPaymentProvider | undefined {
  return (paymentService as unknown as { provider?: IPaymentProvider }).provider;
}

function resolveDossierProfile(value: unknown): DossierProfile {
  return String(value ?? 'TIER_1_FACTUAL').trim() === 'TIER_2_FEASIBILITY'
    ? 'TIER_2_FEASIBILITY'
    : 'TIER_1_FACTUAL';
}

function asNonEmptyString(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function normalizeStripeStatus(eventType: string, obj: Record<string, unknown>): {
  status: NormalizedPaymentStatus;
  rawStatus: string;
} {
  const objStatus = asNonEmptyString(obj.status).toLowerCase();
  const paymentStatus = asNonEmptyString(obj.payment_status).toLowerCase();
  const rawStatus = (eventType || paymentStatus || objStatus || 'UNKNOWN').toUpperCase();

  if (
    eventType === 'customer.subscription.deleted' ||
    objStatus === 'canceled' ||
    objStatus === 'cancelled'
  ) {
    return { status: 'CANCELLED', rawStatus };
  }

  if (
    eventType === 'checkout.session.expired' ||
    eventType === 'payment_intent.payment_failed' ||
    eventType === 'invoice.payment_failed' ||
    paymentStatus === 'unpaid' ||
    objStatus === 'failed'
  ) {
    return { status: 'FAILED', rawStatus };
  }

  if (
    eventType === 'checkout.session.completed' ||
    eventType === 'invoice.paid' ||
    eventType === 'invoice.payment_succeeded' ||
    eventType === 'payment_intent.succeeded' ||
    paymentStatus === 'paid' ||
    objStatus === 'complete' ||
    objStatus === 'succeeded' ||
    (!eventType && typeof obj.id === 'string' && obj.id.trim().length > 0)
  ) {
    return { status: 'COMPLETE', rawStatus };
  }

  return { status: 'FAILED', rawStatus };
}

/**
 * Normalize both PayFast ITN flat payloads and Stripe event objects into one
 * canonical representation for subscription and dossier webhook handlers.
 */
export function normalizePaymentWebhookPayload(
  payload: Record<string, unknown>,
  providerName: string
): NormalizedPaymentWebhook {
  const dataField = isPlainObject(payload.data) ? payload.data : null;
  const stripeObj = dataField && isPlainObject(dataField.object) ? dataField.object : null;
  const isStripeEvent = providerName === 'stripe' || stripeObj !== null;

  if (isStripeEvent && stripeObj) {
    const eventType = asNonEmptyString(payload.type);
    const meta = isPlainObject(stripeObj.metadata) ? stripeObj.metadata : {};
    const customerDetails = isPlainObject(stripeObj.customer_details)
      ? stripeObj.customer_details
      : null;

    const { status, rawStatus } = normalizeStripeStatus(eventType, stripeObj);

    const tenantId = asNonEmptyString(meta.tenantId || meta.tenant_id || meta.custom_str1);
    const rawPlanId = meta.planId || meta.plan_id || meta.custom_str2;
    const planId = typeof rawPlanId === 'string' ? (rawPlanId.trim() as PlanTier) : undefined;

    const isSubscription =
      asNonEmptyString(stripeObj.mode).toLowerCase() === 'subscription' ||
      eventType.startsWith('customer.subscription.') ||
      eventType.startsWith('invoice.') ||
      asNonEmptyString(meta.type).toLowerCase() === 'subscription' ||
      asNonEmptyString(meta.kind).toLowerCase() === 'subscription' ||
      asNonEmptyString(meta.custom_str3).toLowerCase() === 'subscription' ||
      (tenantId.length > 0 && isPlanTier(planId));

    const pspReference = asNonEmptyString(
      meta.reference || stripeObj.payment_intent || payload.id || stripeObj.id
    );
    const sessionId = asNonEmptyString(stripeObj.id || meta.sessionId || pspReference);

    let amountZar: number | null = null;
    if (typeof stripeObj.amount_total === 'number' && Number.isFinite(stripeObj.amount_total)) {
      amountZar = stripeObj.amount_total / 100;
    } else if (typeof stripeObj.amount_paid === 'number' && Number.isFinite(stripeObj.amount_paid)) {
      amountZar = stripeObj.amount_paid / 100;
    } else if (typeof stripeObj.amount === 'number' && Number.isFinite(stripeObj.amount)) {
      amountZar = stripeObj.amount / 100;
    } else if (meta.amountZar !== undefined && Number.isFinite(Number(meta.amountZar))) {
      amountZar = Number(meta.amountZar);
    }

    const buyerEmail = asNonEmptyString(
      customerDetails?.email ||
        stripeObj.customer_email ||
        meta.buyer_email ||
        meta.buyerEmail
    );
    const uid =
      asNonEmptyString(meta.uid || meta.anonymous_uid || meta.custom_str1) || undefined;
    const sg26 = asNonEmptyString(meta.sg26 || meta.custom_str4) || undefined;
    const erfNumber = asNonEmptyString(
      meta.erfNumber || meta.erf_number || meta.custom_str1
    );
    const suburb = asNonEmptyString(meta.suburb || meta.custom_str2) || 'Cape Town';
    const profile = resolveDossierProfile(meta.profile || meta.custom_str3);
    const subscriptionToken =
      typeof stripeObj.subscription === 'string' && stripeObj.subscription.trim()
        ? stripeObj.subscription.trim()
        : eventType.startsWith('customer.subscription.') &&
            typeof stripeObj.id === 'string' &&
            stripeObj.id.trim()
          ? stripeObj.id.trim()
          : null;

    return {
      provider: providerName || 'stripe',
      isStripeEvent: true,
      isSubscription,
      status,
      rawStatus,
      pspReference,
      gatewayPaymentId: pspReference,
      sessionId,
      amountZar,
      buyerEmail,
      uid,
      tenantId,
      planId,
      subscriptionToken,
      erfNumber,
      suburb,
      profile,
      sg26,
      billingSg26: sg26,
      billingItemName: erfNumber || asNonEmptyString(meta.item_name) || 'Parcel',
      metadata: meta,
    };
  }

  // PayFast ITN flat fields (or flat JSON webhook payloads)
  const rawStatus = asNonEmptyString(payload.payment_status || payload.status || 'FAILED').toUpperCase();
  const status: NormalizedPaymentStatus =
    rawStatus === 'COMPLETE' ? 'COMPLETE' : rawStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

  const isSubscription =
    payload.custom_str3 === 'subscription' ||
    String(payload.subscription_type || '') === '1' ||
    (typeof payload.custom_str1 === 'string' && isPlanTier(payload.custom_str2));

  const tenantId = asNonEmptyString(payload.custom_str1 || payload.tenantId);
  const rawPlanId = payload.custom_str2 || payload.planId;
  const planId = typeof rawPlanId === 'string' ? (rawPlanId.trim() as PlanTier) : undefined;

  const gatewayPaymentId = asNonEmptyString(
    payload.pf_payment_id || payload.m_payment_id || payload.pspReference
  );
  const billingPspReference = asNonEmptyString(
    payload.m_payment_id || payload.pspReference || payload.pf_payment_id
  );
  const sessionId = asNonEmptyString(
    payload.sessionId || (payload.m_payment_id ? `pf_${payload.m_payment_id}` : '')
  );

  const rawAmount = payload.amount_gross ?? payload.amountZar;
  const parsedAmount = rawAmount !== undefined && rawAmount !== '' ? Number(rawAmount) : null;
  const amountZar = parsedAmount !== null && Number.isFinite(parsedAmount) ? parsedAmount : null;

  const buyerEmail = asNonEmptyString(payload.email_address || payload.buyerEmail);
  const uid = asNonEmptyString(payload.uid) || undefined;
  const billingUid = asNonEmptyString(payload.custom_str1 || payload.uid) || undefined;
  const billingSg26 = asNonEmptyString(payload.custom_str2 || payload.sg26) || undefined;
  const commercialSg26 = asNonEmptyString(payload.custom_str4 || payload.sg26) || undefined;

  return {
    provider: providerName || 'payfast',
    isStripeEvent: false,
    isSubscription,
    status,
    rawStatus,
    pspReference: billingPspReference || gatewayPaymentId,
    gatewayPaymentId,
    sessionId,
    amountZar,
    buyerEmail,
    uid: uid ?? billingUid,
    tenantId,
    planId,
    subscriptionToken: typeof payload.token === 'string' ? payload.token : null,
    erfNumber: asNonEmptyString(payload.custom_str1 || payload.erfNumber),
    suburb: asNonEmptyString(payload.custom_str2 || payload.suburb) || 'Cape Town',
    profile: resolveDossierProfile(payload.custom_str3 || payload.profile),
    sg26: commercialSg26,
    billingSg26,
    billingItemName: asNonEmptyString(payload.item_name) || 'Parcel',
    metadata: payload.metadata,
  };
}

interface VerifiedWebhookContext {
  payload: Record<string, unknown>;
  paymentService: PaymentGatewayService;
  provider: IPaymentProvider;
  normalized: NormalizedPaymentWebhook;
}

/**
 * Shared pre-processing guard executed on both payment webhook routes before
 * any Firestore read/write or dossier fulfillment runs:
 *  1. Reject empty or malformed payloads with HTTP 400.
 *  2. Reject missing gateways and MockPaymentProvider with HTTP 503 PSP_NOT_CONFIGURED.
 *  3. Verify the cryptographic signature via the active provider using exact raw bytes
 *     for Stripe or parsed ITN fields for PayFast.
 */
async function verifyIncomingPaymentWebhook(
  req: PaymentWebhookRequest,
  res: Response,
  opts: {
    resolveGateway: () => PaymentGatewayService | null;
    invalidSignatureStatus: 400 | 401;
    invalidSignatureMessage: string;
  }
): Promise<VerifiedWebhookContext | null> {
  const payload = req.body;
  if (!isPlainObject(payload) || Object.keys(payload).length === 0) {
    res.status(400).json({
      error: 'Missing webhook payload',
      code: 'INVALID_WEBHOOK_PAYLOAD',
    });
    return null;
  }

  const paymentService = opts.resolveGateway();
  if (!paymentService) {
    res.status(503).json({
      error: 'Payment gateway not configured',
      code: 'PSP_NOT_CONFIGURED',
    });
    return null;
  }

  // MockPaymentProvider.verifyWebhook accepts any payload, so webhooks are only
  // verifiable against a real PSP. Fail closed whenever no real provider is active.
  const provider = getResolvedProvider(paymentService);
  if (!provider || provider instanceof MockPaymentProvider) {
    res.status(503).json({
      error: 'Payment gateway not configured',
      code: 'PSP_NOT_CONFIGURED',
    });
    return null;
  }

  const isStripeProvider =
    provider instanceof StripePaymentProvider || provider.name === 'stripe';

  let verificationInput: unknown = payload;
  if (isStripeProvider) {
    const rawBody = req.rawBody;
    if (typeof rawBody === 'string' && rawBody.length > 0) {
      verificationInput = rawBody;
    } else if (Buffer.isBuffer(rawBody) && rawBody.length > 0) {
      verificationInput = rawBody.toString('utf8');
    } else {
      // Never fall back to JSON.stringify(req.body) for HTTP Stripe webhooks.
      res.status(opts.invalidSignatureStatus).json({
        error: opts.invalidSignatureMessage,
        code: 'INVALID_WEBHOOK_SIGNATURE',
      });
      return null;
    }
  }

  const isValid = await paymentService.verifyWebhookSignature(
    req.headers as Record<string, unknown>,
    verificationInput
  );
  if (!isValid) {
    res.status(opts.invalidSignatureStatus).json({
      error: opts.invalidSignatureMessage,
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });
    return null;
  }

  const normalized = normalizePaymentWebhookPayload(payload, provider.name || 'payfast');
  return { payload, paymentService, provider, normalized };
}

function sendWebhookBackendTimeout(res: Response, err: unknown): void {
  sendSafeError(res, err, {
    status: 503,
    code: 'PAYMENT_BACKEND_TIMEOUT',
    message: 'Payment backend timed out; please retry',
  });
}

export function createBillingWebhookHandler(deps: PaymentWebhookRouteDeps): RequestHandler {
  const timeoutMs = deps.firestoreTimeoutMs ?? DEFAULT_WEBHOOK_DB_TIMEOUT_MS;

  return async (req: Request, res: Response) => {
    try {
      const db = deps.getDb();
      const verified = await verifyIncomingPaymentWebhook(req as PaymentWebhookRequest, res, {
        resolveGateway: () => deps.getPaymentGatewayService(db),
        invalidSignatureStatus: 400,
        invalidSignatureMessage: 'Invalid payment signature',
      });
      if (!verified) return;

      if (!db) {
        return res.status(500).json({ error: 'Database not initialized' });
      }

      const { paymentService, provider, normalized, payload } = verified;

      if (normalized.isSubscription) {
        const processor = new SubscriptionWebhookProcessor({
          db,
          cancelPriorSubscription:
            typeof provider.cancelSubscription === 'function'
              ? async (priorToken: string) => provider.cancelSubscription!({ token: priorToken })
              : undefined,
        });

        const subResult = await withFirestoreTimeout(
          processor.process({
            tenantId: normalized.tenantId,
            planId: normalized.planId as PlanTier,
            gatewayPaymentId: normalized.gatewayPaymentId,
            gatewayId: provider.name || 'payfast',
            status: normalized.status,
            amountZar: normalized.amountZar ?? 0,
            subscriptionToken: normalized.subscriptionToken,
          }),
          timeoutMs
        );

        if (!subResult.success && subResult.message === 'INVALID_PLAN_TIER') {
          return res.status(400).json({
            error: 'Invalid subscription plan tier',
            code: 'INVALID_PLAN_TIER',
          });
        }

        return res.status(200).json({
          received: true,
          success: subResult.success,
          alreadyProcessed: subResult.alreadyProcessed,
          subscription: subResult.subscription,
          invoiceNumber: subResult.transaction?.invoiceNumber,
        });
      }

      const pspReference = normalized.pspReference || `pf_${Date.now()}`;
      const sessionId =
        asNonEmptyString(payload.sessionId) ||
        (normalized.isStripeEvent ? normalized.sessionId : '') ||
        pspReference;
      const amountZar = normalized.amountZar ?? 199;
      const buyerEmail = normalized.buyerEmail || 'buyer@example.com';

      const result = await withFirestoreTimeout(
        paymentService.processWebhookPayment({
          pspReference,
          sessionId,
          amountZar,
          status: normalized.status,
          buyerEmail,
          uid: normalized.uid,
          sg26: normalized.billingSg26,
          erfNumber: normalized.billingItemName,
          suburb: normalized.suburb || 'Cape Town',
          profile: normalized.profile,
        }),
        timeoutMs
      );

      return res.status(200).json({
        received: true,
        success: result.success,
        alreadyProcessed: result.alreadyProcessed,
        entitlementToken: result.entitlementToken,
      });
    } catch (err: unknown) {
      if (isFirestoreTimeoutError(err)) {
        sendWebhookBackendTimeout(res, err);
        return;
      }
      console.error('[Billing] Webhook error:', err);
      sendSafeError(res, err, { message: 'Failed to process webhook' });
    }
  };
}

export function createCommercialPaymentWebhookHandler(
  deps: PaymentWebhookRouteDeps
): RequestHandler {
  const timeoutMs = deps.firestoreTimeoutMs ?? DEFAULT_WEBHOOK_DB_TIMEOUT_MS;
  const fulfillDossier = deps.fulfillSealedDossier ?? fulfillAndStoreSealedDossier;

  return async (req: Request, res: Response) => {
    try {
      const db = deps.getDb();
      const verified = await verifyIncomingPaymentWebhook(req as PaymentWebhookRequest, res, {
        resolveGateway: () =>
          deps.getCommercialPaymentGateway
            ? deps.getCommercialPaymentGateway()
            : deps.getPaymentGatewayService(db),
        invalidSignatureStatus: 401,
        invalidSignatureMessage: 'Invalid webhook signature',
      });
      if (!verified) return;

      const { paymentService, normalized, payload } = verified;

      if (normalized.status !== 'COMPLETE') {
        return res.status(400).json({
          error: 'PAYMENT_NOT_COMPLETE',
          code: 'PAYMENT_NOT_COMPLETE',
        });
      }

      if (!db) {
        return res.status(503).json({
          error: 'Seal ledger is unreachable',
          code: 'SEAL_STORE_UNAVAILABLE',
        });
      }

      const pspReference = normalized.gatewayPaymentId || normalized.pspReference;
      const sessionId = normalized.sessionId;
      const amountZar = normalized.amountZar ?? 0;
      const buyerEmail = normalized.buyerEmail;
      const erfNumber = normalized.erfNumber;
      const suburb = normalized.suburb || 'Cape Town';
      const profile = normalized.profile;
      const sg26 = normalized.sg26;
      const explicitUid = normalized.isStripeEvent
        ? normalized.uid
        : asNonEmptyString(payload.uid) || undefined;

      // Idempotency fast-path: if already processed, return existing entitlement without rebuilding PDF
      if (pspReference) {
        const existingTx = await withFirestoreTimeout(
          db.collection('commercial_transactions').doc(pspReference).get(),
          timeoutMs
        );
        if (existingTx.exists) {
          const existingData = existingTx.data() as Record<string, unknown> | undefined;
          if (existingData?.status === 'PAID' || existingData?.status === 'PROCESSING') {
            return res.json({
              success: true,
              alreadyProcessed: true,
              message: 'Transaction already processed',
              entitlementToken: existingData.entitlementToken,
              sealId: existingData.sealId,
              orderId: existingData.orderId || existingData.pspReference,
              downloadUrl: existingData.sealId
                ? `/api/commercial/artifacts/${String(existingData.sealId)}/download`
                : undefined,
            });
          }
        }
      }

      const blobStore = deps.getCommercialBlobStore();
      if (!blobStore) {
        return res.status(503).json({
          error: 'Artifact storage is not configured on this server',
          code: 'ARTIFACT_STORAGE_UNAVAILABLE',
        });
      }

      // Enrich with live CoCT parcel metadata when available (non-fatal if upstream times out during webhook)
      let liveParcel: LiveCoctParcelLookupResult | null = null;
      if (erfNumber && deps.lookupLiveCoctErf) {
        try {
          liveParcel = await deps.lookupLiveCoctErf(erfNumber, suburb);
        } catch {
          liveParcel = null;
        }
      }
      const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

      const sealStore = new ReportSealStore({ db: db as never });
      const fulfilled = await withFirestoreTimeout(
        fulfillDossier(
          {
            erfNumber: matchedParcel?.erfNumber || erfNumber,
            suburb: matchedParcel?.suburb || suburb,
            profile,
            sg26Code: matchedParcel?.sg26Code || sg26,
            extentM2: matchedParcel?.extentM2,
            zoningCode: matchedParcel?.zoning,
            address: matchedParcel?.address,
            coordinates: matchedParcel?.coordinates,
            tenantId: explicitUid ? `tenant_${explicitUid}` : 'public',
          },
          { sealStore, blobStore }
        ),
        timeoutMs
      );

      const paymentPayload = {
        pspReference,
        sessionId,
        amountZar,
        status: 'COMPLETE' as const,
        buyerEmail,
        erfNumber: fulfilled.sealRecord.erfNumber,
        suburb: fulfilled.sealRecord.allotmentArea,
        profile,
        uid: explicitUid,
        sg26: fulfilled.sealRecord.parcelId,
        sealId: fulfilled.sealRecord.id,
        metadata: normalized.metadata as Record<string, unknown> | undefined,
      };

      const result = await withFirestoreTimeout(
        paymentService.processWebhookPayment(paymentPayload),
        timeoutMs
      );

      // Record in TransactionLedger for append-only audit trail (idempotent on gatewayPaymentId)
      try {
        const ledger = new TransactionLedger({ db: db as never });
        await withFirestoreTimeout(
          ledger.recordTransaction({
            id: `tx_${paymentPayload.pspReference}`,
            gatewayPaymentId: paymentPayload.pspReference,
            tenantId: paymentPayload.uid ? `tenant_${paymentPayload.uid}` : 'unknown',
            amountZar: paymentPayload.amountZar,
            currency: 'ZAR',
            status: paymentPayload.status,
            buyerEmail: paymentPayload.buyerEmail,
            erfNumber: paymentPayload.erfNumber,
            suburb: paymentPayload.suburb,
            profile: paymentPayload.profile,
            sealId: fulfilled.sealRecord.id,
            createdAt: new Date().toISOString(),
          } as never),
          timeoutMs
        );
      } catch (ledgerErr) {
        // Ledger write failure must not fail the webhook response
        console.warn('[WEBHOOK_LEDGER] Failed to record transaction:', ledgerErr);
      }

      res.json({
        success: result.success,
        alreadyProcessed: result.alreadyProcessed,
        message: result.message,
        entitlementToken: result.entitlementToken,
        sealId: fulfilled.sealRecord.id,
        shortCode: fulfilled.sealRecord.shortCode,
        orderId: result.orderId,
        downloadUrl: `/api/commercial/artifacts/${fulfilled.sealRecord.id}/download`,
      });
    } catch (err: unknown) {
      if (isFirestoreTimeoutError(err)) {
        sendWebhookBackendTimeout(res, err);
        return;
      }
      if (deps.onCommercialError && err instanceof Error) {
        deps.onCommercialError(res, err as Error & { status?: number; code?: string });
        return;
      }
      sendSafeError(res, err, { message: 'Failed to process payment webhook' });
    }
  };
}

export function registerPaymentWebhookRoutes(
  app: Express,
  deps: PaymentWebhookRouteDeps
): void {
  app.post(BILLING_WEBHOOK_PATH, createBillingWebhookHandler(deps));
  app.post(COMMERCIAL_PAYMENT_WEBHOOK_PATH, createCommercialPaymentWebhookHandler(deps));
}
