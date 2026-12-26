/**
 * ============================================================
 * FILE: src/services/tenancy/TenantMembershipService.test.ts
 * PURPOSE:
 *   Unit tests for TenantMembershipService covering deterministic IDs,
 *   lazy and batch backfill from users/{uid}.tenantId, PLAN_CATALOG
 *   maxUsers parity, and seat capacity enforcement on activation.
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic composite IDs and role normalization
 *   - Verify resolveWorkspacePlanId and resolveEffectiveMaxUsers parity
 *   - Verify MembershipSeatLimitError (409 SEAT_LIMIT_REACHED) on full workspaces
 *   - Verify idempotent lazy and batch backfill from legacy users/{uid} bindings
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed via `npm run test:discover` and `tsx --test`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TenantMembershipService,
  MembershipSeatLimitError,
  membershipDocId,
  normalizeMembershipRole,
  resolveWorkspacePlanId,
  resolveEffectiveMaxUsers,
  TENANT_MEMBERSHIPS_COLLECTION,
} from './TenantMembershipService.ts';
import { PLAN_CATALOG } from '../billing/planCatalog.ts';

function createInMemoryDb(seed?: {
  users?: Record<string, Record<string, unknown>>;
  user_profiles?: Record<string, Record<string, unknown>>;
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  tenant_memberships?: Record<string, Record<string, unknown>>;
}) {
  const collections: Record<string, Map<string, Record<string, unknown>>> = {
    users: new Map(Object.entries(seed?.users || {})),
    user_profiles: new Map(Object.entries(seed?.user_profiles || {})),
    tenants: new Map(Object.entries(seed?.tenants || {})),
    subscriptions: new Map(Object.entries(seed?.subscriptions || {})),
    [TENANT_MEMBERSHIPS_COLLECTION]: new Map(Object.entries(seed?.tenant_memberships || {})),
  };

  function getMap(name: string) {
    if (!collections[name]) collections[name] = new Map();
    return collections[name];
  }

  const db = {
    collection(name: string) {
      const store = getMap(name);
      return {
        doc(id: string) {
          return {
            async get() {
              const data = store.get(id);
              return {
                id,
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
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
          return {
            async get() {
              const docs = Array.from(store.entries())
                .filter(([, data]) => op === '==' && data[field] === value)
                .map(([id, data]) => ({
                  id,
                  exists: true,
                  data: () => ({ ...data }),
                }));
              return { docs };
            },
          };
        },
        limit(n: number) {
          return {
            async get() {
              const docs = Array.from(store.entries())
                .slice(0, n)
                .map(([id, data]) => ({
                  id,
                  exists: true,
                  data: () => ({ ...data }),
                }));
              return { docs };
            },
          };
        },
      };
    },
  };

  return { db, collections };
}

test('membershipDocId and normalizeMembershipRole produce canonical values', () => {
  assert.equal(membershipDocId('uid-1', 'tenant-a'), 'uid-1__tenant-a');
  assert.equal(normalizeMembershipRole('super_admin'), 'super_admin');
  assert.equal(normalizeMembershipRole('superadmin'), 'super_admin');
  assert.equal(normalizeMembershipRole('tenant_admin'), 'tenant_admin');
  assert.equal(normalizeMembershipRole('owner'), 'tenant_admin');
  assert.equal(normalizeMembershipRole('user'), 'standard_user');
  assert.equal(normalizeMembershipRole(undefined), 'standard_user');
});

test('resolveWorkspacePlanId and resolveEffectiveMaxUsers align with PLAN_CATALOG', () => {
  assert.equal(resolveWorkspacePlanId({}, null), 'free');
  assert.equal(resolveEffectiveMaxUsers({}, null), PLAN_CATALOG.free.maxUsers);

  assert.equal(resolveWorkspacePlanId({}, { planId: 'team' }), 'team');
  assert.equal(resolveEffectiveMaxUsers({}, { planId: 'team' }), PLAN_CATALOG.team.maxUsers);

  // Explicit tenant maxUsers override takes precedence over plan default
  assert.equal(
    resolveEffectiveMaxUsers({ maxUsers: 25 }, { planId: 'team', maxUsers: 15 }),
    25
  );

  // Subscription maxUsers used when tenant doc lacks maxUsers
  assert.equal(
    resolveEffectiveMaxUsers({}, { planId: 'enterprise', maxUsers: 50 }),
    50
  );
});

test('ensureBackfilledMembershipForUser lazily backfills legacy users/{uid}.tenantId binding idempotently', async () => {
  const { db, collections } = createInMemoryDb({
    users: {
      'user-1': {
        uid: 'user-1',
        email: 'valuer@acme.co.za',
        tenantId: 'tenant-acme',
        roles: ['tenant_admin'],
      },
    },
    tenants: {
      'tenant-acme': {
        id: 'tenant-acme',
        name: 'Acme Valuers',
        maxUsers: 5,
        currentUsers: 1,
      },
    },
  });

  const service = new TenantMembershipService(db);
  const created = await service.ensureBackfilledMembershipForUser('user-1');
  assert.ok(created);
  assert.equal(created.uid, 'user-1');
  assert.equal(created.tenantId, 'tenant-acme');
  assert.equal(created.tenantName, 'Acme Valuers');
  assert.equal(created.role, 'tenant_admin');
  assert.equal(created.status, 'active');
  assert.equal(created.source, 'backfill');

  // Persisted under deterministic doc ID
  assert.ok(collections[TENANT_MEMBERSHIPS_COLLECTION].has('user-1__tenant-acme'));

  // Repeat call is idempotent and returns the same record
  const second = await service.ensureBackfilledMembershipForUser('user-1');
  assert.equal(second?.id, created.id);
  assert.equal(collections[TENANT_MEMBERSHIPS_COLLECTION].size, 1);
});

test('backfillAllUserMemberships migrates all bound users and skips unbound or already-migrated users', async () => {
  const { db, collections } = createInMemoryDb({
    users: {
      'u-1': { uid: 'u-1', tenantId: 't-1', role: 'tenant_admin', email: 'a@t1.co.za' },
      'u-2': { uid: 'u-2', tenantId: 't-2', role: 'standard_user', email: 'b@t2.co.za' },
      'u-unbound': { uid: 'u-unbound', email: 'solo@example.com' },
    },
    tenants: {
      't-1': { id: 't-1', name: 'Tenant One' },
      't-2': { id: 't-2', name: 'Tenant Two' },
    },
    tenant_memberships: {
      'u-1__t-1': {
        id: 'u-1__t-1',
        uid: 'u-1',
        tenantId: 't-1',
        tenantName: 'Tenant One',
        role: 'tenant_admin',
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  });

  const service = new TenantMembershipService(db);

  const dryRun = await service.backfillAllUserMemberships({ dryRun: true });
  assert.deepEqual(dryRun, { scanned: 3, created: 1, skipped: 2 });
  assert.equal(collections[TENANT_MEMBERSHIPS_COLLECTION].size, 1);

  const realRun = await service.backfillAllUserMemberships();
  assert.deepEqual(realRun, { scanned: 3, created: 1, skipped: 2 });
  assert.equal(collections[TENANT_MEMBERSHIPS_COLLECTION].size, 2);
  assert.equal(collections[TENANT_MEMBERSHIPS_COLLECTION].get('u-2__t-2')?.tenantName, 'Tenant Two');

  // Re-running creates nothing new
  const repeat = await service.backfillAllUserMemberships();
  assert.deepEqual(repeat, { scanned: 3, created: 0, skipped: 3 });
});

test('upsertMembership enforces maxUsers seat limit on new activations and allows updates to existing active members', async () => {
  const { db, collections } = createInMemoryDb({
    tenants: {
      'tenant-pilot': {
        id: 'tenant-pilot',
        name: 'Pilot Org',
        maxUsers: 2,
        currentUsers: 2,
      },
    },
    tenant_memberships: {
      'u-1__tenant-pilot': {
        id: 'u-1__tenant-pilot',
        uid: 'u-1',
        tenantId: 'tenant-pilot',
        tenantName: 'Pilot Org',
        role: 'tenant_admin',
        status: 'active',
      },
      'u-2__tenant-pilot': {
        id: 'u-2__tenant-pilot',
        uid: 'u-2',
        tenantId: 'tenant-pilot',
        tenantName: 'Pilot Org',
        role: 'standard_user',
        status: 'active',
      },
    },
  });

  const service = new TenantMembershipService(db);

  // Adding a 3rd member fails with MembershipSeatLimitError (409 SEAT_LIMIT_REACHED)
  await assert.rejects(
    async () => {
      await service.upsertMembership({
        uid: 'u-3',
        tenantId: 'tenant-pilot',
        tenantName: 'Pilot Org',
        role: 'standard_user',
        enforceSeatLimit: true,
        syncTenantSeatCount: true,
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof MembershipSeatLimitError);
      assert.equal(err.code, 'SEAT_LIMIT_REACHED');
      assert.equal(err.statusCode, 409);
      assert.equal(err.currentUsers, 2);
      assert.equal(err.maxUsers, 2);
      assert.equal(err.upgradeUrl, '/app/settings?tab=billing');
      return true;
    }
  );
  assert.equal(collections[TENANT_MEMBERSHIPS_COLLECTION].has('u-3__tenant-pilot'), false);

  // Updating an already-active member's role succeeds without tripping seat limit
  const updated = await service.upsertMembership({
    uid: 'u-2',
    tenantId: 'tenant-pilot',
    tenantName: 'Pilot Org',
    role: 'tenant_admin',
    enforceSeatLimit: true,
    syncTenantSeatCount: true,
  });
  assert.equal(updated.newlyActivated, false);
  assert.equal(updated.membership.role, 'tenant_admin');
});
