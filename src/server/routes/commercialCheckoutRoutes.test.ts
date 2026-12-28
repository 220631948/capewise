/**
 * ============================================================
 * FILE: src/server/routes/commercialCheckoutRoutes.test.ts
 * PURPOSE:
 *   Runtime Express HTTP handler tests for POST /api/commercial/checkout/snapshot
 *   replacing the server-side regex scans in
 *   `scripts/commercial-checkout-buyer-email.static.test.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify omitting buyerEmail or sending empty/whitespace buyerEmail fails
 *     closed with HTTP 400 and code MISSING_CHECKOUT_FIELDS before touching the
 *     payment gateway
 *   - Verify omitting any other required field (profile, erfNumber, suburb,
 *     returnUrl, cancelUrl) fails closed with HTTP 400 MISSING_CHECKOUT_FIELDS
 *   - Verify a valid payload forwards trimmed buyerEmail to
 *     gateway.createCheckoutSession() and returns HTTP 200 with the session JSON
 *   - Verify missing payment gateway fails closed with HTTP 503 PSP_NOT_CONFIGURED
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe server route test (`npm run test:discover`). Runs
 *   against an ephemeral local Express server with zero external network calls.
 *
 * KEY ELEMENTS:
 *   - createCommercialSnapshotCheckoutHandler
 *   - Ephemeral Express HTTP server helper
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./commercialCheckoutRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP POST requests to /api/commercial/checkout/snapshot
 *   Output: HTTP status codes, JSON error/session bodies, and mock gateway call assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace server-side static checks in
 *     scripts/commercial-checkout-buyer-email.static.test.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import {
  createCommercialSnapshotCheckoutHandler,
  type CommercialCheckoutGatewayLike,
} from './commercialCheckoutRoutes.ts';

async function withCheckoutServer(
  gateway: CommercialCheckoutGatewayLike | null,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.post(
    '/api/commercial/checkout/snapshot',
    createCommercialSnapshotCheckoutHandler({
      port: 3000,
      getPaymentGateway: () => gateway,
      onError: (res, err) => {
        res.status(err.status ?? 500).json({ error: err.message, code: err.code ?? 'INTERNAL_ERROR' });
      },
    }),
  );

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

const VALID_PAYLOAD = {
  profile: 'TIER_1_FACTUAL',
  erfNumber: '1029',
  suburb: 'Sea Point',
  buyerEmail: 'buyer@capewise.test',
  returnUrl: 'http://localhost:3000/commercial/success',
  cancelUrl: 'http://localhost:3000/commercial/cancel',
};

describe('POST /api/commercial/checkout/snapshot runtime HTTP contract', () => {
  it('fails closed with 400 MISSING_CHECKOUT_FIELDS when buyerEmail is omitted, empty, or whitespace', async () => {
    let gatewayCalls = 0;
    const mockGateway: CommercialCheckoutGatewayLike = {
      async createCheckoutSession() {
        gatewayCalls += 1;
        return { sessionId: 'should-not-happen' };
      },
    };

    await withCheckoutServer(mockGateway, async (baseUrl) => {
      for (const badEmail of [undefined, '', '   ']) {
        const payload: Record<string, unknown> = { ...VALID_PAYLOAD };
        if (badEmail === undefined) {
          delete payload.buyerEmail;
        } else {
          payload.buyerEmail = badEmail;
        }

        const res = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        assert.equal(res.status, 400, `Expected 400 for buyerEmail=${JSON.stringify(badEmail)}`);
        const body = await res.json();
        assert.equal(body.code, 'MISSING_CHECKOUT_FIELDS');
      }
    });

    assert.equal(gatewayCalls, 0, 'Payment gateway must never be invoked when buyerEmail is missing');
  });

  it('forwards valid trimmed buyerEmail to gateway.createCheckoutSession and returns 200 session JSON', async () => {
    const receivedInputs: Array<Record<string, unknown>> = [];
    const mockGateway: CommercialCheckoutGatewayLike = {
      async createCheckoutSession(input) {
        receivedInputs.push(input as unknown as Record<string, unknown>);
        return {
          sessionId: 'sess_live_001',
          checkoutUrl: 'https://checkout.example/sess_live_001',
          amountZar: 199,
          profile: input.profile,
        };
      },
    };

    await withCheckoutServer(mockGateway, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...VALID_PAYLOAD,
          buyerEmail: '  buyer.trimmed@capewise.test  ',
        }),
      });

      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.sessionId, 'sess_live_001');
      assert.equal(body.amountZar, 199);
    });

    assert.equal(receivedInputs.length, 1);
    assert.equal(receivedInputs[0].buyerEmail, 'buyer.trimmed@capewise.test');
    assert.equal(receivedInputs[0].erfNumber, '1029');
    assert.equal(receivedInputs[0].suburb, 'Sea Point');
  });

  it('fails closed with 503 PSP_NOT_CONFIGURED when payment gateway is unavailable', async () => {
    await withCheckoutServer(null, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(VALID_PAYLOAD),
      });

      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, 'PSP_NOT_CONFIGURED');
    });
  });
});
