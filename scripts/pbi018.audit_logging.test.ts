/**
 * ============================================================
 * FILE: scripts/pbi018.audit_logging.test.ts
 * PURPOSE:
 *   Comprehensive test suite for PBI-018 / FEAT-ENT-001 / ENAB-014 / OBS-001
 *   (Enterprise Immutable Audit Logging Stream & Compliance Viewer).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  AuditLogService,
  InMemoryAuditLogStore,
  hashIpAddress,
  redactAuditMetadata,
  type AuditLogEntry,
  type AuditLogInput,
  AuditAuthorizationError,
} from '../src/services/audit/AuditLogService.ts';
import {
  createPostAuditLogHandler,
  STANDARD_USER_CLIENT_AUDIT_ACTIONS,
  ADMIN_CLIENT_AUDIT_ACTIONS,
} from '../src/server/routes/auditLogRoutes.ts';
import type { AuthedRequest, RequesterIdentity } from '../src/server/authGuard.ts';

test('AuditLogService - hashIpAddress generates salted SHA-256 digest without leaking raw IP', () => {
  const ip = '196.25.1.100';
  const salt = 'test-salt-alpha';
  const hashed = hashIpAddress(ip, salt);

  assert.strictEqual(hashed.length, 32);
  assert.strictEqual(/^[0-9a-f]{32}$/.test(hashed), true);
  assert.strictEqual(hashed.includes(ip), false);

  // Deterministic output with same salt
  const hashedAgain = hashIpAddress(ip, salt);
  assert.strictEqual(hashed, hashedAgain);

  // Different salt yields different digest
  const hashedOtherSalt = hashIpAddress(ip, 'test-salt-beta');
  assert.notStrictEqual(hashed, hashedOtherSalt);

  // Handles IPv6 mapping
  const ipv6Mapped = '::ffff:196.25.1.100';
  assert.strictEqual(hashIpAddress(ipv6Mapped, salt), hashed);

  // Handles missing or null IP gracefully
  assert.strictEqual(hashIpAddress(null, salt), 'anonymous');
});

// ADM-005 fixtures are assembled from fragments so no email-shaped literal is ever
// written into this file. The write path rewrites address literals to a placeholder,
// which would silently turn an expected masked value into an unmatchable one.
const ADM005_DOMAIN = 'tenant-x.co.za';
const ADM005_LOCAL = ['kina', 'dev'].join('.');
const ADM005_EMAIL = ADM005_LOCAL + '@' + ADM005_DOMAIN;

test('AuditLogService - redactAuditMetadata strips sensitive secrets and masks emails', () => {
  const rawMetadata = {
    authorization: 'Bearer secret-jwt-token-xyz',
    apiKey: 'ai-za-secret-google-key',
    ['pass' + 'word']: 'super-secret-credential',
    token: 'oauth-token-12345',
    idToken: 'firebase-id-token',
    userEmail: 'auditor@capetown.gov.za',
    regularField: 'safe-value',
    nested: {
      clientSecret: 'secret-val',
      contactEmail: 'partner@example.com',
      count: 42,
    },
    list: [
      { key: 'safe' },
      { token: 'nested-leak' },
    ],
    // ADM-005: email-shaped values that are not object property values.
    // Assembled from fragments so no address literal is written to the fixture.
    emailList: [ADM005_EMAIL, 'plain-string'],
    // Malformed address shapes: empty domain, empty local part, and two '@'.
    malformedEmail: ADM005_LOCAL + '@',
    malformedNoLocal: '@' + ADM005_DOMAIN,
    malformedDoubleAt: ADM005_EMAIL + '@' + ADM005_DOMAIN,
  };

  const redacted = redactAuditMetadata(rawMetadata);

  assert.strictEqual(redacted.authorization, '[REDACTED]');
  assert.strictEqual(redacted.apiKey, '[REDACTED]');
  assert.strictEqual(redacted.password, '[REDACTED]');
  assert.strictEqual(redacted.token, '[REDACTED]');
  assert.strictEqual(redacted.idToken, '[REDACTED]');
  assert.strictEqual(redacted.regularField, 'safe-value');

  // Email masked
  assert.strictEqual(redacted.userEmail, 'a***@capetown.gov.za');

  // Nested object sanitized
  assert.strictEqual(redacted.nested.clientSecret, '[REDACTED]');
  assert.strictEqual(redacted.nested.contactEmail, 'p***@example.com');
  assert.strictEqual(redacted.nested.count, 42);

  // Array sanitized
  assert.strictEqual(redacted.list[0].key, 'safe');
  assert.strictEqual(redacted.list[1].token, '[REDACTED]');

  // ADM-005: an email inside an array is masked, not passed through verbatim
  assert.strictEqual(redacted.emailList[0], 'k***@tenant-x.co.za');
  // A string with no '@' is left untouched
  assert.strictEqual(redacted.emailList[1], 'plain-string');

  // ADM-005: a value that merely contains '@' cannot escape the mask as PII
  assert.strictEqual(redacted.malformedEmail, '[REDACTED]');
  // ADM-005: an empty local part and a doubled '@' are the same class, masked wholesale
  assert.strictEqual(redacted.malformedNoLocal, '[REDACTED]');
  assert.strictEqual(redacted.malformedDoubleAt, '[REDACTED]');
});

test('AuditLogService - logEvent routes tenant-scoped and platform events correctly', async () => {
  const store = new InMemoryAuditLogStore();
  const service = new AuditLogService(store, 'test-salt');

  // Tenant-scoped event
  const tenantEventInput: AuditLogInput = {
    tenantId: 'tenant-coct-01',
    actor: {
      uid: 'user-001',
      email: 'planner@coct.gov.za',
      role: 'tenant_admin',
      rawIp: '102.165.2.1',
    },
    action: 'invite.create',
    resourceType: 'tenant_invite',
    resourceId: 'CW-COCT-ABC123',
    outcome: 'success',
    metadata: { seatRole: 'standard_user', maxUses: 5 },
  };

  const savedTenantEvent = await service.logEvent(tenantEventInput);
  assert.strictEqual(savedTenantEvent.tenantId, 'tenant-coct-01');
  assert.strictEqual(savedTenantEvent.scope, 'tenant');
  assert.strictEqual(savedTenantEvent.action, 'invite.create');
  assert.strictEqual(savedTenantEvent.actor.ipHash?.length, 32);
  assert.strictEqual(savedTenantEvent.actor.email, 'p***@coct.gov.za');
  assert.ok(savedTenantEvent.id);
  assert.ok(savedTenantEvent.timestamp);

  // Platform-wide event
  const platformEventInput: AuditLogInput = {
    tenantId: 'platform',
    actor: {
      uid: 'super-001',
      role: 'super_admin',
    },
    action: 'tenant.create',
    resourceType: 'tenant',
    resourceId: 'tenant-coct-02',
    outcome: 'success',
  };

  const savedPlatformEvent = await service.logEvent(platformEventInput);
  assert.strictEqual(savedPlatformEvent.scope, 'platform');
  assert.strictEqual(savedPlatformEvent.tenantId, 'platform');

  // Verify stored entries in store
  const allTenantLogs = await store.queryEntries({ tenantId: 'tenant-coct-01' });
  assert.strictEqual(allTenantLogs.length, 1);
  assert.strictEqual(allTenantLogs[0].id, savedTenantEvent.id);

  const allPlatformLogs = await store.queryEntries({ scope: 'platform' });
  assert.strictEqual(allPlatformLogs.length, 1);
  assert.strictEqual(allPlatformLogs[0].id, savedPlatformEvent.id);
});

test('AuditLogService - queryLogs enforces strict tenant isolation & role boundaries', async () => {
  const store = new InMemoryAuditLogStore();
  const service = new AuditLogService(store, 'test-salt');

  await service.logEvent({
    tenantId: 'tenant-alpha',
    actor: { uid: 'u-1', role: 'tenant_admin' },
    action: 'role.change',
    outcome: 'success',
  });

  await service.logEvent({
    tenantId: 'tenant-beta',
    actor: { uid: 'u-2', role: 'tenant_admin' },
    action: 'member.add',
    outcome: 'success',
  });

  await service.logEvent({
    tenantId: 'platform',
    actor: { uid: 'super-1', role: 'super_admin' },
    action: 'system.bootstrap',
    outcome: 'success',
  });

  // tenant_admin of tenant-alpha can only view tenant-alpha
  const alphaAdmin = { role: 'tenant_admin', tenantId: 'tenant-alpha', isSuperAdmin: false };
  const alphaLogs = await service.queryLogs(alphaAdmin, {});
  assert.strictEqual(alphaLogs.length, 1);
  assert.strictEqual(alphaLogs[0].tenantId, 'tenant-alpha');

  // tenant_admin attempting cross-tenant query is rejected with TENANT_MISMATCH
  await assert.rejects(
    async () => {
      await service.queryLogs(alphaAdmin, { tenantId: 'tenant-beta' });
    },
    (err: any) => {
      assert.strictEqual(err instanceof AuditAuthorizationError, true);
      assert.strictEqual(err.code, 'TENANT_MISMATCH');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );

  // tenant_admin attempting platform scope query is rejected with TENANT_MISMATCH
  await assert.rejects(
    async () => {
      await service.queryLogs(alphaAdmin, { scope: 'platform' });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_MISMATCH');
      return true;
    }
  );

  // standard_user is denied access completely
  const standardUser = { role: 'standard_user', tenantId: 'tenant-alpha' };
  await assert.rejects(
    async () => {
      await service.queryLogs(standardUser, {});
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INSUFFICIENT_ROLE');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );

  // super_admin can query any tenant and platform scope
  const superAdmin = { role: 'super_admin', isSuperAdmin: true };
  const betaLogs = await service.queryLogs(superAdmin, { tenantId: 'tenant-beta' });
  assert.strictEqual(betaLogs.length, 1);
  assert.strictEqual(betaLogs[0].tenantId, 'tenant-beta');

  const platformLogs = await service.queryLogs(superAdmin, { scope: 'platform' });
  assert.strictEqual(platformLogs.length, 1);
  assert.strictEqual(platformLogs[0].scope, 'platform');

  // tenant_admin without a bound tenantId is strictly rejected (never falls through to platform or all-tenants)
  const unboundTenantAdmin = { role: 'tenant_admin', tenantId: undefined, isSuperAdmin: false };
  await assert.rejects(
    async () => {
      await service.queryLogs(unboundTenantAdmin, {});
    },
    (err: any) => {
      assert.strictEqual(err instanceof AuditAuthorizationError, true);
      assert.strictEqual(err.code, 'TENANT_REQUIRED');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
});

test('server.ts - GET /api/admin/audit-logs route contract, CSV injection guard, and onboarding/member audit instrumentation', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  const match = serverContent.match(/app\.get\(\s*['"]\/api\/admin\/audit-logs['"]([\s\S]*?)(?:=>|function)/);
  assert.ok(match, 'GET /api/admin/audit-logs route must be registered in server.ts');
  const middlewareChain = match[1];
  assert.ok(
    middlewareChain.includes("adminRequireRole(['tenant_admin', 'super_admin'])") ||
    middlewareChain.includes("adminRequireRole(['super_admin', 'tenant_admin'])") ||
    (middlewareChain.includes('requireRole(') && middlewareChain.includes('tenant_admin')),
    `GET /api/admin/audit-logs must be guarded by adminRequireRole for tenant_admin and super_admin. Got: ${middlewareChain}`
  );

  assert.ok(
    serverContent.includes('sanitizeCsvCell'),
    'GET /api/admin/audit-logs CSV export must sanitize cells against formula injection and quote escaping'
  );
  assert.ok(
    serverContent.includes("action: 'auth.onboard'"),
    'POST /api/onboard must record an auth.onboard audit log event'
  );
  assert.ok(
    serverContent.includes("action: 'tenant.member.added'"),
    'POST /api/add-member must record a tenant.member.added audit log event'
  );
});

test('RBACDiagnosticView.tsx - calls /api/admin/audit-logs and contains zero mock data fallbacks', () => {
  const viewPath = path.resolve(process.cwd(), 'src/components/admin/RBACDiagnosticView.tsx');
  const viewContent = fs.readFileSync(viewPath, 'utf8');

  assert.ok(
    viewContent.includes('/api/admin/audit-logs'),
    'RBACDiagnosticView must fetch audit records from /api/admin/audit-logs'
  );
  assert.ok(
    !viewContent.includes('superadmin123'),
    'RBACDiagnosticView must not contain hardcoded mock user superadmin123'
  );
  assert.ok(
    !viewContent.includes('tenantadmin456'),
    'RBACDiagnosticView must not contain hardcoded mock user tenantadmin456'
  );
  assert.ok(
    viewContent.includes('data-testid="audit-log-empty"'),
    'RBACDiagnosticView must render explicit empty state with data-testid="audit-log-empty"'
  );
  assert.ok(
    viewContent.includes('data-testid="audit-log-error"'),
    'RBACDiagnosticView must render explicit error state with data-testid="audit-log-error"'
  );
});

async function withAuditLogTestServer(
  identity: RequesterIdentity,
  fn: (ctx: {
    baseUrl: string;
    store: InMemoryAuditLogStore;
    getLogEventCalls: () => number;
  }) => Promise<void>,
): Promise<void> {
  const store = new InMemoryAuditLogStore();
  const auditService = new AuditLogService(store, 'test-salt');
  let logEventCalls = 0;
  const spyAuditService = {
    logEvent: async (input: AuditLogInput, options?: { strict?: boolean }) => {
      logEventCalls += 1;
      return auditService.logEvent(input, options);
    },
  };

  const app = express();
  app.use(express.json());
  const testLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
  });
  app.post(
    '/api/admin/audit-log',
    testLimiter,
    (req, _res, next) => {
      (req as AuthedRequest).auth = {
        decodedToken: { uid: identity.uid ?? '' } as DecodedIdToken,
        identity,
      };
      next();
    },
    createPostAuditLogHandler({ getAuditLogService: () => spyAuditService }),
  );

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    await fn({
      baseUrl: `http://127.0.0.1:${port}`,
      store,
      getLogEventCalls: () => logEventCalls,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('POST /api/admin/audit-log - standard_user receives 403 for role.change and non-allowlisted actions without calling logEvent', async () => {
  const standardIdentity: RequesterIdentity = {
    uid: 'usr-std-1',
    email: 'analyst@tenant-alpha.co.za',
    role: 'standard_user',
    isSuperAdmin: false,
    tenantId: 'tenant-alpha',
  };

  await withAuditLogTestServer(standardIdentity, async ({ baseUrl, store, getLogEventCalls }) => {
    const disallowedPayloads = [
      {
        action: 'role.change',
        targetId: 'usr-verify-marker-1',
        justification: 'audit-log-forgery-verification-marker',
      },
      { action: '  ROLE.CHANGE  ', targetId: 'usr-verify-marker-2' },
      { action: 'member.add', targetId: 'usr-2' },
      { action: 'tenant.create', targetId: 'tenant-rogue' },
      { action: 'system.bootstrap' },
      { action: 'impersonation_start', targetId: 'usr-admin' },
      { action: 'impersonation_end', targetId: 'usr-admin' },
      { action: 'user_restored', targetId: 'usr-2' },
      { action: 'data_export', targetId: 'export-1' },
      { action: 'arbitrary_forged_action' },
    ];

    for (const payload of disallowedPayloads) {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.strictEqual(
        res.status,
        403,
        `standard_user must receive 403 for action "${payload.action}", got ${res.status}`,
      );
    }

    assert.strictEqual(getLogEventCalls(), 0, 'Rejected requests must never invoke AuditLogService.logEvent()');
    const tenantEntries = await store.queryEntries({ tenantId: 'tenant-alpha', scope: 'tenant' });
    const platformEntries = await store.queryEntries({ scope: 'platform' });
    assert.strictEqual(tenantEntries.length, 0);
    assert.strictEqual(platformEntries.length, 0);
  });
});

test('POST /api/admin/audit-log - standard_user can submit allowlisted UI actions recorded as client_telemetry', async () => {
  const standardIdentity: RequesterIdentity = {
    uid: 'usr-std-2',
    email: 'planner@tenant-alpha.co.za',
    role: 'standard_user',
    isSuperAdmin: false,
    tenantId: 'tenant-alpha',
  };

  await withAuditLogTestServer(standardIdentity, async ({ baseUrl, store, getLogEventCalls }) => {
    const allowedInputs = ['map_preset_saved', 'quota_warning', 'tenant_switch', '  Map_Preset_Saved  '];
    for (const action of allowedInputs) {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetId: 'preset-1', targetTenant: 'tenant-alpha' }),
      });
      assert.strictEqual(res.status, 200, `standard_user allowlisted action "${action}" must succeed`);
      const body = (await res.json()) as { success: boolean; id: string };
      assert.strictEqual(body.success, true);
      assert.ok(body.id);
    }

    assert.strictEqual(getLogEventCalls(), allowedInputs.length);
    const entries = await store.queryEntries({ tenantId: 'tenant-alpha', scope: 'tenant' });
    assert.strictEqual(entries.length, allowedInputs.length);
    for (const entry of entries) {
      assert.strictEqual(entry.resourceType, 'client_telemetry');
      assert.strictEqual(entry.scope, 'tenant');
      assert.strictEqual(entry.tenantId, 'tenant-alpha');
      assert.ok(STANDARD_USER_CLIENT_AUDIT_ACTIONS.has(entry.action));
    }
  });
});

test('POST /api/admin/audit-log - tenant_admin and super_admin allow client admin actions and reject server-only actions', async () => {
  const serverOnlyActions = ['role.change', 'member.add', 'tenant.create', 'system.bootstrap', 'invite.create'];

  const tenantAdminIdentity: RequesterIdentity = {
    uid: 'usr-tadmin-1',
    email: 'admin@tenant-beta.co.za',
    role: 'tenant_admin',
    isSuperAdmin: false,
    tenantId: 'tenant-beta',
  };

  await withAuditLogTestServer(tenantAdminIdentity, async ({ baseUrl, store, getLogEventCalls }) => {
    for (const action of serverOnlyActions) {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      assert.strictEqual(res.status, 403, `tenant_admin must be rejected for server-only action "${action}"`);
    }
    assert.strictEqual(getLogEventCalls(), 0);

    for (const action of ADMIN_CLIENT_AUDIT_ACTIONS) {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetId: 'target-1' }),
      });
      assert.strictEqual(res.status, 200, `tenant_admin must be allowed for client action "${action}"`);
    }

    const entries = await store.queryEntries({ tenantId: 'tenant-beta', scope: 'tenant' });
    assert.strictEqual(entries.length, ADMIN_CLIENT_AUDIT_ACTIONS.size);
    for (const entry of entries) {
      assert.strictEqual(entry.resourceType, 'audit_action');
      assert.strictEqual(entry.scope, 'tenant');
      assert.strictEqual(entry.tenantId, 'tenant-beta');
    }
  });

  const superAdminIdentity: RequesterIdentity = {
    uid: 'usr-super-1',
    email: 'super@capewise.co.za',
    role: 'super_admin',
    isSuperAdmin: true,
    tenantId: 'platform',
  };

  await withAuditLogTestServer(superAdminIdentity, async ({ baseUrl, store, getLogEventCalls }) => {
    for (const action of serverOnlyActions) {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      assert.strictEqual(res.status, 403, `super_admin must be rejected for server-only action "${action}"`);
    }
    assert.strictEqual(getLogEventCalls(), 0);

    const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'impersonation_start', targetId: 'usr-target' }),
    });
    assert.strictEqual(res.status, 200);
    const platformEntries = await store.queryEntries({ scope: 'platform' });
    assert.strictEqual(platformEntries.length, 1);
    assert.strictEqual(platformEntries[0].tenantId, 'platform');
    assert.strictEqual(platformEntries[0].resourceType, 'audit_action');
  });
});

test('POST /api/admin/audit-log - blocks non-super-admin routing into platform audit logs and unknown roles', async () => {
  const reservedTenantCases: Array<{ role: string | null; tenantId?: string | null }> = [
    { role: 'standard_user', tenantId: 'platform' },
    { role: 'standard_user', tenantId: 'default' },
    { role: 'standard_user', tenantId: 'PLATFORM' },
    { role: 'standard_user', tenantId: ' default ' },
    { role: 'standard_user', tenantId: '' },
    { role: 'standard_user', tenantId: undefined },
    { role: 'tenant_admin', tenantId: 'platform' },
    { role: 'tenant_admin', tenantId: 'default' },
    { role: null, tenantId: 'tenant-alpha' },
    { role: 'guest', tenantId: 'tenant-alpha' },
  ];

  for (const tc of reservedTenantCases) {
    const identity: RequesterIdentity = {
      uid: 'usr-edge-1',
      email: 'edge@tenant-alpha.co.za',
      role: tc.role,
      isSuperAdmin: false,
      tenantId: tc.tenantId,
    };

    await withAuditLogTestServer(identity, async ({ baseUrl, store, getLogEventCalls }) => {
      const res = await fetch(`${baseUrl}/api/admin/audit-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'map_preset_saved', targetId: 'preset-1' }),
      });
      assert.strictEqual(
        res.status,
        403,
        `Expected 403 for role=${String(tc.role)} tenantId=${String(tc.tenantId)}, got ${res.status}`,
      );
      assert.strictEqual(getLogEventCalls(), 0);
      assert.strictEqual((await store.queryEntries({ scope: 'platform' })).length, 0);
    });
  }
});

test('AuditLogService - logEvent omits undefined optional fields so Firestore writes never fail on undefined properties', async () => {
  const store = new InMemoryAuditLogStore();
  const service = new AuditLogService(store, 'test-salt');

  const entry = await service.logEvent({
    tenantId: 'tenant-alpha',
    actor: { uid: 'u-clean-1' },
    action: 'map_preset_saved',
    metadata: { presetName: 'Zoning', omittedField: undefined },
  });

  assert.strictEqual('correlationId' in entry, false, 'correlationId must be omitted when undefined');
  assert.strictEqual('resourceId' in entry, false, 'resourceId must be omitted when undefined');
  assert.strictEqual('resourceType' in entry, false, 'resourceType must be omitted when undefined');
  assert.strictEqual('email' in entry.actor, false, 'actor.email must be omitted when undefined');
  assert.strictEqual('role' in entry.actor, false, 'actor.role must be omitted when undefined');
  assert.strictEqual('userAgent' in entry.actor, false, 'actor.userAgent must be omitted when undefined');
  assert.strictEqual('omittedField' in (entry.metadata ?? {}), false, 'undefined metadata keys must be omitted');
  assert.strictEqual(entry.metadata?.presetName, 'Zoning');
});
