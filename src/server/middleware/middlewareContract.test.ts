/**
 * ============================================================
 * FILE: src/server/middleware/middlewareContract.test.ts
 * PURPOSE:
 *   Fast in-process HTTP contract tests exercising CapeWise's shared
 *   middleware stack (createCoreMiddleware, createRateLimiters, and
 *   createGlobalErrorHandler) over real HTTP requests bound to port 0.
 *
 * RESPONSIBILITIES:
 *   - Verify security headers, CSP, x-powered-by removal, and compression filter
 *   - Verify /api CORS allowlist (production + dev) and rejected origins
 *   - Verify unmatched /api and /api/* 404 JSON guard
 *   - Verify HTTP 429 rate-limiting contracts for impersonateLimiter,
 *     geminiLimiter, adminWriteLimiter, and billingLimiter
 *   - Verify 413 payload_too_large, 400 invalid_json, res.headersSent
 *     passthrough, and production 500 redaction
 *
 * ARCHITECTURE ROLE:
 *   In-process HTTP middleware contract suite under src/server/middleware/
 *   discovered automatically by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - withMiddlewareTestServer
 *   - createRateLimiter / createRateLimiters
 *   - RATE_LIMITER_CONFIGS
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:zlib
 *   - ./createMiddlewareTestApp
 *   - ./createRateLimiters
 *
 * DATA FLOW:
 *   Input:  Real HTTP requests over 127.0.0.1:0
 *   Output: Status code, header, and JSON payload assertions
 *
 * CHANGE NOTES:
 *   - Created alongside middleware extraction from server.ts so all core
 *     middleware and global error handler contracts run in milliseconds without
 *     child processes or Firebase credentials.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { PRODUCTION_CORS_ORIGINS } from '../corsConfig.ts';
import { withMiddlewareTestServer } from './createMiddlewareTestApp.ts';
import {
  RATE_LIMITER_CONFIGS,
  createRateLimiter,
  createRateLimiters,
  type RateLimiterName,
} from './createRateLimiters.ts';

function rawHttpGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

describe('core middleware HTTP contracts', () => {
  test('sets security headers, CSP, and removes X-Powered-By', async () => {
    await withMiddlewareTestServer(
      {
        nodeEnv: 'production',
        mountRoutes: (app) => {
          app.get('/api/ping', (_req, res) => {
            res.json({ ok: true });
          });
        },
      },
      async ({ baseUrl }) => {
        const res = await fetch(`${baseUrl}/api/ping`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-powered-by'), null);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
        assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
        assert.equal(
          res.headers.get('permissions-policy'),
          'geolocation=(self), camera=(), microphone=()',
        );
        const csp = res.headers.get('content-security-policy');
        assert.ok(csp && csp.includes("default-src 'self'"));
      },
    );
  });

  test('compresses large JSON responses and skips binary .pbf / protobuf responses', async () => {
    await withMiddlewareTestServer(
      {
        mountRoutes: (app) => {
          app.get('/api/large-json', (_req, res) => {
            res.json({ payload: 'x'.repeat(4096) });
          });
          app.get('/api/tiles/1/2/3.pbf', (_req, res) => {
            res.setHeader('Content-Type', 'application/x-protobuf');
            res.send(Buffer.alloc(4096, 0x42));
          });
        },
      },
      async ({ baseUrl }) => {
        const jsonRes = await rawHttpGet(`${baseUrl}/api/large-json`, {
          'Accept-Encoding': 'gzip',
        });
        assert.equal(jsonRes.status, 200);
        assert.equal(jsonRes.headers['content-encoding'], 'gzip');
        const decoded = JSON.parse(gunzipSync(jsonRes.body).toString('utf8')) as {
          payload: string;
        };
        assert.equal(decoded.payload.length, 4096);

        const pbfRes = await rawHttpGet(`${baseUrl}/api/tiles/1/2/3.pbf`, {
          'Accept-Encoding': 'gzip',
        });
        assert.equal(pbfRes.status, 200);
        assert.equal(pbfRes.headers['content-encoding'], undefined);
        assert.equal(pbfRes.body.length, 4096);
      },
    );
  });

  test('enforces /api CORS allowlist for production, dev, and rejected origins', async () => {
    const prodOrigin = PRODUCTION_CORS_ORIGINS[0];
    const devOrigin = 'http://localhost:5173';
    const evilOrigin = 'https://attacker.example.com';

    await withMiddlewareTestServer(
      {
        nodeEnv: 'production',
        isProduction: true,
        mountRoutes: (app) => {
          app.get('/api/cors-probe', (_req, res) => {
            res.json({ ok: true });
          });
        },
      },
      async ({ baseUrl }) => {
        // Allowed production origin receives ACAO + credentials
        const prodRes = await fetch(`${baseUrl}/api/cors-probe`, {
          headers: { Origin: prodOrigin },
        });
        assert.equal(prodRes.status, 200);
        assert.equal(prodRes.headers.get('access-control-allow-origin'), prodOrigin);
        assert.equal(prodRes.headers.get('access-control-allow-credentials'), 'true');

        // Dev loopback origin is rejected in production
        const devRes = await fetch(`${baseUrl}/api/cors-probe`, {
          headers: { Origin: devOrigin },
        });
        assert.equal(devRes.status, 500);
        assert.equal(devRes.headers.get('access-control-allow-origin'), null);
        assert.equal(devRes.headers.get('access-control-allow-credentials'), null);

        // Unknown origin is rejected without CORS headers and redacted in production
        const evilRes = await fetch(`${baseUrl}/api/cors-probe`, {
          headers: { Origin: evilOrigin },
        });
        assert.equal(evilRes.status, 500);
        assert.equal(evilRes.headers.get('access-control-allow-origin'), null);
        const evilBody = (await evilRes.json()) as { error: string };
        assert.equal(evilBody.error, 'Internal server error');
      },
    );

    await withMiddlewareTestServer(
      {
        nodeEnv: 'development',
        isProduction: false,
        mountRoutes: (app) => {
          app.get('/api/cors-probe', (_req, res) => {
            res.json({ ok: true });
          });
        },
      },
      async ({ baseUrl }) => {
        // Dev loopback origin is allowed in development without credentials
        const devRes = await fetch(`${baseUrl}/api/cors-probe`, {
          headers: { Origin: devOrigin },
        });
        assert.equal(devRes.status, 200);
        assert.equal(devRes.headers.get('access-control-allow-origin'), devOrigin);
        assert.equal(devRes.headers.get('access-control-allow-credentials'), null);
      },
    );
  });

  test('returns 404 JSON not_found for unmatched /api and /api/* routes', async () => {
    await withMiddlewareTestServer({}, async ({ baseUrl }) => {
      for (const path of ['/api', '/api/does-not-exist']) {
        const res = await fetch(`${baseUrl}${path}`);
        assert.equal(res.status, 404);
        assert.match(res.headers.get('content-type') ?? '', /application\/json/);
        const body = (await res.json()) as { error: string; detail: string };
        assert.equal(body.error, 'not_found');
        assert.equal(body.detail, `No API route is mounted for GET ${path}`);
      }
    });
  });
});

describe('rate limiter factory HTTP 429 contracts', () => {
  test('exports all 23 server.ts rate limiter configurations and builds isolated instances', () => {
    const names = Object.keys(RATE_LIMITER_CONFIGS);
    assert.equal(names.length, 23);

    const setA = createRateLimiters();
    const setB = createRateLimiters();
    assert.equal(Object.keys(setA).length, 23);
    assert.notEqual(setA.geminiLimiter, setB.geminiLimiter);
  });

  const representativeLimiters: Array<{
    name: RateLimiterName;
    route: string;
    expectedBody: Record<string, unknown>;
  }> = [
    {
      name: 'impersonateLimiter',
      route: '/api/admin/impersonate',
      expectedBody: { error: 'Too many impersonation requests, please try again later.' },
    },
    {
      name: 'geminiLimiter',
      route: '/api/ai/chat',
      expectedBody: {
        error: 'Too many Gemini AI requests, please try again later.',
        isQuotaExceeded: true,
      },
    },
    {
      name: 'adminWriteLimiter',
      route: '/api/admin/write',
      expectedBody: {
        success: false,
        error: 'Too many admin write requests, try again later.',
        code: 'RATE_LIMITED',
      },
    },
    {
      name: 'billingLimiter',
      route: '/api/billing/checkout',
      expectedBody: {
        success: false,
        error: 'Too many billing requests, try again later.',
        code: 'RATE_LIMITED',
      },
    },
  ];

  for (const spec of representativeLimiters) {
    test(`${spec.name} returns HTTP 429 with contract payload once max is exceeded`, async () => {
      const limiter = createRateLimiter(spec.name, { windowMs: 60_000, max: 2 });

      await withMiddlewareTestServer(
        {
          mountRoutes: (app) => {
            app.post(spec.route, limiter, (_req, res) => {
              res.json({ ok: true });
            });
          },
        },
        async ({ baseUrl }) => {
          for (let i = 0; i < 2; i++) {
            const okRes = await fetch(`${baseUrl}${spec.route}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ n: i }),
            });
            assert.equal(okRes.status, 200, `${spec.name} request ${i + 1} should succeed`);
          }

          const limitedRes = await fetch(`${baseUrl}${spec.route}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ n: 3 }),
          });
          assert.equal(limitedRes.status, 429, `${spec.name} 3rd request must return 429`);
          const payload = (await limitedRes.json()) as Record<string, unknown>;
          assert.deepEqual(payload, spec.expectedBody);
        },
      );
    });
  }
});

describe('global error handler HTTP contracts', () => {
  test('returns 400 invalid_json for malformed JSON bodies', async () => {
    await withMiddlewareTestServer(
      {
        isProduction: true,
        mountRoutes: (app) => {
          app.post('/api/echo', (req, res) => {
            res.json(req.body);
          });
        },
      },
      async ({ baseUrl }) => {
        const res = await fetch(`${baseUrl}/api/echo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"broken": ',
        });
        assert.equal(res.status, 400);
        const body = (await res.json()) as { error: string; detail: string };
        assert.deepEqual(body, {
          error: 'invalid_json',
          detail: 'Request body is not valid JSON.',
        });
      },
    );
  });

  test('returns 413 payload_too_large when JSON body exceeds express.json() limit', async () => {
    await withMiddlewareTestServer(
      {
        isProduction: true,
        mountRoutes: (app) => {
          app.post('/api/echo', (req, res) => {
            res.json({ received: true, size: JSON.stringify(req.body).length });
          });
        },
      },
      async ({ baseUrl }) => {
        // Express default express.json() limit is 100kb; send ~150kb JSON payload
        const oversizedBody = JSON.stringify({ blob: 'a'.repeat(150 * 1024) });
        const res = await fetch(`${baseUrl}/api/echo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: oversizedBody,
        });
        assert.equal(res.status, 413);
        const body = (await res.json()) as { error: string; detail: string };
        assert.deepEqual(body, {
          error: 'payload_too_large',
          detail: 'Request body exceeds the size limit.',
        });
      },
    );
  });

  test('redacts 500 error details in production and preserves them in non-production', async () => {
    const secretDetail = 'ECONNREFUSED internal-db.corp.local:5432';

    await withMiddlewareTestServer(
      {
        isProduction: true,
        mountRoutes: (app) => {
          app.get('/api/boom', () => {
            throw new Error(secretDetail);
          });
        },
      },
      async ({ baseUrl }) => {
        const res = await fetch(`${baseUrl}/api/boom`);
        assert.equal(res.status, 500);
        const body = (await res.json()) as { error: string };
        assert.deepEqual(body, { error: 'Internal server error' });
        assert.ok(!body.error.includes('internal-db'));
      },
    );

    await withMiddlewareTestServer(
      {
        isProduction: false,
        mountRoutes: (app) => {
          app.get('/api/boom', () => {
            throw new Error(secretDetail);
          });
        },
      },
      async ({ baseUrl }) => {
        const res = await fetch(`${baseUrl}/api/boom`);
        assert.equal(res.status, 500);
        const body = (await res.json()) as { error: string };
        assert.deepEqual(body, { error: secretDetail });
      },
    );
  });

  test('delegates to next(err) without overwriting headers when res.headersSent is true', async () => {
    let downstreamSawError = false;

    await withMiddlewareTestServer(
      {
        isProduction: true,
        mountRoutes: (app) => {
          app.get('/api/stream-then-error', (_req, res, next) => {
            res.status(200);
            res.setHeader('Content-Type', 'text/plain');
            res.write('partial-chunk');
            next(new Error('late stream failure'));
          });
        },
      },
      async ({ app, baseUrl }) => {
        // Attach a spy error handler AFTER the global error handler to confirm
        // createGlobalErrorHandler called next(err) when res.headersSent === true.
        app.use(
          (
            err: unknown,
            _req: import('express').Request,
            res: import('express').Response,
            _next: import('express').NextFunction,
          ) => {
            downstreamSawError = err instanceof Error && err.message === 'late stream failure';
            if (!res.writableEnded) {
              res.end();
            }
          },
        );

        const res = await fetch(`${baseUrl}/api/stream-then-error`);
        const text = await res.text();
        assert.equal(res.status, 200);
        assert.equal(text, 'partial-chunk');
        assert.equal(downstreamSawError, true);
      },
    );
  });
});
