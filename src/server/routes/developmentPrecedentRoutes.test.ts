/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.test.ts
 * PURPOSE:
 *   Offline Express HTTP tests for src/server/routes/developmentPrecedentRoutes.ts
 *   covering authentication, validation, upstream timeout (504), upstream
 *   unavailability (502), unexpected internal errors (500), and happy path (200).
 *
 * RESPONSIBILITIES:
 *   - Verify 401 when request is unauthenticated
 *   - Verify 400 when DevelopmentPrecedentInputError is raised
 *   - Verify 200 with structured precedent records on successful upstream query
 *   - Verify 504 UPSTREAM_TIMEOUT when upstream fetch aborts/times out
 *   - Verify 502 UPSTREAM_UNAVAILABLE when upstream returns HTTP 5xx
 *   - Verify 500 DEVELOPMENT_PRECEDENT_ERROR on unexpected internal exception
 *
 * ARCHITECTURE ROLE:
 *   Co-located HTTP route test suite for developmentPrecedentRoutes.ts (100% offline).
 *
 * KEY ELEMENTS:
 *   - createDevelopmentPrecedentRouter
 *   - handleDevelopmentPrecedentRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - ./developmentPrecedentRoutes.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createDevelopmentPrecedentRouter } from './developmentPrecedentRoutes.ts';
import type { AuthedRequest } from '../authGuard.ts';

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

function attachSyntheticAuth(req: express.Request, _res: express.Response, next: () => void) {
  (req as AuthedRequest).auth = {
    decodedToken: { uid: 'uid_planner_1' } as unknown as AuthedRequest['auth']['decodedToken'],
    identity: {
      uid: 'uid_planner_1',
      email: 'planner@capewise.test',
      role: 'standard_user',
      isSuperAdmin: false,
      tenantId: 'tenant_1',
    },
  };
  next();
}

describe('developmentPrecedentRoutes HTTP contract', () => {
  it('returns 401 UNAUTHENTICATED when auth middleware passes through without attaching req.auth', async () => {
    const app = express();
    app.use(createDevelopmentPrecedentRouter((_req, _res, next) => next()));

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(resp.status, 401);
      const body = (await resp.json()) as { code: string };
      assert.equal(body.code, 'UNAUTHENTICATED');
    });
  });

  it('returns 400 when erfNumber or suburb is missing (DevelopmentPrecedentInputError)', async () => {
    const app = express();
    app.use(createDevelopmentPrecedentRouter(attachSyntheticAuth));

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234`,
      );
      assert.equal(resp.status, 400);
      const body = (await resp.json()) as { code: string; message: string };
      assert.ok(body.code);
      assert.ok(body.message);
    });
  });

  it('returns 200 with structured precedent payload when upstream returns records', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 101,
                Suburb: 'SEA POINT',
                Case_ID: '70451234',
                Case_Type: 'Building Plan',
                Type_of_Work_Description: 'Additions and Alterations',
                Submission_Date: Date.UTC(2024, 2, 15),
                Approval_Date: Date.UTC(2024, 5, 20),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const app = express();
    app.use(
      createDevelopmentPrecedentRouter(attachSyntheticAuth, {
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-28T00:00:00.000Z'),
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as { data: { evidenceTier: string; records: unknown[] } };
      assert.notEqual(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.records.length, 1);
    });
  });

  it('returns 504 UPSTREAM_TIMEOUT when upstream request times out (AbortError)', async () => {
    const abortFetch: typeof fetch = async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    };

    const app = express();
    app.use(
      createDevelopmentPrecedentRouter(attachSyntheticAuth, {
        fetchImpl: abortFetch,
        timeoutMs: 50,
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(resp.status, 504);
      const body = (await resp.json()) as {
        code: string;
        data: { evidenceTier: string; unavailableReason: string };
      };
      assert.equal(body.code, 'UPSTREAM_TIMEOUT');
      assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.unavailableReason, 'timeout');
    });
  });

  it('returns 502 UPSTREAM_UNAVAILABLE when upstream responds with HTTP 503', async () => {
    const unavailableFetch: typeof fetch = async () =>
      new Response('Service Unavailable', { status: 503 });

    const app = express();
    app.use(
      createDevelopmentPrecedentRouter(attachSyntheticAuth, {
        fetchImpl: unavailableFetch,
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(resp.status, 502);
      const body = (await resp.json()) as {
        code: string;
        data: { evidenceTier: string };
      };
      assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    });
  });

  it('returns 500 DEVELOPMENT_PRECEDENT_ERROR without leaking internal exception details', async () => {
    const crashingNow = () => {
      throw new Error('SECRET_INTERNAL_CLOCK_FAILURE');
    };

    const app = express();
    app.use(
      createDevelopmentPrecedentRouter(attachSyntheticAuth, {
        fetchImpl: async () =>
          new Response(JSON.stringify({ features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        now: crashingNow,
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      const resp = await fetch(
        `${baseUrl}/api/planning/parcels/C01600070000123400000/development-precedent?erfNumber=1234&suburb=SEA%20POINT`,
      );
      assert.equal(resp.status, 500);
      const body = (await resp.json()) as { code: string; message: string };
      assert.equal(body.code, 'DEVELOPMENT_PRECEDENT_ERROR');
      assert.equal(body.message, 'Development precedent could not be resolved.');
      assert.ok(!JSON.stringify(body).includes('SECRET_INTERNAL_CLOCK_FAILURE'));
    });
  });
});
