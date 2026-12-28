/**
 * ============================================================
 * FILE: src/server/middleware/rateLimiters.test.ts
 * PURPOSE:
 *   Behavioral HTTP verification for the centralized /api baseline limiter
 *   and tiered pre-auth rate limiters in src/server/middleware/rateLimiters.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify apiBaselineLimiter skips /api/health while throttling other /api/*
 *     routes with HTTP 429, consistent JSON payloads, and RateLimit-* headers
 *   - Verify pre-auth adminWriteLimiter rejects repeated unauthenticated bursts
 *     with HTTP 429 before invoking downstream auth or admin handlers
 *   - Verify pre-auth geminiLimiter rejects repeated unauthenticated bursts
 *     with HTTP 429 and isQuotaExceeded=true before invoking auth or AI handlers
 *   - Verify webhookLimiter absorbs normal bursts and rejects floods with HTTP 429
 *
 * ARCHITECTURE ROLE:
 *   Executed by npm run test:authz and auto-discovered by npm run test:discover.
 *   Uses ephemeral 127.0.0.1:0 Express servers with no Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - startTestServer helper binding on port 0
 *   - Behavioral assertions on status codes, RateLimit-* headers, JSON envelopes,
 *     and downstream spy call counts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./rateLimiters.ts
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type RequestHandler } from 'express';
import {
  createAdminWriteLimiter,
  createApiBaselineLimiter,
  createGeminiLimiter,
  createWebhookLimiter,
} from './rateLimiters.ts';

async function withServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('apiBaselineLimiter skips /api/health and throttles other /api/* routes with RateLimit-* headers', async () => {
  await withServer(
    (app) => {
      app.use('/api', createApiBaselineLimiter({ windowMs: 60_000, max: 2 }));
      app.get('/api/health', (_req, res) => {
        res.json({ status: 'ok' });
      });
      app.get('/api/sample', (_req, res) => {
        res.json({ ok: true });
      });
    },
    async (baseUrl) => {
      // /api/health must never be throttled even well past max=2
      for (let i = 0; i < 5; i++) {
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthBody = (await healthRes.json()) as { status: string };
        assert.equal(healthBody.status, 'ok');
      }

      // Other /api routes allow 2 requests then return HTTP 429 with RateLimit-* headers
      const first = await fetch(`${baseUrl}/api/sample`);
      assert.equal(first.status, 200);
      assert.equal(first.headers.get('ratelimit-limit'), '2');
      assert.equal(first.headers.get('ratelimit-remaining'), '1');

      const second = await fetch(`${baseUrl}/api/sample`);
      assert.equal(second.status, 200);
      assert.equal(second.headers.get('ratelimit-remaining'), '0');

      const third = await fetch(`${baseUrl}/api/sample`);
      assert.equal(third.status, 429);
      assert.equal(third.headers.get('ratelimit-limit'), '2');
      assert.equal(third.headers.get('ratelimit-remaining'), '0');
      assert.ok(third.headers.get('ratelimit-reset'), 'RateLimit-Reset header must be present');

      const body = (await third.json()) as { success: boolean; code: string; error: string };
      assert.equal(body.success, false);
      assert.equal(body.code, 'RATE_LIMITED');
      assert.match(body.error, /Too many API requests/i);
    },
  );
});

test('pre-auth adminWriteLimiter returns HTTP 429 before invoking downstream auth or admin handler', async () => {
  let authCalls = 0;
  let handlerCalls = 0;

  const mockAdminAuth: RequestHandler = (_req, res) => {
    authCalls += 1;
    res.status(401).json({ error: 'Unauthorized' });
  };

  await withServer(
    (app) => {
      app.post(
        '/api/admin/create-user',
        createAdminWriteLimiter({ windowMs: 60_000, max: 2 }),
        mockAdminAuth,
        (_req, res) => {
          handlerCalls += 1;
          res.json({ success: true });
        },
      );
    },
    async (baseUrl) => {
      // First 2 unauthenticated requests reach auth and return 401
      for (let i = 0; i < 2; i++) {
        const res = await fetch(`${baseUrl}/api/admin/create-user`, { method: 'POST' });
        assert.equal(res.status, 401);
      }
      assert.equal(authCalls, 2);
      assert.equal(handlerCalls, 0);

      // Subsequent burst requests are rejected at HTTP 429 BEFORE auth runs
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${baseUrl}/api/admin/create-user`, { method: 'POST' });
        assert.equal(res.status, 429);
        assert.equal(res.headers.get('ratelimit-limit'), '2');
        const body = (await res.json()) as { success: boolean; code: string; error: string };
        assert.equal(body.success, false);
        assert.equal(body.code, 'RATE_LIMITED');
      }

      assert.equal(authCalls, 2, 'downstream auth must not be invoked after rate limit is exceeded');
      assert.equal(handlerCalls, 0, 'downstream admin handler must never be invoked');
    },
  );
});

test('pre-auth geminiLimiter returns HTTP 429 on unauthenticated AI route burst before invoking auth or AI handler', async () => {
  let authCalls = 0;
  let aiHandlerCalls = 0;

  const mockRequireAuth: RequestHandler = (_req, res) => {
    authCalls += 1;
    res.status(401).json({ error: 'Unauthorized' });
  };

  await withServer(
    (app) => {
      app.post(
        '/api/spatial-analyze',
        createGeminiLimiter({ windowMs: 60_000, max: 2 }),
        mockRequireAuth,
        (_req, res) => {
          aiHandlerCalls += 1;
          res.json({ analysis: 'ok' });
        },
      );
    },
    async (baseUrl) => {
      for (let i = 0; i < 2; i++) {
        const res = await fetch(`${baseUrl}/api/spatial-analyze`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: 'test' }),
        });
        assert.equal(res.status, 401);
      }
      assert.equal(authCalls, 2);
      assert.equal(aiHandlerCalls, 0);

      const throttled = await fetch(`${baseUrl}/api/spatial-analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'test' }),
      });
      assert.equal(throttled.status, 429);
      assert.equal(throttled.headers.get('ratelimit-limit'), '2');
      assert.equal(throttled.headers.get('ratelimit-remaining'), '0');

      const body = (await throttled.json()) as {
        success: boolean;
        code: string;
        isQuotaExceeded: boolean;
      };
      assert.equal(body.success, false);
      assert.equal(body.code, 'RATE_LIMITED');
      assert.equal(body.isQuotaExceeded, true);
      assert.equal(authCalls, 2, 'downstream auth must not be invoked when rate-limited');
      assert.equal(aiHandlerCalls, 0, 'AI handler must never be invoked when rate-limited');
    },
  );
});

test('webhookLimiter absorbs legitimate bursts and rejects floods with HTTP 429 before webhook handler runs', async () => {
  let webhookCalls = 0;

  await withServer(
    (app) => {
      app.post(
        '/api/billing/webhook',
        createWebhookLimiter({ windowMs: 60_000, max: 3 }),
        (_req, res) => {
          webhookCalls += 1;
          res.json({ received: true });
        },
      );
    },
    async (baseUrl) => {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${baseUrl}/api/billing/webhook`, { method: 'POST' });
        assert.equal(res.status, 200);
      }
      assert.equal(webhookCalls, 3);

      const blocked = await fetch(`${baseUrl}/api/billing/webhook`, { method: 'POST' });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.headers.get('ratelimit-limit'), '3');
      const body = (await blocked.json()) as { success: boolean; code: string };
      assert.equal(body.success, false);
      assert.equal(body.code, 'RATE_LIMITED');
      assert.equal(webhookCalls, 3, 'webhook handler must not run after quota is exhausted');
    },
  );
});
