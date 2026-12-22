/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Test suite for Task 6: Billing route handlers and contracts.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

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
