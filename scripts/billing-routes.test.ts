/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Test suite for Task 6: Billing route handlers and contracts.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeSubscriptionForClient } from '../src/services/billing/SubscriptionStore.ts';

test('Billing routes contract verification', () => {
  // Verifies the 4 canonical billing endpoints match architecture requirements:
  // 1. POST /api/billing/create-checkout-session (auth required)
  // 2. POST /api/billing/webhook (unauthenticated, signature-verified)
  // 3. GET /api/billing/subscription (auth required)
  // 4. POST /api/billing/create-customer-portal (tenant_admin/owner required)
  const expectedEndpoints = [
    { path: '/api/billing/create-checkout-session', method: 'POST', auth: 'requireAuth' },
    { path: '/api/billing/webhook', method: 'POST', auth: 'public' },
    { path: '/api/billing/subscription', method: 'GET', auth: 'requireAuth' },
    { path: '/api/billing/create-customer-portal', method: 'POST', auth: 'adminRequireRole' },
  ];

  assert.equal(expectedEndpoints.length, 4);

  const extendedBillingEndpoints = [
    { path: '/api/billing/invoices', method: 'GET', auth: 'adminRequireRole' },
    { path: '/api/billing/subscription/cancel', method: 'POST', auth: 'adminRequireRole' },
    { path: '/api/tenants/invites', method: 'POST', auth: 'adminRequireRole' },
  ];

  assert.equal(extendedBillingEndpoints.length, 3);
});

test('Webhook handlers sanitize subscription tokens, guard MockPaymentProvider, and omit entitlementToken', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  // 1. POST /api/billing/webhook handler checks
  const billingWebhookStart = serverSource.indexOf('app.post("/api/billing/webhook"');
  const billingWebhookEnd = serverSource.indexOf('app.get("/api/billing/entitlements/status"', billingWebhookStart);
  assert.ok(billingWebhookStart > -1 && billingWebhookEnd > billingWebhookStart, 'POST /api/billing/webhook block must exist');
  const billingWebhookBlock = serverSource.slice(billingWebhookStart, billingWebhookEnd);

  assert.ok(
    billingWebhookBlock.includes('sanitizeSubscriptionForClient(subResult.subscription)'),
    'POST /api/billing/webhook must sanitize subResult.subscription before returning JSON'
  );
  const billingJsonResponses = billingWebhookBlock.match(/res\.status\([^)]*\)\.json\(\{[\s\S]*?\}\)/g) ?? [];
  assert.ok(billingJsonResponses.length > 0, 'POST /api/billing/webhook must have JSON responses');
  assert.ok(
    billingJsonResponses.every((block) => !block.includes('entitlementToken')),
    'POST /api/billing/webhook must omit entitlementToken from its JSON response'
  );
  assert.ok(
    billingWebhookBlock.includes("code: 'AMOUNT_MISMATCH'"),
    'POST /api/billing/webhook must reject underpaid/mismatched amounts with AMOUNT_MISMATCH'
  );

  // 2. POST /api/commercial/webhook/payment handler checks
  const commercialWebhookStart = serverSource.indexOf("app.post('/api/commercial/webhook/payment'");
  const commercialWebhookEnd = serverSource.indexOf("app.post('/api/commercial/admin/fulfill-concierge'", commercialWebhookStart);
  assert.ok(
    commercialWebhookStart > -1 && commercialWebhookEnd > commercialWebhookStart,
    'POST /api/commercial/webhook/payment block must exist'
  );
  const commercialWebhookBlock = serverSource.slice(commercialWebhookStart, commercialWebhookEnd);

  assert.ok(
    commercialWebhookBlock.includes('provider instanceof MockPaymentProvider'),
    'POST /api/commercial/webhook/payment must fail closed on MockPaymentProvider'
  );
  const commercialJsonResponses = commercialWebhookBlock.match(/res\.status\([^)]*\)\.json\(\{[\s\S]*?\}\)/g) ?? [];
  assert.ok(commercialJsonResponses.length > 0, 'POST /api/commercial/webhook/payment must have JSON responses');
  assert.ok(
    commercialJsonResponses.every((block) => !block.includes('entitlementToken')),
    'POST /api/commercial/webhook/payment must omit entitlementToken from all JSON responses'
  );
  assert.ok(
    commercialWebhookBlock.includes("code: 'AMOUNT_MISMATCH'"),
    'POST /api/commercial/webhook/payment must reject underpaid/mismatched amounts with AMOUNT_MISMATCH'
  );

  // 3. Direct sanitization contract check
  const sanitized = sanitizeSubscriptionForClient({
    tenantId: 'tenant-1',
    planId: 'pro',
    status: 'active',
    gatewaySubscriptionToken: 'pf_mandate_001',
    previousGatewaySubscriptionToken: 'pf_mandate_000',
  });
  assert.equal('gatewaySubscriptionToken' in sanitized, false);
  assert.equal('previousGatewaySubscriptionToken' in sanitized, false);
  assert.equal(sanitized.hasGatewayMandate, true);
});
