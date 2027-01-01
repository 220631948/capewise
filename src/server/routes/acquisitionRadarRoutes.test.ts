/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   HTTP and handler unit tests for dual-mode GET /api/planning/acquisition-radar
 *   and backwards-compatible GET /api/planning/acquisition-radar/preview.
 *
 * RESPONSIBILITIES:
 *   - Verify handleAcquisitionRadarPreview and handleAcquisitionRadarFull return
 *     HTTP 200 fail-closed upstream-unavailable JSON envelopes with strict
 *     Cache-Control and Vary: Authorization headers on upstream outages.
 *   - Verify anonymous GET /api/planning/acquisition-radar falls back to public
 *     preview mode (HTTP 200, maxPerSuburb: 3, Cache-Control: public, max-age=300,
 *     Vary: Authorization).
 *   - Verify authenticated GET /api/planning/acquisition-radar returns HTTP 200
 *     with maxPerSuburb: null, lockedCount: 0, lockedTeasers: [], and
 *     Cache-Control: private, no-store, Vary: Authorization.
 *   - Verify invalid or expired Bearer tokens return HTTP 401 without falling
 *     back to anonymous preview.
 *   - Verify default and injected rate-limit enforcement returns HTTP 429 before
 *     auth on both endpoints.
 *   - Verify dependency injection query forwarding and structured HTTP 500 error
 *     boundaries on unexpected service failures.
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/acquisitionRadarRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express, express-rate-limit
 *   - ./acquisitionRadarRoutes.ts
 *   - ../../services/planning/acquisitionRadarService.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged #2056 dependency-injection, rate-limiter, and HTTP 500
 *     error-boundary tests with async live-join AcquisitionRadarResult mocks.
 *   - 2026-12-31: Merged #2080 dual-mode, cache-header, 401, and rate-limit tests
 *     with async live-join handler awaits and offline upstream outage stubbing.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createAcquisitionRadarRouter,
  handleAcquisitionRadarFull,
  handleAcquisitionRadarPreview,
  type AcquisitionRadarRouteDependencies,
} from './acquisitionRadarRoutes.ts';
import {
  resetAcquisitionRadarCache,
  type AcquisitionRadarResult,
} from '../../services/planning/acquisitionRadarService.ts';
import { resetSuburbStressCache } from '../../services/suburbStressService.ts';

async function withUpstreamOutage<T>(fn: () => Promise<T>): Promise<T> {
  const prevFetch = globalThis.fetch;
  resetSuburbStressCache();
  resetAcquisitionRadarCache();
  globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('http://127.0.0.1:')) {
      return prevFetch(input, init);
    }
    return new globalThis.Response('Service Unavailable', { status: 503 });
  }) as typeof fetch;

  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
  }
}

const VALID_BEARER = 'valid-radar-session-credential';

const mockRequireAuth: RequestHandler = (req, res, next) => {
  const authHeader = req.headers.authorization ?? '';
  if (authHeader === `Bearer ${VALID_BEARER}`) {
    next();
    return;
  }
  res.status(401).json({ error: 'invalid or expired bearer token' });
};

function createMockResponse() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (name: string) => headers[name.toLowerCase()],
  };
}

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  limiter?: RequestHandler,
  deps?: AcquisitionRadarRouteDependencies,
): Promise<void> {
  const app = express();
  app.use(createAcquisitionRadarRouter(mockRequireAuth, limiter, deps));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('acquisitionRadarRoutes', () => {
  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarPreview on upstream outage', async () => {
    await withUpstreamOutage(async () => {
      const req = { query: { suburb: 'WOODSTOCK' } } as unknown as Request;
      const mock = createMockResponse();

      await handleAcquisitionRadarPreview(req, mock.res);

      assert.equal(mock.getStatus(), 200);
      assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
      assert.match(mock.getHeader('vary') ?? '', /Authorization/i);
      const payload = mock.getBody() as {
        data: {
          items: unknown[];
          totalMatched: number;
          truncatedForPublic: boolean;
          lockedCount: number;
          lockedTeasers: unknown[];
          maxPerSuburb: number | null;
          dataStatus: string;
          disclaimer: string;
        };
      };
      assert.deepEqual(payload.data.items, []);
      assert.equal(payload.data.totalMatched, 0);
      assert.equal(payload.data.truncatedForPublic, false);
      assert.equal(payload.data.lockedCount, 0);
      assert.deepEqual(payload.data.lockedTeasers, []);
      assert.equal(payload.data.maxPerSuburb, 3);
      assert.equal(payload.data.dataStatus, 'upstream-unavailable');
      assert.ok(payload.data.disclaimer.length > 0);
    });
  });

  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarFull on upstream outage', async () => {
    await withUpstreamOutage(async () => {
      const req = { query: { suburb: 'BELLVILLE', limit: '25' } } as unknown as Request;
      const mock = createMockResponse();

      await handleAcquisitionRadarFull(req, mock.res);

      assert.equal(mock.getStatus(), 200);
      assert.equal(mock.getHeader('cache-control'), 'private, no-store');
      assert.match(mock.getHeader('vary') ?? '', /Authorization/i);
      const payload = mock.getBody() as {
        data: {
          items: unknown[];
          totalMatched: number;
          truncatedForPublic: boolean;
          lockedCount: number;
          lockedTeasers: unknown[];
          maxPerSuburb: number | null;
          dataStatus: string;
          disclaimer: string;
        };
      };
      assert.deepEqual(payload.data.items, []);
      assert.equal(payload.data.totalMatched, 0);
      assert.equal(payload.data.truncatedForPublic, false);
      assert.equal(payload.data.lockedCount, 0);
      assert.deepEqual(payload.data.lockedTeasers, []);
      assert.equal(payload.data.maxPerSuburb, null);
      assert.equal(payload.data.dataStatus, 'upstream-unavailable');
      assert.ok(payload.data.disclaimer.length > 0);
    });
  });

  it('serves anonymous preview with public cache headers and fail-closed envelope on GET /api/planning/acquisition-radar', async () => {
    await withUpstreamOutage(async () => {
      await withServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=WOODSTOCK`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
        assert.match(res.headers.get('vary') ?? '', /Authorization/i);

        const body = (await res.json()) as {
          data: {
            items: unknown[];
            totalMatched: number;
            truncatedForPublic: boolean;
            lockedCount: number;
            lockedTeasers: unknown[];
            maxPerSuburb: number | null;
            dataStatus: string;
          };
        };

        assert.deepEqual(body.data.items, []);
        assert.equal(body.data.totalMatched, 0);
        assert.equal(body.data.truncatedForPublic, false);
        assert.equal(body.data.lockedCount, 0);
        assert.deepEqual(body.data.lockedTeasers, []);
        assert.equal(body.data.maxPerSuburb, 3);
        assert.equal(body.data.dataStatus, 'upstream-unavailable');
      });
    });
  });

  it('serves authenticated radar with private no-store cache headers when valid Bearer token is provided', async () => {
    await withUpstreamOutage(async () => {
      await withServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=WOODSTOCK`, {
          headers: { Authorization: `Bearer ${VALID_BEARER}` },
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
        assert.match(res.headers.get('vary') ?? '', /Authorization/i);

        const body = (await res.json()) as {
          data: {
            items: unknown[];
            totalMatched: number;
            truncatedForPublic: boolean;
            lockedCount: number;
            lockedTeasers: unknown[];
            maxPerSuburb: number | null;
            dataStatus: string;
          };
        };

        assert.deepEqual(body.data.items, []);
        assert.equal(body.data.totalMatched, 0);
        assert.equal(body.data.truncatedForPublic, false);
        assert.equal(body.data.lockedCount, 0);
        assert.deepEqual(body.data.lockedTeasers, []);
        assert.equal(body.data.maxPerSuburb, null);
        assert.equal(body.data.dataStatus, 'upstream-unavailable');
      });
    });
  });

  it('rejects invalid or expired Bearer tokens with HTTP 401 rather than falling back to public preview', async () => {
    await withUpstreamOutage(async () => {
      await withServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
          headers: { Authorization: 'Bearer expired-invalid-credential' },
        });
        assert.equal(res.status, 401);
        const body = (await res.json()) as { error?: string };
        assert.ok(body.error);
      });
    });
  });

  it('keeps GET /api/planning/acquisition-radar/preview as a backwards-compatible public alias', async () => {
    await withUpstreamOutage(async () => {
      await withServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview?suburb=BELLVILLE`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
        assert.match(res.headers.get('vary') ?? '', /Authorization/i);

        const body = (await res.json()) as {
          data: {
            items: unknown[];
            totalMatched: number;
            truncatedForPublic: boolean;
            lockedCount: number;
            lockedTeasers: unknown[];
            maxPerSuburb: number | null;
            dataStatus: string;
          };
        };

        assert.deepEqual(body.data.items, []);
        assert.equal(body.data.totalMatched, 0);
        assert.equal(body.data.truncatedForPublic, false);
        assert.equal(body.data.lockedCount, 0);
        assert.deepEqual(body.data.lockedTeasers, []);
        assert.equal(body.data.maxPerSuburb, 3);
        assert.equal(body.data.dataStatus, 'upstream-unavailable');
      });
    });
  });

  it('enforces rate limiting by default and returns HTTP 429 before auth when limit is exceeded', async () => {
    await withUpstreamOutage(async () => {
      await withServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar`);
        assert.equal(res.status, 200);
        assert.ok(
          res.headers.get('ratelimit-limit'),
          'default limiter should expose RateLimit-Limit header',
        );
      });

      const tightLimiter = rateLimit({
        windowMs: 60 * 1000,
        max: 1,
        standardHeaders: true,
        legacyHeaders: false,
        message: { code: 'RATE_LIMITED', error: 'Too many requests' },
      });

      await withServer(async (baseUrl) => {
        const first = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
          headers: { Authorization: `Bearer ${VALID_BEARER}` },
        });
        assert.equal(first.status, 200);

        const second = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
          headers: { Authorization: 'Bearer expired-invalid-credential' },
        });
        assert.equal(second.status, 429);
      }, tightLimiter);
    });
  });

  it('forwards query parameters through injected dependency for preview and authenticated full routes', async () => {
    const calls: Array<{ suburb?: string; authenticated: boolean; limit?: number }> = [];
    const fakeResult: AcquisitionRadarResult = {
      items: [],
      totalMatched: 0,
      truncatedForPublic: false,
      lockedCount: 0,
      lockedTeasers: [],
      maxPerSuburb: 3,
      dataStatus: 'live',
      sources: {
        valuationRoll: { status: 'live', dataset: 'CoCT GV2022-GV2025' },
        municipalDisposals: { status: 'live', dataset: 'CoCT Property Disposals' },
        developmentPipeline: { status: 'live', dataset: 'CoCT Building Plans' },
        udzEligibility: { status: 'indicative', dataset: 'SARS Section 13quat UDZ' },
        substationCapacity: { status: 'unverified', dataset: 'CoCT Electricity' },
      },
      disclaimer: 'Live radar snapshot',
      retrievedAt: '2026-12-31T10:00:00.000Z',
    };

    await withServer(
      async (baseUrl) => {
        const previewRes = await fetch(
          `${baseUrl}/api/planning/acquisition-radar/preview?suburb=woodstock`,
        );
        assert.equal(previewRes.status, 200);
        assert.equal(previewRes.headers.get('cache-control'), 'public, max-age=300');
        const previewBody = (await previewRes.json()) as { data: AcquisitionRadarResult };
        assert.equal(previewBody.data.maxPerSuburb, 3);

        const fullRes = await fetch(
          `${baseUrl}/api/planning/acquisition-radar?suburb=bellville&limit=15`,
          {
            headers: { Authorization: `Bearer ${VALID_BEARER}` },
          },
        );
        assert.equal(fullRes.status, 200);
        assert.equal(fullRes.headers.get('cache-control'), 'private, no-store');
        const fullBody = (await fullRes.json()) as { data: AcquisitionRadarResult };
        assert.equal(fullBody.data.maxPerSuburb, null);
      },
      undefined,
      {
        getAcquisitionRadar: async (opts) => {
          calls.push(opts);
          return {
            ...fakeResult,
            maxPerSuburb: opts.authenticated ? null : 3,
          };
        },
      },
    );

    assert.deepEqual(calls, [
      { suburb: 'woodstock', authenticated: false },
      { suburb: 'bellville', authenticated: true, limit: 15 },
    ]);
  });

  it('invokes injected rate limiter on both preview and dual-mode radar routes and returns 429', async () => {
    const limitedPaths: string[] = [];
    const rejectingLimiter: RequestHandler = (req, res) => {
      limitedPaths.push(req.path);
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests.' });
    };

    await withServer(async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview`);
      assert.equal(previewRes.status, 429);

      const fullRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
        headers: { Authorization: `Bearer ${VALID_BEARER}` },
      });
      assert.equal(fullRes.status, 429);
    }, rejectingLimiter);

    assert.deepEqual(limitedPaths, [
      '/api/planning/acquisition-radar/preview',
      '/api/planning/acquisition-radar',
    ]);
  });

  it('catches unexpected service exceptions with structured HTTP 500 on both routes', async () => {
    await withServer(
      async (baseUrl) => {
        const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview`);
        assert.equal(previewRes.status, 500);
        assert.equal(previewRes.headers.get('cache-control'), 'no-store');
        assert.match(previewRes.headers.get('vary') ?? '', /Authorization/i);
        const previewBody = (await previewRes.json()) as { code: string; message: string };
        assert.equal(previewBody.code, 'ACQUISITION_RADAR_ERROR');
        assert.ok(!previewBody.message.includes('internal scoring failure details'));

        const fullRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
          headers: { Authorization: `Bearer ${VALID_BEARER}` },
        });
        assert.equal(fullRes.status, 500);
        assert.equal(fullRes.headers.get('cache-control'), 'private, no-store');
        assert.match(fullRes.headers.get('vary') ?? '', /Authorization/i);
        const fullBody = (await fullRes.json()) as { code: string; message: string };
        assert.equal(fullBody.code, 'ACQUISITION_RADAR_ERROR');
        assert.ok(!fullBody.message.includes('internal scoring failure details'));
      },
      undefined,
      {
        getAcquisitionRadar: async () => {
          throw new Error('internal scoring failure details');
        },
      },
    );
  });
});
