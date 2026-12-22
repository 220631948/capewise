/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.test.ts
 * PURPOSE:
 *   Unit tests for POST /api/provision-personal-workspace verifying strict
 *   per-uid idempotency, Firestore writes (tenants, users, user_profiles),
 *   custom claim assignment, role preservation, and fail-closed behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify first call provisions personal_{uid} tenant, writes users/{uid}
 *     and user_profiles/{uid} with workspaceType: 'personal', sets claims,
 *     and returns a customToken.
 *   - Verify repeat calls for the same uid return the existing tenantId
 *     without creating a second tenant document.
 *   - Verify existing organization tenants and super_admin roles are preserved.
 *   - Verify 500 fail-closed response when Firebase Admin or DB is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Behavioral test suite for src/server/routes/workspaceProvisioningRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - createMockFirestore / createMockAdminApp test harnesses
 *   - node:test assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./workspaceProvisioningRoutes.ts
 *
 * DATA FLOW:
 *   Input: Mock AuthedRequest + in-memory Firestore/Auth Admin harness
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created alongside workspaceProvisioningRoutes.ts.
 *
 * AI AGENT NOTES:
 *   - Pure in-memory unit tests; no live Firebase credentials or network calls.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvisionPersonalWorkspaceHandler } from './workspaceProvisioningRoutes.ts';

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

function createMockAdminApp(initialClaims: Record<string, Record<string, unknown>> = {}) {
  const claimsByUid = new Map<string, Record<string, unknown>>(Object.entries(initialClaims));
  const setCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];

  const adminApp = {
    auth() {
      return {
        async getUser(uid: string) {
          return { uid, customClaims: claimsByUid.get(uid) };
        },
        async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
          claimsByUid.set(uid, { ...claims });
          setCalls.push({ uid, claims: { ...claims } });
        },
        async createCustomToken(uid: string, claims: Record<string, unknown>) {
          return `mock-custom-token:${uid}:${String(claims.tenantId || '')}`;
        },
      };
    },
  };

  return { adminApp, claimsByUid, setCalls };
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
  return { res, getStatus: () => statusCode, getBody: () => body };
}

test('provisions a personal workspace on first call and writes tenants, users, user_profiles, and custom claims', async () => {
  const { db, getCollection } = createMockFirestore();
  const { adminApp, claimsByUid } = createMockAdminApp();
  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: {
        uid: 'uid_solo_1',
        email: 'analyst@capetown.example',
        name: 'Amina Patel',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();

  await handler(req, res, () => {});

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
  const { adminApp } = createMockAdminApp();
  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: {
        uid: 'uid_retry_2',
        email: 'retry@capetown.example',
      },
    },
  };

  const first = createMockRes();
  await handler(req, first.res, () => {});
  assert.equal(first.getStatus(), 200);
  assert.equal(first.getBody().alreadyExisted, false);

  const second = createMockRes();
  await handler(req, second.res, () => {});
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

  const { adminApp, claimsByUid } = createMockAdminApp({
    uid_super_3: {
      role: 'super_admin',
      tenantId: 'tenant_firm_99',
      superadmin: true,
      plan: 'enterprise',
    },
  });

  const handler = createProvisionPersonalWorkspaceHandler({
    getDb: () => db,
    getAdminApp: () => adminApp,
  });

  const req: any = {
    auth: {
      decodedToken: {
        uid: 'uid_super_3',
        email: 'super@capewise.example',
      },
    },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req, res, () => {});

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
    getAdminApp: () => null,
  });

  const req: any = {
    auth: { decodedToken: { uid: 'uid_uninit' } },
  };
  const { res, getStatus, getBody } = createMockRes();
  await handler(req, res, () => {});

  assert.equal(getStatus(), 500);
  assert.equal(getBody().error, 'Firebase Admin not initialized');
});
