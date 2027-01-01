/**
 * ============================================================
 * FILE: src/server/routes/developmentPipelineRoutes.test.ts
 * PURPOSE:
 *   HTTP router integration tests for
 *   GET /api/planning/parcels/:sg26/development-pipeline:
 *   - Happy path returns HTTP 200 with parcelCases and nearbyCases from stubbed
 *     ODP_SPLIT_11 GeoJSON FeatureServer responses
 *   - Unauthenticated requests return HTTP 401 (both middleware and handler guard)
 *   - Rate limiter mounted in front of the router returns HTTP 429
 *   - Missing or Null-Island coordinates return HTTP 400 INVALID_PIPELINE_QUERY
 *   - Upstream outage returns HTTP 502 UPSTREAM_UNAVAILABLE and timeout returns
 *     HTTP 504 UPSTREAM_TIMEOUT with explicit payload
 *   - Unexpected runtime exceptions return HTTP 500 DEVELOPMENT_PIPELINE_ERROR
 *
 * RESPONSIBILITIES:
 *   - Verify Express router wiring, auth/rate-limit middleware, validation,
 *     outage status codes (502/504), and 500 error boundary offline
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/developmentPipelineRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./developmentPipelineRoutes.ts
 *   - ../../services/planning/developmentPipelineService.ts
 *   - ../authGuard.ts
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createDevelopmentPipelineRouter } from './developmentPipelineRoutes.ts';
import { clearDevelopmentPipelineCache } from '../../services/planning/developmentPipelineService.ts';
import type { AuthedRequest } from '../authGuard.ts';
import type { DevelopmentPipelineResult } from '../../types/developmentPipeline.ts';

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

describe('createDevelopmentPipelineRouter HTTP routes', () => {
  beforeEach(() => {
    clearDevelopmentPipelineCache();
  });

  it('returns 200 with structured parcelCases from stubbed municipal FeatureServer', async () => {
    const stubFetch: typeof fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/FeatureServer/1/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4232, -33.9249] },
                properties: {
                  OBJECTID: 101,
                  SL_PSRM_CASE_KEY: 'BDM-2026-42',
                  CASE_CAT: 'Building Plan',
                  CASE_TYPE: 'Additions & Alterations',
                  CASE_STS: 'Submitted',
                  UPD_DATE: Date.UTC(2026, 9, 15),
                  SL_LAND_PRCL_SG_KEY: 98765,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
        );
      }
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    }) as typeof fetch;

    const router = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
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
          `${baseUrl}/api/planning/parcels/C01600070000102900000/development-pipeline?lng=18.4232&lat=-33.9249&parcelKey=98765&radiusMeters=250`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(res.status, 200);
        const body = (await res.json()) as { data: DevelopmentPipelineResult };
        assert.equal(body.data.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
        assert.equal(body.data.parcelSg26, 'C01600070000102900000');
        assert.equal(body.data.parcelCases.length, 1);
        assert.equal(body.data.parcelCases[0].caseKey, 'BDM-2026-42');
      },
    );
  });

  it('returns 401 when unauthenticated and 429 when rate limited', async () => {
    const router = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const unauthRes = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=18.42&lat=-33.92`,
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
        app.use('/api/planning/parcels', rejectingLimiter);
        app.use(router);
      },
      async (baseUrl) => {
        const limitedRes = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=18.42&lat=-33.92`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(limitedRes.status, 429);
      },
    );
  });

  it('returns 400 for missing or Null-Island coordinates', async () => {
    const router = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(router);
      },
      async (baseUrl) => {
        const missingRes = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(missingRes.status, 400);
        const missingBody = (await missingRes.json()) as { code: string };
        assert.equal(missingBody.code, 'INVALID_PIPELINE_QUERY');

        const nullIslandRes = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=0&lat=0`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(nullIslandRes.status, 400);
        const nullBody = (await nullIslandRes.json()) as { code: string };
        assert.equal(nullBody.code, 'INVALID_PIPELINE_QUERY');
      },
    );
  });

  it('returns 502 on upstream failure, 504 on upstream timeout, and 500 on unexpected exception', async () => {
    // 1. Upstream HTTP 503 -> 502 UPSTREAM_UNAVAILABLE
    const outageRouter = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
      fetchImpl: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(outageRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=18.42&lat=-33.92`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(res.status, 502);
        const body = (await res.json()) as { code: string; data: DevelopmentPipelineResult };
        assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
        assert.equal(body.data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
      },
    );

    // 2. Upstream AbortError timeout -> 504 UPSTREAM_TIMEOUT
    clearDevelopmentPipelineCache();
    const timeoutRouter = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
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
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=18.43&lat=-33.93`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(res.status, 504);
        const body = (await res.json()) as { code: string; data: DevelopmentPipelineResult };
        assert.equal(body.code, 'UPSTREAM_TIMEOUT');
        assert.equal(body.data.unavailableReason, 'timeout');
      },
    );

    // 3. Unexpected exception -> 500 DEVELOPMENT_PIPELINE_ERROR
    clearDevelopmentPipelineCache();
    const crashingRouter = createDevelopmentPipelineRouter(createFakeAuthMiddleware(), {
      now: () => {
        throw new Error('unexpected internal clock failure');
      },
      hosts: ['https://stub.capetown.local/FeatureServer'],
    });

    await withTestServer(
      (app) => {
        app.use(crashingRouter);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/planning/parcels/C016/development-pipeline?lng=18.44&lat=-33.94`,
          { headers: { Authorization: 'Bearer planner-1' } },
        );
        assert.equal(res.status, 500);
        const body = (await res.json()) as { code: string; message: string };
        assert.equal(body.code, 'DEVELOPMENT_PIPELINE_ERROR');
        assert.ok(!body.message.includes('unexpected internal clock failure'));
      },
    );
  });
});
