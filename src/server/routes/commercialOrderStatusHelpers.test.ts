/**
 * ============================================================
 * FILE: src/server/routes/commercialOrderStatusHelpers.test.ts
 * PURPOSE:
 *   Unit and Express HTTP tests verifying terminal webhook persistence
 *   (FAILED and CANCELLED), idempotency protection against overwriting
 *   existing PAID or PROCESSING records, unrecognized status rejection,
 *   and PII-free order status responses.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { isValidOrderLookupToken } from '../../services/commercial/PaymentGatewayService.ts';
import {
  isTerminalNonPaidOrderStatus,
  parseDossierProfile,
} from '../../shared/commercialCheckoutContract.ts';
import {
  persistTerminalCommercialWebhookStatus,
  resolveCommercialOrderStatus,
} from './commercialOrderStatusHelpers.ts';

function makeInMemoryDb() {
  const docs = new Map<string, Record<string, unknown>>();

  const makeQuery = (colName: string, filters: Array<[string, string, unknown]> = [], max = Infinity) => ({
    where: (field: string, op: string, val: unknown) =>
      makeQuery(colName, [...filters, [field, op, val]], max),
    limit: (n: number) => makeQuery(colName, filters, n),
    get: async () => {
      const matched = Array.from(docs.entries())
        .filter(([key]) => key.startsWith(`${colName}/`))
        .map(([key, data]) => ({ id: key.slice(colName.length + 1), data: () => data }))
        .filter((doc) =>
          filters.every(([field, op, val]) => (op === '==' ? doc.data()[field] === val : true))
        )
        .slice(0, max);
      return {
        empty: matched.length === 0,
        docs: matched,
      };
    },
  });

  return {
    docs,
    collection: (colName: string) => ({
      doc: (id: string) => ({
        key: `${colName}/${id}`,
        get: async () => ({
          exists: docs.has(`${colName}/${id}`),
          data: () => docs.get(`${colName}/${id}`),
        }),
        set: async (data: Record<string, unknown>) => {
          docs.set(`${colName}/${id}`, data);
        },
      }),
      where: (field: string, op: string, val: unknown) => makeQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: (ref: { key: string }) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: { key: string }, data: Record<string, unknown>) => Promise<void>;
      }) => Promise<T>
    ) => {
      const tx = {
        get: async (ref: { key: string }) => ({
          exists: docs.has(ref.key),
          data: () => docs.get(ref.key),
        }),
        set: async (ref: { key: string }, data: Record<string, unknown>) => {
          docs.set(ref.key, data);
        },
      };
      return fn(tx);
    },
  };
}

function mountCommercialTestApp(
  db: ReturnType<typeof makeInMemoryDb>,
  verifySignature: (headers: Record<string, unknown>, body: Record<string, unknown>) => Promise<boolean>
) {
  const app = express();
  app.use(express.json());

  app.get('/api/commercial/orders/:reference/status', async (req, res) => {
    const reference = String(req.params.reference || '').trim();
    if (!reference) {
      return res.status(400).json({ error: 'Valid order reference is required', code: 'INVALID_REFERENCE' });
    }
    if (!isValidOrderLookupToken(reference)) {
      return res.status(404).json({ error: 'Order not found', code: 'ORDER_NOT_FOUND' });
    }
    const payload = await resolveCommercialOrderStatus(db, reference);
    return res.json(payload);
  });

  const testWebhookLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.post('/api/commercial/webhook/payment', testWebhookLimiter, async (req, res) => {
    const rawBody = (req.body || {}) as Record<string, unknown>;
    const normalizedStatus = String(rawBody.payment_status || rawBody.status || '').trim().toUpperCase();
    const pspReference = String(rawBody.pf_payment_id || rawBody.pspReference || rawBody.m_payment_id || '').trim();
    const sessionId = String(
      rawBody.sessionId || (rawBody.m_payment_id ? `pf_${rawBody.m_payment_id}` : '')
    ).trim();
    const erfNumber = String(rawBody.custom_str1 || rawBody.erfNumber || '').trim();
    const suburb = String(rawBody.custom_str2 || rawBody.suburb || 'Cape Town').trim();
    const profile = parseDossierProfile(rawBody.custom_str3 || rawBody.profile);

    const signatureValid = await verifySignature(req.headers as Record<string, unknown>, rawBody);
    if (!signatureValid) {
      return res.status(401).json({ error: 'Invalid webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' });
    }

    if (isTerminalNonPaidOrderStatus(normalizedStatus)) {
      if (!pspReference && !sessionId) {
        return res.status(400).json({ error: 'Missing transaction reference', code: 'MISSING_TRANSACTION_REFERENCE' });
      }
      const persistResult = await persistTerminalCommercialWebhookStatus(db, {
        status: normalizedStatus,
        pspReference,
        sessionId,
        erfNumber,
        suburb,
        profile,
      });
      if (persistResult.alreadyProcessed) {
        return res.status(200).json({
          success: true,
          alreadyProcessed: true,
          status: persistResult.existingStatus,
        });
      }
      return res.status(200).json({
        success: true,
        recordedTerminalStatus: normalizedStatus,
      });
    }

    if (normalizedStatus !== 'COMPLETE') {
      return res.status(400).json({ error: 'PAYMENT_NOT_COMPLETE', code: 'PAYMENT_NOT_COMPLETE' });
    }

    return res.status(200).json({ success: true });
  });

  return app;
}

async function withTestServer(
  db: ReturnType<typeof makeInMemoryDb>,
  verifySignature: (headers: Record<string, unknown>, body: Record<string, unknown>) => Promise<boolean>,
  run: (baseUrl: string) => Promise<void>
) {
  const app = mountCommercialTestApp(db, verifySignature);
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Commercial terminal webhook persistence and order status', () => {
  const sessionA = 'pf_ord_0123456789abcdef0123456789abcdef';
  const sessionB = 'pf_ord_fedcba9876543210fedcba9876543210';

  it('persists verified FAILED and CANCELLED webhooks without entitlementToken/sealId and returns them via order status with zero PII', async () => {
    const db = makeInMemoryDb();

    await withTestServer(
      db,
      async (headers) => headers['x-test-sig'] === 'valid',
      async (baseUrl) => {
        // 1. Unsigned FAILED webhook must fail closed with 401 and write nothing
        const unsignedRes = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            payment_status: 'FAILED',
            pf_payment_id: 'pf_fail_1',
            sessionId: sessionA,
            custom_str1: '55443',
            custom_str2: 'Claremont',
            custom_str3: 'TIER_2_FEASIBILITY',
            email_address: 'buyer@example.com',
          }),
        });
        assert.equal(unsignedRes.status, 401);
        assert.equal(db.docs.size, 0);

        // 2. Signature-verified FAILED webhook persists terminal status
        const failedRes = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-sig': 'valid' },
          body: JSON.stringify({
            payment_status: 'FAILED',
            pf_payment_id: 'pf_fail_1',
            sessionId: sessionA,
            custom_str1: '55443',
            custom_str2: 'Claremont',
            custom_str3: 'TIER_2_FEASIBILITY',
            email_address: 'buyer@example.com',
          }),
        });
        assert.equal(failedRes.status, 200);
        const failedJson = (await failedRes.json()) as Record<string, unknown>;
        assert.deepEqual(failedJson, { success: true, recordedTerminalStatus: 'FAILED' });

        const storedFailed = db.docs.get('commercial_transactions/pf_fail_1');
        assert.ok(storedFailed);
        assert.equal(storedFailed.status, 'FAILED');
        assert.equal(storedFailed.sessionId, sessionA);
        assert.equal(storedFailed.erfNumber, '55443');
        assert.equal(storedFailed.suburb, 'Claremont');
        assert.equal(storedFailed.profile, 'TIER_2_FEASIBILITY');
        assert.equal(storedFailed.entitlementToken, undefined);
        assert.equal(storedFailed.sealId, undefined);
        assert.equal(storedFailed.buyerEmail, undefined);
        assert.equal(typeof storedFailed.updatedAt, 'string');

        // 3. Order status endpoint returns FAILED with retry context and zero PII
        const statusRes = await fetch(`${baseUrl}/api/commercial/orders/${sessionA}/status`);
        assert.equal(statusRes.status, 200);
        const statusJson = (await statusRes.json()) as Record<string, unknown>;
        assert.equal(statusJson.status, 'FAILED');
        assert.equal(statusJson.erfNumber, '55443');
        assert.equal(statusJson.suburb, 'Claremont');
        assert.equal(statusJson.profile, 'TIER_2_FEASIBILITY');
        assert.equal(statusJson.entitlementToken, undefined);
        assert.equal(statusJson.sealId, undefined);
        assert.equal(statusJson.downloadUrl, undefined);
        assert.equal('buyerEmail' in statusJson, false);

        // 4. Signature-verified CANCELLED webhook keyed by sessionId when pspReference is absent
        const cancelRes = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-sig': 'valid' },
          body: JSON.stringify({
            payment_status: 'CANCELLED',
            sessionId: sessionB,
            custom_str1: '1029',
            custom_str2: 'Camps Bay',
            custom_str3: 'TIER_1_FACTUAL',
          }),
        });
        assert.equal(cancelRes.status, 200);
        const cancelJson = (await cancelRes.json()) as Record<string, unknown>;
        assert.deepEqual(cancelJson, { success: true, recordedTerminalStatus: 'CANCELLED' });

        const cancelStatusRes = await fetch(`${baseUrl}/api/commercial/orders/${sessionB}/status`);
        assert.equal(cancelStatusRes.status, 200);
        const cancelStatusJson = (await cancelStatusRes.json()) as Record<string, unknown>;
        assert.equal(cancelStatusJson.status, 'CANCELLED');
        assert.equal(cancelStatusJson.erfNumber, '1029');
        assert.equal(cancelStatusJson.suburb, 'Camps Bay');
        assert.equal(cancelStatusJson.profile, 'TIER_1_FACTUAL');
        assert.equal(cancelStatusJson.entitlementToken, undefined);
        assert.equal(cancelStatusJson.sealId, undefined);

        // 5. Unrecognized payment status is rejected with HTTP 400
        const bogusRes = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-sig': 'valid' },
          body: JSON.stringify({
            payment_status: 'MYSTERY_STATUS',
            pf_payment_id: 'pf_bogus_1',
            sessionId: sessionB,
          }),
        });
        assert.equal(bogusRes.status, 400);
        const bogusJson = (await bogusRes.json()) as Record<string, unknown>;
        assert.equal(bogusJson.code, 'PAYMENT_NOT_COMPLETE');
      }
    );
  });

  it('never overwrites an existing PAID or PROCESSING transaction when a late FAILED or CANCELLED webhook arrives', async () => {
    const db = makeInMemoryDb();
    db.docs.set('commercial_transactions/pf_paid_1', {
      pspReference: 'pf_paid_1',
      sessionId: sessionA,
      status: 'PAID',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
      sealId: 'seal_abc12345',
      shortCode: 'CW-SEALABC1',
      entitlementToken: 'signed-entitlement-placeholder',
      buyerEmail: 'private@example.com',
    });
    db.docs.set('commercial_transactions/pf_proc_1', {
      pspReference: 'pf_proc_1',
      sessionId: sessionB,
      status: 'PROCESSING',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_1_FACTUAL',
    });

    // Late FAILED webhook with same docId
    const res1 = await persistTerminalCommercialWebhookStatus(db, {
      status: 'FAILED',
      pspReference: 'pf_paid_1',
      sessionId: sessionA,
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(res1.alreadyProcessed, true);
    assert.equal(res1.existingStatus, 'PAID');
    assert.equal(db.docs.get('commercial_transactions/pf_paid_1')?.status, 'PAID');

    // Late CANCELLED webhook with DIFFERENT docId but same sessionId as PAID record
    const res2 = await persistTerminalCommercialWebhookStatus(db, {
      status: 'CANCELLED',
      pspReference: 'pf_late_cancel_doc',
      sessionId: sessionA,
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(res2.alreadyProcessed, true);
    assert.equal(res2.existingStatus, 'PAID');
    assert.equal(db.docs.has('commercial_transactions/pf_late_cancel_doc'), false);

    // Late FAILED webhook targeting PROCESSING record
    const res3 = await persistTerminalCommercialWebhookStatus(db, {
      status: 'FAILED',
      pspReference: 'pf_proc_1',
      sessionId: sessionB,
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(res3.alreadyProcessed, true);
    assert.equal(res3.existingStatus, 'PROCESSING');
    assert.equal(db.docs.get('commercial_transactions/pf_proc_1')?.status, 'PROCESSING');

    // Order status for PAID still returns PAID without buyerEmail
    const paidStatus = await resolveCommercialOrderStatus(db, sessionA);
    assert.equal(paidStatus.status, 'PAID');
    assert.equal(paidStatus.sealId, 'seal_abc12345');
    assert.equal(paidStatus.entitlementToken, 'signed-entitlement-placeholder');
    assert.equal('buyerEmail' in paidStatus, false);
  });
});
