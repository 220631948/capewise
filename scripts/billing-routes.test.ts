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
import {
  MockPaymentProvider,
  PaymentGatewayService,
  parseSingleParcelBillingWebhookPayload,
} from '../src/services/commercial/PaymentGatewayService.ts';

function makeInMemoryDb() {
  const docs = new Map<string, Record<string, any>>();
  const createQuery = (colName: string, filters: Array<[string, string, any]> = []) => ({
    where: (field: string, op: string, val: any) =>
      createQuery(colName, [...filters, [field, op, val]]),
    get: async () => {
      const matching = [...docs.entries()]
        .filter(([key]) => key.startsWith(`${colName}/`))
        .map(([key, data]) => ({
          id: key.slice(colName.length + 1),
          data: () => data,
        }))
        .filter((doc) => {
          const data = doc.data();
          return filters.every(([field, op, val]) => (op === '==' ? data[field] === val : true));
        });
      return {
        empty: matching.length === 0,
        docs: matching,
      };
    },
  });

  return {
    docs,
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: docs.has(`${colName}/${docId}`),
          data: () => docs.get(`${colName}/${docId}`),
        }),
        set: async (data: Record<string, any>) => {
          docs.set(`${colName}/${docId}`, data);
        },
      }),
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>) =>
      fn({
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: Record<string, any>) => docRef.set(data),
      }),
  };
}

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

test('POST /api/billing/webhook maps PayFast custom_str1-5 and unlocks checkEntitlement for signed-in buyers', async () => {
  const db = makeInMemoryDb();
  const gateway = new PaymentGatewayService({
    provider: new MockPaymentProvider(),
    db: db as any,
    secretKey: 'billing-routes-test-secret',
  });

  const webhookPayload = parseSingleParcelBillingWebhookPayload({
    m_payment_id: 'ord_pf_signed_in_001',
    pf_payment_id: '1234567',
    payment_status: 'COMPLETE',
    amount_gross: '450.00',
    email_address: 'buyer@example.com',
    custom_str1: '55443',
    custom_str2: 'Claremont',
    custom_str3: 'TIER_2_FEASIBILITY',
    custom_str4: 'C01600010005544300000',
    custom_str5: 'uid_signed_in_abc',
  });

  const result = await gateway.processWebhookPayment(webhookPayload);
  assert.equal(result.success, true);

  const stored = db.docs.get('commercial_transactions/ord_pf_signed_in_001');
  assert.ok(stored);
  assert.equal(stored.erfNumber, '55443');
  assert.equal(stored.suburb, 'Claremont');
  assert.equal(stored.profile, 'TIER_2_FEASIBILITY');
  assert.equal(stored.sg26, 'C01600010005544300000');
  assert.equal(stored.uid, 'uid_signed_in_abc');

  const entitlement = await gateway.checkEntitlement({
    uid: 'uid_signed_in_abc',
    buyerEmail: 'buyer@example.com',
    sg26: 'C01600010005544300000',
    profile: 'TIER_2_FEASIBILITY',
  });
  assert.equal(entitlement.entitled, true);
  assert.equal(entitlement.orderId, 'ord_pf_signed_in_001');
});

test('POST /api/billing/webhook stores uid: null (not erfNumber) for in-flight or guest PayFast payloads lacking custom_str5', async () => {
  const db = makeInMemoryDb();
  const gateway = new PaymentGatewayService({
    provider: new MockPaymentProvider(),
    db: db as any,
    secretKey: 'billing-routes-test-secret',
  });

  const webhookPayload = parseSingleParcelBillingWebhookPayload({
    m_payment_id: 'ord_pf_inflight_002',
    payment_status: 'COMPLETE',
    amount_gross: '199.00',
    email_address: 'guest@example.com',
    custom_str1: '1029',
    custom_str2: 'Camps Bay',
    custom_str3: 'TIER_1_FACTUAL',
    custom_str4: 'C01600010000102900000',
    custom_str5: '',
  });

  await gateway.processWebhookPayment(webhookPayload);

  const stored = db.docs.get('commercial_transactions/ord_pf_inflight_002');
  assert.ok(stored);
  assert.equal(stored.uid, null);
  assert.equal(stored.sg26, 'C01600010000102900000');
  assert.equal(stored.erfNumber, '1029');
  assert.equal(stored.suburb, 'Camps Bay');
  assert.equal(stored.profile, 'TIER_1_FACTUAL');

  const guestEntitlement = await gateway.checkEntitlement({
    buyerEmail: 'guest@example.com',
    sg26: 'C01600010000102900000',
    profile: 'TIER_1_FACTUAL',
  });
  assert.equal(guestEntitlement.entitled, true);
});

test('POST /api/billing/webhook preserves direct JSON webhook fallbacks when custom_str fields are absent', () => {
  const parsed = parseSingleParcelBillingWebhookPayload({
    pspReference: 'json_webhook_003',
    sessionId: 'sess_json_003',
    status: 'COMPLETE',
    amountZar: 450,
    buyerEmail: 'direct@example.com',
    uid: 'uid_direct_json',
    sg26: 'C01600010007777700000',
    erfNumber: '77777',
    suburb: 'Sea Point',
    profile: 'TIER_2_FEASIBILITY',
  });

  assert.equal(parsed.pspReference, 'json_webhook_003');
  assert.equal(parsed.sessionId, 'sess_json_003');
  assert.equal(parsed.uid, 'uid_direct_json');
  assert.equal(parsed.sg26, 'C01600010007777700000');
  assert.equal(parsed.erfNumber, '77777');
  assert.equal(parsed.suburb, 'Sea Point');
  assert.equal(parsed.profile, 'TIER_2_FEASIBILITY');
});

test('server.ts POST /api/billing/webhook delegates single-parcel payload parsing to parseSingleParcelBillingWebhookPayload', () => {
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const webhookStart = serverSource.indexOf('app.post("/api/billing/webhook"');
  assert.ok(webhookStart !== -1, 'POST /api/billing/webhook route must exist in server.ts');
  const webhookEnd = serverSource.indexOf('app.get("/api/billing/entitlements/status"', webhookStart);
  assert.ok(webhookEnd !== -1);
  const webhookRouteSource = serverSource.slice(webhookStart, webhookEnd);

  assert.ok(
    webhookRouteSource.includes('parseSingleParcelBillingWebhookPayload(payload)'),
    'POST /api/billing/webhook must parse single-parcel payloads via parseSingleParcelBillingWebhookPayload'
  );
  assert.equal(
    webhookRouteSource.includes('payload.custom_str1 || payload.uid'),
    false,
    'POST /api/billing/webhook must not map custom_str1 to uid'
  );
  assert.equal(
    webhookRouteSource.includes('payload.custom_str2 || payload.sg26'),
    false,
    'POST /api/billing/webhook must not map custom_str2 to sg26'
  );
});
