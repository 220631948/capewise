/**
 * ============================================================
 * FILE: src/server/routes/tenantManagementRoutes.test.ts
 * PURPOSE:
 *   Unit and integration tests for server-side tenant management endpoints
 *   (POST /api/tenants/upgrade-to-organization, DELETE /api/tenants/members/:userId)
 *   and authoritative seat-limit helpers (resolveAuthoritativeMaxUsers,
 *   resolveAuthoritativeCurrentUsers).
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import {
  createUpgradeTenantToOrganizationHandler,
  createRemoveTenantMemberHandler,
  resolveAuthoritativeCurrentUsers,
} from './tenantManagementRoutes.ts';
import { PLAN_CATALOG, resolveAuthoritativeMaxUsers } from '../../services/billing/planCatalog.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

interface InMemoryDocRef {
  id: string;
  get: () => Promise<{ exists: boolean; id: string; data: () => Record<string, unknown> | null }>;
  set: (patch: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
}

interface InMemoryTx {
  get: (ref: InMemoryDocRef) => ReturnType<InMemoryDocRef['get']>;
  set: (ref: InMemoryDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
  update: (ref: InMemoryDocRef, data: Record<string, unknown>) => Promise<void>;
}

function createInMemoryFirestore(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  users?: Record<string, Record<string, unknown>>;
  user_profiles?: Record<string, Record<string, unknown>>;
}) {
  const collections: Record<string, Map<string, Record<string, unknown>>> = {
    tenants: new Map(Object.entries(seed?.tenants ?? {})),
    subscriptions: new Map(Object.entries(seed?.subscriptions ?? {})),
    users: new Map(Object.entries(seed?.users ?? {})),
    user_profiles: new Map(Object.entries(seed?.user_profiles ?? {})),
  };

  const makeDocRef = (collName: string, id: string): InMemoryDocRef => {
    const map = collections[collName] ?? new Map();
    collections[collName] = map;
    return {
      id,
      async get() {
        const data = map.get(id);
        return {
          exists: Boolean(data),
          id,
          data: () => (data ? { ...data } : null),
        };
      },
      async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
        const prev = opts?.merge ? map.get(id) ?? {} : {};
        map.set(id, { ...prev, ...patch });
      },
    };
  };

  const db = {
    collection(name: string) {
      const map = collections[name] ?? new Map();
      collections[name] = map;
      return {
        doc: (id: string) => makeDocRef(name, id),
        where(field: string, op: string, val: unknown) {
          return {
            async get() {
              const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
              for (const [id, data] of map.entries()) {
                if (op === '==' && data[field] === val) {
                  docs.push({ id, data: () => ({ ...data }) });
                }
              }
              return { docs };
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: InMemoryTx) => Promise<T>): Promise<T> {
      const tx: InMemoryTx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
        update: (ref, data) => ref.set(data, { merge: true }),
      };
      return fn(tx);
    },
    _collections: collections,
  };

  return db;
}

const openServers: Server[] = [];

async function startManagementApp(options: {
  db: ReturnType<typeof createInMemoryFirestore>;
  authClaimsLog?: Array<{ uid: string; claims: Record<string, unknown> }>;
  identity?: { uid?: string; tenantId?: string | null; role?: string; isSuperAdmin?: boolean };
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = options.identity ?? {
      uid: 'admin-1',
      tenantId: 'tenant-1',
      role: 'tenant_admin',
      isSuperAdmin: false,
    };
    (req as unknown as Record<string, unknown>).auth = {
      decodedToken: { uid: id.uid, email: 'admin@firm.co.za' },
      identity: id,
    };
    next();
  });

  const mockAuth = {
    async getUser(uid: string) {
      return { uid, customClaims: { tenantId: 'tenant-1', role: 'standard_user' } };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      options.authClaimsLog?.push({ uid, claims });
    },
  };

  const deps = {
    getDb: () => options.db,
    getAuth: () => mockAuth,
    sanitizeAgentText,
  };

  app.post('/api/tenants/upgrade-to-organization', createUpgradeTenantToOrganizationHandler(deps));
  app.delete('/api/tenants/members/:userId', createRemoveTenantMemberHandler(deps));

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  openServers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No ephemeral port');
  return `http://127.0.0.1:${address.port}`;
}

after(() => {
  for (const s of openServers) {
    s.close();
  }
});

describe('Authoritative seat limit helpers', () => {
  it('derives maxUsers strictly from active /subscriptions/{tenantId} and PLAN_CATALOG', () => {
    const now = new Date('2026-12-28T12:00:00.000Z');

    assert.equal(resolveAuthoritativeMaxUsers(null, now), PLAN_CATALOG.free.maxUsers);
    assert.equal(
      resolveAuthoritativeMaxUsers({ planId: 'enterprise', status: 'canceled', maxUsers: 50 }, now),
      PLAN_CATALOG.free.maxUsers
    );
    assert.equal(
      resolveAuthoritativeMaxUsers(
        {
          planId: 'enterprise',
          status: 'active',
          maxUsers: 50,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: '2026-12-27T00:00:00.000Z',
        },
        now
      ),
      PLAN_CATALOG.free.maxUsers
    );
    assert.equal(
      resolveAuthoritativeMaxUsers(
        {
          planId: 'enterprise',
          status: 'active',
          maxUsers: 50,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: '2027-01-15T00:00:00.000Z',
        },
        now
      ),
      50
    );
    assert.equal(
      resolveAuthoritativeMaxUsers({ planId: 'team', status: 'active' }, now),
      PLAN_CATALOG.team.maxUsers
    );
  });

  it('counts active /users members instead of trusting tampered tenantData.currentUsers', async () => {
    const db = createInMemoryFirestore({
      users: {
        u1: { uid: 'u1', tenantId: 'tenant-1', email: 'a@firm.co.za' },
        u2: { uid: 'u2', tenantId: 'tenant-1', email: 'b@firm.co.za' },
        u3: { uid: 'u3', tenantId: 'tenant-1', email: 'c@firm.co.za' },
        u4: { uid: 'u4', tenantId: 'tenant-2', email: 'other@firm.co.za' },
      },
    });

    const count = await resolveAuthoritativeCurrentUsers(db, 'tenant-1', { currentUsers: 1 });
    assert.equal(count, 3);
  });
});

describe('POST /api/tenants/upgrade-to-organization', () => {
  it('upgrades personal workspace to organization using authoritative PLAN_CATALOG free seat limit', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Solo Analyst',
          workspaceType: 'personal',
          maxUsers: 999,
          currentUsers: 1,
        },
      },
    });
    const baseUrl = await startManagementApp({ db });

    const res = await fetch(`${baseUrl}/api/tenants/upgrade-to-organization`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Cape Valuations Pty Ltd' }),
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      success: boolean;
      tenant: { workspaceType: string; name: string; maxUsers: number };
    };
    assert.equal(json.success, true);
    assert.equal(json.tenant.workspaceType, 'organization');
    assert.equal(json.tenant.name, 'Cape Valuations Pty Ltd');
    assert.equal(json.tenant.maxUsers, PLAN_CATALOG.free.maxUsers);

    const stored = db._collections.tenants.get('tenant-1');
    assert.equal(stored?.workspaceType, 'organization');
    assert.equal(stored?.maxUsers, PLAN_CATALOG.free.maxUsers);
  });

  it('rejects empty organization name with 400 and cross-tenant requests with 403', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-1': { id: 'tenant-1', name: 'Solo', workspaceType: 'personal' } },
    });
    const baseUrl = await startManagementApp({ db });

    const emptyRes = await fetch(`${baseUrl}/api/tenants/upgrade-to-organization`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(((await emptyRes.json()) as { code?: string }).code, 'INVALID_ORGANIZATION_NAME');

    const crossRes = await fetch(`${baseUrl}/api/tenants/upgrade-to-organization`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: 'tenant-other', name: 'Hijack Org' }),
    });
    assert.equal(crossRes.status, 403);
    assert.equal(((await crossRes.json()) as { code?: string }).code, 'TENANT_MISMATCH');
  });
});

describe('DELETE /api/tenants/members/:userId', () => {
  it('removes member atomically across users, user_profiles, and tenants.currentUsers and clears custom claims', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Cape Firm',
          ownerId: 'owner-1',
          currentUsers: 3,
        },
      },
      users: {
        'member-2': { uid: 'member-2', tenantId: 'tenant-1', role: 'standard_user', email: 'm2@firm.co.za' },
      },
      user_profiles: {
        'member-2': { uid: 'member-2', tenantId: 'tenant-1', role: 'standard_user', email: 'm2@firm.co.za' },
      },
    });
    const claimsLog: Array<{ uid: string; claims: Record<string, unknown> }> = [];
    const baseUrl = await startManagementApp({ db, authClaimsLog: claimsLog });

    const res = await fetch(`${baseUrl}/api/tenants/members/member-2`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: 'tenant-1' }),
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      success: boolean;
      removedUserId: string;
      currentUsers: number;
    };
    assert.equal(json.success, true);
    assert.equal(json.removedUserId, 'member-2');
    assert.equal(json.currentUsers, 2);

    assert.equal(db._collections.users.get('member-2')?.tenantId, null);
    assert.equal(db._collections.users.get('member-2')?.role, null);
    assert.equal(db._collections.user_profiles.get('member-2')?.tenantId, null);
    assert.equal(db._collections.tenants.get('tenant-1')?.currentUsers, 2);
    assert.equal(claimsLog.length, 1);
    assert.equal(claimsLog[0].uid, 'member-2');
    assert.equal(claimsLog[0].claims.tenantId, null);
  });

  it('blocks self-removal, owner removal, and cross-tenant member removal', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': { id: 'tenant-1', ownerId: 'owner-1', currentUsers: 3 },
      },
      users: {
        'owner-1': { uid: 'owner-1', tenantId: 'tenant-1', role: 'tenant_admin' },
        'other-member': { uid: 'other-member', tenantId: 'tenant-2', role: 'standard_user' },
      },
    });
    const baseUrl = await startManagementApp({
      db,
      identity: { uid: 'admin-1', tenantId: 'tenant-1', role: 'tenant_admin', isSuperAdmin: false },
    });

    const selfRes = await fetch(`${baseUrl}/api/tenants/members/admin-1`, { method: 'DELETE' });
    assert.equal(selfRes.status, 400);
    assert.equal(((await selfRes.json()) as { code?: string }).code, 'CANNOT_REMOVE_SELF');

    const ownerRes = await fetch(`${baseUrl}/api/tenants/members/owner-1`, { method: 'DELETE' });
    assert.equal(ownerRes.status, 403);
    assert.equal(((await ownerRes.json()) as { code?: string }).code, 'CANNOT_REMOVE_OWNER');

    const otherTenantRes = await fetch(`${baseUrl}/api/tenants/members/other-member`, { method: 'DELETE' });
    assert.equal(otherTenantRes.status, 404);
    assert.equal(((await otherTenantRes.json()) as { code?: string }).code, 'MEMBER_NOT_FOUND');
  });
});
