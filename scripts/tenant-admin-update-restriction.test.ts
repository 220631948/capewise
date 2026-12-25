/**
 * ============================================================
 * FILE: scripts/tenant-admin-update-restriction.test.ts
 * PURPOSE:
 *   Unit and contract tests verifying that:
 *   1. Authoritative seat limits resolve from SubscriptionStore / PLAN_CATALOG
 *      and ignore client-writable tenantData.maxUsers.
 *   2. Active workspace seat counts are derived from server-managed /users
 *      membership records rather than tenantData.currentUsers.
 *   3. Client tenancy helpers narrow updateTenant to safe profile fields and
 *      route removeMemberFromTenant through the server API.
 *   4. server.ts routes use authoritative seat enforcement and expose the
 *      authenticated DELETE /api/tenants/:tenantId/members/:userId endpoint.
 *
 * RUN:
 *   npx tsx --test scripts/tenant-admin-update-restriction.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  resolveAuthoritativeMaxUsers,
  countActiveTenantSeats,
  type SeatCountDbLike,
} from '../src/services/tenancy/seatEnforcement.ts';
import { PLAN_CATALOG } from '../src/services/billing/planCatalog.ts';

function createUsersDb(docs: Array<{ id: string; tenantId: string | null; disabled?: boolean; deleted?: boolean }>): SeatCountDbLike {
  return {
    collection: (name: string) => {
      assert.equal(name, 'users');
      return {
        where: (field: string, op: string, value: unknown) => {
          assert.equal(field, 'tenantId');
          assert.equal(op, '==');
          return {
            get: async () => {
              const matched = docs.filter((d) => d.tenantId === value);
              return {
                size: matched.length,
                docs: matched.map((d) => ({
                  id: d.id,
                  data: () => ({ ...d }),
                })),
              };
            },
          };
        },
      };
    },
  };
}

describe('Authoritative seat enforcement helpers', () => {
  test('resolveAuthoritativeMaxUsers prioritizes subscription.maxUsers, then PLAN_CATALOG, then free tier', () => {
    // Enterprise custom negotiated seat override stored on server-only subscription record
    assert.equal(
      resolveAuthoritativeMaxUsers({ planId: 'enterprise', maxUsers: 120 }),
      120
    );

    // Falls back to PLAN_CATALOG when subscription.maxUsers is absent or invalid
    assert.equal(
      resolveAuthoritativeMaxUsers({ planId: 'team', maxUsers: undefined as unknown as number }),
      PLAN_CATALOG.team.maxUsers
    );
    assert.equal(
      resolveAuthoritativeMaxUsers({ planId: 'pro', maxUsers: 0 }),
      PLAN_CATALOG.pro.maxUsers
    );

    // Falls back to free tier when no subscription exists
    assert.equal(resolveAuthoritativeMaxUsers(null), PLAN_CATALOG.free.maxUsers);
    assert.equal(resolveAuthoritativeMaxUsers(undefined), PLAN_CATALOG.free.maxUsers);
  });

  test('countActiveTenantSeats counts only active /users records bound to the tenant', async () => {
    const db = createUsersDb([
      { id: 'u1', tenantId: 'tenant-A' },
      { id: 'u2', tenantId: 'tenant-A' },
      { id: 'u3', tenantId: 'tenant-A', disabled: true },
      { id: 'u4', tenantId: 'tenant-A', deleted: true },
      { id: 'u5', tenantId: 'tenant-B' },
      { id: 'u6', tenantId: null },
    ]);

    assert.equal(await countActiveTenantSeats(db, 'tenant-A'), 2);
    assert.equal(await countActiveTenantSeats(db, 'tenant-B'), 1);
    assert.equal(await countActiveTenantSeats(db, 'tenant-C'), 0);
    assert.equal(await countActiveTenantSeats(db, '   '), 0);
  });
});

describe('Server and client tenancy contract checks', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const tenancySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/tenancy.ts'), 'utf8');

  test('POST /api/tenants/invites, GET /api/billing/subscription, and change-plan never trust tenantData.maxUsers or tenantData.currentUsers', () => {
    const inviteBlock = serverSrc.match(
      /app\.post\('\/api\/tenants\/invites'[\s\S]*?(?=app\.delete\('\/api\/tenants\/:tenantId\/members\/:userId')/
    );
    assert.ok(inviteBlock, 'POST /api/tenants/invites route must exist');
    assert.ok(
      inviteBlock[0].includes('resolveAuthoritativeMaxUsers('),
      'POST /api/tenants/invites must call resolveAuthoritativeMaxUsers'
    );
    assert.ok(
      inviteBlock[0].includes('countActiveTenantSeats('),
      'POST /api/tenants/invites must call countActiveTenantSeats'
    );
    assert.ok(
      !inviteBlock[0].includes('tenantData.maxUsers'),
      'POST /api/tenants/invites must NOT read tenantData.maxUsers'
    );
    assert.ok(
      !inviteBlock[0].includes('tenantData.currentUsers'),
      'POST /api/tenants/invites must NOT read tenantData.currentUsers'
    );

    const subBlock = serverSrc.match(
      /app\.get\("\/api\/billing\/subscription"[\s\S]*?(?=app\.get\(\s*"\/api\/billing\/invoices")/
    );
    assert.ok(subBlock, 'GET /api/billing/subscription route must exist');
    assert.ok(
      subBlock[0].includes('resolveAuthoritativeMaxUsers('),
      'GET /api/billing/subscription must call resolveAuthoritativeMaxUsers'
    );
    assert.ok(
      subBlock[0].includes('countActiveTenantSeats('),
      'GET /api/billing/subscription must call countActiveTenantSeats'
    );
    assert.ok(
      !subBlock[0].includes('tenantData.maxUsers'),
      'GET /api/billing/subscription must NOT read tenantData.maxUsers'
    );
    assert.ok(
      !subBlock[0].includes('tenantData.currentUsers'),
      'GET /api/billing/subscription must NOT read tenantData.currentUsers'
    );

    const changePlanBlock = serverSrc.match(
      /"\/api\/billing\/subscription\/change-plan"[\s\S]*?(?=const provider = resolvePaymentProvider)/
    );
    assert.ok(changePlanBlock, 'POST /api/billing/subscription/change-plan route must exist');
    assert.ok(
      changePlanBlock[0].includes('countActiveTenantSeats('),
      'POST /api/billing/subscription/change-plan must call countActiveTenantSeats'
    );
    assert.ok(
      !changePlanBlock[0].includes('tenantData.currentUsers'),
      'POST /api/billing/subscription/change-plan must NOT read tenantData.currentUsers'
    );
  });

  test('src/lib/tenancy.ts narrows updateTenant to safe profile fields and routes removeMemberFromTenant via server API', () => {
    assert.ok(
      tenancySrc.includes('SAFE_TENANT_PROFILE_FIELDS'),
      'src/lib/tenancy.ts must define SAFE_TENANT_PROFILE_FIELDS'
    );
    assert.ok(
      tenancySrc.includes('pickSafeTenantProfileUpdate'),
      'src/lib/tenancy.ts must filter updateTenant payloads via pickSafeTenantProfileUpdate'
    );
    assert.ok(
      !tenancySrc.includes('currentUsers: increment(-1)'),
      'removeMemberFromTenant must NOT decrement currentUsers directly from the client SDK'
    );
    assert.ok(
      tenancySrc.includes('/api/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(userId)}'),
      'removeMemberFromTenant must call DELETE /api/tenants/:tenantId/members/:userId'
    );
  });
});
