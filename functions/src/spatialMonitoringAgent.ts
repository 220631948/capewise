/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringAgent.ts
 * PURPOSE:
 *   Scheduled Firebase v2 Cloud Function (`onSchedule`) that evaluates saved
 *   CapeWise watchlists across bounding-box, radius, and polygon Areas of
 *   Interest (AOIs) using the unified spatial monitoring engine and
 *   cursor-paginated Firestore queries.
 *
 * RESPONSIBILITIES:
 *   - Paginate `watchlists`, tenant-scoped `erfs`, and `match_logs` reads
 *     using explicit cursor batches and `.select()` field projections
 *     (zero unbounded `.get()` scans)
 *   - Share run-scoped owner and tenant-erf promise caches across concurrent
 *     watchlists and parallel register polls
 *   - Delegate AOI validation, register polling, deterministic 64-char SHA-256
 *     change hashing, deterministic `match_logs` IDs, commit-before-snapshot
 *     ordering, compacted/size-bounded snapshot persistence
 *     (`watchlist_monitor_snapshots`), and fail-closed tenant verification to
 *     `./spatialMonitoringCore`
 *   - Never query `.where('tenantId', ...)` on `watchlists` (ownerUid-scoped)
 *
 * ARCHITECTURE ROLE:
 *   Scheduled Cloud Function re-exported from `functions/src/index.ts`.
 *   Thin Firebase v2 scheduler + Firestore adapter wrapper over
 *   `./spatialMonitoringCore`.
 *
 * KEY ELEMENTS:
 *   - scheduledSpatialMonitoringAgent — Firebase v2 `onSchedule` trigger
 *   - runScheduledSpatialMonitoring — testable paginated orchestrator with DI
 *   - createSpatialMonitoringFirestoreAdapter — bounded cursor-paginated adapter
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Firestore, Query types)
 *   - ./admin (getAdminDb)
 *   - ./spatialMonitoringCore
 *
 * DATA FLOW:
 *   Input:
 *     Cloud Scheduler trigger -> cursor-paginated Firestore `watchlists`,
 *     `/users/{ownerUid}`, `watchlist_monitor_snapshots`, cursor-paginated `erfs`,
 *     and verified CoCT FeatureServers
 *   Output:
 *     Updated `watchlist_monitor_snapshots/{snapshotId}` baselines and deduplicated
 *     unread `match_logs` documents with deterministic `ml_*` IDs and 64-char SHA-256 `changeHash`
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Re-exported two-stage cadastre lookup helpers/constants and
 *     updated endpoint override typing for multi-host HPOZ failover.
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
import type { Firestore, Query } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';
import {
  COCT_MONITORING_ENDPOINTS,
  DEFAULT_ERFS_PAGE_SIZE,
  DEFAULT_EXISTING_HASHES_PAGE_SIZE,
  DEFAULT_WATCHLISTS_PAGE_SIZE,
  ERF_VALUATION_SELECT_FIELDS,
  FIRESTORE_BATCH_WRITE_LIMIT,
  MAX_CONCURRENT_WATCHLISTS,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  buildDeterministicMatchLogId,
  clampRecordCount,
  clampTimeoutMs,
  createSpatialMonitoringRunCache,
  evaluateWatchlistMonitoring,
  mapWithConcurrency,
  type CoctMonitoringEndpoints,
  type MonitorSnapshotDoc,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
  type SpatialUserDoc,
  type SpatialWatchlistDoc,
} from './spatialMonitoringCore';

export {
  ALLOWED_MONITORING_HOSTS,
  BUILDING_PLANS_ORDER_BY_FIELDS,
  CCT_PARCEL_OUT_FIELDS,
  COCT_MONITORING_ENDPOINTS,
  DEFAULT_ERFS_PAGE_SIZE,
  DEFAULT_EXISTING_HASHES_PAGE_SIZE,
  DEFAULT_MAX_REGISTER_PAGES,
  DEFAULT_MAX_REGISTER_RECORDS,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  DEFAULT_WATCHLISTS_PAGE_SIZE,
  ERF_VALUATION_SELECT_FIELDS,
  MAX_BUILDING_PLAN_ERF_BATCH_SIZE,
  MAX_CONCURRENT_WATCHLISTS,
  MAX_RESULT_RECORD_COUNT,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_RECORDS,
  MAX_UPSTREAM_TIMEOUT_MS,
  MIN_UPSTREAM_TIMEOUT_MS,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  assertAllowedOutboundHost,
  buildDeterministicMatchLogId,
  buildSnapshotId,
  clampMaxPages,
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
  normalizeErfNumber,
  normalizeMatchLogRegisterKey,
  normalizeSuburbLabel,
  pollBuildingPlans,
  pollCoctPropertyAndZoning,
  pollErfValuations,
  pollHpozRegister,
  resolveIntersectingParcels,
  type CoctMonitoringEndpoints,
  type MonitorSnapshotDoc,
  type NormalizedRegisterRecord,
  type PaginatedDocsResult,
  type PollErfValuationsPreloaded,
  type RegisterDiffItem,
  type ResolvedParcelQueryResult,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
  type SpatialMonitoringOwnerInfo,
  type SpatialMonitoringRunCache,
  type SpatialUserDoc,
  type SpatialWatchlistDoc,
  type WatchlistEvaluationResult,
} from './spatialMonitoringCore';

export interface SpatialMonitoringDeps {
  dbAdapter?: SpatialMonitoringDbAdapter;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxResultRecordCount?: number;
  maxPages?: number;
  maxConcurrentWatchlists?: number;
  watchlistPageSize?: number;
  erfPageSize?: number;
  endpoints?: Partial<CoctMonitoringEndpoints>;
}

export interface MonitoringRunSummary {
  evaluatedWatchlists: number;
  skippedWatchlists: number;
  invalidAoiWatchlists: number;
  alertsWritten: number;
  upstreamErrors: number;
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
  const endpoints: CoctMonitoringEndpoints = {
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
        maxPages: deps.maxPages,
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

export const scheduledSpatialMonitoringAgent = onSchedule(
  {
    schedule: 'every 6 hours',
    timeZone: 'Africa/Johannesburg',
    memory: '512MiB',
    timeoutSeconds: 300,
    retryCount: 1,
  },
  async () => {
    await runScheduledSpatialMonitoring();
  }
);
