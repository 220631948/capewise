/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringAgent.ts
 * PURPOSE:
 *   Scheduled Firebase v2 Cloud Functions (`onSchedule`, `onTaskDispatched`,
 *   `onDocumentWritten`) that evaluate due CapeWise watchlists across
 *   bounding-box, radius, and polygon Areas of Interest (AOIs) using the
 *   unified spatial monitoring engine (`./spatialMonitoringCore`), indexed
 *   schedule tracking (`watchlist_monitor_state`), Cloud Tasks fan-out,
 *   deterministic keyed `match_logs`, and spatial-bucketed `erfs` queries.
 *
 * RESPONSIBILITIES:
 *   - Keep server-managed `watchlist_monitor_state/{watchlistId}` synchronized
 *     via `syncWatchlistMonitorState` (`onDocumentWritten('watchlists/{watchlistId}')`)
 *   - Paginate due active watchlists (`active == true && nextDueAt <= now`) in
 *     `scheduledSpatialMonitoringAgent` and fan out isolated tasks to
 *     `processSpatialMonitoringWatchlist` via Cloud Tasks
 *   - Execute single-watchlist monitoring workers in parallel per register,
 *     updating `watchlist_monitor_state/{watchlistId}.nextDueAt` on success
 *     while preserving prior snapshot baselines and retry eligibility on failures
 *   - Paginate `watchlists`, tenant-scoped `erfs`, and `match_logs` reads
 *     using explicit cursor batches, `.select()` field projections, and
 *     `(tenantId, spatialBuckets)` indexed `erfs` queries with cached fallback
 *   - Write deterministic keyed `match_logs` (`createMatchLogIfAbsent` ignoring
 *     `ALREADY_EXISTS` + O(1) `hasMatchLogByHash` legacy rollout check)
 *   - Delegate AOI validation, register polling, deterministic 64-char SHA-256
 *     change hashing, commit-before-snapshot ordering, compacted/size-bounded
 *     snapshot persistence (`watchlist_monitor_snapshots`), and fail-closed
 *     tenant verification to `./spatialMonitoringCore`
 *   - Never query `.where('tenantId', ...)` on `watchlists` (ownerUid-scoped)
 *
 * ARCHITECTURE ROLE:
 *   Cloud Functions entrypoint module re-exported from `functions/src/index.ts`.
 *   Firebase v2 scheduler, Cloud Tasks worker, Firestore trigger, and bounded
 *   Firestore adapter wrapper over `./spatialMonitoringCore`.
 *
 * KEY ELEMENTS:
 *   - scheduledSpatialMonitoringAgent — Firebase v2 `onSchedule` dispatcher
 *   - processSpatialMonitoringWatchlist — Firebase v2 `onTaskDispatched` worker
 *   - syncWatchlistMonitorState — Firebase v2 `onDocumentWritten` state sync
 *   - handleScheduledSpatialMonitoring, handleProcessSpatialMonitoringWatchlist
 *   - dispatchDueWatchlists, runWatchlistMonitoringWorker, handleWatchlistWritten
 *   - runScheduledSpatialMonitoring — testable paginated batch orchestrator with DI
 *   - createSpatialMonitoringFirestoreAdapter — bounded cursor-paginated adapter
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-functions/v2/tasks (onTaskDispatched)
 *   - firebase-functions/v2/firestore (onDocumentWritten)
 *   - firebase-admin/firestore (Firestore, Query types)
 *   - ./admin (getAdminDb, getAdminFunctions)
 *   - ./spatialMonitoringCore
 *   - ./spatialMonitoringGeometry
 *
 * DATA FLOW:
 *   Input:
 *     - Watchlist writes -> `syncWatchlistMonitorState` -> `watchlist_monitor_state`
 *     - Cloud Scheduler trigger -> `dispatchDueWatchlists` (indexed `active + nextDueAt`)
 *       -> Cloud Tasks queue `processSpatialMonitoringWatchlist`
 *     - Task dispatch -> `runWatchlistMonitoringWorker` -> single watchlist doc,
 *       `/users/{ownerUid}`, `watchlist_monitor_snapshots`, `(tenantId, spatialBuckets)`
 *       `erfs` (with cached cursor-paginated fallback), and verified CoCT FeatureServers
 *   Output:
 *     - Updated `watchlist_monitor_snapshots/{snapshotId}` baselines
 *     - Deduplicated unread `match_logs` documents with deterministic IDs and
 *       64-char SHA-256 `changeHash`
 *     - Updated `watchlist_monitor_state/{watchlistId}` schedule metadata
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Log enqueue and upstream worker errors and throw from extracted
 *     scheduler/Cloud Tasks handlers (`handleScheduledSpatialMonitoring`,
 *     `handleProcessSpatialMonitoringWatchlist`) so Cloud Scheduler and Cloud Tasks
 *     execute configured retries.
 *   - 2027-01-01: Unified PR #1954 (server-managed `watchlist_monitor_state`,
 *     Cloud Tasks fan-out, keyed `match_logs`, spatial-bucketed `erfs` queries)
 *     onto master's `./spatialMonitoringCore` unified engine (#1999).
 *   - 2026-12-31: Integrated PR #1880 hardening (deterministic `match_logs` IDs,
 *     commit-before-snapshot ordering, isolated catch-block snapshot error writes,
 *     and compacted/size-bounded snapshots) into `./spatialMonitoringCore`.
 *   - 2026-12-31: Merged master performance optimizations (deferred match_logs
 *     hash reads, run-scoped owner/erf promise caches, parallel register polling,
 *     and Firestore `.select()` field projections) onto `./spatialMonitoringCore`.
 *   - 2026-12-30: Unified onto `./spatialMonitoringCore` (64-char SHA-256 hashes,
 *     bbox/radius/polygon AOI support, legacy `filters.bbox` & `zoning` normalization)
 *     and replaced all unbounded `.get()` calls with cursor-paginated queries.
 *   - 2026-12-29: Initial implementation of scheduled spatial monitoring agents.
 *
 * AI AGENT NOTES:
 *   - Never query `.where('tenantId', ...)` on `watchlists`; watchlists are `ownerUid`-scoped.
 *   - Never issue unbounded `.get()` calls on `watchlists`, `erfs`, or `match_logs`.
 * ============================================================
 */

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import type { Firestore, Query } from 'firebase-admin/firestore';
import { getAdminDb, getAdminFunctions } from './admin';
import {
  COCT_MONITORING_ENDPOINTS,
  DEFAULT_ERFS_PAGE_SIZE,
  DEFAULT_EXISTING_HASHES_PAGE_SIZE,
  DEFAULT_WATCHLISTS_PAGE_SIZE,
  ERF_VALUATION_SELECT_FIELDS,
  FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT,
  FIRESTORE_BATCH_WRITE_LIMIT,
  MAX_CONCURRENT_WATCHLISTS,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  buildDeterministicMatchLogId,
  clampRecordCount,
  clampTimeoutMs,
  createSpatialMonitoringRunCache,
  evaluateWatchlistMonitoring,
  extractWatchlistMonitoringConfig,
  mapWithConcurrency,
  type MonitorSnapshotDoc,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
  type SpatialUserDoc,
  type SpatialWatchlistDoc,
  type WatchlistMonitorStateDoc,
} from './spatialMonitoringCore';
import { validateSpatialAoi, type MonitoringCadence } from './spatialMonitoringGeometry';

export {
  ALLOWED_MONITORING_HOSTS,
  CCT_PARCEL_OUT_FIELDS,
  COCT_MONITORING_ENDPOINTS,
  DEFAULT_ERFS_PAGE_SIZE,
  DEFAULT_EXISTING_HASHES_PAGE_SIZE,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  DEFAULT_WATCHLISTS_PAGE_SIZE,
  ERF_VALUATION_SELECT_FIELDS,
  FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT,
  MAX_CONCURRENT_WATCHLISTS,
  MAX_RESULT_RECORD_COUNT,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_RECORDS,
  MAX_SPATIAL_BUCKET_QUERY_KEYS,
  MAX_UPSTREAM_TIMEOUT_MS,
  MIN_UPSTREAM_TIMEOUT_MS,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  assertAllowedOutboundHost,
  buildDeterministicMatchLogId,
  buildMatchLogDocId,
  buildSnapshotId,
  clampRecordCount,
  clampTimeoutMs,
  compactAndBoundSnapshotRecords,
  computeCanonicalChangeFingerprint,
  computeDeterministicHash,
  computeRegisterDiff,
  createSpatialMonitoringRunCache,
  evaluateWatchlistMonitoring,
  extractWatchlistMonitoringConfig,
  isWatchlistDue,
  normalizeMatchLogRegisterKey,
  pollBuildingPlans,
  pollCoctPropertyAndZoning,
  pollErfValuations,
  pollHpozRegister,
  type MonitorSnapshotDoc,
  type NormalizedRegisterRecord,
  type PaginatedDocsResult,
  type PollErfValuationsOptions,
  type PollErfValuationsPreloaded,
  type RegisterDiffItem,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
  type SpatialMonitoringOwnerInfo,
  type SpatialMonitoringRunCache,
  type SpatialUserDoc,
  type SpatialWatchlistDoc,
  type WatchlistEvaluationResult,
  type WatchlistMonitorStateDoc,
  type WatchlistMonitorStatePage,
} from './spatialMonitoringCore';

export const SPATIAL_MONITORING_TASK_QUEUE = 'processSpatialMonitoringWatchlist';
export const DEFAULT_DISPATCH_PAGE_SIZE = 100;
export const MAX_DISPATCH_PAGES = 1_000;
export const TASK_DISPATCH_CONCURRENCY = 10;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface WatchlistTaskPayload {
  watchlistId: string;
  scheduledAt: string;
}

export interface DispatchRunSummary {
  pagesRead: number;
  dueWatchlists: number;
  tasksEnqueued: number;
  enqueueErrors: number;
}

export interface WorkerRunResult {
  watchlistId: string;
  status: 'evaluated' | 'skipped' | 'invalid_aoi' | 'missing';
  alertsWritten: number;
  upstreamErrors: number;
  registersPolled: number;
  nextDueAt: string | null;
}

export interface SpatialMonitoringDeps {
  dbAdapter?: SpatialMonitoringDbAdapter;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxResultRecordCount?: number;
  maxConcurrentWatchlists?: number;
  watchlistPageSize?: number;
  erfPageSize?: number;
  pageSize?: number;
  maxPages?: number;
  enqueueWatchlistTask?: (payload: WatchlistTaskPayload) => Promise<void>;
  endpoints?: Partial<typeof COCT_MONITORING_ENDPOINTS>;
}

export interface MonitoringRunSummary {
  evaluatedWatchlists: number;
  skippedWatchlists: number;
  invalidAoiWatchlists: number;
  alertsWritten: number;
  upstreamErrors: number;
}

export function cadenceToMs(cadence: MonitoringCadence | undefined | null): number | null {
  if (cadence === 'daily') return DAY_MS;
  if (cadence === 'weekly') return WEEK_MS;
  return null;
}

export function computeNextDueAt(
  cadence: MonitoringCadence | undefined | null,
  lastSuccessAt: string | undefined | null,
  now: Date
): string | null {
  const intervalMs = cadenceToMs(cadence);
  if (intervalMs === null) {
    return null;
  }
  if (!lastSuccessAt) {
    return now.toISOString();
  }
  const lastMs = Date.parse(lastSuccessAt);
  if (Number.isNaN(lastMs)) {
    return now.toISOString();
  }
  return new Date(lastMs + intervalMs).toISOString();
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === 6 || code === '6' || code === 'already-exists' || code === 'ALREADY_EXISTS') {
    return true;
  }
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && message.toUpperCase().includes('ALREADY_EXISTS');
}

export function buildWatchlistMonitorState(
  watchlistId: string,
  data: Record<string, unknown>,
  existingState: WatchlistMonitorStateDoc | null,
  now: Date,
  beforeData?: Record<string, unknown> | null
): WatchlistMonitorStateDoc {
  const nowIso = now.toISOString();
  const config = extractWatchlistMonitoringConfig(data);
  const aoiValidation = config.rawAoi ? validateSpatialAoi(config.rawAoi) : { valid: false };
  const active = Boolean(
    config.ownerUid &&
      config.alertsEnabled &&
      config.cadence &&
      config.cadence !== 'paused' &&
      config.registers.length > 0 &&
      aoiValidation.valid
  );

  if (!active) {
    return {
      watchlistId,
      ownerUid: config.ownerUid,
      active: false,
      cadence: config.cadence ?? null,
      nextDueAt: null,
      lastDispatchedAt: existingState?.lastDispatchedAt ?? null,
      lastRunAt: existingState?.lastRunAt ?? null,
      lastSuccessAt: existingState?.lastSuccessAt ?? null,
      updatedAt: nowIso,
    };
  }

  let nextDueAt: string;
  if (!existingState || !existingState.active || !existingState.nextDueAt) {
    nextDueAt = nowIso;
  } else {
    const prevConfig = beforeData ? extractWatchlistMonitoringConfig(beforeData) : null;
    const addedRegisters =
      prevConfig !== null &&
      config.registers.some((register) => !prevConfig.registers.includes(register));
    const aoiChanged =
      prevConfig !== null &&
      JSON.stringify(prevConfig.rawAoi ?? null) !== JSON.stringify(config.rawAoi ?? null);

    if (addedRegisters || aoiChanged) {
      nextDueAt = nowIso;
    } else if (existingState.cadence !== config.cadence) {
      nextDueAt = computeNextDueAt(config.cadence, existingState.lastSuccessAt, now) ?? nowIso;
    } else {
      nextDueAt = existingState.nextDueAt;
    }
  }

  return {
    watchlistId,
    ownerUid: config.ownerUid,
    active: true,
    cadence: config.cadence ?? null,
    nextDueAt,
    lastDispatchedAt: existingState?.lastDispatchedAt ?? null,
    lastRunAt: existingState?.lastRunAt ?? null,
    lastSuccessAt: existingState?.lastSuccessAt ?? null,
    updatedAt: nowIso,
  };
}

export async function handleWatchlistWritten(
  watchlistId: string,
  beforeData: Record<string, unknown> | null,
  afterData: Record<string, unknown> | null,
  deps: { dbAdapter?: SpatialMonitoringDbAdapter; now?: () => Date } = {}
): Promise<WatchlistMonitorStateDoc | null> {
  const adapter = deps.dbAdapter ?? createSpatialMonitoringFirestoreAdapter(getAdminDb());
  const nowDate = (deps.now ?? (() => new Date()))();

  if (!afterData) {
    await adapter.deleteMonitorState?.(watchlistId);
    return null;
  }

  const existingState = (await adapter.getMonitorState?.(watchlistId)) ?? null;
  const nextState = buildWatchlistMonitorState(
    watchlistId,
    afterData,
    existingState,
    nowDate,
    beforeData
  );

  if (
    existingState &&
    existingState.ownerUid === nextState.ownerUid &&
    existingState.active === nextState.active &&
    existingState.cadence === nextState.cadence &&
    existingState.nextDueAt === nextState.nextDueAt
  ) {
    return existingState;
  }

  await adapter.saveMonitorState?.(watchlistId, nextState);
  return nextState;
}

export function createSpatialMonitoringFirestoreAdapter(
  db: Firestore
): SpatialMonitoringDbAdapter {
  const listWatchlistsPage = async (limit: number, cursor?: string) => {
    // Never query `.where('tenantId', ...)` on `watchlists` (ownerUid-scoped contract)
    const pageSize = Math.max(1, Math.floor(limit));
    let queryRef: Query = db.collection('watchlists');
    if (typeof queryRef.select === 'function') {
      queryRef = queryRef.select(...WATCHLIST_MONITORING_SELECT_FIELDS);
    }
    if (typeof queryRef.orderBy === 'function') {
      queryRef = queryRef.orderBy('__name__').limit(pageSize + 1);
      if (cursor && cursor.trim()) {
        const cursorSnap = await db.collection('watchlists').doc(cursor.trim()).get();
        if (cursorSnap.exists) {
          queryRef = queryRef.startAfter(cursorSnap);
        }
      }
    }

    const snap = await queryRef.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursor =
      hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

    return {
      docs: pageDocs as SpatialWatchlistDoc[],
      nextCursor,
    };
  };

  const listErfsForTenantPage = async (
    tenantId: string | null,
    limit: number,
    cursor?: string
  ) => {
    const pageSize = Math.max(1, Math.floor(limit));
    // Legacy user without tenantId: only inspect legacy public erfs (tenantId == '')
    const tenantFilter = tenantId ?? '';
    let queryRef: Query = db.collection('erfs').where('tenantId', '==', tenantFilter);
    if (typeof queryRef.select === 'function') {
      queryRef = queryRef.select(...ERF_VALUATION_SELECT_FIELDS);
    }
    if (typeof queryRef.orderBy === 'function') {
      queryRef = queryRef.orderBy('__name__').limit(pageSize + 1);
      if (cursor && cursor.trim()) {
        const cursorSnap = await db.collection('erfs').doc(cursor.trim()).get();
        if (cursorSnap.exists) {
          queryRef = queryRef.startAfter(cursorSnap);
        }
      }
    }

    const snap = await queryRef.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursor =
      hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

    return {
      docs: pageDocs as SpatialErfDoc[],
      nextCursor,
    };
  };

  return {
    listWatchlistsPage,

    getWatchlists: async () => {
      const allDocs: SpatialWatchlistDoc[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = await listWatchlistsPage(DEFAULT_WATCHLISTS_PAGE_SIZE, cursor);
        allDocs.push(...page.docs);
        if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
          break;
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;
      } while (cursor);
      return allDocs;
    },

    getWatchlistDoc: async (watchlistId: string) => {
      const snap = await db.collection('watchlists').doc(watchlistId).get();
      if (!snap.exists) return null;
      return snap as unknown as SpatialWatchlistDoc;
    },

    getMonitorState: async (watchlistId: string) => {
      const snap = await db.collection('watchlist_monitor_state').doc(watchlistId).get();
      if (!snap.exists) return null;
      return snap.data() as WatchlistMonitorStateDoc;
    },

    saveMonitorState: async (watchlistId: string, state: WatchlistMonitorStateDoc) => {
      await db.collection('watchlist_monitor_state').doc(watchlistId).set(state);
    },

    deleteMonitorState: async (watchlistId: string) => {
      await db.collection('watchlist_monitor_state').doc(watchlistId).delete();
    },

    getDueMonitorStatesPage: async (nowIso: string, pageSize: number, cursor?: unknown) => {
      let query = db
        .collection('watchlist_monitor_state')
        .where('active', '==', true)
        .where('nextDueAt', '<=', nowIso)
        .orderBy('nextDueAt', 'asc')
        .limit(pageSize);

      if (cursor !== undefined && cursor !== null) {
        query = query.startAfter(cursor);
      }

      const snap = await query.get();
      const docs = snap.docs.map((doc) => ({
        id: doc.id,
        data: doc.data() as WatchlistMonitorStateDoc,
      }));
      const nextCursor = snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null;
      return { docs, nextCursor };
    },

    getUserDoc: async (uid: string) => {
      return (await db.collection('users').doc(uid).get()) as SpatialUserDoc;
    },

    getSnapshot: async (snapshotId: string) => {
      const snap = await db.collection('watchlist_monitor_snapshots').doc(snapshotId).get();
      if (!snap.exists) return null;
      return snap.data() as MonitorSnapshotDoc;
    },

    saveSnapshot: async (snapshotId: string, snapshot: MonitorSnapshotDoc) => {
      await db.collection('watchlist_monitor_snapshots').doc(snapshotId).set(snapshot);
    },

    listErfsForTenantPage,

    getErfsForTenant: async (tenantId: string | null) => {
      const allDocs: SpatialErfDoc[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = await listErfsForTenantPage(tenantId, DEFAULT_ERFS_PAGE_SIZE, cursor);
        allDocs.push(...page.docs);
        if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
          break;
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;
      } while (cursor);
      return allDocs;
    },

    getErfsForTenantBySpatialBuckets: async (
      tenantId: string | null,
      spatialBuckets: string[]
    ) => {
      if (spatialBuckets.length === 0) return [];
      const tenantKey = tenantId ?? '';
      const deduped = new Map<string, SpatialErfDoc>();
      const chunks: string[][] = [];
      for (let i = 0; i < spatialBuckets.length; i += FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT) {
        chunks.push(spatialBuckets.slice(i, i + FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT));
      }
      const snapshots = await Promise.all(
        chunks.map((chunk) => {
          const baseQuery = db
            .collection('erfs')
            .where('tenantId', '==', tenantKey)
            .where('spatialBuckets', 'array-contains-any', chunk);
          const query =
            typeof baseQuery.select === 'function'
              ? baseQuery.select(...ERF_VALUATION_SELECT_FIELDS)
              : baseQuery;
          return query.get();
        })
      );
      for (const snap of snapshots) {
        for (const doc of snap.docs) {
          if (!deduped.has(doc.id)) {
            deduped.set(doc.id, doc as SpatialErfDoc);
          }
        }
      }
      return Array.from(deduped.values());
    },

    tenantHasSpatialBucketedErfs: async (tenantId: string | null) => {
      const tenantKey = tenantId ?? '';
      const snap = await db
        .collection('erfs')
        .where('tenantId', '==', tenantKey)
        .limit(1)
        .select('spatialBuckets')
        .get();
      if (snap.empty || snap.docs.length === 0) {
        return true;
      }
      const sample = snap.docs[0].data();
      return Array.isArray(sample?.spatialBuckets) && sample.spatialBuckets.length > 0;
    },

    getExistingChangeHashes: async (watchlistId: string) => {
      const hashes = new Set<string>();
      const baseQuery: Query = db.collection('match_logs').where('watchlistId', '==', watchlistId);
      const projectedQuery: Query =
        typeof baseQuery.select === 'function' ? baseQuery.select('changeHash') : baseQuery;

      if (typeof projectedQuery.orderBy !== 'function') {
        const snap = await projectedQuery.get();
        for (const doc of snap.docs) {
          const hash = doc.data()?.changeHash;
          if (typeof hash === 'string' && hash.length > 0) {
            hashes.add(hash);
          }
        }
        return hashes;
      }

      const pageSize = DEFAULT_EXISTING_HASHES_PAGE_SIZE;
      let lastDoc: unknown = null;

      while (true) {
        let queryRef = projectedQuery.orderBy('__name__').limit(pageSize + 1);

        if (lastDoc) {
          queryRef = queryRef.startAfter(lastDoc);
        }

        const snap = await queryRef.get();
        const hasMore = snap.docs.length > pageSize;
        const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;

        for (const doc of pageDocs) {
          const hash = doc.data()?.changeHash;
          if (typeof hash === 'string' && hash.length > 0) {
            hashes.add(hash);
          }
        }

        if (!hasMore || pageDocs.length === 0) {
          break;
        }
        lastDoc = pageDocs[pageDocs.length - 1];
      }

      return hashes;
    },

    hasMatchLogByHash: async (watchlistId: string, changeHash: string) => {
      const snap = await db
        .collection('match_logs')
        .where('watchlistId', '==', watchlistId)
        .where('changeHash', '==', changeHash)
        .limit(1)
        .select('changeHash')
        .get();
      return !snap.empty && snap.docs.length > 0;
    },

    createMatchLogIfAbsent: async (docId: string, entry: Record<string, unknown>) => {
      try {
        await db.collection('match_logs').doc(docId).create(entry);
        return true;
      } catch (err: unknown) {
        if (isAlreadyExistsError(err)) {
          return false;
        }
        throw err;
      }
    },

    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      for (let i = 0; i < entries.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
        const chunk = entries.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
        const batch = db.batch();
        for (const entry of chunk) {
          const docId = buildDeterministicMatchLogId({
            watchlistId: String(entry.watchlistId ?? ''),
            sourceRegister:
              typeof entry.sourceRegister === 'string' ? entry.sourceRegister : undefined,
            erfNumber: String(entry.erfNumber ?? ''),
            changeFingerprint:
              typeof entry.changeHash === 'string' && entry.changeHash.trim().length > 0
                ? entry.changeHash
                : String(entry.changeSummary ?? ''),
          });
          const ref = db.collection('match_logs').doc(docId);
          batch.set(ref, entry);
        }
        await batch.commit();
      }
    },
  };
}

export async function runWatchlistMonitoringWorker(
  watchlistId: string,
  deps: SpatialMonitoringDeps = {}
): Promise<WorkerRunResult> {
  const adapter = deps.dbAdapter ?? createSpatialMonitoringFirestoreAdapter(getAdminDb());
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowIso = nowDate.toISOString();
  const timeoutMs = clampTimeoutMs(deps.timeoutMs);
  const maxRecordCount = clampRecordCount(deps.maxResultRecordCount);
  const erfPageSize = Math.max(1, Math.floor(deps.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE));
  const endpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };

  let doc: SpatialWatchlistDoc | null = null;
  if (adapter.getWatchlistDoc) {
    doc = await adapter.getWatchlistDoc(watchlistId);
  } else if (adapter.getWatchlists) {
    const all = await adapter.getWatchlists();
    doc = all.find((w) => w.id === watchlistId) ?? null;
  } else if (adapter.listWatchlistsPage) {
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    do {
      const page = await adapter.listWatchlistsPage(DEFAULT_WATCHLISTS_PAGE_SIZE, cursor);
      const match = page.docs.find((w) => w.id === watchlistId);
      if (match) {
        doc = match;
        break;
      }
      if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
        break;
      }
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (cursor);
  }

  const data = doc?.data();
  if (!doc || !data) {
    await adapter.deleteMonitorState?.(watchlistId);
    return {
      watchlistId,
      status: 'missing',
      alertsWritten: 0,
      upstreamErrors: 0,
      registersPolled: 0,
      nextDueAt: null,
    };
  }

  const runCache = createSpatialMonitoringRunCache(adapter, erfPageSize);
  const result = await evaluateWatchlistMonitoring(doc.id, data, {
    mode: 'scheduled',
    adapter,
    fetchImpl,
    nowDate,
    timeoutMs,
    maxRecordCount,
    erfPageSize,
    endpoints,
    runCache,
  });

  if (result.invalidAoi) {
    if (adapter.saveMonitorState) {
      const existing = (await adapter.getMonitorState?.(doc.id)) ?? null;
      await adapter.saveMonitorState(
        doc.id,
        buildWatchlistMonitorState(doc.id, data, existing, nowDate)
      );
    }
    return {
      watchlistId: doc.id,
      status: 'invalid_aoi',
      alertsWritten: 0,
      upstreamErrors: 0,
      registersPolled: 0,
      nextDueAt: null,
    };
  }

  if (result.skipped) {
    if (adapter.saveMonitorState) {
      const existing = (await adapter.getMonitorState?.(doc.id)) ?? null;
      await adapter.saveMonitorState(
        doc.id,
        buildWatchlistMonitorState(doc.id, data, existing, nowDate)
      );
    }
    return {
      watchlistId: doc.id,
      status: 'skipped',
      alertsWritten: 0,
      upstreamErrors: 0,
      registersPolled: 0,
      nextDueAt: null,
    };
  }

  const config = extractWatchlistMonitoringConfig(data);
  const cadence = config.cadence;
  let earliestNextDueAt: string | null = null;
  for (const register of config.registers) {
    const candidateDue = computeNextDueAt(
      cadence,
      result.registerLastSuccessAt?.[register],
      nowDate
    );
    if (candidateDue && (!earliestNextDueAt || candidateDue < earliestNextDueAt)) {
      earliestNextDueAt = candidateDue;
    }
  }

  if (adapter.saveMonitorState && cadence) {
    const existingState = (await adapter.getMonitorState?.(doc.id)) ?? null;
    const updatedState: WatchlistMonitorStateDoc = {
      watchlistId: doc.id,
      ownerUid: config.ownerUid,
      active: true,
      cadence,
      nextDueAt: earliestNextDueAt ?? nowIso,
      lastDispatchedAt: existingState?.lastDispatchedAt ?? null,
      lastRunAt: nowIso,
      lastSuccessAt:
        result.upstreamErrors.length === 0 && result.registersChecked.length > 0
          ? nowIso
          : (existingState?.lastSuccessAt ?? null),
      updatedAt: nowIso,
    };
    await adapter.saveMonitorState(doc.id, updatedState);
  }

  if (result.upstreamErrors.length > 0) {
    console.error(
      `[spatialMonitoringAgent] Worker encountered ${result.upstreamErrors.length} upstream error(s) for watchlist ${doc.id}:`,
      result.upstreamErrors
    );
  }

  return {
    watchlistId: doc.id,
    status: 'evaluated',
    alertsWritten: result.createdMatchLogs,
    upstreamErrors: result.upstreamErrors.length,
    registersPolled: result.registersChecked.length,
    nextDueAt: earliestNextDueAt,
  };
}

export async function dispatchDueWatchlists(
  deps: SpatialMonitoringDeps = {}
): Promise<DispatchRunSummary> {
  const adapter = deps.dbAdapter ?? createSpatialMonitoringFirestoreAdapter(getAdminDb());
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowIso = nowDate.toISOString();
  const pageSize = Math.max(1, Math.min(500, deps.pageSize ?? DEFAULT_DISPATCH_PAGE_SIZE));
  const maxPages = Math.max(1, deps.maxPages ?? MAX_DISPATCH_PAGES);

  const enqueueTask =
    deps.enqueueWatchlistTask ??
    (async (payload: WatchlistTaskPayload) => {
      const queue = getAdminFunctions().taskQueue<WatchlistTaskPayload>(
        SPATIAL_MONITORING_TASK_QUEUE
      );
      await queue.enqueue(payload, { dispatchDeadlineSeconds: 60 });
    });

  const summary: DispatchRunSummary = {
    pagesRead: 0,
    dueWatchlists: 0,
    tasksEnqueued: 0,
    enqueueErrors: 0,
  };

  if (!adapter.getDueMonitorStatesPage) {
    throw new Error('SpatialMonitoringDbAdapter must implement getDueMonitorStatesPage for dispatch');
  }

  let cursor: unknown | null = null;

  while (summary.pagesRead < maxPages) {
    const page = await adapter.getDueMonitorStatesPage(nowIso, pageSize, cursor);
    summary.pagesRead += 1;

    if (page.docs.length === 0) {
      break;
    }

    summary.dueWatchlists += page.docs.length;

    await mapWithConcurrency(page.docs, TASK_DISPATCH_CONCURRENCY, async (stateDoc) => {
      const watchlistId = stateDoc.data?.watchlistId || stateDoc.id;
      try {
        await enqueueTask({ watchlistId, scheduledAt: nowIso });
        summary.tasksEnqueued += 1;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `[spatialMonitoringAgent] Failed to enqueue monitoring task for watchlist ${watchlistId}: ${message}`
        );
        summary.enqueueErrors += 1;
      }
    });

    if (!page.nextCursor || page.docs.length < pageSize) {
      break;
    }
    cursor = page.nextCursor;
  }

  return summary;
}

export async function runScheduledSpatialMonitoring(
  deps: SpatialMonitoringDeps = {}
): Promise<MonitoringRunSummary> {
  const adapter = deps.dbAdapter ?? createSpatialMonitoringFirestoreAdapter(getAdminDb());
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const nowDate = (deps.now ?? (() => new Date()))();
  const timeoutMs = clampTimeoutMs(deps.timeoutMs);
  const maxRecordCount = clampRecordCount(deps.maxResultRecordCount);
  const maxConcurrent = Math.max(1, deps.maxConcurrentWatchlists ?? MAX_CONCURRENT_WATCHLISTS);
  const watchlistPageSize = Math.max(
    1,
    Math.floor(deps.watchlistPageSize ?? DEFAULT_WATCHLISTS_PAGE_SIZE)
  );
  const erfPageSize = Math.max(1, Math.floor(deps.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE));
  const endpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };

  const summary: MonitoringRunSummary = {
    evaluatedWatchlists: 0,
    skippedWatchlists: 0,
    invalidAoiWatchlists: 0,
    alertsWritten: 0,
    upstreamErrors: 0,
  };

  // Run-scoped promise caches shared across all concurrent watchlists and parallel registers
  const runCache = createSpatialMonitoringRunCache(adapter, erfPageSize);

  const processWatchlistPage = async (watchlistDocs: SpatialWatchlistDoc[]) => {
    await mapWithConcurrency(watchlistDocs, maxConcurrent, async (doc) => {
      const result = await evaluateWatchlistMonitoring(doc.id, doc.data(), {
        mode: 'scheduled',
        adapter,
        fetchImpl,
        nowDate,
        timeoutMs,
        maxRecordCount,
        erfPageSize,
        endpoints,
        runCache,
      });

      if (result.invalidAoi) {
        summary.invalidAoiWatchlists += 1;
        return;
      }
      if (result.skipped) {
        summary.skippedWatchlists += 1;
        return;
      }

      summary.evaluatedWatchlists += 1;
      summary.alertsWritten += result.createdMatchLogs;
      summary.upstreamErrors += result.upstreamErrors.length;
    });
  };

  if (adapter.listWatchlistsPage) {
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    do {
      const page = await adapter.listWatchlistsPage(watchlistPageSize, cursor);
      await processWatchlistPage(page.docs);
      if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
        break;
      }
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (cursor);
  } else if (adapter.getWatchlists) {
    const watchlistDocs = await adapter.getWatchlists();
    await processWatchlistPage(watchlistDocs);
  }

  return summary;
}

export async function handleScheduledSpatialMonitoring(
  deps: SpatialMonitoringDeps = {}
): Promise<DispatchRunSummary> {
  const summary = await dispatchDueWatchlists(deps);
  console.info('[spatialMonitoringAgent] Scheduled dispatch summary:', summary);
  if (summary.enqueueErrors > 0) {
    throw new Error(
      `Spatial monitoring dispatch failed to enqueue ${summary.enqueueErrors} of ${summary.dueWatchlists} due watchlist task(s)`
    );
  }
  return summary;
}

export async function handleProcessSpatialMonitoringWatchlist(
  payload: Partial<WatchlistTaskPayload> | undefined,
  deps: SpatialMonitoringDeps = {}
): Promise<WorkerRunResult | null> {
  const watchlistId = typeof payload?.watchlistId === 'string' ? payload.watchlistId.trim() : '';
  if (!watchlistId) {
    return null;
  }
  const workerResult = await runWatchlistMonitoringWorker(watchlistId, deps);
  if (workerResult.upstreamErrors > 0) {
    throw new Error(
      `Spatial monitoring worker for watchlist ${watchlistId} encountered ${workerResult.upstreamErrors} upstream error(s)`
    );
  }
  return workerResult;
}

export const scheduledSpatialMonitoringAgent = onSchedule(
  {
    schedule: 'every 6 hours',
    timeZone: 'Africa/Johannesburg',
    memory: '256MiB',
    timeoutSeconds: 300,
    retryCount: 1,
  },
  async () => {
    await handleScheduledSpatialMonitoring();
  }
);

export const processSpatialMonitoringWatchlist = onTaskDispatched<WatchlistTaskPayload>(
  {
    retryConfig: {
      maxAttempts: 3,
      minBackoffSeconds: 30,
      maxBackoffSeconds: 300,
      maxDoublings: 3,
    },
    rateLimits: {
      maxConcurrentDispatches: 5,
      maxDispatchesPerSecond: 2,
    },
    memory: '256MiB',
    timeoutSeconds: 60,
  },
  async (req) => {
    await handleProcessSpatialMonitoringWatchlist(req.data);
  }
);

export const syncWatchlistMonitorState = onDocumentWritten(
  'watchlists/{watchlistId}',
  async (event) => {
    const watchlistId = event.params.watchlistId;
    const beforeData = event.data?.before?.exists
      ? (event.data.before.data() as Record<string, unknown>)
      : null;
    const afterData = event.data?.after?.exists
      ? (event.data.after.data() as Record<string, unknown>)
      : null;
    await handleWatchlistWritten(watchlistId, beforeData, afterData);
  }
);
