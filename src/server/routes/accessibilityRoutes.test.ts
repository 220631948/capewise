/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.test.ts
 * PURPOSE:
 *   Offline Express HTTP tests for src/server/routes/accessibilityRoutes.ts
 *   covering scorecard computation, auth middleware, ValidationError -> 400,
 *   unexpected internal error -> 500 without leaking raw error.message, and
 *   centralized body-parser 413 payload-too-large handling.
 *
 * RESPONSIBILITIES:
 *   - Verify 200 on valid scorecard request (available and provider-unavailable)
 *   - Verify injected requireAuthMiddleware rejects unauthenticated calls
 *   - Verify 400 invalid-accessibility-request ONLY for ValidationError
 *   - Verify 500 accessibility-scorecard-error with generic message on internal error
 *   - Verify 413 payload_too_large via createExpressErrorMiddleware()
 *
 * ARCHITECTURE ROLE:
 *   Co-located HTTP route test suite for accessibilityRoutes.ts (100% offline).
 *
 * KEY ELEMENTS:
 *   - createAccessibilityRouter
 *   - AccessibilityScorecardService
 *   - createExpressErrorMiddleware
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - ./accessibilityRoutes.ts, ../http/sendSafeError.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createAccessibilityRouter } from './accessibilityRoutes.ts';
import { createExpressErrorMiddleware } from '../http/sendSafeError.ts';
import { AccessibilityScorecardService } from '../../services/urban/AccessibilityScorecardService.ts';

async function withTestServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('accessibilityRoutes HTTP contract', () => {
  it('returns 200 with scorecard payload when network provider is unavailable (domain response, not 500)', async () => {
    const service = new AccessibilityScorecardService();
    const app = express();
    app.use(express.json());
    app.use(createAccessibilityRouter(service));

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000123400000',
          origin: [18.4241, -33.9249],
          amenities: [],
        }),
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as { parcelSg26: string; status: string };
      assert.equal(body.parcelSg26, 'C01600070000123400000');
      assert.equal(body.status, 'unavailable');
    });
  });

  it('enforces injected requireAuthMiddleware when provided', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      createAccessibilityRouter(new AccessibilityScorecardService(), (req, res, next) => {
        if (req.headers.authorization !== 'Bearer valid-token') {
          res.status(401).json({ error: 'Authentication required' });
          return;
        }
        next();
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      const unauth = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000123400000',
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(unauth.status, 401);
    });
  });

  it('returns 400 invalid-accessibility-request for ValidationError (Null Island or missing parcelSg26)', async () => {
    const app = express();
    app.use(express.json());
    app.use(createAccessibilityRouter(new AccessibilityScorecardService()));

    await withTestServer(app, async (baseUrl) => {
      const nullIslandResp = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000123400000',
          origin: [0, 0],
        }),
      });
      assert.equal(nullIslandResp.status, 400);
      const body1 = (await nullIslandResp.json()) as { code: string; message: string };
      assert.equal(body1.code, 'invalid-accessibility-request');

      const missingParcelResp = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: '',
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(missingParcelResp.status, 400);
      const body2 = (await missingParcelResp.json()) as { code: string; message: string };
      assert.equal(body2.code, 'invalid-accessibility-request');
      assert.match(body2.message, /parcelSg26/i);
    });
  });

  it('returns 500 with a generic message on unexpected internal error and does not leak raw error.message', async () => {
    const fakeService = {
      computeScorecard: async () => {
        throw new Error('POSTGRES_INTERNAL_HOST_10_0_0_5_LEAK');
      },
    } as unknown as AccessibilityScorecardService;

    const app = express();
    app.use(express.json());
    app.use(createAccessibilityRouter(fakeService));

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000123400000',
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(resp.status, 500);
      const body = (await resp.json()) as { code: string; message: string };
      assert.equal(body.code, 'accessibility-scorecard-error');
      assert.equal(body.message, 'Failed to compute accessibility scorecard.');
      assert.ok(!JSON.stringify(body).includes('POSTGRES_INTERNAL_HOST_10_0_0_5_LEAK'));
    });
  });

  it('returns 413 payload_too_large when request body exceeds Express JSON size limit', async () => {
    const app = express();
    app.use(express.json({ limit: '512b' }));
    app.use(createAccessibilityRouter(new AccessibilityScorecardService()));
    app.use(createExpressErrorMiddleware(() => ({ NODE_ENV: 'production' })));

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000123400000',
          origin: [18.4241, -33.9249],
          padding: 'x'.repeat(2048),
        }),
      });
      assert.equal(resp.status, 413);
      const body = (await resp.json()) as { error: string; detail: string };
      assert.equal(body.error, 'payload_too_large');
    });
  });
});
