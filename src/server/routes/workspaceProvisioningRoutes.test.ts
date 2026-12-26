/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for the canonical personal workspace provisioning
 *   handler: POST /api/workspace/auto-provision
 *   (createAutoProvisionWorkspaceHandler). Verifies strict per-uid
 *   idempotency, Firestore writes (tenants, users, user_profiles), custom
 *   claim assignment, legacy personal_{uid} compatibility, organization and
 *   super_admin role preservation, and fail-closed 500 behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify first-time provisioning creates tenant_personal_{uid}, writes
 *     users and user_profiles, sets tenant_admin claims, and returns customToken.
 *   - Verify repeat calls are idempotent and create zero duplicate tenants.
 *   - Verify existing legacy personal_{uid} and tenant_personal_{uid} tenant
 *     documents are detected without creating duplicate tenants.
 *   - Verify existing organization tenancy (claims or Firestore) and super_admin
 *     roles are preserved without overwriting or downgrading.
 *   - Verify fail-closed HTTP 500 when Firebase Admin or Firestore is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test runner suite (tsx --test) with one shared in-memory
 *   Firestore and Admin Auth harness; requires no live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createInMemoryFirestore / createMockAdminApp / createMockRes harnesses
 *   - node:test assertions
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
 *   - 2026-12-26: Added regression tests for createRegisterTenantHandler (POST /api/register-tenant)
 *     covering bound standard_user/tenant_admin/partial-profile/auth-claim accounts, super_admin
 *     blocking, unbound onboarding, cryptographic tenant IDs, and concurrent request atomicity.
 *   - 2026-12-21: Unified test coverage for both personal workspace provisioning handlers.
 *   - 2026-12-24: Added regression tests verifying organization standard_user and
 *     missing-role members retain standard_user and never self-promote to tenant_admin.
 *
 * AI AGENT NOTES:
 *   - Pure in-memory unit tests; no live Firebase credentials or network calls.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Response } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createProvisionPersonalWorkspaceHandler,
  createAutoProvisionWorkspaceHandler,
  createRegisterTenantHandler,
} from './workspaceProvisioningRoutes.ts';

function createMockFirestore() {
  const store = new Map<string, Map<string, Record<string, any>>>();

  const getCollection = (name: string) => {
    if (!store.has(name)) {
      store.set(name, new Map());
    }
    return store.get(name)!;
  };

  const db = {
    collection(name: string) {
      const col = getCollection(name);
      return {
        doc(id: string) {
          return {
            async get() {
              const data = col.get(id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload: Record<string, any>, opts?: { merge?: boolean }) {
              if (opts?.merge && col.has(id)) {
                col.set(id, { ...col.get(id)!, ...payload });
              } else {
                col.set(id, { ...payload });
              }
            },
          };
        },
      };
    },
  };

  return { db, store, getCollection };
}

function createMockAdminAuth(initialClaims: Record<string, Record<string, unknown>> = {}) {
  const claimsByUid = new Map<string, Record<string, unknown>>(Object.entries(initialClaims));
  const setCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const customTokenCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];

  const adminAuth = {
    async getUser(uid: string) {
      return { uid, customClaims: claimsByUid.get(uid) };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      claimsByUid.set(uid, { ...claims });
      setCalls.push({ uid, claims: { ...claims } });
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      customTokenCalls.push({ uid, claims: { ...claims } });
      return `mock-custom-token:${uid}:${String(claims.tenantId || '')}`;
    },
  };

  return { adminAuth, claimsByUid, setCalls, customTokenCalls };
}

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

function createMockAdminApp(initialClaims: Record<string, Record<string, unknown>> = {}) {
  const claimsByUid = new Map<string, Record<string, unknown>>(Object.entries(initialClaims));
  const setCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const customTokenCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];

  const adminAuth = {
    async getUser(uid: string) {
      return { uid, customClaims: claimsByUid.get(uid) };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      claimsByUid.set(uid, { ...claims });
      setCalls.push({ uid, claims: { ...claims } });
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      customTokenCalls.push({ uid, claims: { ...claims } });
      return `custom_token_${uid}_${String(claims.tenantId || '')}`;
    },
  };

  return {
    adminApp: { auth: () => adminAuth },
    adminAuth,
    claimsByUid,
    setCalls,
    customTokenCalls,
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

test('provisions a personal workspace on first call and writes tenants, users, user_profiles, and custom claims', async () => {
  const { db, getCollection } = createMockFirestore();
  const { adminAuth, claimsByUid } = createMockAdminAuth();
  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: {
        uid: 'uid_solo_1',
        email: 'analyst@capetown.example',
        name: 'Amina Patel',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 200);
  const body = getBody();
  assert.equal(body.tenantId, 'personal_uid_solo_1');
  assert.equal(body.workspaceType, 'personal');
  assert.equal(body.alreadyExisted, false);
  assert.equal(body.customToken, 'mock-custom-token:uid_solo_1:personal_uid_solo_1');

  const tenants = getCollection('tenants');
  assert.equal(tenants.size, 1);
  const tenantDoc = tenants.get('personal_uid_solo_1');
  assert.ok(tenantDoc);
  assert.equal(tenantDoc.workspaceType, 'personal');
  assert.equal(tenantDoc.ownerId, 'uid_solo_1');
  assert.equal(tenantDoc.name, "Amina Patel's Workspace");

  const userDoc = getCollection('users').get('uid_solo_1');
  assert.ok(userDoc);
  assert.equal(userDoc.tenantId, 'personal_uid_solo_1');
  assert.equal(userDoc.workspaceType, 'personal');
  assert.equal(userDoc.role, 'tenant_admin');

  const profileDoc = getCollection('user_profiles').get('uid_solo_1');
  assert.ok(profileDoc);
  assert.equal(profileDoc.tenantId, 'personal_uid_solo_1');
  assert.equal(profileDoc.workspaceType, 'personal');
  assert.equal(profileDoc.role, 'tenant_admin');

  assert.deepEqual(claimsByUid.get('uid_solo_1'), {
    role: 'tenant_admin',
    tenantId: 'personal_uid_solo_1',
  });
});

test('is strictly idempotent across repeat calls for the same uid without creating duplicate tenant documents', async () => {
  const { db, getCollection } = createMockFirestore();
  const { adminAuth } = createMockAdminAuth();
  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: {
        uid: 'uid_retry_2',
        email: 'retry@capetown.example',
      },
    },
  };

  const first = createMockRes();
  await handler(req as unknown as AuthedRequest, first.res, () => {});
  assert.equal(first.getStatus(), 200);
  assert.equal(first.getBody().alreadyExisted, false);

  const second = createMockRes();
  await handler(req as unknown as AuthedRequest, second.res, () => {});
  assert.equal(second.getStatus(), 200);
  assert.equal(second.getBody().alreadyExisted, true);
  assert.equal(second.getBody().tenantId, first.getBody().tenantId);
  assert.equal(getCollection('tenants').size, 1);
});

test('preserves existing organization tenantId and super_admin role without overwriting or downgrading', async () => {
  const { db, getCollection } = createMockFirestore();
  getCollection('tenants').set('tenant_firm_99', {
    id: 'tenant_firm_99',
    tenantId: 'tenant_firm_99',
    name: 'Table Bay Valuers',
    workspaceType: 'organization',
    status: 'active',
  });
  getCollection('users').set('uid_super_3', {
    uid: 'uid_super_3',
    email: 'super@capewise.example',
    role: 'super_admin',
    tenantId: 'tenant_firm_99',
    workspaceType: 'organization',
    isSuperAdmin: true,
  });

  const { adminAuth, claimsByUid } = createMockAdminAuth({
    uid_super_3: { role: 'super_admin', tenantId: 'tenant_firm_99', superadmin: true, plan: 'enterprise' },
  });

  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: {
        uid: 'uid_super_3',
        email: 'super@capewise.example',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 200);
  assert.equal(getBody().tenantId, 'tenant_firm_99');
  assert.equal(getBody().workspaceType, 'organization');
  assert.equal(getBody().alreadyExisted, true);
  assert.equal(getCollection('tenants').size, 1);
  assert.deepEqual(claimsByUid.get('uid_super_3'), {
    role: 'super_admin',
    tenantId: 'tenant_firm_99',
    superadmin: true,
    plan: 'enterprise',
  });
});

test('fails closed with 500 when Firebase Admin or Firestore DB is unavailable', async () => {
  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => null,
    getAdminAuth: () => null,
  });

  const req: unknown = {
    auth: { decodedToken: { uid: 'uid_uninit' } },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 500);
  assert.equal(getBody().error, 'Firebase Admin not initialized');
});

test('preserves standard_user role for existing organization members without promoting to tenant_admin', async () => {
  const { db, getCollection } = createMockFirestore();
  getCollection('tenants').set('org_acme', {
    id: 'org_acme',
    tenantId: 'org_acme',
    name: 'Acme Properties',
    workspaceType: 'organization',
    status: 'active',
  });
  getCollection('users').set('u_standard_1', {
    uid: 'u_standard_1',
    email: 'member@acme.example',
    role: 'standard_user',
    tenantId: 'org_acme',
    workspaceType: 'organization',
    isSuperAdmin: false,
  });
  getCollection('user_profiles').set('u_standard_1', {
    uid: 'u_standard_1',
    fullName: 'Acme Member',
    role: 'standard_user',
    tenantId: 'org_acme',
    tenantName: 'Acme Properties',
    workspaceType: 'organization',
  });

  const { adminApp, adminAuth, claimsByUid, customTokenCalls } = createMockAdminApp({
    u_standard_1: { role: 'standard_user', tenantId: 'org_acme', plan: 'pro' },
  });

  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    body: {},
    auth: {
      decodedToken: {
        uid: 'u_standard_1',
        email: 'member@acme.example',
        role: 'standard_user',
        tenantId: 'org_acme',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 200);
  assert.equal(getBody().tenantId, 'org_acme');
  assert.equal(getBody().workspaceType, 'organization');
  assert.equal(getBody().alreadyExisted, true);
  assert.equal(getCollection('tenants').size, 1);

  assert.equal(getCollection('users').get('u_standard_1')?.role, 'standard_user');
  assert.equal(getCollection('users').get('u_standard_1')?.tenantId, 'org_acme');
  assert.equal(getCollection('user_profiles').get('u_standard_1')?.role, 'standard_user');
  assert.equal(getCollection('user_profiles').get('u_standard_1')?.tenantId, 'org_acme');

  assert.deepEqual(claimsByUid.get('u_standard_1'), {
    role: 'standard_user',
    tenantId: 'org_acme',
    plan: 'pro',
  });
  assert.equal(customTokenCalls.length, 1);
  assert.deepEqual(customTokenCalls[0], {
    uid: 'u_standard_1',
    claims: {
      role: 'standard_user',
      tenantId: 'org_acme',
      plan: 'pro',
    },
  });
});

test('defaults existing organization member with missing role field to standard_user rather than tenant_admin', async () => {
  const { db, getCollection } = createMockFirestore();
  getCollection('tenants').set('org_acme', {
    id: 'org_acme',
    tenantId: 'org_acme',
    name: 'Acme Properties',
    workspaceType: 'organization',
    status: 'active',
  });
  getCollection('users').set('u_missing_role_1', {
    uid: 'u_missing_role_1',
    email: 'norole@acme.example',
    tenantId: 'org_acme',
    workspaceType: 'organization',
  });

  const { adminApp, adminAuth, claimsByUid, customTokenCalls } = createMockAdminApp({
    u_missing_role_1: { tenantId: 'org_acme', plan: 'starter' },
  });

  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    body: {},
    auth: {
      decodedToken: {
        uid: 'u_missing_role_1',
        email: 'norole@acme.example',
        tenantId: 'org_acme',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 200);
  assert.equal(getBody().tenantId, 'org_acme');
  assert.equal(getBody().workspaceType, 'organization');
  assert.equal(getBody().alreadyExisted, true);

  assert.equal(getCollection('users').get('u_missing_role_1')?.role, 'standard_user');
  assert.equal(getCollection('user_profiles').get('u_missing_role_1')?.role, 'standard_user');
  assert.deepEqual(claimsByUid.get('u_missing_role_1'), {
    role: 'standard_user',
    tenantId: 'org_acme',
    plan: 'starter',
  });
  assert.equal(customTokenCalls.length, 1);
  assert.deepEqual(customTokenCalls[0].claims, {
    role: 'standard_user',
    tenantId: 'org_acme',
    plan: 'starter',
  });
});

test('HTTP POST /api/provision-personal-workspace keeps seeded org_acme standard_user at standard_user', async () => {
  const { db, getCollection } = createMockFirestore();
  getCollection('tenants').set('org_acme', {
    id: 'org_acme',
    tenantId: 'org_acme',
    name: 'Acme Properties',
    workspaceType: 'organization',
    status: 'active',
  });
  getCollection('users').set('u_standard_1', {
    uid: 'u_standard_1',
    email: 'u_standard_1@acme.example',
    role: 'standard_user',
    tenantId: 'org_acme',
    workspaceType: 'organization',
    isSuperAdmin: false,
  });

  const { adminApp, adminAuth, claimsByUid, customTokenCalls } = createMockAdminApp({
    u_standard_1: { role: 'standard_user', tenantId: 'org_acme' },
  });

  const app = express();
  app.use(express.json());
  app.post(
    '/api/provision-personal-workspace',
    (req: any, _res, next) => {
      req.auth = {
        decodedToken: {
          uid: 'u_standard_1',
          email: 'u_standard_1@acme.example',
          role: 'standard_user',
          tenantId: 'org_acme',
        },
      };
      next();
    },
    createProvisionPersonalWorkspaceHandler({
      getDb: () => db,
      getAdminAuth: () => adminAuth as any,
    }),
  );

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/provision-personal-workspace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-id-token',
      },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.tenantId, 'org_acme');
    assert.equal(body.alreadyExisted, true);
    assert.equal(claimsByUid.get('u_standard_1')?.role, 'standard_user');
    assert.equal(getCollection('users').get('u_standard_1')?.role, 'standard_user');
    assert.equal(getCollection('user_profiles').get('u_standard_1')?.role, 'standard_user');
    assert.equal(customTokenCalls[0]?.claims.role, 'standard_user');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('auto-provision creates personal tenant, sets tenant_admin claims, writes users and user_profiles, and returns customToken', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;
  let savedClaims: Record<string, unknown> | null = null;
  let customTokenCalls = 0;

  const adminAuth = {
    async getUser(_uid: string) {
      return {};
    },
    async setCustomUserClaims(_uid: string, claims: Record<string, unknown>) {
      setClaimsCalls += 1;
      savedClaims = claims;
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      customTokenCalls += 1;
      return `custom_token_${uid}_${claims.tenantId}`;
    },
  } as any;

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'user-solo-1', email: 'alex@capewise.test', name: 'Alex' },
      identity: { uid: 'user-solo-1', email: 'alex@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  const body = mockRes.getBody();
  assert.equal(body.provisioned, true);
  assert.equal(body.tenantId, 'tenant_personal_user-solo-1');
  assert.equal(body.tenantName, "Alex's Workspace");
  assert.equal(body.workspaceType, 'personal');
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
  assert.equal(db.store.tenants['tenant_personal_user-solo-1'].workspaceType, 'personal');
  assert.equal(db.store.users['user-solo-1'].tenantId, 'tenant_personal_user-solo-1');
  assert.equal(db.store.users['user-solo-1'].role, 'tenant_admin');
  assert.equal(db.store.user_profiles['user-solo-1'].tenantId, 'tenant_personal_user-solo-1');
  assert.equal(db.store.user_profiles['user-solo-1'].role, 'tenant_admin');
});

test('auto-provision is idempotent: calling twice returns original personal tenantId and creates only one tenant document', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;
  let customTokenCalls = 0;
  let storedAuthClaims: Record<string, unknown> | undefined;

  const adminAuth = {
    async getUser(_uid: string) {
      return { customClaims: storedAuthClaims };
    },
    async setCustomUserClaims(_uid: string, claims: Record<string, unknown>) {
      setClaimsCalls += 1;
      storedAuthClaims = claims;
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      customTokenCalls += 1;
      return `custom_token_${uid}_${claims.tenantId}`;
    },
  } as any;

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'user-idemp-2', email: 'sam@capewise.test' },
      identity: { uid: 'user-idemp-2', email: 'sam@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };

  const firstRes = createMockRes();
  await handler(req as unknown as AuthedRequest, firstRes.res, () => {});
  assert.equal(firstRes.getStatus(), 200);
  assert.equal(firstRes.getBody().provisioned, true);
  const originalTenantId = firstRes.getBody().tenantId;

  const secondRes = createMockRes();
  await handler(req as unknown as AuthedRequest, secondRes.res, () => {});
  assert.equal(secondRes.getStatus(), 200);
  assert.equal(secondRes.getBody().provisioned, false);
  assert.equal(secondRes.getBody().tenantId, originalTenantId);
  assert.equal(secondRes.getBody().customToken, undefined);

  assert.equal(db.getTenantSetCount(), 1);
  assert.equal(Object.keys(db.store.tenants).length, 1);
  assert.equal(setClaimsCalls, 1);
  assert.equal(customTokenCalls, 1);
});

test('auto-provision detects existing legacy personal_{uid} tenant document without creating a duplicate tenant', async () => {
  const db = createInMemoryFirestore({
    tenants: {
      personal_uid_legacy_1: {
        id: 'personal_uid_legacy_1',
        tenantId: 'personal_uid_legacy_1',
        name: "Legacy User's Workspace",
        workspaceType: 'personal',
        ownerId: 'uid_legacy_1',
        status: 'active',
      },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminApp();

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'uid_legacy_1', email: 'legacy@capewise.test' },
      identity: { uid: 'uid_legacy_1', email: 'legacy@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'personal_uid_legacy_1');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(Object.keys(db.store.tenants).length, 1);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
});

test('auto-provision preserves existing organization tenantId from Firestore users and user_profiles without overwriting claims', async () => {
  const db = createInMemoryFirestore({
    users: {
      'user-fs-4': { uid: 'user-fs-4', tenantId: 'tenant_from_firestore', role: 'standard_user', workspaceType: 'organization' },
    },
    user_profiles: {
      'user-fs-4': { uid: 'user-fs-4', tenantId: 'tenant_from_firestore', role: 'standard_user', workspaceType: 'organization' },
    },
  });
  let setClaimsCalls = 0;

  const adminAuth = {
    async getUser() {
      return { customClaims: {} };
    },
    async setCustomUserClaims() {
      setClaimsCalls += 1;
    },
    async createCustomToken() {
      throw new Error('should not mint token');
    },
  } as any;

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'user-fs-4', email: 'fs@org.test' },
      identity: { uid: 'user-fs-4', email: 'fs@org.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_from_firestore');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(setClaimsCalls, 0);
  assert.equal(setClaimsCalls, 0);
});

test('auto-provision never overwrites super_admin claims', async () => {
  const db = createInMemoryFirestore();
  let setClaimsCalls = 0;

  const adminAuth = {
    async getUser() {
      return { customClaims: { role: 'super_admin', superadmin: true } };
    },
    async setCustomUserClaims() {
      setClaimsCalls += 1;
    },
    async createCustomToken() {
      throw new Error('should not mint token');
    },
  } as any;

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'super-1', email: 'admin@capewise.test', role: 'super_admin', superadmin: true },
      identity: { uid: 'super-1', email: 'admin@capewise.test', role: 'super_admin', isSuperAdmin: true, tenantId: 'tenant_firm_99' },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_firm_99');
  assert.equal(setClaimsCalls, 0);
  assert.equal(setClaimsCalls, 0);
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(setClaimsCalls, 0);
});

test('auto-provision never overwrites tenantless super_admin claims', async () => {
  const db = createInMemoryFirestore();
  const { adminApp, adminAuth, setCalls, customTokenCalls } = createMockAdminApp({
    'super-2': { role: 'super_admin', superadmin: true },
  });

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'super-2', email: 'global-admin@capewise.test', role: 'super_admin', superadmin: true },
      identity: { uid: 'super-2', email: 'global-admin@capewise.test', role: 'super_admin', isSuperAdmin: true, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(db.getTenantSetCount(), 0);
});

test('auto-provision fails closed with 500 when Firebase Admin or DB is unavailable', async () => {
  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => null,
    getAdminAuth: () => null,
  });

  const mockRes = createMockRes();
  await handler({ auth: { decodedToken: { uid: 'u1' }, identity: {} } } as any, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 500);
  assert.match(mockRes.getBody().error, /not initialized/i);
});

// =========================================================================
// POST /api/register-tenant (createRegisterTenantHandler) regression tests
// =========================================================================

function createTransactionalMockFirestore(
  initial: Record<string, Record<string, Record<string, unknown>>> = {},
) {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [colName, docs] of Object.entries(initial)) {
    const col = new Map<string, Record<string, unknown>>();
    for (const [docId, data] of Object.entries(docs)) {
      col.set(docId, { ...data });
    }
    store.set(colName, col);
  }

  let writeCount = 0;
  let commitCount = 0;
  let txQueue = Promise.resolve();

  const getCollection = (name: string) => {
    if (!store.has(name)) {
      store.set(name, new Map());
    }
    return store.get(name)!;
  };

  const makeDocRef = (colName: string, id: string) => ({
    __colName: colName,
    __id: id,
    async get() {
      const data = getCollection(colName).get(id);
      return {
        exists: data !== undefined,
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
      const col = getCollection(colName);
      if (opts?.merge && col.has(id)) {
        col.set(id, { ...col.get(id)!, ...payload });
      } else {
        col.set(id, { ...payload });
      }
      writeCount += 1;
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeDocRef(name, id);
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: ReturnType<typeof makeDocRef>) => Promise<{
          exists: boolean;
          data: () => Record<string, unknown> | undefined;
        }>;
        set: (
          ref: ReturnType<typeof makeDocRef>,
          payload: Record<string, unknown>,
          opts?: { merge?: boolean },
        ) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const run = async (): Promise<T> => {
        const staged: Array<{
          colName: string;
          id: string;
          payload: Record<string, unknown>;
          merge: boolean;
        }> = [];

        const tx = {
          async get(ref: ReturnType<typeof makeDocRef>) {
            const data = getCollection(ref.__colName).get(ref.__id);
            return {
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          set(
            ref: ReturnType<typeof makeDocRef>,
            payload: Record<string, unknown>,
            opts?: { merge?: boolean },
          ) {
            staged.push({
              colName: ref.__colName,
              id: ref.__id,
              payload: { ...payload },
              merge: Boolean(opts?.merge),
            });
          },
        };

        const result = await fn(tx);

        for (const op of staged) {
          const col = getCollection(op.colName);
          if (op.merge && col.has(op.id)) {
            col.set(op.id, { ...col.get(op.id)!, ...op.payload });
          } else {
            col.set(op.id, { ...op.payload });
          }
          writeCount += 1;
        }
        commitCount += 1;
        return result;
      };

      const next = txQueue.then(run, run);
      txQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };

  return {
    db,
    getCollection,
    getWriteCount: () => writeCount,
    getCommitCount: () => commitCount,
  };
}

test('register-tenant rejects already-bound standard_user in users/{uid} with 409 and zero writes', async () => {
  const { db, getCollection, getWriteCount, getCommitCount } = createTransactionalMockFirestore({
    users: {
      u_std: { uid: 'u_std', email: 'member@org-a.example', role: 'standard_user', tenantId: 'org_a' },
    },
  });
  const { adminAuth, setCalls, customTokenCalls, claimsByUid } = createMockAdminAuth({
    u_std: { role: 'standard_user', tenantId: 'org_a' },
  });

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Escalated Org' },
    auth: {
      decodedToken: { uid: 'u_std', email: 'member@org-a.example', role: 'standard_user', tenantId: 'org_a' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(getCollection('tenants').size, 0);
  assert.deepEqual(claimsByUid.get('u_std'), { role: 'standard_user', tenantId: 'org_a' });
});

test('register-tenant rejects standard_user bound only in users/{uid} (stale token without tenantId) with 409 and zero writes', async () => {
  const { db, getCollection, getWriteCount, getCommitCount } = createTransactionalMockFirestore({
    users: {
      u_std_firestore: { uid: 'u_std_firestore', role: 'standard_user', tenantId: 'org_a' },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Sneaky Org' },
    auth: {
      decodedToken: { uid: 'u_std_firestore', email: 'member@org-a.example' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(getCollection('tenants').size, 0);
});

test('register-tenant rejects already-bound tenant_admin with 409 and zero writes', async () => {
  const { db, getCollection, getWriteCount, getCommitCount } = createTransactionalMockFirestore({
    users: {
      u_admin: { uid: 'u_admin', role: 'tenant_admin', tenantId: 'org_existing' },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth({
    u_admin: { role: 'tenant_admin', tenantId: 'org_existing' },
  });

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Second Org' },
    auth: {
      decodedToken: { uid: 'u_admin', email: 'admin@org.example', role: 'tenant_admin', tenantId: 'org_existing' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(getCollection('tenants').size, 0);
});

test('register-tenant rejects partial legacy record bound only in user_profiles/{uid} with 409 and zero writes', async () => {
  const { db, getCollection, getWriteCount, getCommitCount } = createTransactionalMockFirestore({
    user_profiles: {
      u_legacy: { uid: 'u_legacy', role: 'standard_user', tenantId: 'org_legacy' },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Override Org' },
    auth: {
      decodedToken: { uid: 'u_legacy', email: 'legacy@org.example' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(getCollection('tenants').size, 0);
});

test('register-tenant rejects super_admin (even without tenantId) with 409 and zero writes', async () => {
  const { db, getCollection, getWriteCount, getCommitCount } = createTransactionalMockFirestore();
  const { adminAuth, setCalls, customTokenCalls, claimsByUid } = createMockAdminAuth({
    u_super: { role: 'super_admin', superadmin: true },
  });

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Super Org' },
    auth: {
      decodedToken: { uid: 'u_super', email: 'root@capewise.example', role: 'super_admin', superadmin: true },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(getCollection('tenants').size, 0);
  assert.deepEqual(claimsByUid.get('u_super'), { role: 'super_admin', superadmin: true });
});

test('register-tenant rejects super_admin stored only in Firestore users/{uid} with 409 and zero writes', async () => {
  const { db, getWriteCount, getCommitCount } = createTransactionalMockFirestore({
    users: {
      u_super_fs: { uid: 'u_super_fs', role: 'super_admin', isSuperAdmin: true },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: 'Super Firestore Org' },
    auth: {
      decodedToken: { uid: 'u_super_fs', email: 'super-fs@capewise.example' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 409);
  assert.equal(getBody().code, 'TENANT_REBIND_FORBIDDEN');
  assert.equal(getWriteCount(), 0);
  assert.equal(getCommitCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
});

test('register-tenant allows an unbound newly signed-up user to register once with cryptographic tenantId', async () => {
  const { db, getCollection, getCommitCount } = createTransactionalMockFirestore();
  const { adminAuth, claimsByUid, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const req: unknown = {
    body: { tenantName: '  Table Mountain Planners  ' },
    auth: {
      decodedToken: { uid: 'u_fresh', email: 'founder@planners.example' },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req as unknown as AuthedRequest, res, () => {});

  assert.equal(getStatus(), 200);
  const body = getBody();
  assert.equal(body.message, 'Tenant registered successfully');
  assert.match(body.tenantId, /^tenant_[0-9a-f]{16}$/);
  assert.equal(body.customToken, `mock-custom-token:u_fresh:${body.tenantId}`);
  assert.equal(getCommitCount(), 1);
  assert.equal(setCalls.length, 1);
  assert.equal(customTokenCalls.length, 1);

  const tenantDoc = getCollection('tenants').get(body.tenantId);
  assert.ok(tenantDoc);
  assert.equal(tenantDoc.name, 'Table Mountain Planners');
  assert.equal(tenantDoc.ownerId, 'u_fresh');
  assert.equal(tenantDoc.workspaceType, 'organization');
  assert.equal(tenantDoc.maxUsers, 50);

  const userDoc = getCollection('users').get('u_fresh');
  assert.ok(userDoc);
  assert.equal(userDoc.role, 'tenant_admin');
  assert.equal(userDoc.tenantId, body.tenantId);
  assert.equal(userDoc.isSuperAdmin, false);

  const profileDoc = getCollection('user_profiles').get('u_fresh');
  assert.ok(profileDoc);
  assert.equal(profileDoc.role, 'tenant_admin');
  assert.equal(profileDoc.tenantId, body.tenantId);
  assert.equal(profileDoc.tenantName, 'Table Mountain Planners');

  assert.deepEqual(claimsByUid.get('u_fresh'), {
    role: 'tenant_admin',
    tenantId: body.tenantId,
  });
});

test('register-tenant prevents concurrent duplicate registration for the same uid', async () => {
  const { db, getCollection, getCommitCount } = createTransactionalMockFirestore();
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const makeReq = (name: string): unknown => ({
    body: { tenantName: name },
    auth: {
      decodedToken: { uid: 'u_race', email: 'race@planners.example' },
    },
  });

  const res1 = createMockRes();
  const res2 = createMockRes();

  await Promise.all([
    handler(makeReq('Race Org One') as unknown as AuthedRequest, res1.res, () => {}),
    handler(makeReq('Race Org Two') as unknown as AuthedRequest, res2.res, () => {}),
  ]);

  const statuses = [res1.getStatus(), res2.getStatus()].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  const rejectedBody = res1.getStatus() === 409 ? res1.getBody() : res2.getBody();
  assert.equal(rejectedBody.code, 'TENANT_REBIND_FORBIDDEN');

  assert.equal(getCollection('tenants').size, 1);
  assert.equal(getCommitCount(), 1);
  assert.equal(setCalls.length, 1);
  assert.equal(customTokenCalls.length, 1);
});

test('register-tenant validates missing/blank tenantName and fails closed when Admin is unavailable', async () => {
  const { db } = createTransactionalMockFirestore();
  const { adminAuth } = createMockAdminAuth();

  const handler = createRegisterTenantHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as unknown as Auth,
  });

  const blankRes = createMockRes();
  await handler(
    { body: { tenantName: '   ' }, auth: { decodedToken: { uid: 'u_blank' } } } as unknown as AuthedRequest,
    blankRes.res,
    () => {},
  );
  assert.equal(blankRes.getStatus(), 400);
  assert.match(blankRes.getBody().error, /tenantName/i);

  const uninitHandler = createRegisterTenantHandler({
    getDb: () => null,
    getAdminAuth: () => null,
  });
  const uninitRes = createMockRes();
  await uninitHandler(
    { body: { tenantName: 'Any Org' }, auth: { decodedToken: { uid: 'u_uninit' } } } as unknown as AuthedRequest,
    uninitRes.res,
    () => {},
  );
  assert.equal(uninitRes.getStatus(), 500);
  assert.match(uninitRes.getBody().error, /not initialized/i);
});
