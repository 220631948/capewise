/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for POST /api/workspace/auto-provision
 *   (createAutoProvisionWorkspaceHandler). Verifies first-time personal
 *   workspace creation, idempotency across repeated calls, existing-tenant
 *   preservation, super_admin preservation, and fail-closed 500 behavior.
 *
 * RESPONSIBILITIES:
 *   - Test new tenantless user receives personal tenant doc, tenant_admin claims,
 *     both users/{uid} and user_profiles/{uid} records, and a custom token
 *   - Test calling auto-provision twice for the same user returns the original
 *     tenantId and creates only one tenant document
 *   - Test caller with existing tenantId in custom claims or Firestore returns
 *     existing tenantId without creating a tenant or overwriting claims
 *   - Test super_admin caller claims are never overwritten
 *   - Test fail-closed 500 when Firebase Admin or DB is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test runner suite (tsx --test) with in-memory mocks;
 *   requires no live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createInMemoryFirestore
 *   - createMockRes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./workspaceProvisioningRoutes.ts
 *
 * DATA FLOW:
 *   Input: Mock AuthedRequest + injected in-memory Firestore/Auth Admin deps
 *   Output: TAP test assertions on HTTP status, JSON body, Firestore docs, and claims
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created test suite for personal workspace auto-provisioning.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or emulator dependencies.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutoProvisionWorkspaceHandler } from './workspaceProvisioningRoutes.ts';

function createInMemoryFirestore(initial: Record<string, Record<string, Record<string, unknown>>> = {}) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    tenants: { ...(initial.tenants || {}) },
    users: { ...(initial.users || {}) },
    user_profiles: { ...(initial.user_profiles || {}) },
  };
  let tenantSetCount = 0;

  return {
    store,
    getTenantSetCount: () => tenantSetCount,
    collection(name: string) {
      if (!store[name]) store[name] = {};
      return {
        doc(id: string) {
          return {
            async get() {
              const data = store[name][id];
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (name === 'tenants') tenantSetCount += 1;
              if (opts?.merge && store[name][id]) {
                store[name][id] = { ...store[name][id], ...payload };
              } else {
                store[name][id] = { ...payload };
              }
            },
          };
        },
      };
    },
  };
}

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

test('auto-provision creates personal tenant, sets tenant_admin claims, writes users and user_profiles, and returns customToken', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;
  let savedClaims: Record<string, unknown> | null = null;
  let customTokenCalls = 0;

  const adminApp = {
    auth: () => ({
      async getUser(_uid: string) {
        return { customClaims: undefined };
      },
      async setCustomUserClaims(_uid: string, claims: Record<string, unknown>) {
        setClaimsCalls += 1;
        savedClaims = claims;
      },
      async createCustomToken(uid: string, claims: Record<string, unknown>) {
        customTokenCalls += 1;
        return `custom_token_${uid}_${claims.tenantId}`;
      },
    }),
  };

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: { uid: 'user-solo-1', email: 'alex@capewise.test', name: 'Alex' },
      identity: { uid: 'user-solo-1', email: 'alex@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  const body = mockRes.getBody();
  assert.equal(body.provisioned, true);
  assert.equal(body.tenantId, 'tenant_personal_user-solo-1');
  assert.equal(body.tenantName, "Alex's Workspace");
  assert.equal(body.customToken, 'custom_token_user-solo-1_tenant_personal_user-solo-1');

  assert.equal(setClaimsCalls, 1);
  assert.deepEqual(savedClaims, {
    role: 'tenant_admin',
    tenantId: 'tenant_personal_user-solo-1',
  });
  assert.equal(customTokenCalls, 1);

  assert.equal(Object.keys(db.store.tenants).length, 1);
  assert.equal(db.store.tenants['tenant_personal_user-solo-1'].status, 'active');
  assert.equal(db.store.tenants['tenant_personal_user-solo-1'].ownerUid, 'user-solo-1');
  assert.equal(db.store.users['user-solo-1'].tenantId, 'tenant_personal_user-solo-1');
  assert.equal(db.store.users['user-solo-1'].role, 'tenant_admin');
  assert.equal(db.store.user_profiles['user-solo-1'].tenantId, 'tenant_personal_user-solo-1');
  assert.equal(db.store.user_profiles['user-solo-1'].role, 'tenant_admin');
});

test('auto-provision is idempotent: calling twice returns original personal tenantId and creates only one tenant document', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;
  let storedAuthClaims: Record<string, unknown> | undefined;

  const adminApp = {
    auth: () => ({
      async getUser(_uid: string) {
        return { customClaims: storedAuthClaims };
      },
      async setCustomUserClaims(_uid: string, claims: Record<string, unknown>) {
        setClaimsCalls += 1;
        storedAuthClaims = claims;
      },
      async createCustomToken(uid: string, claims: Record<string, unknown>) {
        return `custom_token_${uid}_${claims.tenantId}`;
      },
    }),
  };

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: { uid: 'user-idemp-2', email: 'sam@capewise.test' },
      identity: { uid: 'user-idemp-2', email: 'sam@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };

  const firstRes = createMockRes();
  await handler(req, firstRes.res, () => {});
  assert.equal(firstRes.getBody().provisioned, true);
  const originalTenantId = firstRes.getBody().tenantId;

  const secondRes = createMockRes();
  await handler(req, secondRes.res, () => {});
  assert.equal(secondRes.getStatus(), 200);
  assert.equal(secondRes.getBody().provisioned, false);
  assert.equal(secondRes.getBody().tenantId, originalTenantId);
  assert.equal(secondRes.getBody().customToken, undefined);

  assert.equal(db.getTenantSetCount(), 1);
  assert.equal(Object.keys(db.store.tenants).length, 1);
  assert.equal(setClaimsCalls, 1);
});

test('auto-provision preserves existing tenantId from custom claims without creating tenant or overwriting claims', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;

  const adminApp = {
    auth: () => ({
      async getUser() {
        return { customClaims: { role: 'standard_user', tenantId: 'tenant_existing_org' } };
      },
      async setCustomUserClaims() {
        setClaimsCalls += 1;
      },
      async createCustomToken() {
        throw new Error('should not mint token for existing tenant');
      },
    }),
  };

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: { uid: 'user-existing-3', email: 'member@org.test', role: 'standard_user', tenantId: 'tenant_existing_org' },
      identity: { uid: 'user-existing-3', email: 'member@org.test', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant_existing_org' },
    },
  };
  const mockRes = createMockRes();

  await handler(req, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_existing_org');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(setClaimsCalls, 0);
});

test('auto-provision preserves existing tenantId from Firestore profile without overwriting claims', async () => {
  const db = createInMemoryFirestore({
    user_profiles: {
      'user-fs-4': { uid: 'user-fs-4', tenantId: 'tenant_from_firestore', role: 'standard_user' },
    },
  });
  let setClaimsCalls = 0;

  const adminApp = {
    auth: () => ({
      async getUser() {
        return { customClaims: {} };
      },
      async setCustomUserClaims() {
        setClaimsCalls += 1;
      },
      async createCustomToken() {
        throw new Error('should not mint token');
      },
    }),
  };

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: { uid: 'user-fs-4', email: 'fs@org.test' },
      identity: { uid: 'user-fs-4', email: 'fs@org.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_from_firestore');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(setClaimsCalls, 0);
});

test('auto-provision never overwrites super_admin claims', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;

  const adminApp = {
    auth: () => ({
      async getUser() {
        return { customClaims: { role: 'super_admin', superadmin: true } };
      },
      async setCustomUserClaims() {
        setClaimsCalls += 1;
      },
      async createCustomToken() {
        throw new Error('should not mint token');
      },
    }),
  };

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: { uid: 'super-1', email: 'admin@capewise.test', role: 'super_admin', superadmin: true },
      identity: { uid: 'super-1', email: 'admin@capewise.test', role: 'super_admin', isSuperAdmin: true, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(setClaimsCalls, 0);
  assert.equal(db.getTenantSetCount(), 0);
});

test('auto-provision fails closed with 500 when Firebase Admin or DB is unavailable', async () => {
  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => null,
    getAdminApp: () => null,
  });

  const mockRes = createMockRes();
  await handler({ auth: { decodedToken: { uid: 'u1' }, identity: {} } } as any, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 500);
  assert.match(mockRes.getBody().error, /not initialized/i);
});
