/**
 * ============================================================
 * FILE: src/server/routes/tenantMutationRoutes.test.ts
 * PURPOSE:
 *   Integration tests for PATCH /api/tenants/settings,
 *   POST /api/tenants/upgrade-workspace, DELETE /api/tenants/members/:userId,
 *   and authoritative seat-limit helpers.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Server } from 'node:http';
import {
  createUpdateTenantSettingsHandler,
  createUpgradeWorkspaceHandler,
  createRemoveTenantMemberHandler,
  resolveSubscriptionMaxUsers,
  resolveTenantMemberCount,
} from './tenantMutationRoutes.ts';
import { AuditLogService, InMemoryAuditLogStore } from '../../services/audit/AuditLogService.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

function createInMemoryFirestore(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  users?: Record<string, Record<string, unknown>>;
}) {
  const tenants = new Map<string, Record<string, unknown>>(Object.entries(seed?.tenants ?? {}));
  const subscriptions = new Map<string, Record<string, unknown>>(
    Object.entries(seed?.subscriptions ?? {})
  );
  const users = new Map<string, Record<string, unknown>>(Object.entries(seed?.users ?? {}));

  const collections: Record<string, Map<string, Record<string, unknown>>> = {
    tenants,
    subscriptions,
    users,
  };

  function makeDocRef(colName: string, id: string) {
    const map = collections[colName];
    if (!map) throw new Error(`Unexpected collection: ${colName}`);
    return {
      _colName: colName,
      _id: id,
      async get() {
        const data = map.get(id);
        return { exists: Boolean(data), id, data: () => (data ? { ...data } : undefined) };
      },
      async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
        const prev = opts?.merge ? map.get(id) ?? {} : {};
        map.set(id, { ...prev, ...patch });
      },
    };
  }

  const db: any = {
    collection(name: string) {
      const map = collections[name];
      if (!map) throw new Error(`Unexpected collection: ${name}`);
      return {
        doc(id: string) {
          return makeDocRef(name, id);
        },
        where(field: string, op: string, value: unknown) {
          return {
            async get() {
              const docs = Array.from(map.entries())
                .filter(([, data]) => (op === '==' ? data[field] === value : false))
                .map(([id, data]) => ({ id, data: () => ({ ...data }) }));
              return { docs, size: docs.length };
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          const map = collections[ref._colName];
          const prev = opts?.merge ? map.get(ref._id) ?? {} : {};
          map.set(ref._id, { ...prev, ...data });
        },
      };
      return fn(tx);
    },
    _state: { tenants, subscriptions, users },
  };

  return db;
}

const openServers: Server[] = [];

async function startMutationApp(options: {
  db: any;
  auditStore?: InMemoryAuditLogStore;
  identity?: {
    uid?: string;
    email?: string;
    tenantId?: string | null;
    role?: string;
    isSuperAdmin?: boolean;
  } | null;
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options.identity !== null) {
      const identity = options.identity ?? {
        uid: 'admin-1',
        email: 'admin@capewise.co.za',
        tenantId: 'tenant-1',
        role: 'tenant_admin',
        isSuperAdmin: false,
      };
      (req as any).auth = {
        identity,
        decodedToken: { uid: identity.uid, email: identity.email },
      };
    }
    next();
  });

  const auditStore = options.auditStore ?? new InMemoryAuditLogStore();
  const auditService = new AuditLogService(auditStore, 'test-audit-ip-salt');
  const deps = {
    getDb: () => options.db,
    getAuditLogService: () => auditService,
    sanitizeAgentText,
  };

  const testTenantMutationLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.patch(
    '/api/tenants/settings',
    testTenantMutationLimiter,
    createUpdateTenantSettingsHandler(deps)
  );
  app.post(
    '/api/tenants/upgrade-workspace',
    testTenantMutationLimiter,
    createUpgradeWorkspaceHandler(deps)
  );
  app.delete(
    '/api/tenants/members/:userId',
    testTenantMutationLimiter,
    createRemoveTenantMemberHandler(deps)
  );

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  openServers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No ephemeral port');
  return { baseUrl: `http://127.0.0.1:${address.port}`, auditStore };
}

after(() => {
  for (const s of openServers) {
    s.close();
  }
});

describe('Tenant Mutation API Routes', () => {
  it('PATCH /api/tenants/settings updates allowed settings, emits audit log, and preserves privileged fields', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Old Name',
          ownerId: 'owner-1',
          maxUsers: 2,
          currentUsers: 1,
          tier: 'standard',
          status: 'active',
        },
      },
    });
    const { baseUrl, auditStore } = await startMutationApp({ db });

    const res = await fetch(`${baseUrl}/api/tenants/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Table Mountain Spatial',
        primaryDomain: 'tablemountain.co.za',
        currency: 'ZAR',
        mfaEnabled: true,
        defaultZoom: '13',
      }),
    });

    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.tenant.name, 'Table Mountain Spatial');
    assert.equal(json.tenant.primaryDomain, 'tablemountain.co.za');
    assert.equal(json.tenant.maxUsers, 2);

    const saved = db._state.tenants.get('tenant-1');
    assert.equal(saved.name, 'Table Mountain Spatial');
    assert.equal(saved.maxUsers, 2);
    assert.equal(saved.tier, 'standard');

    const logs = await auditStore.queryEntries({ tenantId: 'tenant-1' });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'tenant.update');
    assert.equal(logs[0].outcome, 'success');
  });

  it('PATCH /api/tenants/settings rejects privileged fields with 400 PRIVILEGED_FIELD_FORBIDDEN', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': { id: 'tenant-1', name: 'Pilot', maxUsers: 2, currentUsers: 1, tier: 'standard', status: 'active' },
      },
    });
    const { baseUrl } = await startMutationApp({ db });

    for (const payload of [
      { name: 'Pilot', maxUsers: 999 },
      { currentUsers: 0 },
      { tier: 'enterprise' },
      { status: 'suspended' },
      { ownerId: 'attacker' },
      { ownerUid: 'attacker' },
      { workspaceType: 'organization' },
    ]) {
      const res = await fetch(`${baseUrl}/api/tenants/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
      const json: any = await res.json();
      assert.equal(json.code, 'PRIVILEGED_FIELD_FORBIDDEN');
    }

    assert.equal(db._state.tenants.get('tenant-1').maxUsers, 2);
    assert.equal(db._state.tenants.get('tenant-1').tier, 'standard');
  });

  it('PATCH /api/tenants/settings blocks cross-tenant updates and non-Enterprise whiteLabeling', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': { id: 'tenant-1', name: 'Spoofed Tier', tier: 'enterprise', maxUsers: 2 },
        'tenant-2': { id: 'tenant-2', name: 'Other Org', maxUsers: 2 },
      },
      subscriptions: {
        'tenant-1': { tenantId: 'tenant-1', planId: 'enterprise', status: 'canceled' },
      },
    });
    const { baseUrl } = await startMutationApp({ db });

    const crossTenantRes = await fetch(`${baseUrl}/api/tenants/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: 'tenant-2', name: 'Hijacked' }),
    });
    assert.equal(crossTenantRes.status, 403);
    assert.equal(((await crossTenantRes.json()) as any).code, 'TENANT_MISMATCH');

    const wlRes = await fetch(`${baseUrl}/api/tenants/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ whiteLabeling: true }),
    });
    assert.equal(wlRes.status, 403);
    assert.equal(((await wlRes.json()) as any).code, 'ENTERPRISE_REQUIRED');
  });

  it('POST /api/tenants/upgrade-workspace upgrades personal workspace using PLAN_CATALOG maxUsers and rejects client maxUsers', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Solo Analyst',
          ownerId: 'admin-1',
          workspaceType: 'personal',
          maxUsers: 1,
          currentUsers: 1,
          status: 'active',
        },
      },
    });
    const { baseUrl, auditStore } = await startMutationApp({ db });

    const badRes = await fetch(`${baseUrl}/api/tenants/upgrade-workspace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Cape Valuers', maxUsers: 50 }),
    });
    assert.equal(badRes.status, 400);
    assert.equal(((await badRes.json()) as any).code, 'PRIVILEGED_FIELD_FORBIDDEN');

    const okRes = await fetch(`${baseUrl}/api/tenants/upgrade-workspace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Cape Valuers' }),
    });
    assert.equal(okRes.status, 200);
    const json: any = await okRes.json();
    assert.equal(json.success, true);
    assert.equal(json.tenant.workspaceType, 'organization');
    assert.equal(json.tenant.name, 'Cape Valuers');
    assert.equal(json.tenant.maxUsers, PLAN_CATALOG.free.maxUsers);

    const logs = await auditStore.queryEntries({ tenantId: 'tenant-1' });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'tenant.workspace.upgraded');
  });

  it('DELETE /api/tenants/members/:userId atomically removes member, decrements currentUsers, and enforces guards', async () => {
    const db = createInMemoryFirestore({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Cape Valuers',
          ownerId: 'owner-1',
          maxUsers: 5,
          currentUsers: 3,
          status: 'active',
        },
      },
      users: {
        'owner-1': { uid: 'owner-1', email: 'owner@capewise.co.za', tenantId: 'tenant-1', role: 'owner' },
        'admin-1': { uid: 'admin-1', email: 'admin@capewise.co.za', tenantId: 'tenant-1', role: 'tenant_admin' },
        'member-1': { uid: 'member-1', email: 'analyst@capewise.co.za', tenantId: 'tenant-1', role: 'standard_user' },
        'foreign-1': { uid: 'foreign-1', email: 'other@other.co.za', tenantId: 'tenant-2', role: 'standard_user' },
      },
    });
    const { baseUrl, auditStore } = await startMutationApp({ db });

    // Self-removal blocked
    const selfRes = await fetch(`${baseUrl}/api/tenants/members/admin-1`, { method: 'DELETE' });
    assert.equal(selfRes.status, 400);
    assert.equal(((await selfRes.json()) as any).code, 'CANNOT_REMOVE_SELF');

    // Cross-tenant removal blocked
    const foreignRes = await fetch(`${baseUrl}/api/tenants/members/foreign-1`, { method: 'DELETE' });
    assert.equal(foreignRes.status, 403);
    assert.equal(((await foreignRes.json()) as any).code, 'TENANT_MISMATCH');

    // Owner removal blocked
    const ownerRes = await fetch(`${baseUrl}/api/tenants/members/owner-1`, { method: 'DELETE' });
    assert.equal(ownerRes.status, 403);
    assert.equal(((await ownerRes.json()) as any).code, 'CANNOT_REMOVE_OWNER');

    // Legitimate member removal succeeds
    const okRes = await fetch(`${baseUrl}/api/tenants/members/member-1`, { method: 'DELETE' });
    assert.equal(okRes.status, 200);
    const okJson: any = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.removedUserId, 'member-1');
    assert.equal(okJson.currentUsers, 2);

    assert.equal(db._state.users.get('member-1').tenantId, null);
    assert.equal(db._state.users.get('member-1').role, null);
    assert.equal(db._state.tenants.get('tenant-1').currentUsers, 2);

    const logs = await auditStore.queryEntries({ tenantId: 'tenant-1' });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'member.remove');
  });

  it('resolveSubscriptionMaxUsers and resolveTenantMemberCount ignore tampered tenant limits', async () => {
    assert.equal(resolveSubscriptionMaxUsers(null), PLAN_CATALOG.free.maxUsers);
    assert.equal(
      resolveSubscriptionMaxUsers({ planId: 'enterprise', status: 'canceled' }),
      PLAN_CATALOG.free.maxUsers
    );
    assert.equal(
      resolveSubscriptionMaxUsers({ planId: 'team', status: 'active' }),
      PLAN_CATALOG.team.maxUsers
    );

    const db = createInMemoryFirestore({
      users: {
        u1: { uid: 'u1', email: 'a@test.com', tenantId: 'tenant-1' },
        u2: { uid: 'u2', email: 'b@test.com', tenantId: 'tenant-1' },
        u3: { uid: 'u3', email: 'c@test.com', tenantId: 'tenant-1' },
      },
    });
    const count = await resolveTenantMemberCount(db, 'tenant-1', { currentUsers: 0 });
    assert.equal(count, 3);
  });
});
