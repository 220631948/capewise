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
 *     roles are preserved without overwriting, downgrading, or promoting
 *     standard_user members to tenant_admin.
 *   - Verify fail-closed HTTP 500 when Firebase Admin or Firestore is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test runner suite (tsx --test) with one shared in-memory
 *   Firestore and Admin Auth harness; requires no live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createInMemoryFirestore / createMockAdminAuth / createMockRes harnesses
 *   - node:test assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express
 *   - ./workspaceProvisioningRoutes.ts
 *
 * DATA FLOW:
 *   Input: Mock AuthedRequest + injected in-memory Firestore/Auth Admin deps
 *   Output: TAP test assertions on HTTP status, JSON body, Firestore docs, and claims
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Unified test suite onto one in-memory Firestore + typed Admin Auth
 *     harness for the single canonical createAutoProvisionWorkspaceHandler,
 *     including HTTP regression coverage verifying organization standard_user
 *     members are never promoted to tenant_admin.
 *
 * AI AGENT NOTES:
 *   - Pure in-memory unit tests; no live Firebase credentials or network calls.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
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
      return `custom_token_${uid}_${String(claims.tenantId || '')}`;
    },
  };

  return {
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

test('auto-provision creates personal tenant, sets tenant_admin claims, writes users and user_profiles, and returns customToken', async () => {
  const db = createInMemoryFirestore();
  const { adminAuth, claimsByUid, setCalls, customTokenCalls } = createMockAdminAuth();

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

  assert.equal(setCalls.length, 1);
  assert.deepEqual(claimsByUid.get('user-solo-1'), {
    role: 'tenant_admin',
    tenantId: 'tenant_personal_user-solo-1',
  });
  assert.equal(customTokenCalls.length, 1);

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
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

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
  assert.equal(setCalls.length, 1);
  assert.equal(customTokenCalls.length, 1);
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
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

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

test('auto-provision detects existing tenant_personal_{uid} tenant document without creating a duplicate tenant', async () => {
  const db = createInMemoryFirestore({
    tenants: {
      tenant_personal_uid_canon_1: {
        id: 'tenant_personal_uid_canon_1',
        tenantId: 'tenant_personal_uid_canon_1',
        name: "Canonical User's Workspace",
        workspaceType: 'personal',
        ownerUid: 'uid_canon_1',
        status: 'active',
      },
    },
  });
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth();

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'uid_canon_1', email: 'canon@capewise.test' },
      identity: { uid: 'uid_canon_1', email: 'canon@capewise.test', role: null, isSuperAdmin: false, tenantId: null },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_personal_uid_canon_1');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(Object.keys(db.store.tenants).length, 1);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
});

test('auto-provision preserves existing organization tenantId from custom claims without creating tenant or promoting standard_user', async () => {
  const db = createInMemoryFirestore();
  const { adminAuth, claimsByUid, setCalls, customTokenCalls } = createMockAdminAuth({
    'user-existing-3': { role: 'standard_user', tenantId: 'tenant_existing_org' },
  });

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
  });

  const req: unknown = {
    auth: {
      decodedToken: { uid: 'user-existing-3', email: 'member@org.test', role: 'standard_user', tenantId: 'tenant_existing_org' },
      identity: { uid: 'user-existing-3', email: 'member@org.test', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant_existing_org' },
    },
  };
  const mockRes = createMockRes();

  await handler(req as unknown as AuthedRequest, mockRes.res, () => {});

  assert.equal(mockRes.getStatus(), 200);
  assert.equal(mockRes.getBody().provisioned, false);
  assert.equal(mockRes.getBody().tenantId, 'tenant_existing_org');
  assert.equal(db.getTenantSetCount(), 0);
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.deepEqual(claimsByUid.get('user-existing-3'), {
    role: 'standard_user',
    tenantId: 'tenant_existing_org',
  });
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
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth({
    'user-fs-4': {},
  });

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
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(db.store.users['user-fs-4'].role, 'standard_user');
  assert.equal(db.store.user_profiles['user-fs-4'].role, 'standard_user');
});

test('HTTP POST /api/workspace/auto-provision keeps seeded org_acme standard_user at standard_user without promoting to tenant_admin', async () => {
  const db = createInMemoryFirestore({
    tenants: {
      org_acme: {
        id: 'org_acme',
        tenantId: 'org_acme',
        name: 'Acme Properties',
        workspaceType: 'organization',
        status: 'active',
      },
    },
    users: {
      u_standard_1: {
        uid: 'u_standard_1',
        email: 'u_standard_1@acme.example',
        role: 'standard_user',
        tenantId: 'org_acme',
        workspaceType: 'organization',
        isSuperAdmin: false,
      },
    },
  });

  const { adminAuth, claimsByUid, setCalls, customTokenCalls } = createMockAdminAuth({
    u_standard_1: { role: 'standard_user', tenantId: 'org_acme' },
  });

  const app = express();
  app.use(express.json());
  app.post(
    '/api/workspace/auto-provision',
    (req: any, _res, next) => {
      req.auth = {
        decodedToken: {
          uid: 'u_standard_1',
          email: 'u_standard_1@acme.example',
          role: 'standard_user',
          tenantId: 'org_acme',
        },
        identity: {
          uid: 'u_standard_1',
          email: 'u_standard_1@acme.example',
          role: 'standard_user',
          isSuperAdmin: false,
          tenantId: 'org_acme',
        },
      };
      next();
    },
    createAutoProvisionWorkspaceHandler({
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
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/workspace/auto-provision`, {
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
    assert.equal(body.provisioned, false);
    assert.equal(claimsByUid.get('u_standard_1')?.role, 'standard_user');
    assert.equal(db.store.users['u_standard_1']?.role, 'standard_user');
    assert.equal(setCalls.length, 0);
    assert.equal(customTokenCalls.length, 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('auto-provision preserves super_admin claims and organization tenantId without downgrading', async () => {
  const db = createInMemoryFirestore({
    tenants: {
      tenant_firm_99: {
        id: 'tenant_firm_99',
        tenantId: 'tenant_firm_99',
        name: 'Table Bay Valuers',
        workspaceType: 'organization',
        status: 'active',
      },
    },
    users: {
      'super-1': {
        uid: 'super-1',
        email: 'admin@capewise.test',
        role: 'super_admin',
        tenantId: 'tenant_firm_99',
        workspaceType: 'organization',
        isSuperAdmin: true,
      },
    },
  });
  const { adminAuth, claimsByUid, setCalls, customTokenCalls } = createMockAdminAuth({
    'super-1': { role: 'super_admin', tenantId: 'tenant_firm_99', superadmin: true, plan: 'enterprise' },
  });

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
  assert.equal(setCalls.length, 0);
  assert.equal(customTokenCalls.length, 0);
  assert.equal(db.getTenantSetCount(), 0);
  assert.deepEqual(claimsByUid.get('super-1'), {
    role: 'super_admin',
    tenantId: 'tenant_firm_99',
    superadmin: true,
    plan: 'enterprise',
  });
});

test('auto-provision never overwrites tenantless super_admin claims', async () => {
  const db = createInMemoryFirestore();
  const { adminAuth, setCalls, customTokenCalls } = createMockAdminAuth({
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
