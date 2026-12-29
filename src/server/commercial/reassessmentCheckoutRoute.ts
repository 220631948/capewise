/**
 * ============================================================
 * FILE: src/server/commercial/reassessmentCheckoutRoute.ts
 * PURPOSE:
 *   Express handler for POST /api/commercial/checkout/reassessment.
 *   Validates seal existence, staleness under StatutoryCurrencyService,
 *   absence of prior supersession, and allowlisted redirect URLs, then
 *   creates a strictly server-priced R99 reassessment checkout session.
 *
 * RESPONSIBILITIES:
 *   - Reject client-supplied pricing overrides (amountZar / price).
 *   - Validate seal identifier, buyer email, and allowlisted return/cancel URLs.
 *   - Verify seal exists in ReportSealStore, is stale, and is not already superseded.
 *   - Create server-priced R99 TIER_REASSESSMENT checkout session with supersedesSealId.
 *
 * ARCHITECTURE ROLE:
 *   Public commercial reassessment checkout handler mounted behind planningLimiter in server.ts.
 *
 * KEY ELEMENTS:
 *   - ReassessmentCheckoutDeps
 *   - isValidBuyerEmail
 *   - handleReassessmentCheckout
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ../../services/commercial/PaymentGatewayService
 *   - ../../services/reports/ReportSealStore
 *   - ../../services/reports/ReportVerificationService
 *   - ../../services/permitwise/StatutoryCurrencyService
 *   - ../http/checkoutUrls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created server-authoritative R99 reassessment checkout route handler.
 *   - 2026-12-29: Replaced polynomial email regex with linear-time isValidBuyerEmail validation to prevent ReDoS.
 * ============================================================
 */

import type { Request, Response } from 'express';
import type { PaymentGatewayService } from '../../services/commercial/PaymentGatewayService.ts';
import type { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';
import {
  evaluateStatutoryCurrency,
  isValidSealIdentifier,
  normalizeSealIdentifier,
} from '../../services/reports/ReportVerificationService.ts';
import { StatutoryCurrencyService } from '../../services/permitwise/StatutoryCurrencyService.ts';
import {
  INVALID_REDIRECT_URL_CODE,
  getCheckoutUrlConfigFromEnv,
  resolveCheckoutNotifyUrl,
  validateCheckoutRedirectUrl,
  type CheckoutUrlConfig,
} from '../http/checkoutUrls.ts';

export interface ReassessmentCheckoutDeps {
  port?: number;
  checkoutUrlConfig?: CheckoutUrlConfig;
  getGateway: () => PaymentGatewayService | null;
  getSealStore: () => ReportSealStore | null;
  getSealFallback?: (sealIdOrShortCode: string) => Promise<ReportSealRecord | null>;
}

const MAX_BUYER_EMAIL_LENGTH = 254;

/**
 * Linear-time email format check without backtracking regular expressions.
 */
export function isValidBuyerEmail(email: string): boolean {
  if (email.length === 0 || email.length > MAX_BUYER_EMAIL_LENGTH) {
    return false;
  }
  for (let i = 0; i < email.length; i += 1) {
    const code = email.charCodeAt(i);
    if (code <= 32 || code === 127) {
      return false;
    }
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  if (dotIndex <= 0 || dotIndex === domain.length - 1) {
    return false;
  }
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => label.length > 0);
}

export async function handleReassessmentCheckout(
  req: Pick<Request, 'body'>,
  res: Pick<Response, 'status' | 'json'>,
  deps: ReassessmentCheckoutDeps
): Promise<void> {
  const body = (req.body || {}) as Record<string, unknown>;

  if (body.amountZar !== undefined || body.price !== undefined || body.amount !== undefined) {
    res.status(400).json({
      error: 'Reassessment pricing is determined by the server and cannot be supplied by the client.',
      code: 'CLIENT_PRICE_NOT_ALLOWED',
    });
    return;
  }

  const rawSealId = typeof body.sealId === 'string' ? body.sealId.trim() : '';
  const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim() : '';
  const returnUrl = typeof body.returnUrl === 'string' ? body.returnUrl.trim() : '';
  const cancelUrl = typeof body.cancelUrl === 'string' ? body.cancelUrl.trim() : '';

  if (!rawSealId || !buyerEmail || !returnUrl || !cancelUrl) {
    res.status(400).json({
      error: 'Missing required reassessment checkout fields (sealId, buyerEmail, returnUrl, cancelUrl).',
      code: 'MISSING_CHECKOUT_FIELDS',
    });
    return;
  }

  if (!isValidSealIdentifier(rawSealId)) {
    res.status(400).json({
      error: 'A valid SHA-256 digest (64 hex characters) or CW-XXXXXXXX shortcode is required.',
      code: 'INVALID_SEAL_IDENTIFIER',
    });
    return;
  }

  if (!isValidBuyerEmail(buyerEmail)) {
    res.status(400).json({
      error: 'Please enter a valid email address for your refreshed dossier receipt.',
      code: 'INVALID_BUYER_EMAIL',
    });
    return;
  }

  const checkoutUrlConfig = deps.checkoutUrlConfig ?? getCheckoutUrlConfigFromEnv(deps.port);
  const validatedReturnUrl = validateCheckoutRedirectUrl(returnUrl, checkoutUrlConfig);
  if (!validatedReturnUrl.ok) {
    res.status(400).json({
      error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
      code: INVALID_REDIRECT_URL_CODE,
    });
    return;
  }

  const validatedCancelUrl = validateCheckoutRedirectUrl(cancelUrl, checkoutUrlConfig);
  if (!validatedCancelUrl.ok) {
    res.status(400).json({
      error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
      code: INVALID_REDIRECT_URL_CODE,
    });
    return;
  }

  const normalized = normalizeSealIdentifier(rawSealId);
  if (!normalized) {
    res.status(400).json({
      error: 'Invalid seal identifier format.',
      code: 'INVALID_SEAL_IDENTIFIER',
    });
    return;
  }

  const sealStore = deps.getSealStore();
  if (!sealStore && !deps.getSealFallback) {
    res.status(503).json({
      error: 'Seal ledger is currently unavailable.',
      code: 'SEAL_STORE_UNAVAILABLE',
    });
    return;
  }

  let sealRecord: ReportSealRecord | null = null;
  if (sealStore) {
    sealRecord = await sealStore.getSealByIdOrShortCode(normalized.value);
  }
  if (!sealRecord && deps.getSealFallback) {
    sealRecord = await deps.getSealFallback(normalized.value);
  }

  if (!sealRecord) {
    res.status(404).json({
      error: 'The requested dossier seal was not found in the registry.',
      code: 'SEAL_NOT_FOUND',
    });
    return;
  }

  // Check if already superseded before creating any payment session
  const supersedingSeal = sealStore ? await sealStore.getSupersedingSeal(sealRecord.id) : null;
  const supersededBySealId =
    supersedingSeal?.shortCode || supersedingSeal?.id || sealRecord.supersededBySealId;

  if (supersededBySealId) {
    res.status(409).json({
      error: 'This dossier has already been superseded by a newer verified seal.',
      code: 'SEAL_ALREADY_SUPERSEDED',
      supersededBySealId,
    });
    return;
  }

  // Evaluate statutory currency to ensure only stale seals can enter reassessment checkout
  const effectiveStore =
    sealStore ??
    ({
      getSealByIdOrShortCode: async () => sealRecord,
      getSupersedingSeal: async () => null,
    } as unknown as ReportSealStore);

  const currencyReport = await StatutoryCurrencyService.evaluateCurrency(
    {
      sg26: sealRecord.parcelId || 'UNKNOWN',
      zoningCode: sealRecord.zoningCode,
      sealedAt: sealRecord.generatedAt,
      sealId: sealRecord.id,
      assessedSchemeVersion: sealRecord.statutorySchemeVersion,
    },
    effectiveStore
  );

  const evaluatedCurrency = evaluateStatutoryCurrency(sealRecord.generatedAt, {
    zoningCode: sealRecord.zoningCode,
    assessedSchemeVersion: sealRecord.statutorySchemeVersion,
    currencyReport,
  });

  if (evaluatedCurrency.schemeCurrent) {
    res.status(409).json({
      error: 'This dossier is already current under the active municipal planning scheme.',
      code: 'SEAL_ALREADY_CURRENT',
    });
    return;
  }

  const gateway = deps.getGateway();
  if (!gateway) {
    res.status(503).json({
      error: 'Payment gateway not configured',
      code: 'PSP_NOT_CONFIGURED',
    });
    return;
  }

  const notifyUrl = resolveCheckoutNotifyUrl('/api/commercial/webhook/payment', checkoutUrlConfig);

  const session = await gateway.createCheckoutSession({
    profile: 'TIER_REASSESSMENT',
    erfNumber: sealRecord.erfNumber,
    suburb: sealRecord.allotmentArea,
    buyerEmail,
    returnUrl: validatedReturnUrl.url,
    cancelUrl: validatedCancelUrl.url,
    notifyUrl,
    sg26: sealRecord.parcelId,
    supersedesSealId: sealRecord.id,
  });

  res.status(200).json({
    ...session,
    supersedesSealId: sealRecord.id,
    supersedesShortCode: sealRecord.shortCode,
  });
}
