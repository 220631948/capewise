/**
 * ============================================================
 * FILE: src/server/routes/tenantProvisioningAndMembers.test.ts
 * PURPOSE:
 *   Automated concurrency, tenant-isolation, personal-to-B2B upgrade,
 *   and member lifecycle tests for:
 *   - POST /api/register-tenant (createRegisterTenantHandler)
 *   - POST /api/onboard (createOnboardHandler)
 *   - POST /api/provision-personal-workspace + isEligiblePersonalWorkspaceUpgrade
 *   - PATCH /api/tenants/:tenantId/members/:uid/role (createUpdateMemberRoleHandler)
 *   - DELETE /api/tenants/:tenantId/members/:uid (createRemoveMemberHandler)
 *
 * RESPONSIBILITIES:
 *   - Verify concurrent POST /api/onboard requests for the same slug succeed
 *     for only one caller and return HTTP 409 for the other
 *   - Verify users already bound to a tenant (in users, user_profiles, or Auth
 *     claims) receive HTTP 409 from both /api/register-tenant and /api/onboard
 *   - Verify UUID tenant ID generation, canonical tenant/user/subscription writes,
 *     and superadmin claim preservation
 *   - Verify personal workspaces from /api/provision-personal-workspace pass
 *     isEligiblePersonalWorkspaceUpgrade for B2B invite upgrades
 *   - Verify tenant_admin role updates, member removal, Auth claim clearing,
 *     refresh token revocation, self/last-admin guards, audit logging, and
 *     subsequent plan downgrade seat-limit clearance
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test suite (tsx --test) using a transactional in-memory
 *   Firestore harness and mock Admin Auth + AuditLogService.
 *
 * KEY ELEMENTS:
 *   - createTransactionalMockFirestore (serializes runTransaction with async lock)
 *   - createMockAdminAuth (tracks claims and revokeRefreshTokens calls)
 *   - node:test assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express
 *   - ../services/tenantProvisioningService.ts
 *   - ./tenantMemberRoutes.ts
 *   - ./workspaceProvisioningRoutes.ts
 *   - ../../services/tenancy/inviteClaimHelpers.ts
 *   - ../../services/billing/planCatalog.ts
 *
 * DATA FLOW:
 *   Input: Mock AuthedRequest + transactional in-memory Firestore/Auth deps
 *   Output: TAP assertions verifying all acceptance criteria
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify consolidated server provisioning and
 *     member lifecycle APIs.
 *
 * AI AGENT NOTES:
 *   - Pure in-memory tests; no live Firebase credentials or network calls.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createRegisterTenantHandler,
  createOnboardHandler,
  resolveTenantOwnerId,
} from '../services/tenantProvisioningService.ts';
import {
  createUpdateMemberRoleHandler,
  createRemoveMemberHandler,
} from './tenantMemberRoutes.ts';
import { createProvisionPersonalWorkspaceHandler } from './workspaceProvisioningRoutes.ts';
import { isEligiblePersonalWorkspaceUpgrade } from '../../services/tenancy/inviteClaimHelpers.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

function createTransactionalMockFirestore(
  initial: Record<string, Record<string, Record<string, any>>> = {},
) {
  const store = new Map<string, Map<string, Record<string, any>>>();
  for (const [colName, docs] of Object.entries(initial)) {
    const colMap = new Map<string, Record<string, any>>();
    for (const [docId, data] of Object.entries(docs)) {
      colMap.set(docId, { ...data });
    }
    store.set(colName, colMap);
  }

  const getCol = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name)!;
  };

  // Async mutex to faithfully model Firestore transactional serialization
  let txTail: Promise<void> = Promise.resolve();

  const makeDocRef = (colName: string, docId: string) => ({
    __type: 'docRef' as const,
    colName,
    docId,
    async get() {
      const data = getCol(colName).get(docId);
      return {
        id: docId,
        exists: data !== undefined,
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(payload: Record<string, any>, opts?: { merge?: boolean }) {
      const col = getCol(colName);
      if (opts?.merge && col.has(docId)) {
        col.set(docId, { ...col.get(docId)!, ...payload });
      } else {
        col.set(docId, { ...payload });
      }
    },
  });

  const makeQuery = (colName: string, field: string, op: string, value: unknown) => ({
    __type: 'query' as const,
    colName,
    field,
    op,
    value,
    async get() {
      const col = getCol(colName);
      const docs: Array<{ id: string; data: () => Record<string, any> }> = [];
      for (const [id, data] of col.entries()) {
        if (op === '==' && data[field] === value) {
          docs.push({ id, data: () => ({ ...data }) });
        }
      }
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeDocRef(name, id);
        },
        where(field: string, op: string, value: unknown) {
          return makeQuery(name, field, op, value);
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const prev = txTail;
      let release!: () => void;
      txTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        // Stage writes until transaction function resolves cleanly (atomic commit/rollback)
        const stagedWrites: Array<{ colName: string; docId: string; payload: Record<string, any>; merge: boolean }> = [];
        const tx = {
          async get(refOrQuery: any) {
            // Yield a microtask so concurrent callers interleave before transaction lock
            await Promise.resolve();
            if (refOrQuery.__type === 'query') {
              return refOrQuery.get();
            }
            return refOrQuery.get();
          },
          set(docRef: any, payload: Record<string, any>, opts?: { merge?: boolean }) {
            stagedWrites.push({
              colName: docRef.colName,
              docId: docRef.docId,
              payload: { ...payload },
              merge: Boolean(opts?.merge),
            });
          },
        };

        const result = await fn(tx);
        for (const w of stagedWrites) {
          const col = getCol(w.colName);
          if (w.merge && col.has(w.docId)) {
            col.set(w.docId, { ...col.get(w.docId)!, ...w.payload });
          } else {
            col.set(w.docId, { ...w.payload });
          }
        }
        return result;
      } finally {
        release();
      }
    },
  };

  return { db, store, getCol };
}

function createMockAdminAuth(initialClaims: Record<string, Record<string, unknown>> = {}) {
  const claimsByUid = new Map<string, Record<string, unknown>>(
    Object.entries(initialClaims).map(([k, v]) => [k, { ...v }]),
  );
  const revokedUids: string[] = [];
  const customTokens: Array<{ uid: string; claims: Record<string, unknown> }> = [];

  const adminAuth = {
    async getUser(uid: string) {
      return { uid, customClaims: claimsByUid.get(uid) ? { ...claimsByUid.get(uid)! } : undefined };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      claimsByUid.set(uid, { ...claims });
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      customTokens.push({ uid, claims: { ...claims } });
      return `token:${uid}:${String(claims.tenantId || '')}`;
    },
    async revokeRefreshTokens(uid: string) {
      revokedUids.push(uid);
    },
  };

  return { adminAuth, claimsByUid, revokedUids, customTokens };
}

function createMockAuditService() {
  const events: Array<Record<string, any>> = [];
  return {
    events,
    service: {
      async logEvent(input: Record<string, any>) {
        events.push(input);
        return input as any;
      },
    },
  };
}

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, getStatus: () => statusCode, getBody: () => body };
}

test('Concurrent POST /api/onboard requests for the same slug succeed for only one caller and return HTTP 409 for the other', async () => {
  const { db, getCol } = createTransactionalMockFirestore();
  const { adminAuth, claimsByUid } = createMockAdminAuth();
  const audit = createMockAuditService();

  const handler = createOnboardHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getAuditLogService: () => audit.service,
  });

  const reqA: any = {
    body: { tenantId: 'table_bay_studio', tenantName: 'Table Bay Studio' },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'founder_a', email: 'a@tablebay.test', name: 'Founder A' },
      identity: { uid: 'founder_a', email: 'a@tablebay.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const reqB: any = {
    body: { tenantId: 'table_bay_studio', tenantName: 'Table Bay Hijack' },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'founder_b', email: 'b@tablebay.test', name: 'Founder B' },
      identity: { uid: 'founder_b', email: 'b@tablebay.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };

  const resA = createMockRes();
  const resB = createMockRes();

  await Promise.all([
    handler(reqA as AuthedRequest, resA.res, () => {}),
    handler(reqB as AuthedRequest, resB.res, () => {}),
  ]);

  const statuses = [resA.getStatus(), resB.getStatus()].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409]);

  const winnerUid = resA.getStatus() === 200 ? 'founder_a' : 'founder_b';
  const loserRes = resA.getStatus() === 409 ? resA : resB;
  assert.equal(loserRes.getBody().code, 'TENANT_ALREADY_EXISTS');

  // Verify canonical tenant + subscription + user docs belong strictly to winner
  const tenantDoc = getCol('tenants').get('table_bay_studio');
  assert.ok(tenantDoc);
  assert.equal(tenantDoc.ownerId, winnerUid);
  assert.equal(tenantDoc.workspaceType, 'organization');
  assert.equal(tenantDoc.maxUsers, PLAN_CATALOG.free.maxUsers);
  assert.equal(tenantDoc.currentUsers, 1);
  assert.equal(tenantDoc.status, 'active');

  const subDoc = getCol('subscriptions').get('table_bay_studio');
  assert.ok(subDoc);
  assert.equal(subDoc.planId, 'free');
  assert.equal(subDoc.status, 'active');
  assert.equal(subDoc.exportQuota, PLAN_CATALOG.free.exportQuota);

  assert.equal(claimsByUid.get(winnerUid)?.tenantId, 'table_bay_studio');
  assert.equal(claimsByUid.get(winnerUid === 'founder_a' ? 'founder_b' : 'founder_a'), undefined);
  assert.equal(audit.events.length, 1);
  assert.equal(audit.events[0].action, 'auth.onboard');
});

test('POST /api/register-tenant generates UUID tenantId, writes canonical docs + subscription, and logs audit event', async () => {
  const { db, getCol } = createTransactionalMockFirestore();
  const { adminAuth, claimsByUid } = createMockAdminAuth();
  const audit = createMockAuditService();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getAuditLogService: () => audit.service,
  });

  const req: any = {
    body: { tenantName: 'Cape Urban Analytics' },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'u_new_1', email: 'founder@capeurban.test', name: 'Nadia' },
      identity: { uid: 'u_new_1', email: 'founder@capeurban.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const res = createMockRes();

  await handler(req as AuthedRequest, res.res, () => {});

  assert.equal(res.getStatus(), 200);
  const { tenantId } = res.getBody();
  assert.match(
    tenantId,
    /^tenant_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    'tenantId must be generated with crypto.randomUUID()',
  );

  const tenantDoc = getCol('tenants').get(tenantId);
  assert.ok(tenantDoc);
  assert.equal(tenantDoc.id, tenantId);
  assert.equal(tenantDoc.tenantId, tenantId);
  assert.equal(tenantDoc.ownerId, 'u_new_1');
  assert.equal(tenantDoc.workspaceType, 'organization');
  assert.equal(tenantDoc.maxUsers, PLAN_CATALOG.free.maxUsers);
  assert.equal(tenantDoc.currentUsers, 1);
  assert.equal(tenantDoc.status, 'active');

  const userDoc = getCol('users').get('u_new_1');
  assert.equal(userDoc?.role, 'tenant_admin');
  assert.equal(userDoc?.tenantId, tenantId);
  assert.equal(userDoc?.workspaceType, 'organization');

  const profileDoc = getCol('user_profiles').get('u_new_1');
  assert.equal(profileDoc?.role, 'tenant_admin');
  assert.equal(profileDoc?.tenantId, tenantId);
  assert.equal(profileDoc?.workspaceType, 'organization');

  const subDoc = getCol('subscriptions').get(tenantId);
  assert.ok(subDoc);
  assert.equal(subDoc.tenantId, tenantId);
  assert.equal(subDoc.planId, 'free');

  assert.deepEqual(claimsByUid.get('u_new_1'), { role: 'tenant_admin', tenantId });
  assert.equal(audit.events.length, 1);
  assert.equal(audit.events[0].action, 'tenant.create');
});

test('User already bound to a tenant in users, user_profiles, or Auth claims receives HTTP 409 from register-tenant and onboard', async () => {
  const cases = [
    {
      label: 'existing tenantId in /users/{uid}',
      initialDb: { users: { u_bound: { uid: 'u_bound', tenantId: 'org_existing', role: 'standard_user' } } },
      initialClaims: {},
    },
    {
      label: 'existing tenantId in /user_profiles/{uid}',
      initialDb: { user_profiles: { u_bound: { uid: 'u_bound', tenantId: 'org_existing', role: 'standard_user' } } },
      initialClaims: {},
    },
    {
      label: 'existing tenantId in Auth claims',
      initialDb: {},
      initialClaims: { u_bound: { tenantId: 'org_existing', role: 'standard_user' } },
    },
  ];

  for (const c of cases) {
    const { db, getCol } = createTransactionalMockFirestore(c.initialDb);
    const { adminAuth } = createMockAdminAuth(c.initialClaims);

    const registerHandler = createRegisterTenantHandler({
      getDb: () => db,
      getAdminAuth: () => adminAuth as any,
    });
    const onboardHandler = createOnboardHandler({
      getDb: () => db,
      getAdminAuth: () => adminAuth as any,
    });

    const regReq: any = {
      body: { tenantName: 'Rebind Attempt Org' },
      auth: { decodedToken: { uid: 'u_bound', email: 'bound@org.test' } },
    };
    const regRes = createMockRes();
    await registerHandler(regReq as AuthedRequest, regRes.res, () => {});
    assert.equal(regRes.getStatus(), 409, `${c.label}: register-tenant must return 409`);
    assert.equal(regRes.getBody().code, 'TENANT_REBIND_FORBIDDEN');

    const onboardReq: any = {
      body: { tenantId: 'new_slug_org', tenantName: 'Rebind Attempt Org' },
      auth: { decodedToken: { uid: 'u_bound', email: 'bound@org.test' } },
    };
    const onboardRes = createMockRes();
    await onboardHandler(onboardReq as AuthedRequest, onboardRes.res, () => {});
    assert.equal(onboardRes.getStatus(), 409, `${c.label}: onboard must return 409`);
    assert.equal(onboardRes.getBody().code, 'TENANT_REBIND_FORBIDDEN');

    assert.equal(getCol('tenants').size, 0, `${c.label}: no new tenant should be created`);
  }
});

test('super_admin calling provisioning retains canonical superadmin custom claims', async () => {
  const { db, getCol } = createTransactionalMockFirestore();
  const { adminAuth, claimsByUid } = createMockAdminAuth({
    u_super: { superadmin: true, role: 'super_admin' },
  });

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: any = {
    body: { tenantName: 'Platform Operations' },
    auth: {
      decodedToken: { uid: 'u_super', email: 'root@capewise.test', superadmin: true, role: 'super_admin' },
    },
  };
  const res = createMockRes();

  await handler(req as AuthedRequest, res.res, () => {});

  assert.equal(res.getStatus(), 200);
  const tenantId = res.getBody().tenantId;
  const finalClaims = claimsByUid.get('u_super');
  assert.ok(finalClaims);
  assert.equal(finalClaims.superadmin, true);
  assert.equal(finalClaims.role, 'super_admin');
  assert.equal(finalClaims.tenantId, tenantId);
  assert.equal(getCol('users').get('u_super')?.isSuperAdmin, true);
  assert.equal(getCol('users').get('u_super')?.role, 'super_admin');
});

test('Personal workspace provisioned via POST /api/provision-personal-workspace passes isEligiblePersonalWorkspaceUpgrade', async () => {
  const { db, getCol } = createTransactionalMockFirestore();
  const { adminAuth } = createMockAdminAuth();
  const audit = createMockAuditService();

  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getAuditLogService: () => audit.service,
  });

  const req: any = {
    body: { tenantName: "Maya's Workspace" },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'uid_maya', email: 'maya@example.com', name: 'Maya' },
    },
  };
  const res = createMockRes();

  await handler(req as AuthedRequest, res.res, () => {});

  assert.equal(res.getStatus(), 200);
  const { tenantId, workspaceType } = res.getBody();
  assert.equal(tenantId, 'personal_uid_maya');
  assert.equal(workspaceType, 'personal');

  const tenantDoc = getCol('tenants').get(tenantId);
  assert.ok(tenantDoc);
  assert.equal(tenantDoc.maxUsers, 1);
  assert.equal(
    isEligiblePersonalWorkspaceUpgrade('uid_maya', tenantId, tenantDoc),
    true,
    'Personal workspace created from onboarding modal must pass isEligiblePersonalWorkspaceUpgrade',
  );
  assert.equal(audit.events.length, 1);
  assert.equal(audit.events[0].action, 'tenant.create');
});

test('tenant_admin can update member role and remove member, revoking Auth claims + refresh tokens and enabling plan downgrade', async () => {
  const { db, getCol } = createTransactionalMockFirestore({
    tenants: {
      org_studio: {
        id: 'org_studio',
        tenantId: 'org_studio',
        name: 'Studio Planning',
        ownerUid: 'u_admin', // Legacy ownerUid field supported during migration
        workspaceType: 'organization',
        maxUsers: 5,
        currentUsers: 3,
        status: 'active',
      },
    },
    users: {
      u_admin: { uid: 'u_admin', email: 'admin@studio.test', role: 'tenant_admin', tenantId: 'org_studio' },
      u_member1: { uid: 'u_member1', email: 'm1@studio.test', role: 'standard_user', tenantId: 'org_studio' },
      u_member2: { uid: 'u_member2', email: 'm2@studio.test', role: 'standard_user', tenantId: 'org_studio' },
    },
    user_profiles: {
      u_admin: { uid: 'u_admin', role: 'tenant_admin', tenantId: 'org_studio', tenantName: 'Studio Planning' },
      u_member1: { uid: 'u_member1', role: 'standard_user', tenantId: 'org_studio', tenantName: 'Studio Planning' },
      u_member2: { uid: 'u_member2', role: 'standard_user', tenantId: 'org_studio', tenantName: 'Studio Planning' },
    },
  });

  // Verify legacy ownerUid helper reads ownerUid properly
  assert.equal(resolveTenantOwnerId(getCol('tenants').get('org_studio')), 'u_admin');

  const { adminAuth, claimsByUid, revokedUids } = createMockAdminAuth({
    u_admin: { role: 'tenant_admin', tenantId: 'org_studio' },
    u_member1: { role: 'standard_user', tenantId: 'org_studio' },
    u_member2: { role: 'standard_user', tenantId: 'org_studio' },
  });
  const audit = createMockAuditService();

  const updateRoleHandler = createUpdateMemberRoleHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getAuditLogService: () => audit.service,
  });
  const removeMemberHandler = createRemoveMemberHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getAuditLogService: () => audit.service,
  });

  // 1. Update member1 role to tenant_admin
  const roleReq: any = {
    params: { tenantId: 'org_studio', uid: 'u_member1' },
    body: { role: 'tenant_admin', crudPermissions: ['read:parcels'] },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'u_admin', email: 'admin@studio.test' },
      identity: { uid: 'u_admin', email: 'admin@studio.test', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_studio' },
    },
  };
  const roleRes = createMockRes();
  await updateRoleHandler(roleReq as AuthedRequest, roleRes.res, () => {});
  assert.equal(roleRes.getStatus(), 200);
  assert.equal(getCol('users').get('u_member1')?.role, 'tenant_admin');
  assert.equal(getCol('user_profiles').get('u_member1')?.role, 'tenant_admin');
  assert.equal(claimsByUid.get('u_member1')?.role, 'tenant_admin');
  assert.ok(revokedUids.includes('u_member1'));

  // Before removal, 3 active seats exceeds free plan limit (2 seats max)
  assert.ok(getCol('tenants').get('org_studio')!.currentUsers > PLAN_CATALOG.free.maxUsers);

  // 2. Remove member2 to free up a seat for plan downgrade
  const removeReq: any = {
    params: { tenantId: 'org_studio', uid: 'u_member2' },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'u_admin', email: 'admin@studio.test' },
      identity: { uid: 'u_admin', email: 'admin@studio.test', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_studio' },
    },
  };
  const removeRes = createMockRes();
  await removeMemberHandler(removeReq as AuthedRequest, removeRes.res, () => {});

  assert.equal(removeRes.getStatus(), 200);
  assert.equal(removeRes.getBody().currentUsers, 2);

  // Verify Firestore users + user_profiles cleared
  assert.equal(getCol('users').get('u_member2')?.tenantId, null);
  assert.equal(getCol('users').get('u_member2')?.role, null);
  assert.equal(getCol('user_profiles').get('u_member2')?.tenantId, null);
  assert.equal(getCol('user_profiles').get('u_member2')?.role, null);

  // Verify Auth claims cleared and refresh tokens revoked
  assert.equal(claimsByUid.get('u_member2')?.tenantId, undefined);
  assert.equal(claimsByUid.get('u_member2')?.role, undefined);
  assert.ok(revokedUids.includes('u_member2'));

  // Verify currentUsers decremented to 2 -> plan downgrade to free (maxUsers: 2) is now unblocked!
  assert.equal(getCol('tenants').get('org_studio')?.currentUsers, 2);
  assert.ok(getCol('tenants').get('org_studio')!.currentUsers <= PLAN_CATALOG.free.maxUsers);

  // Verify audit logs recorded both role.change and tenant.member.removed
  assert.deepEqual(
    audit.events.map((e) => e.action),
    ['role.change', 'tenant.member.removed'],
  );
});

test('Member lifecycle endpoints enforce tenant scoping, self-removal guard, last-admin guard, and super_admin protection', async () => {
  const { db } = createTransactionalMockFirestore({
    tenants: {
      org_alpha: { id: 'org_alpha', tenantId: 'org_alpha', ownerId: 'u_alpha_admin', currentUsers: 2, maxUsers: 5, status: 'active' },
      org_beta: { id: 'org_beta', tenantId: 'org_beta', ownerId: 'u_beta_admin', currentUsers: 1, maxUsers: 5, status: 'active' },
    },
    users: {
      u_alpha_admin: { uid: 'u_alpha_admin', role: 'tenant_admin', tenantId: 'org_alpha' },
      u_alpha_user: { uid: 'u_alpha_user', role: 'standard_user', tenantId: 'org_alpha' },
      u_beta_admin: { uid: 'u_beta_admin', role: 'tenant_admin', tenantId: 'org_beta' },
    },
    user_profiles: {
      u_alpha_admin: { uid: 'u_alpha_admin', role: 'tenant_admin', tenantId: 'org_alpha' },
      u_alpha_user: { uid: 'u_alpha_user', role: 'standard_user', tenantId: 'org_alpha' },
      u_beta_admin: { uid: 'u_beta_admin', role: 'tenant_admin', tenantId: 'org_beta' },
    },
  });

  const { adminAuth } = createMockAdminAuth({
    u_alpha_admin: { role: 'tenant_admin', tenantId: 'org_alpha' },
    u_alpha_user: { role: 'standard_user', tenantId: 'org_alpha' },
    u_beta_admin: { role: 'tenant_admin', tenantId: 'org_beta' },
  });

  const updateRoleHandler = createUpdateMemberRoleHandler({ getDb: () => db, getAdminAuth: () => adminAuth as any });
  const removeMemberHandler = createRemoveMemberHandler({ getDb: () => db, getAdminAuth: () => adminAuth as any });

  // 1. Self-removal rejected (409)
  const selfRemoveRes = createMockRes();
  await removeMemberHandler(
    {
      params: { tenantId: 'org_alpha', uid: 'u_alpha_admin' },
      auth: {
        decodedToken: { uid: 'u_alpha_admin' },
        identity: { uid: 'u_alpha_admin', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_alpha' },
      },
    } as any,
    selfRemoveRes.res,
    () => {},
  );
  assert.equal(selfRemoveRes.getStatus(), 409);
  assert.equal(selfRemoveRes.getBody().code, 'SELF_REMOVAL_FORBIDDEN');

  // 2. Last-admin demotion rejected (409)
  const lastAdminDemoteRes = createMockRes();
  await updateRoleHandler(
    {
      params: { tenantId: 'org_alpha', uid: 'u_alpha_admin' },
      body: { role: 'standard_user' },
      auth: {
        decodedToken: { uid: 'u_alpha_admin' },
        identity: { uid: 'u_alpha_admin', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_alpha' },
      },
    } as any,
    lastAdminDemoteRes.res,
    () => {},
  );
  assert.equal(lastAdminDemoteRes.getStatus(), 409);
  assert.equal(lastAdminDemoteRes.getBody().code, 'LAST_ADMIN_FORBIDDEN');

  // 3. Last-admin removal by super_admin rejected (409)
  const lastAdminRemoveRes = createMockRes();
  await removeMemberHandler(
    {
      params: { tenantId: 'org_beta', uid: 'u_beta_admin' },
      auth: {
        decodedToken: { uid: 'u_platform_super' },
        identity: { uid: 'u_platform_super', role: 'super_admin', isSuperAdmin: true, tenantId: null },
      },
    } as any,
    lastAdminRemoveRes.res,
    () => {},
  );
  assert.equal(lastAdminRemoveRes.getStatus(), 409);
  assert.equal(lastAdminRemoveRes.getBody().code, 'LAST_ADMIN_FORBIDDEN');

  // 4. Cross-tenant removal by org_alpha admin targeting org_beta rejected (403)
  const crossTenantRes = createMockRes();
  await removeMemberHandler(
    {
      params: { tenantId: 'org_beta', uid: 'u_beta_admin' },
      auth: {
        decodedToken: { uid: 'u_alpha_admin' },
        identity: { uid: 'u_alpha_admin', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_alpha' },
      },
    } as any,
    crossTenantRes.res,
    () => {},
  );
  assert.equal(crossTenantRes.getStatus(), 403);

  // 5. tenant_admin attempting to promote member to super_admin rejected (403)
  const escalateRes = createMockRes();
  await updateRoleHandler(
    {
      params: { tenantId: 'org_alpha', uid: 'u_alpha_user' },
      body: { role: 'super_admin' },
      auth: {
        decodedToken: { uid: 'u_alpha_admin' },
        identity: { uid: 'u_alpha_admin', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'org_alpha' },
      },
    } as any,
    escalateRes.res,
    () => {},
  );
  assert.equal(escalateRes.getStatus(), 403);
});
