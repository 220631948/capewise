/**
 * ============================================================
 * FILE: scripts/backfill-tasks-tenant-id.ts
 * PURPOSE:
 *   Idempotent Firestore backfill migration that populates `tenantId`
 *   on legacy `tasks` documents while preserving existing `ownerUid`
 *   access for current users.
 *
 * RESPONSIBILITIES:
 *   - Scan all documents in the `tasks` collection
 *   - Skip documents that already carry a non-empty `tenantId`
 *   - Resolve `tenantId` from `user_profiles/{ownerUid}` -> `users/{ownerUid}`
 *     -> `ownerUid` (solo-user scope fallback) with in-memory caching
 *   - Never mutate or remove `ownerUid`
 *   - Commit updates in batches <= 400 (safely below Firestore's 500 limit)
 *   - Support `--dry-run` and `--batch-size` CLI options
 *   - Export `backfillTasksTenantId` for deterministic unit tests
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via
 *   `npx tsx scripts/backfill-tasks-tenant-id.ts [--dry-run] [--batch-size=400]`.
 *
 * KEY ELEMENTS:
 *   - backfillTasksTenantId
 *   - TasksBackfillSummary
 *   - TasksBackfillFirestoreLike
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  Firestore `tasks`, `user_profiles`, and `users` collections
 *   Output: Batched updates setting `tenantId` on legacy task documents
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for tenant-wide task totals and tenant-scoped rules.
 *
 * AI AGENT NOTES:
 *   - Guard CLI execution behind an explicit entrypoint check so importing
 *     `backfillTasksTenantId` in unit tests never boots Firebase Admin.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export const DEFAULT_TASKS_BACKFILL_BATCH_SIZE = 400;

export interface TaskDocRefLike {
  id: string;
}

export interface TaskDocSnapshotLike {
  id: string;
  ref: TaskDocRefLike;
  data(): Record<string, unknown>;
}

export interface ProfileDocSnapshotLike {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface TasksBackfillBatchLike {
  update(ref: TaskDocRefLike, data: Record<string, unknown>): void;
  commit(): Promise<unknown>;
}

export interface TasksBackfillFirestoreLike {
  collection(name: string): {
    get(): Promise<{
      docs?: TaskDocSnapshotLike[];
      forEach?(cb: (doc: TaskDocSnapshotLike) => void): void;
    }>;
    doc(id: string): {
      get(): Promise<ProfileDocSnapshotLike>;
    };
  };
  batch(): TasksBackfillBatchLike;
}

export interface TasksBackfillOptions {
  dryRun?: boolean;
  batchSize?: number;
}

export interface TasksBackfillSummary {
  scanned: number;
  updated: number;
  skippedAlreadyScoped: number;
  skippedMissingOwner: number;
  soloFallbacks: number;
  batchesCommitted: number;
  dryRun: boolean;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveOwnerTenantId(
  db: TasksBackfillFirestoreLike,
  ownerUid: string,
  cache: Map<string, { tenantId: string; isSoloFallback: boolean }>,
): Promise<{ tenantId: string; isSoloFallback: boolean }> {
  const cached = cache.get(ownerUid);
  if (cached) return cached;

  for (const colName of ['user_profiles', 'users'] as const) {
    try {
      const snap = await db.collection(colName).doc(ownerUid).get();
      if (snap?.exists) {
        const tenantId = nonEmptyString(snap.data()?.tenantId);
        if (tenantId) {
          const resolved = { tenantId, isSoloFallback: false };
          cache.set(ownerUid, resolved);
          return resolved;
        }
      }
    } catch {
      // Continue to fallback lookup
    }
  }

  const solo = { tenantId: ownerUid, isSoloFallback: true };
  cache.set(ownerUid, solo);
  return solo;
}

/**
 * Idempotently backfills `tenantId` on all `tasks` documents lacking one.
 * Preserves existing `ownerUid` untouched on every document.
 */
export async function backfillTasksTenantId(
  db: TasksBackfillFirestoreLike,
  options: TasksBackfillOptions = {},
): Promise<TasksBackfillSummary> {
  const dryRun = options.dryRun ?? false;
  const batchSize = Math.min(500, Math.max(1, options.batchSize ?? DEFAULT_TASKS_BACKFILL_BATCH_SIZE));

  const summary: TasksBackfillSummary = {
    scanned: 0,
    updated: 0,
    skippedAlreadyScoped: 0,
    skippedMissingOwner: 0,
    soloFallbacks: 0,
    batchesCommitted: 0,
    dryRun,
  };

  const snap = await db.collection('tasks').get();
  const docs: TaskDocSnapshotLike[] = [];
  if (Array.isArray(snap.docs)) {
    docs.push(...snap.docs);
  } else if (typeof snap.forEach === 'function') {
    snap.forEach((d) => docs.push(d));
  }

  const profileCache = new Map<string, { tenantId: string; isSoloFallback: boolean }>();
  let batch = db.batch();
  let pendingInBatch = 0;

  for (const docSnap of docs) {
    summary.scanned += 1;
    const data = docSnap.data() || {};

    if (nonEmptyString(data.tenantId)) {
      summary.skippedAlreadyScoped += 1;
      continue;
    }

    const ownerUid = nonEmptyString(data.ownerUid);
    if (!ownerUid) {
      summary.skippedMissingOwner += 1;
      continue;
    }

    const { tenantId, isSoloFallback } = await resolveOwnerTenantId(db, ownerUid, profileCache);
    if (isSoloFallback) {
      summary.soloFallbacks += 1;
    }

    summary.updated += 1;

    if (!dryRun) {
      batch.update(docSnap.ref, { tenantId });
      pendingInBatch += 1;
      if (pendingInBatch >= batchSize) {
        await batch.commit();
        summary.batchesCommitted += 1;
        batch = db.batch();
        pendingInBatch = 0;
      }
    }
  }

  if (!dryRun && pendingInBatch > 0) {
    await batch.commit();
    summary.batchesCommitted += 1;
  }

  return summary;
}

function parseCliArgs(argv: string[]): TasksBackfillOptions {
  let dryRun = false;
  let batchSize = DEFAULT_TASKS_BACKFILL_BATCH_SIZE;
  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--batch-size=')) {
      const parsed = Number(arg.split('=')[1]);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 500) {
        batchSize = parsed;
      }
    }
  }
  return { dryRun, batchSize };
}

function initAdminFirestore() {
  if (getApps().length === 0) {
    const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.resolve(process.cwd(), 'serviceAccountKey.json');
    if (fs.existsSync(keyPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
      initializeApp({ credential: cert(serviceAccount) });
    } else {
      initializeApp();
    }
  }
  return getFirestore();
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  const opts = parseCliArgs(process.argv.slice(2));
  const db = initAdminFirestore();
  backfillTasksTenantId(db as unknown as TasksBackfillFirestoreLike, opts)
    .then((result) => {
      console.log('[backfill-tasks-tenant-id] completed:', JSON.stringify(result));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[backfill-tasks-tenant-id] failed:', err);
      process.exit(1);
    });
}
