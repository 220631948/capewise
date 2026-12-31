/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.test.ts
 * PURPOSE:
 *   HTTP router integration tests for GET /api/suburbs/stress:
 *   - Happy path returns HTTP 200 with Cache-Control: public, max-age=300
 *     and forwards parsed query parameters to the injected snapshot loader
 *   - Upstream outage (provenance === 'upstream-unavailable') returns HTTP 503
 *     with Cache-Control: no-store and code UPSTREAM_UNAVAILABLE
 *   - Rate limiter middleware rejects excess requests with HTTP 429
 *   - Unexpected exceptions return HTTP 500 with Cache-Control: no-store and
 *     a generic error message (no internal error leak)
 *
 * RESPONSIBILITIES:
 *   - Verify Express router wiring, cache headers, outage status codes,
 *     rate-limiting middleware, and error boundaries offline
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

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createSuburbStressRouter } from './suburbStressRoutes.ts';
import type {
  SuburbStressQueryOptions,
  SuburbStressSnapshot,
} from '../../services/suburbStressService.ts';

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

function makeSnapshot(overrides: Partial<SuburbStressSnapshot> = {}): SuburbStressSnapshot {
  return {
    rows: [
      {
        suburb: 'WOODSTOCK',
        propertyCount: 840,
        gv2022MedianZar: 1_950_000,
        gv2025MedianZar: 2_300_000,
        gvDeltaPct: 17.9,
        c3OpenCount: null,
        c3Per100Properties: null,
        waterUsageIndex: null,
        arrearsSharePct: null,
        stressScore: null,
        stressTier: 'MODERATE',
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
    unavailableReason: null,
    retrievedAt: '2026-12-30T10:00:00.000Z',
    attribution: 'City of Cape Town Open Data Portal',
    ...overrides,
  };
}

describe('createSuburbStressRouter HTTP routes', () => {
  it('returns 200 with public cache header for live data and forwards query parameters', async () => {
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
      assert.equal(body.data.provenance, 'live-arcgis-valuation-roll');
      assert.equal(body.data.rows.length, 1);
      assert.equal(body.data.rows[0].suburb, 'WOODSTOCK');
    });

    assert.equal(receivedOpts.length, 1);
    assert.deepEqual(receivedOpts[0], {
      search: 'woodstock',
      minSample: 50,
      includeIndustrial: true,
      includeSuppressed: true,
      limit: 10,
    });
  });

  it('returns 503 with Cache-Control: no-store and UPSTREAM_UNAVAILABLE when provenance is upstream-unavailable', async () => {
    const outageSnapshot = makeSnapshot({
      rows: [],
      totalAvailable: 0,
      returnedCount: 0,
      provenance: 'upstream-unavailable',
      unavailableReason: 'http_503',
    });

    const router = createSuburbStressRouter(undefined, {
      getSuburbStressSnapshot: async () => outageSnapshot,
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/suburbs/stress`);
      assert.equal(res.status, 503);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = (await res.json()) as {
        code: string;
        message: string;
        data: SuburbStressSnapshot;
      };
      assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
      assert.equal(body.data.provenance, 'upstream-unavailable');
      assert.equal(body.data.rows.length, 0);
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

  it('returns 500 with Cache-Control: no-store and generic message on unexpected service error', async () => {
    const router = createSuburbStressRouter(undefined, {
      getSuburbStressSnapshot: async () => {
        throw new Error('sensitive internal stack detail');
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/suburbs/stress`);
      assert.equal(res.status, 500);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = (await res.json()) as { code: string; message: string };
      assert.equal(body.code, 'SUBURB_STRESS_ERROR');
      assert.ok(!body.message.includes('sensitive internal stack detail'));
    });
  });
});
