/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.ts
 * PURPOSE:
 *   Server-side spatial watchlist monitoring service backing Express routes
 *   (`POST /api/watchlists/monitor/run` and `POST /api/watchlists/monitor/batch`).
 *   Delegates all AOI validation, register normalization, CoCT/ERF polling,
 *   deterministic 64-character SHA-256 `changeHash` diffing, deterministic
 *   `match_logs` IDs, and snapshot persistence (`watchlist_monitor_snapshots`)
 *   to the shared monitoring core (`functions/src/spatialMonitoringCore.ts`),
 *   while prefetching Firestore `users` and `watchlist_monitor_snapshots` in
 *   bulk (`db.getAll`) and flushing per-wave writes in chunked `WriteBatch`
 *   commits (`<= 500` ops).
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
 *   - Prefetch unique owner tenants and monitor snapshots in bulk via chunked
 *     `db.getAll`, execute watchlists in bounded concurrency waves with
 *     wall-clock budget enforcement, coalesce concurrent `/users/{ownerUid}`
 *     reads with rejection eviction, and commit each wave's `match_logs` and
 *     `watchlist_monitor_snapshots` in atomic/ordered chunked `WriteBatch`es
 *     with automatic fallback for custom stores lacking optional bulk methods.
 *   - Provide `FieldPath.documentId()` deleted-cursor-safe pagination.
 *
 * ARCHITECTURE ROLE:
 *   Express orchestration and bulk-optimized Firestore store adapter over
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
 *   - 2027-01-01: Surfaced `truncatedRegisters` on `WatchlistCheckResult`,
 *     accepted `maxPages`, and updated endpoint override typing for HPOZ failover.
 *   - 2027-01-01: Merged PR #1929 bulk Firestore prefetch (`db.getAll` for
 *     `users` and `watchlist_monitor_snapshots`) and chunked `WriteBatch` wave
 *     commits with in-flight `tenantCache` coalescing & rejection eviction on
 *     the unified `spatialMonitoringCore.ts` engine (#1999).
 *   - 2026-12-31: Merged PR #1880 hardening (deterministic `match_logs` IDs,
 *     `FieldPath.documentId()` cursor pagination, bounded-concurrency wall-clock-budgeted
 *     batching, and compacted/size-bounded snapshots) onto the unified core.
 *   - 2026-12-30: Unified onto `functions/src/spatialMonitoringCore.ts` and
 *     `watchlist_monitor_snapshots` so Express and Cloud Functions share one
 *     engine, 64-char SHA-256 hashes, all 4 canonical registers, and bbox/radius/polygon AOIs.
 *   - 2026-12-30: Added bulk Firestore prefetching (`db.getAll`), bounded concurrency
 *     waves with parallel register polling, and chunked `WriteBatch` commits.
 *   - 2026-12-29: Initial implementation for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied ownerUid or tenantId; always resolve owner
 *     tenant membership from `/users/{ownerUid}`.
 *   - Keep upstream timeouts bounded at 8,000–12,000 ms so Express workers never stall.
 *   - Keep optional bulk store methods backwards compatible with single-doc fallbacks.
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
  buildSnapshotId,
  clampTimeoutMs,
  createSpatialMonitoringRunCache,
  evaluateWatchlistMonitoring,
  type CoctMonitoringEndpoints,
  extractWatchlistMonitoringConfig,
  type MonitorSnapshotDoc,
  type PaginatedDocsResult,
  type SpatialErfDoc,
  type SpatialMonitoringDbAdapter,
  type WatchlistEvaluationOverrides,
} from '../../../functions/src/spatialMonitoringCore.ts';
import {
  validateSpatialAoi,
  type MonitoredRegister,
  type MonitoringCadence,
  type SpatialAoi,
} from '../../../functions/src/spatialMonitoringGeometry.ts';

export {
  FIRESTORE_BATCH_WRITE_LIMIT,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_RECORDS,
  buildDeterministicMatchLogId,
  buildSnapshotId,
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
const FIRESTORE_GET_ALL_CHUNK_SIZE = 500;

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

export interface WatchlistSnapshotWrite {
  snapshotId: string;
  snapshot: MonitorSnapshotDoc;
}

export interface WatchlistCommitPayload {
  entries: MonitorMatchLogEntry[];
  snapshots: WatchlistSnapshotWrite[];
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
  getUserTenantIds?: (ownerUids: string[]) => Promise<Map<string, string | null>>;
  getSnapshots?: (snapshotIds: string[]) => Promise<Map<string, MonitorSnapshotDoc | null>>;
  commitWatchlistResults?: (payloads: WatchlistCommitPayload[]) => Promise<void>;
}

export interface WatchlistMonitorDeps {
  store: WatchlistMonitorStore;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxResultRecordCount?: number;
  maxPages?: number;
  erfPageSize?: number;
  endpoints?: Partial<CoctMonitoringEndpoints>;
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
  truncatedRegisters?: MonitoredRegister[];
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

interface PrefetchedWatchlistContext {
  tenantIds: Map<string, string | null>;
  snapshots: Map<string, MonitorSnapshotDoc | null>;
  tenantErrors: Map<string, Error>;
  snapshotErrors: Map<string, Error>;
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

function normalizeConcurrency(raw: number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  return WATCHLIST_MONITOR_DEFAULT_CONCURRENCY;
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

function collectPrefetchTargets(
  watchlists: StoredWatchlist[],
  mode: 'manual' | 'batch',
  overrides?: WatchlistEvaluationOverrides,
): { ownerUids: string[]; snapshotIds: string[] } {
  const ownerUids: string[] = [];
  const snapshotIds: string[] = [];

  for (const wl of watchlists) {
    const config = extractWatchlistMonitoringConfig(storedWatchlistToRecord(wl), overrides);
    if (!config.ownerUid) continue;
    if (mode === 'batch' && (!config.alertsEnabled || config.cadence === 'paused')) {
      continue;
    }
    if (!config.rawAoi || config.registers.length === 0) {
      continue;
    }
    const aoiValidation = validateSpatialAoi(config.rawAoi);
    if (!aoiValidation.valid || !aoiValidation.normalized) {
      continue;
    }

    ownerUids.push(config.ownerUid);
    for (const register of config.registers) {
      snapshotIds.push(buildSnapshotId(wl.id, register));
    }
  }

  return { ownerUids, snapshotIds };
}

async function prefetchWatchlistContext(
  store: WatchlistMonitorStore,
  ownerUids: string[],
  snapshotIds: string[],
): Promise<PrefetchedWatchlistContext> {
  const uniqueOwnerUids = Array.from(new Set(ownerUids.filter((u) => u.trim().length > 0)));
  const uniqueSnapshotIds = Array.from(new Set(snapshotIds.filter((id) => id.trim().length > 0)));

  const tenantIds = new Map<string, string | null>();
  const snapshots = new Map<string, MonitorSnapshotDoc | null>();
  const tenantErrors = new Map<string, Error>();
  const snapshotErrors = new Map<string, Error>();

  if (uniqueOwnerUids.length === 0 && uniqueSnapshotIds.length === 0) {
    return { tenantIds, snapshots, tenantErrors, snapshotErrors };
  }

  const loadTenants = async (): Promise<void> => {
    if (uniqueOwnerUids.length === 0) return;
    if (store.getUserTenantIds) {
      const bulkTenants = await store.getUserTenantIds(uniqueOwnerUids);
      for (const uid of uniqueOwnerUids) {
        tenantIds.set(uid, bulkTenants.get(uid) ?? null);
      }
      return;
    }
    const settled = await Promise.allSettled(
      uniqueOwnerUids.map(async (uid) => ({
        uid,
        tenantId: await store.getUserTenantId(uid),
      })),
    );
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i];
      const uid = uniqueOwnerUids[i];
      if (outcome.status === 'fulfilled') {
        tenantIds.set(uid, outcome.value.tenantId ?? null);
      } else {
        tenantErrors.set(
          uid,
          outcome.reason instanceof Error
            ? outcome.reason
            : new Error('Failed to load owner tenant.'),
        );
      }
    }
  };

  const loadSnapshots = async (): Promise<void> => {
    if (uniqueSnapshotIds.length === 0) return;
    if (store.getSnapshots) {
      const bulkSnapshots = await store.getSnapshots(uniqueSnapshotIds);
      for (const id of uniqueSnapshotIds) {
        snapshots.set(id, bulkSnapshots.get(id) ?? null);
      }
      return;
    }
    const settled = await Promise.allSettled(
      uniqueSnapshotIds.map(async (id) => ({
        id,
        snapshot: await store.getSnapshot(id),
      })),
    );
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i];
      const id = uniqueSnapshotIds[i];
      if (outcome.status === 'fulfilled') {
        snapshots.set(id, outcome.value.snapshot ?? null);
      } else {
        snapshotErrors.set(
          id,
          outcome.reason instanceof Error
            ? outcome.reason
            : new Error('Failed to load monitor snapshot.'),
        );
      }
    }
  };

  await Promise.all([loadTenants(), loadSnapshots()]);

  return { tenantIds, snapshots, tenantErrors, snapshotErrors };
}

function storeToCoreAdapter(
  store: WatchlistMonitorStore,
  prefetched: PrefetchedWatchlistContext,
  pendingBuffer?: WatchlistCommitPayload,
): SpatialMonitoringDbAdapter {
  return {
    getUserDoc: async (uid: string) => {
      const tenantErr = prefetched.tenantErrors.get(uid);
      if (tenantErr) {
        throw tenantErr;
      }
      const tenantId = prefetched.tenantIds.has(uid)
        ? (prefetched.tenantIds.get(uid) ?? null)
        : await store.getUserTenantId(uid);
      return {
        exists: true,
        data: () => (tenantId ? { tenantId } : {}),
      };
    },
    getSnapshot: async (snapshotId: string) => {
      const snapErr = prefetched.snapshotErrors.get(snapshotId);
      if (snapErr) {
        throw snapErr;
      }
      if (prefetched.snapshots.has(snapshotId)) {
        return prefetched.snapshots.get(snapshotId) ?? null;
      }
      return store.getSnapshot(snapshotId);
    },
    saveSnapshot: async (snapshotId: string, snapshot: MonitorSnapshotDoc) => {
      if (pendingBuffer) {
        const existingIdx = pendingBuffer.snapshots.findIndex(
          (item) => item.snapshotId === snapshotId,
        );
        if (existingIdx >= 0) {
          pendingBuffer.snapshots[existingIdx] = { snapshotId, snapshot };
        } else {
          pendingBuffer.snapshots.push({ snapshotId, snapshot });
        }
        return;
      }
      await store.saveSnapshot(snapshotId, snapshot);
    },
    listErfsForTenantPage: store.listErfsForTenantPage
      ? (tenantId: string | null, limit: number, cursor?: string) =>
          store.listErfsForTenantPage!(tenantId, limit, cursor)
      : async () => ({ docs: [], nextCursor: null }),
    getExistingChangeHashes: store.getExistingChangeHashes
      ? (watchlistId: string) => store.getExistingChangeHashes!(watchlistId)
      : async () => new Set<string>(),
    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      const typedEntries = entries as unknown as MonitorMatchLogEntry[];
      if (pendingBuffer) {
        pendingBuffer.entries.push(...typedEntries);
        return;
      }
      await store.commitMatchLogs(typedEntries);
    },
  };
}

async function executeWatchlistWaves(options: {
  watchlists: StoredWatchlist[];
  mode: 'manual' | 'batch';
  overrides?: WatchlistEvaluationOverrides;
  prefetched: PrefetchedWatchlistContext;
  deps: WatchlistMonitorDeps;
  isolateErrors: boolean;
  throwOnInvalidAoi?: boolean;
  concurrency?: number;
  budgetMs?: number;
  startedAtMs?: number;
}): Promise<{
  results: WatchlistCheckResult[];
  errors: Array<{ watchlistId: string; error: string }>;
  createdMatchLogs: number;
  completedCount: number;
}> {
  const {
    watchlists,
    mode,
    overrides,
    prefetched,
    deps,
    isolateErrors,
    throwOnInvalidAoi,
    budgetMs,
    startedAtMs,
  } = options;
  const now = deps.now ?? (() => new Date());
  const waveStartMs = startedAtMs ?? now().getTime();
  const concurrency = normalizeConcurrency(options.concurrency ?? deps.concurrency);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = clampTimeoutMs(deps.timeoutMs ?? WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS);
  const maxRecordCount = deps.maxResultRecordCount ?? MAX_RESULT_RECORD_COUNT;
  const erfPageSize = deps.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE;
  const endpoints: CoctMonitoringEndpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };

  const baseAdapter = storeToCoreAdapter(deps.store, prefetched);
  const runCache = createSpatialMonitoringRunCache(baseAdapter, erfPageSize);
  const useBulkCommit = typeof deps.store.commitWatchlistResults === 'function';

  const results: WatchlistCheckResult[] = [];
  const errors: Array<{ watchlistId: string; error: string }> = [];
  let createdMatchLogs = 0;
  let completedCount = 0;

  for (let offset = 0; offset < watchlists.length; offset += concurrency) {
    if (
      budgetMs !== undefined &&
      completedCount > 0 &&
      now().getTime() - waveStartMs >= budgetMs
    ) {
      break;
    }

    const wave = watchlists.slice(offset, offset + concurrency);

    type WaveOutcome =
      | {
          ok: true;
          result: WatchlistCheckResult;
          commitPayload: WatchlistCommitPayload | null;
        }
      | { ok: false; watchlistId: string; error: string };

    const outcomes: WaveOutcome[] = await Promise.all(
      wave.map(async (wl): Promise<WaveOutcome> => {
        const pendingBuffer: WatchlistCommitPayload | undefined = useBulkCommit
          ? { entries: [], snapshots: [] }
          : undefined;
        const adapter = pendingBuffer
          ? storeToCoreAdapter(deps.store, prefetched, pendingBuffer)
          : baseAdapter;

        const runOne = async (): Promise<WaveOutcome> => {
          const evalResult = await evaluateWatchlistMonitoring(wl.id, storedWatchlistToRecord(wl), {
            mode,
            adapter,
            fetchImpl,
            nowDate: now(),
            timeoutMs,
            maxRecordCount,
            maxPages: deps.maxPages,
            erfPageSize,
            endpoints,
            overrides,
            runCache,
          });

          if (evalResult.invalidAoi && throwOnInvalidAoi) {
            throw new WatchlistMonitorValidationError(
              evalResult.invalidAoiError || 'Invalid spatial area of interest.',
            );
          }

          const result: WatchlistCheckResult = {
            watchlistId: evalResult.watchlistId,
            ownerUid: evalResult.ownerUid,
            skipped: evalResult.skipped,
            ...(evalResult.skipReason ? { skipReason: evalResult.skipReason } : {}),
            baselineInitialized: evalResult.baselineInitialized,
            registersChecked: evalResult.registersChecked,
            ...(evalResult.truncatedRegisters && evalResult.truncatedRegisters.length > 0
              ? { truncatedRegisters: evalResult.truncatedRegisters }
              : {}),
            createdMatchLogs: evalResult.createdMatchLogs,
            upstreamErrors: evalResult.upstreamErrors,
          };

          const hasPendingWrites =
            pendingBuffer !== undefined &&
            (pendingBuffer.entries.length > 0 || pendingBuffer.snapshots.length > 0);

          return {
            ok: true,
            result,
            commitPayload: hasPendingWrites ? pendingBuffer : null,
          };
        };

        if (!isolateErrors) {
          return runOne();
        }
        try {
          return await runOne();
        } catch (err) {
          return {
            ok: false,
            watchlistId: wl.id,
            error: err instanceof Error ? err.message : 'Failed to evaluate watchlist.',
          };
        }
      }),
    );

    const pendingCommits: Array<{
      outcomeIndex: number;
      watchlistId: string;
      payload: WatchlistCommitPayload;
    }> = [];
    for (let i = 0; i < outcomes.length; i += 1) {
      const outcome = outcomes[i];
      if (outcome.ok && outcome.commitPayload) {
        pendingCommits.push({
          outcomeIndex: i,
          watchlistId: outcome.result.watchlistId,
          payload: outcome.commitPayload,
        });
      }
    }

    const commitErrorsByOutcomeIndex = new Map<number, string>();

    if (pendingCommits.length > 0 && deps.store.commitWatchlistResults) {
      if (!isolateErrors) {
        await deps.store.commitWatchlistResults(pendingCommits.map((c) => c.payload));
      } else {
        try {
          await deps.store.commitWatchlistResults(pendingCommits.map((c) => c.payload));
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Failed to commit watchlist results.';
          for (const c of pendingCommits) {
            commitErrorsByOutcomeIndex.set(c.outcomeIndex, message);
          }
        }
      }
    }

    // Record wave results and errors in deterministic input order
    for (let i = 0; i < outcomes.length; i += 1) {
      const outcome = outcomes[i];
      completedCount += 1;
      if (outcome.ok === false) {
        errors.push({ watchlistId: outcome.watchlistId, error: outcome.error });
        continue;
      }
      const commitErr = commitErrorsByOutcomeIndex.get(i);
      if (commitErr) {
        errors.push({ watchlistId: outcome.result.watchlistId, error: commitErr });
        continue;
      }
      results.push(outcome.result);
      createdMatchLogs += outcome.result.createdMatchLogs;
    }
  }

  return { results, errors, createdMatchLogs, completedCount };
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
      throw new WatchlistMonitorForbiddenError(
        'You do not have permission to monitor this watchlist.',
      );
    }
    targetWatchlists = [wl];
  } else {
    targetWatchlists = await deps.store.getWatchlistsByOwner(ownerUid);
  }

  const eligibleWatchlists = targetWatchlists.filter((wl) => wl.ownerUid === ownerUid);
  const overrides: WatchlistEvaluationOverrides = {
    spatialAoi: request.spatialAoi,
    bbox: request.bbox,
    monitoredRegisters: request.monitoredRegisters,
    externalRegisters: request.externalRegisters,
  };
  const { ownerUids, snapshotIds } = collectPrefetchTargets(
    eligibleWatchlists,
    'manual',
    overrides,
  );
  const prefetched = await prefetchWatchlistContext(deps.store, ownerUids, snapshotIds);

  const { results, createdMatchLogs } = await executeWatchlistWaves({
    watchlists: eligibleWatchlists,
    mode: 'manual',
    overrides,
    prefetched,
    deps,
    isolateErrors: false,
    throwOnInvalidAoi: Boolean(request.watchlistId),
  });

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
  const concurrency = normalizeConcurrency(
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

  const { watchlists, nextCursor: storeNextCursor } =
    await deps.store.listAlertEnabledWatchlistsBatch(limit, request.cursor);

  const { ownerUids, snapshotIds } = collectPrefetchTargets(watchlists, 'batch');
  const prefetched = await prefetchWatchlistContext(deps.store, ownerUids, snapshotIds);

  const { results, errors, createdMatchLogs, completedCount } = await executeWatchlistWaves({
    watchlists,
    mode: 'batch',
    prefetched,
    deps,
    isolateErrors: true,
    concurrency,
    budgetMs,
    startedAtMs,
  });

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
  const hasGetAll = typeof (db as { getAll?: unknown }).getAll === 'function';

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
      const uid = ownerUid.trim();
      if (!uid) {
        return Promise.resolve(null);
      }
      const existing = tenantCache.get(uid);
      if (existing) {
        return existing;
      }
      const lookupPromise = (async () => {
        const userSnap = await db.collection('users').doc(uid).get();
        if (!userSnap.exists) {
          return null;
        }
        const rawTenant = userSnap.data()?.tenantId;
        return typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
      })().catch((err) => {
        if (tenantCache.get(uid) === lookupPromise) {
          tenantCache.delete(uid);
        }
        throw err;
      });
      tenantCache.set(uid, lookupPromise);
      return lookupPromise;
    },

    ...(hasGetAll
      ? {
          getUserTenantIds: async (ownerUids: string[]) => {
            const result = new Map<string, string | null>();
            const cachedEntries: Array<{ uid: string; promise: Promise<string | null> }> = [];
            const uncachedUids: string[] = [];

            for (const rawUid of ownerUids) {
              const uid = rawUid.trim();
              if (!uid) continue;
              if (result.has(uid)) continue;
              const existing = tenantCache.get(uid);
              if (existing) {
                result.set(uid, null);
                cachedEntries.push({ uid, promise: existing });
              } else {
                result.set(uid, null);
                uncachedUids.push(uid);
              }
            }

            if (cachedEntries.length > 0) {
              const resolved = await Promise.all(
                cachedEntries.map(async ({ uid, promise }) => ({
                  uid,
                  tenantId: await promise,
                })),
              );
              for (const { uid, tenantId } of resolved) {
                result.set(uid, tenantId);
              }
            }

            for (let i = 0; i < uncachedUids.length; i += FIRESTORE_GET_ALL_CHUNK_SIZE) {
              const chunk = uncachedUids.slice(i, i + FIRESTORE_GET_ALL_CHUNK_SIZE);
              const refs = chunk.map((uid) => db.collection('users').doc(uid));
              const snaps = await db.getAll(...refs);
              for (let j = 0; j < chunk.length; j += 1) {
                const uid = chunk[j];
                const snap = snaps[j];
                if (!snap?.exists) {
                  tenantCache.set(uid, Promise.resolve(null));
                  result.set(uid, null);
                  continue;
                }
                const rawTenant = snap.data()?.tenantId;
                const tenantId =
                  typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
                tenantCache.set(uid, Promise.resolve(tenantId));
                result.set(uid, tenantId);
              }
            }

            return result;
          },
        }
      : {}),

    getSnapshot: async (snapshotId: string) => {
      const snap = await db.collection('watchlist_monitor_snapshots').doc(snapshotId).get();
      if (!snap.exists) return null;
      return snap.data() as MonitorSnapshotDoc;
    },

    ...(hasGetAll
      ? {
          getSnapshots: async (snapshotIds: string[]) => {
            const result = new Map<string, MonitorSnapshotDoc | null>();
            const uniqueIds = Array.from(
              new Set(snapshotIds.map((id) => id.trim()).filter((id) => id.length > 0)),
            );

            for (let i = 0; i < uniqueIds.length; i += FIRESTORE_GET_ALL_CHUNK_SIZE) {
              const chunk = uniqueIds.slice(i, i + FIRESTORE_GET_ALL_CHUNK_SIZE);
              const refs = chunk.map((id) =>
                db.collection('watchlist_monitor_snapshots').doc(id),
              );
              const snaps = await db.getAll(...refs);
              for (let j = 0; j < chunk.length; j += 1) {
                const id = chunk[j];
                const snap = snaps[j];
                result.set(id, snap?.exists ? (snap.data() as MonitorSnapshotDoc) : null);
              }
            }

            return result;
          },
        }
      : {}),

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

    commitWatchlistResults: async (payloads: WatchlistCommitPayload[]) => {
      if (payloads.length === 0) return;

      let batch = db.batch();
      let currentOpCount = 0;

      const flushCurrentBatch = async (): Promise<void> => {
        if (currentOpCount === 0) return;
        await batch.commit();
        batch = db.batch();
        currentOpCount = 0;
      };

      const matchLogRef = (entry: MonitorMatchLogEntry) => {
        const docId = buildDeterministicMatchLogId({
          watchlistId: entry.watchlistId,
          sourceRegister: entry.sourceRegister,
          erfNumber: entry.erfNumber,
          changeFingerprint: entry.changeHash || entry.changeSummary,
        });
        return db.collection('match_logs').doc(docId);
      };

      for (const payload of payloads) {
        const totalOpsForWatchlist = payload.entries.length + payload.snapshots.length;
        if (totalOpsForWatchlist === 0) continue;

        if (totalOpsForWatchlist <= FIRESTORE_BATCH_WRITE_LIMIT) {
          // Keep match_logs and monitor snapshots atomic in the same WriteBatch
          if (
            currentOpCount > 0 &&
            currentOpCount + totalOpsForWatchlist > FIRESTORE_BATCH_WRITE_LIMIT
          ) {
            await flushCurrentBatch();
          }
          for (const entry of payload.entries) {
            batch.set(matchLogRef(entry), entry);
          }
          for (const { snapshotId, snapshot } of payload.snapshots) {
            batch.set(db.collection('watchlist_monitor_snapshots').doc(snapshotId), snapshot);
          }
          currentOpCount += totalOpsForWatchlist;
        } else {
          // Single watchlist exceeds 500 writes: commit log chunks strictly before snapshots
          await flushCurrentBatch();
          let entryOffset = 0;
          while (payload.entries.length - entryOffset >= FIRESTORE_BATCH_WRITE_LIMIT) {
            const logBatch = db.batch();
            const chunk = payload.entries.slice(
              entryOffset,
              entryOffset + FIRESTORE_BATCH_WRITE_LIMIT,
            );
            for (const entry of chunk) {
              logBatch.set(matchLogRef(entry), entry);
            }
            await logBatch.commit();
            entryOffset += chunk.length;
          }

          const remainingEntries = payload.entries.length - entryOffset;
          if (remainingEntries + payload.snapshots.length > FIRESTORE_BATCH_WRITE_LIMIT) {
            if (remainingEntries > 0) {
              const tailLogBatch = db.batch();
              for (let i = entryOffset; i < payload.entries.length; i += 1) {
                tailLogBatch.set(matchLogRef(payload.entries[i]), payload.entries[i]);
              }
              await tailLogBatch.commit();
            }
            for (const { snapshotId, snapshot } of payload.snapshots) {
              if (currentOpCount >= FIRESTORE_BATCH_WRITE_LIMIT) {
                await flushCurrentBatch();
              }
              batch.set(db.collection('watchlist_monitor_snapshots').doc(snapshotId), snapshot);
              currentOpCount += 1;
            }
          } else {
            // Remaining entries + snapshots <= 500, so they fit in one batch
            for (let i = entryOffset; i < payload.entries.length; i += 1) {
              batch.set(matchLogRef(payload.entries[i]), payload.entries[i]);
              currentOpCount += 1;
            }
            for (const { snapshotId, snapshot } of payload.snapshots) {
              batch.set(db.collection('watchlist_monitor_snapshots').doc(snapshotId), snapshot);
              currentOpCount += 1;
            }
          }
        }
      }

      await flushCurrentBatch();
    },
  };
}
