/**
 * ============================================================
 * FILE: src/server/routes/taxInvoiceRoutes.test.ts
 * PURPOSE:
 *   Route handler tests for GET /api/billing/invoices/:invoiceId/pdf
 *   and GET /api/commercial/orders/:reference/invoice.pdf verifying
 *   tenant isolation, entitlement token authorization, PII protection,
 *   supplier VAT fail-closed handling, and valid PDF byte streaming.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createBillingInvoicePdfHandler,
  createCommercialOrderInvoicePdfHandler,
} from './taxInvoiceRoutes.ts';

const TEST_ENV = {
  CAPEWISE_LEGAL_NAME: 'CapeWise Urban Property Intelligence (Pty) Ltd',
  CAPEWISE_COMPANY_REG_NUMBER: '2024/123456/07',
  CAPEWISE_VAT_NUMBER: '4123456789',
  CAPEWISE_PHYSICAL_ADDRESS: '123 Adderley Street, Cape Town, 8001, South Africa',
};

function createMockRes() {
  const headers: Record<string, string> = {};
  const state: {
    statusCode: number;
    jsonBody: Record<string, unknown> | null;
    rawBody: Buffer | null;
    headers: Record<string, string>;
  } = {
    statusCode: 200,
    jsonBody: null,
    rawBody: null,
    headers,
  };

  const mockRes = {
    setHeader(key: string, val: string) {
      headers[key.toLowerCase()] = val;
    },
    status(code: number) {
      state.statusCode = code;
      return mockRes;
    },
    json(body: Record<string, unknown>) {
      state.jsonBody = body;
      return mockRes;
    },
    send(body: Buffer | string) {
      state.rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
      return mockRes;
    },
  };

  return { res: mockRes as unknown as Response, state };
}

function createFakeDb(seed: {
  transactions?: Record<string, Record<string, unknown>>;
  tenants?: Record<string, Record<string, unknown>>;
  commercial_transactions?: Record<string, Record<string, unknown>>;
}) {
  const collections: Record<string, Record<string, Record<string, unknown>>> = {
    transactions: seed.transactions ?? {},
    tenants: seed.tenants ?? {},
    commercial_transactions: seed.commercial_transactions ?? {},
  };

  return {
    collection(name: string) {
      const store = collections[name] ?? {};
      return {
        doc(id: string) {
          return {
            async get() {
              const data = store[id];
              return {
                exists: Boolean(data),
                data: () => data,
              };
            },
          };
        },
        where(field: string, _op: string, value: unknown) {
          return {
            limit(_n: number) {
              return {
                async get() {
                  const matched = Object.values(store).filter((doc) => doc[field] === value);
                  return {
                    empty: matched.length === 0,
                    docs: matched.map((doc) => ({ data: () => doc })),
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('GET /api/billing/invoices/:invoiceId/pdf', () => {
  it('streams a valid %PDF- tax invoice for an authorized tenant transaction', async () => {
    const db = createFakeDb({
      transactions: {
        tx_001: {
          id: 'tx_001',
          gatewayPaymentId: 'pf_101',
          tenantId: 'tenant-a',
          amountZar: 299,
          status: 'succeeded',
          gatewayId: 'payfast',
          createdAt: '2026-12-10T09:00:00.000Z',
          planId: 'pro',
          invoiceNumber: 'CW-2026-0101',
        },
      },
      tenants: {
        'tenant-a': {
          name: 'Alpha Spatial',
          billingLegalName: 'Alpha Spatial (Pty) Ltd',
          billingVatNumber: '4555666777',
          billingAddress: '10 Bree Street, Cape Town',
        },
      },
    });

    const handler = createBillingInvoicePdfHandler({
      getDb: () => db,
      getAuthorizedTenantId: () => 'tenant-a',
      sendSafeError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler({ params: { invoiceId: 'tx_001' } } as unknown as Request, res, () => {});

    assert.equal(state.statusCode, 200);
    assert.equal(state.headers['content-type'], 'application/pdf');
    assert.ok(state.headers['content-disposition'].includes('CW-2026-0101.pdf'));
    assert.ok(state.rawBody);
    assert.equal(state.rawBody.slice(0, 5).toString('ascii'), '%PDF-');
  });

  it('enforces strict tenant isolation and returns 404 for another workspace invoice', async () => {
    const db = createFakeDb({
      transactions: {
        tx_secret: {
          id: 'tx_secret',
          gatewayPaymentId: 'pf_202',
          tenantId: 'tenant-a',
          amountZar: 1990,
          status: 'succeeded',
          gatewayId: 'payfast',
          createdAt: '2026-12-10T09:00:00.000Z',
          planId: 'enterprise',
          invoiceNumber: 'CW-2026-0202',
        },
      },
    });

    const handler = createBillingInvoicePdfHandler({
      getDb: () => db,
      getAuthorizedTenantId: () => 'tenant-b',
      sendSafeError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler({ params: { invoiceId: 'tx_secret' } } as unknown as Request, res, () => {});

    assert.equal(state.statusCode, 404);
    assert.equal(state.jsonBody?.code, 'INVOICE_NOT_FOUND');
    assert.equal(state.rawBody, null);
  });

  it('returns 503 SUPPLIER_VAT_NOT_CONFIGURED when supplier VAT number is missing', async () => {
    const db = createFakeDb({
      transactions: {
        tx_001: {
          id: 'tx_001',
          gatewayPaymentId: 'pf_101',
          tenantId: 'tenant-a',
          amountZar: 299,
          status: 'succeeded',
          gatewayId: 'payfast',
          createdAt: '2026-12-10T09:00:00.000Z',
          planId: 'pro',
        },
      },
    });

    const handler = createBillingInvoicePdfHandler({
      getDb: () => db,
      getAuthorizedTenantId: () => 'tenant-a',
      sendSafeError: (res, err) => res.status(500).json({ error: String(err) }),
      env: {},
    });

    const { res, state } = createMockRes();
    await handler({ params: { invoiceId: 'tx_001' } } as unknown as Request, res, () => {});

    assert.equal(state.statusCode, 503);
    assert.equal(state.jsonBody?.code, 'SUPPLIER_VAT_NOT_CONFIGURED');
  });

  it('rejects pending, failed, and unknown transaction statuses with 409 TRANSACTION_NOT_PAID', async () => {
    for (const status of ['pending', 'failed', 'cancelled', '']) {
      const db = createFakeDb({
        transactions: {
          tx_unsettled: {
            id: 'tx_unsettled',
            gatewayPaymentId: 'pf_unsettled',
            tenantId: 'tenant-a',
            amountZar: 660,
            status,
            gatewayId: 'payfast',
            createdAt: '2026-12-10T09:00:00.000Z',
            planId: 'team',
            invoiceNumber: 'CW-202612-000010',
          },
        },
      });

      const handler = createBillingInvoicePdfHandler({
        getDb: () => db,
        getAuthorizedTenantId: () => 'tenant-a',
        sendSafeError: (res, err) => res.status(500).json({ error: String(err) }),
        env: TEST_ENV,
      });

      const { res, state } = createMockRes();
      await handler({ params: { invoiceId: 'tx_unsettled' } } as unknown as Request, res, () => {});

      assert.equal(state.statusCode, 409, `Expected 409 for status "${status}"`);
      assert.equal(state.jsonBody?.code, 'TRANSACTION_NOT_PAID');
      assert.equal(state.rawBody, null);
    }
  });

  it('allows settled transaction statuses (succeeded, COMPLETE, paid) case-insensitively', async () => {
    for (const status of ['succeeded', 'COMPLETE', 'Paid']) {
      const db = createFakeDb({
        transactions: {
          tx_settled: {
            id: 'tx_settled',
            gatewayPaymentId: 'pf_settled',
            tenantId: 'tenant-a',
            amountZar: 450,
            status,
            gatewayId: 'payfast',
            createdAt: '2026-12-10T09:00:00.000Z',
            invoiceNumber: 'CW-202612-000011',
          },
        },
      });

      const handler = createBillingInvoicePdfHandler({
        getDb: () => db,
        getAuthorizedTenantId: () => 'tenant-a',
        sendSafeError: (res, err) => res.status(500).json({ error: String(err) }),
        env: TEST_ENV,
      });

      const { res, state } = createMockRes();
      await handler({ params: { invoiceId: 'tx_settled' } } as unknown as Request, res, () => {});

      assert.equal(state.statusCode, 200, `Expected 200 for settled status "${status}"`);
      assert.equal(state.headers['content-type'], 'application/pdf');
      assert.ok(state.rawBody);
      assert.equal(state.rawBody.slice(0, 5).toString('ascii'), '%PDF-');
    }
  });
});

describe('GET /api/commercial/orders/:reference/invoice.pdf', () => {
  const orderSeed = {
    commercial_transactions: {
      ord_999: {
        orderId: 'ord_999',
        pspReference: 'pf_999',
        sessionId: 'pf_ord_0123456789abcdef0123456789abcdef',
        status: 'PAID',
        sealId: 'seal_xyz_123',
        shortCode: 'CW-XYZ123',
        amountZar: 450,
        buyerEmail: 'buyer@firm.co.za',
        erfNumber: '5512',
        suburb: 'Green Point',
        profile: 'TIER_2_FEASIBILITY',
        paidAt: '2026-12-21T12:00:00.000Z',
      },
    },
  };

  it('rejects missing token with 401 before touching Firestore', async () => {
    let dbTouched = false;
    const handler = createCommercialOrderInvoicePdfHandler({
      getDb: () => {
        dbTouched = true;
        return createFakeDb(orderSeed);
      },
      getPaymentGateway: () => ({
        verifyEntitlementToken: () => ({ valid: true, sealId: 'seal_xyz_123' }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler(
      { params: { reference: 'pf_ord_0123456789abcdef0123456789abcdef' }, query: {} } as unknown as Request,
      res,
      () => {}
    );

    assert.equal(state.statusCode, 401);
    assert.equal(state.jsonBody?.code, 'TOKEN_REQUIRED');
    assert.equal(dbTouched, false);
  });

  it('rejects expired entitlement token with 403 TOKEN_EXPIRED', async () => {
    const handler = createCommercialOrderInvoicePdfHandler({
      getDb: () => createFakeDb(orderSeed),
      getPaymentGateway: () => ({
        verifyEntitlementToken: () => ({ valid: false, reason: 'TOKEN_EXPIRED' }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler(
      {
        params: { reference: 'pf_ord_0123456789abcdef0123456789abcdef' },
        query: { token: 'expired.sig' },
      } as unknown as Request,
      res,
      () => {}
    );

    assert.equal(state.statusCode, 403);
    assert.equal(state.jsonBody?.code, 'TOKEN_EXPIRED');
  });

  it('rejects token bound to a different sealId with 403 TOKEN_ORDER_MISMATCH', async () => {
    const handler = createCommercialOrderInvoicePdfHandler({
      getDb: () => createFakeDb(orderSeed),
      getPaymentGateway: () => ({
        verifyEntitlementToken: () => ({
          valid: true,
          sealId: 'seal_other_order',
          buyerEmail: 'attacker@example.com',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler(
      {
        params: { reference: 'pf_ord_0123456789abcdef0123456789abcdef' },
        query: { token: 'valid.other' },
      } as unknown as Request,
      res,
      () => {}
    );

    assert.equal(state.statusCode, 403);
    assert.equal(state.jsonBody?.code, 'TOKEN_ORDER_MISMATCH');
    assert.equal(state.rawBody, null);
  });

  it('streams valid %PDF- tax invoice for a PAID commercial order with matching entitlementToken', async () => {
    const handler = createCommercialOrderInvoicePdfHandler({
      getDb: () => createFakeDb(orderSeed),
      getPaymentGateway: () => ({
        verifyEntitlementToken: () => ({
          valid: true,
          sealId: 'seal_xyz_123',
          buyerEmail: 'buyer@firm.co.za',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
      env: TEST_ENV,
    });

    const { res, state } = createMockRes();
    await handler(
      {
        params: { reference: 'pf_ord_0123456789abcdef0123456789abcdef' },
        query: { token: 'valid.token' },
      } as unknown as Request,
      res,
      () => {}
    );

    assert.equal(state.statusCode, 200);
    assert.equal(state.headers['content-type'], 'application/pdf');
    assert.ok(state.headers['content-disposition'].includes('capewise-tax-invoice-CW-XYZ123.pdf'));
    assert.ok(state.rawBody);
    assert.equal(state.rawBody.slice(0, 5).toString('ascii'), '%PDF-');
  });

  it('returns 503 SUPPLIER_VAT_NOT_CONFIGURED when supplier VAT is unset', async () => {
    const handler = createCommercialOrderInvoicePdfHandler({
      getDb: () => createFakeDb(orderSeed),
      getPaymentGateway: () => ({
        verifyEntitlementToken: () => ({
          valid: true,
          sealId: 'seal_xyz_123',
          buyerEmail: 'buyer@firm.co.za',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
      env: {},
    });

    const { res, state } = createMockRes();
    await handler(
      {
        params: { reference: 'pf_ord_0123456789abcdef0123456789abcdef' },
        query: { token: 'valid.token' },
      } as unknown as Request,
      res,
      () => {}
    );

    assert.equal(state.statusCode, 503);
    assert.equal(state.jsonBody?.code, 'SUPPLIER_VAT_NOT_CONFIGURED');
  });
});
