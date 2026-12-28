/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.test.ts
 * PURPOSE:
 *   Co-located HTTP and handler unit tests for
 *   GET /api/planning/parcels/:sg26/development-precedent.
 * RESPONSIBILITIES:
 *   - Verify 401 rejection for unauthenticated requests
 *   - Verify 400 validation errors for missing erfNumber or suburb
 *   - Verify 200 success payload with statutory building-plan approvals
 *   - Verify 504 UPSTREAM_TIMEOUT on upstream timeout
 *   - Verify 502 UPSTREAM_UNAVAILABLE on non-timeout upstream failure
 *   - Verify 500 generic error response on unexpected exceptions
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for src/server/routes/developmentPrecedentRoutes.ts.
 * KEY ELEMENTS:
 *   - createDevelopmentPrecedentRouter, handleDevelopmentPrecedentRequest
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./developmentPrecedentRoutes.ts
 *   - ../../services/planning/developmentPrecedentService.ts
 * DATA FLOW:
 *   Input: Local loopback HTTP GET requests with injected fetch stubs
 *   Output: HTTP status code and JSON contract assertions
 * CHANGE NOTES:
 *   - Initial co-located test suite covering 200/400/401/500/502/504 paths.
 * AI AGENT NOTES:
 *   - Never makes live network requests; all upstream calls are stubbed.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';
import express, { type Request, type Response as ExpressResponse } from 'express';
import {
  createDevelopmentPrecedentRouter,
  handleDevelopmentPrecedentRequest,
} from './developmentPrecedentRoutes.ts';
import type { DevelopmentPrecedentDependencies } from '../../services/planning/developmentPrecedentService.ts';
import type { AuthedRequest } from '../authGuard.ts';

async function withPrecedentServer(
  requireAuthMiddleware: (req: Request, res: ExpressResponse, next: () => void) => unknown,
  deps: DevelopmentPrecedentDependencies,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(createDevelopmentPrecedentRouter(requireAuthMiddleware, deps));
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

const attachAuthedUser = (req: Request, _res: ExpressResponse, next: () => void) => {
  (req as AuthedRequest).auth = {
    decodedToken: { uid: 'planner-1' } as never,
    identity: {
      uid: 'planner-1',
      email: 'planner@capewise.test',
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant-1',
    },
  };
  next();
};

describe('developmentPrecedentRoutes', () => {
  test('returns 401 UNAUTHENTICATED when request has neither req.auth nor req.user', async () => {
    const passThrough = (_req: Request, _res: ExpressResponse, next: () => void) => next();
    await withPrecedentServer(passThrough, {}, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(response.status, 401);
      const body = (await response.json()) as { code: string };
      assert.equal(body.code, 'UNAUTHENTICATED');
    });
  });

  test('returns 400 when erfNumber or suburb query parameters are missing', async () => {
    await withPrecedentServer(attachAuthedUser, {}, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234`,
      );
      assert.equal(response.status, 400);
      const body = (await response.json()) as { code: string; message: string };
      assert.ok(body.code);
      assert.ok(body.message);
    });
  });

  test('returns 200 with parcel precedent approvals on healthy upstream response', async () => {
    const deps: DevelopmentPrecedentDependencies = {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 101,
                  ERF_Number: 1234,
                  Suburb: 'SEA POINT',
                  Case_ID: 'BP-2025-001',
                  Case_Type: 'Building Plan',
                  Submission_Date: 1735689600000,
                  Approval_Date: 1738368000000,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
      now: () => new Date('2026-12-28T08:00:00.000Z'),
    };

    await withPrecedentServer(attachAuthedUser, deps, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        data: { evidenceTier: string; records: unknown[] };
      };
      assert.notEqual(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.records.length, 1);
    });
  });

  test('returns 504 UPSTREAM_TIMEOUT when upstream fetch times out', async () => {
    const deps: DevelopmentPrecedentDependencies = {
      fetchImpl: (async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'AbortError';
        throw err;
      }) as unknown as typeof fetch,
      now: () => new Date('2026-12-28T08:00:00.000Z'),
    };

    await withPrecedentServer(attachAuthedUser, deps, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(response.status, 504);
      const body = (await response.json()) as {
        code: string;
        data: { evidenceTier: string; unavailableReason: string };
      };
      assert.equal(body.code, 'UPSTREAM_TIMEOUT');
      assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.unavailableReason, 'timeout');
    });
  });

  test('returns 502 UPSTREAM_UNAVAILABLE when upstream returns HTTP 500', async () => {
    const deps: DevelopmentPrecedentDependencies = {
      fetchImpl: (async () =>
        new Response('upstream error', { status: 500 })) as unknown as typeof fetch,
      now: () => new Date('2026-12-28T08:00:00.000Z'),
    };

    await withPrecedentServer(attachAuthedUser, deps, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(response.status, 502);
      const body = (await response.json()) as {
        code: string;
        data: { evidenceTier: string };
      };
      assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    });
  });

  test('handleDevelopmentPrecedentRequest returns 500 on unexpected non-input error', async () => {
    let statusCode = 0;
    let payload: unknown = null;
    const req = {
      auth: { identity: { uid: 'planner-1' } },
      params: { sg26: 'C01600070000123400000' },
      query: { erfNumber: '1234', suburb: 'SEA POINT' },
    } as unknown as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(body: unknown) {
        payload = body;
        return res;
      },
    } as unknown as ExpressResponse;

    await handleDevelopmentPrecedentRequest(req, res, {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ features: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
      now: () => {
        throw new Error('unexpected internal clock error');
      },
    });

    assert.equal(statusCode, 500);
    assert.deepEqual(payload, {
      code: 'DEVELOPMENT_PRECEDENT_ERROR',
      message: 'Development precedent could not be resolved.',
    });
  });
});
