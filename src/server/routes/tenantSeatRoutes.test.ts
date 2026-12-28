/**
 * ============================================================
 * FILE: src/server/routes/tenantSeatRoutes.test.ts
 * PURPOSE:
 *   Unit tests for authenticated server handlers replacing direct browser
 *   Firestore writes: POST /api/tenants/upgrade-to-organization and
 *   DELETE /api/tenants/members/:uid.
 *
 * RESPONSIBILITIES:
 *   - Verify upgrade-to-organization sets workspaceType='organization', maxUsers=2 (free catalog),
 *     preserves createdAt and currentUsers, and rejects cross-tenant requests.
 *   - Verify member removal clears users/user_profiles tenantId, decrements currentUsers
 *     atomically without allowing negative counts, preserves createdAt, and blocks unauthorized removals.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import type { SeatFirestoreLikeDb, SeatFirestoreTransaction } from '../../services/tenancy/TenantSeatService.ts';
import {
  createRemoveTenantMemberHandler,
  createUpgradeToOrganizationHandler,
} from './tenantSeatRoutes.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

interface MockDocRef {
  __col: string;
  id: string;
}

function createMockDb(initial: Record<string, Record<string, Record<string, unknown>>> = {}) {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    store.set(col, map);
  }

  const getCol = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name)!;
  };

  const db: SeatFirestoreLikeDb = {
    collection(name: string) {
      return {
        doc(id: string) {
          return { __col: name, id } as unknown as ReturnType<SeatFirestoreLikeDb['collection']>['doc'] extends (id: string) => infer R ? R : never;
        },
      };
    },
    async runTransaction<T>(fn: (tx: SeatFirestoreTransaction) => Promise<T>): Promise<T> {
      const writes: Array<() => void> = [];
      const tx: SeatFirestoreTransaction = {
        async get(ref: unknown) {
          const docRef = ref as MockDocRef;
          const data = getCol(docRef.__col).get(docRef.id);
          return {
            exists: data !== undefined,
            data: () => (data ? structuredClone(data) : undefined),
          };
        },
        set(ref: unknown, payload: unknown) {
          const docRef = ref as MockDocRef;
          writes.push(() => {
            getCol(docRef.__col).set(docRef.id, structuredClone(payload as Record<string, unknown>));
          });
        },
        update(ref: unknown, patch: Record<string, unknown>) {
          const docRef = ref as MockDocRef;
          writes.push(() => {
            const col = getCol(docRef.__col);
            const existing = col.get(docRef.id);
            if (!existing) throw new Error(`Missing ${docRef.__col}/${docRef.id}`);
            col.set(docRef.id, { ...existing, ...structuredClone(patch) });
          });
        },
      };
      const out = await fn(tx);
      for (const w of writes) w();
      return out;
    },
  };

  return { db, getCol };
}

function createMockRes() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, getStatus: () => statusCode, getBody: () => body };
}

test('POST /api/tenants/upgrade-to-organization assigns PLAN_CATALOG.free.maxUsers (2) and preserves createdAt', async () => {
  const originalCreatedAt = '2026-03-10T12:00:00.000Z';
  const { db, getCol } = createMockDb({
    tenants: {
      personal_u1: {
        id: 'personal_u1',
        name: "Solo's Workspace",
        workspaceType: 'personal',
        maxUsers: 1,
        currentUsers: 1,
        createdAt: originalCreatedAt,
      },
    },
  });

  const auditEvents: AuditLogInput[] = [];
  const handler = createUpgradeToOrganizationHandler({
    getDb: () => db,
    getAuditLogService: () => ({
      logEvent: async (ev) => {
        auditEvents.push(ev);
      },
    }),
  });

  const req = {
    body: { tenantId: 'personal_u1', name: 'Cape Town Spatial Studio' },
    ip: '127.0.0.1',
    auth: {
      decodedToken: { uid: 'u1', email: 'owner@studio.co.za' },
      identity: { role: 'tenant_admin', tenantId: 'personal_u1', isSuperAdmin: false },
    },
  } as unknown as AuthedRequest;

  const { res, getStatus, getBody } = createMockRes();
  await handler(req, res, () => {});

  assert.strictEqual(getStatus(), 200);
  const body = getBody() as {
    success: boolean;
    tenant: { workspaceType: string; maxUsers: number; currentUsers: number };
  };
  assert.strictEqual(body.success, true);
  assert.strictEqual(body.tenant.workspaceType, 'organization');
  assert.strictEqual(body.tenant.maxUsers, PLAN_CATALOG.free.maxUsers);
  assert.strictEqual(body.tenant.maxUsers, 2);
  assert.strictEqual(body.tenant.currentUsers, 1);

  const tenantDoc = getCol('tenants').get('personal_u1');
  assert.ok(tenantDoc);
  assert.strictEqual(tenantDoc.workspaceType, 'organization');
  assert.strictEqual(tenantDoc.maxUsers, 2);
  assert.strictEqual(tenantDoc.currentUsers, 1);
  assert.strictEqual(tenantDoc.createdAt, originalCreatedAt);
  assert.strictEqual(auditEvents.length, 1);
  assert.strictEqual(auditEvents[0].action, 'tenant.workspace.upgraded_to_organization');
});

test('POST /api/tenants/upgrade-to-organization blocks cross-tenant upgrades', async () => {
  const { db } = createMockDb({
    tenants: {
      tenant_b: { id: 'tenant_b', workspaceType: 'personal', maxUsers: 1, currentUsers: 1 },
    },
  });
  const handler = createUpgradeToOrganizationHandler({ getDb: () => db });

  const req = {
    body: { tenantId: 'tenant_b', name: 'Hijacked Org' },
    auth: {
      decodedToken: { uid: 'u1' },
      identity: { role: 'tenant_admin', tenantId: 'tenant_a', isSuperAdmin: false },
    },
  } as unknown as AuthedRequest;

  const { res, getStatus, getBody } = createMockRes();
  await handler(req, res, () => {});

  assert.strictEqual(getStatus(), 403);
  assert.strictEqual(getBody().code, 'TENANT_MISMATCH');
});

test('DELETE /api/tenants/members/:uid decrements currentUsers atomically without allowing negative counts', async () => {
  const originalCreatedAt = '2026-04-01T00:00:00.000Z';
  const { db, getCol } = createMockDb({
    tenants: {
      org_1: {
        id: 'org_1',
        workspaceType: 'organization',
        maxUsers: 2,
        currentUsers: 2,
        createdAt: originalCreatedAt,
      },
    },
    users: {
      member_1: { uid: 'member_1', tenantId: 'org_1', role: 'standard_user' },
      member_2: { uid: 'member_2', tenantId: 'org_1', role: 'standard_user' },
      member_3: { uid: 'member_3', tenantId: 'org_1', role: 'standard_user' },
    },
    user_profiles: {
      member_1: { uid: 'member_1', tenantId: 'org_1', role: 'standard_user' },
      member_2: { uid: 'member_2', tenantId: 'org_1', role: 'standard_user' },
      member_3: { uid: 'member_3', tenantId: 'org_1', role: 'standard_user' },
    },
  });

  const claimUpdates: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const handler = createRemoveTenantMemberHandler({
    getDb: () => db,
    getAdminAuth: () => ({
      setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
        claimUpdates.push({ uid, claims });
      },
    }) as unknown as Auth,
  });

  const makeReq = (uid: string) =>
    ({
      params: { uid },
      query: { tenantId: 'org_1' },
      body: {},
      ip: '127.0.0.1',
      auth: {
        decodedToken: { uid: 'admin_1', email: 'admin@org.co.za' },
        identity: { role: 'tenant_admin', tenantId: 'org_1', isSuperAdmin: false },
      },
    }) as unknown as AuthedRequest;

  // Remove 1st member: 2 -> 1
  const r1 = createMockRes();
  await handler(makeReq('member_1'), r1.res, () => {});
  assert.strictEqual(r1.getStatus(), 200);
  assert.strictEqual(r1.getBody().currentUsers, 1);
  assert.strictEqual(getCol('users').get('member_1')?.tenantId, null);
  assert.strictEqual(getCol('user_profiles').get('member_1')?.tenantId, null);
  assert.strictEqual(getCol('tenants').get('org_1')?.createdAt, originalCreatedAt);
  assert.strictEqual(claimUpdates.length, 1);

  // Remove 2nd member: 1 -> 0
  const r2 = createMockRes();
  await handler(makeReq('member_2'), r2.res, () => {});
  assert.strictEqual(r2.getStatus(), 200);
  assert.strictEqual(r2.getBody().currentUsers, 0);

  // Remove 3rd member when count is already 0: stays clamped at 0 (never negative)
  const r3 = createMockRes();
  await handler(makeReq('member_3'), r3.res, () => {});
  assert.strictEqual(r3.getStatus(), 200);
  assert.strictEqual(r3.getBody().currentUsers, 0);
  assert.strictEqual(getCol('tenants').get('org_1')?.currentUsers, 0);
  assert.strictEqual(getCol('tenants').get('org_1')?.createdAt, originalCreatedAt);
});
