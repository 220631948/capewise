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
  assertAuditIpSaltConfigured,
  DEFAULT_AUDIT_IP_SALT,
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

test('AuditLogService - assertAuditIpSaltConfigured fails fast when unset or equal to default salt', () => {
  const prev = process.env.AUDIT_IP_SALT;
  try {
    delete process.env.AUDIT_IP_SALT;
    assert.throws(
      () => assertAuditIpSaltConfigured(),
      /AUDIT_IP_SALT environment variable is required/,
    );

    process.env.AUDIT_IP_SALT = DEFAULT_AUDIT_IP_SALT;
    assert.throws(
      () => assertAuditIpSaltConfigured(),
      /AUDIT_IP_SALT environment variable is required/,
    );

    process.env.AUDIT_IP_SALT = 'production-audit-salt-override';
    assert.equal(assertAuditIpSaltConfigured(), 'production-audit-salt-override');
  } finally {
    if (prev !== undefined) {
      process.env.AUDIT_IP_SALT = prev;
    } else {
      delete process.env.AUDIT_IP_SALT;
    }
  }
});

test('server.ts, seedDatabase.ts, and firebaseAdmin.ts - startup salt guard, security audit actions, and PII/secret log redaction', () => {
  const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const seedContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/functions/seedDatabase.ts'),
    'utf8',
  );
  const firebaseAdminContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/firebaseAdmin.ts'),
    'utf8',
  );

  // Startup AUDIT_IP_SALT validation inside startServer()
  const startServerMatch = serverContent.match(/async function startServer\(\)\s*\{[\s\S]{0,300}/);
  assert.ok(startServerMatch, 'startServer() must exist in server.ts');
  assert.ok(
    startServerMatch[0].includes('assertAuditIpSaltConfigured()'),
    'startServer() must eagerly call assertAuditIpSaltConfigured() to fail fast on missing/default salt',
  );

  // Required security audit events emitted in server.ts
  for (const action of ['auth.rejected', 'role.change', 'dossier.seal', 'dossier.export']) {
    assert.ok(
      serverContent.includes(`action: '${action}'`),
      `server.ts must emit audit action '${action}'`,
    );
  }
  assert.ok(
    serverContent.includes('onAuthRejected: recordAuthRejectedAudit'),
    'server.ts must wire onAuthRejected into auth guards',
  );

  // No raw PII or secret logging in devLoginHandler, stub provisioning, invite validation, seedDatabase, or firebaseAdmin
  assert.ok(
    !serverContent.includes('console.log("[DEV_LOGIN] Attempt received for:", req.body?.email)'),
    'devLoginHandler must not log raw req.body.email',
  );
  assert.ok(
    !serverContent.includes('console.log(`[DEV_LOGIN] Successfully generated custom token for ${match.email}`'),
    'devLoginHandler must not log raw match.email',
  );
  assert.ok(
    !serverContent.includes('Auto-creating missing Auth stub user for \'${targetUid}\' (${stub.email})'),
    'verifyOrProvisionUser must not log raw stub.email',
  );
  assert.ok(
    !serverContent.includes('Verifying token: ${cleanCode} for UID: ${uid}'),
    'invite validation must not log raw invite token or raw uid',
  );
  assert.ok(
    !seedContent.includes('Email: ${r.email} | Pass: ${r.password}'),
    'seedDatabase.ts must not log raw seeded email or plaintext password',
  );
  assert.ok(
    seedContent.includes('redactAuditMetadata'),
    'seedDatabase.ts must redact seeded credential logs with redactAuditMetadata',
  );
  assert.ok(
    !firebaseAdminContent.includes('saKey.trim().substring(0, 15)'),
    'firebaseAdmin.ts must not log any prefix of FIREBASE_SERVICE_ACCOUNT_KEY',
  );
});

test('SECURITY.md and docs/SECURITY.md - statutory POPIA s22 and Cybercrimes Act s54 runbook and retention policy', () => {
  const rootSecurity = fs.readFileSync(path.resolve(process.cwd(), 'SECURITY.md'), 'utf8');
  const docsSecurity = fs.readFileSync(path.resolve(process.cwd(), 'docs/SECURITY.md'), 'utf8');

  assert.ok(
    !docsSecurity.includes('RESEARCH_REQUIRED'),
    'docs/SECURITY.md must not retain RESEARCH_REQUIRED placeholders',
  );
  assert.match(rootSecurity, /POPIA Section 22/i);
  assert.match(rootSecurity, /Information Regulator/i);
  assert.match(rootSecurity, /Cybercrimes Act Section 54/i);
  assert.match(rootSecurity, /72 hours|72-hour/i);
  assert.match(rootSecurity, /SAPS/i);
  assert.match(rootSecurity, /Retention Schedule/i);
});
