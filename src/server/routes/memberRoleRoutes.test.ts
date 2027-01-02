/**
 * ============================================================
 * FILE: src/server/routes/memberRoleRoutes.test.ts
 * PURPOSE:
 *   Automated unit and integration tests for the server-mediated member role
 *   assignment endpoint (PATCH /api/tenants/members/:uid/role).
 *
 * RESPONSIBILITIES:
 *   - Verify same-tenant tenant_admin promotion unblocks evaluateAccountDeletionPreflight
 *   - Verify HTTP 403 enforcement for tenant_admin assigning super_admin, editing
 *     super_admin accounts, editing cross-tenant users, and standard_user callers
 *   - Verify HTTP 409 last-admin protection in multi-member workspaces
 *   - Verify customRoleId validation against tenant active custom roles and
 *     clearing of customRoleId/customRoleName on canonical role assignment
 *   - Verify Firebase Auth custom claims sync, /users/{uid} and /user_profiles/{uid}
 *     updates, and structured role.change audit logging
 *   - Verify super_admin cross-tenant canonical, custom role, and CRUD overrides
 *
 * ARCHITECTURE ROLE:
 *   CI-safe node:test suite exercising createUpdateMemberRoleHandler directly
 *   without live Firebase credentials.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createUpdateMemberRoleHandler,
  type CustomRoleRecord,
  type MemberAuthRecord,
  type MemberFirestoreRecord,
  type UpdateMemberRoleHandlerDeps,
} from './memberRoleRoutes.ts';
import { evaluateAccountDeletionPreflight, type FirestoreDbLike } from './accountRoutes.ts';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

interface MockResponse {
  statusCode: number;
  body: Record<string, unknown> | null;
  status: (code: number) => MockResponse;
  json: (payload: Record<string, unknown>) => MockResponse;
}

function createMockResponse(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    body: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: Record<string, unknown>) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function createMockRequest(options: {
  uidParam: string;
  body: Record<string, unknown>;
  callerUid: string;
  callerEmail?: string;
  identity: RequesterIdentity;
}): Request {
  const req = {
    params: { uid: options.uidParam },
    body: options.body,
    ip: '127.0.0.1',
    auth: {
      decodedToken: {
        uid: options.callerUid,
        email: options.callerEmail ?? `${options.callerUid}@org.test`,
      },
      identity: options.identity,
    },
  } as unknown as AuthedRequest;
  return req;
}

interface InMemoryHarness {
  users: Map<string, MemberFirestoreRecord>;
  profiles: Map<string, Record<string, unknown>>;
  authUsers: Map<string, MemberAuthRecord>;
  customRoles: Map<string, CustomRoleRecord>;
  claimsUpdates: Array<{ uid: string; claims: Record<string, unknown> }>;
  auditEvents: AuditLogInput[];
  deps: UpdateMemberRoleHandlerDeps;
  asAccountDb: () => FirestoreDbLike;
}

function createHarness(): InMemoryHarness {
  const users = new Map<string, MemberFirestoreRecord>([
    [
      'admin-a',
      {
        uid: 'admin-a',
        role: 'tenant_admin',
        tenantId: 'tenant-A',
        status: 'active',
        customRoleId: null,
        customRoleName: null,
      },
    ],
    [
      'member-a',
      {
        uid: 'member-a',
        role: 'standard_user',
        tenantId: 'tenant-A',
        status: 'active',
        customRoleId: 'role-surveyor',
        customRoleName: 'Field Surveyor',
        crudPermissions: ['read:parcels'],
      },
    ],
    [
      'member-b',
      {
        uid: 'member-b',
        role: 'standard_user',
        tenantId: 'tenant-B',
        status: 'active',
      },
    ],
    [
      'super-1',
      {
        uid: 'super-1',
        role: 'super_admin',
        isSuperAdmin: true,
        tenantId: 'tenant-A',
        status: 'active',
      },
    ],
  ]);

  const profiles = new Map<string, Record<string, unknown>>();
  for (const [uid, doc] of users.entries()) {
    profiles.set(uid, { ...doc });
  }

  const authUsers = new Map<string, MemberAuthRecord>([
    ['admin-a', { uid: 'admin-a', email: 'admin-a@org.test', customClaims: { role: 'tenant_admin', tenantId: 'tenant-A' } }],
    ['member-a', { uid: 'member-a', email: 'member-a@org.test', customClaims: { role: 'standard_user', tenantId: 'tenant-A' } }],
    ['member-b', { uid: 'member-b', email: 'member-b@org.test', customClaims: { role: 'standard_user', tenantId: 'tenant-B' } }],
    ['super-1', { uid: 'super-1', email: 'super@capewise.test', customClaims: { role: 'super_admin', isSuperAdmin: true, tenantId: 'tenant-A' } }],
  ]);

  const customRoles = new Map<string, CustomRoleRecord>([
    ['tenant-A:role-surveyor', { id: 'role-surveyor', name: 'Field Surveyor', isSystem: false, permissions: ['read_map'] }],
    ['tenant-A:role-system', { id: 'role-system', name: 'System Role', isSystem: true }],
    ['tenant-A:role-inactive', { id: 'role-inactive', name: 'Archived Role', isSystem: false, active: false }],
    ['tenant-B:role-planner', { id: 'role-planner', name: 'Urban Planner', isSystem: false, permissions: ['read_map'] }],
  ]);

  const claimsUpdates: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const auditEvents: AuditLogInput[] = [];

  const deps: UpdateMemberRoleHandlerDeps = {
    isInitialized: () => true,
    getAuthUser: async (uid) => authUsers.get(uid) ?? null,
    setCustomUserClaims: async (uid, claims) => {
      claimsUpdates.push({ uid, claims });
      const existing = authUsers.get(uid);
      if (existing) {
        authUsers.set(uid, { ...existing, customClaims: { ...claims } });
      }
    },
    getUserDoc: async (uid) => {
      const doc = users.get(uid);
      return doc ? { ...doc } : null;
    },
    listTenantUsers: async (tenantId) =>
      Array.from(users.values())
        .filter((u) => u.tenantId === tenantId)
        .map((u) => ({ ...u })),
    getTenantCustomRole: async (tenantId, roleId) => customRoles.get(`${tenantId}:${roleId}`) ?? null,
    updateUserDocuments: async (uid, userUpdate, profileUpdate) => {
      const currentUser = users.get(uid) ?? { uid };
      users.set(uid, { ...currentUser, ...userUpdate });
      const currentProfile = profiles.get(uid) ?? { uid };
      profiles.set(uid, { ...currentProfile, ...profileUpdate });
    },
    logAuditEvent: async (input) => {
      auditEvents.push(input);
    },
    serverTimestamp: () => 'SERVER_TS',
  };

  const asAccountDb = (): FirestoreDbLike => ({
    runTransaction: async (fn) =>
      fn({
        get: async () => ({ exists: false, id: '', data: () => undefined }),
        update: () => {},
        delete: () => {},
      }),
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (name === 'users') {
            const doc = users.get(id);
            return { exists: Boolean(doc), id, data: () => (doc ? { ...doc } : undefined) };
          }
          return { exists: false, id, data: () => undefined };
        },
        delete: async () => {},
        update: async () => {},
      }),
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          if (name === 'users' && field === 'tenantId') {
            const matching = Array.from(users.values()).filter((u) => u.tenantId === value);
            return {
              empty: matching.length === 0,
              docs: matching.map((u) => ({
                id: u.uid,
                exists: true,
                data: () => ({ ...u }),
                ref: { delete: async () => {} },
              })),
            };
          }
          return { empty: true, docs: [] };
        },
      }),
    }),
  });

  return { users, profiles, authUsers, customRoles, claimsUpdates, auditEvents, deps, asAccountDb };
}

describe('PATCH /api/tenants/members/:uid/role (createUpdateMemberRoleHandler)', () => {
  it('allows sole tenant_admin to promote a same-tenant teammate to tenant_admin, clears custom role, syncs claims/mirrors/audit, and unblocks account deletion preflight', async () => {
    const harness = createHarness();
    // Before promotion: admin-a is blocked from deleting their account
    const preflightBefore = await evaluateAccountDeletionPreflight(harness.asAccountDb(), 'admin-a');
    assert.equal(preflightBefore.canDelete, false);
    assert.equal(preflightBefore.blockers[0]?.code, 'SOLE_WORKSPACE_ADMIN');

    const handler = createUpdateMemberRoleHandler(harness.deps);
    const req = createMockRequest({
      uidParam: 'member-a',
      body: { role: 'tenant_admin', crudPermissions: ['read:parcels', 'update:parcels'] },
      callerUid: 'admin-a',
      identity: { role: 'tenant_admin', tenantId: 'tenant-A', isSuperAdmin: false },
    });
    const res = createMockResponse();

    await handler(req, res as unknown as Response, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res.body?.success, true);
    assert.equal(res.body?.role, 'tenant_admin');
    assert.equal(res.body?.customRoleId, null);
    assert.equal(res.body?.customRoleName, null);

    // Verify Auth custom claims sync
    assert.equal(harness.claimsUpdates.length, 1);
    assert.deepEqual(harness.claimsUpdates[0], {
      uid: 'member-a',
      claims: { role: 'tenant_admin', tenantId: 'tenant-A', isSuperAdmin: false },
    });

    // Verify /users/{uid} and /user_profiles/{uid} mirror updates
    assert.equal(harness.users.get('member-a')?.role, 'tenant_admin');
    assert.equal(harness.users.get('member-a')?.customRoleId, null);
    assert.equal(harness.users.get('member-a')?.customRoleName, null);
    assert.deepEqual(harness.users.get('member-a')?.crudPermissions, ['read:parcels', 'update:parcels']);
    assert.equal(harness.profiles.get('member-a')?.role, 'tenant_admin');
    assert.equal(harness.profiles.get('member-a')?.customRoleId, null);
    assert.equal(harness.profiles.get('member-a')?.customRoleName, null);

    // Verify audit log event
    assert.equal(harness.auditEvents.length, 1);
    assert.equal(harness.auditEvents[0].action, 'role.change');
    assert.equal(harness.auditEvents[0].tenantId, 'tenant-A');
    assert.equal(harness.auditEvents[0].resourceId, 'member-a');
    assert.equal(harness.auditEvents[0].metadata?.previousRole, 'standard_user');
    assert.equal(harness.auditEvents[0].metadata?.newRole, 'tenant_admin');

    // After promotion: admin-a passes evaluateAccountDeletionPreflight!
    const preflightAfter = await evaluateAccountDeletionPreflight(harness.asAccountDb(), 'admin-a');
    assert.equal(preflightAfter.canDelete, true);
    assert.equal(preflightAfter.blockers.length, 0);
  });

  it('validates customRoleId against active tenant roles and uses server-authoritative customRoleName', async () => {
    const harness = createHarness();
    const handler = createUpdateMemberRoleHandler(harness.deps);

    const req = createMockRequest({
      uidParam: 'member-a',
      body: {
        role: 'standard_user',
        customRoleId: 'role-surveyor',
        customRoleName: 'Spoofed Super Admin Badge',
      },
      callerUid: 'admin-a',
      identity: { role: 'tenant_admin', tenantId: 'tenant-A', isSuperAdmin: false },
    });
    const res = createMockResponse();

    await handler(req, res as unknown as Response, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res.body?.customRoleId, 'role-surveyor');
    assert.equal(res.body?.customRoleName, 'Field Surveyor');
    assert.equal(harness.users.get('member-a')?.customRoleName, 'Field Surveyor');
    assert.equal(harness.profiles.get('member-a')?.customRoleName, 'Field Surveyor');
  });

  it('rejects non-existent, inactive, system, or cross-tenant customRoleId with HTTP 400', async () => {
    const harness = createHarness();
    const handler = createUpdateMemberRoleHandler(harness.deps);

    for (const badRoleId of ['role-missing', 'role-system', 'role-inactive', 'role-planner']) {
      const req = createMockRequest({
        uidParam: 'member-a',
        body: { role: 'standard_user', customRoleId: badRoleId },
        callerUid: 'admin-a',
        identity: { role: 'tenant_admin', tenantId: 'tenant-A', isSuperAdmin: false },
      });
      const res = createMockResponse();
      await handler(req, res as unknown as Response, () => {});
      assert.equal(res.statusCode, 400, `Expected 400 for customRoleId=${badRoleId}`);
      assert.equal(res.body?.code, 'INVALID_CUSTOM_ROLE');
    }
    assert.equal(harness.claimsUpdates.length, 0);
  });

  it('returns HTTP 403 when tenant_admin tries to assign super_admin, edit a super_admin, or edit a user in another tenant', async () => {
    const harness = createHarness();
    const handler = createUpdateMemberRoleHandler(harness.deps);
    const tenantAdminIdentity: RequesterIdentity = {
      role: 'tenant_admin',
      tenantId: 'tenant-A',
      isSuperAdmin: false,
    };

    // 1. Assign super_admin
    const res1 = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-a',
        body: { role: 'super_admin' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      res1 as unknown as Response,
      () => {}
    );
    assert.equal(res1.statusCode, 403);

    // 2. Edit super_admin account
    const res2 = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'super-1',
        body: { role: 'standard_user' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      res2 as unknown as Response,
      () => {}
    );
    assert.equal(res2.statusCode, 403);

    // 3. Edit user in another tenant
    const res3 = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-b',
        body: { role: 'tenant_admin' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      res3 as unknown as Response,
      () => {}
    );
    assert.equal(res3.statusCode, 403);

    // 4. Standard user caller
    const res4 = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-a',
        body: { role: 'tenant_admin' },
        callerUid: 'member-a',
        identity: { role: 'standard_user', tenantId: 'tenant-A', isSuperAdmin: false },
      }),
      res4 as unknown as Response,
      () => {}
    );
    assert.equal(res4.statusCode, 403);

    assert.equal(harness.claimsUpdates.length, 0);
    assert.equal(harness.auditEvents.length, 0);
  });

  it('enforces last-admin protection (HTTP 409) when demoting the sole tenant_admin in a multi-member workspace, and allows once another active admin exists', async () => {
    const harness = createHarness();
    const handler = createUpdateMemberRoleHandler(harness.deps);
    const tenantAdminIdentity: RequesterIdentity = {
      role: 'tenant_admin',
      tenantId: 'tenant-A',
      isSuperAdmin: false,
    };

    // Attempt to demote sole tenant_admin (admin-a) while member-a is standard_user
    const resBlocked = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'admin-a',
        body: { role: 'standard_user' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      resBlocked as unknown as Response,
      () => {}
    );
    assert.equal(resBlocked.statusCode, 409);
    assert.equal(resBlocked.body?.code, 'LAST_WORKSPACE_ADMIN');
    assert.equal(harness.claimsUpdates.length, 0);

    // Promote member-a to tenant_admin first
    const resPromote = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-a',
        body: { role: 'tenant_admin' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      resPromote as unknown as Response,
      () => {}
    );
    assert.equal(resPromote.statusCode, 200);

    // Now demoting admin-a succeeds
    const resDemote = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'admin-a',
        body: { role: 'standard_user' },
        callerUid: 'admin-a',
        identity: tenantAdminIdentity,
      }),
      resDemote as unknown as Response,
      () => {}
    );
    assert.equal(resDemote.statusCode, 200);
    assert.equal(harness.users.get('admin-a')?.role, 'standard_user');
  });

  it('retains full super_admin ability to assign canonical roles, custom roles, and CRUD overrides across tenants', async () => {
    const harness = createHarness();
    const handler = createUpdateMemberRoleHandler(harness.deps);
    const superIdentity: RequesterIdentity = {
      role: 'super_admin',
      tenantId: 'tenant-A',
      isSuperAdmin: true,
    };

    // Assign custom role + CRUD overrides to user in tenant-B
    const resCustom = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-b',
        body: {
          role: 'standard_user',
          customRoleId: 'role-planner',
          crudPermissions: ['read:parcels', 'create:leads'],
        },
        callerUid: 'super-1',
        identity: superIdentity,
      }),
      resCustom as unknown as Response,
      () => {}
    );
    assert.equal(resCustom.statusCode, 200);
    assert.equal(resCustom.body?.customRoleId, 'role-planner');
    assert.equal(resCustom.body?.customRoleName, 'Urban Planner');
    assert.deepEqual(harness.users.get('member-b')?.crudPermissions, ['read:parcels', 'create:leads']);

    // Promote member-b to super_admin across tenants
    const resSuper = createMockResponse();
    await handler(
      createMockRequest({
        uidParam: 'member-b',
        body: { role: 'super_admin' },
        callerUid: 'super-1',
        identity: superIdentity,
      }),
      resSuper as unknown as Response,
      () => {}
    );
    assert.equal(resSuper.statusCode, 200);
    assert.equal(harness.users.get('member-b')?.role, 'super_admin');
    assert.equal(harness.users.get('member-b')?.isSuperAdmin, true);
    assert.equal(harness.users.get('member-b')?.customRoleId, null);
    assert.equal(harness.authUsers.get('member-b')?.customClaims?.isSuperAdmin, true);
  });
});
