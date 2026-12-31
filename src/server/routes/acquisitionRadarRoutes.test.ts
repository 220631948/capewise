/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   HTTP route tests for dual-mode GET /api/planning/acquisition-radar
 *   and backwards-compatible GET /api/planning/acquisition-radar/preview.
 *
 * RESPONSIBILITIES:
 *   - Verify anonymous GET /api/planning/acquisition-radar returns HTTP 200
 *     with top-3 preview, lockedCount, sanitized lockedTeasers, and public
 *     cache headers (Cache-Control: public, max-age=300; Vary: Authorization).
 *   - Verify authenticated GET /api/planning/acquisition-radar returns HTTP 200
 *     with all matched items, truncatedForPublic: false, lockedCount: 0, and
 *     private cache headers (Cache-Control: private, no-store; Vary: Authorization).
 *   - Verify invalid or expired Bearer tokens return HTTP 401 without falling
 *     back to anonymous preview.
 *   - Verify GET /api/planning/acquisition-radar/preview remains a public alias.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAcquisitionRadarRouter } from './acquisitionRadarRoutes.ts';

const VALID_BEARER = 'valid-radar-session-credential';

const mockRequireAuth: RequestHandler = (req, res, next) => {
  const authHeader = req.headers.authorization ?? '';
  if (authHeader === `Bearer ${VALID_BEARER}`) {
    next();
    return;
  }
  res.status(401).json({ error: 'invalid or expired bearer token' });
};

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
  it('serves anonymous preview with sanitized lockedTeasers and public cache headers on GET /api/planning/acquisition-radar', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=WOODSTOCK`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
      assert.match(res.headers.get('vary') ?? '', /Authorization/i);

      const body = (await res.json()) as {
        data: {
          items: Array<Record<string, unknown>>;
          totalMatched: number;
          truncatedForPublic: boolean;
          lockedCount: number;
          lockedTeasers: Array<Record<string, unknown>>;
        };
      };

      assert.equal(body.data.items.length, 3);
      assert.equal(body.data.totalMatched, 4);
      assert.equal(body.data.truncatedForPublic, true);
      assert.equal(body.data.lockedCount, 1);
      assert.deepEqual(body.data.lockedTeasers, [
        { suburb: 'WOODSTOCK', zoningBand: 'GR4' },
      ]);

      for (const teaser of body.data.lockedTeasers as Array<Record<string, unknown>>) {
        assert.deepEqual(Object.keys(teaser).sort(), ['suburb', 'zoningBand']);
        assert.equal(teaser['label'], undefined);
        assert.equal(teaser['radarScore'], undefined);
        assert.equal(teaser['pipelineCases12m'], undefined);
        assert.equal(teaser['substationSpareMva'], undefined);
        assert.equal(teaser['disposalActive'], undefined);
      }
    });
  });

  it('serves full unlocked radar with private no-store cache headers when valid Bearer token is provided', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/acquisition-radar?suburb=WOODSTOCK`, {
        headers: { Authorization: `Bearer ${VALID_BEARER}` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.match(res.headers.get('vary') ?? '', /Authorization/i);

      const body = (await res.json()) as {
        data: {
          items: Array<Record<string, unknown>>;
          totalMatched: number;
          truncatedForPublic: boolean;
          lockedCount: number;
          lockedTeasers: Array<Record<string, unknown>>;
        };
      };

      assert.equal(body.data.items.length, 4);
      assert.equal(body.data.totalMatched, 4);
      assert.equal(body.data.truncatedForPublic, false);
      assert.equal(body.data.lockedCount, 0);
      assert.deepEqual(body.data.lockedTeasers, []);
    });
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

      const body = (await res.json()) as {
        data: {
          items: Array<Record<string, unknown>>;
          truncatedForPublic: boolean;
          lockedCount: number;
          lockedTeasers: Array<Record<string, unknown>>;
        };
      };

      assert.equal(body.data.items.length, 3);
      assert.equal(body.data.truncatedForPublic, true);
      assert.equal(body.data.lockedCount, 1);
      assert.deepEqual(body.data.lockedTeasers, [
        { suburb: 'BELLVILLE', zoningBand: 'GR2' },
      ]);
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
