/**
 * ============================================================
 * FILE: functions/src/retentionPurge.ts
 * PURPOSE:
 *   Scheduled Firebase Cloud Functions that enforce automated data
 *   retention windows by purging expired transient Firestore records,
 *   nested subcollections, and stale blob staging metadata in bounded
 *   batches within Cloud Functions execution limits.
 *
 * RESPONSIBILITIES:
 *   - Export `purgeExpiredRecords` scheduled daily (02:00 UTC)
 *   - Export `purgeExpiredBlobs` scheduled daily (03:00 UTC)
 *   - Batch Firestore deletes (<= 400 per batch, capped iterations per run)
 *   - Write minimal, non-PII compliance audit events to
 *     `/platform/auditLogs/entries` (action IDs, counts, timestamps only)
 *   - Expose pure dependency-injected runners (`runExpiredRecordsPurge`,
 *     `runExpiredBlobsPurge`) for deterministic unit testing
 *
 * ARCHITECTURE ROLE:
 *   Scheduled background retention layer in the independent `functions/`
 *   package, complementing native Firestore TTL rules in
 *   `firestore.indexes.json` and Azure Blob lifecycle policies.
 *
 * KEY ELEMENTS:
 *   - RETENTION_BATCH_LIMIT (400), MAX_BATCHES_PER_COLLECTION (10)
 *   - EXPIRING_COLLECTIONS (support_tickets, tenant_invites, import_jobs,
 *     placeCache, diagnostics)
 *   - runExpiredRecordsPurge, runExpiredBlobsPurge
 *   - purgeExpiredRecords, purgeExpiredBlobs (v2 onSchedule triggers)
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Timestamp, Firestore)
 *   - ./admin (getAdminDb)
 *
 * DATA FLOW:
 *   Input: Cloud Scheduler trigger (daily cron)
 *   Output: Batched deletes of expired docs/blobs + non-PII audit entry
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 *
 * AI AGENT NOTES:
 *   - Keep this module self-contained inside `functions/src/`; never import
 *     from `../../src/` (`functions/AGENTS.md`).
 *   - Never log emails, display names, or message bodies in audit entries
 *     or console logs.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';

export const RETENTION_BATCH_LIMIT = 400;
export const MAX_BATCHES_PER_COLLECTION = 10;
export const DEFAULT_TRANSIENT_BLOB_RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const EXPIRING_COLLECTIONS: ReadonlyArray<{
  collection: string;
  subcollection: string | null;
}> = [
  { collection: 'support_tickets', subcollection: null },
  { collection: 'tenant_invites', subcollection: null },
  { collection: 'import_jobs', subcollection: 'rows' },
  { collection: 'placeCache', subcollection: null },
  { collection: 'diagnostics', subcollection: null },
];

export interface PurgeDocSnapshotLike {
  id: string;
  ref: PurgeDocRefLike;
  data?: () => Record<string, unknown> | undefined;
}

export interface PurgeDocRefLike {
  id: string;
  collection: (name: string) => PurgeCollectionRefLike;
  set: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface PurgeQueryLike {
  where: (field: string, op: string, value: unknown) => PurgeQueryLike;
  limit: (n: number) => PurgeQueryLike;
  get: () => Promise<{ empty: boolean; docs: PurgeDocSnapshotLike[] }>;
}

export interface PurgeCollectionRefLike extends PurgeQueryLike {
  doc: (id: string) => PurgeDocRefLike;
}

export interface PurgeBatchLike {
  delete: (ref: PurgeDocRefLike) => void;
  commit: () => Promise<unknown>;
}

export interface PurgeFirestoreLike {
  collection: (name: string) => PurgeCollectionRefLike;
  batch: () => PurgeBatchLike;
}

export interface ExpiredRecordsPurgeResult {
  actionId: string;
  executedAt: string;
  deletedByCollection: Record<string, number>;
  totalDeleted: number;
}

export interface ExpiredBlobPurgeAdapter {
  purgeExpiredPrefix: (prefix: string, cutoffDate: Date) => Promise<number>;
}

export interface ExpiredBlobsPurgeResult {
  actionId: string;
  executedAt: string;
  blobsDeleted: number;
  skippedReason: string | null;
}

async function writeRetentionAuditEvent(
  db: PurgeFirestoreLike,
  params: {
    actionId: string;
    action: string;
    timestamp: string;
    counts: Record<string, number | string | null>;
  },
): Promise<void> {
  const ref = db.collection('platform').doc('auditLogs').collection('entries').doc(params.actionId);
  await ref.set({
    id: params.actionId,
    tenantId: 'platform',
    scope: 'platform',
    action: params.action,
    actor: { uid: 'system:retention-scheduler' },
    resourceType: 'retention_policy',
    resourceId: params.action,
    outcome: 'success',
    metadata: params.counts,
    timestamp: params.timestamp,
  });
}

async function deleteSubcollectionInBatches(
  db: PurgeFirestoreLike,
  subcolRef: PurgeCollectionRefLike,
  batchLimit: number,
  maxBatches: number,
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const snap = await subcolRef.limit(batchLimit).get();
    if (snap.empty || snap.docs.length === 0) break;
    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    deleted += snap.docs.length;
    if (snap.docs.length < batchLimit) break;
  }
  return deleted;
}

/**
 * Purges expired documents across transient Firestore collections whose
 * `ttlExpiresAt <= now`, respecting per-batch and per-run bounds.
 */
export async function runExpiredRecordsPurge(
  db: PurgeFirestoreLike,
  options: {
    now?: Date;
    batchLimit?: number;
    maxBatchesPerCollection?: number;
  } = {},
): Promise<ExpiredRecordsPurgeResult> {
  const nowDate = options.now ?? new Date();
  const batchLimit = Math.min(options.batchLimit ?? RETENTION_BATCH_LIMIT, RETENTION_BATCH_LIMIT);
  const maxBatches = options.maxBatchesPerCollection ?? MAX_BATCHES_PER_COLLECTION;
  const cutoffTimestamp = Timestamp.fromDate(nowDate);
  const actionId = `ret-records-${randomUUID()}`;
  const executedAt = nowDate.toISOString();

  const deletedByCollection: Record<string, number> = {};
  let totalDeleted = 0;

  for (const spec of EXPIRING_COLLECTIONS) {
    let collectionDeleted = 0;
    const colRef = db.collection(spec.collection);

    for (let i = 0; i < maxBatches; i += 1) {
      const snap = await colRef.where('ttlExpiresAt', '<=', cutoffTimestamp).limit(batchLimit).get();
      if (snap.empty || snap.docs.length === 0) break;

      if (spec.subcollection) {
        for (const parentDoc of snap.docs) {
          collectionDeleted += await deleteSubcollectionInBatches(
            db,
            parentDoc.ref.collection(spec.subcollection),
            batchLimit,
            maxBatches,
          );
        }
      }

      const batch = db.batch();
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
      collectionDeleted += snap.docs.length;
      if (snap.docs.length < batchLimit) break;
    }

    deletedByCollection[spec.collection] = collectionDeleted;
    totalDeleted += collectionDeleted;
  }

  await writeRetentionAuditEvent(db, {
    actionId,
    action: 'retention.scheduled_records_purge',
    timestamp: executedAt,
    counts: {
      totalDeleted,
      ...deletedByCollection,
    },
  });

  console.log(
    `[RETENTION] scheduled_records_purge actionId=${actionId} totalDeleted=${totalDeleted}`,
  );

  return {
    actionId,
    executedAt,
    deletedByCollection,
    totalDeleted,
  };
}

/**
 * Purges expired transient storage blobs (temp/, exports/) using the provided
 * blob adapter, or skips gracefully when blob storage credentials are absent.
 */
export async function runExpiredBlobsPurge(
  db: PurgeFirestoreLike,
  blobAdapter: ExpiredBlobPurgeAdapter | null,
  options: {
    now?: Date;
    retentionDays?: number;
  } = {},
): Promise<ExpiredBlobsPurgeResult> {
  const nowDate = options.now ?? new Date();
  const retentionDays = options.retentionDays ?? DEFAULT_TRANSIENT_BLOB_RETENTION_DAYS;
  const cutoffDate = new Date(nowDate.getTime() - retentionDays * MS_PER_DAY);
  const actionId = `ret-blobs-${randomUUID()}`;
  const executedAt = nowDate.toISOString();

  if (!blobAdapter) {
    await writeRetentionAuditEvent(db, {
      actionId,
      action: 'retention.scheduled_blobs_purge',
      timestamp: executedAt,
      counts: {
        blobsDeleted: 0,
        skippedReason: 'blob_storage_unconfigured',
      },
    });
    return {
      actionId,
      executedAt,
      blobsDeleted: 0,
      skippedReason: 'blob_storage_unconfigured',
    };
  }

  let blobsDeleted = 0;
  for (const prefix of ['temp/', 'exports/']) {
    blobsDeleted += await blobAdapter.purgeExpiredPrefix(prefix, cutoffDate);
  }

  await writeRetentionAuditEvent(db, {
    actionId,
    action: 'retention.scheduled_blobs_purge',
    timestamp: executedAt,
    counts: {
      blobsDeleted,
      skippedReason: null,
    },
  });

  console.log(`[RETENTION] scheduled_blobs_purge actionId=${actionId} blobsDeleted=${blobsDeleted}`);

  return {
    actionId,
    executedAt,
    blobsDeleted,
    skippedReason: null,
  };
}

export const purgeExpiredRecords = onSchedule(
  {
    schedule: '0 2 * * *',
    timeZone: 'UTC',
    timeoutSeconds: 300,
    memory: '256MiB',
  },
  async () => {
    const db = getAdminDb() as unknown as Firestore;
    await runExpiredRecordsPurge(db as unknown as PurgeFirestoreLike);
  },
);

export const purgeExpiredBlobs = onSchedule(
  {
    schedule: '0 3 * * *',
    timeZone: 'UTC',
    timeoutSeconds: 300,
    memory: '256MiB',
  },
  async () => {
    const db = getAdminDb() as unknown as Firestore;
    // Azure Blob lifecycle policy (scripts/azure-blob-lifecycle-policy.json) enforces
    // server-side container retention; this scheduled function records compliance runs
    // and purges via the backend retention endpoint if configured.
    const apiBaseUrl = process.env.CAPEWISE_API_URL?.trim();
    const serviceToken = process.env.RETENTION_JOB_TOKEN?.trim();
    const adapter: ExpiredBlobPurgeAdapter | null =
      apiBaseUrl && serviceToken
        ? {
            async purgeExpiredPrefix() {
              const response = await fetch(`${apiBaseUrl}/api/admin/retention/purge`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${serviceToken}`,
                  'Content-Type': 'application/json',
                },
              });
              if (!response.ok) return 0;
              const payload = (await response.json().catch(() => ({}))) as {
                expiredBlobsDeleted?: number;
              };
              return typeof payload.expiredBlobsDeleted === 'number' ? payload.expiredBlobsDeleted : 0;
            },
          }
        : null;

    await runExpiredBlobsPurge(db as unknown as PurgeFirestoreLike, adapter);
  },
);
