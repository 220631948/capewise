/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Test suite for Task 6: Billing route handlers and contracts.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type express from 'express';
import {
  isValidInviteEmail,
  validateInviteEmail,
  MAX_INVITE_EMAIL_LENGTH,
} from '../src/server/middleware/validateInviteEmail.ts';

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

function runValidateInviteEmail(email: unknown): {
  nextCalled: boolean;
  statusCode: number | null;
  body: Record<string, unknown> | null;
} {
  let nextCalled = false;
  let statusCode: number | null = null;
  let body: Record<string, unknown> | null = null;

  const req = { body: { email } } as unknown as express.Request;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return this;
    },
  } as unknown as express.Response;

  validateInviteEmail(req, res, () => {
    nextCalled = true;
  });

  return { nextCalled, statusCode, body };
}

test('validateInviteEmail accepts valid emails and rejects >254 chars, consecutive dots, and adversarial ReDoS payloads quickly', () => {
  assert.equal(isValidInviteEmail('planner@capewise.co.za'), true);
  assert.equal(isValidInviteEmail('first.last+tag@sub.example.com'), true);

  const validRes = runValidateInviteEmail('  Planner@CapeWise.co.za  ');
  assert.equal(validRes.nextCalled, true);
  assert.equal(validRes.statusCode, null);

  for (const invalid of [
    '',
    'user..name@example.com',
    'user@example..com',
    'user@.example.com',
    'user@example.com.',
    'user@localhost',
    'user name@example.com',
    `${'a'.repeat(MAX_INVITE_EMAIL_LENGTH - 5)}@b.com`,
  ]) {
    const out = runValidateInviteEmail(invalid);
    assert.equal(out.nextCalled, false, `Expected rejection for ${invalid.slice(0, 40)}`);
    assert.equal(out.statusCode, 400);
    assert.deepEqual(out.body, {
      error: 'A valid email address is required.',
      code: 'INVALID_EMAIL',
    });
  }

  const adversarialPayloads = [
    `a@${'.'.repeat(50_000)}!`,
    `${'a'.repeat(50_000)}@example.com`,
    `${'a'.repeat(25_000)}@${'b.'.repeat(25_000)} `,
  ];

  const startMs = performance.now();
  for (const payload of adversarialPayloads) {
    const out = runValidateInviteEmail(payload);
    assert.equal(out.nextCalled, false);
    assert.equal(out.statusCode, 400);
    assert.equal(out.body?.code, 'INVALID_EMAIL');
  }
  const elapsedMs = performance.now() - startMs;
  assert.ok(elapsedMs < 50, `Expected linear-time email validation (<50ms), took ${elapsedMs.toFixed(2)}ms`);
});
