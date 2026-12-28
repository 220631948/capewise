/**
 * ============================================================
 * FILE: src/server/routes/adminTargetHandlers.test.ts
 * PURPOSE:
 *   HTTP-level and static contract tests for POST /api/admin/users/:uid/erase
 *   (createAdminUserEraseHandler) and the aligned privacy/profile/SoftDeleteManager
 *   erasure workflow.
 *
 * RESPONSIBILITIES:
 *   - Verify non-super-admin callers receive HTTP 403 with zero purge/audit side effects
 *   - Verify missing/blank ticketId or justification returns HTTP 400 with zero side effects
 *   - Verify super_admin callers with valid inputs execute Auth, Firestore, and Azure Blob
 *     erasure and record an immutable platform AuditLogService entry
 *   - Verify server.ts mounts POST /api/admin/users/:uid/erase with adminRequireRole(['super_admin'])
 *   - Verify PrivacyPage.tsx, ProfilePage.tsx, and SoftDeleteManager.tsx match the contract
 *
 * ARCHITECTURE ROLE:
 *   Automated security and compliance regression suite for admin erasure.
 *
 * KEY ELEMENTS:
 *   - Express test harness with createRequireRole(['super_admin']) + createAdminUserEraseHandler
 *   - Real AuditLogService + InMemoryAuditLogStore assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http
 *   - express
 *   - ./adminTargetHandlers.ts
 *   - ../authGuard.ts
 *   - ../../services/audit/AuditLogService.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireRole } from '../authGuard.ts';
import { createAdminUserEraseHandler } from './adminTargetHandlers.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
} from '../../services/audit/AuditLogService.ts';

async function postJson(
  baseUrl: string,
  routePath: string,
  body: Record<string, unknown>,
  token?: string
): Promise<{ status: number; json: Record<string, any> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, json };
}

describe('POST /api/admin/users/:uid/erase (createAdminUserEraseHandler)', () => {
  it('enforces super_admin RBAC, validates ticketId & justification, purges stores, and writes an immutable audit log', async () => {
    const users: Record<string, { uid: string; email: string; role: string; isSuperAdmin: boolean; tenantId: string | null }> = {
      'standard-user-1': {
        uid: 'standard-user-1',
        email: 'user@example.test',
        role: 'standard_user',
        isSuperAdmin: false,
        tenantId: 'tenant_a',
      },
      'tenant-admin-1': {
        uid: 'tenant-admin-1',
        email: 'admin@example.test',
        role: 'tenant_admin',
        isSuperAdmin: false,
        tenantId: 'tenant_a',
      },
      'owner-1': {
        uid: 'owner-1',
        email: 'owner@example.test',
        role: 'owner',
        isSuperAdmin: false,
        tenantId: 'tenant_a',
      },
      'super-admin-1': {
        uid: 'super-admin-1',
        email: 'super@capewise.test',
        role: 'super_admin',
        isSuperAdmin: true,
        tenantId: null,
      },
    };

    const auditStore = new InMemoryAuditLogStore();
    const auditService = new AuditLogService(auditStore, 'unit-test-audit-salt-0001');

    const calls = {
      authDeleted: [] as string[],
      firestorePurged: [] as string[],
      azurePurged: [] as string[],
    };

    const authDeps = {
      verifyToken: async (token: string) => {
        const u = users[token];
        if (!u) throw new Error('invalid token');
        return { uid: u.uid, email: u.email } as any;
      },
      resolveIdentity: async (decoded: any) => {
        const u = users[decoded.uid];
        return {
          uid: u.uid,
          email: u.email,
          role: u.role,
          tenantId: u.tenantId,
          isSuperAdmin: u.isSuperAdmin,
        };
      },
    };

    const eraseHandler = createAdminUserEraseHandler({
      isInitialized: () => true,
      deleteAuthUser: async (uid) => {
        calls.authDeleted.push(uid);
        return { deleted: true, alreadyMissing: false };
      },
      purgeFirestoreUserData: async (uid) => {
        calls.firestorePurged.push(uid);
        return {
          deletedCount: 4,
          collections: { users: 1, user_profiles: 1, userPreferences: 1, bookmarks: 1 },
        };
      },
      purgeAzureUserBlobs: async (uid) => {
        calls.azurePurged.push(uid);
        return { configured: true, deletedCount: 2 };
      },
      logAuditEvent: async (input) => {
        return auditService.logEvent(
          {
            tenantId: 'platform',
            action: 'user.erase',
            outcome: 'success',
            actor: {
              uid: input.actorUid,
              email: input.actorEmail,
              role: input.actorRole,
              rawIp: input.rawIp,
              userAgent: input.userAgent,
            },
            resourceType: 'user',
            resourceId: input.targetUid,
            metadata: {
              ticketId: input.ticketId,
              justification: input.justification,
              ...input.summary,
            },
          },
          { strict: true }
        );
      },
    });

    const app = express();
    app.use(express.json());
    const testAdminWriteLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 100,
      standardHeaders: true,
      legacyHeaders: false,
    });
    app.post(
      '/api/admin/users/:uid/erase',
      testAdminWriteLimiter,
      createRequireRole(['super_admin'], authDeps),
      eraseHandler
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 1. Unauthenticated caller -> 401
      const unauth = await postJson(baseUrl, '/api/admin/users/target-uid-1/erase', {
        ticketId: 'TKT-100',
        justification: 'POPIA deletion request verified',
      });
      assert.equal(unauth.status, 401);

      // 2. Non-super-admin callers -> 403
      for (const nonSuperToken of ['standard-user-1', 'tenant-admin-1', 'owner-1']) {
        const res = await postJson(
          baseUrl,
          '/api/admin/users/target-uid-1/erase',
          {
            ticketId: 'TKT-100',
            justification: 'POPIA deletion request verified',
          },
          nonSuperToken
        );
        assert.equal(res.status, 403, `Expected 403 for ${nonSuperToken}`);
      }

      // 3. Missing or blank ticketId -> 400
      for (const badTicketId of [undefined, '', '   ']) {
        const res = await postJson(
          baseUrl,
          '/api/admin/users/target-uid-1/erase',
          {
            ticketId: badTicketId,
            justification: 'POPIA deletion request verified',
          },
          'super-admin-1'
        );
        assert.equal(res.status, 400);
        assert.match(String(res.json.error), /ticketId/i);
      }

      // 4. Missing or blank justification -> 400
      for (const badJustification of [undefined, '', '   ']) {
        const res = await postJson(
          baseUrl,
          '/api/admin/users/target-uid-1/erase',
          {
            ticketId: 'TKT-101',
            justification: badJustification,
          },
          'super-admin-1'
        );
        assert.equal(res.status, 400);
        assert.match(String(res.json.error), /justification/i);
      }

      // 5. Self-erasure blocked -> 400
      const selfErase = await postJson(
        baseUrl,
        '/api/admin/users/super-admin-1/erase',
        {
          ticketId: 'TKT-102',
          justification: 'Accidental self erase',
        },
        'super-admin-1'
      );
      assert.equal(selfErase.status, 400);

      // No side effects occurred from any rejected request
      assert.equal(calls.authDeleted.length, 0);
      assert.equal(calls.firestorePurged.length, 0);
      assert.equal(calls.azurePurged.length, 0);
      assert.equal((await auditStore.queryEntries({})).length, 0);

      // 6. Valid super_admin erasure -> 200 + all purges + immutable audit log
      const ok = await postJson(
        baseUrl,
        '/api/admin/users/target-uid-1/erase',
        {
          ticketId: 'TKT-2026-0042',
          justification: 'Verified POPIA s24 deletion ticket from account owner',
        },
        'super-admin-1'
      );
      assert.equal(ok.status, 200);
      assert.equal(ok.json.success, true);
      assert.equal(ok.json.uid, 'target-uid-1');
      assert.equal(ok.json.ticketId, 'TKT-2026-0042');
      assert.ok(typeof ok.json.auditLogId === 'string' && ok.json.auditLogId.length > 0);
      assert.equal(ok.json.summary.authDeleted, true);
      assert.equal(ok.json.summary.firestoreDeletedCount, 4);
      assert.equal(ok.json.summary.azureBlobsDeletedCount, 2);

      assert.deepEqual(calls.authDeleted, ['target-uid-1']);
      assert.deepEqual(calls.firestorePurged, ['target-uid-1']);
      assert.deepEqual(calls.azurePurged, ['target-uid-1']);

      const storedEntries = await auditStore.queryEntries({});
      assert.equal(storedEntries.length, 1);
      const entry = storedEntries[0];
      assert.equal(entry.id, ok.json.auditLogId);
      assert.equal(entry.scope, 'platform');
      assert.equal(entry.action, 'user.erase');
      assert.equal(entry.resourceType, 'user');
      assert.equal(entry.resourceId, 'target-uid-1');
      assert.equal(entry.actor.uid, 'super-admin-1');
      assert.equal(entry.metadata?.ticketId, 'TKT-2026-0042');
      assert.equal(entry.metadata?.justification, 'Verified POPIA s24 deletion ticket from account owner');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('mounts POST /api/admin/users/:uid/erase in server.ts with rate limiter and super_admin role guard', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const routePattern =
      /app\.post\(\s*['"]\/api\/admin\/users\/:uid\/erase['"]\s*,\s*adminWriteLimiter\s*,\s*adminRequireRole\(\[\s*['"]super_admin['"]\s*\]\)/;
    assert.match(
      serverSource,
      routePattern,
      'server.ts must mount POST /api/admin/users/:uid/erase with adminWriteLimiter before adminRequireRole(["super_admin"])'
    );
  });

  it('aligns PrivacyPage.tsx, ProfilePage.tsx, and SoftDeleteManager.tsx with the ticket-based deletion workflow', () => {
    const privacySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/PrivacyPage.tsx'),
      'utf8'
    );
    assert.ok(
      !privacySrc.includes('You can delete your account at any time from your profile settings.'),
      'PrivacyPage.tsx must not claim instant self-serve account deletion'
    );
    assert.match(privacySrc, /reference ID/i);
    assert.match(privacySrc, /5 business days/i);

    const profileSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ProfilePage.tsx'),
      'utf8'
    );
    assert.match(profileSrc, /tracked.*deletion request/i);
    assert.match(profileSrc, /reference ID/i);
    assert.match(profileSrc, /not deleted immediately/i);

    const softDeleteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/SoftDeleteManager.tsx'),
      'utf8'
    );
    assert.ok(
      softDeleteSrc.includes('/api/admin/users/${encodeURIComponent(entity.id)}/erase'),
      'SoftDeleteManager.tsx must call POST /api/admin/users/:uid/erase'
    );
    assert.ok(
      softDeleteSrc.includes('<ConfirmDialog'),
      'SoftDeleteManager.tsx must require explicit ConfirmDialog confirmation before erasure'
    );
    assert.ok(
      !softDeleteSrc.includes('administrative CLIs with multi-factor auth'),
      'SoftDeleteManager.tsx must not retain the dead-end CLI toast'
    );
  });
});
