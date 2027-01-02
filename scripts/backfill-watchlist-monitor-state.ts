/**
 * ============================================================
 * FILE: scripts/backfill-watchlist-monitor-state.ts
 * PURPOSE:
 *   One-time, idempotent Firestore backfill script that populates
 *   server-managed schedule records in `watchlist_monitor_state/{watchlistId}`
 *   for all existing `watchlists` documents so `scheduledSpatialMonitoringAgent`
 *   can query due watchlists via the `(active, nextDueAt)` composite index
 *   instead of scanning the full `watchlists` collection.
 *
 * RESPONSIBILITIES:
 *   - Read all existing `watchlists` documents (never `.where('tenantId', ...)`)
 *   - Inspect existing `watchlist_monitor_snapshots` and `watchlist_monitor_state`
 *     to derive accurate `active`, `cadence`, `lastSuccessAt`, and `nextDueAt`
 *   - Commit batched Firestore writes (default 400/batch, safely under 500 limit)
 *   - Skip state documents that are already synchronized (idempotent re-runs)
 *   - Support `--dry-run` and `--batch-size=N` CLI options
 *   - Export `backfillWatchlistMonitorState` for deterministic unit testing
 *
 * ARCHITECTURE ROLE:
 *   Operational migration tooling invoked via
 *   `npx tsx scripts/backfill-watchlist-monitor-state.ts`.
 *
 * KEY ELEMENTS:
 *   - backfillWatchlistMonitorState
 *   - WatchlistStateBackfillSummary
 *   - WatchlistStateBackfillFirestoreLike
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - node:fs, node:path, node:url
 *   - ../functions/src/spatialMonitoringAgent.js
 *
 * DATA FLOW:
 *   Input:
 *     Firestore `watchlists`, `watchlist_monitor_snapshots`, and
 *     existing `watchlist_monitor_state` documents
 *   Output:
 *     Batched Firestore writes to `watchlist_monitor_state/{watchlistId}`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation for Cloud Tasks spatial monitoring fan-out.
 *
 * AI AGENT NOTES:
 *   - Never query `.where('tenantId', ...)` on `watchlists`.
 *   - Guard CLI execution behind an explicit entrypoint check so importing
 *     `backfillWatchlistMonitorState` in unit tests never boots Firebase.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  buildSnapshotId,
  buildWatchlistMonitorState,
  computeNextDueAt,
  extractWatchlistMonitoringConfig,
  type MonitorSnapshotDoc,
  type WatchlistMonitorStateDoc,
} from '../functions/src/spatialMonitoringAgent.js';

export const DEFAULT_STATE_BACKFILL_BATCH_SIZE = 400;

export interface BackfillStateDocRefLike {
  id: string;
}

export interface BackfillStateDocSnapshotLike {
  id: string;
  exists?: boolean;
  ref?: BackfillStateDocRefLike;
  data(): Record<string, unknown> | undefined;
}

export interface BackfillStateBatchLike {
  set(ref: BackfillStateDocRefLike, data: Record<string, unknown>): void;
  commit(): Promise<unknown>;
}

export interface WatchlistStateBackfillFirestoreLike {
  collection(name: string): {
    doc(id: string): BackfillStateDocRefLike & {
      get?: () => Promise<BackfillStateDocSnapshotLike>;
    };
    get(): Promise<{
      docs?: BackfillStateDocSnapshotLike[];
      forEach(cb: (doc: BackfillStateDocSnapshotLike) => void): void;
    }>;
  };
  batch(): BackfillStateBatchLike;
}

export interface WatchlistStateBackfillOptions {
  dryRun?: boolean;
  batchSize?: number;
  now?: () => Date;
}

export interface WatchlistStateBackfillSummary {
  scannedWatchlists: number;
  activeWatchlists: number;
  inactiveWatchlists: number;
  written: number;
  skippedUpToDate: number;
  batchesCommitted: number;
}

function isSameMonitorState(
  existing: WatchlistMonitorStateDoc | undefined,
  next: WatchlistMonitorStateDoc
): boolean {
  if (!existing) return false;
  return (
    existing.watchlistId === next.watchlistId &&
    existing.ownerUid === next.ownerUid &&
    existing.active === next.active &&
    existing.cadence === next.cadence &&
    existing.nextDueAt === next.nextDueAt
  );
}

/**
 * Backfills `watchlist_monitor_state/{watchlistId}` for all existing `watchlists`.
 * Pure against `WatchlistStateBackfillFirestoreLike` for deterministic unit testing.
 */
export async function backfillWatchlistMonitorState(
  db: WatchlistStateBackfillFirestoreLike,
  options: WatchlistStateBackfillOptions = {}
): Promise<WatchlistStateBackfillSummary> {
  const dryRun = options.dryRun ?? false;
  const batchSize = Math.min(
    500,
    Math.max(1, options.batchSize ?? DEFAULT_STATE_BACKFILL_BATCH_SIZE)
  );
  const nowDate = (options.now ?? (() => new Date()))();
  const nowIso = nowDate.toISOString();

  // Never query `.where('tenantId', ...)` on `watchlists`
  const [watchlistsSnap, existingStatesSnap, snapshotsSnap] = await Promise.all([
    db.collection('watchlists').get(),
    db.collection('watchlist_monitor_state').get(),
    db.collection('watchlist_monitor_snapshots').get(),
  ]);

  const watchlists: BackfillStateDocSnapshotLike[] = [];
  watchlistsSnap.forEach((doc) => watchlists.push(doc));

  const existingStates = new Map<string, WatchlistMonitorStateDoc>();
  existingStatesSnap.forEach((doc) => {
    const data = doc.data();
    if (data) {
      existingStates.set(doc.id, data as unknown as WatchlistMonitorStateDoc);
    }
  });

  const snapshotsById = new Map<string, MonitorSnapshotDoc>();
  snapshotsSnap.forEach((doc) => {
    const data = doc.data();
    if (data) {
      snapshotsById.set(doc.id, data as unknown as MonitorSnapshotDoc);
    }
  });

  const summary: WatchlistStateBackfillSummary = {
    scannedWatchlists: watchlists.length,
    activeWatchlists: 0,
    inactiveWatchlists: 0,
    written: 0,
    skippedUpToDate: 0,
    batchesCommitted: 0,
  };

  let batch = db.batch();
  let pendingInBatch = 0;

  for (const wlDoc of watchlists) {
    const data = wlDoc.data();
    if (!data) {
      summary.inactiveWatchlists += 1;
      continue;
    }

    const existingState = existingStates.get(wlDoc.id) ?? null;
    const baseState = buildWatchlistMonitorState(wlDoc.id, data, existingState, nowDate);

    let nextState = baseState;
    if (baseState.active && baseState.cadence) {
      summary.activeWatchlists += 1;
      const config = extractWatchlistMonitoringConfig(data);

      // Derive earliest nextDueAt and latest lastSuccessAt from existing register snapshots
      let earliestNextDueAt: string | null = null;
      let latestLastSuccessAt: string | null = existingState?.lastSuccessAt ?? null;
      let latestLastRunAt: string | null = existingState?.lastRunAt ?? null;

      for (const register of config.registers) {
        const snap = snapshotsById.get(buildSnapshotId(wlDoc.id, register));
        const candidateDue = computeNextDueAt(baseState.cadence, snap?.lastSuccessAt, nowDate);
        if (candidateDue && (!earliestNextDueAt || candidateDue < earliestNextDueAt)) {
          earliestNextDueAt = candidateDue;
        }
        if (snap?.lastSuccessAt && (!latestLastSuccessAt || snap.lastSuccessAt > latestLastSuccessAt)) {
          latestLastSuccessAt = snap.lastSuccessAt;
        }
        if (snap?.lastRunAt && (!latestLastRunAt || snap.lastRunAt > latestLastRunAt)) {
          latestLastRunAt = snap.lastRunAt;
        }
      }

      nextState = {
        ...baseState,
        nextDueAt: earliestNextDueAt ?? nowIso,
        lastRunAt: latestLastRunAt,
        lastSuccessAt: latestLastSuccessAt,
      };
    } else {
      summary.inactiveWatchlists += 1;
    }

    if (isSameMonitorState(existingState ?? undefined, nextState)) {
      summary.skippedUpToDate += 1;
      continue;
    }

    summary.written += 1;
    if (!dryRun) {
      const ref = db.collection('watchlist_monitor_state').doc(wlDoc.id);
      batch.set(ref, nextState as unknown as Record<string, unknown>);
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

function initAdminFirestore() {
  let projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  let databaseId = '(default)';

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (config.projectId) projectId = config.projectId;
    if (config.firestoreDatabaseId) databaseId = config.firestoreDatabaseId;
  }

  const appName = 'capewise-watchlist-monitor-state-backfill';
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
  const batchSizeArg = args.find((a) => a.startsWith('--batch-size='));
  const batchSize = batchSizeArg
    ? Number(batchSizeArg.slice('--batch-size='.length))
    : DEFAULT_STATE_BACKFILL_BATCH_SIZE;

  const db = initAdminFirestore();
  console.log(
    `[backfill-watchlist-monitor-state] Starting (${dryRun ? 'DRY RUN' : 'LIVE'}) with batchSize=${batchSize}`
  );
  const summary = await backfillWatchlistMonitorState(
    db as unknown as WatchlistStateBackfillFirestoreLike,
    { dryRun, batchSize }
  );
  console.log(
    `[backfill-watchlist-monitor-state] scanned=${summary.scannedWatchlists} active=${summary.activeWatchlists} inactive=${summary.inactiveWatchlists} written=${summary.written} upToDate=${summary.skippedUpToDate} batches=${summary.batchesCommitted}`
  );
}

const isDirectEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntrypoint) {
  main().catch((err) => {
    console.error('[backfill-watchlist-monitor-state] Failed:', err);
    process.exit(1);
  });
}
