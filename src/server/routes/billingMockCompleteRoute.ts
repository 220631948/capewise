/**
 * ============================================================
 * FILE: src/server/routes/billingMockCompleteRoute.ts
 * PURPOSE:
 *   Gate and handle POST /api/billing/mock-complete so mock payment completion
 *   is strictly limited to non-production mock-PayFast environments.
 *
 * RESPONSIBILITIES:
 *   - Evaluate whether mock payment completion is enabled from process env
 *   - Enforce defense-in-depth checks inside the handler (non-production +
 *     MockPaymentProvider active) before processing any entitlement
 *   - Register POST /api/billing/mock-complete conditionally with requireAuth
 *
 * ARCHITECTURE ROLE:
 *   Express billing route module mounted conditionally by server.ts. Prevents
 *   authenticated payment bypass in production or whenever PayFast credentials
 *   are configured.
 *
 * KEY ELEMENTS:
 *   - isMockPaymentCompleteEnabled(env)
 *   - createMockPaymentCompleteHandler(deps)
 *   - registerMockPaymentCompleteRoute(app, deps)
 *
 * DEPENDENCIES:
 *   - express (Express, Request, Response, RequestHandler)
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Authenticated POST /api/billing/mock-complete JSON payload
 *   Output: 200 { success, entitlementToken, orderId } in dev/test mock mode;
 *           404 when unmounted or 403 MOCK_PAYMENT_DISABLED if invoked directly
 *
 * CHANGE NOTES:
 *   - Created to fix CWE-489 payment bypass on /api/billing/mock-complete.
 *
 * AI AGENT NOTES:
 *   - Never relax the NODE_ENV !== 'production', MOCK_PAYFAST === 'true', or
 *     PayFast credential absence checks.
 *   - Keep error responses free of internal governance markers.
 * ============================================================
 */

import type { Express, Request, RequestHandler, Response } from 'express';
import {
  MockPaymentProvider,
  type DossierProfile,
  type PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

interface AuthenticatedBillingRequest extends Request {
  auth?: {
    uid?: string;
    email?: string;
    identity?: {
      uid?: string;
      email?: string;
    };
  };
}

export interface MockPaymentCompleteRouteDeps {
  getDb: () => unknown;
  getPaymentGatewayService: (db: unknown) => PaymentGatewayService | null;
  getEnv?: () => NodeJS.ProcessEnv;
}

export interface RegisterMockPaymentCompleteRouteDeps extends MockPaymentCompleteRouteDeps {
  authMiddleware: RequestHandler;
}

/**
 * Mock payment completion is enabled ONLY outside production, when
 * MOCK_PAYFAST=true is explicitly set, and when no PayFast merchant
 * credentials are configured.
 */
export function isMockPaymentCompleteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') {
    return false;
  }
  if (env.MOCK_PAYFAST !== 'true') {
    return false;
  }
  if (env.PAYFAST_MERCHANT_ID || env.PAYFAST_MERCHANT_KEY) {
    return false;
  }
  return true;
}

function getResolvedProvider(paymentService: PaymentGatewayService): unknown {
  return (paymentService as unknown as { provider?: unknown }).provider;
}

export function createMockPaymentCompleteHandler(
  deps: MockPaymentCompleteRouteDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    const env = deps.getEnv ? deps.getEnv() : process.env;
    if (!isMockPaymentCompleteEnabled(env)) {
      return res.status(403).json({
        error: 'Mock payment completion is disabled',
        code: 'MOCK_PAYMENT_DISABLED',
      });
    }

    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }

    const authReq = req as AuthenticatedBillingRequest;
    const {
      sessionId = `sess_${Date.now()}`,
      pspReference = `mock_pf_${Date.now()}`,
      checkoutReference,
      reference,
      sg26 = 'unknown_sg26',
      erfNumber = '1234',
      suburb = 'Cape Town',
      profile = 'TIER_1_FACTUAL',
      amountZar = 199,
    } = req.body || {};

    const uid = authReq.auth?.identity?.uid || authReq.auth?.uid;
    const buyerEmail =
      authReq.auth?.identity?.email || authReq.auth?.email || 'dev-tester@capewise.co.za';

    try {
      const paymentService = deps.getPaymentGatewayService(db);
      if (!paymentService) {
        return res.status(503).json({
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        });
      }
      const provider = getResolvedProvider(paymentService);
      if (!(provider instanceof MockPaymentProvider)) {
        return res.status(403).json({
          error: 'Mock payment completion is disabled',
          code: 'MOCK_PAYMENT_DISABLED',
        });
      }

      const resolvedCheckoutRef =
        typeof checkoutReference === 'string' && checkoutReference.trim()
          ? checkoutReference.trim()
          : typeof reference === 'string' && reference.trim()
            ? reference.trim()
            : null;

      const result = await paymentService.processWebhookPayment({
        pspReference,
        sessionId,
        checkoutReference: resolvedCheckoutRef,
        amountZar: Number(amountZar),
        status: 'COMPLETE',
        buyerEmail,
        uid,
        sg26: String(sg26),
        erfNumber: String(erfNumber),
        suburb: String(suburb),
        profile: profile as DossierProfile,
      });

      if (result.conflict || !result.success) {
        return res.status(409).json({
          success: false,
          conflict: Boolean(result.conflict),
          code: result.message || 'WEBHOOK_CONFLICT',
          error: result.message || 'Payment conflict recorded for reconciliation',
          orderId: result.orderId,
        });
      }

      return res.json({
        success: true,
        entitlementToken: result.entitlementToken,
        orderId: result.orderId,
      });
    } catch (err: unknown) {
      return sendSafeError(res, err, { message: 'Mock payment completion failed' });
    }
  };
}

export function registerMockPaymentCompleteRoute(
  app: Express,
  deps: RegisterMockPaymentCompleteRouteDeps
): boolean {
  const env = deps.getEnv ? deps.getEnv() : process.env;
  if (!isMockPaymentCompleteEnabled(env)) {
    return false;
  }
  app.post(
    '/api/billing/mock-complete',
    deps.authMiddleware,
    createMockPaymentCompleteHandler(deps)
  );
  return true;
}
