/**
 * ============================================================
 * FILE: src/server/routes/billingRoutes.ts
 * PURPOSE:
 *   Dependency-injected Express router factory for all 10 /api/billing/*
 *   endpoints covering recurring workspace subscriptions, single-parcel
 *   dossier checkout, PayFast ITN webhook processing, entitlement status,
 *   invoices, cancel/resume/plan-change lifecycle, customer portal, and
 *   conditional dev/test mock completion.
 *
 * RESPONSIBILITIES:
 *   - Mount all 10 /api/billing/* routes with exact auth, tenant, role,
 *     DB-initialization, and rate-limiting middleware order
 *   - Sanitize all subscription payloads via sanitizeSubscriptionForClient
 *   - Fail closed on missing PSP configuration or invalid webhook signatures
 *   - Support full dependency injection for fast offline HTTP testing
 *
 * ARCHITECTURE ROLE:
 *   Extracted billing route module mounted by server.ts via
 *   `app.use(createBillingRouter(...))`.
 *
 * KEY ELEMENTS:
 *   - BillingRouterDeps
 *   - createBillingRouter(deps)
 *
 * DEPENDENCIES:
 *   - express
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/services/billing/SubscriptionStore.ts
 *   - src/services/billing/TransactionLedger.ts
 *   - src/services/billing/SubscriptionWebhookProcessor.ts
 *   - src/services/billing/BillingEntitlementResolver.ts
 *   - src/services/billing/planCatalog.ts
 *   - src/server/routes/billingMockCompleteRoute.ts
 *   - src/server/http/checkoutUrls.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input:  HTTP requests to /api/billing/*
 *   Output: JSON billing/subscription/entitlement responses or structured errors
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts inline /api/billing/* handlers.
 *
 * AI AGENT NOTES:
 *   - Preserve all route paths, middleware order, status codes, and JSON shapes.
 *   - Never serialize raw SubscriptionRecord without sanitizeSubscriptionForClient.
 *   - Never accept unsigned webhooks or MockPaymentProvider on /api/billing/webhook.
 * ============================================================
 */

import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createRequireAuthorizedTenant,
  getAuthorizedTenantId,
} from '../middleware/requireAuthorizedTenant.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  INVALID_REDIRECT_URL_CODE,
  resolveCheckoutNotifyUrl,
  resolveOptionalCheckoutRedirectUrl,
  type CheckoutUrlConfig,
} from '../http/checkoutUrls.ts';
import { canManageBilling } from '../../lib/roles.ts';
import {
  MockPaymentProvider,
  resolvePaymentProvider as defaultResolvePaymentProvider,
  type DossierProfile,
  type PaymentGatewayService,
  type IPaymentProvider,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  SubscriptionStore,
  sanitizeSubscriptionForClient,
} from '../../services/billing/SubscriptionStore.ts';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';
import {
  PLAN_CATALOG,
  isPaidPlanTier,
  listPublicPlans,
  calculateVatBreakdownZar,
} from '../../services/billing/planCatalog.ts';
import { isPlanTier } from '../../services/billing/types.ts';
import { SubscriptionWebhookProcessor } from '../../services/billing/SubscriptionWebhookProcessor.ts';
import { BillingEntitlementResolver } from '../../services/billing/BillingEntitlementResolver.ts';
import {
  createMockPaymentCompleteHandler,
  isMockPaymentCompleteEnabled,
} from './billingMockCompleteRoute.ts';

import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

export interface BillingAuditLogService {
  logEvent(event: AuditLogInput): Promise<unknown>;
}

export interface BillingRouterDeps {
  getDb: () => any;
  getPaymentGatewayService: (db: any) => PaymentGatewayService | null;
  getAuditLogService: () => BillingAuditLogService;
  billingLimiter: RequestHandler;
  requireAuth: (options?: { structuredErrors?: boolean }) => RequestHandler;
  adminRequireRole: (roles: string[]) => RequestHandler;
  requireDbInitialized: RequestHandler;
  getPort: () => number | string;
  getEnv?: () => NodeJS.ProcessEnv;
  resolvePaymentProvider?: (env?: NodeJS.ProcessEnv) => IPaymentProvider | null;
  webhookTimeoutMs?: number;
  entitlementTimeoutMs?: number;
}

export function createBillingRouter(deps: BillingRouterDeps): Router {
  const router = Router();
  const billingRouterLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many billing requests. Please try again later.' },
    validate: { trustProxy: false, forwardedHeader: false },
  });
  router.use(billingRouterLimiter);
  const getEnv = deps.getEnv ?? (() => process.env);
  const resolvePaymentProvider = deps.resolvePaymentProvider ?? defaultResolvePaymentProvider;
  const webhookTimeoutMs = deps.webhookTimeoutMs ?? 10000;
  const entitlementTimeoutMs = deps.entitlementTimeoutMs ?? 5000;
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

  const requireBillingManagementPermission: RequestHandler = (req, res, next) => {
    const authReq = req as AuthedRequest;
    const identity = authReq.auth?.identity;
    const rawRole = identity?.role ?? null;
    const tokenPermissions = Array.isArray(authReq.auth?.decodedToken?.permissions)
      ? (authReq.auth.decodedToken.permissions as string[])
      : undefined;

    if (!identity?.isSuperAdmin && !canManageBilling(rawRole, tokenPermissions)) {
      res.status(403).json({ error: 'Billing management permission required', code: 'BILLING_FORBIDDEN' });
      return;
    }
    next();
  };

  const requireBillingTenant = createRequireAuthorizedTenant({
    extractRequestedTenant: (req) =>
      (typeof req.body?.tenantId === 'string' && req.body.tenantId.trim()) ||
      (typeof req.query?.tenantId === 'string' && req.query.tenantId.trim()) ||
      '',
    trimClaimTenant: false,
    trimRequestedTenant: true,
    validateRequestedBeforeCrossTenant: false,
    formatError: (failure) => {
      if (failure.reason === 'cross_tenant') {
        return { status: 403, body: { error: 'Cross-tenant billing access denied', code: 'TENANT_MISMATCH' } };
      }
      return { status: 403, body: { error: 'Tenant context required', code: 'TENANT_REQUIRED' } };
    },
  });

  const requireSubscriptionCheckoutTenant: RequestHandler = (req, res, next) => {
    if (req.body?.planId === undefined) {
      next();
      return;
    }
    requireBillingManagementPermission(req, res, () => {
      requireBillingTenant(req, res, next);
    });
  };

  // 1. Checkout session initialization (Recurring SaaS subscriptions + Single-parcel dossiers)
  router.post(
    '/api/billing/create-checkout-session',
    deps.billingLimiter,
    deps.requireAuth({ structuredErrors: true }),
    deps.requireDbInitialized,
    requireSubscriptionCheckoutTenant,
    async (req: Request, res: Response) => {
      const db = deps.getDb()!;

      const body = req.body || {};
      const authReq = req as AuthedRequest;
      const uid = authReq.auth?.identity?.uid || authReq.auth?.decodedToken?.uid;
      const buyerEmail =
        authReq.auth?.identity?.email ||
        authReq.auth?.decodedToken?.email ||
        body.buyerEmail ||
        'buyer@capewise.co.za';

      // Recurring workspace subscription checkout flow (planId: 'pro' | 'team' | 'enterprise')
      if (body.planId !== undefined) {
        const tenantId = getAuthorizedTenantId(res);

        if (!isPaidPlanTier(body.planId)) {
          return res.status(400).json({
            error: 'Invalid subscription plan tier. Choose pro, team, or enterprise.',
            code: 'INVALID_PLAN_TIER',
          });
        }

        const provider = resolvePaymentProvider(getEnv());
        if (!provider) {
          return res.status(503).json({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
        }

        const checkoutUrlConfig = buildCheckoutUrlConfig();
        const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
          body.returnUrl,
          '/app/settings?tab=billing&billing=success',
          checkoutUrlConfig,
        );
        if (!validatedReturnUrl.ok) {
          return res.status(400).json({
            error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }
        const validatedCancelUrl = resolveOptionalCheckoutRedirectUrl(
          body.cancelUrl,
          '/app/settings?tab=billing&billing=cancelled',
          checkoutUrlConfig,
        );
        if (!validatedCancelUrl.ok) {
          return res.status(400).json({
            error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }
        const returnUrl = validatedReturnUrl.url;
        const cancelUrl = validatedCancelUrl.url;
        const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

        try {
          const paymentService = deps.getPaymentGatewayService(db);
          if (!paymentService) {
            return res.status(503).json({
              error: 'Payment gateway not configured',
              code: 'PSP_NOT_CONFIGURED',
            });
          }
          const subStore = new SubscriptionStore({ db });
          const existingSub = await subStore.getSubscription(tenantId).catch(() => null);
          if (existingSub?.gatewaySubscriptionToken) {
            await subStore.recordPendingPlanReplacement(
              tenantId,
              body.planId,
              existingSub.gatewaySubscriptionToken,
            );
          }
          const session = await paymentService.createSubscriptionCheckoutSession({
            planId: body.planId,
            tenantId,
            userId: String(uid || ''),
            buyerEmail: String(buyerEmail),
            returnUrl,
            cancelUrl,
            notifyUrl,
          });

          return res.json(session);
        } catch (err: any) {
          if (err?.message === 'PSP_NOT_CONFIGURED') {
            return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
          }
          console.error('[Billing] Failed to create subscription checkout session:', err);
          return sendSafeError(res, err, { message: 'Failed to create subscription checkout session' });
        }
      }

      // Legacy single-parcel dossier checkout flow
      const {
        profile = 'TIER_1_FACTUAL',
        erfNumber = 'Unknown',
        suburb = 'Cape Town',
        sg26,
        returnUrl: rawReturnUrl,
        cancelUrl: rawCancelUrl,
      } = body;

      const checkoutUrlConfig = buildCheckoutUrlConfig();
      const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
        rawReturnUrl,
        '/app/map',
        checkoutUrlConfig,
      );
      if (!validatedReturnUrl.ok) {
        return res.status(400).json({
          error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
          code: INVALID_REDIRECT_URL_CODE,
        });
      }
      const validatedCancelUrl = resolveOptionalCheckoutRedirectUrl(
        rawCancelUrl,
        '/app/map',
        checkoutUrlConfig,
      );
      if (!validatedCancelUrl.ok) {
        return res.status(400).json({
          error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
          code: INVALID_REDIRECT_URL_CODE,
        });
      }
      const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

      try {
        const paymentService = deps.getPaymentGatewayService(db);
        if (!paymentService) {
          return res.status(503).json({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
        }
        const session = await paymentService.createCheckoutSession({
          profile: profile as DossierProfile,
          erfNumber: String(erfNumber),
          suburb: String(suburb),
          buyerEmail,
          uid,
          sg26: sg26 ? String(sg26) : undefined,
          returnUrl: validatedReturnUrl.url,
          cancelUrl: validatedCancelUrl.url,
          notifyUrl,
        });

        return res.json({
          sessionId: session.sessionId,
          checkoutUrl: session.checkoutUrl,
          amountZar: session.amountZar,
          currency: session.currency,
          profile: session.profile,
          isUpgrade: session.isUpgrade,
          isMock: session.isMock ?? false,
        });
      } catch (err: any) {
        if (err?.message === 'PSP_NOT_CONFIGURED') {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }
        console.error('[Billing] Failed to create checkout session:', err);
        return sendSafeError(res, err, { message: 'Failed to create checkout session' });
      }
    },
  );

  // 2. Incoming PSP Webhook (PayFast ITN: recurring subscriptions & single-parcel dossiers)
  router.post('/api/billing/webhook', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }

    const payload = req.body;
    if (!payload || Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'Missing webhook payload' });
    }

    try {
      const paymentService = deps.getPaymentGatewayService(db);
      if (!paymentService) {
        return res.status(503).json({
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        });
      }
      // MockPaymentProvider.verifyWebhook accepts any payload, so a webhook is
      // only verifiable against a real PSP. Without one this route must fail
      // closed instead of writing entitlement records from anonymous requests.
      const provider = (paymentService as any).provider;
      if (!provider || provider instanceof MockPaymentProvider) {
        return res.status(503).json({
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        });
      }
      const isValid = await paymentService.verifyWebhookSignature(req.headers, payload);
      if (!isValid) {
        return res.status(400).json({ error: 'Invalid payment signature' });
      }

      const isSubscriptionWebhook =
        payload.custom_str3 === 'subscription' ||
        String(payload.subscription_type || '') === '1' ||
        (typeof payload.custom_str1 === 'string' && isPlanTier(payload.custom_str2));

      if (isSubscriptionWebhook) {
        const tenantId = String(payload.custom_str1 || payload.tenantId || '').trim();
        const planId = payload.custom_str2 || payload.planId;
        const gatewayPaymentId = String(
          payload.pf_payment_id || payload.m_payment_id || payload.pspReference || '',
        ).trim();
        const rawStatus = String(payload.payment_status || payload.status || 'FAILED').toUpperCase();
        const normalizedStatus =
          rawStatus === 'COMPLETE' ? 'COMPLETE' : rawStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';

        const processor = new SubscriptionWebhookProcessor({
          db,
          cancelPriorSubscription:
            typeof provider.cancelSubscription === 'function'
              ? async (priorToken: string) => provider.cancelSubscription!({ token: priorToken })
              : undefined,
        });
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const subResult = await Promise.race([
          processor.process({
            tenantId,
            planId,
            gatewayPaymentId,
            gatewayId: provider.name || 'payfast',
            status: normalizedStatus,
            amountZar: Number(payload.amount_gross || payload.amountZar || 0),
            subscriptionToken: typeof payload.token === 'string' ? payload.token : null,
          }),
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), webhookTimeoutMs);
          }),
        ]).finally(() => {
          if (timeoutId) clearTimeout(timeoutId);
        });

        if (!subResult.success && subResult.message === 'INVALID_PLAN_TIER') {
          return res.status(400).json({ error: 'Invalid subscription plan tier', code: 'INVALID_PLAN_TIER' });
        }

        return res.status(200).json({
          received: true,
          success: subResult.success,
          alreadyProcessed: subResult.alreadyProcessed,
          subscription: subResult.subscription,
          invoiceNumber: subResult.transaction?.invoiceNumber,
        });
      }

      const pspReference =
        payload.m_payment_id || payload.pspReference || payload.pf_payment_id || `pf_${Date.now()}`;
      const amountZar = Number(payload.amount_gross || payload.amountZar || 199);
      const status =
        payload.payment_status === 'COMPLETE' || payload.status === 'COMPLETE'
          ? 'COMPLETE'
          : payload.status || 'FAILED';
      const buyerEmail = payload.email_address || payload.buyerEmail || 'buyer@example.com';
      const custom_str1 = payload.custom_str1 || payload.uid;
      const custom_str2 = payload.custom_str2 || payload.sg26;
      const custom_str3 = payload.custom_str3 || payload.profile || 'TIER_1_FACTUAL';

      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        paymentService.processWebhookPayment({
          pspReference,
          sessionId: payload.sessionId || pspReference,
          amountZar,
          status: status as any,
          buyerEmail,
          uid: custom_str1,
          sg26: custom_str2,
          erfNumber: payload.item_name || 'Parcel',
          suburb: 'Cape Town',
          profile: custom_str3 as DossierProfile,
        }),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), webhookTimeoutMs);
        }),
      ]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
      });

      return res.status(200).json({
        received: true,
        success: result.success,
        alreadyProcessed: result.alreadyProcessed,
        entitlementToken: result.entitlementToken,
      });
    } catch (err) {
      console.error('[Billing] Webhook error:', err);
      return sendSafeError(res, err, { message: 'Failed to process webhook' });
    }
  });

  // 3. Query parcel entitlement status (24-hour per-parcel token or active workspace subscription)
  router.get(
    '/api/billing/entitlements/status',
    deps.requireAuth({ structuredErrors: true }),
    async (req: Request, res: Response) => {
      const db = deps.getDb();
      if (!db) {
        return res.status(500).json({ error: 'Database not initialized' });
      }

      const authReq = req as AuthedRequest;
      const uid = authReq.auth?.identity?.uid || authReq.auth?.decodedToken?.uid;
      const buyerEmail = authReq.auth?.identity?.email || authReq.auth?.decodedToken?.email;
      const tenantId = authReq.auth?.identity?.tenantId;
      const isSuperAdmin = Boolean(
        authReq.auth?.identity?.isSuperAdmin || authReq.auth?.identity?.role === 'super_admin',
      );
      const sg26 = String(req.query.sg26 || '');
      const profile = (req.query.profile as DossierProfile) || 'TIER_1_FACTUAL';

      if (!sg26) {
        return res.status(400).json({ error: 'sg26 query parameter is required' });
      }

      try {
        const paymentService = deps.getPaymentGatewayService(db);
        if (!paymentService) {
          return res.status(503).json({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
        }

        const rawToken = req.headers['x-capewise-entitlement-token'] ?? req.query.token;
        const token = typeof rawToken === 'string' ? rawToken.trim() : '';
        const subStore = new SubscriptionStore({ db });

        const withFirestoreTimeout = <T>(promise: Promise<T>): Promise<T> => {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          return Promise.race([
            promise,
            new Promise<never>((_, reject) => {
              timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), entitlementTimeoutMs);
            }),
          ]).finally(() => {
            if (timeoutId) clearTimeout(timeoutId);
          });
        };

        const resolver = new BillingEntitlementResolver({
          verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
          checkCommercialTransaction: (params) => withFirestoreTimeout(paymentService.checkEntitlement(params)),
          getSubscription: (tId) => withFirestoreTimeout(subStore.getSubscription(tId)),
        });

        const result = await resolver.resolve({
          uid,
          buyerEmail,
          tenantId,
          isSuperAdmin,
          sg26,
          profile,
          token,
        });

        return res.json(result);
      } catch (err: any) {
        if (err?.message === 'FIRESTORE_TIMEOUT') {
          return res.status(503).json({
            error: 'Entitlement store unavailable',
            code: 'ENTITLEMENT_STORE_UNAVAILABLE',
          });
        }
        console.error('[Billing] Failed to query entitlement status:', err);
        return sendSafeError(res, err, { message: 'Failed to query entitlement status' });
      }
    },
  );

  // 4. Mock payment completion (dev/test offline bypass — non-production mock mode only)
  if (isMockPaymentCompleteEnabled(getEnv())) {
    router.post(
      '/api/billing/mock-complete',
      deps.requireAuth({ structuredErrors: true }),
      createMockPaymentCompleteHandler({
        getDb: deps.getDb,
        getPaymentGatewayService: deps.getPaymentGatewayService,
        getEnv,
      }),
    );
  }

  // 5. Query current tenant subscription state, live seat usage, and plan catalog
  router.get(
    '/api/billing/subscription',
    deps.billingLimiter,
    deps.requireAuth(),
    deps.requireDbInitialized,
    requireBillingTenant,
    async (_req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      try {
        const subStore = new SubscriptionStore({ db });
        const [storedSub, tenantSnap] = await Promise.all([
          subStore.getSubscription(tenantId),
          db.collection('tenants').doc(tenantId).get(),
        ]);

        const tenantData = tenantSnap.exists ? tenantSnap.data() || {} : {};
        const planId = storedSub?.planId && isPlanTier(storedSub.planId) ? storedSub.planId : 'free';
        const plan = PLAN_CATALOG[planId];

        const subscription = storedSub
          ? sanitizeSubscriptionForClient({
              ...storedSub,
              maxUsers: storedSub.maxUsers ?? plan.maxUsers,
              monthlyPriceZar: storedSub.monthlyPriceZar ?? plan.monthlyPriceZar,
              cancelAtPeriodEnd: Boolean(storedSub.cancelAtPeriodEnd),
            })
          : {
              tenantId,
              planId: 'free' as const,
              status: 'active' as const,
              currentPeriodStart: null,
              currentPeriodEnd: null,
              exportQuota: PLAN_CATALOG.free.exportQuota,
              exportsUsed: 0,
              maxUsers: Number(tenantData.maxUsers ?? PLAN_CATALOG.free.maxUsers),
              monthlyPriceZar: 0,
              cancelAtPeriodEnd: false,
              canceledAt: null,
              hasGatewayMandate: false,
              updatedAt: null,
            };

        const seatUsage = {
          currentUsers: Number(tenantData.currentUsers ?? 1),
          maxUsers: Number(
            tenantData.maxUsers ?? (subscription as { maxUsers?: number })?.maxUsers ?? plan?.maxUsers,
          ),
        };

        res.json({
          subscription,
          seatUsage,
          plans: listPublicPlans(),
          pspConfigured: resolvePaymentProvider(getEnv()) !== null,
        });
      } catch (err) {
        sendSafeError(res, err);
      }
    },
  );

  // 6. List tenant-scoped VAT-ready invoices from TransactionLedger (Tenant Admin / Owner only)
  router.get(
    '/api/billing/invoices',
    deps.billingLimiter,
    deps.adminRequireRole(['tenant_admin', 'owner']),
    deps.requireDbInitialized,
    requireBillingManagementPermission,
    requireBillingTenant,
    async (_req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      try {
        const ledger = new TransactionLedger({ db });
        const rawTransactions = await ledger.listByTenant(tenantId, 50);
        const invoices = rawTransactions
          .map((tx) => {
            const vat = calculateVatBreakdownZar(tx.amountZar);
            return {
              ...tx,
              currency: tx.currency || 'ZAR',
              subtotalZar: tx.subtotalZar ?? vat.subtotalZar,
              vatZar: tx.vatZar ?? vat.vatZar,
              invoiceNumber: tx.invoiceNumber || `CW-${tx.id.slice(-8).toUpperCase()}`,
              description:
                tx.description ||
                (tx.planId
                  ? `CapeWise ${PLAN_CATALOG[tx.planId]?.name || tx.planId} Plan`
                  : 'CapeWise Subscription Payment'),
            };
          })
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

        return res.json({ invoices });
      } catch (err) {
        return sendSafeError(res, err, { message: 'Failed to list tenant invoices' });
      }
    },
  );

  // 7. Cancel recurring auto-renewal at period end (Tenant Admin / Owner only)
  router.post(
    '/api/billing/subscription/cancel',
    deps.billingLimiter,
    deps.adminRequireRole(['tenant_admin', 'owner']),
    deps.requireDbInitialized,
    requireBillingManagementPermission,
    requireBillingTenant,
    async (req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      try {
        const subStore = new SubscriptionStore({ db });
        const existing = await subStore.getSubscription(tenantId);
        if (!existing || existing.planId === 'free') {
          return res.status(400).json({
            error: 'No active paid subscription to cancel.',
            code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
          });
        }

        const token = existing.gatewaySubscriptionToken?.trim() || '';
        let requiresManualReconciliation = false;

        if (token) {
          const provider = resolvePaymentProvider(getEnv());
          if (!provider || typeof provider.cancelSubscription !== 'function') {
            return res.status(503).json({
              error: 'Payment gateway is not configured to cancel recurring mandates.',
              code: 'PSP_NOT_CONFIGURED',
            });
          }

          let pspRes;
          try {
            pspRes = await provider.cancelSubscription({ token });
          } catch (pspErr: any) {
            if (pspErr?.message === 'PSP_NOT_CONFIGURED') {
              return res.status(503).json({
                error:
                  'PayFast merchant credentials are incomplete. Cancellation aborted to prevent billing drift.',
                code: 'PSP_NOT_CONFIGURED',
              });
            }
            console.error('[Billing] Upstream PayFast cancel error:', pspErr);
            return res.status(502).json({
              error:
                'Could not reach PayFast to cancel recurring billing. Your subscription was not modified; please retry.',
              code: 'PSP_CANCEL_FAILED',
            });
          }

          if (!pspRes.success) {
            return res.status(502).json({
              error:
                pspRes.message ||
                'PayFast rejected the cancellation request. Your subscription was not modified.',
              code: 'PSP_CANCEL_FAILED',
            });
          }
        } else {
          requiresManualReconciliation = true;
        }

        const updated = await subStore.cancelSubscriptionAtPeriodEnd(tenantId, {
          requiresManualReconciliation,
        });
        const { decodedToken, identity } = (req as AuthedRequest).auth;

        try {
          await deps.getAuditLogService().logEvent({
            tenantId,
            action: 'billing.subscription.cancel_scheduled',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'subscription',
            resourceId: tenantId,
            metadata: {
              planId: existing.planId,
              currentPeriodEnd: existing.currentPeriodEnd,
              gatewayPropagated: Boolean(token),
              requiresManualReconciliation,
            },
          });
        } catch (auditErr) {
          console.warn('[Billing] Failed to log cancellation audit event:', auditErr);
        }

        return res.json({
          success: true,
          subscription: sanitizeSubscriptionForClient(updated),
          requiresManualReconciliation,
          message:
            'Auto-renewal canceled. Your plan remains active until the end of the current billing period.',
        });
      } catch (err) {
        return sendSafeError(res, err, { message: 'Failed to cancel subscription' });
      }
    },
  );

  // 8. Resume auto-renewal before currentPeriodEnd (Tenant Admin / Owner only)
  router.post(
    '/api/billing/subscription/resume',
    deps.billingLimiter,
    deps.adminRequireRole(['tenant_admin', 'owner']),
    deps.requireDbInitialized,
    requireBillingManagementPermission,
    requireBillingTenant,
    async (req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      try {
        const subStore = new SubscriptionStore({ db });
        const existing = await subStore.getSubscription(tenantId);
        if (!existing || existing.planId === 'free') {
          return res.status(400).json({
            error: 'No paid subscription found to resume.',
            code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
          });
        }

        if (!existing.cancelAtPeriodEnd) {
          return res.status(400).json({
            error: 'Auto-renewal is already active for this workspace.',
            code: 'ALREADY_ACTIVE',
          });
        }

        if (existing.currentPeriodEnd && new Date(existing.currentPeriodEnd).getTime() <= Date.now()) {
          return res.status(400).json({
            error: 'The current billing period has already ended. Please start a new subscription.',
            code: 'PERIOD_ENDED',
          });
        }

        const token = existing.gatewaySubscriptionToken?.trim() || '';
        if (token) {
          const provider = resolvePaymentProvider(getEnv());
          if (!provider || typeof provider.unpauseSubscription !== 'function') {
            return res.status(503).json({
              error: 'Payment gateway is not configured to resume recurring mandates.',
              code: 'PSP_NOT_CONFIGURED',
            });
          }

          let pspRes;
          try {
            pspRes = await provider.unpauseSubscription({ token });
          } catch (pspErr: any) {
            if (pspErr?.message === 'PSP_NOT_CONFIGURED') {
              return res.status(503).json({
                error: 'PayFast merchant credentials are incomplete.',
                code: 'PSP_NOT_CONFIGURED',
              });
            }
            console.error('[Billing] Upstream PayFast resume error:', pspErr);
            return res.status(502).json({
              error: 'Could not reach PayFast to resume auto-renewal. Please retry.',
              code: 'PSP_RESUME_FAILED',
            });
          }

          if (!pspRes.success) {
            return res.status(502).json({
              error: pspRes.message || 'PayFast rejected the resume request.',
              code: 'PSP_RESUME_FAILED',
            });
          }
        }

        const updated = await subStore.resumeSubscription(tenantId);
        const { decodedToken, identity } = (req as AuthedRequest).auth;

        try {
          await deps.getAuditLogService().logEvent({
            tenantId,
            action: 'billing.subscription.resumed',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'subscription',
            resourceId: tenantId,
            metadata: {
              planId: existing.planId,
              currentPeriodEnd: existing.currentPeriodEnd,
              gatewayPropagated: Boolean(token),
            },
          });
        } catch (auditErr) {
          console.warn('[Billing] Failed to log resume audit event:', auditErr);
        }

        return res.json({
          success: true,
          subscription: sanitizeSubscriptionForClient(updated),
          message:
            'Auto-renewal resumed. Your workspace plan will renew automatically at the next billing date.',
        });
      } catch (err) {
        return sendSafeError(res, err, { message: 'Failed to resume subscription' });
      }
    },
  );

  // 9. Paid-to-paid plan upgrade / downgrade (Tenant Admin / Owner only)
  router.post(
    '/api/billing/subscription/change-plan',
    deps.billingLimiter,
    deps.adminRequireRole(['tenant_admin', 'owner']),
    deps.requireDbInitialized,
    requireBillingManagementPermission,
    requireBillingTenant,
    async (req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      const body = req.body || {};
      if (!isPaidPlanTier(body.planId)) {
        return res.status(400).json({
          error: 'Invalid target plan tier. Choose pro, team, or enterprise.',
          code: 'INVALID_PLAN_TIER',
        });
      }

      const targetPlan = PLAN_CATALOG[body.planId];

      try {
        const subStore = new SubscriptionStore({ db });
        const [existing, tenantSnap] = await Promise.all([
          subStore.getSubscription(tenantId),
          db.collection('tenants').doc(tenantId).get(),
        ]);

        const currentPlanId = existing?.planId && isPlanTier(existing.planId) ? existing.planId : 'free';
        if (currentPlanId === targetPlan.id && existing?.status === 'active') {
          return res.status(400).json({
            error: `Workspace is already on the ${targetPlan.name} plan.`,
            code: 'SAME_PLAN',
          });
        }

        const currentPlan = PLAN_CATALOG[currentPlanId];
        const direction: 'upgrade' | 'downgrade' =
          targetPlan.monthlyPriceZar < currentPlan.monthlyPriceZar ? 'downgrade' : 'upgrade';

        // Enforce active workspace seat limit before downgrading
        const tenantData = tenantSnap.exists ? tenantSnap.data() || {} : {};
        const currentUsers = Number(tenantData.currentUsers ?? 1);
        if (currentUsers > targetPlan.maxUsers) {
          const seatsToFree = currentUsers - targetPlan.maxUsers;
          return res.status(409).json({
            error: `Cannot switch to ${targetPlan.name} (${targetPlan.maxUsers} seats max) while ${currentUsers} workspace seats are active. Remove at least ${seatsToFree} member${seatsToFree === 1 ? '' : 's'} first.`,
            code: 'SEAT_LIMIT_EXCEEDED',
            currentUsers,
            targetMaxUsers: targetPlan.maxUsers,
            seatsToFree,
          });
        }

        const provider = resolvePaymentProvider(getEnv());
        if (!provider) {
          return res.status(503).json({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
        }

        const { decodedToken, identity } = (req as AuthedRequest).auth;
        const existingToken = existing?.gatewaySubscriptionToken?.trim() || '';

        // Path A: In-place PayFast recurring mandate update when an active paid mandate token exists
        if (
          existing &&
          existing.planId !== 'free' &&
          existing.status === 'active' &&
          existingToken &&
          typeof provider.updateSubscriptionAmount === 'function'
        ) {
          let pspRes;
          try {
            pspRes = await provider.updateSubscriptionAmount({
              token: existingToken,
              amountZar: targetPlan.monthlyPriceZar,
            });
          } catch (pspErr: any) {
            if (pspErr?.message === 'PSP_NOT_CONFIGURED') {
              return res.status(503).json({
                error: 'PayFast merchant credentials are incomplete.',
                code: 'PSP_NOT_CONFIGURED',
              });
            }
            console.error('[Billing] Upstream PayFast update error:', pspErr);
            return res.status(502).json({
              error: 'Could not reach PayFast to update your recurring mandate. Your plan was not changed.',
              code: 'PSP_UPDATE_FAILED',
            });
          }

          if (!pspRes.success) {
            return res.status(502).json({
              error: pspRes.message || 'PayFast rejected the recurring plan update.',
              code: 'PSP_UPDATE_FAILED',
            });
          }

          const updated = await subStore.updateSubscriptionPlan(tenantId, targetPlan.id);

          try {
            await deps.getAuditLogService().logEvent({
              tenantId,
              action: 'billing.subscription.plan_changed',
              outcome: 'success',
              actor: {
                uid: decodedToken.uid,
                email: decodedToken.email,
                role: identity.role || undefined,
                rawIp: req.ip,
              },
              resourceType: 'subscription',
              resourceId: tenantId,
              metadata: {
                fromPlanId: currentPlanId,
                toPlanId: targetPlan.id,
                direction,
                mode: 'in_place',
                monthlyPriceZar: targetPlan.monthlyPriceZar,
                maxUsers: targetPlan.maxUsers,
                exportQuota: targetPlan.exportQuota,
              },
            });
          } catch (auditErr) {
            console.warn('[Billing] Failed to log plan change audit event:', auditErr);
          }

          return res.json({
            success: true,
            mode: 'in_place',
            direction,
            subscription: sanitizeSubscriptionForClient(updated),
            message: `Plan ${direction === 'downgrade' ? 'downgraded' : 'upgraded'} to ${targetPlan.name} (R${targetPlan.monthlyPriceZar}/mo).`,
          });
        }

        // Path B: Replacement checkout session (records prior token for automatic cleanup on COMPLETE ITN)
        const paymentService = deps.getPaymentGatewayService(db);
        if (!paymentService) {
          return res.status(503).json({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          });
        }

        const checkoutUrlConfig = buildCheckoutUrlConfig();
        const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
          body.returnUrl,
          '/app/settings?tab=billing&billing=success',
          checkoutUrlConfig,
        );
        if (!validatedReturnUrl.ok) {
          return res.status(400).json({
            error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }
        const validatedCancelUrl = resolveOptionalCheckoutRedirectUrl(
          body.cancelUrl,
          '/app/settings?tab=billing&billing=cancelled',
          checkoutUrlConfig,
        );
        if (!validatedCancelUrl.ok) {
          return res.status(400).json({
            error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
            code: INVALID_REDIRECT_URL_CODE,
          });
        }

        if (existing) {
          await subStore.recordPendingPlanReplacement(tenantId, targetPlan.id, existingToken || null);
        }

        const returnUrl = validatedReturnUrl.url;
        const cancelUrl = validatedCancelUrl.url;
        const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

        const session = await paymentService.createSubscriptionCheckoutSession({
          planId: targetPlan.id,
          tenantId,
          userId: String(decodedToken.uid || ''),
          buyerEmail: String(decodedToken.email || body.buyerEmail || 'buyer@capewise.co.za'),
          returnUrl,
          cancelUrl,
          notifyUrl,
        });

        try {
          await deps.getAuditLogService().logEvent({
            tenantId,
            action: 'billing.subscription.plan_change_initiated',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'subscription',
            resourceId: tenantId,
            metadata: {
              fromPlanId: currentPlanId,
              toPlanId: targetPlan.id,
              direction,
              mode: 'checkout',
              hasPriorToken: Boolean(existingToken),
            },
          });
        } catch (auditErr) {
          console.warn('[Billing] Failed to log plan change initiation audit event:', auditErr);
        }

        return res.json({
          success: true,
          mode: 'checkout',
          direction,
          ...session,
        });
      } catch (err: any) {
        if (err?.message === 'PSP_NOT_CONFIGURED') {
          return res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
        }
        return sendSafeError(res, err, { message: 'Failed to change subscription plan' });
      }
    },
  );

  // 10. Customer billing portal metadata (Tenant Admin / Owner only)
  router.post(
    '/api/billing/create-customer-portal',
    deps.billingLimiter,
    deps.adminRequireRole(['tenant_admin', 'owner']),
    deps.requireDbInitialized,
    requireBillingManagementPermission,
    requireBillingTenant,
    async (_req: Request, res: Response) => {
      const db = deps.getDb()!;
      const tenantId = getAuthorizedTenantId(res);

      try {
        const subStore = new SubscriptionStore({ db });
        const ledger = new TransactionLedger({ db });
        const [subscription, invoices] = await Promise.all([
          subStore.getSubscription(tenantId),
          ledger.listByTenant(tenantId, 20),
        ]);

        return res.json({
          portalUrl: '/app/settings?tab=billing',
          subscription: sanitizeSubscriptionForClient(subscription),
          invoicesCount: invoices.length,
          capabilities: {
            canUpgrade: true,
            canCancel: Boolean(
              subscription && subscription.planId !== 'free' && !subscription.cancelAtPeriodEnd,
            ),
            canDownloadInvoices: true,
          },
        });
      } catch (err) {
        return sendSafeError(res, err, { message: 'Failed to initialize billing portal' });
      }
    },
  );

  return router;
}
