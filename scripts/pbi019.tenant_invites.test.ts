/**
 * ============================================================
 * FILE: scripts/pbi019.tenant_invites.test.ts
 * PURPOSE:
 *   Comprehensive test suite for PBI-019 / FEAT-ADM-002 / SEC-002
 *   (Multi-Seat Tenant Organization Invitations & Atomic Redemption).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TenantInviteService,
  InMemoryTenantInviteStore,
  FirestoreTenantInviteStore,
  TenantInviteError,
  type TenantInviteRecord,
} from '../src/services/tenancy/TenantInviteService.ts';
import {
  maskEmailHint,
  isPersonalTenantIdForUser,
  isEligiblePersonalWorkspaceUpgrade,
  buildInvitePreviewResponse,
} from '../src/services/tenancy/inviteClaimHelpers.ts';

test('TenantInviteService - createInvite generates secure CSPRNG code with role ceiling and tenant confinement', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);

  // 1. tenant_admin of tenant-alpha mints standard_user invite
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };
  const invite = await service.createInvite(alphaAdmin, {
    role: 'standard_user',
    tenantName: 'Alpha Org',
    maxUses: 5,
    expiresInHours: 72,
    targetEmail: 'newhire@alpha.com',
  });

  assert.ok(invite.code.startsWith('INV-'));
  assert.strictEqual(invite.tenantId, 'tenant-alpha');
  assert.strictEqual(invite.tenantName, 'Alpha Org');
  assert.strictEqual(invite.role, 'standard_user');
  assert.strictEqual(invite.active, true);
  assert.strictEqual(invite.usedCount, 0);
  assert.strictEqual(invite.maxUses, 5);
  assert.deepStrictEqual(invite.claimedBy, []);
  assert.strictEqual(invite.createdByUid, 'adm-1');
  assert.strictEqual(invite.targetEmail, 'newhire@alpha.com');
  assert.ok(new Date(invite.expiresAt).getTime() > Date.now());

  // 2. Reject tenant_admin attempting to mint super_admin invite
  await assert.rejects(
    async () => {
      await service.createInvite(alphaAdmin, {
        role: 'super_admin' as any,
      });
    },
    (err: any) => {
      assert.strictEqual(err instanceof TenantInviteError, true);
      assert.strictEqual(err.code, 'ROLE_ESCALATION_FORBIDDEN');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );

  // 3. Reject tenant_admin attempting to mint invite for another tenant
  await assert.rejects(
    async () => {
      await service.createInvite(alphaAdmin, {
        tenantId: 'tenant-beta',
        role: 'standard_user',
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_MISMATCH');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );

  // 4. Reject invalid parameters
  await assert.rejects(
    async () => {
      await service.createInvite(alphaAdmin, { maxUses: 0 });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVALID_INVITE_PARAMS');
      return true;
    }
  );
});

test('TenantInviteService - redeemInvite enforces email lock, expiry, and anti-rebinding', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  // Create invite with targetEmail lock
  const lockedInvite = await service.createInvite(alphaAdmin, {
    role: 'standard_user',
    targetEmail: 'alice@alpha.com',
    maxUses: 2,
    expiresInHours: 24,
  });

  // 1. Unknown code fails with 404 INVITE_NOT_FOUND
  await assert.rejects(
    async () => {
      await service.redeemInvite('INV-NON-EXISTENT', { uid: 'user-1' });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVITE_NOT_FOUND');
      assert.strictEqual(err.statusCode, 404);
      return true;
    }
  );

  // 2. Unverified email fails with 403 INVITE_EMAIL_UNVERIFIED (both false and undefined)
  for (const emailVerified of [false, undefined] as const) {
    await assert.rejects(
      async () => {
        await service.redeemInvite(lockedInvite.code, {
          uid: 'user-alice',
          email: 'alice@alpha.com',
          emailVerified,
        });
      },
      (err: any) => {
        assert.strictEqual(err.code, 'INVITE_EMAIL_UNVERIFIED');
        assert.strictEqual(err.statusCode, 403);
        assert.ok(
          !err.message.includes('alice@alpha.com'),
          'INVITE_EMAIL_UNVERIFIED message must not expose raw targetEmail'
        );
        return true;
      }
    );
  }

  // 3. Email mismatch with verified email fails with 403 INVITE_EMAIL_MISMATCH and never leaks raw targetEmail
  await assert.rejects(
    async () => {
      await service.redeemInvite(lockedInvite.code, {
        uid: 'user-bob',
        email: 'bob@other.com',
        emailVerified: true,
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVITE_EMAIL_MISMATCH');
      assert.strictEqual(err.statusCode, 403);
      assert.ok(
        !err.message.includes('alice@alpha.com'),
        'INVITE_EMAIL_MISMATCH message must not contain raw targetEmail'
      );
      return true;
    }
  );

  // 4. Cross-tenant rebinding fails with 409 CROSS_TENANT_REBIND_FORBIDDEN
  await assert.rejects(
    async () => {
      await service.redeemInvite(lockedInvite.code, {
        uid: 'user-alice',
        email: 'alice@alpha.com',
        emailVerified: true,
        existingTenantId: 'tenant-gamma',
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'CROSS_TENANT_REBIND_FORBIDDEN');
      assert.strictEqual(err.statusCode, 409);
      return true;
    }
  );

  // 5. Successful redemption with verified email (case-insensitive)
  const result = await service.redeemInvite(lockedInvite.code, {
    uid: 'user-alice',
    email: 'ALICE@alpha.com', // Case-insensitive match
    emailVerified: true,
  });
  assert.strictEqual(result.alreadyClaimed, false);
  assert.strictEqual(result.invite.usedCount, 1);
  assert.ok(result.invite.claimedBy.includes('user-alice'));

  // 6. Idempotent repeat redemption by same user succeeds when verified
  const repeat = await service.redeemInvite(lockedInvite.code, {
    uid: 'user-alice',
    email: 'alice@alpha.com',
    emailVerified: true,
  });
  assert.strictEqual(repeat.alreadyClaimed, true);
  assert.strictEqual(repeat.invite.usedCount, 1); // Not incremented again

  // 7. Idempotent repeat redemption is still rejected if emailVerified is false
  await assert.rejects(
    async () => {
      await service.redeemInvite(lockedInvite.code, {
        uid: 'user-alice',
        email: 'alice@alpha.com',
        emailVerified: false,
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVITE_EMAIL_UNVERIFIED');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
});

test('FirestoreTenantInviteStore - enforces emailVerified on email-locked invites, redacts targetEmail, and allows open invites', async () => {
  const docs = new Map<string, TenantInviteRecord>();
  const mockDb = {
    collection: (name: string) => {
      assert.strictEqual(name, 'tenant_invites');
      return {
        doc: (id: string) => ({
          id,
          get: async () => ({
            exists: docs.has(id),
            data: () => docs.get(id),
          }),
          create: async (data: TenantInviteRecord) => {
            docs.set(id, { ...data, claimedBy: [...data.claimedBy] });
          },
        }),
      };
    },
    runTransaction: async (fn: (tx: any) => Promise<any>) => {
      const tx = {
        get: async (docRef: { id: string }) => ({
          exists: docs.has(docRef.id),
          data: () => {
            const d = docs.get(docRef.id);
            return d ? { ...d, claimedBy: [...d.claimedBy] } : undefined;
          },
        }),
        update: (docRef: { id: string }, patch: Partial<TenantInviteRecord>) => {
          const existing = docs.get(docRef.id);
          if (existing) {
            docs.set(docRef.id, { ...existing, ...patch });
          }
        },
      };
      return fn(tx);
    },
  };

  const store = new FirestoreTenantInviteStore(mockDb);
  const service = new TenantInviteService(store);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  const locked = await service.createInvite(alphaAdmin, {
    role: 'tenant_admin',
    targetEmail: 'invitee@example.test',
    maxUses: 1,
  });

  // 1. Unverified matching email -> 403 INVITE_EMAIL_UNVERIFIED
  for (const emailVerified of [false, undefined] as const) {
    await assert.rejects(
      async () => {
        await service.redeemInvite(locked.code, {
          uid: 'user-invitee',
          email: 'invitee@example.test',
          emailVerified,
        });
      },
      (err: any) => {
        assert.strictEqual(err.code, 'INVITE_EMAIL_UNVERIFIED');
        assert.strictEqual(err.statusCode, 403);
        assert.ok(!err.message.includes('invitee@example.test'));
        return true;
      }
    );
  }

  // 2. Mismatched verified email -> 403 INVITE_EMAIL_MISMATCH without raw targetEmail
  await assert.rejects(
    async () => {
      await service.redeemInvite(locked.code, {
        uid: 'user-other',
        email: 'other@example.test',
        emailVerified: true,
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVITE_EMAIL_MISMATCH');
      assert.strictEqual(err.statusCode, 403);
      assert.ok(!err.message.includes('invitee@example.test'));
      return true;
    }
  );

  // 3. Verified matching email succeeds
  const redeemed = await service.redeemInvite(locked.code, {
    uid: 'user-invitee',
    email: 'INVITEE@example.test',
    emailVerified: true,
  });
  assert.strictEqual(redeemed.alreadyClaimed, false);
  assert.strictEqual(redeemed.invite.role, 'tenant_admin');

  // 4. Open (non-email-locked) invite still succeeds when emailVerified is false or undefined
  const openInvite = await service.createInvite(alphaAdmin, {
    role: 'standard_user',
    maxUses: 2,
  });
  const openRedeem1 = await service.redeemInvite(openInvite.code, {
    uid: 'user-open-1',
    email: 'unverified@example.test',
    emailVerified: false,
  });
  assert.strictEqual(openRedeem1.alreadyClaimed, false);
  const openRedeem2 = await service.redeemInvite(openInvite.code, {
    uid: 'user-open-2',
  });
  assert.strictEqual(openRedeem2.alreadyClaimed, false);
});

test('TenantInviteService - atomic concurrency guarantees exact seat quota under race conditions', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  // Single-use invite (maxUses: 1)
  const singleUseInvite = await service.createInvite(alphaAdmin, {
    maxUses: 1,
    expiresInHours: 24,
  });

  // Concurrent redemptions by 3 different users
  const results = await Promise.allSettled([
    service.redeemInvite(singleUseInvite.code, { uid: 'user-1' }),
    service.redeemInvite(singleUseInvite.code, { uid: 'user-2' }),
    service.redeemInvite(singleUseInvite.code, { uid: 'user-3' }),
  ]);

  const fulfilled = results.filter(r => r.status === 'fulfilled');
  const rejected = results.filter(r => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1, 'Exactly one concurrent redemption must succeed for maxUses: 1');
  assert.strictEqual(rejected.length, 2, 'Two redemptions must be rejected due to exhaustion');

  for (const rej of rejected) {
    const err = (rej as PromiseRejectedResult).reason;
    assert.strictEqual(err.code, 'INVITE_EXHAUSTED');
    assert.strictEqual(err.statusCode, 409);
  }

  // Verify final store state
  const updatedInvite = await store.getInvite(singleUseInvite.code);
  assert.ok(updatedInvite);
  assert.strictEqual(updatedInvite.usedCount, 1);
  assert.strictEqual(updatedInvite.claimedBy.length, 1);
});

test('TenantInviteService - list and revoke invites with strict tenant isolation', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };
  const betaAdmin = { uid: 'adm-2', role: 'tenant_admin', tenantId: 'tenant-beta' };
  const superAdmin = { uid: 'sup-1', role: 'super_admin' };

  const invA = await service.createInvite(alphaAdmin, { tenantName: 'Alpha' });
  const invB = await service.createInvite(betaAdmin, { tenantName: 'Beta' });

  // alphaAdmin only sees invA
  const alphaList = await service.listInvites(alphaAdmin);
  assert.strictEqual(alphaList.length, 1);
  assert.strictEqual(alphaList[0].code, invA.code);

  // alphaAdmin cannot revoke invB
  await assert.rejects(
    async () => {
      await service.revokeInvite(alphaAdmin, invB.code);
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_MISMATCH');
      return true;
    }
  );

  // alphaAdmin revokes invA
  const revoked = await service.revokeInvite(alphaAdmin, invA.code);
  assert.strictEqual(revoked.active, false);
  assert.ok(revoked.revokedAt);
  assert.strictEqual(revoked.revokedByUid, 'adm-1');

  // Attempting to redeem revoked invite fails with 410 INVITE_EXPIRED_OR_REVOKED
  await assert.rejects(
    async () => {
      await service.redeemInvite(invA.code, { uid: 'user-new' });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVITE_EXPIRED_OR_REVOKED');
      return true;
    }
  );

  // superAdmin can list all and revoke beta invite
  const allList = await service.listInvites(superAdmin);
  assert.strictEqual(allList.length, 2);
  const revokedB = await service.revokeInvite(superAdmin, invB.code);
  assert.strictEqual(revokedB.active, false);

  // tenant_admin without a bound tenantId is strictly rejected across create/list/revoke
  const unboundAdmin = { uid: 'adm-unbound', role: 'tenant_admin', tenantId: undefined };
  await assert.rejects(
    async () => {
      await service.createInvite(unboundAdmin, { role: 'standard_user' });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_REQUIRED');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
  await assert.rejects(
    async () => {
      await service.listInvites(unboundAdmin);
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_REQUIRED');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
  await assert.rejects(
    async () => {
      await service.revokeInvite(unboundAdmin, invA.code);
    },
    (err: any) => {
      assert.strictEqual(err.code, 'TENANT_REQUIRED');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );

  // Reject arbitrary non-canonical role injection (QDR-012)
  await assert.rejects(
    async () => {
      await service.createInvite(alphaAdmin, { role: 'root_god_mode' as any });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'INVALID_ROLE');
      assert.strictEqual(err.statusCode, 400);
      return true;
    }
  );

  // Verify 48-bit (12-char hex) CSPRNG code format INV-XXXXXXXXXXXX
  assert.strictEqual(/^INV-[0-9A-F]{12}$/.test(invA.code), true, `Expected INV-<12 hex chars>, got ${invA.code}`);
});

test('server.ts - no hardcoded COCT-MEM-998 or PRO-CAPE-101 fallback invite creation', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  // The server must NOT contain fallback auto-seeding for COCT-MEM-998 or PRO-CAPE-101
  assert.ok(
    !serverContent.includes('COCT-MEM-998'),
    'server.ts must not contain hardcoded demo invite COCT-MEM-998'
  );
  assert.ok(
    !serverContent.includes('PRO-CAPE-101'),
    'server.ts must not contain hardcoded demo invite PRO-CAPE-101'
  );
});

test('server.ts & functions/src/invite.ts - registers POST/GET/DELETE /api/admin/invites, canonicalizes /api/add-member, and unifies Callable provisioning', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  // Check admin invite routes
  assert.ok(
    serverContent.includes("app.post('/api/admin/invites'"),
    'POST /api/admin/invites must be registered in server.ts'
  );
  assert.ok(
    serverContent.includes("app.get('/api/admin/invites'"),
    'GET /api/admin/invites must be registered in server.ts'
  );
  assert.ok(
    serverContent.includes("app.delete('/api/admin/invites/:code'"),
    'DELETE /api/admin/invites/:code must be registered in server.ts'
  );

  // Check /api/add-member canonical roles (no 'owner' or 'superadmin' aliases)
  const addMemberMatch = serverContent.match(/app\.post\(\s*['"]\/api\/add-member['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/);
  assert.ok(addMemberMatch, '/api/add-member handler must exist in server.ts');
  const addMemberBlock = addMemberMatch[0];
  assert.ok(
    !addMemberBlock.includes("'owner'") && !addMemberBlock.includes("'superadmin'"),
    '/api/add-member must not permit legacy owner/superadmin strings in ASSIGNABLE_ROLES'
  );

  // Check functions/src/invite.ts provisions tenants, users, user_profiles, and layer_preferences inside transaction
  const fnInvitePath = path.resolve(process.cwd(), 'functions/src/invite.ts');
  const fnInviteContent = fs.readFileSync(fnInvitePath, 'utf8');
  assert.ok(
    fnInviteContent.includes("db.collection('users').doc(callerUid)") &&
    fnInviteContent.includes("db.collection('user_profiles').doc(callerUid)") &&
    fnInviteContent.includes("db.collection('layer_preferences').doc(callerUid)"),
    'functions/src/invite.ts must synchronize users, user_profiles, and layer_preferences atomically'
  );
  assert.ok(
    fnInviteContent.includes('CROSS_TENANT_REBIND_FORBIDDEN'),
    'functions/src/invite.ts must enforce CROSS_TENANT_REBIND_FORBIDDEN across both users and user_profiles'
  );
});

test('TenantInviteManager.tsx - UI panel exists and renders accessible invite workflow', () => {
  const compPath = path.resolve(process.cwd(), 'src/components/admin/TenantInviteManager.tsx');
  assert.ok(fs.existsSync(compPath), 'TenantInviteManager.tsx must exist');
  const content = fs.readFileSync(compPath, 'utf8');

  assert.ok(content.includes('data-testid="create-invite-form"'), 'Must have create-invite-form testid');
  assert.ok(content.includes('data-testid="invite-list-table"'), 'Must have invite-list-table testid');
  assert.ok(content.includes('/api/admin/invites'), 'Must call /api/admin/invites endpoint');
});

test('server.ts - GET /api/admin/invites admits tenant_admin for tenant-scoped invite list access', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  const getRouteBlock = serverContent.match(/app\.get\(['"]\/api\/admin\/invites['"][^;]*/);
  assert.ok(getRouteBlock, 'GET /api/admin/invites must be registered in server.ts');
  assert.ok(
    /adminRequireRole\(\['tenant_admin', 'super_admin'\]\)/.test(getRouteBlock[0]),
    'GET /api/admin/invites must allow tenant_admin (own tenant) and super_admin (all tenants)'
  );
});

test('TenantInviteManager.tsx - attaches the Firebase ID token as a Bearer header on /api/admin/invites calls', () => {
  const compPath = path.resolve(process.cwd(), 'src/components/admin/TenantInviteManager.tsx');
  const content = fs.readFileSync(compPath, 'utf8');

  assert.ok(/await auth\.currentUser\?\.getIdToken\(\)/.test(content),
    'Must obtain the Firebase ID token before calling the admin invites API');
  assert.ok(
    /Authorization:\s*[`'"\]]?\s*Bearer\s*\$\{token\}/.test(content),
    'Each /api/admin/invites call must forward Authorization: Bearer <idToken>'
  );
  assert.ok(content.includes("'/api/admin/invites'"), 'Must call /api/admin/invites endpoint');
});

test('inviteClaimHelpers - maskEmailHint, personal workspace eligibility, and sanitized preview responses', () => {
  // Email masking never exposes full local part
  assert.strictEqual(maskEmailHint('alice.smith@acme.co.za'), 'a***h@acme.co.za');
  assert.strictEqual(maskEmailHint('ab@acme.co.za'), 'a***@acme.co.za');
  assert.strictEqual(maskEmailHint('a@acme.co.za'), 'a***@acme.co.za');
  assert.strictEqual(maskEmailHint(null), null);
  assert.strictEqual(maskEmailHint('not-an-email'), null);

  // Personal tenant ID matching requires exact uid match
  assert.strictEqual(isPersonalTenantIdForUser('personal_uid-1', 'uid-1'), true);
  assert.strictEqual(isPersonalTenantIdForUser('tenant_personal_uid-1', 'uid-1'), true);
  assert.strictEqual(isPersonalTenantIdForUser('personal_uid-2', 'uid-1'), false);
  assert.strictEqual(isPersonalTenantIdForUser('tenant-org-1', 'uid-1'), false);

  // Server-side personal workspace upgrade eligibility requires Firestore personal doc
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'personal_uid-1', {
      workspaceType: 'personal',
      ownerId: 'uid-1',
      maxUsers: 1,
      currentUsers: 1,
    }),
    true
  );
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'tenant_personal_uid-1', {
      workspaceType: 'personal',
      ownerUid: 'uid-1',
      ownerId: 'uid-1',
    }),
    true
  );
  // Rejects org workspaces, mismatched owners, multi-seat tenants, and missing docs
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'org-tenant-1', {
      workspaceType: 'organization',
      ownerId: 'uid-1',
    }),
    false
  );
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'personal_uid-1', {
      workspaceType: 'organization',
      ownerId: 'uid-1',
    }),
    false
  );
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'personal_uid-1', {
      workspaceType: 'personal',
      ownerId: 'other-uid',
    }),
    false
  );
  assert.strictEqual(
    isEligiblePersonalWorkspaceUpgrade('uid-1', 'personal_uid-1', {
      workspaceType: 'personal',
      ownerId: 'uid-1',
      currentUsers: 2,
    }),
    false
  );
  assert.strictEqual(isEligiblePersonalWorkspaceUpgrade('uid-1', 'personal_uid-1', null), false);

  // Preview response sanitizes sensitive fields
  const validInvite: TenantInviteRecord = {
    code: 'INV-112233445566',
    tenantId: 'tenant-secret-id',
    tenantName: 'Cape Town Surveyors',
    role: 'standard_user',
    targetEmail: 'jane.doe@surveyors.co.za',
    active: true,
    usedCount: 0,
    maxUses: 1,
    claimedBy: [],
    createdByUid: 'admin-uid',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };

  const validPreview = buildInvitePreviewResponse(validInvite);
  assert.strictEqual(validPreview.httpStatus, 200);
  assert.strictEqual(validPreview.body.valid, true);
  assert.strictEqual(validPreview.body.status, 'valid');
  assert.strictEqual(validPreview.body.tenantName, 'Cape Town Surveyors');
  assert.strictEqual(validPreview.body.role, 'standard_user');
  assert.strictEqual(validPreview.body.emailHint, 'j***e@surveyors.co.za');
  assert.strictEqual('tenantId' in validPreview.body, false);
  assert.strictEqual('claimedBy' in validPreview.body, false);
  assert.strictEqual('createdByUid' in validPreview.body, false);

  // Missing, revoked, expired, exhausted previews
  assert.strictEqual(buildInvitePreviewResponse(null).httpStatus, 404);
  assert.strictEqual(
    buildInvitePreviewResponse({ ...validInvite, revokedAt: new Date().toISOString() }).body.status,
    'revoked'
  );
  assert.strictEqual(
    buildInvitePreviewResponse({ ...validInvite, expiresAt: new Date(Date.now() - 1000).toISOString() }).body.status,
    'expired'
  );
  assert.strictEqual(
    buildInvitePreviewResponse({ ...validInvite, usedCount: 1, active: false }).body.status,
    'exhausted'
  );
});

test('TenantInviteService - allows personal workspace upgrade when server-authorized and blocks org rebind', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  const invite = await service.createInvite(alphaAdmin, {
    tenantName: 'Alpha Org',
    role: 'standard_user',
    targetEmail: 'solo@alpha.com',
    maxUses: 2,
  });

  // 1. Personal workspace WITHOUT allowPersonalWorkspaceUpgrade is blocked
  await assert.rejects(
    async () => {
      await service.redeemInvite(invite.code, {
        uid: 'user-solo',
        email: 'solo@alpha.com',
        emailVerified: true,
        existingTenantId: 'personal_user-solo',
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'CROSS_TENANT_REBIND_FORBIDDEN');
      assert.strictEqual(err.statusCode, 409);
      return true;
    }
  );

  // 2. Organization workspace EVEN WITH allowPersonalWorkspaceUpgrade: true is STILL blocked (defense in depth)
  await assert.rejects(
    async () => {
      await service.redeemInvite(invite.code, {
        uid: 'user-solo',
        email: 'solo@alpha.com',
        emailVerified: true,
        existingTenantId: 'tenant-other-org',
        allowPersonalWorkspaceUpgrade: true,
      });
    },
    (err: any) => {
      assert.strictEqual(err.code, 'CROSS_TENANT_REBIND_FORBIDDEN');
      assert.strictEqual(err.statusCode, 409);
      return true;
    }
  );

  // 3. Personal workspace WITH allowPersonalWorkspaceUpgrade: true succeeds
  const upgraded = await service.redeemInvite(invite.code, {
    uid: 'user-solo',
    email: 'solo@alpha.com',
    emailVerified: true,
    existingTenantId: 'tenant_personal_user-solo',
    allowPersonalWorkspaceUpgrade: true,
  });
  assert.strictEqual(upgraded.alreadyClaimed, false);
  assert.strictEqual(upgraded.invite.tenantId, 'tenant-alpha');
  assert.ok(upgraded.invite.claimedBy.includes('user-solo'));
});

test('/join route, auth hydration, provisioning deferral, and invite preview endpoint wiring', () => {
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const authContextSource = fs.readFileSync(path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'), 'utf8');
  const signUpSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SignUpPage.tsx'), 'utf8');
  const joinPageSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/JoinPage.tsx'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.ok(appSource.includes('path="/join"'), 'src/App.tsx must mount /join route');
  assert.ok(authContextSource.includes("'/join'"), 'AuthContext IMMEDIATE_AUTH_EXACT_PATHS must include /join');
  assert.ok(
    signUpSource.includes('isInviteJoinReturnDestination') &&
    signUpSource.includes('deferPersonalWorkspaceProvisioning'),
    'SignUpPage must defer personal workspace provisioning during /join invite claim flows'
  );
  assert.ok(joinPageSource.includes('/api/invite/preview'), 'JoinPage must call GET /api/invite/preview');
  assert.ok(joinPageSource.includes('/api/invite/validate'), 'JoinPage must call POST /api/invite/validate');
  assert.ok(
    joinPageSource.includes('confirmPersonalWorkspaceUpgrade'),
    'JoinPage must pass explicit confirmPersonalWorkspaceUpgrade confirmation'
  );
  assert.ok(
    serverSource.includes("app.get('/api/invite/preview', invitePreviewLimiter"),
    'server.ts must mount rate-limited GET /api/invite/preview'
  );
  assert.ok(
    serverSource.includes('emailVerified: decodedToken.email_verified === true'),
    'server.ts must forward decodedToken.email_verified === true into inviteService.redeemInvite'
  );
  assert.ok(
    joinPageSource.includes("case 'INVITE_EMAIL_UNVERIFIED':"),
    'JoinPage must handle INVITE_EMAIL_UNVERIFIED error code cleanly'
  );
  assert.ok(
    serverSource.includes('tenant.workspace.upgraded'),
    'server.ts must log tenant.workspace.upgraded audit events on personal workspace upgrades'
  );
});

test('TenantInviteService - validates workspace custom roles, rejects unknown/cross-tenant/legacy roles with 400 INVALID_ROLE, and enforces role ceiling', async () => {
  const { createFirestoreCustomRoleResolver } = await import('../src/services/tenancy/TenantInviteService.ts');
  const store = new InMemoryTenantInviteStore();
  const customRolesByTenant: Record<string, Record<string, { name: string; permissions: string[]; isSystem?: boolean }>> = {
    'tenant-alpha': {
      'role-surveyor': {
        name: 'Field Surveyor',
        permissions: ['read_map', 'create_annotations', 'read:parcels'],
        isSystem: false,
      },
      'role-wildcard': {
        name: 'Wildcard Role',
        permissions: ['*:*:*'],
        isSystem: false,
      },
      'role-legacy-sys': {
        name: 'Legacy System',
        permissions: ['read_map'],
        isSystem: true,
      },
    },
    'tenant-beta': {
      'role-beta-only': {
        name: 'Beta Inspector',
        permissions: ['read_map'],
        isSystem: false,
      },
    },
  };

  const mockRoleDb = {
    collection: (name: string) => {
      assert.strictEqual(name, 'tenants');
      return {
        doc: (tenantId: string) => ({
          collection: (sub: string) => {
            assert.strictEqual(sub, 'roles');
            return {
              doc: (roleId: string) => ({
                get: async () => {
                  const data = customRolesByTenant[tenantId]?.[roleId];
                  return {
                    exists: Boolean(data),
                    data: () => data,
                  };
                },
              }),
            };
          },
        }),
      };
    },
  };

  const resolver = createFirestoreCustomRoleResolver(mockRoleDb);
  const service = new TenantInviteService(store, resolver);
  const alphaAdmin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  // 1. Valid custom role stores canonical standard_user tier + customRoleId + customRoleName
  const customInvite = await service.createInvite(alphaAdmin, {
    tenantName: 'Alpha Org',
    role: 'role-surveyor',
    targetEmail: 'surveyor@alpha.com',
  });
  assert.strictEqual(customInvite.role, 'standard_user');
  assert.strictEqual(customInvite.customRoleId, 'role-surveyor');
  assert.strictEqual(customInvite.customRoleName, 'Field Surveyor');

  // Preview response includes customRoleName without exposing sensitive IDs
  const preview = buildInvitePreviewResponse(customInvite);
  assert.strictEqual(preview.httpStatus, 200);
  assert.strictEqual(preview.body.role, 'standard_user');
  assert.strictEqual(preview.body.customRoleName, 'Field Surveyor');

  // 2. Unknown, deleted, legacy ('analyst', 'viewer'), system, and cross-tenant role IDs reject with 400 INVALID_ROLE
  for (const invalidRole of ['role-deleted', 'role-beta-only', 'role-legacy-sys', 'analyst', 'viewer', 'owner']) {
    await assert.rejects(
      async () => {
        await service.createInvite(alphaAdmin, { role: invalidRole });
      },
      (err: any) => {
        assert.strictEqual(err instanceof TenantInviteError, true);
        assert.strictEqual(err.code, 'INVALID_ROLE', `Expected INVALID_ROLE for ${invalidRole}, got ${err.code}`);
        assert.strictEqual(err.statusCode, 400);
        return true;
      }
    );
  }

  // 3. tenant_admin cannot mint invite for a custom role granting *:*:* wildcard super_admin permission
  await assert.rejects(
    async () => {
      await service.createInvite(alphaAdmin, { role: 'role-wildcard' });
    },
    (err: any) => {
      assert.strictEqual(err instanceof TenantInviteError, true);
      assert.strictEqual(err.code, 'ROLE_ESCALATION_FORBIDDEN');
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
});

test('server.ts - wires custom role validation into POST /api/tenants/invites without normalizeRole coercion and propagates customRoleId on redemption', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.ok(
    serverSource.includes('createFirestoreCustomRoleResolver(db)'),
    'server.ts must wire createFirestoreCustomRoleResolver into getTenantInviteService'
  );

  const postTenantInvitesMatch = serverSource.match(
    /app\.post\(\s*['"]\/api\/tenants\/invites['"][\s\S]*?(?=const authDiagnosticsDeps)/
  );
  assert.ok(postTenantInvitesMatch, 'POST /api/tenants/invites handler must exist in server.ts');
  const handlerBlock = postTenantInvitesMatch[0];
  assert.ok(
    !handlerBlock.includes('normalizeRole(requestedRoleRaw)'),
    'POST /api/tenants/invites must not silently coerce requestedRoleRaw via normalizeRole'
  );
  assert.ok(
    handlerBlock.includes('role: requestedRoleRaw'),
    'POST /api/tenants/invites must pass requestedRoleRaw directly to inviteService.createInvite'
  );

  assert.ok(
    serverSource.includes('resolvedCrudPermissions !== null ? { crudPermissions: resolvedCrudPermissions } : {}'),
    'Invite redemption in server.ts must copy custom role permissions into crudPermissions'
  );
  assert.ok(
    serverSource.includes('customRoleFallback: true'),
    'Invite redemption in server.ts must return a fallback notice when a referenced custom role was deleted'
  );
});


