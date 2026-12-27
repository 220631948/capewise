/**
 * ============================================================
 * FILE: src/server/routes/workspacesRoutes.test.ts
 * PURPOSE:
 *   Security regression and behavioral tests for GET /api/workspaces
 *   (src/server/routes/workspacesRoutes.ts).
 * RESPONSIBILITIES:
 *   - Assert unassigned non-super-admins (tenantId: null, undefined, '', whitespace)
 *     receive { success: true, workspaces: [] } with zero Firestore calls
 *   - Assert assigned non-super-admins fetch only their own tenant document by ID
 *     via collection('tenants').doc(tenantId).get() (no collection scan or where query)
 *   - Assert deleted/nonexistent tenant docs return an empty list without throwing
 *   - Assert super-admins receive the tenant list up to the limit(100) cap
 * ARCHITECTURE ROLE:
 *   HTTP-level test for workspacesRoutes.ts, run as part of npm run test:authz.
 * KEY ELEMENTS:
 *   - makeFakeDb / start / stop helpers
 *   - Regression cases for CWE-639 fail-closed tenant lookup
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *
 * DATA FLOW:
 *   Input: real HTTP GET /api/workspaces requests on an ephemeral port with
 *   req.auth.identity injected by a test middleware.
 *   Output: HTTP status, JSON body, and recorded Firestore call traces.
 *
 * CHANGE NOTES:
 *   - Added as regression coverage for fail-closed GET /api/workspaces tenant lookup.
 *
 * AI AGENT NOTES:
 *   - Do not weaken assertions verifying that unassigned callers trigger zero DB reads.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  createWorkspacesHandler,
  createUpdateWorkspaceSeatsHandler,
  createSwitchWorkspaceHandler,
  type WorkspacesRouteDependencies,
} from './workspacesRoutes.ts';

const realFetch = globalThis.fetch;

interface FakeTenantDoc {
  id: string;
  name?: string;
  status?: string;
  maxUsers?: number;
  currentUsers?: number;
}

interface DbTrace {
  collectionCalls: string[];
  docCalls: string[];
  limitCalls: number[];
  whereCalls: unknown[][];
  setCalls: Array<{ collection: string; id: string; payload: Record<string, unknown> }>;
}

function makeFakeDb(tenants: Record<string, FakeTenantDoc>) {
  const store: Record<string, FakeTenantDoc> = {};
  for (const [k, v] of Object.entries(tenants)) {
    store[k] = { ...v };
  }
  const trace: DbTrace = {
    collectionCalls: [],
    docCalls: [],
    limitCalls: [],
    whereCalls: [],
    setCalls: [],
  };

  const db = {
    collection(name: string) {
      trace.collectionCalls.push(name);
      return {
        doc(id: string) {
          trace.docCalls.push(id);
          return {
            async get() {
              const record = store[id];
              if (!record) {
                return { exists: false, id, data: () => undefined };
              }
              return { exists: true, id, data: () => ({ ...record }) };
            },
            async set(payload: Record<string, unknown>) {
              trace.setCalls.push({ collection: name, id, payload });
              if (name === 'tenants' && store[id]) {
                store[id] = { ...store[id], ...(payload as Partial<FakeTenantDoc>) };
              }
            },
          };
        },
        limit(n: number) {
          trace.limitCalls.push(n);
          return {
            where(...args: unknown[]) {
              trace.whereCalls.push(args);
              return this;
            },
            async get() {
              const docs = Object.entries(store)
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

  return { db, trace, store };
}

interface TestIdentity {
  isSuperAdmin: boolean;
  tenantId: string | null | undefined;
}

async function withServer(
  deps: WorkspacesRouteDependencies,
  identity: TestIdentity,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use((req, _res, next) => {
    const authedReq = req as express.Request & { auth?: Record<string, unknown> };
    const authIdentity: Record<string, unknown> = {
      role: identity.isSuperAdmin ? 'super_admin' : 'standard_user',
      uid: 'test-uid',
      email: 'test@example.com',
      tenantId: identity.tenantId ?? null,
      isSuperAdmin: identity.isSuperAdmin,
      isTenantAdmin: identity.isSuperAdmin,
    };
    // Preserve explicit undefined when testing missing tenantId property
    if (identity.tenantId === undefined) {
      authIdentity.tenantId = undefined;
    }
    authedReq.auth = {
      decodedToken: { uid: 'test-uid', email: 'test@example.com' },
      identity: authIdentity,
    };
    next();
  });
  app.get('/api/workspaces', createWorkspacesHandler(deps));

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

const SEEDED_TENANTS: Record<string, FakeTenantDoc> = {
  'tenant-alpha': { id: 'tenant-alpha', name: 'Alpha Corp', status: 'active' },
  'tenant-beta': { id: 'tenant-beta', name: 'Beta LLC', status: 'active' },
};

test('non-super-admin with tenantId: null fails closed with empty list and no Firestore query', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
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
    const { db, trace } = makeFakeDb(SEEDED_TENANTS);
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

test('non-super-admin with assigned tenantId fetches only that tenant document directly by ID', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: 'tenant-alpha' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {
      success: true,
      workspaces: [{ id: 'tenant-alpha', name: 'Alpha Corp' }],
    });
    assert.deepEqual(trace.collectionCalls, ['tenants']);
    assert.deepEqual(trace.docCalls, ['tenant-alpha']);
    assert.deepEqual(trace.limitCalls, []);
    assert.deepEqual(trace.whereCalls, []);
  });
});

test('non-super-admin with nonexistent or deleted tenantId returns empty list without throwing', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: 'tenant-deleted' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { success: true, workspaces: [] });
    assert.deepEqual(trace.collectionCalls, ['tenants']);
    assert.deepEqual(trace.docCalls, ['tenant-deleted']);
    assert.deepEqual(trace.limitCalls, []);
  });
});

test('non-super-admin tenant document without name falls back to doc.id', async () => {
  const { db } = makeFakeDb({
    'tenant-nameless': { id: 'tenant-nameless', status: 'active' },
  });
  await withServer({ getDb: () => db }, { isSuperAdmin: false, tenantId: 'tenant-nameless' }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {
      success: true,
      workspaces: [{ id: 'tenant-nameless', name: 'tenant-nameless' }],
    });
  });
});

test('super-admin queries tenants collection up to limit(100) and receives all tenants', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withServer({ getDb: () => db }, { isSuperAdmin: true, tenantId: null }, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/workspaces`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {
      success: true,
      workspaces: [
        { id: 'tenant-alpha', name: 'Alpha Corp' },
        { id: 'tenant-beta', name: 'Beta LLC' },
      ],
    });
    assert.deepEqual(trace.collectionCalls, ['tenants']);
    assert.deepEqual(trace.limitCalls, [100]);
    assert.deepEqual(trace.docCalls, []);
    assert.deepEqual(trace.whereCalls, []);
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

interface RecordedAuditEvent {
  action: string;
  metadata: Record<string, unknown>;
  [key: string]: unknown;
}

async function withAdminWorkspaceServer(
  options: {
    db: ReturnType<typeof makeFakeDb>['db'];
    adminAuth?: unknown;
    auditEvents: RecordedAuditEvent[];
    identity: TestIdentity;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const authedReq = req as express.Request & { auth?: Record<string, unknown> };
    authedReq.auth = {
      decodedToken: { uid: 'admin-uid', email: 'super@capewise.co.za' },
      identity: {
        role: options.identity.isSuperAdmin ? 'super_admin' : 'tenant_admin',
        uid: 'admin-uid',
        email: 'super@capewise.co.za',
        tenantId: options.identity.tenantId ?? null,
        isSuperAdmin: options.identity.isSuperAdmin,
        isTenantAdmin: true,
      },
    };
    next();
  });
  const getAuditLogService = () => ({
    logEvent: async (input: unknown) => {
      options.auditEvents.push(input as RecordedAuditEvent);
      return input;
    },
  });
  app.patch(
    '/api/admin/workspaces/:tenantId/seats',
    createUpdateWorkspaceSeatsHandler({ getDb: () => options.db, getAuditLogService }),
  );
  app.post(
    '/api/admin/workspaces/switch',
    createSwitchWorkspaceHandler({
      getDb: () => options.db,
      getAdminAuth: () => (options.adminAuth as Parameters<typeof createSwitchWorkspaceHandler>[0]['getAdminAuth'] extends () => infer R ? R : never) ?? null,
      getAuditLogService,
    }),
  );

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('PATCH /api/admin/workspaces/:tenantId/seats rejects non-super-admin with 403', async () => {
  const { db, trace } = makeFakeDb({
    'tenant-alpha': { id: 'tenant-alpha', name: 'Alpha Corp', currentUsers: 3, maxUsers: 5 },
  });
  const auditEvents: RecordedAuditEvent[] = [];
  await withAdminWorkspaceServer(
    { db, auditEvents, identity: { isSuperAdmin: false, tenantId: 'tenant-alpha' } },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 20 }),
      });
      assert.equal(res.status, 403);
      assert.equal(trace.setCalls.length, 0);
      assert.equal(auditEvents.length, 0);
    },
  );
});

test('PATCH /api/admin/workspaces/:tenantId/seats rejects maxUsers below currentUsers with 400', async () => {
  const { db, trace } = makeFakeDb({
    'tenant-alpha': { id: 'tenant-alpha', name: 'Alpha Corp', currentUsers: 8, maxUsers: 15 },
  });
  const auditEvents: RecordedAuditEvent[] = [];
  await withAdminWorkspaceServer(
    { db, auditEvents, identity: { isSuperAdmin: true, tenantId: 'tenant-alpha' } },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 5 }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.code, 'SEAT_LIMIT_BELOW_ACTIVE_USERS');
      assert.equal(trace.setCalls.length, 0);
    },
  );
});

test('PATCH /api/admin/workspaces/:tenantId/seats persists maxUsers and records audit entry for super_admin', async () => {
  const { db, trace, store } = makeFakeDb({
    'tenant-alpha': { id: 'tenant-alpha', name: 'Alpha Corp', currentUsers: 8, maxUsers: 15 },
  });
  const auditEvents: RecordedAuditEvent[] = [];
  await withAdminWorkspaceServer(
    { db, auditEvents, identity: { isSuperAdmin: true, tenantId: 'tenant-alpha' } },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxUsers: 30 }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.tenantId, 'tenant-alpha');
      assert.equal(body.maxUsers, 30);
      assert.equal(store['tenant-alpha'].maxUsers, 30);
      assert.equal(trace.setCalls.length, 1);
      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'tenant.seats.override');
      assert.equal(auditEvents[0].metadata.maxUsers, 30);
      assert.equal(auditEvents[0].metadata.previousMaxUsers, 15);
    },
  );
});

test('POST /api/admin/workspaces/switch rejects non-super-admin with 403', async () => {
  const { db } = makeFakeDb(SEEDED_TENANTS);
  const auditEvents: RecordedAuditEvent[] = [];
  await withAdminWorkspaceServer(
    { db, auditEvents, identity: { isSuperAdmin: false, tenantId: 'tenant-alpha' } },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-beta' }),
      });
      assert.equal(res.status, 403);
      assert.equal(auditEvents.length, 0);
    },
  );
});

test('POST /api/admin/workspaces/switch returns 404 when target workspace does not exist', async () => {
  const { db } = makeFakeDb(SEEDED_TENANTS);
  const auditEvents: RecordedAuditEvent[] = [];
  const fakeAdminAuth = {
    getUser: async () => ({ customClaims: { role: 'super_admin' } }),
    setCustomUserClaims: async () => {},
    createCustomToken: async () => 'custom-token',
  };
  await withAdminWorkspaceServer(
    { db, adminAuth: fakeAdminAuth, auditEvents, identity: { isSuperAdmin: true, tenantId: 'tenant-alpha' } },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-nonexistent' }),
      });
      assert.equal(res.status, 404);
      const body = await res.json();
      assert.equal(body.code, 'TENANT_NOT_FOUND');
    },
  );
});

test('POST /api/admin/workspaces/switch mints super_admin custom token, logs audit entry, and returns settled tenantId', async () => {
  const { db } = makeFakeDb(SEEDED_TENANTS);
  const auditEvents: RecordedAuditEvent[] = [];
  const mintedClaims: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const fakeAdminAuth = {
    getUser: async () => ({ customClaims: { role: 'super_admin', isSuperAdmin: true } }),
    setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
      mintedClaims.push({ uid, claims });
    },
    createCustomToken: async (_uid: string, claims: Record<string, unknown>) =>
      `custom-token-for-${claims.tenantId}`,
  };

  await withAdminWorkspaceServer(
    {
      db,
      adminAuth: fakeAdminAuth,
      auditEvents,
      identity: { isSuperAdmin: true, tenantId: 'tenant-alpha' },
    },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/admin/workspaces/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: '  Tenant-Beta  ' }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.tenantId, 'tenant-beta');
      assert.equal(body.tenantName, 'Beta LLC');
      assert.equal(body.customToken, 'custom-token-for-tenant-beta');

      assert.equal(mintedClaims.length, 1);
      assert.equal(mintedClaims[0].uid, 'admin-uid');
      assert.equal(mintedClaims[0].claims.role, 'super_admin');
      assert.equal(mintedClaims[0].claims.isSuperAdmin, true);
      assert.equal(mintedClaims[0].claims.tenantId, 'tenant-beta');

      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'tenant.switch');
      assert.equal(auditEvents[0].tenantId, 'tenant-beta');
      assert.equal(auditEvents[0].metadata.previousTenantId, 'tenant-alpha');
      assert.equal(auditEvents[0].metadata.targetTenantId, 'tenant-beta');
    },
  );
});
