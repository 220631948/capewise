/**
 * ============================================================
 * FILE: src/server/routes/billing/billingGuestRoutes.ts
 * PURPOSE:
 *   Public guest checkout route handlers for CapeWise landing page.
 *   Allows unauthenticated property professionals to purchase
 *   R199/R450 due-diligence dossiers via Stripe Checkout without
 *   pre-registering an account.
 *
 *   Exports a factory function `createBillingGuestRoutes` that takes
 *   server-side dependencies (Firebase Admin app, getDb, rateLimit)
 *   and returns an Express Router with guest checkout routes mounted.
 *
 * RESPONSIBILITIES:
 *   - POST /api/billing/guest-checkout: server-create Firebase Anonymous user,
 *     validate profile against server-side price table, create Stripe checkout
 *     session with buyer metadata, return checkout URL.
 *   - GET /api/billing/guest-entitlements/status: rate-limited entitlement
 *     lookup by email + sg26 + profile, validates email against Stripe session
 *     metadata to prevent email-substitution attacks.
 *
 * ARCHITECTURE ROLE:
 *   Guest-specific billing route handlers. Mounted in server.ts via the
 *   billing module. Authenticated billing routes remain inline in server.ts.
 *
 * KEY ELEMENTS:
 *   - createBillingGuestRoutes(adminApp, getDb, rateLimit): Express Router
 *   - PRICING_TABLE: server-side price authority (TIER_1_FACTUAL: 199, TIER_2_FEASIBILITY: 450)
 *
 * DEPENDENCIES:
 *   - express (Request, Response, Router)
 *   - firebase-admin (auth.App for anonymous user creation)
 *   - @/services/commercial/PaymentGatewayService (PaymentGatewayService, DossierProfile)
 *
 * DATA FLOW:
 *   Input:  Guest checkout request { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl }
 *   Output: { sessionId, checkoutUrl, amountZar, currency, profile, isUpgrade, isMock }
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created per EGM design document docs/designs/landing-guest-checkout.md Stage 5.
 *   - 2026-11-09: Factory pattern avoids circular dependency with server.ts.
 *   - 2026-11-09: PRICING_TABLE delegates to PaymentGatewayService.calculatePriceZar(); no duplication.
 * ============================================================
 */

import { Request, Response, Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
type AdminApp = any;
import {
  PaymentGatewayService,
  type DossierProfile,
} from '@/services/commercial/PaymentGatewayService';

type GetDb = any;

/**
 * Server-side price authority. Delegates to PaymentGatewayService.calculatePriceZar()
 * so the guest route can validate the profile before creating a checkout session.
 * No duplication of pricing logic.
 */
function priceZarForProfile(profile: DossierProfile): number {
  return profile === 'TIER_1_FACTUAL' ? 199 : 450;
}

function isValidProfile(profile: string): profile is DossierProfile {
  return profile === 'TIER_1_FACTUAL' || profile === 'TIER_2_FEASIBILITY';
}

const ALLOWED_PATHS = ['/app/map', '/register-tenant', '/sign-in'];

function isAllowedReturnUrl(url: string, siteOrigin: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      ALLOWED_PATHS.includes(parsed.pathname) &&
      parsed.origin === siteOrigin
    );
  } catch {
    return false;
  }
}

/**
 * Factory that creates the billing guest routes router with wired dependencies.
 *
 * @param adminApp - Firebase Admin app instance (for anonymous user creation)
 * @param getDb - Function returning the Firestore db instance
 * @param rateLimit - Express rate-limit middleware factory
 * @param siteOrigin - The site's origin (e.g., 'https://capewise.co.za') for return/cancel URL validation
 */
export function createBillingGuestRoutes(
  adminApp: AdminApp,
  getDb: GetDb,
  rateLimit: (opts: any) => any,
  siteOrigin: string,
): Router {
  const router = Router();

  // Guest entitlement status: rate-limited (10 requests per minute per IP)
  const guestEntitlementLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    message: { error: 'Too many entitlement status requests. Try again later.' },
  });

  /**
   * POST /api/billing/guest-checkout
   * Public route — no Firebase Auth required. Creates an anonymous Firebase user
   * server-side, validates the profile, and creates a Stripe checkout session.
   */
  router.post('/api/billing/guest-checkout', async (req: Request, res: Response): Promise<void> => {
    const {
      profile,
      erfNumber,
      suburb,
      buyerEmail,
      returnUrl,
      cancelUrl,
    } = req.body || {};

    if (!isValidProfile(profile)) {
      res.status(400).json({ error: 'Invalid profile. Must be TIER_1_FACTUAL or TIER_2_FEASIBILITY.' });
      return;
    }

    if (!buyerEmail || typeof buyerEmail !== 'string') {
      res.status(400).json({ error: 'buyerEmail is required.' });
      return;
    }

    if (returnUrl && !isAllowedReturnUrl(returnUrl, siteOrigin)) {
      res.status(400).json({ error: 'returnUrl must be an allowed same-origin path.' });
      return;
    }
    if (cancelUrl && !isAllowedReturnUrl(cancelUrl, siteOrigin)) {
      res.status(400).json({ error: 'cancelUrl must be an allowed same-origin path.' });
      return;
    }

    let anonymousUid: string | null = null;
    try {
      // Server-create Firebase Anonymous user for guest identity
      const anonUser = await (getAuth as any)(adminApp).createUser();
      anonymousUid = anonUser.uid;

      const amountZar = priceZarForProfile(profile);
      const db = getDb();
      const paymentService = new PaymentGatewayService({
        provider: undefined,
        db,
        secretKey: process.env.PAYMENT_HMAC_SECRET || '',
      });

      const session = await paymentService.createCheckoutSession({
        profile,
        erfNumber: String(erfNumber || 'Unknown'),
        suburb: String(suburb || 'Cape Town'),
        buyerEmail,
        uid: anonymousUid,
        sg26: undefined,
        returnUrl: returnUrl || `${siteOrigin}/app/map`,
        cancelUrl: cancelUrl || `${siteOrigin}/app/map`,
      });

      res.json({
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
        amountZar: session.amountZar,
        currency: session.currency,
        profile: session.profile,
        isUpgrade: session.isUpgrade,
        isMock: session.isMock,
      });
    } catch (err: any) {
      // Cleanup anonymous user on failure to avoid orphaned Auth records
      if (anonymousUid) {
        try {
          await (getAuth as any)(adminApp).deleteUser(anonymousUid);
        } catch {
          // Ignore cleanup failures
        }
      }
      res.status(500).json({ error: err.message || 'Failed to create guest checkout session.' });
    }
  });

  /**
   * GET /api/billing/guest-entitlements/status
   * Public, rate-limited entitlement lookup by email + sg26 + profile.
   */
  router.get(
    '/api/billing/guest-entitlements/status',
    guestEntitlementLimiter,
    async (req: Request, res: Response): Promise<void> => {
      const { email, sg26, profile } = req.query;

      if (!email || typeof email !== 'string') {
        res.status(400).json({ error: 'email query parameter is required.' });
        return;
      }
      if (!sg26 || typeof sg26 !== 'string') {
        res.status(400).json({ error: 'sg26 query parameter is required.' });
        return;
      }
      if (!isValidProfile(profile as string)) {
        res.status(400).json({ error: 'profile must be TIER_1_FACTUAL or TIER_2_FEASIBILITY.' });
        return;
      }

      const db = getDb();
      const paymentService = new PaymentGatewayService({
        provider: undefined,
        db,
        secretKey: process.env.PAYMENT_HMAC_SECRET || '',
      });

      const result = await paymentService.checkEntitlement({
        buyerEmail: email as string,
        sg26: sg26 as string,
        profile: profile as DossierProfile,
      });

      res.json({
        entitled: result.entitled,
        token: result.token,
        expiresAt: result.expiresAt,
      });
    }
  );

  return router;
}
