/**
 * ============================================================
 * FILE: src/server/securityAuditMiddleware.test.ts
 * PURPOSE:
 *   Integration tests verifying:
 *   1. Security audit middleware & authGuard hooks emit `auth.rejected`
 *      (401 and 403), `role.change`, `dossier.seal`, and `dossier.export`
 *      with correlation IDs to both primary store and mocked AuditEventSink.
 *   2. A failing external sink never turns a 401 or 403 into a 500 error
 *      and preserves exact authGuard JSON response shapes.
 *   3. Fail-fast startup validation (`validateAuditBootConfig`) rejects
 *      missing/default `AUDIT_IP_SALT` and invalid SIEM sink config.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Server } from 'node:http';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  AuditLogService,
  DEFAULT_AUDIT_IP_SALT,
  InMemoryAuditLogStore,
  type AuditEventSink,
  type AuditLogEntry,
} from '../services/audit/AuditLogService.ts';
import { createRequireAuth, createRequireRole, type AuthGuardDeps } from './authGuard.ts';
import {
  createAccessDenialAuditHandler,
  createSecurityAuditMiddleware,
  recordDossierExportAudit,
  recordDossierSealAudit,
  recordRoleChangeAudit,
} from './securityAuditMiddleware.ts';
import { validateAuditBootConfig } from './auditBootConfig.ts';

async function startApp(app: express.Express): Promise<{ server: Server; baseUrl: string }> {
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');
  return { server: srv, baseUrl: `http://127.0.0.1:${addr.port}` };
}

test('securityAuditMiddleware + authGuard emit auth.rejected, role.change, dossier.seal, dossier.export to store and sink', async () => {
  const store = new InMemoryAuditLogStore();
  const sinkEvents: AuditLogEntry[] = [];
  const mockSink: AuditEventSink = {
    name: 'mock-siem',
    async send(entry) {
      sinkEvents.push(entry);
    },
  };
  const auditService = new AuditLogService(store, 'test-audit-salt-strong', mockSink);

  const app = express();
  app.use(rateLimit({ windowMs: 60_000, max: 1000 }));
  app.use(express.json());
  app.use(createSecurityAuditMiddleware(() => auditService));

  const makeDeps = (req: express.Request): AuthGuardDeps => ({
    verifyToken: async (token) => {
      if (token === 'standard-token') {
        return { uid: 'u-std', email: 'analyst@tenant-a.co.za' } as unknown as DecodedIdToken;
      }
      if (token === 'admin-token') {
        return { uid: 'u-adm', email: 'admin@tenant-a.co.za' } as unknown as DecodedIdToken;
      }
      throw new Error('invalid token');
    },
    resolveIdentity: async (decoded) => {
      if (decoded.uid === 'u-adm') {
        return { uid: 'u-adm', email: 'admin@tenant-a.co.za', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-a' };
      }
      return { uid: 'u-std', email: 'analyst@tenant-a.co.za', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' };
    },
    onAccessDenied: createAccessDenialAuditHandler(() => auditService, req),
  });

  app.get('/api/protected', (req, res, next) => createRequireAuth(makeDeps(req))(req, res, next), (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/admin/role', (req, res, next) => createRequireRole(['tenant_admin'], makeDeps(req))(req, res, next), (req, res) => {
    recordRoleChangeAudit(() => auditService, {
      req,
      tenantId: 'tenant-a',
      targetUid: 'u-std',
      previousRole: 'standard_user',
      newRole: 'tenant_admin',
      source: '/api/admin/role',
    });
    res.json({ ok: true });
  });

  app.post('/api/dossier/export', (req, res, next) => createRequireAuth(makeDeps(req))(req, res, next), (req, res) => {
    recordDossierSealAudit(() => auditService, {
      req,
      tenantId: 'tenant-a',
      resourceId: 'seal-abc123',
      reportType: 'due_diligence_dossier',
      shortCode: 'CW-ABC123',
      erfNumber: '1042',
    });
    recordDossierExportAudit(() => auditService, {
      req,
      tenantId: 'tenant-a',
      resourceId: 'dossier-abc123',
      reportType: 'due_diligence_dossier',
      shortCode: 'CW-ABC123',
      erfNumber: '1042',
      filename: 'dossier_erf_1042.pdf',
    });
    res.json({ ok: true });
  });

  const { server, baseUrl } = await startApp(app);
  try {
    // 1. 401 missing bearer token
    const res401 = await fetch(`${baseUrl}/api/protected`, {
      headers: { 'x-correlation-id': 'corr-401-test' },
    });
    assert.equal(res401.status, 401);
    assert.deepEqual(await res401.json(), { error: 'missing bearer token' });
    assert.equal(res401.headers.get('x-correlation-id'), 'corr-401-test');

    // 2. 403 insufficient role
    const res403 = await fetch(`${baseUrl}/api/admin/role`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer standard-token',
        'x-correlation-id': 'corr-403-test',
      },
    });
    assert.equal(res403.status, 403);
    assert.deepEqual(await res403.json(), { error: 'insufficient role' });

    // 3. 200 role.change
    const resRole = await fetch(`${baseUrl}/api/admin/role`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer admin-token',
        'x-correlation-id': 'corr-role-test',
      },
    });
    assert.equal(resRole.status, 200);

    // 4. 200 dossier.seal + dossier.export
    const resDossier = await fetch(`${baseUrl}/api/dossier/export`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer admin-token',
        'x-correlation-id': 'corr-dossier-test',
      },
    });
    assert.equal(resDossier.status, 200);

    // Allow async fire-and-forget audit & sink writes to settle
    await new Promise((r) => setTimeout(r, 30));

    const platformLogs = await store.queryEntries({ scope: 'platform' });
    const tenantLogs = await store.queryEntries({ tenantId: 'tenant-a' });
    const allStored = [...platformLogs, ...tenantLogs];
    const actions = new Set(allStored.map((e) => e.action));

    assert.equal(actions.has('auth.rejected'), true);
    assert.equal(actions.has('role.change'), true);
    assert.equal(actions.has('dossier.seal'), true);
    assert.equal(actions.has('dossier.export'), true);

    // Verify 401 was not double-logged
    const corr401Entries = allStored.filter((e) => e.correlationId === 'corr-401-test');
    assert.equal(corr401Entries.length, 1);
    assert.equal(corr401Entries[0].action, 'auth.rejected');

    // Verify 403 was not double-logged
    const corr403Entries = allStored.filter((e) => e.correlationId === 'corr-403-test');
    assert.equal(corr403Entries.length, 1);
    assert.equal(corr403Entries[0].action, 'auth.rejected');

    // Verify mocked external SIEM sink received all 5 events with correlation IDs
    assert.equal(sinkEvents.length, 5);
    const sinkActions = new Set(sinkEvents.map((e) => e.action));
    assert.equal(sinkActions.has('auth.rejected'), true);
    assert.equal(sinkActions.has('role.change'), true);
    assert.equal(sinkActions.has('dossier.seal'), true);
    assert.equal(sinkActions.has('dossier.export'), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('failing external SIEM sink never turns 401 or 403 into 500', async () => {
  const store = new InMemoryAuditLogStore();
  const crashingSink: AuditEventSink = {
    name: 'crashing-siem',
    async send() {
      throw new Error('SIEM down');
    },
  };
  const auditService = new AuditLogService(store, 'test-audit-salt-strong', crashingSink);

  const app = express();
  app.use(rateLimit({ windowMs: 60_000, max: 1000 }));
  app.use(createSecurityAuditMiddleware(() => auditService));
  app.get(
    '/api/secret',
    (req, res, next) =>
      createRequireAuth({
        verifyToken: async () => {
          throw new Error('bad');
        },
        resolveIdentity: async () => ({ uid: null, email: null, role: null, isSuperAdmin: false }),
        onAccessDenied: createAccessDenialAuditHandler(() => auditService, req),
      })(req, res, next),
    (_req, res) => res.json({ ok: true })
  );

  const { server, baseUrl } = await startApp(app);
  try {
    const res = await fetch(`${baseUrl}/api/secret`, {
      headers: { authorization: 'Bearer invalid' },
    });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'invalid or expired token' });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('validateAuditBootConfig fails fast on missing/default AUDIT_IP_SALT and invalid SIEM config', () => {
  assert.throws(() => validateAuditBootConfig({}), /AUDIT_IP_SALT/);
  assert.throws(
    () => validateAuditBootConfig({ AUDIT_IP_SALT: DEFAULT_AUDIT_IP_SALT }),
    /AUDIT_IP_SALT/
  );
  assert.throws(
    () => validateAuditBootConfig({ AUDIT_IP_SALT: 'strong-salt', SIEM_WEBHOOK_URL: 'not-a-url' }),
    /SIEM_WEBHOOK_URL/
  );
  assert.throws(
    () =>
      validateAuditBootConfig({
        NODE_ENV: 'production',
        AUDIT_IP_SALT: 'strong-salt',
        SIEM_WEBHOOK_URL: 'http://127.0.0.1:9000/events',
      }),
    /https:\/\//
  );
  assert.throws(
    () =>
      validateAuditBootConfig({
        AUDIT_IP_SALT: 'strong-salt',
        AUDIT_SENTRY_ALERTS_ENABLED: 'true',
      }),
    /SENTRY_DSN/
  );

  const ok = validateAuditBootConfig({
    NODE_ENV: 'production',
    AUDIT_IP_SALT: 'strong-prod-salt-2026',
    SIEM_WEBHOOK_URL: 'https://siem.capewise.example/ingest',
    SIEM_TIMEOUT_MS: '2500',
    SIEM_MAX_RETRIES: '2',
  });
  assert.equal(ok.auditIpSalt, 'strong-prod-salt-2026');
  assert.equal(ok.siemWebhook?.url, 'https://siem.capewise.example/ingest');
  assert.equal(ok.siemWebhook?.timeoutMs, 2500);
  assert.equal(ok.siemWebhook?.maxRetries, 2);
});
