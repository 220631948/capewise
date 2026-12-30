/**
 * ============================================================
 * FILE: src/server/http/trustProxy.test.ts
 * PURPOSE:
 *   Unit, Express integration, audit-logging, and static guardrail tests for
 *   bounded Express `trust proxy` configuration (`src/server/http/trustProxy.ts`)
 *   and restored `express-rate-limit` validation checks.
 *
 * RESPONSIBILITIES:
 *   - Verify `resolveTrustProxySetting` defaults (`1` in production, `false` outside)
 *   - Verify explicit valid hop counts (`'0'`, `'false'`, `'1'`, `'2'`, `MAX_TRUST_PROXY_HOPS`)
 *   - Verify fail-fast errors on permissive (`'true'`) and invalid (`'-1'`, `'1.5'`,
 *     non-numeric, `'loopback'`, `'*'`, above max) inputs
 *   - Verify `applyTrustProxy(app)` sets bounded `trust proxy` on Express apps
 *   - Verify live Express + `express-rate-limit` v8.7.6 isolates rate-limit buckets
 *     for three distinct `X-Forwarded-For` clients without `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`
 *     or `ERR_ERL_PERMISSIVE_TRUST_PROXY`
 *   - Verify prepending spoofed IPs to `X-Forwarded-For` cannot bypass rate limits
 *     when `trust proxy` is set to `1`, and multi-hop `TRUST_PROXY_HOPS=2` resolves correctly
 *   - Verify `AuditLogService.logEvent` records distinct `ipHash` values for distinct
 *     `X-Forwarded-For` clients and ignores spoofed leftmost entries
 *   - Verify no `validate: { trustProxy: false, forwardedHeader: false }` suppressions
 *     remain in `server.ts`, `surveyRoutes.ts`, `suburbRoutes.ts`, or `importRoutes.ts`
 *
 * ARCHITECTURE ROLE:
 *   Offline `node:test` security regression suite discovered automatically by
 *   `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Unit tests for `resolveTrustProxySetting` and `applyTrustProxy`
 *   - Live Express + `express-rate-limit` integration tests
 *   - Live Express + `AuditLogService` IP hashing test
 *   - Static source verification for `server.ts`, `surveyRoutes.ts`, `suburbRoutes.ts`, `importRoutes.ts`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express, express-rate-limit
 *   - ./trustProxy.ts
 *   - ../../services/audit/AuditLogService.ts
 *
 * DATA FLOW:
 *   Input:  Synthetic env configs and local HTTP requests with `X-Forwarded-For`
 *   Output: Verified trust proxy settings, isolated HTTP 200/429 responses, and audit `ipHash` digests
 *
 * CHANGE NOTES:
 *   - Created alongside `src/server/http/trustProxy.ts` to verify bounded proxy trust,
 *     anti-spoofing, and per-client audit IP hashing.
 *   - Unified `applyTrustProxy` and `resolveTrustProxySetting` coverage after merging `master`.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained on ephemeral loopback ports (`listen(0, '127.0.0.1')`).
 *   - Always close HTTP servers in `finally` blocks so the test runner exits cleanly.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  MAX_TRUST_PROXY_HOPS,
  applyTrustProxy,
  resolveTrustProxySetting,
} from './trustProxy.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
  hashIpAddress,
} from '../../services/audit/AuditLogService.ts';

async function withServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('resolveTrustProxySetting', () => {
  it('defaults to 1 in production and false outside production', () => {
    assert.strictEqual(resolveTrustProxySetting({ NODE_ENV: 'production' }), 1);
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '' }),
      1,
    );
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '   ' }),
      1,
    );
    assert.strictEqual(resolveTrustProxySetting({ NODE_ENV: 'development' }), false);
    assert.strictEqual(resolveTrustProxySetting({ NODE_ENV: 'test' }), false);
    assert.strictEqual(resolveTrustProxySetting({}), false);
  });

  it('accepts explicit false, 0, and bounded positive integer hop counts', () => {
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'false' }),
      false,
    );
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'FALSE' }),
      false,
    );
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '0' }),
      false,
    );
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'development', TRUST_PROXY_HOPS: '1' }),
      1,
    );
    assert.strictEqual(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: ' 2 ' }),
      2,
    );
    assert.strictEqual(
      resolveTrustProxySetting({
        NODE_ENV: 'production',
        TRUST_PROXY_HOPS: String(MAX_TRUST_PROXY_HOPS),
      }),
      MAX_TRUST_PROXY_HOPS,
    );
  });

  it('fails fast on permissive or invalid TRUST_PROXY_HOPS values', () => {
    const invalidValues = [
      'true',
      'TRUE',
      'True',
      '-1',
      '-0',
      '1.5',
      '0.5',
      '1e2',
      '0x1',
      'abc',
      'loopback',
      '*',
      '127.0.0.1',
      '1,2',
      String(MAX_TRUST_PROXY_HOPS + 1),
      '999999',
    ];

    for (const value of invalidValues) {
      assert.throws(
        () => resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: value }),
        /Invalid TRUST_PROXY_HOPS/,
        `Expected TRUST_PROXY_HOPS="${value}" to be rejected`,
      );
    }
  });
});

describe('applyTrustProxy + Express + express-rate-limit integration', () => {
  it('isolates rate-limit buckets for three distinct X-Forwarded-For clients without ERL validation errors', async () => {
    const app = express();
    const setting = applyTrustProxy(app, { NODE_ENV: 'production' });
    assert.strictEqual(setting, 1);
    assert.strictEqual(app.get('trust proxy'), 1);

    const observedErrors: unknown[][] = [];
    const originalConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      observedErrors.push(args);
    };

    try {
      const limiter = rateLimit({
        windowMs: 60_000,
        max: 2,
        standardHeaders: true,
        legacyHeaders: false,
        message: { code: 'RATE_LIMITED' },
      });

      app.get('/api/test-proxy', limiter, (req, res) => {
        res.json({ ip: req.ip });
      });

      await withServer(app, async (baseUrl) => {
        const clients = ['196.25.1.10', '196.25.1.20', '196.25.1.30'];

        // Each of the 3 distinct clients should succeed twice (budget = 2 each)
        for (const clientIp of clients) {
          for (let i = 0; i < 2; i++) {
            const resp = await fetch(`${baseUrl}/api/test-proxy`, {
              headers: { 'X-Forwarded-For': clientIp },
            });
            assert.strictEqual(resp.status, 200, `Client ${clientIp} request ${i + 1} should succeed`);
            const body = (await resp.json()) as { ip: string };
            assert.strictEqual(body.ip, clientIp);
          }
        }

        // 3rd request for client 1 hits 429, while a fresh 4th client still succeeds
        const throttled = await fetch(`${baseUrl}/api/test-proxy`, {
          headers: { 'X-Forwarded-For': clients[0] },
        });
        assert.strictEqual(throttled.status, 429);

        const freshClient = await fetch(`${baseUrl}/api/test-proxy`, {
          headers: { 'X-Forwarded-For': '196.25.1.40' },
        });
        assert.strictEqual(freshClient.status, 200);
        const freshBody = (await freshClient.json()) as { ip: string };
        assert.strictEqual(freshBody.ip, '196.25.1.40');
      });

      const errorText = observedErrors.map((args) => args.map(String).join(' ')).join('\n');
      assert.strictEqual(
        errorText.includes('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR'),
        false,
        `Unexpected ERR_ERL_UNEXPECTED_X_FORWARDED_FOR logged: ${errorText}`,
      );
      assert.strictEqual(
        errorText.includes('ERR_ERL_PERMISSIVE_TRUST_PROXY'),
        false,
        `Unexpected ERR_ERL_PERMISSIVE_TRUST_PROXY logged: ${errorText}`,
      );
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('prevents X-Forwarded-For spoofing from bypassing rate limits when trust proxy is 1', async () => {
    const app = express();
    applyTrustProxy(app, { TRUST_PROXY_HOPS: '1' });

    const limiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      message: { code: 'RATE_LIMITED' },
    });

    app.get('/api/test-spoof', limiter, (req, res) => {
      res.json({ ip: req.ip });
    });

    await withServer(app, async (baseUrl) => {
      const realClientIp = '41.13.42.99';

      // Requests 1 & 2 with different spoofed leftmost IPs still resolve to realClientIp
      const r1 = await fetch(`${baseUrl}/api/test-spoof`, {
        headers: { 'X-Forwarded-For': `203.0.113.1, ${realClientIp}` },
      });
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(((await r1.json()) as { ip: string }).ip, realClientIp);

      const r2 = await fetch(`${baseUrl}/api/test-spoof`, {
        headers: { 'X-Forwarded-For': `203.0.113.2, 198.51.100.7, ${realClientIp}` },
      });
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(((await r2.json()) as { ip: string }).ip, realClientIp);

      // Request 3 with yet another spoofed leftmost IP must still be rate-limited (429)
      const r3 = await fetch(`${baseUrl}/api/test-spoof`, {
        headers: { 'X-Forwarded-For': `203.0.113.3, ${realClientIp}` },
      });
      assert.strictEqual(r3.status, 429);
    });
  });

  it('supports multi-hop TRUST_PROXY_HOPS=2 (e.g., Azure Front Door -> App Service)', async () => {
    const app = express();
    applyTrustProxy(app, { TRUST_PROXY_HOPS: '2' });

    app.get('/api/test-multihop', (req, res) => {
      res.json({ ip: req.ip });
    });

    await withServer(app, async (baseUrl) => {
      // Spoofed leftmost IP, real client IP, Front Door edge IP
      const resp = await fetch(`${baseUrl}/api/test-multihop`, {
        headers: { 'X-Forwarded-For': '203.0.113.99, 41.13.55.10, 147.243.1.5' },
      });
      assert.strictEqual(resp.status, 200);
      const body = (await resp.json()) as { ip: string };
      assert.strictEqual(body.ip, '41.13.55.10');
    });
  });
});

describe('AuditLogService integration with bounded trust proxy', () => {
  it('records distinct ipHash values for distinct X-Forwarded-For clients and ignores spoofed prefixes', async () => {
    const store = new InMemoryAuditLogStore();
    const salt = 'test-trust-proxy-audit-salt';
    const auditService = new AuditLogService(store, salt);

    const app = express();
    applyTrustProxy(app, { NODE_ENV: 'production' });

    app.post('/api/test-audit', async (req, res) => {
      const entry = await auditService.logEvent({
        action: 'tenant.invite.create',
        actor: {
          uid: 'admin-1',
          email: 'admin@example.com',
          role: 'super_admin',
          rawIp: req.ip,
        },
        resourceType: 'invite',
        resourceId: 'inv-1',
      });
      res.json({ ipHash: entry.actor.ipHash });
    });

    await withServer(app, async (baseUrl) => {
      const clientA = '196.25.10.1';
      const clientB = '196.25.10.2';

      const respA = await fetch(`${baseUrl}/api/test-audit`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': clientA },
      });
      const respB = await fetch(`${baseUrl}/api/test-audit`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': clientB },
      });
      const respASpoofed = await fetch(`${baseUrl}/api/test-audit`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': `198.51.100.42, ${clientA}` },
      });

      const hashA = ((await respA.json()) as { ipHash: string }).ipHash;
      const hashB = ((await respB.json()) as { ipHash: string }).ipHash;
      const hashASpoofed = ((await respASpoofed.json()) as { ipHash: string }).ipHash;

      assert.strictEqual(hashA, hashIpAddress(clientA, salt));
      assert.strictEqual(hashB, hashIpAddress(clientB, salt));
      assert.notStrictEqual(hashA, hashB);
      assert.notStrictEqual(hashA, hashIpAddress('127.0.0.1', salt));
      assert.strictEqual(hashASpoofed, hashA);
    });
  });
});

describe('Source guardrails for trust proxy and limiter validation', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');

  it('wires applyTrustProxy in server.ts and removes validate suppressions from all API limiters', () => {
    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    const surveySrc = fs.readFileSync(
      path.join(repoRoot, 'src/server/routes/surveyRoutes.ts'),
      'utf8',
    );
    const suburbSrc = fs.readFileSync(
      path.join(repoRoot, 'src/server/routes/suburbRoutes.ts'),
      'utf8',
    );
    const importSrc = fs.readFileSync(
      path.join(repoRoot, 'src/server/routes/importRoutes.ts'),
      'utf8',
    );

    assert.match(serverSrc, /applyTrustProxy\(app\)/);
    assert.strictEqual(
      /app\.set\('trust proxy',\s*true\)/.test(serverSrc),
      false,
      'server.ts must never configure permissive trust proxy: true',
    );

    for (const [label, content] of [
      ['server.ts', serverSrc],
      ['src/server/routes/surveyRoutes.ts', surveySrc],
      ['src/server/routes/suburbRoutes.ts', suburbSrc],
      ['src/server/routes/importRoutes.ts', importSrc],
    ] as const) {
      assert.strictEqual(
        /trustProxy:\s*false/.test(content),
        false,
        `${label} must not suppress express-rate-limit trustProxy validation`,
      );
      assert.strictEqual(
        /forwardedHeader:\s*false/.test(content),
        false,
        `${label} must not suppress express-rate-limit forwardedHeader validation`,
      );
    }
  });
});
