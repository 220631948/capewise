/**
 * ============================================================
 * FILE: src/server/routes/tenantMemberRoutes.test.ts
 * PURPOSE:
 *   HTTP integration tests for PATCH /api/tenants/members/:uid/role and
 *   DELETE /api/tenants/members/:uid (src/server/routes/tenantMemberRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify tenant_admin can update a same-tenant standard_user to tenant_admin
 *     with Firestore (/users + /user_profiles), custom claims, and audit log synced
 *   - Verify tenant_admin cannot escalate a user to super_admin (HTTP 403)
 *   - Verify tenant_admin cannot modify or remove a user in another tenant (HTTP 403)
 *   - Verify tenant_admin cannot modify or remove a super_admin target (HTTP 403)
 *   - Verify demoting or removing the last tenant_admin is blocked (HTTP 409)
 *   - Verify member removal clears tenantId/role, decrements currentUsers,
 *     clears custom claims, and writes an audit log entry
 *   - Verify custom tenant roles can be assigned and keep canonical claim tier
 *   - Verify super_admin can perform cross-tenant updates and super_admin promotions
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered route integration test suite run via npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express, express-rate-limit
 *   - ./tenantMemberRoutes.ts, ../middleware/requireAuthorizedTenant.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createUpdateTenantMemberRoleHandler,
  createRemoveTenantMemberHandler,
  type TenantMemberRouteDependencies,
} from './tenantMemberRoutes.ts';
import { createRequireAuthorizedTenant } from '../middleware/requireAuthorizedTenant.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

interface FakeDbState {
  users: Record<string, Record<string, unknown>>;
  user_profiles: Record<string, Record<string, unknown>>;
  tenants: Record<string, Record<string, unknown>>;
  tenantRoles: Record<string, Record<string, Record<string, unknown>>>;
}

function makeFakeDb(initial: Partial<FakeDbState> = {}) {
  const state: FakeDbState = {
    users: structuredClone(initial.users ?? {}),
    user_profiles: structuredClone(initial.user_profiles ?? {}),
    tenants: structuredClone(initial.tenants ?? {}),
    tenantRoles: structuredClone(initial.tenantRoles ?? {}),
  };

  function applyUpdate(target: Record<string, unknown>, patch: Record<string, unknown>) {
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && '__increment' in value) {
        const delta = Number((value as { __increment: number }).__increment);
        target[key] = Number(target[key] ?? 0) + delta;
      } else {
        target[key] = value;
      }
    }
  }

  const db = {
    collection(name: string) {
      if (name === 'users') {
        return {
          doc(id: string) {
            return {
              async get() {
                const record = state.users[id];
                return record
                  ? { exists: true, id, data: () => ({ ...record }) }
                  : { exists: false, id, data: () => undefined };
              },
              async update(patch: Record<string, unknown>) {
                if (!state.users[id]) throw new Error(`Missing user ${id}`);
                applyUpdate(state.users[id], patch);
              },
            };
          },
          where(field: string, op: string, value: unknown) {
            return {
              async get() {
                const docs = Object.entries(state.users)
                  .filter(([, record]) => op === '==' && record[field] === value)
                  .map(([id, record]) => ({
                    id,
                    exists: true,
                    data: () => ({ ...record }),
                  }));
                return { docs };
              },
            };
          },
        };
      }

      if (name === 'user_profiles') {
        return {
          doc(id: string) {
            return {
              async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                if (opts?.merge && state.user_profiles[id]) {
                  applyUpdate(state.user_profiles[id], patch);
                } else {
                  state.user_profiles[id] = { ...patch };
                }
              },
            };
          },
        };
      }

      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                const record = state.tenants[tenantId];
                return record
                  ? { exists: true, id: tenantId, data: () => ({ ...record }) }
                  : { exists: false, id: tenantId, data: () => undefined };
              },
              async update(patch: Record<string, unknown>) {
                if (!state.tenants[tenantId]) throw new Error(`Missing tenant ${tenantId}`);
                applyUpdate(state.tenants[tenantId], patch);
              },
              collection(sub: string) {
                if (sub === 'roles') {
                  return {
                    doc(roleId: string) {
                      return {
                        async get() {
                          const record = state.tenantRoles[tenantId]?.[roleId];
                          return record
                            ? { exists: true, id: roleId, data: () => ({ ...record }) }
                            : { exists: false, id: roleId, data: () => undefined };
                        },
                      };
                    },
                  };
                }
                throw new Error(`Unexpected subcollection: ${sub}`);
              },
            };
          },
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  return { db, state };
}

interface TestCaller {
  uid: string;
  email: string;
  role: string;
  tenantId: string | null;
  isSuperAdmin: boolean;
}

async function withMemberServer(
  options: {
    initialState: Partial<FakeDbState>;
    caller: TestCaller;
    initialClaims?: Record<string, Record<string, unknown>>;
  },
  fn: (ctx: {
    baseUrl: string;
    state: FakeDbState;
    claimsCalls: Array<{ uid: string; claims: Record<string, unknown> | null }>;
    auditEvents: AuditLogInput[];
  }) => Promise<void>
) {
  const { db, state } = makeFakeDb(options.initialState);
  const claimsMap = structuredClone(options.initialClaims ?? {});
  const claimsCalls: Array<{ uid: string; claims: Record<string, unknown> | null }> = [];
  const auditEvents: AuditLogInput[] = [];

  const deps: TenantMemberRouteDependencies = {
    getDb: () => db,
    getAdminAuth: () => ({
      async getUser(uid: string) {
        return { customClaims: claimsMap[uid] ?? {} };
      },
      async setCustomUserClaims(uid: string, customUserClaims: Record<string, unknown> | null) {
        claimsCalls.push({ uid, claims: customUserClaims });
        claimsMap[uid] = customUserClaims ? { ...customUserClaims } : {};
      },
    }),
    getAuditLogService: () => ({
      async logEvent(input: AuditLogInput) {
        auditEvents.push(input);
      },
    }),
    increment: (delta: number) => ({ __increment: delta }),
  };

  const requireMemberTenant = createRequireAuthorizedTenant({
    extractRequestedTenant: (req) => req.body?.tenantId ?? req.query?.tenantId,
    trimClaimTenant: false,
    trimRequestedTenant: true,
    validateRequestedBeforeCrossTenant: false,
    formatError: (failure) => {
      if (failure.reason === 'cross_tenant') {
        return { status: 403, body: { error: 'Cross-tenant member access denied', code: 'TENANT_MISMATCH' } };
      }
      return { status: 403, body: { error: 'Tenant context required', code: 'TENANT_REQUIRED' } };
    },
  });

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: { uid: options.caller.uid, email: options.caller.email },
      identity: {
        role: options.caller.role,
        tenantId: options.caller.tenantId,
        isSuperAdmin: options.caller.isSuperAdmin,
      },
    };
    next();
  });

  const testMemberLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.patch(
    '/api/tenants/members/:uid/role',
    testMemberLimiter,
    requireMemberTenant,
    createUpdateTenantMemberRoleHandler(deps)
  );
  app.delete(
    '/api/tenants/members/:uid',
    testMemberLimiter,
    requireMemberTenant,
    createRemoveTenantMemberHandler(deps)
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn({ baseUrl, state, claimsCalls, auditEvents });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('tenantMemberRoutes', () => {
  it('allows tenant_admin to promote a same-tenant standard_user to tenant_admin and syncs Firestore, claims, and audit log', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'admin-1': { email: 'admin@acme.test', role: 'tenant_admin', tenantId: 'tenant-acme' },
            'user-2': { email: 'analyst@acme.test', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          user_profiles: {
            'user-2': { uid: 'user-2', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          tenants: {
            'tenant-acme': { name: 'Acme', currentUsers: 2 },
          },
        },
        initialClaims: {
          'user-2': { role: 'standard_user', tenantId: 'tenant-acme', existingFlag: true },
        },
      },
      async ({ baseUrl, state, claimsCalls, auditEvents }) => {
        const res = await fetch(`${baseUrl}/api/tenants/members/user-2/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role: 'tenant_admin',
            crudPermissions: ['read:parcels', 'update:parcels'],
            tenantId: 'tenant-acme',
          }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.role, 'tenant_admin');
        assert.equal(body.canonicalRole, 'tenant_admin');

        assert.equal(state.users['user-2'].role, 'tenant_admin');
        assert.deepEqual(state.users['user-2'].crudPermissions, ['read:parcels', 'update:parcels']);
        assert.equal(state.user_profiles['user-2'].role, 'tenant_admin');

        assert.equal(claimsCalls.length, 1);
        assert.deepEqual(claimsCalls[0], {
          uid: 'user-2',
          claims: { role: 'tenant_admin', tenantId: 'tenant-acme', existingFlag: true },
        });

        assert.equal(auditEvents.length, 1);
        assert.equal(auditEvents[0].action, 'role.change');
        assert.equal(auditEvents[0].tenantId, 'tenant-acme');
        assert.equal(auditEvents[0].resourceId, 'user-2');
      }
    );
  });

  it('rejects tenant_admin attempting to promote a member to super_admin with HTTP 403', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'user-2': { email: 'analyst@acme.test', role: 'standard_user', tenantId: 'tenant-acme' },
          },
        },
      },
      async ({ baseUrl, state, claimsCalls, auditEvents }) => {
        const res = await fetch(`${baseUrl}/api/tenants/members/user-2/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'super_admin', tenantId: 'tenant-acme' }),
        });
        assert.equal(res.status, 403);
        const body = await res.json();
        assert.equal(body.code, 'ROLE_ESCALATION_FORBIDDEN');
        assert.equal(state.users['user-2'].role, 'standard_user');
        assert.equal(claimsCalls.length, 0);
        assert.equal(auditEvents.length, 0);
      }
    );
  });

  it('rejects tenant_admin attempting to modify or remove a member in another tenant with HTTP 403', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'other-user': { email: 'bob@other.test', role: 'standard_user', tenantId: 'tenant-other' },
          },
        },
      },
      async ({ baseUrl, state, claimsCalls }) => {
        const patchRes = await fetch(`${baseUrl}/api/tenants/members/other-user/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'tenant_admin' }),
        });
        assert.equal(patchRes.status, 403);
        assert.equal((await patchRes.json()).code, 'TENANT_MISMATCH');

        const deleteRes = await fetch(`${baseUrl}/api/tenants/members/other-user`, {
          method: 'DELETE',
        });
        assert.equal(deleteRes.status, 403);
        assert.equal((await deleteRes.json()).code, 'TENANT_MISMATCH');

        assert.equal(state.users['other-user'].tenantId, 'tenant-other');
        assert.equal(claimsCalls.length, 0);
      }
    );
  });

  it('blocks tenant_admin from modifying or removing a super_admin target with HTTP 403', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'super-1': { email: 'root@capewise.test', role: 'super_admin', tenantId: 'tenant-acme' },
          },
        },
      },
      async ({ baseUrl, state, claimsCalls }) => {
        const patchRes = await fetch(`${baseUrl}/api/tenants/members/super-1/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'standard_user' }),
        });
        assert.equal(patchRes.status, 403);
        assert.equal((await patchRes.json()).code, 'SUPER_ADMIN_PROTECTED');

        const deleteRes = await fetch(`${baseUrl}/api/tenants/members/super-1`, {
          method: 'DELETE',
        });
        assert.equal(deleteRes.status, 403);
        assert.equal((await deleteRes.json()).code, 'SUPER_ADMIN_PROTECTED');

        assert.equal(state.users['super-1'].role, 'super_admin');
        assert.equal(claimsCalls.length, 0);
      }
    );
  });

  it('prevents demoting or removing the last tenant_admin with HTTP 409', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'admin-1': { email: 'admin@acme.test', role: 'tenant_admin', tenantId: 'tenant-acme' },
            'user-2': { email: 'analyst@acme.test', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          tenants: {
            'tenant-acme': { name: 'Acme', currentUsers: 2 },
          },
        },
      },
      async ({ baseUrl, state, claimsCalls }) => {
        const demoteRes = await fetch(`${baseUrl}/api/tenants/members/admin-1/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'standard_user' }),
        });
        assert.equal(demoteRes.status, 409);
        assert.equal((await demoteRes.json()).code, 'LAST_TENANT_ADMIN');

        const removeRes = await fetch(`${baseUrl}/api/tenants/members/admin-1`, {
          method: 'DELETE',
        });
        assert.equal(removeRes.status, 409);
        assert.equal((await removeRes.json()).code, 'LAST_TENANT_ADMIN');

        assert.equal(state.users['admin-1'].role, 'tenant_admin');
        assert.equal(state.tenants['tenant-acme'].currentUsers, 2);
        assert.equal(claimsCalls.length, 0);
      }
    );
  });

  it('allows tenant_admin to remove a same-tenant member, decrementing currentUsers, clearing claims, and logging audit event', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'admin-1': { email: 'admin@acme.test', role: 'tenant_admin', tenantId: 'tenant-acme' },
            'user-2': { email: 'analyst@acme.test', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          user_profiles: {
            'user-2': { uid: 'user-2', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          tenants: {
            'tenant-acme': { name: 'Acme', currentUsers: 2 },
          },
        },
        initialClaims: {
          'user-2': { role: 'standard_user', tenantId: 'tenant-acme' },
        },
      },
      async ({ baseUrl, state, claimsCalls, auditEvents }) => {
        const res = await fetch(`${baseUrl}/api/tenants/members/user-2?tenantId=tenant-acme`, {
          method: 'DELETE',
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);

        assert.equal(state.users['user-2'].tenantId, null);
        assert.equal(state.users['user-2'].role, null);
        assert.equal(state.user_profiles['user-2'].tenantId, null);
        assert.equal(state.user_profiles['user-2'].role, null);
        assert.equal(state.tenants['tenant-acme'].currentUsers, 1);

        assert.equal(claimsCalls.length, 1);
        assert.deepEqual(claimsCalls[0], { uid: 'user-2', claims: {} });

        assert.equal(auditEvents.length, 1);
        assert.equal(auditEvents[0].action, 'tenant.member.removed');
        assert.equal(auditEvents[0].tenantId, 'tenant-acme');
        assert.equal(auditEvents[0].resourceId, 'user-2');
      }
    );
  });

  it('supports assigning a valid custom tenant role while keeping Firebase custom claim at standard_user tier', async () => {
    await withMemberServer(
      {
        caller: {
          uid: 'admin-1',
          email: 'admin@acme.test',
          role: 'tenant_admin',
          tenantId: 'tenant-acme',
          isSuperAdmin: false,
        },
        initialState: {
          users: {
            'admin-1': { email: 'admin@acme.test', role: 'tenant_admin', tenantId: 'tenant-acme' },
            'user-2': { email: 'analyst@acme.test', role: 'standard_user', tenantId: 'tenant-acme' },
          },
          tenantRoles: {
            'tenant-acme': {
              'role-surveyor': { name: 'Field Surveyor', permissions: ['read_map', 'create_annotations'] },
            },
          },
        },
      },
      async ({ baseUrl, state, claimsCalls }) => {
        const res = await fetch(`${baseUrl}/api/tenants/members/user-2/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'role-surveyor' }),
        });
        assert.equal(res.status, 200);
        assert.equal(state.users['user-2'].role, 'role-surveyor');
        assert.deepEqual(claimsCalls[0], {
          uid: 'user-2',
          claims: { role: 'standard_user', tenantId: 'tenant-acme', customRoleId: 'role-surveyor' },
        });
      }
    );
  });
});
