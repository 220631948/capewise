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
 *   - Verify default express-rate-limit enforcement returns HTTP 429 before auth.
 *
 * CHANGE NOTES:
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
} from './acquisitionRadarRoutes.ts';
import { resetAcquisitionRadarCache } from '../../services/planning/acquisitionRadarService.ts';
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
): Promise<void> {
  const app = express();
  app.use(createAcquisitionRadarRouter(mockRequireAuth, limiter));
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
        assert.ok(res.headers.get('ratelimit-limit'), 'default limiter should expose RateLimit-Limit header');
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
});
