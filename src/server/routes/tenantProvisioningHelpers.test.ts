/**
 * ============================================================
 * FILE: src/server/routes/tenantProvisioningHelpers.test.ts
 * PURPOSE:
 *   Unit tests for transactional tenant provisioning helpers backing
 *   POST /api/register-tenant and POST /api/onboard.
 *
 * RESPONSIBILITIES:
 *   - Verify generateTenantId produces UUID-backed tenant IDs
 *   - Verify provisionRegisteredTenantTx enforces 409 on already-bound users
 *     and existing tenant IDs, preserves superadmin claims, and atomically
 *     creates an initial free subscription alongside tenant/user/profile docs
 *   - Verify provisionOnboardTx runs inside a transaction, checks ownerId and
 *     superadmin, blocks cross-tenant rebinding and concurrent slug races with
 *     409, preserves superadmin claims, and writes canonical role/maxUsers/workspaceType
 *
 * ARCHITECTURE ROLE:
 *   In-memory unit test suite runnable via tsx --test with zero network or
 *   live Firebase dependencies.
 *
 * KEY ELEMENTS:
 *   - createTransactionalMockFirestore
 *   - node:test assertions covering register-tenant and onboard invariants
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./tenantProvisioningHelpers.ts
 *   - ../../services/billing/planCatalog.ts
 *
 * DATA FLOW:
 *   Input: Synthetic decodedToken, claims, and in-memory Firestore store
 *   Output: TAP assertions verifying HTTP 409 conflicts, claims, and written docs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for hardened /api/register-tenant and /api/onboard routes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProvisioningConflictError,
  generateTenantId,
  provisionOnboardTx,
  provisionRegisteredTenantTx,
  type FirestoreDbLike,
  type FirestoreTransactionLike,
} from './tenantProvisioningHelpers.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

function createTransactionalMockFirestore(
  initial: Record<string, Record<string, Record<string, unknown>>> = {},
) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    tenants: { ...(initial.tenants || {}) },
    subscriptions: { ...(initial.subscriptions || {}) },
    users: { ...(initial.users || {}) },
    user_profiles: { ...(initial.user_profiles || {}) },
    layer_preferences: { ...(initial.layer_preferences || {}) },
  };
  let transactionCount = 0;

  const makeRef = (col: string, id: string) => ({ col, id });

  const db: FirestoreDbLike = {
    collection(col: string) {
      if (!store[col]) store[col] = {};
      return {
        doc(id: string) {
          return makeRef(col, id);
        },
      };
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const pendingWrites: Array<{
        col: string;
        id: string;
        payload: Record<string, unknown>;
        merge: boolean;
      }> = [];

      const tx: FirestoreTransactionLike = {
        async get(ref: unknown) {
          const { col, id } = ref as { col: string; id: string };
          const data = store[col]?.[id];
          return {
            exists: data !== undefined,
            data: () => (data ? { ...data } : undefined),
          };
        },
        set(
          ref: unknown,
          payload: object,
          opts?: { merge?: boolean },
        ) {
          const { col, id } = ref as { col: string; id: string };
          pendingWrites.push({
            col,
            id,
            payload: { ...(payload as Record<string, unknown>) },
            merge: Boolean(opts?.merge),
          });
        },
      };

      const result = await fn(tx);
      for (const write of pendingWrites) {
        if (!store[write.col]) store[write.col] = {};
        if (write.merge && store[write.col][write.id]) {
          store[write.col][write.id] = {
            ...store[write.col][write.id],
            ...write.payload,
          };
        } else {
          store[write.col][write.id] = { ...write.payload };
        }
      }
      return result;
    },
  };

  return { db, store, getTransactionCount: () => transactionCount };
}

describe('generateTenantId', () => {
  it('generates UUID-formatted tenant IDs', () => {
    const id1 = generateTenantId();
    const id2 = generateTenantId();
    assert.match(
      id1,
      /^tenant_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    assert.notEqual(id1, id2);
  });
});

describe('provisionRegisteredTenantTx (POST /api/register-tenant)', () => {
  it('atomically creates tenant, initial free subscription, user, and profile docs', async () => {
    const { db, store, getTransactionCount } = createTransactionalMockFirestore();
    const tenantId = generateTenantId();

    const result = await provisionRegisteredTenantTx(db, {
      uid: 'user-1',
      email: 'alice@example.com',
      tenantName: 'Acme Planning',
      tenantId,
      decodedToken: { uid: 'user-1', email: 'alice@example.com' },
      existingClaims: {},
      nowIso: '2026-12-28T00:00:00.000Z',
    });

    assert.equal(getTransactionCount(), 1);
    assert.equal(result.tenantId, tenantId);
    assert.equal(result.resolvedRole, 'tenant_admin');
    assert.equal(result.isSuperAdmin, false);
    assert.deepEqual(result.claims, { role: 'tenant_admin', tenantId });

    assert.equal(store.tenants[tenantId]?.ownerId, 'user-1');
    assert.equal(store.tenants[tenantId]?.workspaceType, 'organization');
    assert.equal(store.tenants[tenantId]?.maxUsers, PLAN_CATALOG.free.maxUsers);
    assert.equal(store.tenants[tenantId]?.currentUsers, 1);

    assert.equal(store.subscriptions[tenantId]?.planId, 'free');
    assert.equal(store.subscriptions[tenantId]?.status, 'active');
    assert.equal(store.subscriptions[tenantId]?.exportQuota, PLAN_CATALOG.free.exportQuota);
    assert.equal(store.subscriptions[tenantId]?.maxUsers, PLAN_CATALOG.free.maxUsers);
    assert.equal(store.subscriptions[tenantId]?.exportsUsed, 0);

    assert.equal(store.users['user-1']?.role, 'tenant_admin');
    assert.equal(store.users['user-1']?.tenantId, tenantId);
    assert.equal(store.user_profiles['user-1']?.tenantId, tenantId);
  });

  it('rejects already-bound users with HTTP 409 TENANT_REBIND_FORBIDDEN', async () => {
    const { db, store } = createTransactionalMockFirestore({
      users: {
        'user-bound': { uid: 'user-bound', tenantId: 'tenant-existing', role: 'standard_user' },
      },
    });
    const newTenantId = generateTenantId();

    await assert.rejects(
      () =>
        provisionRegisteredTenantTx(db, {
          uid: 'user-bound',
          email: 'bound@example.com',
          tenantName: 'Second Org',
          tenantId: newTenantId,
          decodedToken: { uid: 'user-bound' },
          existingClaims: {},
        }),
      (err: unknown) => {
        assert.ok(err instanceof ProvisioningConflictError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TENANT_REBIND_FORBIDDEN');
        return true;
      },
    );

    assert.equal(store.tenants[newTenantId], undefined);
    assert.equal(store.subscriptions[newTenantId], undefined);
  });

  it('rejects concurrent tenant ID collision with HTTP 409 TENANT_ALREADY_EXISTS', async () => {
    const { db } = createTransactionalMockFirestore({
      tenants: {
        'tenant-taken': { id: 'tenant-taken', ownerId: 'other-user' },
      },
    });

    await assert.rejects(
      () =>
        provisionRegisteredTenantTx(db, {
          uid: 'user-2',
          email: 'bob@example.com',
          tenantName: 'Collision Org',
          tenantId: 'tenant-taken',
          decodedToken: { uid: 'user-2' },
          existingClaims: {},
        }),
      (err: unknown) => {
        assert.ok(err instanceof ProvisioningConflictError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TENANT_ALREADY_EXISTS');
        return true;
      },
    );
  });

  it('preserves superadmin claim and role when called by a super_admin', async () => {
    const { db, store } = createTransactionalMockFirestore();
    const tenantId = generateTenantId();

    const result = await provisionRegisteredTenantTx(db, {
      uid: 'super-1',
      email: 'super@example.com',
      tenantName: 'Super Org',
      tenantId,
      decodedToken: { uid: 'super-1', superadmin: true, role: 'super_admin' },
      existingClaims: { superadmin: true, role: 'super_admin' },
    });

    assert.equal(result.isSuperAdmin, true);
    assert.equal(result.resolvedRole, 'super_admin');
    assert.equal(result.claims.superadmin, true);
    assert.equal(result.claims.role, 'super_admin');
    assert.equal(result.claims.tenantId, tenantId);
    assert.equal(store.users['super-1']?.isSuperAdmin, true);
    assert.equal(store.users['super-1']?.superadmin, true);
  });
});

describe('provisionOnboardTx (POST /api/onboard)', () => {
  it('writes canonical role, maxUsers, workspaceType, and ownerId inside a transaction', async () => {
    const { db, store, getTransactionCount } = createTransactionalMockFirestore();

    const result = await provisionOnboardTx(db, {
      uid: 'owner-1',
      email: 'owner@example.com',
      displayName: 'Owner One',
      photoURL: null,
      sanitizedTenantId: 'acme-studio',
      tenantName: 'Acme Studio',
      requestedRole: null,
      decodedToken: { uid: 'owner-1' },
      existingClaims: {},
    });

    assert.equal(getTransactionCount(), 1);
    assert.equal(result.targetRole, 'tenant_admin');
    assert.equal(store.tenants['acme-studio']?.ownerId, 'owner-1');
    assert.equal(store.tenants['acme-studio']?.workspaceType, 'organization');
    assert.equal(store.tenants['acme-studio']?.maxUsers, PLAN_CATALOG.free.maxUsers);
    assert.equal(store.tenants['acme-studio']?.currentUsers, 1);
    assert.equal(store.users['owner-1']?.role, 'tenant_admin');
    assert.equal(store.users['owner-1']?.workspaceType, 'organization');
    assert.equal(store.user_profiles['owner-1']?.role, 'tenant_admin');
  });

  it('rejects cross-tenant rebinding with HTTP 409 TENANT_REBIND_FORBIDDEN', async () => {
    const { db } = createTransactionalMockFirestore({
      users: {
        'user-a': { uid: 'user-a', tenantId: 'tenant-alpha', role: 'standard_user' },
      },
    });

    await assert.rejects(
      () =>
        provisionOnboardTx(db, {
          uid: 'user-a',
          email: 'a@example.com',
          displayName: 'User A',
          photoURL: null,
          sanitizedTenantId: 'tenant-beta',
          tenantName: 'Tenant Beta',
          requestedRole: null,
          decodedToken: { uid: 'user-a' },
          existingClaims: {},
        }),
      (err: unknown) => {
        assert.ok(err instanceof ProvisioningConflictError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TENANT_REBIND_FORBIDDEN');
        return true;
      },
    );
  });

  it('rejects slug takeover when tenant already exists with another ownerId', async () => {
    const { db } = createTransactionalMockFirestore({
      tenants: {
        'shared-slug': { id: 'shared-slug', ownerId: 'original-owner', name: 'Original' },
      },
    });

    await assert.rejects(
      () =>
        provisionOnboardTx(db, {
          uid: 'attacker-uid',
          email: 'attacker@example.com',
          displayName: 'Attacker',
          photoURL: null,
          sanitizedTenantId: 'shared-slug',
          tenantName: 'Hijacked',
          requestedRole: null,
          decodedToken: { uid: 'attacker-uid' },
          existingClaims: {},
        }),
      (err: unknown) => {
        assert.ok(err instanceof ProvisioningConflictError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'TENANT_ALREADY_EXISTS');
        return true;
      },
    );
  });

  it('preserves superadmin claim for super_admin callers onboarding to a tenant', async () => {
    const { db } = createTransactionalMockFirestore({
      tenants: {
        'existing-org': { id: 'existing-org', ownerId: 'someone-else', name: 'Existing Org' },
      },
    });

    const result = await provisionOnboardTx(db, {
      uid: 'super-uid',
      email: 'super@example.com',
      displayName: 'Super Admin',
      photoURL: null,
      sanitizedTenantId: 'existing-org',
      tenantName: 'Existing Org',
      requestedRole: 'tenant_admin',
      decodedToken: { uid: 'super-uid', superadmin: true },
      existingClaims: { superadmin: true, role: 'super_admin' },
    });

    assert.equal(result.isSuperAdmin, true);
    assert.equal(result.claims.superadmin, true);
    assert.equal(result.claims.tenantId, 'existing-org');
    assert.equal(result.claims.role, 'tenant_admin');
  });
});
