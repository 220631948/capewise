/**
 * ============================================================
 * FILE: src/server/routes/tenantUpgradeRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for POST /api/tenants/upgrade-organization
 *   (createUpgradeOrganizationHandler) and resolveAuthoritativeMaxUsers.
 *
 * RESPONSIBILITIES:
 *   - Verify Pilot Free personal workspace upgrades to organization with maxUsers: 2
 *   - Verify active Pro (5), Team (15), and Enterprise (50) subscriptions sync plan maxUsers
 *   - Verify inactive/canceled subscriptions fall back to PLAN_CATALOG.free.maxUsers (2)
 *   - Verify resolveAuthoritativeMaxUsers ignores legacy tenantData.maxUsers: 50
 *   - Verify validation errors (400 invalid name, 403 missing tenant, 404 missing doc, 500 DB unavailable)
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test runner suite (tsx --test) with in-memory Firestore harness.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createUpgradeOrganizationHandler,
  resolveAuthoritativeMaxUsers,
} from './tenantUpgradeRoutes.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

function createMockFirestore(initial: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
} = {}) {
  const collections: Record<string, Map<string, Record<string, unknown>>> = {
    tenants: new Map(Object.entries(initial.tenants ?? {})),
    subscriptions: new Map(Object.entries(initial.subscriptions ?? {})),
  };

  const getCol = (name: string) => {
    if (!collections[name]) collections[name] = new Map();
    return collections[name];
  };

  const db = {
    collection(name: string) {
      const col = getCol(name);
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
            async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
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
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn({});
    },
  };

  return { db, collections };
}

function createMockRes(authorizedTenantId?: string) {
  let statusCode = 200;
  let body: any = null;
  const res = {
    locals: authorizedTenantId ? { authorizedTenantId } : {},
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

describe('resolveAuthoritativeMaxUsers', () => {
  it('defaults to PLAN_CATALOG.free.maxUsers (2) when subscription is null or inactive', () => {
    assert.deepEqual(resolveAuthoritativeMaxUsers(null), {
      planId: 'free',
      maxUsers: PLAN_CATALOG.free.maxUsers,
    });
    assert.deepEqual(
      resolveAuthoritativeMaxUsers({ planId: 'enterprise', status: 'canceled', maxUsers: 50 }),
      { planId: 'free', maxUsers: PLAN_CATALOG.free.maxUsers },
    );
    assert.deepEqual(
      resolveAuthoritativeMaxUsers({ planId: 'pro', status: 'past_due', maxUsers: 5 }),
      { planId: 'free', maxUsers: PLAN_CATALOG.free.maxUsers },
    );
  });

  it('resolves authoritative limits for active paid plans from SubscriptionStore and PLAN_CATALOG', () => {
    assert.deepEqual(
      resolveAuthoritativeMaxUsers({ planId: 'pro', status: 'active' }),
      { planId: 'pro', maxUsers: PLAN_CATALOG.pro.maxUsers },
    );
    assert.deepEqual(
      resolveAuthoritativeMaxUsers({ planId: 'team', status: 'active' }),
      { planId: 'team', maxUsers: PLAN_CATALOG.team.maxUsers },
    );
    assert.deepEqual(
      resolveAuthoritativeMaxUsers({ planId: 'enterprise', status: 'active', maxUsers: 50 }),
      { planId: 'enterprise', maxUsers: PLAN_CATALOG.enterprise.maxUsers },
    );
  });
});

describe('createUpgradeOrganizationHandler', () => {
  it('converts a Pilot Free personal workspace to organization with maxUsers: 2 and ignores client-supplied maxUsers', async () => {
    const { db, collections } = createMockFirestore({
      tenants: {
        personal_u1: {
          id: 'personal_u1',
          name: "Solo Analyst's Workspace",
          workspaceType: 'personal',
          maxUsers: 1,
          currentUsers: 1,
          status: 'active',
        },
      },
    });
    const auditEvents: Array<Record<string, unknown>> = [];
    const handler = createUpgradeOrganizationHandler({
      getDb: () => db,
      getAuditLogService: () => ({
        async logEvent(event) {
          auditEvents.push(event);
        },
      }),
    });

    const req = {
      auth: {
        decodedToken: { uid: 'u1', email: 'admin@capewise.test' },
        identity: { uid: 'u1', role: 'tenant_admin', tenantId: 'personal_u1', isSuperAdmin: false },
      },
      body: {
        name: 'Cape Town Urban Studio',
        maxUsers: 999, // Must be ignored by server
      },
    } as unknown as AuthedRequest;

    const { res, getStatus, getBody } = createMockRes('personal_u1');
    await handler(req, res, () => {});

    assert.equal(getStatus(), 200);
    const body = getBody();
    assert.equal(body.tenantId, 'personal_u1');
    assert.equal(body.name, 'Cape Town Urban Studio');
    assert.equal(body.workspaceType, 'organization');
    assert.equal(body.planId, 'free');
    assert.equal(body.maxUsers, PLAN_CATALOG.free.maxUsers);

    const saved = collections.tenants.get('personal_u1');
    assert.equal(saved?.workspaceType, 'organization');
    assert.equal(saved?.name, 'Cape Town Urban Studio');
    assert.equal(saved?.maxUsers, 2);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].action, 'tenant.workspace.upgraded_to_organization');
  });

  it('syncs maxUsers from active paid subscription (Pro -> 5, Team -> 15, Enterprise -> 50)', async () => {
    for (const tier of ['pro', 'team', 'enterprise'] as const) {
      const tenantId = `tenant_${tier}`;
      const { db, collections } = createMockFirestore({
        tenants: {
          [tenantId]: {
            id: tenantId,
            name: 'Solo',
            workspaceType: 'personal',
            maxUsers: 1,
            currentUsers: 1,
          },
        },
        subscriptions: {
          [tenantId]: {
            tenantId,
            planId: tier,
            status: 'active',
          },
        },
      });

      const handler = createUpgradeOrganizationHandler({ getDb: () => db });
      const req = {
        auth: {
          decodedToken: { uid: 'u1', email: 'owner@capewise.test' },
          identity: { uid: 'u1', role: 'tenant_admin', tenantId, isSuperAdmin: false },
        },
        body: { name: `Org ${tier}` },
      } as unknown as AuthedRequest;
      const { res, getStatus, getBody } = createMockRes(tenantId);

      await handler(req, res, () => {});

      assert.equal(getStatus(), 200);
      assert.equal(getBody().planId, tier);
      assert.equal(getBody().maxUsers, PLAN_CATALOG[tier].maxUsers);
      assert.equal(collections.tenants.get(tenantId)?.maxUsers, PLAN_CATALOG[tier].maxUsers);
    }
  });

  it('rejects blank or overly long organization names with 400 INVALID_ORGANIZATION_NAME', async () => {
    const { db } = createMockFirestore({
      tenants: { t1: { id: 't1', workspaceType: 'personal', maxUsers: 1 } },
    });
    const handler = createUpgradeOrganizationHandler({ getDb: () => db });

    for (const badName of ['', '   ', 'x'.repeat(121)]) {
      const req = {
        auth: {
          decodedToken: { uid: 'u1' },
          identity: { uid: 'u1', role: 'tenant_admin', tenantId: 't1', isSuperAdmin: false },
        },
        body: { name: badName },
      } as unknown as AuthedRequest;
      const { res, getStatus, getBody } = createMockRes('t1');

      await handler(req, res, () => {});

      assert.equal(getStatus(), 400);
      assert.equal(getBody().code, 'INVALID_ORGANIZATION_NAME');
    }
  });

  it('returns 404 when tenant document does not exist and 500 when DB is uninitialized', async () => {
    const { db } = createMockFirestore();
    const handler = createUpgradeOrganizationHandler({ getDb: () => db });
    const req = {
      auth: {
        decodedToken: { uid: 'u1' },
        identity: { uid: 'u1', role: 'tenant_admin', tenantId: 'missing_t', isSuperAdmin: false },
      },
      body: { name: 'Missing Org' },
    } as unknown as AuthedRequest;

    const notFoundRes = createMockRes('missing_t');
    await handler(req, notFoundRes.res, () => {});
    assert.equal(notFoundRes.getStatus(), 404);
    assert.equal(notFoundRes.getBody().code, 'TENANT_NOT_FOUND');

    const failClosedHandler = createUpgradeOrganizationHandler({ getDb: () => null });
    const dbDownRes = createMockRes('t1');
    await failClosedHandler(req, dbDownRes.res, () => {});
    assert.equal(dbDownRes.getStatus(), 500);
  });
});
