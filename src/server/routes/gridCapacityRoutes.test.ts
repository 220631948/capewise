/**
 * ============================================================
 * FILE: src/server/routes/gridCapacityRoutes.test.ts
 * PURPOSE:
 *   HTTP router integration tests for GET /api/infrastructure/grid-capacity:
 *   - Happy path returns HTTP 200 with transmission and distribution capacity
 *     zones from stubbed ODP_SPLIT_12 FeatureServer responses
 *   - Unauthenticated requests return HTTP 401
 *   - Rate limiter mounted in front of the router returns HTTP 429
 *   - Missing or Null-Island coordinates return HTTP 400 INVALID_GRID_QUERY
 *   - Upstream outage returns HTTP 502 UPSTREAM_UNAVAILABLE and timeout returns
 *     HTTP 504 UPSTREAM_TIMEOUT with explicit payload
 *   - Unexpected runtime exceptions return HTTP 500 GRID_CAPACITY_ERROR
 *
 * RESPONSIBILITIES:
 *   - Verify Express router wiring, auth/rate-limit middleware, validation,
 *     outage status codes (502/504), and 500 error boundary offline
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/gridCapacityRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./gridCapacityRoutes.ts
 *   - ../../services/infrastructure/gridCapacityService.ts
 *   - ../authGuard.ts
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createGridCapacityRouter } from './gridCapacityRoutes.ts';
import { clearGridCapacityCache } from '../../services/infrastructure/gridCapacityService.ts';
import type { AuthedRequest } from '../authGuard.ts';
import type { GridCapacityResult } from '../../types/gridCapacity.ts';

function createFakeAuthMiddleware(): RequestHandler {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
      return;
    }
    const uid = authHeader.slice('Bearer '.length).trim();
    (req as AuthedRequest).auth = {
      decodedToken: { uid } as AuthedRequest['auth']['decodedToken'],
      identity: {
        uid,
        role: 'standard_user',
        email: `${uid}@example.com`,
        isSuperAdmin: false,
      },
    };
    next();
  };
}

async function withTestServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('createGridCapacityRouter HTTP routes', () => {
  beforeEach(() => {
    clearGridCapacityCache();
  });

  it('returns 200 with transmission and distribution zones from stubbed FeatureServer', async () => {
    const stubFetch: typeof fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/FeatureServer/36/query')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  Status: 'Firm',
                  Voltage_kV: 132,
                  Instld_MVA: 160,
                  NumSpreBkr: 2,
                  Year: 2025,
                  Substation: 'Roggebaai',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 2,
                MAINSUBSTATION: 'Roggebaai Main',
                VOLTAGE: '132/11kV',
                Instld_MVA: 80,
                Firm_MVA: 40,
                Firm: 1,
                Spare: 1,
                Trfr: 2,
                NumSpreBkr: 3,
                TX_DX: 'DX',
                I3ph_kA1: 18.5,
                I3ph_kA2: 20.1,
                Year: 2025,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const router = createGridCapacityRouter(createFakeAuthMiddleware(), {
      fetchImpl: stubFetch,
      now: () => new Date('2026-12-30T10:00:00.000Z'),
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.4232&lat=-33.9249&sg26=C01600070000102900000`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(res.status, 200);
        const body = (await res.json()) as { data: GridCapacityResult };
        assert.equal(body.data.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
        assert.equal(body.data.parcelSg26, 'C01600070000102900000');
        assert.equal(body.data.transmissionZones.length, 1);
        assert.equal(body.data.distributionZones.length, 1);
        assert.equal(body.data.transmissionZones[0].substation, 'Roggebaai');
      },
    );
  });

  it('returns 401 when unauthenticated and 429 when rate limited', async () => {
    const router = createGridCapacityRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const unauthRes = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.42&lat=-33.92`,
        );
        assert.equal(unauthRes.status, 401);
        const unauthBody = (await unauthRes.json()) as { code: string };
        assert.equal(unauthBody.code, 'UNAUTHENTICATED');
      },
    );

    const rejectingLimiter: RequestHandler = (_req, res) => {
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests.' });
    };

    await withTestServer(
      (app) => {
        app.use('/api/infrastructure/grid-capacity', rejectingLimiter);
        app.use(router);
      },
      async (baseUrl) => {
        const limitedRes = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.42&lat=-33.92`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(limitedRes.status, 429);
      },
    );
  });

  it('returns 400 for missing or Null-Island coordinates', async () => {
    const router = createGridCapacityRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const missingRes = await fetch(`${baseUrl}/api/infrastructure/grid-capacity`, {
          headers: { Authorization: 'Bearer engineer-1' },
        });
        assert.equal(missingRes.status, 400);
        assert.equal(missingRes.headers.get('cache-control'), 'no-store');
        const missingBody = (await missingRes.json()) as { code: string };
        assert.equal(missingBody.code, 'INVALID_GRID_QUERY');

        const nullIslandRes = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=0&lat=0`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(nullIslandRes.status, 400);
        assert.equal(nullIslandRes.headers.get('cache-control'), 'no-store');
        const nullBody = (await nullIslandRes.json()) as { code: string };
        assert.equal(nullBody.code, 'INVALID_GRID_QUERY');
      },
    );
  });

  it('returns 502 on upstream failure, 504 on upstream timeout, and 500 on unexpected exception', async () => {
    // 1. Upstream HTTP 503 -> 502 UPSTREAM_UNAVAILABLE
    const outageRouter = createGridCapacityRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(outageRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.42&lat=-33.92`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const body = (await res.json()) as { code: string; data: GridCapacityResult };
        assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
        assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      },
    );

    // 2. Upstream AbortError timeout -> 504 UPSTREAM_TIMEOUT
    clearGridCapacityCache();
    const timeoutRouter = createGridCapacityRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      }) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(timeoutRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.43&lat=-33.93`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(res.status, 504);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const body = (await res.json()) as { code: string; data: GridCapacityResult };
        assert.equal(body.code, 'UPSTREAM_TIMEOUT');
        assert.equal(body.data.unavailableReason, 'timeout');
      },
    );

    // 3. Unexpected exception -> 500 GRID_CAPACITY_ERROR with no-store and Sentry capture
    clearGridCapacityCache();
    const captured: unknown[] = [];
    const crashingRouter = createGridCapacityRouter(createFakeAuthMiddleware(), {
      now: () => {
        throw new Error('unexpected internal grid failure');
      },
      hosts: ['https://stub.capetown.local/FeatureServer'],
      captureException: (err) => captured.push(err),
    });

    await withTestServer(
      (app) => {
        app.use(crashingRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity?lng=18.44&lat=-33.94`,
          { headers: { Authorization: 'Bearer engineer-1' } },
        );
        assert.equal(res.status, 500);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const body = (await res.json()) as { code: string; message: string };
        assert.equal(body.code, 'GRID_CAPACITY_ERROR');
        assert.ok(!body.message.includes('unexpected internal grid failure'));
        assert.equal(captured.length, 1);
      },
    );
  });

  it('sets Cache-Control: no-store and reports Sentry exceptions on /summary error paths', async () => {
    clearGridCapacityCache();
    const captured: unknown[] = [];
    const summaryBoom = new Error('summary query crashed');
    const router = createGridCapacityRouter(createFakeAuthMiddleware(), {
      now: () => new Date('2026-12-30T10:00:00.000Z'),
      fetchImpl: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
      captureException: (err) => captured.push(err),
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const badReq = await fetch(`${baseUrl}/api/infrastructure/grid-capacity/summary?lng=0&lat=0`);
        assert.equal(badReq.status, 400);
        assert.equal(badReq.headers.get('cache-control'), 'no-store');

        const outage = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity/summary?lng=18.45&lat=-33.95`,
        );
        assert.equal(outage.status, 502);
        assert.equal(outage.headers.get('cache-control'), 'no-store');
      },
    );

    clearGridCapacityCache();
    let nowCalls = 0;
    const crashingSummaryRouter = createGridCapacityRouter(createFakeAuthMiddleware(), {
      now: () => {
        nowCalls += 1;
        if (nowCalls === 1) return new Date('2026-12-30T10:00:00.000Z');
        throw summaryBoom;
      },
      hosts: ['https://stub.capetown.local/FeatureServer'],
      captureException: (err) => captured.push(err),
    });

    await withTestServer(
      (app) => {
        app.use(crashingSummaryRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/infrastructure/grid-capacity/summary?lng=18.46&lat=-33.96`,
        );
        assert.equal(res.status, 500);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const body = (await res.json()) as { code: string };
        assert.equal(body.code, 'GRID_CAPACITY_SUMMARY_ERROR');
        assert.equal(captured.length, 1);
        assert.equal(captured[0], summaryBoom);
      },
    );
  });
});
