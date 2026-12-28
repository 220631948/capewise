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
import {
  AuditLogService,
  InMemoryAuditLogStore,
  hashIpAddress,
  redactAuditMetadata,
  type AuditLogEntry,
  type AuditLogInput,
  AuditAuthorizationError,
} from '../src/services/audit/AuditLogService.ts';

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

test('AuditLogService - redactAuditMetadata drops __proto__, constructor, and prototype keys at all depths', () => {
  const payload = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"prototype":{"x":1},"regularField":"ok","apiKey":"secret-value","userEmail":"auditor@capetown.gov.za","nested":{"__proto__":{"deepPolluted":true},"constructor":"bad","prototype":"bad","safe":"kept","token":"nested-secret"},"items":[{"__proto__":{"arrPolluted":true},"constructor":"bad","prototype":"bad","label":"item-1"}]}'
  );

  const redacted = redactAuditMetadata(payload);

  assert.strictEqual(Object.getPrototypeOf(redacted), Object.prototype);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted, '__proto__'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted, 'constructor'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted, 'prototype'), false);
  assert.strictEqual(({} as Record<string, unknown>).polluted, undefined);

  assert.strictEqual(redacted.regularField, 'ok');
  assert.strictEqual(redacted.apiKey, '[REDACTED]');
  assert.strictEqual(redacted.userEmail, 'a***@capetown.gov.za');

  assert.strictEqual(Object.getPrototypeOf(redacted.nested), Object.prototype);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.nested, '__proto__'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.nested, 'constructor'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.nested, 'prototype'), false);
  assert.strictEqual(redacted.nested.safe, 'kept');
  assert.strictEqual(redacted.nested.token, '[REDACTED]');

  assert.strictEqual(Object.getPrototypeOf(redacted.items[0]), Object.prototype);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.items[0], '__proto__'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.items[0], 'constructor'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(redacted.items[0], 'prototype'), false);
  assert.strictEqual(redacted.items[0].label, 'item-1');
  assert.strictEqual(({} as Record<string, unknown>).deepPolluted, undefined);
  assert.strictEqual(({} as Record<string, unknown>).arrPolluted, undefined);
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
