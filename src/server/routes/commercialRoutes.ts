/**
 * ============================================================
 * FILE: src/server/routes/commercialRoutes.ts
 * PURPOSE:
 *   Dependency-injected Express router factory for all 7 /api/commercial/*
 *   endpoints covering live CoCT erf lookup, dual-profile dossier checkout,
 *   order status polling, signed payment webhook fulfillment, super_admin
 *   concierge fulfillment, signed PDF artifact download, and out-of-band
 *   report recovery.
 *
 * RESPONSIBILITIES:
 *   - Mount all 7 /api/commercial/* routes with exact middleware order,
 *     rate limiters, auth checks, status codes, and JSON payloads
 *   - Support full dependency injection for deterministic offline HTTP tests
 *
 * ARCHITECTURE ROLE:
 *   Extracted commercial route module mounted by server.ts via
 *   `app.use(createCommercialRouter(...))`.
 *
 * KEY ELEMENTS:
 *   - CommercialRouterDeps
 *   - createCommercialRouter(deps)
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit
 *   - src/server/commercial/coctErfLookupService.ts
 *   - src/server/commercial/commercialArtifactService.ts
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/services/commercial/CommercialRecoveryEmailService.ts
 *   - src/services/reports/ReportSealStore.ts
 *   - src/services/billing/TransactionLedger.ts
 *   - src/server/http/checkoutUrls.ts
 *
 * DATA FLOW:
 *   Input:  HTTP requests to /api/commercial/*
 *   Output: JSON payloads, 302 HTML recovery redirects, or verified PDF streams
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts inline /api/commercial/* handlers.
 *
 * AI AGENT NOTES:
 *   - Preserve all route paths, rate limiters, status codes, and JSON shapes.
 *   - Never return entitlement tokens inline from /api/commercial/recovery/request.
 * ============================================================
 */

import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  lookupLiveCoctErf as defaultLookupLiveCoctErf,
  CoctCadastreUnavailableError,
} from '../commercial/coctErfLookupService.ts';
import {
  fulfillAndStoreSealedDossier as defaultFulfillAndStoreSealedDossier,
  fetchVerifiedSealedPdf as defaultFetchVerifiedSealedPdf,
  type ArtifactBlobStore,
} from '../commercial/commercialArtifactService.ts';
import {
  isValidOrderLookupToken,
  type DossierProfile,
  type PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  CommercialRecoveryEmailService,
  RecoveryEmailRateLimiter,
  UNIFORM_RECOVERY_RESPONSE_MESSAGE,
} from '../../services/commercial/CommercialRecoveryEmailService.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';
import {
  INVALID_REDIRECT_URL_CODE,
  resolveCheckoutNotifyUrl,
  validateCheckoutRedirectUrl,
  type CheckoutUrlConfig,
} from '../http/checkoutUrls.ts';

export type CommercialPlanningRole = 'super_admin' | 'tenant_admin' | 'standard_user';

export interface CommercialRecoveryEmailDeliverer {
  deliverRecoveryLink(params: {
    toEmail: string;
    sealId: string;
    shortCode: string;
    downloadUrl: string;
    expiresInMinutes: number;
  }): Promise<unknown>;
}

export interface CommercialRouterDeps {
  getDb: () => any;
  getPaymentGateway: () => PaymentGatewayService | null;
  getCommercialBlobStore: () => ArtifactBlobStore | null;
  planningLimiter: RequestHandler;
  requireAuth: (options?: { structuredErrors?: boolean }) => RequestHandler;
  resolvePlanningTenant: (
    req: Request,
  ) => Promise<{ tenantId: string; userRole: CommercialPlanningRole; userId: string }>;
  planningError: (res: Response, err: Error & { status?: number; code?: string }) => void;
  getPort: () => number | string;
  getEnv?: () => NodeJS.ProcessEnv;
  lookupLiveCoctErf?: typeof defaultLookupLiveCoctErf;
  fulfillAndStoreSealedDossier?: typeof defaultFulfillAndStoreSealedDossier;
  fetchVerifiedSealedPdf?: typeof defaultFetchVerifiedSealedPdf;
  commercialRecoveryLimiter?: RequestHandler;
  recoveryEmailRateLimiter?: RecoveryEmailRateLimiter;
  createRecoveryEmailService?: (db: any) => CommercialRecoveryEmailDeliverer;
}

export function createCommercialRouter(deps: CommercialRouterDeps): Router {
  const router = Router();
  const commercialRouterLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many commercial requests. Please try again later.' },
    validate: { trustProxy: false, forwardedHeader: false },
  });
  router.use(commercialRouterLimiter);
  const getEnv = deps.getEnv ?? (() => process.env);
  const lookupLiveCoctErf = deps.lookupLiveCoctErf ?? defaultLookupLiveCoctErf;
  const fulfillAndStoreSealedDossier =
    deps.fulfillAndStoreSealedDossier ?? defaultFulfillAndStoreSealedDossier;
  const fetchVerifiedSealedPdf = deps.fetchVerifiedSealedPdf ?? defaultFetchVerifiedSealedPdf;
  const createRecoveryEmailService =
    deps.createRecoveryEmailService ?? ((db: any) => new CommercialRecoveryEmailService({ db }));
  const buildCheckoutUrlConfig = (): CheckoutUrlConfig => {
    const env = getEnv();
    return {
      nodeEnv: env.NODE_ENV,
      port: deps.getPort(),
      corsOriginsEnv: env.CORS_ORIGINS,
      appBaseUrl: env.APP_BASE_URL,
      payfastNotifyUrl: env.PAYFAST_NOTIFY_URL,
    };
  };

  const commercialRecoveryLimiter =
    deps.commercialRecoveryLimiter ??
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      message: {
        error: 'Too many recovery requests. Please wait a few minutes and try again.',
        code: 'RATE_LIMITED',
      },
      validate: { trustProxy: false, forwardedHeader: false },
    });

  const recoveryEmailRateLimiter =
    deps.recoveryEmailRateLimiter ??
    new RecoveryEmailRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 3,
    });

  // 1. Pre-payment erf lookup — live City of Cape Town ArcGIS cadastre query.
  router.get('/api/commercial/lookup/erf', deps.planningLimiter, async (req: Request, res: Response) => {
    try {
      const erfNumber = String(req.query.erfNumber || '').trim().toUpperCase();
      const suburb = String(req.query.suburb || '').trim().toUpperCase();
      if (!erfNumber) {
        return res.status(400).json({ error: 'erfNumber is required', code: 'MISSING_ERF_NUMBER' });
      }

      const result = await lookupLiveCoctErf(erfNumber, suburb || undefined);

      if (result.status === 'not_found') {
        return res.status(404).json({ error: 'ERF_NOT_FOUND', code: 'ERF_NOT_FOUND' });
      }

      if (result.status === 'ambiguous') {
        return res.status(409).json({
          error: 'Multiple suburbs match this erf number. Please specify suburb.',
          code: 'ERF_AMBIGUOUS',
          suburbs: result.suburbs,
        });
      }

      if (result.status === 'not_found_in_suburb') {
        return res.status(404).json({ error: 'ERF_NOT_FOUND_IN_SUBURB', code: 'ERF_NOT_FOUND_IN_SUBURB' });
      }

      const { parcel } = result;
      res.json({
        sg26Code: parcel.sg26Code,
        erfNumber: parcel.erfNumber,
        suburb: parcel.suburb,
        municipality: parcel.municipality,
        extentM2: parcel.extentM2,
        zoning: parcel.zoning,
        address: parcel.address,
        coordinates: parcel.coordinates,
        source: parcel.source,
      });
    } catch (err: any) {
      if (err instanceof CoctCadastreUnavailableError) {
        return res.status(503).json({
          error: 'City of Cape Town cadastre service is temporarily unavailable. Please try again shortly.',
          code: err.code,
        });
      }
      deps.planningError(res, err);
    }
  });

  // 2. Commercial checkout session — creates payment session for Profile A or B.
  router.post(
    '/api/commercial/checkout/snapshot',
    deps.planningLimiter,
    async (req: Request, res: Response) => {
      try {
        const { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl, sg26 } = req.body || {};
        if (!profile || !erfNumber || !suburb || !buyerEmail || !returnUrl || !cancelUrl) {
          return res.status(400).json({
            error: 'Missing required checkout fields',
            code: 'MISSING_CHECKOUT_FIELDS',
          });
        }

        const checkoutUrlConfig = buildCheckoutUrlConfig();
        const validatedReturnUrl = validateCheckoutRedirectUrl(returnUrl, checkoutUrlConfig);
        if (!validatedReturnUrl.ok) {
          return res.status(400).json({
            error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }
        const validatedCancelUrl = validateCheckoutRedirectUrl(cancelUrl, checkoutUrlConfig);
        if (!validatedCancelUrl.ok) {
          return res.status(400).json({
            error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }

        const gateway = deps.getPaymentGateway();
        if (!gateway) {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }

        const notifyUrl = resolveCheckoutNotifyUrl('/api/commercial/webhook/payment', checkoutUrlConfig);

        const session = await gateway.createCheckoutSession({
          profile: profile as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY',
          erfNumber: String(erfNumber),
          suburb: String(suburb),
          buyerEmail: String(buyerEmail),
          returnUrl: validatedReturnUrl.url,
          cancelUrl: validatedCancelUrl.url,
          notifyUrl,
          sg26: sg26 ? String(sg26) : undefined,
        });

        res.json(session);
      } catch (err: any) {
        deps.planningError(res, err);
      }
    },
  );

  // 3. Order fulfillment status polling for /commercial/success return page.
  router.get(
    '/api/commercial/orders/:reference/status',
    deps.planningLimiter,
    async (req: Request, res: Response) => {
      try {
        const reference = String(req.params.reference || '').trim();
        if (!reference) {
          return res.status(400).json({ error: 'Valid order reference is required', code: 'INVALID_REFERENCE' });
        }
        if (!isValidOrderLookupToken(reference)) {
          return res.status(404).json({ error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        }

        const db = deps.getDb();
        if (!db) {
          return res.status(503).json({ error: 'Order store unavailable', code: 'ORDER_STORE_UNAVAILABLE' });
        }

        const bySession = await db
          .collection('commercial_transactions')
          .where('sessionId', '==', reference)
          .limit(1)
          .get();
        const txData: Record<string, any> | null = !bySession.empty
          ? (bySession.docs[0].data() as Record<string, any>)
          : null;

        if (!txData) {
          return res.json({ status: 'PENDING' });
        }

        const sealId = txData.sealId ? String(txData.sealId) : undefined;
        let shortCode: string | undefined = txData.shortCode ? String(txData.shortCode) : undefined;
        if (sealId && !shortCode) {
          const sealStore = new ReportSealStore({ db });
          const seal = await sealStore.getSealByIdOrShortCode(sealId);
          if (seal) shortCode = seal.shortCode;
        }

        res.json({
          status: txData.status || 'PENDING',
          sealId,
          shortCode,
          entitlementToken: txData.entitlementToken,
          erfNumber: txData.erfNumber,
          suburb: txData.suburb,
          profile: txData.profile,
          downloadUrl:
            sealId && txData.entitlementToken
              ? `/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(txData.entitlementToken)}`
              : undefined,
        });
      } catch (err: any) {
        deps.planningError(res, err);
      }
    },
  );

  // 4. Payment webhook — verifies signature, builds sealed PDF, saves seal,
  // uploads exact PDF bytes to Azure Blob Storage, and issues 24hr entitlement token.
  router.post('/api/commercial/webhook/payment', async (req: Request, res: Response) => {
    try {
      const rawBody = req.body || {};
      const headers = req.headers as Record<string, any>;

      const gateway = deps.getPaymentGateway();
      if (!gateway) {
        return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
      }

      // Normalize both PayFast ITN form payloads and JSON webhook payloads
      const normalizedStatus = String(rawBody.payment_status || rawBody.status || '').trim().toUpperCase();
      const pspReference = String(
        rawBody.pf_payment_id || rawBody.pspReference || rawBody.m_payment_id || '',
      ).trim();
      const sessionId = String(
        rawBody.sessionId || (rawBody.m_payment_id ? `pf_${rawBody.m_payment_id}` : ''),
      ).trim();
      const amountZar = Number(rawBody.amount_gross ?? rawBody.amountZar ?? 0);
      const buyerEmail = String(rawBody.email_address || rawBody.buyerEmail || '').trim();
      const erfNumber = String(rawBody.custom_str1 || rawBody.erfNumber || '').trim();
      const suburb = String(rawBody.custom_str2 || rawBody.suburb || 'Cape Town').trim();
      const profile = (
        String(rawBody.custom_str3 || rawBody.profile || 'TIER_1_FACTUAL').trim() === 'TIER_2_FEASIBILITY'
          ? 'TIER_2_FEASIBILITY'
          : 'TIER_1_FACTUAL'
      ) as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
      const sg26 =
        rawBody.custom_str4 || rawBody.sg26 ? String(rawBody.custom_str4 || rawBody.sg26).trim() : undefined;

      // Verify cryptographic signature via the configured payment provider
      const signatureValid = await gateway.verifyWebhookSignature(headers, rawBody);
      if (!signatureValid) {
        return res.status(401).json({ error: 'Invalid webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' });
      }

      if (normalizedStatus !== 'COMPLETE') {
        return res.status(400).json({ error: 'PAYMENT_NOT_COMPLETE', code: 'PAYMENT_NOT_COMPLETE' });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({ error: 'Seal ledger is unreachable', code: 'SEAL_STORE_UNAVAILABLE' });
      }

      // Idempotency fast-path: if already processed, return existing entitlement without rebuilding PDF
      if (pspReference) {
        const existingTx = await db.collection('commercial_transactions').doc(pspReference).get();
        if (existingTx.exists) {
          const existingData = existingTx.data() as Record<string, any>;
          if (existingData?.status === 'PAID' || existingData?.status === 'PROCESSING') {
            return res.json({
              success: true,
              alreadyProcessed: true,
              message: 'Transaction already processed',
              entitlementToken: existingData.entitlementToken,
              sealId: existingData.sealId,
              orderId: existingData.orderId || existingData.pspReference,
              downloadUrl: existingData.sealId
                ? `/api/commercial/artifacts/${existingData.sealId}/download`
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

      let liveParcel: Awaited<ReturnType<typeof lookupLiveCoctErf>> | null = null;
      if (erfNumber) {
        try {
          liveParcel = await lookupLiveCoctErf(erfNumber, suburb);
        } catch {
          liveParcel = null;
        }
      }
      const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

      const sealStore = new ReportSealStore({ db });
      const fulfilled = await fulfillAndStoreSealedDossier(
        {
          erfNumber: matchedParcel?.erfNumber || erfNumber,
          suburb: matchedParcel?.suburb || suburb,
          profile,
          sg26Code: matchedParcel?.sg26Code || sg26,
          extentM2: matchedParcel?.extentM2,
          zoningCode: matchedParcel?.zoning,
          address: matchedParcel?.address,
          coordinates: matchedParcel?.coordinates,
          tenantId: rawBody.uid ? `tenant_${rawBody.uid}` : 'public',
        },
        { sealStore, blobStore },
      );

      const payload = {
        pspReference,
        sessionId,
        amountZar,
        status: 'COMPLETE',
        buyerEmail,
        erfNumber: fulfilled.sealRecord.erfNumber,
        suburb: fulfilled.sealRecord.allotmentArea,
        profile,
        uid: rawBody.uid,
        sg26: fulfilled.sealRecord.parcelId,
        sealId: fulfilled.sealRecord.id,
        metadata: rawBody?.metadata,
      };

      const result = await gateway.processWebhookPayment(payload as any);

      // Record in TransactionLedger for append-only audit trail (idempotent on gatewayPaymentId)
      try {
        const ledger = new TransactionLedger({ db });
        await ledger.recordTransaction({
          id: `tx_${payload.pspReference}`,
          gatewayPaymentId: payload.pspReference,
          tenantId: payload.uid ? `tenant_${payload.uid}` : 'unknown',
          amountZar: payload.amountZar,
          currency: 'ZAR',
          status: payload.status,
          buyerEmail: payload.buyerEmail,
          erfNumber: payload.erfNumber,
          suburb: payload.suburb,
          profile: payload.profile,
          sealId: fulfilled.sealRecord.id,
          createdAt: new Date().toISOString(),
        } as any);
      } catch (ledgerErr) {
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
    } catch (err: any) {
      deps.planningError(res, err);
    }
  });

  // 5. Admin concierge fulfillment — founder bypass for EFT/SnapScan/offline payments.
  router.post(
    '/api/commercial/admin/fulfill-concierge',
    deps.planningLimiter,
    deps.requireAuth(),
    async (req: Request, res: Response) => {
      try {
        const { tenantId, userRole, userId } = await deps.resolvePlanningTenant(req);
        if (userRole !== 'super_admin') {
          return res.status(403).json({ error: 'Super admin required', code: 'SUPER_ADMIN_REQUIRED' });
        }

        const { buyerEmail, erfNumber, suburb, profile, reason } = req.body || {};
        if (!buyerEmail || !erfNumber || !suburb || !profile || !reason) {
          return res.status(400).json({
            error: 'Missing required concierge fields',
            code: 'MISSING_CONCIERGE_FIELDS',
          });
        }

        const gateway = deps.getPaymentGateway();
        if (!gateway) {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }

        const db = deps.getDb();
        if (!db) {
          return res.status(503).json({ error: 'Seal ledger is unreachable', code: 'SEAL_STORE_UNAVAILABLE' });
        }

        const blobStore = deps.getCommercialBlobStore();
        if (!blobStore) {
          return res.status(503).json({
            error: 'Artifact storage is not configured on this server',
            code: 'ARTIFACT_STORAGE_UNAVAILABLE',
          });
        }

        let liveParcel: Awaited<ReturnType<typeof lookupLiveCoctErf>> | null = null;
        try {
          liveParcel = await lookupLiveCoctErf(String(erfNumber), String(suburb));
        } catch {
          liveParcel = null;
        }
        const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

        const sealStore = new ReportSealStore({ db });
        const fulfilled = await fulfillAndStoreSealedDossier(
          {
            erfNumber: matchedParcel?.erfNumber || String(erfNumber),
            suburb: matchedParcel?.suburb || String(suburb),
            profile: profile as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY',
            sg26Code: matchedParcel?.sg26Code,
            extentM2: matchedParcel?.extentM2,
            zoningCode: matchedParcel?.zoning,
            address: matchedParcel?.address,
            coordinates: matchedParcel?.coordinates,
            tenantId: tenantId || 'public',
            generatedByUserId: userId,
          },
          { sealStore, blobStore },
        );

        const result = await gateway.fulfillConciergeOrder({
          adminUserId: userId,
          buyerEmail: String(buyerEmail),
          erfNumber: fulfilled.sealRecord.erfNumber,
          suburb: fulfilled.sealRecord.allotmentArea,
          profile: profile as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY',
          reason: String(reason),
          sg26: fulfilled.sealRecord.parcelId,
          sealId: fulfilled.sealRecord.id,
        });

        res.json({
          success: result.success,
          orderId: result.orderId,
          sealId: fulfilled.sealRecord.id,
          shortCode: fulfilled.sealRecord.shortCode,
          entitlementToken: result.entitlementToken,
          downloadUrl: `/api/commercial/artifacts/${fulfilled.sealRecord.id}/download`,
        });
      } catch (err: any) {
        deps.planningError(res, err);
      }
    },
  );

  // 6. Artifact download — validates 24hr entitlement token, streams sealed PDF from Azure Blob Storage.
  router.get(
    '/api/commercial/artifacts/:sealId/download',
    deps.planningLimiter,
    async (req: Request, res: Response) => {
      const sealId = String(req.params.sealId || '').trim();
      const token = String(req.query.token || '').trim();
      if (!sealId) {
        return res.status(400).json({ error: 'sealId is required', code: 'MISSING_SEAL_ID' });
      }
      if (!token) {
        return res.status(401).json({ error: 'Entitlement token required', code: 'TOKEN_REQUIRED' });
      }

      try {
        const gateway = deps.getPaymentGateway();
        if (!gateway) {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }
        const verification = gateway.verifyEntitlementToken(token);
        if (!verification.valid) {
          if (verification.reason === 'TOKEN_EXPIRED') {
            const recoveryPath = `/support/report-recovery?reason=TOKEN_EXPIRED&sealId=${encodeURIComponent(sealId)}`;
            const acceptHeader = String(req.headers.accept || '');
            if (acceptHeader.includes('text/html') && !acceptHeader.includes('application/json')) {
              return res.redirect(302, recoveryPath);
            }
            return res.status(403).json({
              error: 'Download link has expired after the 24-hour entitlement window.',
              code: 'TOKEN_EXPIRED',
              reason: 'TOKEN_EXPIRED',
              recoveryPath,
            });
          }
          return res.status(401).json({
            error: 'Token invalid or expired',
            code: 'TOKEN_INVALID_OR_EXPIRED',
            reason: verification.reason,
          });
        }

        // Verify token's sealId matches the requested sealId
        if (verification.sealId && verification.sealId !== sealId) {
          return res.status(403).json({
            error: 'Token seal mismatch',
            code: 'TOKEN_SEAL_MISMATCH',
          });
        }

        const db = deps.getDb();
        if (!db) {
          return res.status(503).json({
            error: 'Seal ledger is unreachable',
            code: 'SEAL_STORE_UNAVAILABLE',
          });
        }

        const sealStore = new ReportSealStore({ db });
        const seal = await sealStore.getSealByIdOrShortCode(sealId);
        if (!seal) {
          return res.status(404).json({ error: 'SEAL_NOT_FOUND', code: 'SEAL_NOT_FOUND' });
        }

        const blobStore = deps.getCommercialBlobStore();
        if (!blobStore) {
          return res.status(503).json({
            error: 'Artifact storage is not configured on this server',
            code: 'ARTIFACT_STORAGE_UNAVAILABLE',
            recoveryPath: `/support/report-recovery?sealId=${encodeURIComponent(seal.id)}`,
          });
        }

        const fetched = await fetchVerifiedSealedPdf(seal, blobStore);
        if (fetched.ok === false) {
          const failCode = 'code' in fetched ? fetched.code : 'ARTIFACT_NOT_FOUND';
          if (failCode === 'ARTIFACT_INTEGRITY_MISMATCH') {
            return res.status(500).json({
              error: 'Stored artifact failed cryptographic integrity verification',
              code: 'ARTIFACT_INTEGRITY_MISMATCH',
              recoveryPath: `/support/report-recovery?sealId=${encodeURIComponent(seal.id)}`,
            });
          }
          return res.status(404).json({
            error: 'Sealed artifact not found in storage',
            code: 'ARTIFACT_NOT_FOUND',
            sealId: seal.id,
            shortCode: seal.shortCode,
            recoveryPath: `/support/report-recovery?sealId=${encodeURIComponent(seal.id)}`,
          });
        }

        const verifiedPdfBytes = 'pdfBytes' in fetched ? fetched.pdfBytes : Buffer.alloc(0);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="capewise-dossier-${seal.shortCode}.pdf"`);
        res.setHeader('Content-Length', String(verifiedPdfBytes.length));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-CapeWise-Seal-Id', seal.id);
        res.setHeader('X-CapeWise-Short-Code', seal.shortCode);
        return res.status(200).send(verifiedPdfBytes);
      } catch (err: any) {
        deps.planningError(res, err);
      }
    },
  );

  // 7. Report recovery — verifies buyer email + seal against paid orders and
  // delivers a short-lived (1-hour) download link strictly out of band.
  router.post(
    '/api/commercial/recovery/request',
    commercialRecoveryLimiter,
    async (req: Request, res: Response) => {
      try {
        const buyerEmail = String(req.body?.buyerEmail || '').trim().toLowerCase();
        const sealQuery = String(req.body?.sealId || '').trim();
        if (!buyerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(buyerEmail)) {
          return res.status(400).json({ error: 'A valid email address is required.', code: 'INVALID_BUYER_EMAIL' });
        }
        if (!sealQuery) {
          return res.status(400).json({ error: 'Seal ID or short code is required.', code: 'MISSING_SEAL_ID' });
        }

        if (!recoveryEmailRateLimiter.consume(buyerEmail)) {
          return res.status(429).json({
            error: 'Too many recovery requests for this email address. Please wait a few minutes and try again.',
            code: 'RATE_LIMITED',
          });
        }

        const gateway = deps.getPaymentGateway();
        if (!gateway) {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }

        const db = deps.getDb();
        if (!db) {
          return res.status(503).json({ error: 'Order ledger unavailable', code: 'ORDER_STORE_UNAVAILABLE' });
        }

        const sealStore = new ReportSealStore({ db });
        const seal = await sealStore.getSealByIdOrShortCode(sealQuery);
        if (seal) {
          const txSnap = await db
            .collection('commercial_transactions')
            .where('sealId', '==', seal.id)
            .where('status', '==', 'PAID')
            .limit(5)
            .get();

          const matchedTx = txSnap.docs
            .map((d: { data: () => Record<string, unknown> }) => d.data())
            .find(
              (tx: Record<string, unknown>) =>
                String(tx.buyerEmail || '').trim().toLowerCase() === buyerEmail,
            );

          if (matchedTx) {
            const freshToken = gateway.issueEntitlementToken({
              sealId: seal.id,
              buyerEmail,
              sg26: seal.parcelId,
              profile: matchedTx.profile as DossierProfile,
              durationHours: 1,
            });
            const env = getEnv();
            const apiBaseUrl = (
              env.API_BASE_URL ||
              env.APP_BASE_URL ||
              'https://capewise.co.za'
            ).replace(/\/$/, '');
            const downloadUrl = `${apiBaseUrl}/api/commercial/artifacts/${encodeURIComponent(seal.id)}/download?token=${encodeURIComponent(freshToken)}`;
            const recoveryEmailService = createRecoveryEmailService(db);
            try {
              await recoveryEmailService.deliverRecoveryLink({
                toEmail: buyerEmail,
                sealId: seal.id,
                shortCode: seal.shortCode,
                downloadUrl,
                expiresInMinutes: 60,
              });
            } catch (deliveryErr: any) {
              console.error(
                `[Commercial Recovery] Unexpected delivery error for seal=${seal.id}:`,
                deliveryErr?.message || deliveryErr,
              );
            }
          }
        }

        return res.status(200).json({
          accepted: true,
          message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
        });
      } catch (err: any) {
        deps.planningError(res, err);
      }
    },
  );

  return router;
}
