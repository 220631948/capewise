/**
 * ============================================================
 * FILE: src/server/routes/adminWorkspacesRoutes.test.ts
 * PURPOSE:
 *   HTTP-level authorization, normalization, transaction, and audit log tests
 *   for GET /api/admin/workspaces and PATCH /api/admin/workspaces/:tenantId/seats.
 *
 * RESPONSIBILITIES:
 *   - Verify standard_user receives 403 on both GET and PATCH routes
 *   - Verify tenant_admin receives only their own tenant via direct doc lookup
 *     and never triggers a collection scan
 *   - Verify super_admin receives all tenants with canonical fields and no
 *     synthesized tier/contactEmail values when absent
 *   - Verify tenant_admin receives 403 when attempting to update another tenant
 *   - Verify PATCH validates integer maxUsers, enforces maxUsers >= currentUsers
 *     atomically inside a Firestore transaction, updates maxUsers + updatedAt,
 *     and appends an immutable audit log entry under /tenants/{tenantId}/auditLogs
 *
 * ARCHITECTURE ROLE:
 *   Automated test suite discovered by npm run test:discover.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireRole, type AuthGuardDeps, type RequesterIdentity } from '../authGuard.ts';
import {
  createAdminListWorkspacesHandler,
  createAdminUpdateWorkspaceSeatsHandler,
  normalizeTenantWorkspace,
  type AdminWorkspaceRecord,
  type WorkspaceDocRefLike,
  type WorkspaceDocSnapshotLike,
  type WorkspaceFirestoreLike,
  type WorkspaceTransactionLike,
} from './adminWorkspacesRoutes.ts';

const realFetch = globalThis.fetch;

interface FakeTenantRecord {
  name?: string;
  currentUsers?: number;
  maxUsers?: number;
  status?: string;
  tier?: string;
  contactEmail?: string;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

interface FakeDbTrace {
  collectionScans: string[];
  docReads: string[];
  transactions: number;
  auditWrites: Array<{ tenantId: string; logId: string; data: Record<string, unknown> }>;
}

function makeFakeDb(
  initialTenants: Record<string, FakeTenantRecord>,
  options: { beforeTxRead?: (tenants: Record<string, FakeTenantRecord>) => void } = {},
) {
  const tenants: Record<string, FakeTenantRecord> = {};
  for (const [id, data] of Object.entries(initialTenants)) {
    tenants[id] = { ...data };
  }

  const trace: FakeDbTrace = {
    collectionScans: [],
    docReads: [],
    transactions: 0,
    auditWrites: [],
  };

  interface FakeDocRef extends WorkspaceDocRefLike {
    __collection: string;
    __id: string;
    __parentTenantId?: string;
    collection(subName: string): {
      doc(subId: string): FakeDocRef;
    };
  }

  const makeDocRef = (collectionName: string, id: string, parentTenantId?: string): FakeDocRef => ({
    __collection: collectionName,
    __id: id,
    __parentTenantId: parentTenantId,
    async get(): Promise<WorkspaceDocSnapshotLike> {
      if (collectionName === 'tenants') {
        trace.docReads.push(id);
        const rec = tenants[id];
        if (!rec) return { exists: false, id, data: () => undefined };
        return { exists: true, id, data: () => ({ ...rec }) };
      }
      return { exists: false, id, data: () => undefined };
    },
    collection(subName: string) {
      return {
        doc(subId: string) {
          return makeDocRef(subName, subId, id);
        },
      };
    },
  });

  const db: WorkspaceFirestoreLike<FakeDocRef> = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeDocRef(name, id);
        },
        async get() {
          trace.collectionScans.push(name);
          if (name === 'tenants') {
            const docs = Object.entries(tenants).map(([id, rec]) => ({
              id,
              exists: true,
              data: () => ({ ...rec }),
            }));
            return { docs };
          }
          return { docs: [] };
        },
      };
    },
    async runTransaction<T>(fn: (tx: WorkspaceTransactionLike<FakeDocRef>) => Promise<T>): Promise<T> {
      trace.transactions += 1;
      if (options.beforeTxRead) {
        options.beforeTxRead(tenants);
      }
      const pendingUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
      const pendingAudits: Array<{ tenantId: string; logId: string; data: Record<string, unknown> }> = [];

      const tx: WorkspaceTransactionLike<FakeDocRef> = {
        async get(ref: FakeDocRef) {
          return ref.get();
        },
        update(ref: FakeDocRef, patch: Record<string, unknown>) {
          if (ref.__collection === 'tenants') {
            pendingUpdates.push({ id: ref.__id, data: patch });
          }
        },
        set(ref: FakeDocRef, data: Record<string, unknown>) {
          if (ref.__collection === 'auditLogs' && ref.__parentTenantId) {
            pendingAudits.push({
              tenantId: ref.__parentTenantId,
              logId: ref.__id,
              data: { ...data },
            });
          }
        },
      };

      const result = await fn(tx);
      // Commit only if transaction callback did not throw
      for (const upd of pendingUpdates) {
        tenants[upd.id] = { ...tenants[upd.id], ...upd.data };
      }
      for (const audit of pendingAudits) {
        trace.auditWrites.push(audit);
      }
      return result;
    },
  };

  return { db, tenants, trace };
}

async function withAdminServer(
  db: WorkspaceFirestoreLike,
  identitiesByToken: Record<string, { uid: string; email: string; identity: RequesterIdentity }>,
  fn: (baseUrl: string) => Promise<void>,
  options: { rateLimitMax?: number; onVerifyToken?: () => void } = {},
) {
  const app = express();
  app.use(express.json());

  const guardDeps: AuthGuardDeps = {
    verifyToken: async (token: string) => {
      options.onVerifyToken?.();
      const entry = identitiesByToken[token];
      if (!entry) throw new Error('invalid token');
      return { uid: entry.uid, email: entry.email } as unknown as Awaited<
        ReturnType<AuthGuardDeps['verifyToken']>
      >;
    },
    resolveIdentity: async (decoded: { uid: string }) => {
      const match = Object.values(identitiesByToken).find((e) => e.uid === decoded.uid);
      if (!match) throw new Error('unknown user');
      return match.identity;
    },
  };

  const testAdminLimiter = rateLimit({
    windowMs: 60_000,
    max: options.rateLimitMax ?? 1000,
    standardHeaders: false,
    legacyHeaders: false,
  });

  const requireAdmin = createRequireRole(['tenant_admin', 'super_admin'], guardDeps);

  app.get(
    '/api/admin/workspaces',
    testAdminLimiter,
    requireAdmin,
    createAdminListWorkspacesHandler({ getDb: () => db }),
  );
  app.patch(
    '/api/admin/workspaces/:tenantId/seats',
    testAdminLimiter,
    requireAdmin,
    createAdminUpdateWorkspaceSeatsHandler({ getDb: () => db }),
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

const TOKENS: Record<string, { uid: string; email: string; identity: RequesterIdentity }> = {
  'standard-token': {
    uid: 'uid-standard',
    email: 'analyst@alpha.co.za',
    identity: {
      uid: 'uid-standard',
      email: 'analyst@alpha.co.za',
      role: 'standard_user',
      tenantId: 'tenant-alpha',
      isSuperAdmin: false,
    },
  },
  'tenant-admin-alpha': {
    uid: 'uid-ta-alpha',
    email: 'admin@alpha.co.za',
    identity: {
      uid: 'uid-ta-alpha',
      email: 'admin@alpha.co.za',
      role: 'tenant_admin',
      tenantId: 'tenant-alpha',
      isSuperAdmin: false,
    },
  },
  'tenant-admin-unassigned': {
    uid: 'uid-ta-none',
    email: 'orphan@example.co.za',
    identity: {
      uid: 'uid-ta-none',
      email: 'orphan@example.co.za',
      role: 'tenant_admin',
      tenantId: null,
      isSuperAdmin: false,
    },
  },
  'super-admin-token': {
    uid: 'uid-super',
    email: 'super@capewise.co.za',
    identity: {
      uid: 'uid-super',
      email: 'super@capewise.co.za',
      role: 'super_admin',
      tenantId: null,
      isSuperAdmin: true,
    },
  },
};

const SEEDED_TENANTS: Record<string, FakeTenantRecord> = {
  'tenant-alpha': {
    name: 'Alpha Urban Planners',
    currentUsers: 4,
    maxUsers: 10,
    status: 'active',
    tier: 'enterprise',
    contactEmail: 'ops@alpha.co.za',
  },
  'tenant-beta': {
    name: 'Beta Valuers',
    currentUsers: 2,
    maxUsers: 5,
    status: 'suspended',
    // Deliberately omit tier and contactEmail to prove they are not synthesized
  },
};

test('GET /api/admin/workspaces returns 403 for standard_user', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withAdminServer(db, TOKENS, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/admin/workspaces`, {
      headers: { Authorization: 'Bearer standard-token' },
    });
    assert.equal(res.status, 403);
    assert.deepEqual(trace.collectionScans, []);
    assert.deepEqual(trace.docReads, []);
  });
});

test('GET /api/admin/workspaces returns only caller tenant for tenant_admin without collection scan', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withAdminServer(db, TOKENS, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/admin/workspaces`, {
      headers: { Authorization: 'Bearer tenant-admin-alpha' },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.deepEqual(body.workspaces, [
      {
        id: 'tenant-alpha',
        name: 'Alpha Urban Planners',
        currentUsers: 4,
        maxUsers: 10,
        status: 'active',
        tier: 'enterprise',
        contactEmail: 'ops@alpha.co.za',
      },
    ]);
    assert.deepEqual(trace.collectionScans, []);
    assert.deepEqual(trace.docReads, ['tenant-alpha']);
  });
});

test('GET /api/admin/workspaces fails closed for tenant_admin without tenantId', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withAdminServer(db, TOKENS, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/admin/workspaces`, {
      headers: { Authorization: 'Bearer tenant-admin-unassigned' },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { success: true, workspaces: [] });
    assert.deepEqual(trace.collectionScans, []);
    assert.deepEqual(trace.docReads, []);
  });
});

test('GET /api/admin/workspaces returns all tenants for super_admin without synthesizing absent tier or contactEmail', async () => {
  const { db, trace } = makeFakeDb(SEEDED_TENANTS);
  await withAdminServer(db, TOKENS, async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/admin/workspaces`, {
      headers: { Authorization: 'Bearer super-admin-token' },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { workspaces: AdminWorkspaceRecord[] };
    assert.equal(body.workspaces.length, 2);
    const beta = body.workspaces.find((w) => w.id === 'tenant-beta');
    assert.ok(beta);
    assert.equal(beta.status, 'suspended');
    assert.equal(beta.currentUsers, 2);
    assert.equal(beta.maxUsers, 5);
    assert.equal('tier' in beta, false, 'absent tier must not be synthesized');
    assert.equal('contactEmail' in beta, false, 'absent contactEmail must not be synthesized');
    assert.deepEqual(trace.collectionScans, ['tenants']);
  });
});

test('PATCH /api/admin/workspaces/:tenantId/seats returns 403 for standard_user and cross-tenant tenant_admin', async () => {
  const { db, tenants, trace } = makeFakeDb(SEEDED_TENANTS);
  await withAdminServer(db, TOKENS, async (baseUrl) => {
    const stdRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer standard-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 20 }),
    });
    assert.equal(stdRes.status, 403);

    const crossRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-beta/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tenant-admin-alpha',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 20 }),
    });
    assert.equal(crossRes.status, 403);
    const crossBody = await crossRes.json();
    assert.equal(crossBody.code, 'TENANT_MISMATCH');

    assert.equal(tenants['tenant-beta'].maxUsers, 5);
    assert.equal(trace.transactions, 0);
    assert.equal(trace.auditWrites.length, 0);
  });
});

test('PATCH /api/admin/workspaces/:tenantId/seats rejects non-integer and below-active maxUsers without mutating state', async () => {
  const { db, tenants, trace } = makeFakeDb(SEEDED_TENANTS, {
    // Simulate a concurrent invite incrementing currentUsers to 6 right as the transaction reads
    beforeTxRead: (store) => {
      store['tenant-alpha'].currentUsers = 6;
    },
  });

  await withAdminServer(db, TOKENS, async (baseUrl) => {
    // Non-integer rejected with 400 before transaction
    const badRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tenant-admin-alpha',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 7.5 }),
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.code, 'INVALID_SEAT_COUNT');
    assert.equal(trace.transactions, 0);

    // Below fresh transactional currentUsers (5 < 6) rejected with 409
    const conflictRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tenant-admin-alpha',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 5 }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictBody = await conflictRes.json();
    assert.equal(conflictBody.code, 'SEAT_COUNT_BELOW_ACTIVE');
    assert.equal(conflictBody.currentUsers, 6);
    assert.equal(conflictBody.requestedMaxUsers, 5);
    assert.equal(tenants['tenant-alpha'].maxUsers, 10);
    assert.equal(trace.auditWrites.length, 0);
  });
});

test('PATCH /api/admin/workspaces/:tenantId/seats updates maxUsers atomically and writes immutable audit log', async () => {
  const { db, tenants, trace } = makeFakeDb(SEEDED_TENANTS);

  await withAdminServer(db, TOKENS, async (baseUrl) => {
    // tenant_admin updates own workspace
    const taRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-alpha/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tenant-admin-alpha',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 15 }),
    });
    assert.equal(taRes.status, 200);
    const taBody = await taRes.json();
    assert.equal(taBody.success, true);
    assert.equal(taBody.workspace.id, 'tenant-alpha');
    assert.equal(taBody.workspace.maxUsers, 15);
    assert.equal(taBody.workspace.currentUsers, 4);
    assert.equal(tenants['tenant-alpha'].maxUsers, 15);
    assert.ok(typeof tenants['tenant-alpha'].updatedAt === 'string');

    // super_admin updates another tenant
    const saRes = await realFetch(`${baseUrl}/api/admin/workspaces/tenant-beta/seats`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer super-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxUsers: 12 }),
    });
    assert.equal(saRes.status, 200);
    const saBody = await saRes.json();
    assert.equal(saBody.workspace.id, 'tenant-beta');
    assert.equal(saBody.workspace.maxUsers, 12);
    assert.equal(saBody.workspace.status, 'suspended');
    assert.equal('tier' in saBody.workspace, false);
    assert.equal('contactEmail' in saBody.workspace, false);

    // Verify immutable audit log entries written inside transactions
    assert.equal(trace.auditWrites.length, 2);
    assert.equal(trace.auditWrites[0].tenantId, 'tenant-alpha');
    assert.equal(trace.auditWrites[0].data.action, 'tenant.seats.updated');
    assert.equal(trace.auditWrites[0].data.scope, 'tenant');
    const firstMeta = trace.auditWrites[0].data.metadata as Record<string, unknown>;
    assert.equal(firstMeta.previousMaxUsers, 10);
    assert.equal(firstMeta.maxUsers, 15);
    assert.equal(firstMeta.currentUsers, 4);

    assert.equal(trace.auditWrites[1].tenantId, 'tenant-beta');
    const secondActor = trace.auditWrites[1].data.actor as Record<string, unknown>;
    const secondMeta = trace.auditWrites[1].data.metadata as Record<string, unknown>;
    assert.equal(secondActor.uid, 'uid-super');
    assert.equal(secondMeta.previousMaxUsers, 5);
    assert.equal(secondMeta.maxUsers, 12);
  });
});

test('admin workspace routes enforce rate limiting ahead of authorization', async () => {
  const { db } = makeFakeDb({
    'tenant-alpha': { name: 'Alpha', currentUsers: 2, maxUsers: 10, status: 'active' },
  });
  let verifyCalls = 0;

  await withAdminServer(
    db,
    TOKENS,
    async (baseUrl) => {
      const first = await realFetch(`${baseUrl}/api/admin/workspaces`, {
        headers: { Authorization: 'Bearer tenant-admin-alpha' },
      });
      assert.equal(first.status, 200);
      assert.equal(verifyCalls, 1);

      const second = await realFetch(`${baseUrl}/api/admin/workspaces`, {
        headers: { Authorization: 'Bearer tenant-admin-alpha' },
      });
      assert.equal(second.status, 429);
      assert.equal(verifyCalls, 1, 'rate limiter must short-circuit before auth verification');
    },
    { rateLimitMax: 1, onVerifyToken: () => { verifyCalls += 1; } },
  );

  // Also verify server.ts registers rate limiters ahead of adminRequireRole for both routes
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(
    serverSource,
    /app\.get\(\s*'\/api\/admin\/workspaces',\s*adminReadLimiter,\s*adminRequireRole\(/,
    'GET /api/admin/workspaces must mount adminReadLimiter before adminRequireRole',
  );
  assert.match(
    serverSource,
    /app\.patch\(\s*'\/api\/admin\/workspaces\/:tenantId\/seats',\s*adminWriteLimiter,\s*adminRequireRole\(/,
    'PATCH /api/admin/workspaces/:tenantId/seats must mount adminWriteLimiter before adminRequireRole',
  );
});

test('normalizeTenantWorkspace handles null, Date, Firestore Timestamp, and string timestamps safely', () => {
  const fromNull = normalizeTenantWorkspace('t-null', {
    name: 'Null Timestamps',
    currentUsers: 1,
    maxUsers: 5,
    createdAt: null,
  });
  assert.equal('createdAt' in fromNull, false);
  assert.equal('updatedAt' in fromNull, false);

  const fromObjects = normalizeTenantWorkspace('t-obj', {
    name: 'Object Timestamps',
    currentUsers: 1,
    maxUsers: 5,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: { toDate: () => new Date('2026-12-15T12:30:00.000Z') },
  });
  assert.equal(fromObjects.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(fromObjects.updatedAt, '2026-12-15T12:30:00.000Z');
});
