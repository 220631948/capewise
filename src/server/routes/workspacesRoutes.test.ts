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
import { createWorkspacesHandler, type WorkspacesRouteDependencies } from './workspacesRoutes.ts';

const realFetch = globalThis.fetch;

interface FakeTenantDoc {
  id: string;
  name?: string;
  status?: string;
}

interface DbTrace {
  collectionCalls: string[];
  docCalls: string[];
  limitCalls: number[];
  whereCalls: unknown[][];
}

function makeFakeDb(tenants: Record<string, FakeTenantDoc>) {
  const trace: DbTrace = {
    collectionCalls: [],
    docCalls: [],
    limitCalls: [],
    whereCalls: [],
  };

  const db = {
    collection(name: string) {
      trace.collectionCalls.push(name);
      return {
        doc(id: string) {
          trace.docCalls.push(id);
          return {
            async get() {
              const record = tenants[id];
              if (!record) {
                return { exists: false, id, data: () => undefined };
              }
              return { exists: true, id, data: () => ({ ...record }) };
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
              const docs = Object.entries(tenants)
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

  return { db, trace };
}

interface TestIdentity {
  isSuperAdmin: boolean;
  tenantId: string | null | undefined;
}

async function withServer(
  deps: WorkspacesRouteDependencies,
  identity: TestIdentity,
  fn: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: { uid: 'test-uid', email: 'test@example.com' },
      identity: {
        role: identity.isSuperAdmin ? 'super_admin' : 'standard_user',
        uid: 'test-uid',
        email: 'test@example.com',
        tenantId: identity.tenantId ?? null,
        isSuperAdmin: identity.isSuperAdmin,
        isTenantAdmin: identity.isSuperAdmin,
      },
    };
    // Preserve explicit undefined when testing missing tenantId property
    if (identity.tenantId === undefined) {
      req.auth.identity.tenantId = undefined;
    }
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
  await withServer(
    { getDb: () => db },
    { isSuperAdmin: false, tenantId: null },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { success: true, workspaces: [] });
      assert.deepEqual(trace.collectionCalls, []);
      assert.deepEqual(trace.docCalls, []);
      assert.deepEqual(trace.limitCalls, []);
    }
  );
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
  await withServer(
    { getDb: () => db },
    { isSuperAdmin: false, tenantId: 'tenant-alpha' },
    async (baseUrl) => {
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
    }
  );
});

test('non-super-admin with nonexistent or deleted tenantId returns empty list without throwing', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withServer(
    { getDb: () => db },
    { isSuperAdmin: false, tenantId: 'tenant-deleted' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { success: true, workspaces: [] });
      assert.deepEqual(trace.collectionCalls, ['tenants']);
      assert.deepEqual(trace.docCalls, ['tenant-deleted']);
      assert.deepEqual(trace.limitCalls, []);
    }
  );
});

test('non-super-admin tenant document without name falls back to doc.id', async () => {
  const { db } = makeFakeDb({
    'tenant-nameless': { id: 'tenant-nameless', status: 'active' },
  });
  await withServer(
    { getDb: () => db },
    { isSuperAdmin: false, tenantId: 'tenant-nameless' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, {
        success: true,
        workspaces: [{ id: 'tenant-nameless', name: 'tenant-nameless' }],
      });
    }
  );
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
  await withServer(
    { getDb: () => null },
    { isSuperAdmin: false, tenantId: 'tenant-alpha' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/workspaces`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { success: true, workspaces: [] });
    }
  );
});
