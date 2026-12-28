/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.test.ts
 * PURPOSE:
 *   Co-located HTTP unit tests for POST /api/accessibility/scorecard
 *   verifying 200 scorecard responses, 400 ValidationError handling,
 *   500 generic error redaction, and auth middleware wiring.
 * RESPONSIBILITIES:
 *   - Confirm valid requests return HTTP 200 with scorecard payload
 *   - Confirm ValidationError returns HTTP 400 with structured code
 *   - Confirm unexpected errors return HTTP 500 without leaking error.message
 *   - Confirm optional requireAuthMiddleware blocks unauthenticated callers
 * ARCHITECTURE ROLE:
 *   Co-located route test suite for src/server/routes/accessibilityRoutes.ts.
 * KEY ELEMENTS:
 *   - createAccessibilityRouter
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./accessibilityRoutes.ts
 *   - ../../services/urban/AccessibilityScorecardService.ts
 *   - ../../services/spatial-validation.service.ts
 * DATA FLOW:
 *   Input: Local loopback HTTP POST requests to /api/accessibility/scorecard
 *   Output: Status code and JSON contract assertions
 * CHANGE NOTES:
 *   - Added with HTTP 500 redaction fix for unexpected internal failures.
 * AI AGENT NOTES:
 *   - Runs completely offline using synthetic providers and ephemeral ports.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';
import express, { type Request, type Response } from 'express';
import { createAccessibilityRouter } from './accessibilityRoutes.ts';
import { AccessibilityScorecardService } from '../../services/urban/AccessibilityScorecardService.ts';
import { ValidationError } from '../../services/spatial-validation.service.ts';

async function withAccessibilityServer(
  service: AccessibilityScorecardService,
  requireAuthMiddleware: ((req: Request, res: Response, next: () => void) => unknown) | undefined,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(createAccessibilityRouter(service, requireAuthMiddleware));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('accessibilityRoutes', () => {
  test('returns HTTP 200 with explicit unavailable scorecard when valid origin is provided', async () => {
    const service = new AccessibilityScorecardService();
    await withAccessibilityServer(service, undefined, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000012300000',
          origin: [18.4241, -33.9249],
          amenities: [],
        }),
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as { status: string; parcelSg26: string };
      assert.equal(body.status, 'unavailable');
      assert.equal(body.parcelSg26, 'C01600070000012300000');
    });
  });

  test('returns HTTP 400 when service throws ValidationError (e.g., Null Island or missing parcelSg26)', async () => {
    const service = new AccessibilityScorecardService();
    await withAccessibilityServer(service, undefined, async (baseUrl) => {
      const nullIslandRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000012300000',
          origin: [0, 0],
        }),
      });
      assert.equal(nullIslandRes.status, 400);
      const nullIslandBody = (await nullIslandRes.json()) as { code: string; message: string };
      assert.equal(nullIslandBody.code, 'invalid-accessibility-request');
      assert.match(nullIslandBody.message, /Null-Island/);

      const missingSg26Res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(missingSg26Res.status, 400);
      const missingBody = (await missingSg26Res.json()) as { code: string; message: string };
      assert.equal(missingBody.code, 'invalid-accessibility-request');
      assert.match(missingBody.message, /parcelSg26/);
    });
  });

  test('returns HTTP 400 for explicit custom ValidationError', async () => {
    const stubService = {
      computeScorecard: async () => {
        throw new ValidationError('Invalid coordinate tuple', 'invalid-coord');
      },
    } as unknown as AccessibilityScorecardService;

    await withAccessibilityServer(stubService, undefined, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ parcelSg26: 'SG26', origin: [18.4, -33.9] }),
      });
      assert.equal(response.status, 400);
      const body = (await response.json()) as { code: string; message: string };
      assert.equal(body.code, 'invalid-accessibility-request');
      assert.equal(body.message, 'Invalid coordinate tuple');
    });
  });

  test('returns HTTP 500 with generic message on unexpected internal error without leaking error.message', async () => {
    const internalSecret = 'INTERNAL_DB_HOST_10.0.0.42_FAILURE';
    const stubService = {
      computeScorecard: async () => {
        throw new Error(internalSecret);
      },
    } as unknown as AccessibilityScorecardService;

    await withAccessibilityServer(stubService, undefined, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000012300000',
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(response.status, 500);
      const text = await response.text();
      assert.equal(text.includes(internalSecret), false, 'raw internal error.message must not leak');
      const body = JSON.parse(text) as { code: string; message: string };
      assert.equal(body.code, 'accessibility-scorecard-error');
      assert.equal(body.message, 'Accessibility scorecard could not be computed.');
    });
  });

  test('enforces requireAuthMiddleware when provided', async () => {
    const service = new AccessibilityScorecardService();
    const rejectUnauth = (_req: Request, res: Response) => {
      res.status(401).json({ error: 'Authentication required' });
    };

    await withAccessibilityServer(service, rejectUnauth, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000012300000',
          origin: [18.4241, -33.9249],
        }),
      });
      assert.equal(response.status, 401);
    });
  });
});
