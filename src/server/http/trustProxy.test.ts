/**
 * ============================================================
 * FILE: src/server/http/trustProxy.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for bounded Express `trust proxy`
 *   configuration (`src/server/http/trustProxy.ts`) and real caller IP
 *   attribution into `AuditLogService.logEvent`.
 *
 * RESPONSIBILITIES:
 *   - Verify `TRUST_PROXY_HOPS` defaults (`1` in production, `false` otherwise)
 *   - Verify permissive `'true'` and malformed/out-of-range hop counts throw
 *   - Verify `X-Forwarded-For` real client IP resolution and rejection of
 *     spoofed leftmost entries when `trust proxy === 1`
 *   - Verify `AuditLogService.logEvent` hashes distinct client IPs from
 *     `req.ip` across privileged endpoints behind a reverse proxy
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI security regression test suite (`npm run test:discover`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express
 *   - ./trustProxy.ts
 *   - ../../services/audit/AuditLogService.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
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

describe('resolveTrustProxySetting', () => {
  test('defaults to 1 in production and false in non-production when TRUST_PROXY_HOPS is unset', () => {
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production' }), 1);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'development' }), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'test' }), false);
    assert.equal(resolveTrustProxySetting({}), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '   ' }), 1);
  });

  test('accepts explicit false, 0, and bounded positive integer hop counts', () => {
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'false' }), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 'FALSE' }), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '0' }), false);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'development', TRUST_PROXY_HOPS: '1' }), 1);
    assert.equal(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '2' }), 2);
    assert.equal(
      resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: String(MAX_TRUST_PROXY_HOPS) }),
      MAX_TRUST_PROXY_HOPS,
    );
  });

  test('rejects permissive boolean true and malformed or unbounded hop counts at startup', () => {
    const invalidValues = [
      'true',
      'TRUE',
      'True',
      '-1',
      '1.5',
      '1e2',
      'abc',
      'loopback',
      '127.0.0.1',
      '1,2',
      String(MAX_TRUST_PROXY_HOPS + 1),
      '999',
    ];

    for (const raw of invalidValues) {
      assert.throws(
        () => resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: raw }),
        /Invalid TRUST_PROXY_HOPS/,
        `expected TRUST_PROXY_HOPS="${raw}" to throw`,
      );
    }
  });
});

describe('applyTrustProxy HTTP & AuditLogService integration', () => {
  test('resolves real client IP from X-Forwarded-For and ignores spoofed leftmost entries when trust proxy === 1', async () => {
    const app = express();
    const setting = applyTrustProxy(app, { NODE_ENV: 'production' });
    assert.equal(setting, 1);
    assert.equal(app.get('trust proxy'), 1);

    app.get('/whoami', (req, res) => {
      res.json({ ip: req.ip });
    });

    await withServer(app, async (baseUrl) => {
      // Single reverse proxy appends real client IP
      const singleHop = await fetch(`${baseUrl}/whoami`, {
        headers: { 'X-Forwarded-For': '198.51.100.10' },
      });
      assert.equal(singleHop.status, 200);
      assert.deepEqual(await singleHop.json(), { ip: '198.51.100.10' });

      // Attacker injects a spoofed leftmost X-Forwarded-For IP; Azure proxy appends real client IP
      const spoofed = await fetch(`${baseUrl}/whoami`, {
        headers: { 'X-Forwarded-For': '203.0.113.99, 198.51.100.20' },
      });
      assert.equal(spoofed.status, 200);
      assert.deepEqual(await spoofed.json(), { ip: '198.51.100.20' });
    });
  });

  test('AuditLogService.logEvent hashes distinct caller IPs from req.ip behind bounded trust proxy', async () => {
    const auditSalt = 'unit-test-trust-proxy-audit-salt';
    const store = new InMemoryAuditLogStore();
    const auditService = new AuditLogService(store, auditSalt);

    const app = express();
    applyTrustProxy(app, { NODE_ENV: 'production' });

    app.post('/api/admin/audit-probe', async (req, res) => {
      const entry = await auditService.logEvent({
        tenantId: 'tenant_alpha',
        action: 'tenant.invite.created',
        outcome: 'success',
        actor: {
          uid: 'uid-admin-1',
          email: 'admin@capewise.co.za',
          role: 'tenant_admin',
          rawIp: req.ip,
        },
        resourceType: 'tenant_invite',
        resourceId: 'INV-001',
      });
      res.status(201).json({ ipHash: entry.actor.ipHash });
    });

    await withServer(app, async (baseUrl) => {
      const resA = await fetch(`${baseUrl}/api/admin/audit-probe`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '196.25.1.10' },
      });
      const resB = await fetch(`${baseUrl}/api/admin/audit-probe`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '196.25.1.20' },
      });
      const resSpoofed = await fetch(`${baseUrl}/api/admin/audit-probe`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '10.9.9.9, 196.25.1.10' },
      });

      assert.equal(resA.status, 201);
      assert.equal(resB.status, 201);
      assert.equal(resSpoofed.status, 201);

      const bodyA = (await resA.json()) as { ipHash: string };
      const bodyB = (await resB.json()) as { ipHash: string };
      const bodySpoofed = (await resSpoofed.json()) as { ipHash: string };

      const proxyLoopbackHash = hashIpAddress('127.0.0.1', auditSalt);
      assert.equal(bodyA.ipHash, hashIpAddress('196.25.1.10', auditSalt));
      assert.equal(bodyB.ipHash, hashIpAddress('196.25.1.20', auditSalt));
      assert.notEqual(bodyA.ipHash, bodyB.ipHash);
      assert.notEqual(bodyA.ipHash, proxyLoopbackHash);
      assert.notEqual(bodyB.ipHash, proxyLoopbackHash);
      // Spoofed leftmost X-Forwarded-For is ignored; hash matches real rightmost client IP
      assert.equal(bodySpoofed.ipHash, bodyA.ipHash);
    });
  });
});
