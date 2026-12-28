/**
 * ============================================================
 * FILE: scripts/backfill-spatial-buckets.ts
 * PURPOSE:
 *   One-time, idempotent Firestore backfill script that populates the
 *   `spatialBuckets` zoom-13 tile key array on existing `property_data`
 *   and `erfs` documents so vector tile requests can query by spatial
 *   bucket instead of scanning full collections.
 *
 * RESPONSIBILITIES:
 *   - Compute deterministic `spatialBuckets` keys for point and polygon docs
 *   - Batch Firestore updates (respecting Firestore's 500-write batch cap)
 *   - Skip documents whose `spatialBuckets` array is already up to date
 *   - Support `--dry-run`, `--collections`, and `--batch-size` CLI options
 *   - Export `backfillCollectionSpatialBuckets` for deterministic unit tests
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via `npx tsx scripts/backfill-spatial-buckets.ts`.
 *
 * KEY ELEMENTS:
 *   - backfillCollectionSpatialBuckets
 *   - backfillSpatialBuckets
 *   - BackfillSummary
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *   - ../src/server/tiles/spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input:
 *     Firestore `property_data` and `erfs` documents
 *   Output:
 *     Batched Firestore updates setting `spatialBuckets: string[]`
 *
 * CHANGE NOTES:
 *   - Idempotent: re-running skips documents with identical sorted buckets.
 *   - Safe default batch size of 400 stays safely below Firestore's 500 limit.
 *
 * AI AGENT NOTES:
 *   - Guard CLI execution behind an explicit entrypoint check so importing
 *     `backfillCollectionSpatialBuckets` in unit tests never boots Firebase.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  SPATIAL_BUCKET_ZOOM,
  TILE_INDEX_STATUS_COLLECTION,
  computeDocumentSpatialBuckets,
  type SpatialBucketableDocument,
  type TileIndexStatusDocument,
} from '../src/server/tiles/spatialBuckets.ts';

export const DEFAULT_BACKFILL_COLLECTIONS = ['property_data', 'erfs'] as const;
export const DEFAULT_BACKFILL_BATCH_SIZE = 400;

export interface BackfillDocRefLike {
  id: string;
}

export interface BackfillStatusDocRefLike {
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
}

export interface BackfillDocSnapshotLike {
  id: string;
  ref: BackfillDocRefLike;
  data(): SpatialBucketableDocument;
}

export interface BackfillBatchLike {
  update(ref: BackfillDocRefLike, data: Record<string, unknown>): void;
  commit(): Promise<unknown>;
}

export interface BackfillCollectionLike {
  get(): Promise<{
    docs?: BackfillDocSnapshotLike[];
    forEach(cb: (doc: BackfillDocSnapshotLike) => void): void;
  }>;
  doc?(id: string): BackfillStatusDocRefLike;
}

export interface BackfillFirestoreLike {
  collection(name: string): BackfillCollectionLike;
  batch(): BackfillBatchLike;
}

export interface BackfillOptions {
  dryRun?: boolean;
  batchSize?: number;
  bucketZoom?: number;
  statusCollection?: string;
  now?: () => Date;
}

export interface BackfillCollectionSummary {
  collection: string;
  scanned: number;
  updated: number;
  skippedUpToDate: number;
  skippedNoGeometry: number;
  batchesCommitted: number;
}

function arraysEqual(a: unknown, b: readonly string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Backfills `spatialBuckets` for all documents in a single Firestore collection.
 * Pure against the `BackfillFirestoreLike` interface for deterministic unit testing.
 *
 * In live mode (`dryRun === false`), writes a server-only completeness marker to
 * `tile_index_status/{collectionName}` with `status: 'in_progress'` before scanning
 * and `status: 'complete'` (plus `bucketZoom` and completion metadata) only after
 * all batches commit successfully.
 */
export async function backfillCollectionSpatialBuckets(
  db: BackfillFirestoreLike,
  collectionName: string,
  options: BackfillOptions = {}
): Promise<BackfillCollectionSummary> {
  const dryRun = options.dryRun ?? false;
  const batchSize = Math.min(500, Math.max(1, options.batchSize ?? DEFAULT_BACKFILL_BATCH_SIZE));
  const bucketZoom = options.bucketZoom ?? SPATIAL_BUCKET_ZOOM;
  const statusCollection = options.statusCollection ?? TILE_INDEX_STATUS_COLLECTION;
  const now = options.now ?? (() => new Date());

  const statusCol = db.collection(statusCollection);
  const statusDocRef = !dryRun && typeof statusCol.doc === 'function' ? statusCol.doc(collectionName) : null;

  if (statusDocRef) {
    const startedAt = now().toISOString();
    const inProgressPayload: TileIndexStatusDocument = {
      collection: collectionName,
      status: 'in_progress',
      bucketZoom,
      startedAt,
      updatedAt: startedAt,
    };
    await statusDocRef.set({ ...inProgressPayload }, { merge: true });
  }

  const snapshot = await db.collection(collectionName).get();
  const docs: BackfillDocSnapshotLike[] = [];
  snapshot.forEach((doc) => docs.push(doc));

  const summary: BackfillCollectionSummary = {
    collection: collectionName,
    scanned: docs.length,
    updated: 0,
    skippedUpToDate: 0,
    skippedNoGeometry: 0,
    batchesCommitted: 0,
  };

  let batch = db.batch();
  let pendingInBatch = 0;

  for (const doc of docs) {
    const data = doc.data();
    const computedBuckets = computeDocumentSpatialBuckets(data, bucketZoom);
    if (computedBuckets.length === 0) {
      summary.skippedNoGeometry += 1;
      continue;
    }

    if (arraysEqual(data.spatialBuckets, computedBuckets)) {
      summary.skippedUpToDate += 1;
      continue;
    }

    summary.updated += 1;
    if (!dryRun) {
      batch.update(doc.ref, { spatialBuckets: computedBuckets });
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

  if (statusDocRef) {
    const completedAt = now().toISOString();
    const completePayload: TileIndexStatusDocument = {
      collection: collectionName,
      status: 'complete',
      bucketZoom,
      completedAt,
      updatedAt: completedAt,
      scanned: summary.scanned,
      updated: summary.updated,
      skippedUpToDate: summary.skippedUpToDate,
      skippedNoGeometry: summary.skippedNoGeometry,
      batchesCommitted: summary.batchesCommitted,
    };
    await statusDocRef.set({ ...completePayload }, { merge: true });
  }

  return summary;
}

export async function backfillSpatialBuckets(
  db: BackfillFirestoreLike,
  collections: readonly string[] = DEFAULT_BACKFILL_COLLECTIONS,
  options: BackfillOptions = {}
): Promise<BackfillCollectionSummary[]> {
  const results: BackfillCollectionSummary[] = [];
  for (const collectionName of collections) {
    results.push(await backfillCollectionSpatialBuckets(db, collectionName, options));
  }
  return results;
}

function initAdminFirestore() {
  let projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  let databaseId = '(default)';

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (config.projectId) projectId = config.projectId;
    if (config.firestoreDatabaseId) databaseId = config.firestoreDatabaseId;
  }

  const appName = 'capewise-spatial-bucket-backfill';
  let app = getApps().find((a) => a.name === appName);
  if (!app) {
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (serviceAccountKey) {
      app = initializeApp(
        { credential: cert(JSON.parse(serviceAccountKey)), projectId },
        appName
      );
    } else {
      app = initializeApp({ projectId }, appName);
    }
  }

  return databaseId && databaseId !== '(default)'
    ? getFirestore(app, databaseId)
    : getFirestore(app);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const collectionsArg = args.find((a) => a.startsWith('--collections='));
  const batchSizeArg = args.find((a) => a.startsWith('--batch-size='));

  const collections = collectionsArg
    ? collectionsArg
        .slice('--collections='.length)
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
    : [...DEFAULT_BACKFILL_COLLECTIONS];
  const batchSize = batchSizeArg
    ? Number(batchSizeArg.slice('--batch-size='.length))
    : DEFAULT_BACKFILL_BATCH_SIZE;

  const db = initAdminFirestore();
  console.log(
    `[backfill-spatial-buckets] Starting (${dryRun ? 'DRY RUN' : 'LIVE'}) for collections: ${collections.join(', ')}`
  );
  const summaries = await backfillSpatialBuckets(db as unknown as BackfillFirestoreLike, collections, {
    dryRun,
    batchSize,
  });

  for (const s of summaries) {
    console.log(
      `[backfill-spatial-buckets] ${s.collection}: scanned=${s.scanned} updated=${s.updated} upToDate=${s.skippedUpToDate} noGeometry=${s.skippedNoGeometry} batches=${s.batchesCommitted}`
    );
  }
}

const isDirectEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntrypoint) {
  main().catch((err) => {
    console.error('[backfill-spatial-buckets] Fatal error:', err);
    process.exit(1);
  });
}
