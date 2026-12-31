/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   HTTP router integration tests for Acquisition & Disposal Radar routes:
 *   - GET /api/planning/acquisition-radar/preview (public, rate-limited)
 *   - GET /api/planning/acquisition-radar (authenticated, rate-limited)
 *   Covers happy paths (200), auth rejection (401), rate-limit rejection (429)
 *   on both endpoints, and structured HTTP 500 error boundaries on unexpected
 *   service failures.
 *
 * RESPONSIBILITIES:
 *   - Verify Express router wiring, middleware ordering, cache headers, and
 *     error boundaries offline with injected service dependencies
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/acquisitionRadarRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./acquisitionRadarRoutes.ts
 *   - ../../services/planning/acquisitionRadarService.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createAcquisitionRadarRouter } from './acquisitionRadarRoutes.ts';
import type { AcquisitionRadarResult } from '../../services/planning/acquisitionRadarService.ts';

function createFakeAuthMiddleware(): RequestHandler {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
      return;
    }
    next();
  };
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

describe('createAcquisitionRadarRouter HTTP routes', () => {
  it('serves 200 for public preview and authenticated full list with expected parameters', async () => {
    const calls: Array<{ suburb?: string; authenticated: boolean; limit?: number }> = [];
    const fakeResult: AcquisitionRadarResult = {
      items: [],
      totalMatched: 0,
      truncatedForPublic: false,
      maxPerSuburb: 3,
      dataStatus: 'illustrative-preview',
      disclaimer: 'Illustrative preview rankings',
      retrievedAt: '2026-12-30T10:00:00.000Z',
    };

    const router = createAcquisitionRadarRouter(createFakeAuthMiddleware(), undefined, {
      getAcquisitionRadar: (opts) => {
        calls.push(opts);
        return {
          ...fakeResult,
          maxPerSuburb: opts.authenticated ? null : 3,
        };
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview?suburb=woodstock`);
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.headers.get('cache-control'), 'public, max-age=300');
      const previewBody = (await previewRes.json()) as { data: AcquisitionRadarResult };
      assert.equal(previewBody.data.maxPerSuburb, 3);

      const fullRes = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=bellville&limit=15`, {
        headers: { Authorization: 'Bearer analyst-1' },
      });
      assert.equal(fullRes.status, 200);
      const fullBody = (await fullRes.json()) as { data: AcquisitionRadarResult };
      assert.equal(fullBody.data.maxPerSuburb, null);
    });

    assert.deepEqual(calls, [
      { suburb: 'woodstock', authenticated: false },
      { suburb: 'bellville', authenticated: true, limit: 15 },
    ]);
  });

  it('rejects unauthenticated GET /api/planning/acquisition-radar with 401', async () => {
    let serviceCalls = 0;
    const router = createAcquisitionRadarRouter(createFakeAuthMiddleware(), undefined, {
      getAcquisitionRadar: () => {
        serviceCalls += 1;
        throw new Error('should not run');
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar`);
      assert.equal(res.status, 401);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'UNAUTHENTICATED');
    });

    assert.equal(serviceCalls, 0);
  });

  it('invokes rate limiter on both preview and authenticated full routes and returns 429 when rejected', async () => {
    const limitedPaths: string[] = [];
    const rejectingLimiter: RequestHandler = (req, res) => {
      limitedPaths.push(req.path);
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests.' });
    };

    const router = createAcquisitionRadarRouter(createFakeAuthMiddleware(), rejectingLimiter);

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview`);
      assert.equal(previewRes.status, 429);

      const fullRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
        headers: { Authorization: 'Bearer analyst-1' },
      });
      assert.equal(fullRes.status, 429);
    });

    assert.deepEqual(limitedPaths, [
      '/api/planning/acquisition-radar/preview',
      '/api/planning/acquisition-radar',
    ]);
  });

  it('catches unexpected service exceptions with structured HTTP 500 on both routes', async () => {
    const router = createAcquisitionRadarRouter(createFakeAuthMiddleware(), undefined, {
      getAcquisitionRadar: () => {
        throw new Error('internal scoring failure details');
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview`);
      assert.equal(previewRes.status, 500);
      assert.equal(previewRes.headers.get('cache-control'), 'no-store');
      const previewBody = (await previewRes.json()) as { code: string; message: string };
      assert.equal(previewBody.code, 'ACQUISITION_RADAR_ERROR');
      assert.ok(!previewBody.message.includes('internal scoring failure details'));

      const fullRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
        headers: { Authorization: 'Bearer analyst-1' },
      });
      assert.equal(fullRes.status, 500);
      const fullBody = (await fullRes.json()) as { code: string; message: string };
      assert.equal(fullBody.code, 'ACQUISITION_RADAR_ERROR');
      assert.ok(!fullBody.message.includes('internal scoring failure details'));
    });
  });
});
