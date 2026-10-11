/**
 * ============================================================
 * FILE: src/services/billing/PaymentGateway.ts
 * PURPOSE:
 *   Re-export port interface and types for provider-agnostic PaymentGateway.
 * ============================================================
 */
export type {
  PaymentGateway,
  PaymentGatewayId,
  CheckoutParams,
  CheckoutResult,
  WebhookVerificationResult,
} from './types.js';
