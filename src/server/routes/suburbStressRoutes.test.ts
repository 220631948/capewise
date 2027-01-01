/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.test.ts
 * PURPOSE:
 *   Unit and Express HTTP integration tests for GET /api/suburbs/stress:
 *   - Live valuation roll snapshot caching (HTTP 200, Cache-Control: public, max-age=300)
 *   - Upstream unavailability (HTTP 502, Cache-Control: no-store, UPSTREAM_UNAVAILABLE)
 *   - Upstream timeout (HTTP 504, Cache-Control: no-store, UPSTREAM_TIMEOUT)
 *   - Rate-limit middleware rejection (HTTP 429 without invoking service)
 *   - Unexpected exceptions (HTTP 500, Cache-Control: no-store, sendSafeError logging/redaction)
 *   - Express router wiring with optional rate limiter and dependency injection
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/suburbStressRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./suburbStressRoutes.ts
 *   - ../../services/suburbStressService.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express, { type Request, type RequestHandler, type Response } from 'express';
import {
  createSuburbStressRouter,
  handleSuburbStressRequest,
} from './suburbStressRoutes.ts';
import type {
  SuburbStressQueryOptions,
  SuburbStressSnapshot,
} from '../../services/suburbStressService.ts';

function makeSnapshot(overrides: Partial<SuburbStressSnapshot> = {}): SuburbStressSnapshot {
  return {
    rows: [
      {
        suburb: 'WOODSTOCK',
        propertyCount: 4120,
        gv2022MedianZar: 2_000_000,
        gv2025MedianZar: 2_400_000,
        gvDeltaPct: 20.0,
        c3OpenCount: null,
        c3Per100Properties: null,
        waterUsageIndex: null,
        arrearsSharePct: null,
        stressScore: null,
        stressTier: 'UNSCORED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
    ],
    totalAvailable: 1,
    returnedCount: 1,
    quarantinedCount: 0,
    suppressedCount: 0,
    minSampleFloor: 200,
    suppressionThreshold: 5,
    provenance: 'live-arcgis-valuation-roll',
    dimensionProvenance: {
      valuations: { datasetId: 'DATA-033', status: 'live', reason: null },
      c3ServiceRequests: { datasetId: 'DATA-038', status: 'unavailable', reason: 'http_503' },
      waterBilling: { datasetId: 'DATA-034', status: 'unavailable', reason: 'http_503' },
      arrears: { datasetId: 'DATA-037', status: 'unavailable', reason: 'not_joined' },
    },
    unavailableReason: null,
    retrievedAt: '2026-12-31T00:00:00.000Z',
    attribution: 'City of Cape Town Open Data Portal',
    ...overrides,
  };
}

function makeMockRes() {
  const headers = new Map<string, string>();
  const state: { statusCode?: number; body?: unknown; headers: Map<string, string> } = {
    headers,
  };
  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(body: unknown) {
      state.body = body;
      return this;
    },
  };
  return { res: res as unknown as Response, state };
}

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(router);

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

describe('suburbStressRoutes', () => {
  it('returns HTTP 200 with Cache-Control: public, max-age=300 for live snapshots and forwards query options', async () => {
    const liveSnapshot = makeSnapshot();
    let capturedOpts: SuburbStressQueryOptions | undefined;

    const req = {
      query: {
        search: 'wood',
        minSample: '50',
        limit: '25',
        includeIndustrial: 'true',
        includeSuppressed: 'true',
      },
    } as unknown as Request;
    const { res, state } = makeMockRes();

    await handleSuburbStressRequest(req, res, {
      getSnapshot: async (opts) => {
        capturedOpts = opts;
        return liveSnapshot;
      },
    });

    assert.equal(state.statusCode, 200);
    assert.equal(state.headers.get('cache-control'), 'public, max-age=300');
    assert.deepEqual(state.body, { data: liveSnapshot });
    assert.deepEqual(capturedOpts, {
      search: 'wood',
      minSample: 50,
      limit: 25,
      includeIndustrial: true,
      includeSuppressed: true,
    });
  });

  it('returns HTTP 502 with Cache-Control: no-store and UPSTREAM_UNAVAILABLE for upstream outages', async () => {
    for (const reason of ['http_503', 'arcgis_error_400', 'upstream_error']) {
      const outageSnapshot = makeSnapshot({
        rows: [],
        totalAvailable: 0,
        returnedCount: 0,
        provenance: 'upstream-unavailable',
        unavailableReason: reason,
      });

      const req = { query: {} } as unknown as Request;
      const { res, state } = makeMockRes();

      await handleSuburbStressRequest(req, res, {
        getSnapshot: async () => outageSnapshot,
      });

      assert.equal(state.statusCode, 502, `expected 502 for ${reason}`);
      assert.equal(state.headers.get('cache-control'), 'no-store');
      const body = state.body as Record<string, unknown>;
      assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
      assert.equal(typeof body.message, 'string');
      assert.deepEqual(body.data, outageSnapshot);
    }
  });

  it('returns HTTP 504 with Cache-Control: no-store and UPSTREAM_TIMEOUT when unavailableReason is timeout', async () => {
    const timeoutSnapshot = makeSnapshot({
      rows: [],
      totalAvailable: 0,
      returnedCount: 0,
      provenance: 'upstream-unavailable',
      unavailableReason: 'timeout',
    });

    const req = { query: {} } as unknown as Request;
    const { res, state } = makeMockRes();

    await handleSuburbStressRequest(req, res, {
      getSnapshot: async () => timeoutSnapshot,
    });

    assert.equal(state.statusCode, 504);
    assert.equal(state.headers.get('cache-control'), 'no-store');
    const body = state.body as Record<string, unknown>;
    assert.equal(body.code, 'UPSTREAM_TIMEOUT');
    assert.equal(typeof body.message, 'string');
    assert.deepEqual(body.data, timeoutSnapshot);
  });

  it('sets Cache-Control: no-store and delegates unexpected errors to sendSafeError without leaking internal details in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const originalConsoleError = console.error;
    const loggedCalls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      loggedCalls.push(args);
    };
    process.env.NODE_ENV = 'production';

    try {
      const req = { query: {} } as unknown as Request;
      const { res, state } = makeMockRes();

      await handleSuburbStressRequest(req, res, {
        getSnapshot: async () => {
          throw new Error('ECONNREFUSED https://internal-gis.local:8443/secret-token');
        },
      });

      assert.equal(state.statusCode, 500);
      assert.equal(state.headers.get('cache-control'), 'no-store');
      const body = state.body as Record<string, unknown>;
      assert.equal(body.code, 'SUBURB_STRESS_ERROR');
      assert.equal(body.error, 'Suburb stress benchmarks could not be assembled.');
      assert.ok(
        !String(body.error).includes('internal-gis.local'),
        'production 500 response must not leak internal upstream host details',
      );
      assert.equal(loggedCalls.length, 1);
      assert.equal(loggedCalls[0][0], '[SAFE_ERROR]');
    } finally {
      console.error = originalConsoleError;
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('serves GET /api/suburbs/stress via createSuburbStressRouter with optional limiter and DI', async () => {
    let limiterHits = 0;
    let nextSnapshot: SuburbStressSnapshot = makeSnapshot();

    const router = createSuburbStressRouter(
      (_req, _res, next) => {
        limiterHits += 1;
        next();
      },
      {
        getSnapshot: async () => nextSnapshot,
      },
    );

    await withTestServer(router, async (baseUrl) => {
      const liveRes = await fetch(`${baseUrl}/api/suburbs/stress`);
      assert.equal(liveRes.status, 200);
      assert.equal(liveRes.headers.get('cache-control'), 'public, max-age=300');
      const liveJson = (await liveRes.json()) as { data: SuburbStressSnapshot };
      assert.equal(liveJson.data.provenance, 'live-arcgis-valuation-roll');

      nextSnapshot = makeSnapshot({
        rows: [],
        totalAvailable: 0,
        returnedCount: 0,
        provenance: 'upstream-unavailable',
        unavailableReason: 'timeout',
      });
      const timeoutRes = await fetch(`${baseUrl}/api/suburbs/stress`);
      assert.equal(timeoutRes.status, 504);
      assert.equal(timeoutRes.headers.get('cache-control'), 'no-store');
      const timeoutJson = (await timeoutRes.json()) as {
        code: string;
        data: SuburbStressSnapshot;
      };
      assert.equal(timeoutJson.code, 'UPSTREAM_TIMEOUT');
      assert.equal(timeoutJson.data.unavailableReason, 'timeout');

      assert.equal(limiterHits, 2);
    });
  });

  it('enforces rate-limit middleware and returns 429 without invoking the service', async () => {
    let serviceCalls = 0;
    const rejectingLimiter: RequestHandler = (_req, res) => {
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests.' });
    };

    const router = createSuburbStressRouter(rejectingLimiter, {
      getSuburbStressSnapshot: async () => {
        serviceCalls += 1;
        return makeSnapshot();
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/suburbs/stress`);
      assert.equal(res.status, 429);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'RATE_LIMITED');
    });

    assert.equal(serviceCalls, 0);
  });

  it('forwards parsed query parameters over HTTP using getSuburbStressSnapshot DI alias', async () => {
    const receivedOpts: SuburbStressQueryOptions[] = [];
    const liveSnapshot = makeSnapshot();

    const router = createSuburbStressRouter(undefined, {
      getSuburbStressSnapshot: async (opts = {}) => {
        receivedOpts.push(opts);
        return liveSnapshot;
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(
        `${baseUrl}/api/suburbs/stress?search=woodstock&minSample=50&limit=10&includeIndustrial=true&includeSuppressed=true`,
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
      const body = (await res.json()) as { data: SuburbStressSnapshot };
      assert.equal(body.data.rows[0].suburb, 'WOODSTOCK');
    });

    assert.deepEqual(receivedOpts, [
      {
        search: 'woodstock',
        minSample: 50,
        includeIndustrial: true,
        includeSuppressed: true,
        limit: 10,
      },
    ]);
  });
});
