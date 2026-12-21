/**
 * ============================================================
 * FILE: scripts/billing-types.test.ts
 * PURPOSE:
 *   Test suite for Task 1: Billing types and provider-agnostic PaymentGateway port.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VALID_PLAN_TIERS,
  VALID_SUBSCRIPTION_STATUSES,
  isPlanTier,
  isSubscriptionActive,
} from '../src/services/billing/types.js';
import type {
  PlanTier,
  PaymentGateway,
  CheckoutParams,
  CheckoutResult,
  WebhookVerificationResult,
  SubscriptionStatus,
} from '../src/services/billing/types.js';

test('PlanTier validation and constants', () => {
  assert.equal(VALID_PLAN_TIERS.length, 4);
  assert.equal(isPlanTier('pro'), true);
  assert.equal(isPlanTier('invalid'), false);
});

test('SubscriptionStatus active check helper', () => {
  assert.equal(VALID_SUBSCRIPTION_STATUSES.length, 4);
  assert.equal(isSubscriptionActive('active'), true);
  assert.equal(isSubscriptionActive('past_due'), false);
  assert.equal(isSubscriptionActive('canceled'), false);
  assert.equal(isSubscriptionActive('incomplete'), false);
});

test('PaymentGateway interface shape is structurally sound and provider-agnostic', async () => {
  const mockGateway: PaymentGateway = {
    id: 'mock-provider',
    async createCheckoutSession(params: CheckoutParams): Promise<CheckoutResult> {
      return {
        checkoutUrl: `https://checkout.mock.com/${params.planId}`,
        sessionId: `sess_${params.tenantId}_${params.userId}`,
        gateway: 'mock-provider',
      };
    },
    verifyWebhook(
      _rawBody: Buffer | string,
      _headers: Record<string, string>
    ): WebhookVerificationResult {
      return {
        valid: true,
        eventType: 'subscription.created',
        gatewayPaymentId: 'gw_pay_123',
        tenantId: 'tenant-test-1',
        planId: 'pro',
        amountZar: 499,
      };
    },
  };

  assert.equal(mockGateway.id, 'mock-provider');
  const session = await mockGateway.createCheckoutSession({
    tenantId: 'org-1',
    userId: 'user-1',
    planId: 'pro',
    amountZar: 499,
    returnUrl: 'https://capewise.co.za/app/billing/success',
    cancelUrl: 'https://capewise.co.za/app/billing/cancel',
    notifyUrl: 'https://api.capewise.co.za/api/billing/webhook',
  });

  assert.equal(session.gateway, 'mock-provider');
  assert.equal(session.sessionId, 'sess_org-1_user-1');

  const webhook = mockGateway.verifyWebhook('mock_body', {});
  assert.equal(webhook.valid, true);
  assert.equal(webhook.tenantId, 'tenant-test-1');
});
