/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.ts
 * PURPOSE:
 *   Server-side spatial watchlist monitoring service backing Express routes
 *   (`POST /api/watchlists/monitor/run` and `POST /api/watchlists/monitor/batch`).
 *   Delegates all AOI validation, register normalization, CoCT/ERF polling,
 *   deterministic 64-character SHA-256 `changeHash` diffing, deterministic
 *   `match_logs` IDs, and snapshot persistence (`watchlist_monitor_snapshots`)
 *   to the shared monitoring core (`functions/src/spatialMonitoringCore.ts`).
 *
 * RESPONSIBILITIES:
 *   - Enforce ownerUid scoping (HTTP 403 cross-user, HTTP 404 missing) and
 *     verify `/users/{ownerUid}.tenantId` fail-closed before reading tenant
 *     `erfs` or attaching `tenantId` to `match_logs`.
 *   - Support bounding-box, radius, and polygon SpatialAoi geometries plus
 *     legacy `filters.bbox` and `filters.externalRegisters` (`zoning` ->
 *     `coct_property_zoning`) normalization.
 *   - Share canonical `watchlist_monitor_snapshots/{watchlistId}__{register}`
 *     baselines, deterministic `ml_*` `match_logs` IDs, and 64-character SHA-256
 *     hashes with `scheduledSpatialMonitoringAgent` so manual and scheduled runs
 *     produce zero duplicate `match_logs`.
 *   - Provide `FieldPath.documentId()` deleted-cursor-safe pagination, bounded
 *     concurrency, shared run-level owner/tenant caching, in-flight `tenantCache`
 *     coalescing, and wall-clock-budgeted batch execution.
 *
 * ARCHITECTURE ROLE:
 *   Thin Express orchestration and Firestore store adapter over
 *   `functions/src/spatialMonitoringCore.ts`, invoked by
 *   `src/server/routes/watchlistMonitorRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - runUserWatchlistMonitor()
 *   - runBatchWatchlistMonitor()
 *   - createFirestoreWatchlistMonitorStore()
 *   - WatchlistMonitorValidationError / WatchlistMonitorForbiddenError / WatchlistMonitorNotFoundError
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (FieldPath, Firestore type)
 *   - ../../../functions/src/spatialMonitoringCore.ts
 *   - ../../../functions/src/spatialMonitoringGeometry.ts
 *
 * DATA FLOW:
 *   Input:  authenticated ownerUid (or batch cursor/limit), watchlist docs,
 *           optional spatialAoi/bbox/monitoredRegisters overrides, upstream CoCT responses
 *   Output: persisted `watchlist_monitor_snapshots/{snapshotId}`, deduplicated
 *           `match_logs` documents, and structured WatchlistMonitorRunSummary
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Merged unified spatialMonitoringCore (#1999) with bounded
 *     concurrency for user & batch runs, shared runCache, and in-flight
 *     tenantCache coalescing with rejection eviction.
 *   - 2026-12-31: Merged PR #1880 hardening (deterministic `match_logs` IDs,
 *     `FieldPath.documentId()` cursor pagination, bounded-concurrency wall-clock-budgeted
 *     batching, and compacted/size-bounded snapshots) onto the unified core.
 *   - 2026-12-30: Unified onto `functions/src/spatialMonitoringCore.ts` and
 *     `watchlist_monitor_snapshots` so Express and Cloud Functions share one
 *     engine, 64-char SHA-256 hashes, all 4 canonical registers, and bbox/radius/polygon AOIs.
 *   - 2026-12-29: Initial implementation for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied ownerUid or tenantId; always resolve owner
 *     tenant membership from `/users/{ownerUid}`.
 *   - Keep upstream timeouts bounded at 8,000–12,000 ms so Express workers never stall.
 * ============================================================
 */

import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  COCT_MONITORING_ENDPOINTS,
  DEFAULT_ERFS_PAGE_SIZE,
  DEFAULT_EXISTING_HASHES_PAGE_SIZE,
  FIRESTORE_BATCH_WRITE_LIMIT,
  MAX_RESULT_RECORD_COUNT,
  buildDeterministicMatchLogId,
  clampTimeoutMs,
  createSpatialMonitoringRunCache,
  evaluateWatchlistMonitoring,
  mapWithConcurrency,
  type MonitorSnapshotDoc,
  type PaginatedDocsResult,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
} from '../../../functions/src/spatialMonitoringCore.ts';
import {
  validateSpatialAoi,
  type MonitoredRegister,
  type MonitoringCadence,
  type SpatialAoi,
} from '../../../functions/src/spatialMonitoringGeometry.ts';

export {
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_RECORDS,
  buildDeterministicMatchLogId,
  compactAndBoundSnapshotRecords,
  computeCanonicalChangeFingerprint,
  normalizeMatchLogRegisterKey,
} from '../../../functions/src/spatialMonitoringCore.ts';

export type WatchlistRegisterName = MonitoredRegister;

export const WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS = 8_000;
export const WATCHLIST_MONITOR_MIN_UPSTREAM_TIMEOUT_MS = 8_000;
export const WATCHLIST_MONITOR_MAX_UPSTREAM_TIMEOUT_MS = 12_000;
export const WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT = 20;
export const WATCHLIST_MONITOR_MAX_BATCH_LIMIT = 50;
export const WATCHLIST_MONITOR_DEFAULT_CONCURRENCY = 5;
export const WATCHLIST_MONITOR_BATCH_CONCURRENCY = 5;
export const WATCHLIST_MONITOR_DEFAULT_BUDGET_MS = 120_000;
export const WATCHLIST_MONITOR_MAX_STATE_KEYS = 500;
export const WATCHLIST_MONITOR_MAX_STATE_BYTES = 256 * 1024;

export class WatchlistMonitorValidationError extends Error {
  public readonly code = 'INVALID_BBOX';
  public constructor(message: string) {
    super(message);
    this.name = 'WatchlistMonitorValidationError';
  }
}

export class WatchlistMonitorForbiddenError extends Error {
  public readonly code = 'FORBIDDEN_WATCHLIST';
  public constructor(message: string) {
    super(message);
    this.name = 'WatchlistMonitorForbiddenError';
  }
}

export class WatchlistMonitorNotFoundError extends Error {
  public readonly code = 'WATCHLIST_NOT_FOUND';
  public constructor(message: string) {
    super(message);
    this.name = 'WatchlistMonitorNotFoundError';
  }
}

export interface StoredWatchlistFilters {
  bbox?: unknown;
  externalRegisters?: unknown;
  spatialAoi?: SpatialAoi;
  monitoredRegisters?: MonitoredRegister[];
  monitoringCadence?: MonitoringCadence;
  allotmentArea?: string;
  allotmentAreas?: string[];
  zoning?: string;
  zonings?: string[];
  [key: string]: unknown;
}

export interface StoredWatchlist {
  id: string;
  ownerUid: string;
  name: string;
  alertsEnabled: boolean;
  spatialAoi?: SpatialAoi;
  monitoredRegisters?: MonitoredRegister[];
  monitoringCadence?: MonitoringCadence;
  filters: StoredWatchlistFilters;
}

export type WatchlistMonitorSnapshotDoc = MonitorSnapshotDoc;

export interface MonitorMatchLogEntry {
  watchlistId: string;
  ownerUid: string;
  tenantId?: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: false;
  sourceRegister: MonitoredRegister;
  changeSummary: string;
  retrievedAt: string;
  changeHash: string;
}

export interface WatchlistMonitorStore {
  getWatchlistById: (watchlistId: string) => Promise<StoredWatchlist | null>;
  getWatchlistsByOwner: (ownerUid: string) => Promise<StoredWatchlist[]>;
  listAlertEnabledWatchlistsBatch: (
    limit: number,
    cursor?: string,
  ) => Promise<{ watchlists: StoredWatchlist[]; nextCursor: string | null }>;
  getUserTenantId: (ownerUid: string) => Promise<string | null>;
  getSnapshot: (snapshotId: string) => Promise<MonitorSnapshotDoc | null>;
  saveSnapshot: (snapshotId: string, snapshot: MonitorSnapshotDoc) => Promise<void>;
  listErfsForTenantPage?: (
    tenantId: string | null,
    limit: number,
    cursor?: string,
  ) => Promise<PaginatedDocsResult<SpatialErfDoc>>;
  getExistingChangeHashes?: (watchlistId: string) => Promise<Set<string>>;
  commitMatchLogs: (entries: MonitorMatchLogEntry[]) => Promise<void>;
}

export interface WatchlistMonitorDeps {
  store: WatchlistMonitorStore;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxResultRecordCount?: number;
  erfPageSize?: number;
  endpoints?: Partial<typeof COCT_MONITORING_ENDPOINTS>;
  concurrency?: number;
  batchConcurrency?: number;
  batchBudgetMs?: number;
}

export interface WatchlistCheckResult {
  watchlistId: string;
  ownerUid: string;
  skipped: boolean;
  skipReason?: string;
  baselineInitialized: boolean;
  registersChecked: MonitoredRegister[];
  createdMatchLogs: number;
  upstreamErrors: string[];
}

export interface UserMonitorRunRequest {
  ownerUid: string;
  watchlistId?: string;
  spatialAoi?: unknown;
  bbox?: unknown;
  monitoredRegisters?: unknown;
  externalRegisters?: unknown;
}

export interface UserMonitorRunSummary {
  checkedWatchlists: number;
  createdMatchLogs: number;
  results: WatchlistCheckResult[];
}

export interface BatchMonitorRunRequest {
  limit?: number;
  cursor?: string;
}

export interface BatchMonitorRunSummary {
  processed: number;
  createdMatchLogs: number;
  nextCursor: string | null;
  results: WatchlistCheckResult[];
  errors: Array<{ watchlistId: string; error: string }>;
}

function resolveConcurrency(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return WATCHLIST_MONITOR_DEFAULT_CONCURRENCY;
  }
  return Math.max(1, Math.floor(raw));
}

export function boundMonitorStateHashes(
  hashes: Record<string, string>,
  options: { maxKeys?: number; maxBytes?: number } = {},
): Record<string, string> {
  const maxKeys = Math.max(1, options.maxKeys ?? WATCHLIST_MONITOR_MAX_STATE_KEYS);
  const maxBytes = Math.max(1024, options.maxBytes ?? WATCHLIST_MONITOR_MAX_STATE_BYTES);
  const bounded: Record<string, string> = {};
  const sortedKeys = Object.keys(hashes).sort();
  let runningBytes = 2; // '{}'
  let count = 0;

  for (const key of sortedKeys) {
    if (count >= maxKeys) {
      break;
    }
    const value = hashes[key];
    if (typeof value !== 'string' || value.length === 0) {
      continue;
    }
    const entryBytes =
      Buffer.byteLength(JSON.stringify(key), 'utf8') +
      1 +
      Buffer.byteLength(JSON.stringify(value), 'utf8') +
      (count > 0 ? 1 : 0);

    if (runningBytes + entryBytes > maxBytes) {
      break;
    }

    bounded[key] = value;
    runningBytes += entryBytes;
    count += 1;
  }

  return bounded;
}

function storeToCoreAdapter(store: WatchlistMonitorStore): SpatialMonitoringDbAdapter {
  return {
    getUserDoc: async (uid: string) => {
      const tenantId = await store.getUserTenantId(uid);
      return {
        exists: true,
        data: () => (tenantId ? { tenantId } : {}),
      };
    },
    getSnapshot: (snapshotId: string) => store.getSnapshot(snapshotId),
    saveSnapshot: (snapshotId: string, snapshot: MonitorSnapshotDoc) =>
      store.saveSnapshot(snapshotId, snapshot),
    listErfsForTenantPage: store.listErfsForTenantPage
      ? (tenantId: string | null, limit: number, cursor?: string) =>
          store.listErfsForTenantPage!(tenantId, limit, cursor)
      : async () => ({ docs: [], nextCursor: null }),
    getExistingChangeHashes: store.getExistingChangeHashes
      ? (watchlistId: string) => store.getExistingChangeHashes!(watchlistId)
      : async () => new Set<string>(),
    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      await store.commitMatchLogs(entries as unknown as MonitorMatchLogEntry[]);
    },
  };
}

function storedWatchlistToRecord(wl: StoredWatchlist): Record<string, unknown> {
  return {
    ownerUid: wl.ownerUid,
    name: wl.name,
    alertsEnabled: wl.alertsEnabled,
    ...(wl.spatialAoi !== undefined ? { spatialAoi: wl.spatialAoi } : {}),
    ...(wl.monitoredRegisters !== undefined ? { monitoredRegisters: wl.monitoredRegisters } : {}),
    ...(wl.monitoringCadence !== undefined ? { monitoringCadence: wl.monitoringCadence } : {}),
    filters: wl.filters ?? {},
  };
}

export async function runUserWatchlistMonitor(
  request: UserMonitorRunRequest,
  deps: WatchlistMonitorDeps,
): Promise<UserMonitorRunSummary> {
  const ownerUid = request.ownerUid.trim();
  if (!ownerUid) {
    throw new WatchlistMonitorForbiddenError('Authenticated owner UID is required.');
  }

  // Validate explicit spatialAoi or bbox override up front before reading watchlists
  if (request.spatialAoi !== undefined && request.spatialAoi !== null) {
    const validation = validateSpatialAoi(request.spatialAoi);
    if (!validation.valid) {
      throw new WatchlistMonitorValidationError(
        validation.error || 'Invalid spatial area of interest.',
      );
    }
  } else if (request.bbox !== undefined && request.bbox !== null) {
    const validation = validateSpatialAoi({ type: 'bbox', bbox: request.bbox });
    if (!validation.valid) {
      throw new WatchlistMonitorValidationError(validation.error || 'Invalid bounding box.');
    }
  }

  let targetWatchlists: StoredWatchlist[];
  if (request.watchlistId) {
    const wl = await deps.store.getWatchlistById(request.watchlistId);
    if (!wl) {
      throw new WatchlistMonitorNotFoundError('Watchlist not found.');
    }
    if (wl.ownerUid !== ownerUid) {
      throw new WatchlistMonitorForbiddenError('You do not have permission to monitor this watchlist.');
    }
    targetWatchlists = [wl];
  } else {
    targetWatchlists = await deps.store.getWatchlistsByOwner(ownerUid);
  }

  const adapter = storeToCoreAdapter(deps.store);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowDate = (deps.now ?? (() => new Date()))();
  const timeoutMs = clampTimeoutMs(deps.timeoutMs ?? WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS);
  const maxRecordCount = deps.maxResultRecordCount ?? MAX_RESULT_RECORD_COUNT;
  const erfPageSize = deps.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE;
  const endpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };
  const runCache = createSpatialMonitoringRunCache(adapter, erfPageSize);
  const ownedWatchlists = targetWatchlists.filter((wl) => wl.ownerUid === ownerUid);
  const concurrency = resolveConcurrency(deps.concurrency);

  const results = await mapWithConcurrency(ownedWatchlists, concurrency, async (wl) => {
    const evalResult = await evaluateWatchlistMonitoring(wl.id, storedWatchlistToRecord(wl), {
      mode: 'manual',
      adapter,
      fetchImpl,
      nowDate,
      timeoutMs,
      maxRecordCount,
      erfPageSize,
      endpoints,
      runCache,
      overrides: {
        spatialAoi: request.spatialAoi,
        bbox: request.bbox,
        monitoredRegisters: request.monitoredRegisters,
        externalRegisters: request.externalRegisters,
      },
    });

    if (evalResult.invalidAoi && request.watchlistId) {
      throw new WatchlistMonitorValidationError(
        evalResult.invalidAoiError || 'Invalid spatial area of interest.',
      );
    }

    return {
      watchlistId: evalResult.watchlistId,
      ownerUid: evalResult.ownerUid,
      skipped: evalResult.skipped,
      ...(evalResult.skipReason ? { skipReason: evalResult.skipReason } : {}),
      baselineInitialized: evalResult.baselineInitialized,
      registersChecked: evalResult.registersChecked,
      createdMatchLogs: evalResult.createdMatchLogs,
      upstreamErrors: evalResult.upstreamErrors,
    } satisfies WatchlistCheckResult;
  });

  const createdMatchLogs = results.reduce((sum, result) => sum + result.createdMatchLogs, 0);

  return {
    checkedWatchlists: results.filter((r) => !r.skipped).length,
    createdMatchLogs,
    results,
  };
}

export async function runBatchWatchlistMonitor(
  request: BatchMonitorRunRequest,
  deps: WatchlistMonitorDeps,
): Promise<BatchMonitorRunSummary> {
  const now = deps.now ?? (() => new Date());
  const startedAtMs = now().getTime();
  const concurrency = resolveConcurrency(
    deps.batchConcurrency ?? deps.concurrency ?? WATCHLIST_MONITOR_BATCH_CONCURRENCY,
  );
  const budgetMs = Math.max(
    1,
    Math.floor(deps.batchBudgetMs ?? WATCHLIST_MONITOR_DEFAULT_BUDGET_MS),
  );

  const rawLimit =
    typeof request.limit === 'number' && Number.isFinite(request.limit)
      ? Math.floor(request.limit)
      : WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), WATCHLIST_MONITOR_MAX_BATCH_LIMIT);

  const { watchlists, nextCursor: storeNextCursor } = await deps.store.listAlertEnabledWatchlistsBatch(
    limit,
    request.cursor,
  );

  const adapter = storeToCoreAdapter(deps.store);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = clampTimeoutMs(deps.timeoutMs ?? WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS);
  const maxRecordCount = deps.maxResultRecordCount ?? MAX_RESULT_RECORD_COUNT;
  const erfPageSize = deps.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE;
  const endpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };
  const runCache = createSpatialMonitoringRunCache(adapter, erfPageSize);

  const results: WatchlistCheckResult[] = [];
  const errors: Array<{ watchlistId: string; error: string }> = [];
  let createdMatchLogs = 0;
  let completedCount = 0;

  for (let i = 0; i < watchlists.length; i += concurrency) {
    if (completedCount > 0 && now().getTime() - startedAtMs >= budgetMs) {
      break;
    }

    const chunk = watchlists.slice(i, i + concurrency);
    const outcomes = await Promise.all(
      chunk.map(async (wl) => {
        try {
          const evalResult = await evaluateWatchlistMonitoring(wl.id, storedWatchlistToRecord(wl), {
            mode: 'batch',
            adapter,
            fetchImpl,
            nowDate: now(),
            timeoutMs,
            maxRecordCount,
            erfPageSize,
            endpoints,
            runCache,
          });
          const result: WatchlistCheckResult = {
            watchlistId: evalResult.watchlistId,
            ownerUid: evalResult.ownerUid,
            skipped: evalResult.skipped,
            ...(evalResult.skipReason ? { skipReason: evalResult.skipReason } : {}),
            baselineInitialized: evalResult.baselineInitialized,
            registersChecked: evalResult.registersChecked,
            createdMatchLogs: evalResult.createdMatchLogs,
            upstreamErrors: evalResult.upstreamErrors,
          };
          return { ok: true as const, result };
        } catch (err) {
          return {
            ok: false as const,
            watchlistId: wl.id,
            error: err instanceof Error ? err.message : 'Failed to evaluate watchlist.',
          };
        }
      }),
    );

    for (const outcome of outcomes) {
      if (outcome.ok) {
        results.push(outcome.result);
        createdMatchLogs += outcome.result.createdMatchLogs;
      } else {
        errors.push({ watchlistId: outcome.watchlistId, error: outcome.error });
      }
      completedCount += 1;
    }
  }

  const effectiveNextCursor =
    completedCount < watchlists.length
      ? completedCount > 0
        ? watchlists[completedCount - 1].id
        : (request.cursor?.trim() || null)
      : storeNextCursor;

  return {
    processed: completedCount,
    createdMatchLogs,
    nextCursor: effectiveNextCursor,
    results,
    errors,
  };
}

function toStoredWatchlist(id: string, data: Record<string, unknown> | undefined): StoredWatchlist {
  const raw = data ?? {};
  return {
    id,
    ownerUid: typeof raw.ownerUid === 'string' ? raw.ownerUid.trim() : '',
    name: typeof raw.name === 'string' ? raw.name : 'Watchlist',
    alertsEnabled: Boolean(raw.alertsEnabled),
    ...(raw.spatialAoi && typeof raw.spatialAoi === 'object'
      ? { spatialAoi: raw.spatialAoi as SpatialAoi }
      : {}),
    ...(Array.isArray(raw.monitoredRegisters)
      ? { monitoredRegisters: raw.monitoredRegisters as MonitoredRegister[] }
      : {}),
    ...(raw.monitoringCadence === 'daily' ||
    raw.monitoringCadence === 'weekly' ||
    raw.monitoringCadence === 'paused'
      ? { monitoringCadence: raw.monitoringCadence }
      : {}),
    filters: (raw.filters && typeof raw.filters === 'object'
      ? raw.filters
      : {}) as StoredWatchlistFilters,
  };
}

export function createFirestoreWatchlistMonitorStore(db: Firestore): WatchlistMonitorStore {
  const tenantCache = new Map<string, Promise<string | null>>();

  return {
    getWatchlistById: async (watchlistId: string) => {
      const snap = await db.collection('watchlists').doc(watchlistId).get();
      if (!snap.exists) return null;
      return toStoredWatchlist(snap.id, snap.data() as Record<string, unknown> | undefined);
    },

    getWatchlistsByOwner: async (ownerUid: string) => {
      const snap = await db
        .collection('watchlists')
        .where('ownerUid', '==', ownerUid)
        .limit(100)
        .get();
      return snap.docs.map((d) =>
        toStoredWatchlist(d.id, d.data() as Record<string, unknown> | undefined),
      );
    },

    listAlertEnabledWatchlistsBatch: async (limit: number, cursor?: string) => {
      let queryRef = db
        .collection('watchlists')
        .where('alertsEnabled', '==', true)
        .orderBy(FieldPath.documentId())
        .limit(limit + 1);

      if (cursor && cursor.trim()) {
        queryRef = queryRef.startAfter(cursor.trim());
      }

      const snap = await queryRef.get();
      const hasMore = snap.docs.length > limit;
      const pageDocs = hasMore ? snap.docs.slice(0, limit) : snap.docs;
      const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

      return {
        watchlists: pageDocs.map((d) =>
          toStoredWatchlist(d.id, d.data() as Record<string, unknown> | undefined),
        ),
        nextCursor,
      };
    },

    getUserTenantId: (ownerUid: string) => {
      const existing = tenantCache.get(ownerUid);
      if (existing) {
        return existing;
      }
      const lookupPromise = (async () => {
        const userSnap = await db.collection('users').doc(ownerUid).get();
        if (!userSnap.exists) {
          return null;
        }
        const rawTenant = userSnap.data()?.tenantId;
        return typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
      })().catch((err) => {
        if (tenantCache.get(ownerUid) === lookupPromise) {
          tenantCache.delete(ownerUid);
        }
        throw err;
      });
      tenantCache.set(ownerUid, lookupPromise);
      return lookupPromise;
    },

    getSnapshot: async (snapshotId: string) => {
      const snap = await db.collection('watchlist_monitor_snapshots').doc(snapshotId).get();
      if (!snap.exists) return null;
      return snap.data() as MonitorSnapshotDoc;
    },

    saveSnapshot: async (snapshotId: string, snapshot: MonitorSnapshotDoc) => {
      await db.collection('watchlist_monitor_snapshots').doc(snapshotId).set(snapshot);
    },

    listErfsForTenantPage: async (tenantId: string | null, limit: number, cursor?: string) => {
      const pageSize = Math.max(1, Math.floor(limit));
      const tenantFilter = tenantId ?? '';
      let queryRef = db
        .collection('erfs')
        .where('tenantId', '==', tenantFilter)
        .orderBy('__name__')
        .limit(pageSize + 1);

      if (cursor && cursor.trim()) {
        const cursorSnap = await db.collection('erfs').doc(cursor.trim()).get();
        if (cursorSnap.exists) {
          queryRef = queryRef.startAfter(cursorSnap);
        }
      }

      const snap = await queryRef.get();
      const hasMore = snap.docs.length > pageSize;
      const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

      return {
        docs: pageDocs as SpatialErfDoc[],
        nextCursor,
      };
    },

    getExistingChangeHashes: async (watchlistId: string) => {
      const hashes = new Set<string>();
      const pageSize = DEFAULT_EXISTING_HASHES_PAGE_SIZE;
      let lastDoc: unknown = null;

      while (true) {
        let queryRef = db
          .collection('match_logs')
          .where('watchlistId', '==', watchlistId)
          .orderBy('__name__')
          .limit(pageSize + 1);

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

    commitMatchLogs: async (entries: MonitorMatchLogEntry[]) => {
      for (let i = 0; i < entries.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
        const chunk = entries.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
        const batch = db.batch();
        for (const entry of chunk) {
          const docId = buildDeterministicMatchLogId({
            watchlistId: entry.watchlistId,
            sourceRegister: entry.sourceRegister,
            erfNumber: entry.erfNumber,
            changeFingerprint: entry.changeHash || entry.changeSummary,
          });
          const ref = db.collection('match_logs').doc(docId);
          batch.set(ref, entry);
        }
        await batch.commit();
      }
    },
  };
}
