/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   HTTP and handler unit tests for dual-mode GET /api/planning/acquisition-radar
 *   and backwards-compatible GET /api/planning/acquisition-radar/preview.
 *
 * RESPONSIBILITIES:
 *   - Verify handleAcquisitionRadarPreview returns HTTP 200 fail-closed
 *     upstream-unavailable JSON envelope with Cache-Control: public, max-age=300
 *     and Vary: Authorization.
 *   - Verify handleAcquisitionRadarFull returns live joined records with
 *     Cache-Control: private, no-store and Vary: Authorization on success, and
 *     fails closed with HTTP 503 + Cache-Control: no-store on upstream outage.
 *   - Verify anonymous GET /api/planning/acquisition-radar falls back to public
 *     preview mode (HTTP 200, maxPerSuburb: 3, Cache-Control: public, max-age=300,
 *     Vary: Authorization).
 *   - Verify invalid or expired Bearer tokens return HTTP 401 without falling
 *     back to anonymous preview.
 *   - Verify default express-rate-limit enforcement returns HTTP 429 before auth.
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
  type AcquisitionRadarRouteDeps,
} from './acquisitionRadarRoutes.ts';
import type { AcquisitionRadarResult } from '../../services/planning/acquisitionRadarService.ts';

const VALID_BEARER = 'valid-radar-session-credential';

const mockRequireAuth: RequestHandler = (req, res, next) => {
  const authHeader = req.headers.authorization ?? '';
  if (authHeader === `Bearer ${VALID_BEARER}`) {
    next();
    return;
  }
  res.status(401).json({ error: 'invalid or expired bearer token' });
};

const SAMPLE_LIVE_RESULT: AcquisitionRadarResult = {
  items: [
    {
      id: 'live-parow',
      suburb: 'PAROW',
      label: 'Parow Municipal Corridor',
      zoningBand: 'MU2',
      gvDeltaPct: 20.0,
      pipelineCases12m: 12,
      substationSpareMva: 11.4,
      paperBulkHeadroomRatio: 1.6,
      energizableStatus: 'ENERGIZABLE',
      udzEligible: true,
      disposalActive: true,
      radarScore: 77,
      provenance: 'DATA-031/DATA-032/DATA-033/DATA-041',
    },
  ],
  totalMatched: 1,
  truncatedForPublic: false,
  lockedCount: 0,
  lockedTeasers: [],
  maxPerSuburb: null,
  dataStatus: 'live',
  unavailableReason: null,
  disclaimer: 'Live rankings assembled from approved City of Cape Town open datasets.',
  retrievedAt: '2026-12-30T10:00:00.000Z',
};

const SAMPLE_OUTAGE_RESULT: AcquisitionRadarResult = {
  items: [],
  totalMatched: 0,
  truncatedForPublic: false,
  lockedCount: 0,
  lockedTeasers: [],
  maxPerSuburb: null,
  dataStatus: 'upstream-unavailable',
  unavailableReason: 'http_503',
  disclaimer: 'Live rankings assembled from approved City of Cape Town open datasets.',
  retrievedAt: '2026-12-30T10:00:00.000Z',
};

function createMockResponse() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;

  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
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
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    getBody: () => body,
  };
}

function createMockReq(query: Record<string, string> = {}): Request {
  return { query } as unknown as Request;
}

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  limiter?: RequestHandler,
  deps: AcquisitionRadarRouteDeps = { getLiveRadar: async () => SAMPLE_LIVE_RESULT },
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
  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarPreview', () => {
    const mock = createMockResponse();
    handleAcquisitionRadarPreview(createMockReq({ suburb: 'WOODSTOCK' }), mock.res);

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
    assert.match(mock.getHeader('vary') ?? '', /Authorization/i);
    const payload = mock.getBody() as { data: AcquisitionRadarResult };
    assert.deepEqual(payload.data.items, []);
    assert.equal(payload.data.totalMatched, 0);
    assert.equal(payload.data.truncatedForPublic, false);
    assert.equal(payload.data.lockedCount, 0);
    assert.deepEqual(payload.data.lockedTeasers, []);
    assert.equal(payload.data.maxPerSuburb, 3);
    assert.equal(payload.data.dataStatus, 'upstream-unavailable');
    assert.ok(payload.data.disclaimer.length > 0);
  });

  it('returns live joined records with private no-store cache header on authenticated route', async () => {
    const mock = createMockResponse();
    await handleAcquisitionRadarFull(createMockReq(), mock.res, {
      getLiveRadar: async () => SAMPLE_LIVE_RESULT,
    });

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'private, no-store');
    assert.match(mock.getHeader('vary') ?? '', /Authorization/i);
    const payload = mock.getBody() as { data: AcquisitionRadarResult };
    assert.equal(payload.data.dataStatus, 'live');
    assert.equal(payload.data.items[0].id, 'live-parow');
    assert.equal(payload.data.maxPerSuburb, null);
    assert.equal(payload.data.lockedCount, 0);
    assert.deepEqual(payload.data.lockedTeasers, []);
  });

  it('fails closed with HTTP 503 and Cache-Control: no-store when live datasets are unavailable', async () => {
    const mock = createMockResponse();
    await handleAcquisitionRadarFull(createMockReq(), mock.res, {
      getLiveRadar: async () => SAMPLE_OUTAGE_RESULT,
    });

    assert.equal(mock.getStatus(), 503);
    assert.equal(mock.getHeader('cache-control'), 'no-store');
    assert.match(mock.getHeader('vary') ?? '', /Authorization/i);
    const payload = mock.getBody() as { code: string; data: AcquisitionRadarResult };
    assert.equal(payload.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(payload.data.items.length, 0);
  });

  it('serves anonymous preview with public cache headers and fail-closed envelope on GET /api/planning/acquisition-radar', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=WOODSTOCK`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
      assert.match(res.headers.get('vary') ?? '', /Authorization/i);

      const body = (await res.json()) as { data: AcquisitionRadarResult };
      assert.deepEqual(body.data.items, []);
      assert.equal(body.data.totalMatched, 0);
      assert.equal(body.data.truncatedForPublic, false);
      assert.equal(body.data.lockedCount, 0);
      assert.deepEqual(body.data.lockedTeasers, []);
      assert.equal(body.data.maxPerSuburb, 3);
      assert.equal(body.data.dataStatus, 'upstream-unavailable');
    });
  });

  it('serves authenticated live radar with private no-store cache headers when valid Bearer token is provided', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=PAROW`, {
        headers: { Authorization: `Bearer ${VALID_BEARER}` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.match(res.headers.get('vary') ?? '', /Authorization/i);

      const body = (await res.json()) as { data: AcquisitionRadarResult };
      assert.equal(body.data.items.length, 1);
      assert.equal(body.data.items[0].id, 'live-parow');
      assert.equal(body.data.maxPerSuburb, null);
      assert.equal(body.data.lockedCount, 0);
      assert.deepEqual(body.data.lockedTeasers, []);
      assert.equal(body.data.dataStatus, 'live');
    });
  });

  it('returns HTTP 503 with Cache-Control: no-store for authenticated requests during upstream outage', async () => {
    await withServer(
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
          headers: { Authorization: `Bearer ${VALID_BEARER}` },
        });
        assert.equal(res.status, 503);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.match(res.headers.get('vary') ?? '', /Authorization/i);

        const body = (await res.json()) as { code: string; data: AcquisitionRadarResult };
        assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
        assert.deepEqual(body.data.items, []);
        assert.equal(body.data.dataStatus, 'upstream-unavailable');
      },
      undefined,
      { getLiveRadar: async () => SAMPLE_OUTAGE_RESULT },
    );
  });

  it('rejects invalid or expired Bearer tokens with HTTP 401 rather than falling back to public preview', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
        headers: { Authorization: 'Bearer expired-invalid-credential' },
      });
      assert.equal(res.status, 401);
      const body = (await res.json()) as { error?: string };
      assert.ok(body.error);
    });
  });

  it('keeps GET /api/planning/acquisition-radar/preview as a backwards-compatible public alias', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview?suburb=BELLVILLE`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
      assert.match(res.headers.get('vary') ?? '', /Authorization/i);

      const body = (await res.json()) as { data: AcquisitionRadarResult };
      assert.deepEqual(body.data.items, []);
      assert.equal(body.data.totalMatched, 0);
      assert.equal(body.data.truncatedForPublic, false);
      assert.equal(body.data.lockedCount, 0);
      assert.deepEqual(body.data.lockedTeasers, []);
      assert.equal(body.data.maxPerSuburb, 3);
      assert.equal(body.data.dataStatus, 'upstream-unavailable');
    });
  });

  it('enforces rate limiting by default and returns HTTP 429 before auth when limit is exceeded', async () => {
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
