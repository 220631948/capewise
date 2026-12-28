/**
 * ============================================================
 * FILE: src/server/routes/stripeWebhookRoute.ts
 * PURPOSE:
 *   Dedicated Express route handler for `POST /api/webhooks/stripe`,
 *   mounted with `express.raw({ type: 'application/json' })` before
 *   global `express.json()` so Stripe HMAC-SHA256 verification runs
 *   against exact raw request bytes.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 503 (`PSP_NOT_CONFIGURED`) when `STRIPE_SECRET_KEY`
 *     or `STRIPE_WEBHOOK_SECRET` is missing/blank.
 *   - Verify incoming `Stripe-Signature` headers (including multi-v1 secret
 *     rotation headers) via `StripePaymentProvider.constructWebhookEvent`,
 *     returning 400 on invalid signatures or non-raw payloads.
 *   - Route verified `checkout.session.completed`, `invoice.paid`, and
 *     `customer.subscription.deleted` events to `SubscriptionWebhookProcessor`
 *     (workspace subscriptions) or the commercial sealed dossier fulfillment
 *     pipeline (single-parcel orders) idempotently.
 *
 * ARCHITECTURE ROLE:
 *   Registered in `server.ts` BEFORE global `app.use(express.json())` so
 *   Stripe webhooks receive raw `Buffer` bodies without affecting PayFast
 *   routes (`/api/billing/webhook` and `/api/commercial/webhook/payment`)
 *   or any other JSON route.
 *
 * KEY ELEMENTS:
 *   - `StripeWebhookRouteDeps`
 *   - `createStripeWebhookHandler`
 *   - `registerStripeWebhookRoute`
 *
 * DEPENDENCIES:
 *   - express, stripe
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/services/billing/SubscriptionWebhookProcessor.ts
 *   - src/services/billing/TransactionLedger.ts
 *   - src/services/reports/ReportSealStore.ts
 *   - src/server/commercial/coctErfLookupService.ts
 *   - src/server/commercial/commercialArtifactService.ts
 *
 * DATA FLOW:
 *   Input: Raw JSON Buffer + `stripe-signature` header from Stripe
 *   Output: Verified event routed to subscription or dossier fulfillment
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation adopting the official `stripe` SDK
 *     with dedicated raw-body webhook route.
 *
 * AI AGENT NOTES:
 *   - MUST be mounted before `app.use(express.json())` in `server.ts`.
 *   - Never log `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, or raw card data.
 *   - Keep existing PayFast webhook routes untouched.
 * ============================================================
 */

import express, { type Express, type Request, type Response } from 'express';
import type Stripe from 'stripe';
import {
  PaymentGatewayService,
  StripePaymentProvider,
  resolvePaymentSecretKey,
  type DossierProfile,
  type PaymentGatewayServiceDeps,
} from '../../services/commercial/PaymentGatewayService.ts';
import { SubscriptionWebhookProcessor } from '../../services/billing/SubscriptionWebhookProcessor.ts';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';
import type { PlanTier } from '../../services/billing/types.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { lookupLiveCoctErf } from '../commercial/coctErfLookupService.ts';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
} from '../commercial/commercialArtifactService.ts';

export interface StripeWebhookRouteDeps {
  getDb: () => PaymentGatewayServiceDeps['db'] | null;
  getCommercialBlobStore: () => ArtifactBlobStore | null;
  getEnv?: () => Record<string, string | undefined>;
  createStripeProvider?: (config: { secretKey: string; webhookSecret: string }) => StripePaymentProvider;
  lookupErf?: typeof lookupLiveCoctErf;
  fulfillDossier?: typeof fulfillAndStoreSealedDossier;
  firestoreTimeoutMs?: number;
}

const DEFAULT_FIRESTORE_TIMEOUT_MS = 10_000;

function extractStringId(value: string | { id: string } | null | undefined): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof value.id === 'string') {
    return value.id.trim();
  }
  return '';
}

function extractInvoiceSubscriptionMetadata(invoice: Stripe.Invoice): Record<string, string> {
  const anyInvoice = invoice as unknown as {
    parent?: { subscription_details?: { metadata?: Record<string, string> | null } | null } | null;
    subscription_details?: { metadata?: Record<string, string> | null } | null;
  };
  const parentSubMeta = anyInvoice?.parent?.subscription_details?.metadata;
  const legacySubMeta = anyInvoice?.subscription_details?.metadata;
  const firstLineMeta = Array.isArray(invoice.lines?.data)
    ? invoice.lines.data[0]?.metadata
    : undefined;
  const invoiceMeta = invoice.metadata;

  return {
    ...(invoiceMeta && typeof invoiceMeta === 'object' ? invoiceMeta : {}),
    ...(firstLineMeta && typeof firstLineMeta === 'object' ? firstLineMeta : {}),
    ...(legacySubMeta && typeof legacySubMeta === 'object' ? legacySubMeta : {}),
    ...(parentSubMeta && typeof parentSubMeta === 'object' ? parentSubMeta : {}),
  };
}

function extractInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const anyInvoice = invoice as unknown as {
    parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
    subscription?: string | { id: string } | null;
  };
  const fromParent = extractStringId(anyInvoice?.parent?.subscription_details?.subscription);
  if (fromParent) return fromParent;
  const fromLegacy = extractStringId(anyInvoice?.subscription);
  if (fromLegacy) return fromLegacy;
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), timeoutMs)
    ),
  ]);
}

export function createStripeWebhookHandler(deps: StripeWebhookRouteDeps) {
  const getEnv = deps.getEnv ?? (() => process.env);
  const createStripeProvider =
    deps.createStripeProvider ??
    ((config: { secretKey: string; webhookSecret: string }) =>
      new StripePaymentProvider(config));
  const lookupErf = deps.lookupErf ?? lookupLiveCoctErf;
  const fulfillDossier = deps.fulfillDossier ?? fulfillAndStoreSealedDossier;
  const timeoutMs = deps.firestoreTimeoutMs ?? DEFAULT_FIRESTORE_TIMEOUT_MS;

  return async function handleStripeWebhook(req: Request, res: Response): Promise<void> {
    const env = getEnv();
    const secretKey = env.STRIPE_SECRET_KEY?.trim() || '';
    const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() || '';

    // Fail closed when Stripe credentials or webhook signing secret are not configured
    if (!secretKey || !webhookSecret) {
      res.status(503).json({
        error: 'Stripe webhook is not configured',
        code: 'PSP_NOT_CONFIGURED',
      });
      return;
    }

    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      res.status(400).json({
        error: 'Missing raw webhook payload',
        code: 'INVALID_WEBHOOK_PAYLOAD',
      });
      return;
    }

    const stripeProvider = createStripeProvider({ secretKey, webhookSecret });

    let event: Stripe.Event;
    try {
      event = stripeProvider.constructWebhookEvent(
        req.headers as Record<string, unknown>,
        rawBody
      );
    } catch {
      res.status(400).json({
        error: 'Invalid Stripe webhook signature',
        code: 'INVALID_WEBHOOK_SIGNATURE',
      });
      return;
    }

    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Database not initialized',
        code: 'DATABASE_UNAVAILABLE',
      });
      return;
    }

    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        const metadata = session.metadata ?? {};
        const isSubscription =
          session.mode === 'subscription' ||
          metadata.custom_str3 === 'subscription' ||
          metadata.checkout_type === 'subscription';

        if (isSubscription) {
          const tenantId = String(metadata.tenant_id || metadata.custom_str1 || '').trim();
          const planId = String(metadata.plan_id || metadata.custom_str2 || '').trim() as PlanTier;
          // Use invoice ID when present so concurrent checkout.session.completed and invoice.paid
          // deliveries share the exact same idempotency key in TransactionLedger.
          const gatewayPaymentId =
            extractStringId(session.invoice as string | { id: string } | null | undefined) ||
            extractStringId(session.payment_intent as string | { id: string } | null | undefined) ||
            session.id;
          const subscriptionToken =
            extractStringId(session.subscription as string | { id: string } | null | undefined) || null;
          const normalizedStatus =
            session.payment_status === 'unpaid' ? 'FAILED' : 'COMPLETE';
          const amountZar =
            typeof session.amount_total === 'number' ? session.amount_total / 100 : 0;

          const processor = new SubscriptionWebhookProcessor({
            db,
            cancelPriorSubscription: async (priorToken: string) =>
              stripeProvider.cancelSubscription({ token: priorToken }),
          });

          const subResult = await withTimeout(
            processor.process({
              tenantId,
              planId,
              gatewayPaymentId,
              gatewayId: 'stripe',
              status: normalizedStatus,
              amountZar,
              subscriptionToken,
            }),
            timeoutMs
          );

          if (!subResult.success && subResult.message === 'INVALID_PLAN_TIER') {
            res.status(400).json({
              error: 'Invalid subscription plan tier',
              code: 'INVALID_PLAN_TIER',
            });
            return;
          }

          res.status(200).json({
            received: true,
            eventType: event.type,
            success: subResult.success,
            alreadyProcessed: subResult.alreadyProcessed,
            subscription: subResult.subscription,
            invoiceNumber: subResult.transaction?.invoiceNumber,
          });
          return;
        }

        // Single-parcel commercial dossier fulfillment
        if (
          session.payment_status &&
          session.payment_status !== 'paid' &&
          session.payment_status !== 'no_payment_required'
        ) {
          res.status(200).json({
            received: true,
            eventType: event.type,
            success: false,
            alreadyProcessed: false,
            message: 'PAYMENT_NOT_COMPLETE',
          });
          return;
        }

        const hmacSecret = resolvePaymentSecretKey(env);
        if (!hmacSecret) {
          res.status(503).json({
            error: 'Payment signing secret not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
          return;
        }

        const gateway = new PaymentGatewayService({
          provider: stripeProvider,
          db,
          secretKey: hmacSecret,
        });

        const pspReference =
          extractStringId(session.payment_intent as string | { id: string } | null | undefined) ||
          session.id;
        const sessionId = session.id;
        const amountZar =
          typeof session.amount_total === 'number' ? session.amount_total / 100 : 0;
        const buyerEmail = String(
          session.customer_details?.email || session.customer_email || metadata.buyer_email || ''
        ).trim();
        const erfNumber = String(metadata.erf_number || metadata.custom_str1 || '').trim();
        const suburb = String(metadata.suburb || metadata.custom_str2 || 'Cape Town').trim();
        const profile: DossierProfile =
          String(metadata.profile || metadata.custom_str3 || 'TIER_1_FACTUAL').trim() ===
          'TIER_2_FEASIBILITY'
            ? 'TIER_2_FEASIBILITY'
            : 'TIER_1_FACTUAL';
        const sg26Raw = String(metadata.sg26 || metadata.custom_str4 || '').trim();
        const sg26 = sg26Raw || undefined;
        const uidRaw = String(metadata.uid || '').trim();
        const uid = uidRaw || undefined;

        // Idempotency fast-path: if already processed, return existing entitlement without rebuilding PDF
        if (pspReference) {
          const existingTx = await withTimeout<{ exists?: boolean; data: () => Record<string, unknown> | undefined }>(
            db.collection('commercial_transactions').doc(pspReference).get(),
            timeoutMs
          );
          if (existingTx?.exists) {
            const existingData = existingTx.data();
            if (existingData?.status === 'PAID' || existingData?.status === 'PROCESSING') {
              res.status(200).json({
                received: true,
                eventType: event.type,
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
              return;
            }
          }
        }

        const blobStore = deps.getCommercialBlobStore();
        if (!blobStore) {
          res.status(503).json({
            error: 'Artifact storage is not configured on this server',
            code: 'ARTIFACT_STORAGE_UNAVAILABLE',
          });
          return;
        }

        let liveParcel: Awaited<ReturnType<typeof lookupLiveCoctErf>> | null = null;
        if (erfNumber) {
          try {
            liveParcel = await lookupErf(erfNumber, suburb);
          } catch {
            liveParcel = null;
          }
        }
        const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

        const sealStore = new ReportSealStore({ db: db as unknown as ConstructorParameters<typeof ReportSealStore>[0]['db'] });
        const fulfilled = await fulfillDossier(
          {
            erfNumber: matchedParcel?.erfNumber || erfNumber,
            suburb: matchedParcel?.suburb || suburb,
            profile,
            sg26Code: matchedParcel?.sg26Code || sg26,
            extentM2: matchedParcel?.extentM2,
            zoningCode: matchedParcel?.zoning,
            address: matchedParcel?.address,
            coordinates: matchedParcel?.coordinates,
            tenantId: uid ? `tenant_${uid}` : 'public',
          },
          { sealStore, blobStore }
        );

        const result = await withTimeout(
          gateway.processWebhookPayment({
            pspReference,
            sessionId,
            amountZar,
            status: 'COMPLETE',
            buyerEmail,
            erfNumber: fulfilled.sealRecord.erfNumber,
            suburb: fulfilled.sealRecord.allotmentArea,
            profile,
            ...(uid ? { uid } : {}),
            sg26: fulfilled.sealRecord.parcelId,
            sealId: fulfilled.sealRecord.id,
            metadata,
          }),
          timeoutMs
        );

        try {
          const ledger = new TransactionLedger({ db: db as unknown as ConstructorParameters<typeof TransactionLedger>[0]['db'] });
          await ledger.recordTransaction({
            id: `tx_${pspReference}`,
            gatewayPaymentId: pspReference,
            tenantId: uid ? `tenant_${uid}` : 'unknown',
            amountZar,
            currency: 'ZAR',
            status: 'succeeded',
            gatewayId: 'stripe',
            invoiceNumber: `CW-STRIPE-${pspReference.slice(-6).toUpperCase()}`,
            description: `CapeWise Commercial Dossier (Erf ${fulfilled.sealRecord.erfNumber} ${fulfilled.sealRecord.allotmentArea})`,
            createdAt: new Date().toISOString(),
          });
        } catch (ledgerErr) {
          console.warn('[STRIPE_WEBHOOK_LEDGER] Failed to record transaction:', ledgerErr);
        }

        res.status(200).json({
          received: true,
          eventType: event.type,
          success: result.success,
          alreadyProcessed: result.alreadyProcessed,
          message: result.message,
          entitlementToken: result.entitlementToken,
          sealId: fulfilled.sealRecord.id,
          shortCode: fulfilled.sealRecord.shortCode,
          orderId: result.orderId,
          downloadUrl: `/api/commercial/artifacts/${fulfilled.sealRecord.id}/download`,
        });
        return;
      }

      if (event.type === 'invoice.paid') {
        const invoice = event.data.object as Stripe.Invoice;
        const meta = extractInvoiceSubscriptionMetadata(invoice);
        const tenantId = String(meta.tenant_id || meta.custom_str1 || '').trim();
        const planId = String(meta.plan_id || meta.custom_str2 || '').trim() as PlanTier;

        if (!tenantId || !planId) {
          res.status(200).json({
            received: true,
            eventType: event.type,
            ignored: true,
            reason: 'MISSING_SUBSCRIPTION_METADATA',
          });
          return;
        }

        const processor = new SubscriptionWebhookProcessor({
          db,
          cancelPriorSubscription: async (priorToken: string) =>
            stripeProvider.cancelSubscription({ token: priorToken }),
        });

        const subResult = await withTimeout(
          processor.process({
            tenantId,
            planId,
            gatewayPaymentId: invoice.id,
            gatewayId: 'stripe',
            status: 'COMPLETE',
            amountZar: typeof invoice.amount_paid === 'number' ? invoice.amount_paid / 100 : 0,
            subscriptionToken: extractInvoiceSubscriptionId(invoice),
          }),
          timeoutMs
        );

        if (!subResult.success && subResult.message === 'INVALID_PLAN_TIER') {
          res.status(400).json({
            error: 'Invalid subscription plan tier',
            code: 'INVALID_PLAN_TIER',
          });
          return;
        }

        res.status(200).json({
          received: true,
          eventType: event.type,
          success: subResult.success,
          alreadyProcessed: subResult.alreadyProcessed,
          subscription: subResult.subscription,
          invoiceNumber: subResult.transaction?.invoiceNumber,
        });
        return;
      }

      if (event.type === 'customer.subscription.deleted') {
        const subscription = event.data.object as Stripe.Subscription;
        const meta = subscription.metadata ?? {};
        const tenantId = String(meta.tenant_id || meta.custom_str1 || '').trim();
        const planId = String(meta.plan_id || meta.custom_str2 || '').trim() as PlanTier;

        if (!tenantId || !planId) {
          res.status(200).json({
            received: true,
            eventType: event.type,
            ignored: true,
            reason: 'MISSING_SUBSCRIPTION_METADATA',
          });
          return;
        }

        const processor = new SubscriptionWebhookProcessor({ db });
        const subResult = await withTimeout(
          processor.process({
            tenantId,
            planId,
            gatewayPaymentId: subscription.id,
            gatewayId: 'stripe',
            status: 'CANCELLED',
            subscriptionToken: subscription.id,
          }),
          timeoutMs
        );

        if (!subResult.success && subResult.message === 'INVALID_PLAN_TIER') {
          res.status(400).json({
            error: 'Invalid subscription plan tier',
            code: 'INVALID_PLAN_TIER',
          });
          return;
        }

        res.status(200).json({
          received: true,
          eventType: event.type,
          success: subResult.success,
          alreadyProcessed: subResult.alreadyProcessed,
          subscription: subResult.subscription,
        });
        return;
      }

      res.status(200).json({
        received: true,
        ignored: true,
        eventType: event.type,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'FIRESTORE_TIMEOUT') {
        res.status(503).json({
          error: 'Payment ledger temporarily unavailable',
          code: 'FIRESTORE_TIMEOUT',
        });
        return;
      }
      console.error('[STRIPE_WEBHOOK] Error processing verified Stripe event:', err);
      res.status(500).json({
        error: 'Failed to process Stripe webhook event',
        code: 'STRIPE_WEBHOOK_ERROR',
      });
    }
  };
}

export function registerStripeWebhookRoute(
  app: Express,
  deps: StripeWebhookRouteDeps
): void {
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createStripeWebhookHandler(deps)
  );
}
