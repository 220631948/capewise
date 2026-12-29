/**
 * ============================================================
 * FILE: src/server/http/rateLimiters.test.ts
 * PURPOSE:
 *   Behavioral and static regression tests for the shared rate-limiter factory
 *   (`src/server/http/rateLimiters.ts`) behind Express bounded `trust proxy`.
 *
 * RESPONSIBILITIES:
 *   - Verify two authenticated users sharing one corporate NAT `X-Forwarded-For`
 *     IP receive isolated rate-limit buckets on identity-keyed routes
 *   - Verify unverified headers (`x-tenant-id`, `x-user-id`) and body fields
 *     are never trusted as rate-limit identity keys
 *   - Verify coarse pre-auth IP limiter absorbs unauthenticated floods before
 *     `requireAuth()` invokes Firebase token verification
 *   - Verify unauthenticated callers on public IP-keyed routes are isolated by
 *     `X-Forwarded-For` with zero `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` and
 *     zero `ERR_ERL_PERMISSIVE_TRUST_PROXY` validation errors
 *   - Verify spoofed leftmost `X-Forwarded-For` entries are ignored when
 *     `trust proxy === 1`
 *   - Verify static server invariants: `applyTrustProxy(app)` in `server.ts`,
 *     zero `validate: { trustProxy: false` suppressions, and all 12
 *     `rawIp: req.ip` audit log write sites preserved
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI security regression test suite (`npm run test:discover`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:path
 *   - express
 *   - ./trustProxy.ts, ./rateLimiters.ts, ../authGuard.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { applyTrustProxy } from './trustProxy.ts';
import { createPreAuthIpLimiter, createRateLimiter } from './rateLimiters.ts';
import { createRequireAuth, type AuthedRequest } from '../authGuard.ts';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string', 'ephemeral port required');
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

function captureExpressRateLimitErrors(): { errors: string[]; restore: () => void } {
  const errors: string[] = [];
  const origError = console.error;
  const origWarn = console.warn;
  const record = (...args: unknown[]) => {
    const line = args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' ');
    if (line.includes('ERR_ERL_')) {
      errors.push(line);
    }
  };
  console.error = (...args: unknown[]) => {
    record(...args);
    origError(...args);
  };
  console.warn = (...args: unknown[]) => {
    record(...args);
    origWarn(...args);
  };
  return {
    errors,
    restore: () => {
      console.error = origError;
      console.warn = origWarn;
    },
  };
}

describe('createRateLimiter (identity mode)', () => {
  test('isolates two authenticated users sharing one corporate NAT X-Forwarded-For IP', async () => {
    const erlCapture = captureExpressRateLimitErrors();
    try {
      const app = express();
      applyTrustProxy(app, { NODE_ENV: 'production' });
      app.use(express.json());

      const requireAuth = createRequireAuth({
        verifyToken: async (token) => {
          if (token === 'token-alice') {
            return { uid: 'uid-alice', tenantId: 'tenant-shared' } as unknown as DecodedIdToken;
          }
          if (token === 'token-bob') {
            return { uid: 'uid-bob', tenantId: 'tenant-shared' } as unknown as DecodedIdToken;
          }
          throw new Error('invalid token');
        },
        resolveIdentity: async (decoded) => ({
          uid: decoded.uid,
          email: `${decoded.uid}@capewise.co.za`,
          role: 'standard_user',
          isSuperAdmin: false,
          tenantId: typeof decoded.tenantId === 'string' ? decoded.tenantId : undefined,
        }),
      });

      const preAuth = createPreAuthIpLimiter({ windowMs: 60_000, max: 100 });
      const identityLimiter = createRateLimiter({
        mode: 'identity',
        windowMs: 60_000,
        max: 2,
        message: { error: 'RATE_LIMITED' },
      });

      app.post('/api/test-authed', preAuth, requireAuth, identityLimiter, (req, res) => {
        res.json({ ok: true, uid: (req as AuthedRequest).auth.identity.uid });
      });

      await withServer(app, async (baseUrl) => {
        const sharedNatIp = '196.25.10.50';

        // Alice consumes her 2-request quota from the shared NAT IP
        const a1 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: { Authorization: 'Bearer token-alice', 'X-Forwarded-For': sharedNatIp },
        });
        const a2 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: { Authorization: 'Bearer token-alice', 'X-Forwarded-For': sharedNatIp },
        });
        const a3 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-alice',
            'X-Forwarded-For': sharedNatIp,
            // Spoofed unverified headers must NOT bypass Alice's rate-limit bucket
            'x-tenant-id': 'spoofed-tenant',
            'x-user-id': 'spoofed-uid',
          },
        });

        assert.equal(a1.status, 200);
        assert.equal(a2.status, 200);
        assert.equal(a3.status, 429);

        // Bob on the EXACT same corporate NAT IP (and even same tenant) gets his own isolated bucket
        const b1 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: { Authorization: 'Bearer token-bob', 'X-Forwarded-For': sharedNatIp },
        });
        const b2 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: { Authorization: 'Bearer token-bob', 'X-Forwarded-For': sharedNatIp },
        });
        const b3 = await fetch(`${baseUrl}/api/test-authed`, {
          method: 'POST',
          headers: { Authorization: 'Bearer token-bob', 'X-Forwarded-For': sharedNatIp },
        });

        assert.equal(b1.status, 200);
        assert.equal(b2.status, 200);
        assert.equal(b3.status, 429);
      });

      assert.deepEqual(erlCapture.errors, []);
    } finally {
      erlCapture.restore();
    }
  });

  test('coarse preAuthIpLimiter absorbs unauthenticated floods before requireAuth verifies tokens', async () => {
    let verifyTokenCalls = 0;
    const app = express();
    applyTrustProxy(app, { NODE_ENV: 'production' });

    const requireAuth = createRequireAuth({
      verifyToken: async () => {
        verifyTokenCalls += 1;
        throw new Error('invalid token');
      },
      resolveIdentity: async () => {
        throw new Error('unreachable');
      },
    });

    const preAuth = createPreAuthIpLimiter({ windowMs: 60_000, max: 2 });
    const identityLimiter = createRateLimiter({ mode: 'identity', windowMs: 60_000, max: 10 });

    app.get('/api/protected', preAuth, requireAuth, identityLimiter, (_req, res) => {
      res.json({ ok: true });
    });

    await withServer(app, async (baseUrl) => {
      const attackerIp = '198.51.100.77';
      const r1 = await fetch(`${baseUrl}/api/protected`, {
        headers: { Authorization: 'Bearer bad-token', 'X-Forwarded-For': attackerIp },
      });
      const r2 = await fetch(`${baseUrl}/api/protected`, {
        headers: { Authorization: 'Bearer bad-token', 'X-Forwarded-For': attackerIp },
      });
      const r3 = await fetch(`${baseUrl}/api/protected`, {
        headers: { Authorization: 'Bearer bad-token', 'X-Forwarded-For': attackerIp },
      });

      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 429);
      // 3rd request was stopped by preAuthIpLimiter before verifyToken ran
      assert.equal(verifyTokenCalls, 2);
    });
  });
});

describe('createRateLimiter (ip mode)', () => {
  test('isolates unauthenticated callers by X-Forwarded-For with zero ERR_ERL validation errors and ignores spoofed leftmost entries', async () => {
    const erlCapture = captureExpressRateLimitErrors();
    try {
      const app = express();
      applyTrustProxy(app, { NODE_ENV: 'production' });

      const publicLimiter = createRateLimiter({
        mode: 'ip',
        windowMs: 60_000,
        max: 2,
        message: { error: 'RATE_LIMITED' },
      });

      app.get('/api/public-probe', publicLimiter, (req, res) => {
        res.json({ ip: req.ip });
      });

      await withServer(app, async (baseUrl) => {
        // Client A exhausts its 2-request bucket
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.1' } })).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.1' } })).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.1' } })).status, 429);

        // Client A tries to spoof a leftmost X-Forwarded-For IP; trust proxy === 1 ignores it and still returns 429
        assert.equal(
          (await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '10.0.0.99, 203.0.113.1' } })).status,
          429,
        );

        // Client B with a distinct X-Forwarded-For IP gets its own fresh bucket
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.2' } })).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.2' } })).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/public-probe`, { headers: { 'X-Forwarded-For': '203.0.113.2' } })).status, 429);
      });

      assert.deepEqual(erlCapture.errors, []);
    } finally {
      erlCapture.restore();
    }
  });
});

describe('Server rate limiter & trust proxy static invariants', () => {
  test('server.ts applies bounded trust proxy immediately after express()', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /const app = express\(\);\s*\n\s*applyTrustProxy\(app\);/,
      'server.ts must call applyTrustProxy(app) immediately after express()',
    );
  });

  test('no validate trustProxy/forwardedHeader suppressions remain in server.ts, surveyRoutes.ts, suburbRoutes.ts, or importRoutes.ts', () => {
    const files = [
      'server.ts',
      'src/server/routes/surveyRoutes.ts',
      'src/server/routes/suburbRoutes.ts',
      'src/server/routes/importRoutes.ts',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      assert.equal(
        /trustProxy\s*:\s*false/.test(src),
        false,
        `${rel} must not suppress express-rate-limit trustProxy validation`,
      );
      assert.equal(
        /forwardedHeader\s*:\s*false/.test(src),
        false,
        `${rel} must not suppress express-rate-limit forwardedHeader validation`,
      );
    }
  });

  test('all 12 rawIp: req.ip audit log write sites remain intact in server.ts', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const matches = serverSrc.match(/rawIp:\s*req\.ip/g) ?? [];
    assert.ok(
      matches.length >= 12,
      `expected at least 12 rawIp: req.ip audit log write sites in server.ts, found ${matches.length}`,
    );
  });
});
