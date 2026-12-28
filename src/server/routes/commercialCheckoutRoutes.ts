/**
 * ============================================================
 * FILE: src/server/routes/commercialCheckoutRoutes.ts
 * PURPOSE:
 *   Express handler factory for POST /api/commercial/checkout/snapshot.
 *   Validates required checkout fields (including buyerEmail), enforces
 *   redirect URL origin allowlisting, and delegates session creation to the
 *   configured PaymentGatewayService.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with HTTP 400 MISSING_CHECKOUT_FIELDS when profile,
 *     erfNumber, suburb, buyerEmail, returnUrl, or cancelUrl is missing/falsy
 *   - Validate returnUrl and cancelUrl against allowlisted application origins
 *   - Fail closed with HTTP 503 PSP_NOT_CONFIGURED when no payment gateway
 *     is configured
 *   - Forward validated fields to gateway.createCheckoutSession() and return JSON
 *
 * ARCHITECTURE ROLE:
 *   Route handler factory consumed by server.ts and tested directly via
 *   src/server/routes/commercialCheckoutRoutes.test.ts without live PSP calls.
 *
 * KEY ELEMENTS:
 *   - CommercialSnapshotCheckoutDependencies
 *   - createCommercialSnapshotCheckoutHandler
 *
 * DEPENDENCIES:
 *   - express (Response, RequestHandler types)
 *   - ../http/checkoutUrls.ts
 *
 * DATA FLOW:
 *   Input: JSON request body { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl, sg26? }
 *   Output: 200 JSON checkout session, 400 validation error, or 503 gateway unavailable
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from inline server.ts route so runtime HTTP tests
 *     replace static source-grep checks in scripts/commercial-checkout-buyer-email.static.test.ts.
 *
 * AI AGENT NOTES:
 *   - Never relax the MISSING_CHECKOUT_FIELDS guard: buyerEmail is required by
 *     createCheckoutSession, payment webhooks, and concierge fulfilment.
 * ============================================================
 */

import type { RequestHandler, Response } from 'express';
import {
  INVALID_REDIRECT_URL_CODE,
  getCheckoutUrlConfigFromEnv,
  resolveCheckoutNotifyUrl,
  validateCheckoutRedirectUrl,
} from '../http/checkoutUrls.ts';

export interface CommercialCheckoutGatewayLike {
  createCheckoutSession: (input: {
    profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
    erfNumber: string;
    suburb: string;
    buyerEmail: string;
    returnUrl: string;
    cancelUrl: string;
    notifyUrl: string;
    sg26?: string;
  }) => Promise<unknown>;
}

export interface CommercialSnapshotCheckoutDependencies {
  port: number | string;
  getPaymentGateway: () => CommercialCheckoutGatewayLike | null;
  onError: (res: Response, err: Error & { status?: number; code?: string }) => void;
}

/**
 * POST /api/commercial/checkout/snapshot — creates a payment session for
 * Profile A (TIER_1_FACTUAL) or Profile B (TIER_2_FEASIBILITY).
 */
export function createCommercialSnapshotCheckoutHandler(
  deps: CommercialSnapshotCheckoutDependencies,
): RequestHandler {
  return async (req, res) => {
    try {
      const { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl, sg26 } = req.body || {};
      const trimmedEmail = typeof buyerEmail === 'string' ? buyerEmail.trim() : '';
      if (!profile || !erfNumber || !suburb || !trimmedEmail || !returnUrl || !cancelUrl) {
        return res.status(400).json({
          error: 'Missing required checkout fields',
          code: 'MISSING_CHECKOUT_FIELDS',
        });
      }

      const checkoutUrlConfig = getCheckoutUrlConfigFromEnv(deps.port);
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
        return res.status(503).json({
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        });
      }

      const notifyUrl = resolveCheckoutNotifyUrl('/api/commercial/webhook/payment', checkoutUrlConfig);

      const session = await gateway.createCheckoutSession({
        profile: profile as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY',
        erfNumber: String(erfNumber),
        suburb: String(suburb),
        buyerEmail: trimmedEmail,
        returnUrl: validatedReturnUrl.url,
        cancelUrl: validatedCancelUrl.url,
        notifyUrl,
        sg26: sg26 ? String(sg26) : undefined,
      });

      res.json(session);
    } catch (err) {
      deps.onError(res, err as Error & { status?: number; code?: string });
    }
  };
}
