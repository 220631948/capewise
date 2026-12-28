/**
 * ============================================================
 * FILE: scripts/backfill-tenant-caps.test.ts
 * PURPOSE:
 *   Unit tests for scripts/backfill-tenant-caps.ts verifying dry-run reporting,
 *   free-tier cap alignment (maxUsers: 2), grandfathering of legacy pilot teams
 *   with >2 members, protection of active Pro/Team/Enterprise subscriptions,
 *   preservation of personal workspaces, and idempotency across repeated runs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  backfillTenantCaps,
  parseCliArgs,
  type TenantBackfillFirestoreLike,
  type TenantDocData,
} from './backfill-tenant-caps.ts';
import { PLAN_CATALOG } from '../src/services/billing/planCatalog.ts';

function createInMemoryBackfillDb(seed: {
  tenants: Record<string, TenantDocData>;
  subscriptions?: Record<string, Record<string, unknown>>;
}) {
  const tenants = new Map<string, TenantDocData>(
    Object.entries(seed.tenants).map(([id, doc]) => [id, { ...doc }]),
  );
  const subscriptions = new Map<string, Record<string, unknown>>(
    Object.entries(seed.subscriptions ?? {}).map(([id, doc]) => [id, { ...doc }]),
  );
  let commitCount = 0;

  const db: TenantBackfillFirestoreLike = {
    collection(name: string) {
      if (name === 'tenants') {
        return {
          async get() {
            const docs = Array.from(tenants.entries()).map(([id, data]) => ({
              id,
              exists: true,
              ref: { id },
              data: () => ({ ...data }),
            }));
            return {
              docs,
              forEach(cb) {
                docs.forEach(cb);
              },
            };
          },
          doc(id: string) {
            return {
              async get() {
                const data = tenants.get(id);
                return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
              },
            };
          },
        };
      }
      if (name === 'subscriptions') {
        return {
          async get() {
            return { docs: [], forEach() {} };
          },
          doc(id: string) {
            return {
              async get() {
                const data = subscriptions.get(id);
                return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    batch() {
      const pending: Array<{ id: string; patch: Record<string, unknown> }> = [];
      return {
        update(ref, data) {
          pending.push({ id: ref.id, patch: { ...data } });
        },
        async commit() {
          commitCount += 1;
          for (const item of pending) {
            const existing = tenants.get(item.id) ?? {};
            tenants.set(item.id, { ...existing, ...item.patch });
          }
        },
      };
    },
  };

  return { db, tenants, subscriptions, getCommitCount: () => commitCount };
}

describe('backfillTenantCaps', () => {
  it('dry-run reports affected free tenants accurately without mutating Firestore and leaves paid Enterprise untouched', async () => {
    const { db, tenants, getCommitCount } = createInMemoryBackfillDb({
      tenants: {
        free_small: { workspaceType: 'organization', maxUsers: 50, currentUsers: 1 },
        free_pilot_4: { workspaceType: 'organization', maxUsers: 50, currentUsers: 4 },
        free_already_ok: { workspaceType: 'organization', maxUsers: 2, currentUsers: 2 },
        personal_solo: { workspaceType: 'personal', maxUsers: 1, currentUsers: 1 },
        paid_pro: { workspaceType: 'organization', maxUsers: 50, currentUsers: 3 },
        paid_team: { workspaceType: 'organization', maxUsers: 15, currentUsers: 9 },
        paid_enterprise: { workspaceType: 'organization', maxUsers: 50, currentUsers: 32 },
      },
      subscriptions: {
        paid_pro: { tenantId: 'paid_pro', planId: 'pro', status: 'active', maxUsers: 5 },
        paid_team: { tenantId: 'paid_team', planId: 'team', status: 'active', maxUsers: 15 },
        paid_enterprise: { tenantId: 'paid_enterprise', planId: 'enterprise', status: 'active', maxUsers: 50 },
      },
    });

    const summary = await backfillTenantCaps(db, {
      dryRun: true,
      nowIso: '2026-12-27T00:00:00.000Z',
    });

    assert.equal(summary.dryRun, true);
    assert.equal(summary.scanned, 7);
    assert.equal(summary.updated, 2);
    assert.equal(summary.updatedFreeToPlanCap, 1);
    assert.equal(summary.grandfatheredFreeTenants, 1);
    assert.equal(summary.skippedPaidEnterprise, 1);
    assert.equal(summary.skippedPaidSubscription, 2);
    assert.equal(summary.skippedPersonal, 1);
    assert.equal(summary.skippedUpToDate, 1);
    assert.equal(summary.batchesCommitted, 0);
    assert.equal(getCommitCount(), 0);

    // Verify no Firestore mutations occurred in dry-run
    assert.equal(tenants.get('free_small')?.maxUsers, 50);
    assert.equal(tenants.get('free_pilot_4')?.maxUsers, 50);
    assert.equal(tenants.get('paid_enterprise')?.maxUsers, 50);

    // Verify accurate per-tenant report
    assert.deepEqual(summary.affectedTenants, [
      {
        tenantId: 'free_small',
        planId: 'free',
        action: 'set_free_cap',
        previousMaxUsers: 50,
        nextMaxUsers: PLAN_CATALOG.free.maxUsers,
        currentUsers: 1,
      },
      {
        tenantId: 'free_pilot_4',
        planId: 'free',
        action: 'grandfather_free_pilot',
        previousMaxUsers: 50,
        nextMaxUsers: 4,
        currentUsers: 4,
        grandfatheredMaxUsers: 4,
      },
    ]);
  });

  it('reconciles free caps, grandfathers larger pilot teams, never downgrades paid tiers, and is idempotent on re-run', async () => {
    const { db, tenants, getCommitCount } = createInMemoryBackfillDb({
      tenants: {
        free_small: { workspaceType: 'organization', maxUsers: 50, currentUsers: 2 },
        free_pilot_4: { workspaceType: 'organization', maxUsers: 50, currentUsers: 4 },
        paid_pro_legacy: { workspaceType: 'organization', maxUsers: 50, currentUsers: 3 },
        paid_team_under: { workspaceType: 'organization', maxUsers: 5, currentUsers: 3 },
        paid_enterprise: { workspaceType: 'organization', maxUsers: 50, currentUsers: 40 },
        canceled_pro: { workspaceType: 'organization', maxUsers: 50, currentUsers: 1 },
      },
      subscriptions: {
        paid_pro_legacy: { tenantId: 'paid_pro_legacy', planId: 'pro', status: 'active', maxUsers: 5 },
        paid_team_under: { tenantId: 'paid_team_under', planId: 'team', status: 'active', maxUsers: 15 },
        paid_enterprise: { tenantId: 'paid_enterprise', planId: 'enterprise', status: 'active', maxUsers: 50 },
        canceled_pro: { tenantId: 'canceled_pro', planId: 'pro', status: 'canceled', maxUsers: 5 },
      },
    });

    const firstRun = await backfillTenantCaps(db, {
      dryRun: false,
      nowIso: '2026-12-27T01:00:00.000Z',
    });

    assert.equal(firstRun.updated, 4);
    assert.equal(firstRun.updatedFreeToPlanCap, 2); // free_small + canceled_pro
    assert.equal(firstRun.grandfatheredFreeTenants, 1); // free_pilot_4
    assert.equal(firstRun.updatedPaidUpward, 1); // paid_team_under raised 5 -> 15
    assert.equal(firstRun.skippedPaidSubscription, 1); // paid_pro_legacy never downgraded
    assert.equal(firstRun.skippedPaidEnterprise, 1); // paid_enterprise untouched
    assert.equal(firstRun.batchesCommitted, 1);
    assert.equal(getCommitCount(), 1);

    assert.equal(tenants.get('free_small')?.maxUsers, 2);
    assert.equal(tenants.get('free_pilot_4')?.maxUsers, 4);
    assert.equal(tenants.get('free_pilot_4')?.grandfatheredMaxUsers, 4);
    assert.equal(tenants.get('paid_pro_legacy')?.maxUsers, 50); // never downgraded
    assert.equal(tenants.get('paid_team_under')?.maxUsers, 15); // synced upward
    assert.equal(tenants.get('paid_enterprise')?.maxUsers, 50); // untouched
    assert.equal(tenants.get('canceled_pro')?.maxUsers, 2); // canceled falls back to free cap

    // Re-running must be strictly idempotent (0 updates, 0 batch commits)
    const secondRun = await backfillTenantCaps(db, {
      dryRun: false,
      nowIso: '2026-12-27T02:00:00.000Z',
    });
    assert.equal(secondRun.updated, 0);
    assert.equal(secondRun.batchesCommitted, 0);
    assert.equal(getCommitCount(), 1);
  });

  it('parses CLI flags (--dry-run and --batch-size)', () => {
    assert.deepEqual(parseCliArgs([]), { dryRun: false, batchSize: 400 });
    assert.deepEqual(parseCliArgs(['--dry-run', '--batch-size', '100']), {
      dryRun: true,
      batchSize: 100,
    });
    assert.deepEqual(parseCliArgs(['--batch-size', '999']), {
      dryRun: false,
      batchSize: 500,
    });
  });
});
