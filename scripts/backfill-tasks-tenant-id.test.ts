/**
 * ============================================================
 * FILE: scripts/backfill-tasks-tenant-id.test.ts
 * PURPOSE:
 *   Deterministic unit tests for the idempotent tasks tenantId backfill
 *   migration (scripts/backfill-tasks-tenant-id.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify legacy tasks without tenantId receive their owner's tenantId
 *   - Verify existing ownerUid is never modified or removed
 *   - Verify re-running the backfill is idempotent (0 updates on second run)
 *   - Verify solo users without a tenantId fall back to ownerUid
 *   - Verify dryRun makes zero writes and batchSize chunks commits cleanly
 *
 * ARCHITECTURE ROLE:
 *   Offline unit test suite verifying migration safety without live Firestore.
 *
 * KEY ELEMENTS:
 *   - makeInMemoryDb, backfillTasksTenantId
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./backfill-tasks-tenant-id.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for tasks tenantId backfill verification.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  backfillTasksTenantId,
  type TasksBackfillFirestoreLike,
} from './backfill-tasks-tenant-id.ts';

function makeInMemoryDb(seed: {
  tasks: Record<string, Record<string, unknown>>;
  user_profiles?: Record<string, Record<string, unknown>>;
  users?: Record<string, Record<string, unknown>>;
}) {
  const tasks = new Map<string, Record<string, unknown>>(
    Object.entries(seed.tasks).map(([k, v]) => [k, { ...v }]),
  );
  const userProfiles = new Map<string, Record<string, unknown>>(
    Object.entries(seed.user_profiles ?? {}),
  );
  const users = new Map<string, Record<string, unknown>>(
    Object.entries(seed.users ?? {}),
  );

  let profileReads = 0;
  const committedBatches: Array<Array<{ id: string; data: Record<string, unknown> }>> = [];

  const db: TasksBackfillFirestoreLike = {
    collection(name: string) {
      if (name === 'tasks') {
        return {
          async get() {
            const docs = Array.from(tasks.entries()).map(([id, data]) => ({
              id,
              ref: { id },
              data: () => ({ ...data }),
            }));
            return { docs };
          },
          doc(id: string) {
            return {
              async get() {
                const d = tasks.get(id);
                return { exists: Boolean(d), data: () => (d ? { ...d } : undefined) };
              },
            };
          },
        };
      }
      const store = name === 'user_profiles' ? userProfiles : users;
      return {
        async get() {
          return { docs: [] };
        },
        doc(id: string) {
          return {
            async get() {
              profileReads += 1;
              const d = store.get(id);
              return { exists: Boolean(d), data: () => (d ? { ...d } : undefined) };
            },
          };
        },
      };
    },
    batch() {
      const ops: Array<{ id: string; data: Record<string, unknown> }> = [];
      return {
        update(ref, data) {
          ops.push({ id: ref.id, data: { ...data } });
        },
        async commit() {
          for (const op of ops) {
            const prev = tasks.get(op.id) ?? {};
            tasks.set(op.id, { ...prev, ...op.data });
          }
          committedBatches.push(ops);
        },
      };
    },
  };

  return { db, tasks, committedBatches, getProfileReads: () => profileReads };
}

test('backfillTasksTenantId populates tenantId idempotently while preserving ownerUid', async () => {
  const { db, tasks, committedBatches, getProfileReads } = makeInMemoryDb({
    tasks: {
      't-1': { ownerUid: 'u-1', title: 'Legacy org task 1' },
      't-2': { ownerUid: 'u-1', title: 'Legacy org task 2' },
      't-3': { ownerUid: 'u-solo', title: 'Solo user task' },
      't-4': { ownerUid: 'u-1', tenantId: 'tenant-acme', title: 'Already scoped' },
      't-5': { title: 'Orphaned without owner' },
    },
    user_profiles: {
      'u-1': { tenantId: 'tenant-acme' },
      'u-solo': { role: 'standard_user' },
    },
  });

  const firstRun = await backfillTasksTenantId(db, { batchSize: 2 });
  assert.equal(firstRun.scanned, 5);
  assert.equal(firstRun.updated, 3);
  assert.equal(firstRun.skippedAlreadyScoped, 1);
  assert.equal(firstRun.skippedMissingOwner, 1);
  assert.equal(firstRun.soloFallbacks, 1);
  assert.equal(firstRun.batchesCommitted, 2);
  assert.equal(committedBatches.length, 2);

  // Verify tenantId set and ownerUid untouched
  assert.equal(tasks.get('t-1')?.tenantId, 'tenant-acme');
  assert.equal(tasks.get('t-1')?.ownerUid, 'u-1');
  assert.equal(tasks.get('t-2')?.tenantId, 'tenant-acme');
  assert.equal(tasks.get('t-3')?.tenantId, 'u-solo');
  assert.equal(tasks.get('t-3')?.ownerUid, 'u-solo');

  // u-1 profile should be cached across t-1 and t-2 (1 read for u-1, 2 reads for u-solo across user_profiles + users)
  assert.equal(getProfileReads(), 3);

  // Second run must be completely idempotent
  const secondRun = await backfillTasksTenantId(db);
  assert.equal(secondRun.scanned, 5);
  assert.equal(secondRun.updated, 0);
  assert.equal(secondRun.skippedAlreadyScoped, 4);
  assert.equal(secondRun.batchesCommitted, 0);
});

test('backfillTasksTenantId respects dryRun without mutating Firestore documents', async () => {
  const { db, tasks, committedBatches } = makeInMemoryDb({
    tasks: {
      't-1': { ownerUid: 'u-1', title: 'Dry run task' },
    },
    user_profiles: {
      'u-1': { tenantId: 'tenant-dry' },
    },
  });

  const summary = await backfillTasksTenantId(db, { dryRun: true });
  assert.equal(summary.dryRun, true);
  assert.equal(summary.updated, 1);
  assert.equal(summary.batchesCommitted, 0);
  assert.equal(committedBatches.length, 0);
  assert.equal(tasks.get('t-1')?.tenantId, undefined);
});
