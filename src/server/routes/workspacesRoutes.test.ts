/**
 * ============================================================
 * FILE: src/server/routes/workspacesRoutes.test.ts
 * PURPOSE:
 *   Security regression and HTTP integration tests for:
 *     - GET /api/workspaces
 *     - GET /api/workspaces/memberships
 *     - POST /api/workspaces/switch
 *     - PATCH /api/workspaces/:tenantId/seats
 *
 * RESPONSIBILITIES:
 *   - Assert unassigned non-super-admins (tenantId: null, undefined, '', whitespace)
 *     receive { success: true, workspaces: [] } with zero Firestore calls (CWE-639)
 *   - Assert assigned non-super-admins fetch only their own tenant document(s) by ID
 *     without scanning the tenants collection
 *   - Assert super-admins receive the live tenant directory up to limit(100)
 *   - Assert GET /api/workspaces/memberships lazily backfills legacy bindings and
 *     returns live currentUsers, maxUsers, and PLAN_CATALOG tier metadata
 *   - Assert POST /api/workspaces/switch mints claims, mirrors users/user_profiles,
 *     records an immutable audit event, and returns 403 for unauthorized targets
 *   - Assert PATCH /api/workspaces/:tenantId/seats allows audited super_admin
 *     overrides, rejects maxUsers < currentUsers with 409, and rejects non-super-admins with 403
 *
 * ARCHITECTURE ROLE:
 *   HTTP-level test for workspacesRoutes.ts, run as part of `npm run test:authz`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import ts from 'typescript';
import {
  createWorkspacesHandler,
  createWorkspaceMembershipsHandler,
  createSwitchWorkspaceHandler,
  createUpdateWorkspaceSeatsHandler,
  type WorkspaceAuditLogger,
  type WorkspacesRouteDependencies,
} from './workspacesRoutes.ts';

type RecordedAuditEvent = Parameters<WorkspaceAuditLogger['logEvent']>[0];
type AdminAuthStub = NonNullable<ReturnType<NonNullable<WorkspacesRouteDependencies['getAdminAuth']>>>;

const realFetch = globalThis.fetch;

interface DbTrace {
  collectionCalls: string[];
  docCalls: string[];
  limitCalls: number[];
  whereCalls: unknown[][];
}

function makeRichFakeDb(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  users?: Record<string, Record<string, unknown>>;
  user_profiles?: Record<string, Record<string, unknown>>;
  tenant_memberships?: Record<string, Record<string, unknown>>;
}) {
  const trace: DbTrace = {
    collectionCalls: [],
    docCalls: [],
    limitCalls: [],
    whereCalls: [],
  };

  const stores: Record<string, Map<string, Record<string, unknown>>> = {
    tenants: new Map(Object.entries(seed?.tenants || {})),
    subscriptions: new Map(Object.entries(seed?.subscriptions || {})),
    users: new Map(Object.entries(seed?.users || {})),
    user_profiles: new Map(Object.entries(seed?.user_profiles || {})),
    tenant_memberships: new Map(Object.entries(seed?.tenant_memberships || {})),
  };

  function getStore(name: string) {
    if (!stores[name]) stores[name] = new Map();
    return stores[name];
  }

  const db = {
    collection(name: string) {
      trace.collectionCalls.push(name);
      const store = getStore(name);
      return {
        doc(id: string) {
          trace.docCalls.push(`${name}/${id}`);
          return {
            async get() {
              const record = store.get(id);
              if (!record) {
                return { exists: false, id, data: () => undefined };
              }
              return { exists: true, id, data: () => ({ ...record }) };
            },
            async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (opts?.merge && store.has(id)) {
                store.set(id, { ...store.get(id)!, ...payload });
              } else {
                store.set(id, { ...payload });
              }
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          trace.whereCalls.push([name, field, op, value]);
          return {
            async get() {
              const docs = Array.from(store.entries())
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
        limit(n: number) {
          trace.limitCalls.push(n);
          return {
            where(...args: unknown[]) {
              trace.whereCalls.push([name, ...args]);
              return this;
            },
            async get() {
              const docs = Array.from(store.entries())
                .slice(0, n)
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
    },
  };

  return { db, stores, trace };
}

function makeFakeAdminAuth(initialClaims?: Record<string, Record<string, unknown>>) {
  const claimsByUid = new Map<string, Record<string, unknown>>(
    Object.entries(initialClaims || {})
  );
  const mintedTokens: Array<{ uid: string; claims: Record<string, unknown> }> = [];

  const adminAuth = {
    async getUser(uid: string) {
      return { uid, customClaims: claimsByUid.get(uid) || {} };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      claimsByUid.set(uid, { ...claims });
    },
    async createCustomToken(uid: string, claims: Record<string, unknown>) {
      mintedTokens.push({ uid, claims: { ...claims } });
      return `custom-token:${uid}:${claims.tenantId}:${claims.role}`;
    },
  };

  return { adminAuth: adminAuth as unknown as AdminAuthStub, claimsByUid, mintedTokens };
}

interface TestIdentity {
  uid?: string;
  email?: string;
  role?: string;
  isSuperAdmin: boolean;
  tenantId: string | null | undefined;
}

async function withServer(
  deps: WorkspacesRouteDependencies,
  identity: TestIdentity,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use((req: express.Request & { auth?: Record<string, unknown> }, _res, next) => {
    const uid = identity.uid ?? 'test-uid';
    const email = identity.email ?? 'test@example.com';
    const role = identity.role ?? (identity.isSuperAdmin ? 'super_admin' : 'standard_user');
    const authIdentity: Record<string, unknown> = {
      role,
      uid,
      email,
      tenantId: identity.tenantId ?? null,
      isSuperAdmin: identity.isSuperAdmin,
      isTenantAdmin: identity.isSuperAdmin || role === 'tenant_admin',
    };
    if (identity.tenantId === undefined) {
      authIdentity.tenantId = undefined;
    }
    req.auth = {
      decodedToken: { uid, email, role },
      identity: authIdentity,
    };
    next();
  });

  app.get('/api/workspaces', createWorkspacesHandler(deps));
  app.get('/api/workspaces/memberships', createWorkspaceMembershipsHandler(deps));
  app.post('/api/workspaces/switch', createSwitchWorkspaceHandler(deps));
  app.patch('/api/workspaces/:tenantId/seats', createUpdateWorkspaceSeatsHandler(deps));

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

const SEEDED_TENANTS = {
  'tenant-alpha': {
    id: 'tenant-alpha',
    name: 'Alpha Corp',
    status: 'active',
    currentUsers: 3,
    maxUsers: 5,
    adminEmail: 'admin@alpha.co.za',
  },
  'tenant-beta': {
    id: 'tenant-beta',
    name: 'Beta LLC',
    status: 'active',
    currentUsers: 6,
    maxUsers: 15,
    adminEmail: 'ops@beta.co.za',
  },
};

const SEEDED_SUBSCRIPTIONS = {
  'tenant-alpha': { tenantId: 'tenant-alpha', planId: 'pro', maxUsers: 5, status: 'active' },
  'tenant-beta': { tenantId: 'tenant-beta', planId: 'team', maxUsers: 15, status: 'active' },
};

// ─── GET /api/workspaces CWE-639 & Directory Tests ────────────────────────────

test('non-super-admin with tenantId: null fails closed with empty list and no Firestore query', async () => {
  const { db, trace } = makeRichFakeDb({ tenants: SEEDED_TENANTS });
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: null }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { success: true, workspaces: [] });
    assert.deepEqual(trace.collectionCalls, []);
    assert.deepEqual(trace.docCalls, []);
    assert.deepEqual(trace.limitCalls, []);
  });
});

test('non-super-admin with undefined, empty, or whitespace-only tenantId fails closed with no Firestore query', async () => {
  for (const tenantId of [undefined, '', '   ', '\t\n']) {
    const { db, trace } = makeRichFakeDb({ tenants: SEEDED_TENANTS });
    await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId }, async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { success: true, workspaces: [] });
      assert.deepEqual(trace.collectionCalls, []);
      assert.deepEqual(trace.docCalls, []);
      assert.deepEqual(trace.limitCalls, []);
    });
  }
});

test('non-super-admin with assigned tenantId fetches only that tenant document directly by ID with live seat metadata', async () => {
  const { db, trace } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
  });
  await withServer(
    { getDb: () => db },
    { isSuperAdmin: false, role: 'tenant_admin', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.workspaces.length, 1);
      assert.equal(body.workspaces[0].id, 'tenant-alpha');
      assert.equal(body.workspaces[0].name, 'Alpha Corp');
      assert.equal(body.workspaces[0].planId, 'pro');
      assert.equal(body.workspaces[0].planName, 'Pro');
      assert.equal(body.workspaces[0].currentUsers, 3);
      assert.equal(body.workspaces[0].maxUsers, 5);
      assert.equal(body.workspaces[0].canOverrideSeats, false);
      // Never scans tenants collection
      assert.deepEqual(trace.limitCalls, []);
      assert.ok(trace.docCalls.includes('tenants/tenant-alpha'));
      assert.ok(!trace.docCalls.includes('tenants/tenant-beta'));
    }
  );
});

test('non-super-admin with nonexistent or deleted tenantId returns empty list without throwing', async () => {
  const { db, trace } = makeRichFakeDb({ tenants: SEEDED_TENANTS });
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: 'tenant-deleted' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { success: true, workspaces: [] });
    assert.ok(trace.docCalls.includes('tenants/tenant-deleted'));
    assert.deepEqual(trace.limitCalls, []);
  });
});

test('non-super-admin tenant document without name falls back to doc.id', async () => {
  const { db } = makeRichFakeDb({
    tenants: {
      'tenant-nameless': { id: 'tenant-nameless', status: 'active' },
    },
  });
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: 'tenant-nameless' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.workspaces[0].id, 'tenant-nameless');
    assert.equal(body.workspaces[0].name, 'tenant-nameless');
  });
});

test('super-admin queries tenants collection up to limit(100) and receives all live tenants with override flag', async () => {
  const { db, trace } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
  });
  await withServer({ getDb: () => db }, { isSuperAdmin: true, tenantId: null }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.workspaces.length, 2);
    assert.equal(body.workspaces[0].id, 'tenant-alpha');
    assert.equal(body.workspaces[0].canOverrideSeats, true);
    assert.equal(body.workspaces[1].id, 'tenant-beta');
    assert.equal(body.workspaces[1].maxUsers, 15);
    assert.deepEqual(trace.limitCalls, [100]);
  });
});

test('returns empty workspaces list when db is null', async () => {
  await withServer({ getDb: () => null }, { isSuperAdmin: false, tenantId: 'tenant-alpha' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { success: true, workspaces: [] });
  });
});

// ─── GET /api/workspaces/memberships Tests ───────────────────────────────────

test('GET /api/workspaces/memberships lazily backfills single-tenant user and returns canSwitch: false', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
    users: {
      'solo-user': {
        uid: 'solo-user',
        email: 'solo@alpha.co.za',
        tenantId: 'tenant-alpha',
        role: 'standard_user',
      },
    },
  });

  await withServer(
    { getDb: () => db },
    { uid: 'solo-user', email: 'solo@alpha.co.za', isSuperAdmin: false, tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/memberships`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.canSwitch, false);
      assert.equal(body.activeTenantId, 'tenant-alpha');
      assert.equal(body.memberships.length, 1);
      assert.equal(body.memberships[0].tenantId, 'tenant-alpha');
      assert.equal(body.memberships[0].tenantName, 'Alpha Corp');
      assert.equal(body.memberships[0].planId, 'pro');
      assert.equal(body.memberships[0].currentUsers, 3);
      assert.equal(body.memberships[0].maxUsers, 5);
      // Verify backfill persisted to tenant_memberships
      assert.ok(stores.tenant_memberships.has('solo-user__tenant-alpha'));
    }
  );
});

test('GET /api/workspaces/memberships returns only active verified memberships for multi-workspace consultant', async () => {
  const { db } = makeRichFakeDb({
    tenants: {
      ...SEEDED_TENANTS,
      'tenant-revoked': { id: 'tenant-revoked', name: 'Revoked Org', status: 'active' },
    },
    subscriptions: SEEDED_SUBSCRIPTIONS,
    tenant_memberships: {
      'consultant-1__tenant-alpha': {
        id: 'consultant-1__tenant-alpha',
        uid: 'consultant-1',
        tenantId: 'tenant-alpha',
        tenantName: 'Alpha Corp',
        role: 'standard_user',
        status: 'active',
      },
      'consultant-1__tenant-beta': {
        id: 'consultant-1__tenant-beta',
        uid: 'consultant-1',
        tenantId: 'tenant-beta',
        tenantName: 'Beta LLC',
        role: 'tenant_admin',
        status: 'active',
      },
      'consultant-1__tenant-revoked': {
        id: 'consultant-1__tenant-revoked',
        uid: 'consultant-1',
        tenantId: 'tenant-revoked',
        tenantName: 'Revoked Org',
        role: 'standard_user',
        status: 'revoked',
      },
    },
  });

  await withServer(
    { getDb: () => db },
    { uid: 'consultant-1', isSuperAdmin: false, tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/memberships`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.canSwitch, true);
      assert.deepEqual(
        body.memberships.map((m: { tenantId: string }) => m.tenantId),
        ['tenant-alpha', 'tenant-beta']
      );
    }
  );
});

// ─── POST /api/workspaces/switch Tests ───────────────────────────────────────

test('POST /api/workspaces/switch switches verified multi-workspace member, mints claims, mirrors profile, and logs audit', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    users: {
      'consultant-1': { uid: 'consultant-1', tenantId: 'tenant-alpha', role: 'standard_user' },
    },
    user_profiles: {
      'consultant-1': { uid: 'consultant-1', tenantId: 'tenant-alpha', tenantName: 'Alpha Corp', role: 'standard_user' },
    },
    tenant_memberships: {
      'consultant-1__tenant-alpha': {
        id: 'consultant-1__tenant-alpha',
        uid: 'consultant-1',
        tenantId: 'tenant-alpha',
        tenantName: 'Alpha Corp',
        role: 'standard_user',
        status: 'active',
      },
      'consultant-1__tenant-beta': {
        id: 'consultant-1__tenant-beta',
        uid: 'consultant-1',
        tenantId: 'tenant-beta',
        tenantName: 'Beta LLC',
        role: 'tenant_admin',
        status: 'active',
      },
    },
  });

  const { adminAuth, claimsByUid, mintedTokens } = makeFakeAdminAuth({
    'consultant-1': { tenantId: 'tenant-alpha', role: 'standard_user' },
  });
  const auditEvents: RecordedAuditEvent[] = [];

  await withServer(
    {
      getDb: () => db,
      getAdminAuth: () => adminAuth,
      getAuditLogService: () => ({
        async logEvent(ev) {
          auditEvents.push(ev);
        },
      }),
    },
    { uid: 'consultant-1', isSuperAdmin: false, role: 'standard_user', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-beta' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.tenantId, 'tenant-beta');
      assert.equal(body.tenantName, 'Beta LLC');
      assert.equal(body.role, 'tenant_admin');
      assert.equal(body.customToken, 'custom-token:consultant-1:tenant-beta:tenant_admin');

      // Custom claims updated accurately without superadmin escalation
      assert.deepEqual(claimsByUid.get('consultant-1'), {
        tenantId: 'tenant-beta',
        role: 'tenant_admin',
      });
      assert.equal(mintedTokens.length, 1);

      // users/{uid} and user_profiles/{uid} mirrored server-side
      assert.equal(stores.users.get('consultant-1')?.tenantId, 'tenant-beta');
      assert.equal(stores.users.get('consultant-1')?.role, 'tenant_admin');
      assert.equal(stores.user_profiles.get('consultant-1')?.tenantId, 'tenant-beta');
      assert.equal(stores.user_profiles.get('consultant-1')?.tenantName, 'Beta LLC');
      assert.equal(stores.user_profiles.get('consultant-1')?.role, 'tenant_admin');

      // Immutable audit event recorded
      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'tenant.workspace.switched');
      assert.equal(auditEvents[0].tenantId, 'tenant-beta');
      assert.equal(auditEvents[0].metadata?.previousTenantId, 'tenant-alpha');
    }
  );
});

test('POST /api/workspaces/switch rejects non-member tenant with 403 and leaves claims and profile unchanged', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    users: {
      'user-alpha': { uid: 'user-alpha', tenantId: 'tenant-alpha', role: 'standard_user' },
    },
    user_profiles: {
      'user-alpha': { uid: 'user-alpha', tenantId: 'tenant-alpha', tenantName: 'Alpha Corp', role: 'standard_user' },
    },
    tenant_memberships: {
      'user-alpha__tenant-alpha': {
        id: 'user-alpha__tenant-alpha',
        uid: 'user-alpha',
        tenantId: 'tenant-alpha',
        tenantName: 'Alpha Corp',
        role: 'standard_user',
        status: 'active',
      },
    },
  });

  const { adminAuth, claimsByUid, mintedTokens } = makeFakeAdminAuth({
    'user-alpha': { tenantId: 'tenant-alpha', role: 'standard_user' },
  });
  const auditEvents: RecordedAuditEvent[] = [];

  await withServer(
    {
      getDb: () => db,
      getAdminAuth: () => adminAuth,
      getAuditLogService: () => ({
        async logEvent(ev) {
          auditEvents.push(ev);
        },
      }),
    },
    { uid: 'user-alpha', isSuperAdmin: false, role: 'standard_user', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-beta' }),
      });
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.code, 'MEMBERSHIP_REQUIRED');

      // Claims, profile, and audit trail remain completely unchanged
      assert.deepEqual(claimsByUid.get('user-alpha'), {
        tenantId: 'tenant-alpha',
        role: 'standard_user',
      });
      assert.equal(mintedTokens.length, 0);
      assert.equal(stores.users.get('user-alpha')?.tenantId, 'tenant-alpha');
      assert.equal(stores.user_profiles.get('user-alpha')?.tenantId, 'tenant-alpha');
      assert.equal(auditEvents.length, 0);
    }
  );
});

test('POST /api/workspaces/switch allows super_admin to switch to any existing tenant while preserving super_admin claims', async () => {
  const { db } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
  });
  const { adminAuth, claimsByUid } = makeFakeAdminAuth({
    'super-1': { role: 'super_admin', superadmin: true, tenantId: 'tenant-alpha' },
  });
  const auditEvents: RecordedAuditEvent[] = [];

  await withServer(
    {
      getDb: () => db,
      getAdminAuth: () => adminAuth,
      getAuditLogService: () => ({
        async logEvent(ev) {
          auditEvents.push(ev);
        },
      }),
    },
    { uid: 'super-1', isSuperAdmin: true, role: 'super_admin', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-beta' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.tenantId, 'tenant-beta');
      assert.equal(body.role, 'super_admin');
      assert.equal(claimsByUid.get('super-1')?.superadmin, true);
      assert.equal(claimsByUid.get('super-1')?.tenantId, 'tenant-beta');
      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].metadata?.switchedAsSuperAdmin, true);
    }
  );
});

// ─── PATCH /api/workspaces/:tenantId/seats Tests ─────────────────────────────

test('PATCH /api/workspaces/:tenantId/seats applies audited super_admin override and syncs subscriptions', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
  });
  const auditEvents: RecordedAuditEvent[] = [];

  await withServer(
    {
      getDb: () => db,
      getAuditLogService: () => ({
        async logEvent(ev) {
          auditEvents.push(ev);
        },
      }),
    },
    { uid: 'super-1', isSuperAdmin: true, role: 'super_admin', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 20, reason: 'Enterprise pilot boost' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.previousMaxUsers, 5);
      assert.equal(body.maxUsers, 20);
      assert.equal(stores.tenants.get('tenant-alpha')?.maxUsers, 20);
      assert.equal(stores.subscriptions.get('tenant-alpha')?.maxUsers, 20);
      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'tenant.seats.overridden');
      assert.equal(auditEvents[0].metadata.nextMaxUsers, 20);
      assert.equal(auditEvents[0].metadata.reason, 'Enterprise pilot boost');
    }
  );
});

test('PATCH /api/workspaces/:tenantId/seats rejects maxUsers below currentUsers with 409', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
  });

  await withServer(
    { getDb: () => db },
    { uid: 'super-1', isSuperAdmin: true, role: 'super_admin', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 2 }),
      });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.code, 'SEAT_LIMIT_BELOW_ACTIVE_USERS');
      assert.equal(stores.tenants.get('tenant-alpha')?.maxUsers, 5);
    }
  );
});

test('PATCH /api/workspaces/:tenantId/seats blocks tenant_admin with 403 and directs to billing', async () => {
  const { db, stores } = makeRichFakeDb({
    tenants: SEEDED_TENANTS,
    subscriptions: SEEDED_SUBSCRIPTIONS,
  });

  await withServer(
    { getDb: () => db },
    { uid: 'admin-alpha', isSuperAdmin: false, role: 'tenant_admin', tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 50 }),
      });
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.code, 'SUPER_ADMIN_REQUIRED');
      assert.equal(body.upgradeUrl, '/app/settings?tab=billing');
      assert.equal(stores.tenants.get('tenant-alpha')?.maxUsers, 5);
    }
  );
});

// ─── server.ts Rate-Limiting Contract (CodeQL js/missing-rate-limiting) ──────

test('server.ts mounts express-rate-limit middleware before requireAuth() on all /api/workspaces routes', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const sourceText = fs.readFileSync(serverPath, 'utf8');
  const sourceFile = ts.createSourceFile(
    'server.ts',
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  // Collect all variable names initialized with rateLimit(...)
  const rateLimiterNames = new Set<string>();
  const routeCalls = new Map<string, ts.CallExpression>();

  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'rateLimit'
    ) {
      rateLimiterNames.add(node.name.text);
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'app' &&
      node.arguments.length >= 2 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const method = node.expression.name.text.toUpperCase();
      const routePath = node.arguments[0].text;
      routeCalls.set(`${method} ${routePath}`, node);
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  const requiredRoutes = [
    'GET /api/workspaces',
    'GET /api/workspaces/memberships',
    'POST /api/workspaces/switch',
    'PATCH /api/workspaces/:tenantId/seats',
  ];

  for (const routeKey of requiredRoutes) {
    const call = routeCalls.get(routeKey);
    assert.ok(call, `Expected ${routeKey} to be registered in server.ts`);

    const middlewareArgs = call.arguments.slice(1);
    const limiterIndex = middlewareArgs.findIndex(
      (arg) => ts.isIdentifier(arg) && rateLimiterNames.has(arg.text),
    );
    const authIndex = middlewareArgs.findIndex(
      (arg) =>
        ts.isCallExpression(arg) &&
        ts.isIdentifier(arg.expression) &&
        arg.expression.text === 'requireAuth',
    );

    assert.ok(
      authIndex >= 0,
      `Expected ${routeKey} to include inline requireAuth() middleware`,
    );
    assert.ok(
      limiterIndex >= 0,
      `Expected ${routeKey} to include an express-rate-limit middleware`,
    );
    assert.ok(
      limiterIndex < authIndex,
      `Expected ${routeKey} to apply rate limiter before requireAuth() (got limiterIndex=${limiterIndex}, authIndex=${authIndex})`,
    );
  }
});

