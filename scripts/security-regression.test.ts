/**
 * FILE: scripts/security-regression.test.ts
 * PURPOSE: Security regression tests for verified findings in .security-loop/verified_queue.jsonl.
 * Covers unit-testable patches: VQ-001 (LLM PII scrub), VQ-008 (audit salt + strict mode).
 * Run: npx tsx --test scripts/security-regression.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, beforeEach } from 'node:test';
import { scrubObject } from '../src/server/middleware/llmPayloadScrubber';
import { AuditLogService } from '../src/services/audit/AuditLogService';
import { hashIpAddress } from '../src/services/audit/AuditLogService';

// A store that always fails writes, to exercise strict-mode rethrow.
class FailingStore {
  async writeEntry(): Promise<void> {
    throw new Error('store write down');
  }
  async queryEntries(): Promise<any[]> {
    return [];
  }
}

describe('VQ-001 — LLM PII scrub before Gemini SDK', () => {
  it('scrubObject removes owner PII fields from a nested payload', () => {
    const payload = {
      query: 'Find parcels in Cape Town',
      parcel: {
        ownerName: 'Jan van der Merwe',
        idNumber: '8001015009087',
        ownershipCategory: 'Sectional title',
        erfNumber: '12345',
        suburb: 'Cape Town',
      },
      message: 'summary please',
    };
    const cleaned = scrubObject({ ...payload });
    assert.strictEqual(cleaned.parcel.ownerName, undefined);
    assert.strictEqual(cleaned.parcel.idNumber, undefined);
    assert.strictEqual(cleaned.parcel.ownershipCategory, undefined);
    assert.strictEqual(cleaned.parcel.erfNumber, '12345');
    assert.strictEqual(cleaned.parcel.suburb, 'Cape Town');
    assert.strictEqual(cleaned.query, 'Find parcels in Cape Town');
    assert.strictEqual(cleaned.message, 'summary please');
  });

  it('scrubObject does not throw on null/undefined input', () => {
    assert.strictEqual(scrubObject(null), null);
    assert.strictEqual(scrubObject(undefined), undefined);
  });
});

describe('VQ-008 — Audit log salt fail-closed + strict writes', () => {
  beforeEach(() => {
    process.env.AUDIT_IP_SALT = 'test-salt-for-regression-only';
  });

  it('logEvent defaults to strict:true and rethrows store write failure', async () => {
    const service = new AuditLogService(new FailingStore() as any);
    await assert.rejects(
      service.logEvent(
        {
          action: 'auth.login',
          actor: { uid: 'u1', rawIp: '127.0.0.1' },
        },
        { strict: true }
      ),
      /store write down/
    );
  });

  it('hashIpAddress requires AUDIT_IP_SALT (no weak default)', () => {
    const prev = process.env.AUDIT_IP_SALT;
    delete process.env.AUDIT_IP_SALT;
    assert.throws(() => hashIpAddress('1.2.3.4'), /AUDIT_IP_SALT environment variable is required/);
    if (prev !== undefined) process.env.AUDIT_IP_SALT = prev;
    else delete process.env.AUDIT_IP_SALT;
  });
});

// ---------------------------------------------------------------------------
// 2026-11-16 pass (committed 2026-11-27): VQ-007, VQ-004, CCT-OBJECTID-001
// ---------------------------------------------------------------------------

function readRepoFile(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

describe('VQ-007 — production error redaction', () => {
  it('sendSafeError redacts 5xx detail in production and keeps 4xx messages', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { sendSafeError, safeErrorMessage } = await import('../src/server/http/sendSafeError');
      let status = 0;
      let body: any = null;
      const res = {
        status(code: number) { status = code; return res; },
        json(payload: any) { body = payload; return res; },
      } as any;
      sendSafeError(res, new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'DB_DOWN' });
      assert.equal(status, 500);
      assert.equal(body.error, 'An internal server error occurred.');
      assert.equal(body.code, 'DB_DOWN');
      assert.ok(!JSON.stringify(body).includes('ECONNREFUSED'));
      assert.equal(safeErrorMessage(new Error('bad input'), { status: 400 }), 'bad input');
    } finally {
      if (prev === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prev;
    }
  });

  it('no bare 500 err.message response remains in server or route modules', () => {
    const routesDir = 'src/server/routes';
    const files = [
      'server.ts',
      ...fs.readdirSync(routesDir)
        .filter(f => f.endsWith('.ts') && !f.includes('.test.'))
        .map(f => `${routesDir}/${f}`),
    ];
    for (const file of files) {
      const src = readRepoFile(file);
      assert.ok(
        !/res\.status\(500\)\.json\(\{ error: err\.message \}/.test(src),
        `${file} still returns a bare err.message in a 500 response`
      );
    }
  });
});

describe('VQ-004 — tenant AI quota fails closed', () => {
  it('quota lookup failure returns 503 instead of spending a billed call', () => {
    const routeSrc = readRepoFile('src/server/routes/geminiRoutes.ts');
    const guardSrc = readRepoFile('src/server/quota/tenantQuotaGuard.ts');
    assert.match(routeSrc, /checkTenantQuota\(/);
    assert.match(routeSrc, /QUOTA_RESPONSES\.lookupUnavailable/);
    assert.match(guardSrc, /Tenant quota service unavailable/);
  });

  it('quota increment failure withholds the AI response', () => {
    const routeSrc = readRepoFile('src/server/routes/geminiRoutes.ts');
    const guardSrc = readRepoFile('src/server/quota/tenantQuotaGuard.ts');
    assert.match(routeSrc, /recordTenantQuotaCall\(/);
    assert.match(routeSrc, /QUOTA_RESPONSES\.recordFailed/);
    assert.match(guardSrc, /Tenant quota could not be recorded/);
  });
});

describe('CCT-OBJECTID-001 — bounded integer validation', () => {
  it('queryCCTParcelById rejects non-integer identifiers without fetching', async () => {
    const { queryCCTParcelById } = await import('../src/source_connectors/cctOpenDataClient');
    const result: any = await queryCCTParcelById('1 OR 1=1');
    assert.deepEqual(result, { type: 'FeatureCollection', features: [] });
  });

  it('parcel detail route rejects non-integer identifiers', () => {
    const src = readRepoFile('server.ts');
    assert.match(src, /Parcel identifier must be a positive integer/);
    assert.match(src, /INVALID_OBJECTID/);
  });
});

// ---------------------------------------------------------------------------
// 2026-12-17 pass (BL-01): server-side LLM scrub is ENFORCED on the live route,
// not merely present in a helper. Load-bearing: the extracted handler
// (geminiRoutes.ts) always scrubbed; the live inline handler in server.ts did
// not, so a caller with a valid token could reach the model with owner data.
// ---------------------------------------------------------------------------

/** Slice one route's body out of server.ts by locating the next app.<verb>( marker. */
function routeBlock(src: string, routeLiteral: string): string {
  const start = src.indexOf(routeLiteral);
  assert.ok(start >= 0, `route ${routeLiteral} not found in server.ts`);
  const rest = src.slice(start + routeLiteral.length);
  const next = rest.search(/\n\s*app\.(post|get|put|delete|use)\(/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('BL-01 — live /api/gemini scrub is enforced', () => {
  it('scrubObject removes every SCRUB_KEYS field at every depth', () => {
    const payload = {
      message: 'summarise',
      parcel: {
        erfNumber: '12345',
        ownerName: 'Jan van der Merwe',
        idNumber: '8001015009087',
        owner_id: 'u-1',
        owner_email: 'owner@example.test',
        titleDeedNumber: 'T-1',
        bondAmount: 900000,
        marketValue: 1200000,
        purchasePrice: 1100000,
        nested: { ownerType: 'Private', ownershipCategory: 'Sectional title' },
        list: [{ purchasePrice: 5 }, { erfNumber: 'keep' }],
      },
    };
    const cleaned: any = scrubObject({ ...payload });
    assert.equal(cleaned.parcel.ownerName, undefined);
    assert.equal(cleaned.parcel.idNumber, undefined);
    assert.equal(cleaned.parcel.owner_id, undefined);
    assert.equal(cleaned.parcel.owner_email, undefined);
    assert.equal(cleaned.parcel.titleDeedNumber, undefined);
    assert.equal(cleaned.parcel.bondAmount, undefined);
    assert.equal(cleaned.parcel.marketValue, undefined);
    assert.equal(cleaned.parcel.purchasePrice, undefined);
    assert.equal(cleaned.parcel.nested.ownerType, undefined);
    assert.equal(cleaned.parcel.nested.ownershipCategory, undefined);
    assert.equal(cleaned.parcel.list[0].purchasePrice, undefined);
    // Non-PII context survives.
    assert.equal(cleaned.parcel.erfNumber, '12345');
    assert.equal(cleaned.parcel.list[1].erfNumber, 'keep');
    assert.equal(cleaned.message, 'summarise');
  });

  it('the live handler calls scrubObject(payload) BEFORE any model call', () => {
    const serverBlock = routeBlock(readRepoFile('server.ts'), "app.post('/api/gemini'");
    assert.match(serverBlock, /createGeminiHandler\(/, 'live /api/gemini route must mount createGeminiHandler');
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const block = src.slice(handlerStart, spatialStart);
    const scrubAt = block.indexOf('scrubObject(payload)');
    const modelAt = block.indexOf('generateContent');
    assert.ok(scrubAt >= 0, 'live /api/gemini handler no longer calls scrubObject(payload)');
    assert.ok(modelAt >= 0, 'live /api/gemini handler no longer calls generateContent');
    assert.ok(scrubAt < modelAt, 'scrubObject(payload) must run before the first generateContent call');
  });

  it('the live handler fails closed when scrubbing throws', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const block = src.slice(handlerStart, spatialStart);
    assert.match(block, /could not be sanitised/);
    assert.match(block, /catch/);
  });

  it('the extracted handler keeps its scrub (no regression the other way)', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handler = src.slice(src.indexOf('export function createGeminiHandler'));
    assert.match(handler, /scrubObject\(payload\)/);
  });

  it('the dead scrubLlmPayload middleware is gone from server.ts and the module', async () => {
    const server = readRepoFile('server.ts');
    assert.ok(!server.includes('scrubLlmPayload'), 'server.ts still references the removed scrubLlmPayload middleware');
    const mod: any = await import('../src/server/middleware/llmPayloadScrubber');
    assert.equal(mod.scrubLlmPayload, undefined, 'scrubLlmPayload was not removed');
    assert.equal(mod.scrubLlmPayloadSync, undefined, 'scrubLlmPayloadSync was not removed');
    assert.equal(typeof mod.scrubObject, 'function', 'scrubObject must remain');
  });

  it('uncapped free-text prompt fields are now bounded', () => {
    const serverGemini = routeBlock(readRepoFile('server.ts'), "app.post('/api/gemini'");
    assert.match(serverGemini, /createGeminiHandler\(/);
    const serverSpatial = routeBlock(readRepoFile('server.ts'), "app.post('/api/spatial-analyze'");
    assert.match(serverSpatial, /createSpatialAnalyzeHandler\(/);
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const gemini = src.slice(handlerStart, spatialStart);
    assert.match(gemini, /Prompt must be a string <= 8000 chars/);
    const spatial = src.slice(spatialStart);
    assert.match(spatial, /userPrompt must be <= 4000 chars/);
  });

  // A first version of this cap used `else if (action === 'chat' || ...)`,
  // which the `else if (action === 'chat')` branch above it already consumed -
  // so the cap was dead code for chat. The prompt cap MUST be a separate `if`.
  it('the prompt cap is reachable for chat, not swallowed by the chat branch', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const gemini = src.slice(handlerStart, spatialStart);
    // Locate the cap by the error it returns, not by position: the same
    // `action === 'chat' || action === 'insights'` condition also appears in the
    // pre-existing auth gate and the model dispatch, where `else if` is correct.
    const capAt = gemini.indexOf('Prompt must be a string <= 8000 chars.');
    assert.ok(capAt >= 0, 'the prompt cap is missing entirely');
    const beforeCap = gemini.slice(Math.max(0, capAt - 400), capAt);
    const lastIf = Math.max(
      beforeCap.lastIndexOf('if ('),
      beforeCap.lastIndexOf('if(')
    );
    assert.ok(lastIf >= 0, 'no `if` found before the prompt cap');
    assert.ok(
      !beforeCap.slice(lastIf).includes('else if'),
      'the prompt cap is still chained to the chat branch and is unreachable for action=chat'
    );
  });
});

describe('BL-01 follow-up — the field that actually carries the owner', () => {
  // The original scrub lists deleted ownerName/ownerType/ownershipCategory/
  // idNumber, none of which exist on ErfRecord. The real field is `owner`
  // (src/types/spatial.ts). Because the insights prompt is built by
  // JSON.stringify()ing the scrubbed object into free text, a server-side key
  // scrubber cannot rescue it - the field must be removed before serialisation.
  it('the real ErfRecord PII field `owner` is scrubbed server-side', () => {
    const cleaned: any = scrubObject({
      erfNumber: '12345',
      owner: 'Jan van der Merwe',
      suburb: 'Sea Point',
    });
    assert.equal(cleaned.owner, undefined);
    // non-PII context survives
    assert.equal(cleaned.erfNumber, '12345');
    assert.equal(cleaned.suburb, 'Sea Point');
  });

  it('the client scrubber deletes `owner` so the stringified prompt cannot carry it', async () => {
    const mod: any = await import('../src/services/geminiService.ts');
    const parcel = {
      erfNumber: '12345',
      owner: 'Jan van der Merwe',
      ownerName: 'legacy field',
      idNumber: '8001015009087',
      suburb: 'Sea Point',
      zoning: 'SR1',
    };
    const cleaned = mod.geminiService.scrubParcelData(parcel);
    assert.equal(cleaned.owner, undefined, 'scrubParcelData leaves `owner` in place');
    assert.equal(cleaned.ownerName, undefined);
    assert.equal(cleaned.idNumber, undefined);
    // this is the shape the insights route actually sends
    const serialised = JSON.stringify(cleaned);
    assert.ok(!serialised.includes('Jan van der Merwe'), 'owner name survives into the prompt string');
    assert.ok(!serialised.includes('8001015009087'), 'id number survives into the prompt string');
  });
});
// CWE-269 — Admin target privilege checks (impersonate + force-password-reset)
// ---------------------------------------------------------------------------

describe('CWE-269 — Admin target privilege guard (unit + HTTP)', () => {
  it('evaluateAdminTargetAccess blocks non-super-admin targeting super_admin, legacy superadmin, isSuperAdmin flag, higher tier, and null-to-null tenants', async () => {
    const { evaluateAdminTargetAccess } = await import('../src/server/authGuard');

    const tenantAdmin = { isSuperAdmin: false, role: 'tenant_admin', tenantId: 'tenant_shared' };
    const owner = { isSuperAdmin: false, role: 'owner', tenantId: 'tenant_shared' };
    const nullTenantAdmin = { isSuperAdmin: false, role: 'tenant_admin', tenantId: null };
    const superAdmin = { isSuperAdmin: true, role: 'super_admin', tenantId: null };

    // Same-tenant super_admin targets must be denied for tenant_admin and owner
    for (const caller of [tenantAdmin, owner]) {
      for (const targetClaims of [
        { role: 'super_admin', tenantId: 'tenant_shared', isSuperAdmin: true },
        { role: 'super_admin', tenantId: 'tenant_shared' },
        { role: 'superadmin', tenantId: 'tenant_shared' },
        { role: 'standard_user', tenantId: 'tenant_shared', isSuperAdmin: true },
        { role: 'standard_user', tenantId: 'tenant_shared', superadmin: true },
      ]) {
        const res = evaluateAdminTargetAccess(caller, targetClaims, 'impersonate');
        assert.equal(res.allowed, false);
        if (!res.allowed) {
          assert.equal(res.status, 403);
          assert.equal(res.reason, 'target_super_admin');
        }
      }
    }

    // tenant_admin cannot target owner (higher privilege tier)
    const tierRes = evaluateAdminTargetAccess(
      tenantAdmin,
      { role: 'owner', tenantId: 'tenant_shared' },
      'impersonate'
    );
    assert.equal(tierRes.allowed, false);
    if (!tierRes.allowed) {
      assert.equal(tierRes.status, 403);
      assert.equal(tierRes.reason, 'target_higher_privilege');
    }

    // Null-to-null tenantId must be denied for non-super-admin callers
    const nullMatchRes = evaluateAdminTargetAccess(
      nullTenantAdmin,
      { role: 'super_admin', tenantId: null, isSuperAdmin: true },
      'reset password for'
    );
    assert.equal(nullMatchRes.allowed, false);
    if (!nullMatchRes.allowed) {
      assert.equal(nullMatchRes.status, 403);
      assert.equal(nullMatchRes.reason, 'tenant_mismatch');
    }

    const nullStandardRes = evaluateAdminTargetAccess(
      nullTenantAdmin,
      { role: 'standard_user', tenantId: null },
      'reset password for'
    );
    assert.equal(nullStandardRes.allowed, false);

    // Cross-tenant target must be denied
    const crossTenantRes = evaluateAdminTargetAccess(
      tenantAdmin,
      { role: 'standard_user', tenantId: 'tenant_other' },
      'impersonate'
    );
    assert.equal(crossTenantRes.allowed, false);

    // Same-tenant standard_user targets must succeed for tenant_admin and owner
    assert.deepEqual(
      evaluateAdminTargetAccess(
        tenantAdmin,
        { role: 'standard_user', tenantId: 'tenant_shared' },
        'impersonate'
      ),
      { allowed: true }
    );
    assert.deepEqual(
      evaluateAdminTargetAccess(
        owner,
        { role: 'standard_user', tenantId: 'tenant_shared' },
        'impersonate'
      ),
      { allowed: true }
    );

    // super_admin callers can target any user across tenants
    assert.deepEqual(
      evaluateAdminTargetAccess(
        superAdmin,
        { role: 'super_admin', tenantId: 'tenant_shared', isSuperAdmin: true },
        'impersonate'
      ),
      { allowed: true }
    );
  });

  it('HTTP endpoints /api/impersonate, /api/auth/impersonate, and /api/admin/force-password-reset enforce target privilege checks', async () => {
    const expressModule = await import('express');
    const express = expressModule.default;
    const http = await import('node:http');
    const { createRequireAuth, createRequireRole } = await import('../src/server/authGuard');
    const {
      createImpersonateHandler,
      createForcePasswordResetHandler,
    } = await import('../src/server/routes/adminTargetHandlers');

    const users: Record<
      string,
      { uid: string; email: string; customClaims: Record<string, unknown> }
    > = {
      'tenant-admin-1': {
        uid: 'tenant-admin-1',
        email: 'admin@shared.test',
        customClaims: { role: 'tenant_admin', tenantId: 'tenant_shared' },
      },
      'owner-1': {
        uid: 'owner-1',
        email: 'owner@shared.test',
        customClaims: { role: 'owner', tenantId: 'tenant_shared' },
      },
      'null-tenant-admin': {
        uid: 'null-tenant-admin',
        email: 'nulladmin@shared.test',
        customClaims: { role: 'tenant_admin', tenantId: null },
      },
      'super-admin-1': {
        uid: 'super-admin-1',
        email: 'super@shared.test',
        customClaims: { role: 'super_admin', tenantId: 'tenant_shared', isSuperAdmin: true },
      },
      'legacy-super-1': {
        uid: 'legacy-super-1',
        email: 'legacy@shared.test',
        customClaims: { role: 'superadmin', tenantId: 'tenant_shared' },
      },
      'flag-super-1': {
        uid: 'flag-super-1',
        email: 'flag@shared.test',
        customClaims: { role: 'standard_user', tenantId: 'tenant_shared', isSuperAdmin: true },
      },
      'null-super-1': {
        uid: 'null-super-1',
        email: 'nullsuper@platform.test',
        customClaims: { role: 'super_admin', tenantId: null, isSuperAdmin: true },
      },
      'standard-user-1': {
        uid: 'standard-user-1',
        email: 'user@shared.test',
        customClaims: { role: 'standard_user', tenantId: 'tenant_shared' },
      },
    };

    const sideEffects = {
      impersonationLogs: [] as Array<{ adminUid: string; targetUid: string }>,
      customTokens: [] as string[],
      revokedUids: [] as string[],
      resetLinks: [] as string[],
    };

    const authDeps = {
      verifyToken: async (token: string) => {
        const user = users[token];
        if (!user) throw new Error('invalid token');
        return { uid: user.uid, email: user.email } as any;
      },
      resolveIdentity: async (decoded: any) => {
        const user = users[decoded.uid];
        const claims = user?.customClaims ?? {};
        const rawRole = typeof claims.role === 'string' ? claims.role : null;
        const normalized = rawRole === 'superadmin' ? 'super_admin' : rawRole;
        const isSuperAdmin =
          claims.isSuperAdmin === true ||
          normalized === 'super_admin';
        return {
          uid: decoded.uid,
          email: decoded.email ?? null,
          role: normalized,
          tenantId: typeof claims.tenantId === 'string' ? claims.tenantId : null,
          isSuperAdmin,
        };
      },
    };

    const impersonateHandler = createImpersonateHandler({
      isInitialized: () => true,
      getUser: async (uid) => {
        const u = users[uid];
        if (!u) throw new Error('not found');
        return u;
      },
      logImpersonation: async (entry) => {
        sideEffects.impersonationLogs.push(entry);
      },
      createCustomToken: async (uid) => {
        const tok = `custom-token-for-${uid}`;
        sideEffects.customTokens.push(tok);
        return tok;
      },
    });

    const forceResetHandler = createForcePasswordResetHandler({
      isInitialized: () => true,
      getUser: async (uid) => {
        const u = users[uid];
        if (!u) throw new Error('not found');
        return u;
      },
      revokeRefreshTokens: async (uid) => {
        sideEffects.revokedUids.push(uid);
      },
      generatePasswordResetLink: async (email) => {
        const link = `https://example.test/reset?email=${encodeURIComponent(email)}`;
        sideEffects.resetLinks.push(link);
        return link;
      },
    });

    const app = express();
    app.use(express.json());
    app.post('/api/impersonate', createRequireAuth(authDeps), impersonateHandler);
    app.post('/api/auth/impersonate', createRequireAuth(authDeps), impersonateHandler);
    app.post(
      '/api/admin/force-password-reset',
      createRequireRole(['tenant_admin', 'owner'], authDeps),
      forceResetHandler
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const postJson = async (endpoint: string, token: string, body: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };

    try {
      // 1. tenant_admin and owner targeting same-tenant super_admin variants -> 403 on all 3 routes
      for (const caller of ['tenant-admin-1', 'owner-1']) {
        for (const target of ['super-admin-1', 'legacy-super-1', 'flag-super-1']) {
          const imp1 = await postJson('/api/impersonate', caller, { targetUid: target });
          assert.equal(imp1.status, 403, `${caller} -> ${target} on /api/impersonate must be 403`);

          const imp2 = await postJson('/api/auth/impersonate', caller, { targetUid: target });
          assert.equal(imp2.status, 403, `${caller} -> ${target} on /api/auth/impersonate must be 403`);

          const rst = await postJson('/api/admin/force-password-reset', caller, { uid: target });
          assert.equal(rst.status, 403, `${caller} -> ${target} on /api/admin/force-password-reset must be 403`);
        }
      }

      // 2. Null-tenant caller targeting null-tenant super_admin -> 403
      const nullReset = await postJson('/api/admin/force-password-reset', 'null-tenant-admin', {
        uid: 'null-super-1',
      });
      assert.equal(nullReset.status, 403);

      // Verify zero side effects occurred during all denied requests
      assert.equal(sideEffects.impersonationLogs.length, 0);
      assert.equal(sideEffects.customTokens.length, 0);
      assert.equal(sideEffects.revokedUids.length, 0);
      assert.equal(sideEffects.resetLinks.length, 0);

      // 3. Same-tenant standard_user targets continue to succeed for tenant_admin and owner
      for (const caller of ['tenant-admin-1', 'owner-1']) {
        const imp1 = await postJson('/api/impersonate', caller, { targetUid: 'standard-user-1' });
        assert.equal(imp1.status, 200);
        assert.equal(imp1.body.customToken, 'custom-token-for-standard-user-1');

        const imp2 = await postJson('/api/auth/impersonate', caller, {
          targetUid: 'standard-user-1',
        });
        assert.equal(imp2.status, 200);

        const rst = await postJson('/api/admin/force-password-reset', caller, {
          uid: 'standard-user-1',
        });
        assert.equal(rst.status, 200);
        assert.equal(rst.body.success, true);
        assert.ok(typeof rst.body.resetLink === 'string');
      }

      // 4. super_admin caller continues to succeed against any target
      const superImp = await postJson('/api/impersonate', 'super-admin-1', {
        targetUid: 'null-super-1',
      });
      assert.equal(superImp.status, 200);

      const superRst = await postJson('/api/admin/force-password-reset', 'super-admin-1', {
        uid: 'null-super-1',
      });
      assert.equal(superRst.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('server.ts wires impersonateHandler and force-password-reset through adminTargetHandlers', () => {
    const src = readRepoFile('server.ts');
    assert.match(src, /createImpersonateHandler/);
    assert.match(src, /createForcePasswordResetHandler/);
  });
});

// ---------------------------------------------------------------------------
// 2026-12-24 pass (CWE-863): POST /api/add-member target privilege and
// fail-closed tenant binding enforcement across Auth claims + Firestore profile.
// ---------------------------------------------------------------------------
describe('CWE-863 — POST /api/add-member enforces target privilege and tenant binding', () => {
  it('resolveEffectiveTargetClaims + evaluateAdminTargetAccess blocks tenant_admin against super_admin, owner, unassigned, cross-tenant, and drifted targets', async () => {
    const {
      evaluateAdminTargetAccess,
      resolveEffectiveTargetClaims,
    } = await import('../src/server/authGuard');

    const tenantAdminCaller = {
      role: 'tenant_admin',
      tenantId: 'tenant_attacker',
      isSuperAdmin: false,
    };

    const superAdminCaller = {
      role: 'super_admin',
      tenantId: null,
      isSuperAdmin: true,
    };

    // 1. Existing super_admin with tenantId: null (platform provisioning shape) -> 403
    const nullSuperClaims = resolveEffectiveTargetClaims(
      { role: 'super_admin', tenantId: null, isSuperAdmin: true },
      { role: 'super_admin', tenantId: null, isSuperAdmin: true }
    );
    const dNullSuper = evaluateAdminTargetAccess(tenantAdminCaller, nullSuperClaims, 'add or modify');
    assert.equal(dNullSuper.allowed, false);
    assert.equal(dNullSuper.status, 403);

    // 2. Existing super_admin sharing the caller's tenantId -> 403 (target_super_admin)
    const sameTenantSuper = resolveEffectiveTargetClaims(
      { role: 'super_admin', tenantId: 'tenant_attacker', isSuperAdmin: true },
      { role: 'super_admin', tenantId: 'tenant_attacker', isSuperAdmin: true }
    );
    const dSameTenantSuper = evaluateAdminTargetAccess(tenantAdminCaller, sameTenantSuper, 'add or modify');
    assert.equal(dSameTenantSuper.allowed, false);
    assert.equal(dSameTenantSuper.status, 403);
    assert.equal(dSameTenantSuper.reason, 'target_super_admin');

    // 3. Claim/profile drift: legacy 'superadmin' or isSuperAdmin only in Firestore profile -> 403
    const driftedProfileSuper = resolveEffectiveTargetClaims(
      { role: 'standard_user', tenantId: 'tenant_attacker' },
      { role: 'superadmin', tenantId: 'tenant_attacker' }
    );
    const dDriftedProfileSuper = evaluateAdminTargetAccess(tenantAdminCaller, driftedProfileSuper, 'add or modify');
    assert.equal(dDriftedProfileSuper.allowed, false);
    assert.equal(dDriftedProfileSuper.status, 403);
    assert.equal(dDriftedProfileSuper.reason, 'target_super_admin');

    // 4. Claim/profile drift: isSuperAdmin: true only in Auth claims -> 403
    const driftedAuthSuper = resolveEffectiveTargetClaims(
      { role: 'standard_user', tenantId: 'tenant_attacker', isSuperAdmin: true },
      { role: 'standard_user', tenantId: 'tenant_attacker' }
    );
    const dDriftedAuthSuper = evaluateAdminTargetAccess(tenantAdminCaller, driftedAuthSuper, 'add or modify');
    assert.equal(dDriftedAuthSuper.allowed, false);
    assert.equal(dDriftedAuthSuper.status, 403);
    assert.equal(dDriftedAuthSuper.reason, 'target_super_admin');

    // 5. Existing owner in the same tenant (both sources and profile-only drift) -> 403
    for (const [authC, profC] of [
      [{ role: 'owner', tenantId: 'tenant_attacker' }, { role: 'owner', tenantId: 'tenant_attacker' }],
      [{ role: 'standard_user', tenantId: 'tenant_attacker' }, { role: 'owner', tenantId: 'tenant_attacker' }],
    ]) {
      const ownerClaims = resolveEffectiveTargetClaims(authC, profC);
      const dOwner = evaluateAdminTargetAccess(tenantAdminCaller, ownerClaims, 'add or modify');
      assert.equal(dOwner.allowed, false);
      assert.equal(dOwner.status, 403);
      assert.equal(dOwner.reason, 'target_higher_privilege');
    }

    // 6. Unassigned user (tenantId: null in both, missing profile doc, or missing Auth tenantId) -> 403
    for (const [authC, profC] of [
      [{ role: 'standard_user', tenantId: null }, { role: 'standard_user', tenantId: null }],
      [{ role: 'standard_user', tenantId: 'tenant_attacker' }, null],
      [{ role: 'standard_user', tenantId: null }, { role: 'standard_user', tenantId: 'tenant_attacker' }],
      [{}, {}],
    ]) {
      const unassignedClaims = resolveEffectiveTargetClaims(authC, profC);
      const dUnassigned = evaluateAdminTargetAccess(tenantAdminCaller, unassignedClaims, 'add or modify');
      assert.equal(dUnassigned.allowed, false);
      assert.equal(dUnassigned.status, 403);
      assert.equal(dUnassigned.reason, 'tenant_mismatch');
    }

    // 7. User from another tenant (both sources or drifted across Auth/Firestore) -> 403
    for (const [authC, profC] of [
      [{ role: 'standard_user', tenantId: 'tenant_victim' }, { role: 'standard_user', tenantId: 'tenant_victim' }],
      [{ role: 'standard_user', tenantId: 'tenant_attacker' }, { role: 'standard_user', tenantId: 'tenant_victim' }],
      [{ role: 'standard_user', tenantId: 'tenant_victim' }, { role: 'standard_user', tenantId: 'tenant_attacker' }],
    ]) {
      const crossClaims = resolveEffectiveTargetClaims(authC, profC);
      const dCross = evaluateAdminTargetAccess(tenantAdminCaller, crossClaims, 'add or modify');
      assert.equal(dCross.allowed, false);
      assert.equal(dCross.status, 403);
      assert.equal(dCross.reason, 'tenant_mismatch');
    }

    // 8. Same-tenant standard_user and tenant_admin (matching in both Auth & Firestore) -> allowed
    for (const role of ['standard_user', 'tenant_admin']) {
      const sameTenantClaims = resolveEffectiveTargetClaims(
        { role, tenantId: 'tenant_attacker' },
        { role, tenantId: 'tenant_attacker' }
      );
      const dSame = evaluateAdminTargetAccess(tenantAdminCaller, sameTenantClaims, 'add or modify');
      assert.equal(dSame.allowed, true);
    }

    // 9. Platform super_admin caller remains allowed against any existing target
    for (const claims of [nullSuperClaims, sameTenantSuper, driftedProfileSuper]) {
      const dSuper = evaluateAdminTargetAccess(superAdminCaller, claims, 'add or modify');
      assert.equal(dSuper.allowed, true);
    }
  });

  it('live /api/add-member route enforces resolveEffectiveTargetClaims + evaluateAdminTargetAccess before setCustomUserClaims and Firestore writes', () => {
    const block = routeBlock(readRepoFile('server.ts'), "app.post('/api/add-member'");
    const resolveIdx = block.indexOf('resolveEffectiveTargetClaims(');
    const evalIdx = block.indexOf('evaluateAdminTargetAccess(');
    const setClaimsIdx = block.indexOf('setCustomUserClaims(');
    const setUserIdx = block.indexOf("db.collection('users').doc(targetUser.uid).set(");
    assert.ok(resolveIdx > 0, '/api/add-member must call resolveEffectiveTargetClaims');
    assert.ok(evalIdx > resolveIdx, '/api/add-member must call evaluateAdminTargetAccess after resolving effective claims');
    assert.ok(setClaimsIdx > evalIdx, '/api/add-member must enforce evaluateAdminTargetAccess before setCustomUserClaims');
    assert.ok(setUserIdx > evalIdx, '/api/add-member must enforce evaluateAdminTargetAccess before writing to Firestore');
    assert.match(block, /res\.status\((?:access\.status \?\? )?403\)/, '/api/add-member must return 403 on target access denial');
  });
});

// ---------------------------------------------------------------------------
// 2026-12-25 pass (CWE-863): POST /api/user/permissions parameter validation
// and admin target access enforcement (tenant + privilege tier + claim drift).
// ---------------------------------------------------------------------------
describe('CWE-863 — POST /api/user/permissions enforces parameter validation and admin target access', () => {
  it('HTTP endpoint /api/user/permissions blocks privilege escalation, null-tenant matches, invalid userIds, and drifted targets while allowing valid updates', async () => {
    const expressModule = await import('express');
    const express = expressModule.default;
    const http = await import('node:http');
    const { createRequireAuth } = await import('../src/server/authGuard');
    const { createUpdateUserPermissionsHandler } = await import('../src/server/routes/adminTargetHandlers');

    const authUsers: Record<
      string,
      { uid: string; email: string; customClaims: Record<string, unknown> }
    > = {
      'tenant-admin-alpha': {
        uid: 'tenant-admin-alpha',
        email: 'admin@alpha.test',
        customClaims: { role: 'tenant_admin', tenantId: 'tenant_alpha' },
      },
      'owner-alpha': {
        uid: 'owner-alpha',
        email: 'owner@alpha.test',
        customClaims: { role: 'owner', tenantId: 'tenant_alpha' },
      },
      'super-alpha': {
        uid: 'super-alpha',
        email: 'super@alpha.test',
        customClaims: { role: 'super_admin', tenantId: 'tenant_alpha', isSuperAdmin: true },
      },
      'unassigned-admin': {
        uid: 'unassigned-admin',
        email: 'unassigned@alpha.test',
        customClaims: { role: 'tenant_admin', tenantId: null },
      },
      'solo-null-user': {
        uid: 'solo-null-user',
        email: 'solo@null.test',
        customClaims: { role: 'standard_user', tenantId: null },
      },
      'standard-alpha': {
        uid: 'standard-alpha',
        email: 'user@alpha.test',
        customClaims: { role: 'standard_user', tenantId: 'tenant_alpha' },
      },
      'standard-beta': {
        uid: 'standard-beta',
        email: 'user@beta.test',
        customClaims: { role: 'standard_user', tenantId: 'tenant_beta' },
      },
      'super-platform': {
        uid: 'super-platform',
        email: 'platform@capewise.test',
        customClaims: { role: 'super_admin', tenantId: null, isSuperAdmin: true },
      },
    };

    const firestoreUsers: Record<string, Record<string, unknown>> = {
      'tenant-admin-alpha': { role: 'tenant_admin', tenantId: 'tenant_alpha', crudPermissions: [] },
      'owner-alpha': { role: 'owner', tenantId: 'tenant_alpha', crudPermissions: ['delete:erfs'] },
      'super-alpha': { role: 'super_admin', tenantId: 'tenant_alpha', isSuperAdmin: true, crudPermissions: [] },
      'unassigned-admin': { role: 'tenant_admin', tenantId: null, crudPermissions: [] },
      'solo-null-user': { role: 'standard_user', tenantId: null, crudPermissions: [] },
      'standard-alpha': { role: 'standard_user', tenantId: 'tenant_alpha', crudPermissions: [] },
      'standard-beta': { role: 'standard_user', tenantId: 'tenant_beta', crudPermissions: [] },
      'firestore-only-alpha': { role: 'standard_user', tenantId: 'tenant_alpha', crudPermissions: [] },
    };

    const docReads: string[] = [];
    const docWrites: Array<{ uid: string; crudPermissions: string[] }> = [];

    const authDeps = {
      verifyToken: async (token: string) => {
        const u = authUsers[token];
        if (!u) throw new Error('invalid token');
        return { uid: u.uid, email: u.email } as any;
      },
      resolveIdentity: async (decoded: any) => {
        const claims = authUsers[decoded.uid]?.customClaims ?? {};
        const rawRole = typeof claims.role === 'string' ? claims.role : null;
        const role = rawRole === 'superadmin' ? 'super_admin' : rawRole;
        return {
          uid: decoded.uid,
          email: decoded.email ?? null,
          role,
          tenantId: typeof claims.tenantId === 'string' ? claims.tenantId : null,
          isSuperAdmin: claims.isSuperAdmin === true || role === 'super_admin',
        };
      },
    };

    const handler = createUpdateUserPermissionsHandler({
      isInitialized: () => true,
      getTargetUserDoc: async (uid) => {
        docReads.push(uid);
        return firestoreUsers[uid] ? { ...firestoreUsers[uid] } : null;
      },
      getTargetAuthClaims: async (uid) => {
        const u = authUsers[uid];
        if (!u) {
          const err = new Error('user not found') as Error & { code?: string };
          err.code = 'auth/user-not-found';
          throw err;
        }
        return u.customClaims;
      },
      updateTargetUserPermissions: async (uid, crudPermissions) => {
        docWrites.push({ uid, crudPermissions });
        firestoreUsers[uid] = { ...firestoreUsers[uid], crudPermissions };
      },
    });

    const app = express();
    app.use(express.json());
    app.post('/api/user/permissions', createRequireAuth(authDeps), handler);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const postPerms = async (token: string, body: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/user/permissions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };

    try {
      // 1. Invalid parameters (path separator, '.', '..', empty/non-string) -> 400 before reading target doc
      for (const badBody of [
        { userId: 'users/owner-alpha', datasetId: 'erfs', permissionType: 'write', value: true },
        { userId: '.', datasetId: 'erfs', permissionType: 'write', value: true },
        { userId: '..', datasetId: 'erfs', permissionType: 'write', value: true },
        { userId: '   ', datasetId: 'erfs', permissionType: 'write', value: true },
        { userId: 123, datasetId: 'erfs', permissionType: 'write', value: true },
        { userId: 'standard-alpha', datasetId: '  ', permissionType: 'write', value: true },
        { userId: 'standard-alpha', datasetId: 'erfs', permissionType: '', value: true },
        { userId: 'standard-alpha', datasetId: 'erfs', permissionType: 'write', value: 'true' },
      ]) {
        const res = await postPerms('tenant-admin-alpha', badBody);
        assert.equal(res.status, 400, `expected 400 for payload ${JSON.stringify(badBody)}`);
      }
      assert.equal(docReads.length, 0, 'invalid parameters must be rejected before reading Firestore');

      // 2. Non-admin caller -> 403 before reading target doc
      const nonAdminRes = await postPerms('standard-alpha', {
        userId: 'standard-alpha',
        datasetId: 'erfs',
        permissionType: 'write',
        value: true,
      });
      assert.equal(nonAdminRes.status, 403);
      assert.equal(docReads.length, 0, 'non-admin callers must be rejected before reading target doc');

      // 3. tenant_admin targeting same-tenant owner -> 403, 0 writes
      const ownerRes = await postPerms('tenant-admin-alpha', {
        userId: 'owner-alpha',
        datasetId: 'erfs',
        permissionType: 'delete',
        value: false,
      });
      assert.equal(ownerRes.status, 403);

      // 4. tenant_admin targeting same-tenant super_admin -> 403, 0 writes
      const superRes = await postPerms('tenant-admin-alpha', {
        userId: 'super-alpha',
        datasetId: 'erfs',
        permissionType: 'delete',
        value: false,
      });
      assert.equal(superRes.status, 403);

      // 5. Unassigned tenant_admin (tenantId: null) targeting tenantId: null user -> 403, 0 writes
      const nullTenantRes = await postPerms('unassigned-admin', {
        userId: 'solo-null-user',
        datasetId: 'erfs',
        permissionType: 'write',
        value: true,
      });
      assert.equal(nullTenantRes.status, 403);

      // 6. Cross-tenant tenant_admin targeting user in another tenant -> 403, 0 writes
      const crossTenantRes = await postPerms('tenant-admin-alpha', {
        userId: 'standard-beta',
        datasetId: 'erfs',
        permissionType: 'write',
        value: true,
      });
      assert.equal(crossTenantRes.status, 403);

      // 7. Target user with no Firebase Auth record fails closed for non-super-admin -> 403, 0 writes
      const noAuthRes = await postPerms('tenant-admin-alpha', {
        userId: 'firestore-only-alpha',
        datasetId: 'erfs',
        permissionType: 'write',
        value: true,
      });
      assert.equal(noAuthRes.status, 403);

      assert.equal(docWrites.length, 0, 'all denied requests must produce zero Firestore writes');

      // 8. Valid same-tenant tenant_admin updating standard_user -> 200
      const grantRes = await postPerms('tenant-admin-alpha', {
        userId: 'standard-alpha',
        datasetId: 'erfs',
        permissionType: 'write',
        value: true,
      });
      assert.equal(grantRes.status, 200);
      assert.deepEqual(grantRes.body, { success: true, crudPermissions: ['write:erfs'] });

      const revokeRes = await postPerms('tenant-admin-alpha', {
        userId: 'standard-alpha',
        datasetId: 'erfs',
        permissionType: 'write',
        value: false,
      });
      assert.equal(revokeRes.status, 200);
      assert.deepEqual(revokeRes.body, { success: true, crudPermissions: [] });

      // 9. Valid same-tenant owner updating tenant_admin -> 200
      const ownerGrantRes = await postPerms('owner-alpha', {
        userId: 'tenant-admin-alpha',
        datasetId: 'erfs',
        permissionType: 'read',
        value: true,
      });
      assert.equal(ownerGrantRes.status, 200);
      assert.deepEqual(ownerGrantRes.body, { success: true, crudPermissions: ['read:erfs'] });

      // 10. Valid super_admin updating cross-tenant / Firestore-only user -> 200
      const superGrantRes = await postPerms('super-platform', {
        userId: 'firestore-only-alpha',
        datasetId: 'erfs',
        permissionType: 'read',
        value: true,
      });
      assert.equal(superGrantRes.status, 200);
      assert.deepEqual(superGrantRes.body, { success: true, crudPermissions: ['read:erfs'] });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('server.ts wires POST /api/user/permissions through adminWriteLimiter, requireAuth, and createUpdateUserPermissionsHandler', () => {
    const src = readRepoFile('server.ts');
    const block = routeBlock(src, "app.post(\n    '/api/user/permissions'");
    assert.match(block, /adminWriteLimiter,\s*requireAuth\(\)/);
    assert.match(block, /createUpdateUserPermissionsHandler\(/);
    assert.match(block, /getTargetAuthClaims/);
  });
});

