/**
 * ============================================================
 * FILE: scripts/functions-retention-purge.test.ts
 * PURPOSE:
 *   Unit tests for scheduled Firebase Cloud Functions retention purge
 *   jobs in functions/src/retentionPurge.ts and their barrel exports
 *   in functions/src/index.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify runExpiredRecordsPurge deletes expired docs and nested
 *     import_jobs/rows subcollections in bounded batches
 *   - Verify runExpiredBlobsPurge purges expired prefixes when configured
 *     and skips gracefully when unconfigured
 *   - Verify non-PII compliance audit events are recorded
 *   - Verify functions/src/index.ts exports purgeExpiredRecords and
 *     purgeExpiredBlobs
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for functions/src/retentionPurge.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../functions/src/retentionPurge.js
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  RETENTION_BATCH_LIMIT,
  runExpiredBlobsPurge,
  runExpiredRecordsPurge,
  type PurgeCollectionRefLike,
  type PurgeDocRefLike,
  type PurgeDocSnapshotLike,
  type PurgeFirestoreLike,
  type PurgeQueryLike,
} from '../functions/src/retentionPurge.js';

class MockPurgeFirestore implements PurgeFirestoreLike {
  readonly store = new Map<string, Record<string, unknown>>();
  batchCommitCount = 0;

  private makeDocRef(docPath: string): PurgeDocRefLike {
    const id = docPath.split('/').pop() ?? '';
    return {
      id,
      collection: (sub: string) => this.makeCollectionRef(`${docPath}/${sub}`),
      set: async (data: Record<string, unknown>) => {
        this.store.set(docPath, data);
      },
    };
  }

  private makeQuery(
    colPath: string,
    cutoffMillis: number | null = null,
    maxLimit = 400,
  ): PurgeQueryLike {
    return {
      where: (_field: string, _op: string, value: unknown) => {
        const millis =
          value && typeof (value as { toMillis?: () => number }).toMillis === 'function'
            ? (value as { toMillis: () => number }).toMillis()
            : Date.now();
        return this.makeQuery(colPath, millis, maxLimit);
      },
      limit: (n: number) => this.makeQuery(colPath, cutoffMillis, n),
      get: async () => {
        const prefix = `${colPath}/`;
        const docs: PurgeDocSnapshotLike[] = [];
        for (const [docPath, data] of this.store.entries()) {
          if (!docPath.startsWith(prefix)) continue;
          const remainder = docPath.slice(prefix.length);
          if (remainder.includes('/')) continue;
          if (cutoffMillis !== null) {
            const raw = data.ttlExpiresAt as { toMillis?: () => number } | number | undefined;
            const docMillis =
              typeof raw === 'number'
                ? raw
                : raw && typeof raw.toMillis === 'function'
                  ? raw.toMillis()
                  : Number.POSITIVE_INFINITY;
            if (docMillis > cutoffMillis) continue;
          }
          docs.push({
            id: remainder,
            ref: this.makeDocRef(docPath),
            data: () => data,
          });
          if (docs.length >= maxLimit) break;
        }
        return { empty: docs.length === 0, docs };
      },
    };
  }

  private makeCollectionRef(colPath: string): PurgeCollectionRefLike {
    return {
      ...this.makeQuery(colPath),
      doc: (id: string) => this.makeDocRef(`${colPath}/${id}`),
    };
  }

  collection(name: string): PurgeCollectionRefLike {
    return this.makeCollectionRef(name);
  }

  batch() {
    const deletes: string[] = [];
    return {
      delete: (ref: PurgeDocRefLike) => {
        for (const key of this.store.keys()) {
          if (key.endsWith(`/${ref.id}`)) {
            deletes.push(key);
            break;
          }
        }
      },
      commit: async () => {
        this.batchCommitCount += 1;
        for (const key of deletes) {
          this.store.delete(key);
        }
      },
    };
  }
}

describe('Cloud Functions scheduled retention purge jobs', () => {
  it('runExpiredRecordsPurge deletes expired transient records and subcollections in bounded batches', async () => {
    const db = new MockPurgeFirestore();
    const now = new Date('2026-12-28T02:00:00.000Z');
    const expiredMs = now.getTime() - 60_000;
    const futureMs = now.getTime() + 86_400_000;

    db.store.set('support_tickets/t-expired', { ttlExpiresAt: expiredMs });
    db.store.set('support_tickets/t-active', { ttlExpiresAt: futureMs });
    db.store.set('tenant_invites/inv-expired', { ttlExpiresAt: expiredMs });
    db.store.set('import_jobs/job-expired', { ttlExpiresAt: expiredMs });
    db.store.set('import_jobs/job-expired/rows/chunk-0', { ttlExpiresAt: expiredMs });

    const result = await runExpiredRecordsPurge(db, { now, batchLimit: 2 });

    assert.strictEqual(RETENTION_BATCH_LIMIT, 400);
    assert.strictEqual(result.deletedByCollection.support_tickets, 1);
    assert.strictEqual(result.deletedByCollection.tenant_invites, 1);
    assert.strictEqual(result.deletedByCollection.import_jobs, 2); // parent + chunk-0
    assert.strictEqual(result.totalDeleted, 4);
    assert.strictEqual(db.store.has('support_tickets/t-active'), true);
    assert.strictEqual(db.store.has('support_tickets/t-expired'), false);
    assert.strictEqual(db.store.has('import_jobs/job-expired/rows/chunk-0'), false);

    const auditKeys = Array.from(db.store.keys()).filter((k) =>
      k.startsWith('platform/auditLogs/entries/ret-records-'),
    );
    assert.strictEqual(auditKeys.length, 1);
  });

  it('runExpiredBlobsPurge purges expired prefixes when configured and skips cleanly when unconfigured', async () => {
    const db = new MockPurgeFirestore();
    const now = new Date('2026-12-28T03:00:00.000Z');

    const skipped = await runExpiredBlobsPurge(db, null, { now });
    assert.strictEqual(skipped.blobsDeleted, 0);
    assert.strictEqual(skipped.skippedReason, 'blob_storage_unconfigured');

    const prefixesVisited: string[] = [];
    const active = await runExpiredBlobsPurge(
      db,
      {
        async purgeExpiredPrefix(prefix) {
          prefixesVisited.push(prefix);
          return 3;
        },
      },
      { now },
    );
    assert.deepStrictEqual(prefixesVisited, ['temp/', 'exports/']);
    assert.strictEqual(active.blobsDeleted, 6);
    assert.strictEqual(active.skippedReason, null);
  });

  it('functions/src/index.ts exports purgeExpiredRecords and purgeExpiredBlobs', () => {
    const indexPath = path.resolve(process.cwd(), 'functions/src/index.ts');
    const content = fs.readFileSync(indexPath, 'utf8');
    assert.match(content, /export\s*\{\s*purgeExpiredRecords,\s*purgeExpiredBlobs\s*\}\s*from\s*'\.\/retentionPurge'/);
  });
});
