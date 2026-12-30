/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.ts
 * PURPOSE:
 *   Server-side spatial watchlist monitoring service that polls live City of
 *   Cape Town Building Plan Approvals and Property/Zoning FeatureServers
 *   within a watchlist's validated EPSG:4326 bounding box, computes canonical
 *   64-char SHA-256 change hashes persisted in the unified
 *   `watchlist_monitor_snapshots/{watchlistId}__{register}` collection (with
 *   read-fallback to legacy `watchlist_monitor_state/{watchlistId}`), and
 *   writes idempotent, deterministic-ID unread `match_logs` entries via
 *   Firebase Admin SDK with source provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 bounding boxes via coordinateGuards (rejecting
 *     degenerate, out-of-range, and Null-Island extents).
 *   - Enforce ownerUid scoping and verify `/users/{ownerUid}.tenantId` before
 *     attaching tenantId or matching tenant-scoped erfs.
 *   - Query CoCT Building Plan Approvals via developmentPrecedentService and
 *     CoCT Property/Zoning via arcGisQuery concurrently using
 *     esriGeometryEnvelope (inSR=4326, outSR=4326) with an 8-second timeout.
 *   - Persist pruned, bounded per-register hashes in
 *     `watchlist_monitor_snapshots/{watchlistId}__{register}` after committing
 *     deterministic-ID `match_logs`, with read-fallback migration from legacy
 *     `watchlist_monitor_state/{watchlistId}`.
 *   - Support single-user on-demand runs (`POST /api/watchlists/monitor/run`)
 *     and bounded operator batch runs using `FieldPath.documentId()` cursor
 *     pagination, bounded concurrency, and an explicit wall-clock budget.
 *
 * ARCHITECTURE ROLE:
 *   Domain orchestration layer invoked by `src/server/routes/watchlistMonitorRoutes.ts`.
 *   Shares the canonical state contract (`functions/src/spatialMonitoringStateContract.ts`)
 *   with the authoritative scheduled runner (`scheduledSpatialMonitoringAgent`).
 *
 * KEY ELEMENTS:
 *   - runUserWatchlistMonitor()
 *   - runBatchWatchlistMonitor()
 *   - createFirestoreWatchlistMonitorStore()
 *   - WatchlistMonitorValidationError / WatchlistMonitorForbiddenError / WatchlistMonitorNotFoundError
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - firebase-admin/firestore (FieldPath, Firestore)
 *   - ../../../functions/src/spatialMonitoringStateContract.ts
 *   - ../../utils/coordinateGuards (validateWgs84Bbox, Wgs84Bbox)
 *   - ../../services/planning/developmentPrecedentService (queryBuildingPlanApprovalsInBbox)
 *   - ../../agent-core/tools/arcGisQuery (COCT_FEATURE_ENDPOINTS, queryFeatureServer)
 *
 * DATA FLOW:
 *   Input:  authenticated ownerUid (or batch cursor/limit), watchlist docs,
 *           optional bbox/externalRegisters overrides, upstream CoCT responses
 *   Output: deterministic-ID `match_logs` documents committed before pruned
 *           `watchlist_monitor_snapshots/{watchlistId}__{register}` baselines,
 *           and structured WatchlistMonitorRunSummary
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Consolidated onto unified `watchlist_monitor_snapshots`
 *     schema with `watchlist_monitor_state` read-fallback, stale-key pruning,
 *     entry cap, deterministic `match_logs` IDs, concurrent register polling,
 *     `FieldPath.documentId()` cursor pagination, bounded concurrency, and
 *     explicit wall-clock budget.
 *   - 2026-12-29: Initial implementation for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied ownerUid or tenantId; always resolve owner
 *     tenant membership from `/users/{ownerUid}`.
 *   - Keep upstream timeouts bounded at 8,000 ms and batch wall-clock budget
 *     well below Azure App Service's 230 s HTTP timeout.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import {
  LEGACY_MONITOR_STATE_COLLECTION,
  MAX_SNAPSHOT_RECORD_HASHES,
  MONITOR_SNAPSHOTS_COLLECTION,
  MONITOR_SNAPSHOT_SCHEMA_VERSION,
  buildDeterministicMatchLogId,
  buildSnapshotId,
  computeCanonicalSha256Hex,
  normalizeSnapshotDoc,
  pruneAndCapSnapshotState,
  type UnifiedMonitorSnapshotDoc,
} from '../../../functions/src/spatialMonitoringStateContract.ts';
import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards.ts';
import {
  queryBuildingPlanApprovalsInBbox,
  type BuildingPlanBboxRecord,
} from '../../services/planning/developmentPrecedentService.ts';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '../../agent-core/tools/arcGisQuery.ts';

export {
  LEGACY_MONITOR_STATE_COLLECTION,
  MAX_SNAPSHOT_RECORD_HASHES,
  MONITOR_SNAPSHOTS_COLLECTION,
  MONITOR_SNAPSHOT_SCHEMA_VERSION,
  buildDeterministicMatchLogId,
  buildSnapshotId,
  type UnifiedMonitorSnapshotDoc,
};

export type WatchlistRegisterName = 'building_plans' | 'zoning';

export const WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS = 8_000;
export const WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT = 20;
export const WATCHLIST_MONITOR_MAX_BATCH_LIMIT = 50;
export const WATCHLIST_MONITOR_MAX_CONCURRENCY = 5;
export const WATCHLIST_MONITOR_BATCH_TIME_BUDGET_MS = 120_000;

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
  filters: StoredWatchlistFilters;
}

export interface WatchlistMonitorStateDoc {
  watchlistId: string;
  ownerUid: string;
  lastCheckedAt: string;
  recordHashes: Record<string, string>;
}

export interface MonitorMatchLogEntry {
  watchlistId: string;
  ownerUid: string;
  tenantId?: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: false;
  sourceRegister: WatchlistRegisterName;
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
  getSnapshot?: (snapshotId: string) => Promise<UnifiedMonitorSnapshotDoc | null>;
  saveSnapshot?: (snapshotId: string, snapshot: UnifiedMonitorSnapshotDoc) => Promise<void>;
  /** Legacy read-fallback during migration from `watchlist_monitor_state`. */
  getMonitorState?: (watchlistId: string) => Promise<WatchlistMonitorStateDoc | null>;
  /** Legacy mock-store fallback only; Firestore store writes exclusively to `watchlist_monitor_snapshots`. */
  saveMonitorState?: (state: WatchlistMonitorStateDoc) => Promise<void>;
  commitMatchLogs: (entries: MonitorMatchLogEntry[]) => Promise<void>;
}

export interface WatchlistMonitorDeps {
  store: WatchlistMonitorStore;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxConcurrentWatchlists?: number;
  timeBudgetMs?: number;
}

export interface WatchlistCheckResult {
  watchlistId: string;
  ownerUid: string;
  skipped: boolean;
  skipReason?: string;
  registersChecked: WatchlistRegisterName[];
  createdMatchLogs: number;
  upstreamErrors: string[];
}

export interface UserMonitorRunRequest {
  ownerUid: string;
  watchlistId?: string;
  bbox?: unknown;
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
  budgetExhausted?: boolean;
  results: WatchlistCheckResult[];
  errors: Array<{ watchlistId: string; error: string }>;
}

function sha256Hex(payload: unknown): string {
  return computeCanonicalSha256Hex(payload);
}

function legacyUnsortedSha256Hex(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function hashMatchesPrevious(prevHash: string | undefined, canonicalHash: string, payload: unknown): boolean {
  if (!prevHash) return false;
  if (prevHash === canonicalHash) return true;
  return prevHash === legacyUnsortedSha256Hex(payload);
}

function parseExternalRegisters(raw: unknown): WatchlistRegisterName[] {
  if (!Array.isArray(raw)) {
    return ['building_plans', 'zoning'];
  }
  const valid = new Set<WatchlistRegisterName>();
  for (const item of raw) {
    if (item === 'building_plans' || item === 'zoning') {
      valid.add(item);
    }
  }
  return valid.size > 0 ? Array.from(valid) : ['building_plans', 'zoning'];
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function matchesAllotmentFilter(filters: StoredWatchlistFilters, suburb: string): boolean {
  const targets: string[] = [];
  if (typeof filters.allotmentArea === 'string' && filters.allotmentArea.trim()) {
    targets.push(filters.allotmentArea.trim().toLowerCase());
  }
  if (Array.isArray(filters.allotmentAreas)) {
    for (const area of filters.allotmentAreas) {
      if (typeof area === 'string' && area.trim()) {
        targets.push(area.trim().toLowerCase());
      }
    }
  }
  if (targets.length === 0) return true;
  const candidate = suburb.trim().toLowerCase();
  if (!candidate || candidate === 'unknown') return true;
  return targets.some((t) => candidate === t || candidate.includes(t) || t.includes(candidate));
}

function matchesZoningFilter(filters: StoredWatchlistFilters, zoningValue: string): boolean {
  const targets: string[] = [];
  if (typeof filters.zoning === 'string' && filters.zoning.trim()) {
    targets.push(filters.zoning.trim().toLowerCase());
  }
  if (Array.isArray(filters.zonings)) {
    for (const z of filters.zonings) {
      if (typeof z === 'string' && z.trim()) {
        targets.push(z.trim().toLowerCase());
      }
    }
  }
  if (targets.length === 0) return true;
  const candidate = zoningValue.trim().toLowerCase();
  if (!candidate) return false;
  return targets.some((t) => candidate.includes(t));
}

function buildBuildingPlanSummary(record: BuildingPlanBboxRecord, isUpdate: boolean): string {
  const action = isUpdate ? 'Updated building plan' : 'New building plan';
  const stageLabel = record.approvalDate
    ? `approved ${record.approvalDate}`
    : record.submissionDate
      ? `submitted ${record.submissionDate}`
      : record.stage;
  const work = record.workDescription || record.caseType || 'Building work';
  return `${action} (${record.caseId}): ${work} — ${stageLabel}`;
}

interface DetectedRegisterChange {
  key: string;
  hash: string;
  erfNumber: string;
  allotmentArea: string;
  sourceRegister: WatchlistRegisterName;
  changeSummary: string;
  retrievedAt: string;
}

async function detectBuildingPlanChanges(
  bbox: Wgs84Bbox,
  filters: StoredWatchlistFilters,
  previousHashes: Record<string, string>,
  deps: { fetchImpl?: typeof fetch; now: () => Date; timeoutMs: number },
): Promise<{
  changes: DetectedRegisterChange[];
  nextHashes: Record<string, string>;
  upstreamError?: string;
}> {
  const result = await queryBuildingPlanApprovalsInBbox(bbox, {
    fetchImpl: deps.fetchImpl,
    now: deps.now,
    timeoutMs: deps.timeoutMs,
  });

  if (result.unavailableReason) {
    return {
      changes: [],
      nextHashes: {},
      upstreamError: `building_plans:${result.unavailableReason}`,
    };
  }

  const changes: DetectedRegisterChange[] = [];
  const nextHashes: Record<string, string> = {};

  for (const record of result.records) {
    if (!matchesAllotmentFilter(filters, record.suburb)) {
      continue;
    }
    const key = `building_plans:${record.caseId}`;
    const hashPayload = {
      caseId: record.caseId,
      erfNumber: record.erfNumber,
      suburb: record.suburb,
      stage: record.stage,
      submissionDate: record.submissionDate,
      approvalDate: record.approvalDate,
      commencementDate: record.commencementDate,
      completionDate: record.completionDate,
      workDescription: record.workDescription,
      areaNewWorkSqm: record.areaNewWorkSqm,
    };
    const hash = sha256Hex(hashPayload);
    nextHashes[key] = hash;

    const prevHash = previousHashes[key];
    if (!hashMatchesPrevious(prevHash, hash, hashPayload)) {
      changes.push({
        key,
        hash,
        erfNumber: record.erfNumber,
        allotmentArea: record.suburb || 'Unknown',
        sourceRegister: 'building_plans',
        changeSummary: buildBuildingPlanSummary(record, Boolean(prevHash)),
        retrievedAt: result.retrievedAt,
      });
    }
  }

  return { changes, nextHashes };
}

async function detectZoningChanges(
  bbox: Wgs84Bbox,
  filters: StoredWatchlistFilters,
  previousHashes: Record<string, string>,
  deps: { fetchImpl: typeof fetch; now: () => Date; timeoutMs: number },
): Promise<{
  changes: DetectedRegisterChange[];
  nextHashes: Record<string, string>;
  upstreamError?: string;
}> {
  const retrievedAt = deps.now().toISOString();
  try {
    const [zoningFc, parcelsFc] = await Promise.all([
      queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.zoning,
        { bbox, maxFeatures: 100, timeoutMs: deps.timeoutMs },
        deps.fetchImpl,
      ),
      queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          bbox,
          outFields: ['SL_LAND_PRCL_KEY', 'PRTY_NMBR', 'OFC_SBRB_NAME', 'ZONING'],
          maxFeatures: 100,
          timeoutMs: deps.timeoutMs,
        },
        deps.fetchImpl,
      ).catch(() => ({ type: 'FeatureCollection' as const, features: [] })),
    ]);

    const parcelByKey = new Map<string, { erfNumber: string; suburb: string }>();
    for (const pf of parcelsFc.features ?? []) {
      const props = (pf.properties ?? {}) as Record<string, unknown>;
      const joinKey = normalizeText(props.SL_LAND_PRCL_KEY ?? props.sl_land_prcl_key);
      const erfNumber = normalizeText(props.PRTY_NMBR ?? props.ERF_NUMBER ?? props.erfNumber);
      const suburb = normalizeText(props.OFC_SBRB_NAME ?? props.SUBURB ?? props.allotmentArea);
      if (joinKey && erfNumber) {
        parcelByKey.set(joinKey, { erfNumber, suburb: suburb || 'Unknown' });
      }
    }

    const changes: DetectedRegisterChange[] = [];
    const nextHashes: Record<string, string> = {};

    for (const feature of zoningFc.features ?? []) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const joinKey = normalizeText(props.SL_LAND_PRCL_KEY ?? props.sl_land_prcl_key);
      const objectId = props.OBJECTID ?? props.objectid ?? feature.id;
      const zoneCode =
        normalizeText(props.ZONING_CODE) ||
        normalizeText(props.CODE) ||
        normalizeText(props.ZONING) ||
        normalizeText(props.INT_ZONE_CODE) ||
        normalizeText(props.LU_IZNG_CD_KEY);
      const zoneDesc =
        normalizeText(props.INT_ZONE_DESC) ||
        normalizeText(props.ZONE_DESC) ||
        zoneCode ||
        'Zoning record';

      if (!zoneCode && !zoneDesc) continue;
      if (!matchesZoningFilter(filters, `${zoneCode} ${zoneDesc}`)) {
        continue;
      }

      const linkedParcel = joinKey ? parcelByKey.get(joinKey) : undefined;
      const erfNumber =
        normalizeText(props.PRTY_NMBR ?? props.ERF_NUMBER ?? props.erfNumber) ||
        linkedParcel?.erfNumber ||
        joinKey ||
        (objectId != null ? String(objectId) : '');
      if (!erfNumber) continue;

      const suburb =
        normalizeText(props.OFC_SBRB_NAME ?? props.SUBURB ?? props.allotmentArea) ||
        linkedParcel?.suburb ||
        'Unknown';

      if (!matchesAllotmentFilter(filters, suburb)) {
        continue;
      }

      const recordId = joinKey || erfNumber || String(objectId ?? 'unknown');
      const key = `zoning:${recordId}`;
      const hashPayload = {
        recordId,
        erfNumber,
        zoneCode,
        zoneDesc,
        suburb,
      };
      const hash = sha256Hex(hashPayload);
      nextHashes[key] = hash;

      const prevHash = previousHashes[key];
      if (!hashMatchesPrevious(prevHash, hash, hashPayload)) {
        const label = zoneCode && zoneDesc !== zoneCode ? `${zoneCode} (${zoneDesc})` : zoneDesc;
        changes.push({
          key,
          hash,
          erfNumber,
          allotmentArea: suburb,
          sourceRegister: 'zoning',
          changeSummary: prevHash
            ? `Zoning updated to ${label}`
            : `Zoning change detected: ${label}`,
          retrievedAt,
        });
      }
    }

    return { changes, nextHashes };
  } catch (error) {
    const reason =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
        ? 'timeout'
        : 'upstream_error';
    return {
      changes: [],
      nextHashes: {},
      upstreamError: `zoning:${reason}`,
    };
  }
}

async function evaluateWatchlist(
  watchlist: StoredWatchlist,
  bboxOverride: unknown,
  registersOverride: unknown,
  deps: WatchlistMonitorDeps,
): Promise<WatchlistCheckResult> {
  const now = deps.now ?? (() => new Date());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS;

  const rawBbox = bboxOverride !== undefined ? bboxOverride : watchlist.filters?.bbox;
  if (rawBbox === undefined || rawBbox === null) {
    return {
      watchlistId: watchlist.id,
      ownerUid: watchlist.ownerUid,
      skipped: true,
      skipReason: 'no_bbox',
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  const bboxValidation = validateWgs84Bbox(rawBbox);
  if (!bboxValidation.valid) {
    throw new WatchlistMonitorValidationError(bboxValidation.reason);
  }
  const bbox = bboxValidation.bbox;

  const registers = parseExternalRegisters(
    registersOverride !== undefined ? registersOverride : watchlist.filters?.externalRegisters,
  );

  // Verify owner tenant membership via /users/{ownerUid} before writing match_logs
  const verifiedOwnerTenantId = await deps.store.getUserTenantId(watchlist.ownerUid);

  let legacyStatePromise: Promise<WatchlistMonitorStateDoc | null> | null = null;
  const resolveLegacyState = async (): Promise<WatchlistMonitorStateDoc | null> => {
    if (!deps.store.getMonitorState) {
      return null;
    }
    if (!legacyStatePromise) {
      legacyStatePromise = deps.store.getMonitorState(watchlist.id).catch(() => null);
    }
    return legacyStatePromise;
  };

  const matchedAt = now().toISOString();
  const upstreamErrors: string[] = [];
  let createdMatchLogs = 0;
  const legacyCombinedHashes: Record<string, string> = {};
  let hasLegacyFallbackWrite = false;

  // Poll per-watchlist registers concurrently; commit match_logs BEFORE updating snapshot state
  await Promise.all(
    registers.map(async (register) => {
      const snapshotId = buildSnapshotId(watchlist.id, register);
      const rawPrevSnapshot = deps.store.getSnapshot
        ? await deps.store.getSnapshot(snapshotId)
        : null;
      const legacyState = rawPrevSnapshot ? null : await resolveLegacyState();
      const prevSnapshot = normalizeSnapshotDoc(
        rawPrevSnapshot as unknown as Record<string, unknown> | null,
        register,
        legacyState,
      );
      const previousHashes = prevSnapshot?.recordHashes ?? {};

      const pollResult =
        register === 'building_plans'
          ? await detectBuildingPlanChanges(bbox, watchlist.filters ?? {}, previousHashes, {
              fetchImpl,
              now,
              timeoutMs,
            })
          : await detectZoningChanges(bbox, watchlist.filters ?? {}, previousHashes, {
              fetchImpl,
              now,
              timeoutMs,
            });

      if (pollResult.upstreamError) {
        upstreamErrors.push(pollResult.upstreamError);
        if (deps.store.saveSnapshot) {
          const preservedSnapshot: UnifiedMonitorSnapshotDoc = {
            schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
            watchlistId: watchlist.id,
            ownerUid: watchlist.ownerUid,
            ...(verifiedOwnerTenantId ? { tenantId: verifiedOwnerTenantId } : {}),
            register,
            recordHashes: prevSnapshot?.recordHashes ?? {},
            recordCount: Object.keys(prevSnapshot?.recordHashes ?? {}).length,
            ...(prevSnapshot?.truncated ? { truncated: true } : {}),
            lastRunAt: matchedAt,
            ...(prevSnapshot?.lastSuccessAt ? { lastSuccessAt: prevSnapshot.lastSuccessAt } : {}),
            lastError: pollResult.upstreamError,
            status: 'error',
          };
          try {
            await deps.store.saveSnapshot(snapshotId, preservedSnapshot);
          } catch (saveErr: unknown) {
            console.error(
              `[watchlistMonitorService] Failed to persist error snapshot ${snapshotId}:`,
              saveErr instanceof Error ? saveErr.message : String(saveErr),
            );
          }
        }
        return;
      }

      const entries: MonitorMatchLogEntry[] = pollResult.changes.map((change) => {
        const entry: MonitorMatchLogEntry = {
          watchlistId: watchlist.id,
          ownerUid: watchlist.ownerUid,
          erfNumber: change.erfNumber,
          allotmentArea: change.allotmentArea,
          matchedAt,
          read: false,
          sourceRegister: change.sourceRegister,
          changeSummary: change.changeSummary,
          retrievedAt: change.retrievedAt,
          changeHash: change.hash,
        };
        if (verifiedOwnerTenantId) {
          entry.tenantId = verifiedOwnerTenantId;
        }
        return entry;
      });

      // Commit deterministic-ID match_logs BEFORE updating snapshot state
      if (entries.length > 0) {
        await deps.store.commitMatchLogs(entries);
        createdMatchLogs += entries.length;
      }

      // Prune stale keys and cap entries well below 1 MiB
      const pruned = pruneAndCapSnapshotState(pollResult.nextHashes);

      if (deps.store.saveSnapshot) {
        const nextSnapshot: UnifiedMonitorSnapshotDoc = {
          schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
          watchlistId: watchlist.id,
          ownerUid: watchlist.ownerUid,
          ...(verifiedOwnerTenantId ? { tenantId: verifiedOwnerTenantId } : {}),
          register,
          recordHashes: pruned.recordHashes,
          recordCount: pruned.recordCount,
          ...(pruned.truncated ? { truncated: true } : {}),
          lastRunAt: matchedAt,
          lastSuccessAt: matchedAt,
          lastError: null,
          status: 'ok',
        };
        await deps.store.saveSnapshot(snapshotId, nextSnapshot);
      } else {
        Object.assign(legacyCombinedHashes, pruned.recordHashes);
        hasLegacyFallbackWrite = true;
      }
    }),
  );

  // Backward-compatibility write path for legacy mock stores that do not implement saveSnapshot
  if (hasLegacyFallbackWrite && !deps.store.saveSnapshot && deps.store.saveMonitorState) {
    await deps.store.saveMonitorState({
      watchlistId: watchlist.id,
      ownerUid: watchlist.ownerUid,
      lastCheckedAt: matchedAt,
      recordHashes: legacyCombinedHashes,
    });
  }

  return {
    watchlistId: watchlist.id,
    ownerUid: watchlist.ownerUid,
    skipped: false,
    registersChecked: registers,
    createdMatchLogs,
    upstreamErrors,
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

  // Validate explicit bbox override up front before reading watchlists
  if (request.bbox !== undefined && request.bbox !== null) {
    const validation = validateWgs84Bbox(request.bbox);
    if (!validation.valid) {
      throw new WatchlistMonitorValidationError(validation.reason);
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

  const results: WatchlistCheckResult[] = [];
  let createdMatchLogs = 0;

  for (const wl of targetWatchlists) {
    if (wl.ownerUid !== ownerUid) {
      continue;
    }
    const result = await evaluateWatchlist(wl, request.bbox, request.externalRegisters, deps);
    results.push(result);
    createdMatchLogs += result.createdMatchLogs;
  }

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
  const timeBudgetMs =
    typeof deps.timeBudgetMs === 'number' && Number.isFinite(deps.timeBudgetMs) && deps.timeBudgetMs > 0
      ? deps.timeBudgetMs
      : WATCHLIST_MONITOR_BATCH_TIME_BUDGET_MS;
  const maxConcurrent = Math.max(
    1,
    Math.min(
      typeof deps.maxConcurrentWatchlists === 'number' && Number.isFinite(deps.maxConcurrentWatchlists)
        ? Math.floor(deps.maxConcurrentWatchlists)
        : WATCHLIST_MONITOR_MAX_CONCURRENCY,
      WATCHLIST_MONITOR_MAX_BATCH_LIMIT,
    ),
  );

  const rawLimit = typeof request.limit === 'number' && Number.isFinite(request.limit)
    ? Math.floor(request.limit)
    : WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), WATCHLIST_MONITOR_MAX_BATCH_LIMIT);

  const { watchlists, nextCursor: pageNextCursor } = await deps.store.listAlertEnabledWatchlistsBatch(
    limit,
    request.cursor,
  );

  const results: WatchlistCheckResult[] = [];
  const errors: Array<{ watchlistId: string; error: string }> = [];
  let createdMatchLogs = 0;
  let processed = 0;
  let lastProcessedId: string | null = null;
  let budgetExhausted = false;

  for (let i = 0; i < watchlists.length; i += maxConcurrent) {
    if (i > 0 && now().getTime() - startedAtMs >= timeBudgetMs) {
      budgetExhausted = true;
      break;
    }

    const wave = watchlists.slice(i, i + maxConcurrent);
    const waveOutcomes = await Promise.all(
      wave.map(async (wl) => {
        try {
          const result = await evaluateWatchlist(wl, undefined, undefined, deps);
          return { ok: true as const, wl, result };
        } catch (err) {
          return {
            ok: false as const,
            wl,
            error: err instanceof Error ? err.message : 'Failed to evaluate watchlist.',
          };
        }
      }),
    );

    for (const outcome of waveOutcomes) {
      processed += 1;
      lastProcessedId = outcome.wl.id;
      if (outcome.ok) {
        results.push(outcome.result);
        createdMatchLogs += outcome.result.createdMatchLogs;
      } else {
        errors.push({
          watchlistId: outcome.wl.id,
          error: outcome.error,
        });
      }
    }
  }

  const nextCursor = budgetExhausted ? lastProcessedId : pageNextCursor;

  return {
    processed,
    createdMatchLogs,
    nextCursor,
    budgetExhausted,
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
    filters: (raw.filters && typeof raw.filters === 'object'
      ? raw.filters
      : {}) as StoredWatchlistFilters,
  };
}

export function createFirestoreWatchlistMonitorStore(db: Firestore): WatchlistMonitorStore {
  const tenantCache = new Map<string, string | null>();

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
        .get();
      return snap.docs.map((d) =>
        toStoredWatchlist(d.id, d.data() as Record<string, unknown> | undefined),
      );
    },

    listAlertEnabledWatchlistsBatch: async (limit: number, cursor?: string) => {
      // Resilient cursor pagination by FieldPath.documentId() — survives deleted cursor docs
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

    getUserTenantId: async (ownerUid: string) => {
      if (tenantCache.has(ownerUid)) {
        return tenantCache.get(ownerUid) ?? null;
      }
      const userSnap = await db.collection('users').doc(ownerUid).get();
      if (!userSnap.exists) {
        tenantCache.set(ownerUid, null);
        return null;
      }
      const rawTenant = userSnap.data()?.tenantId;
      const tenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
      tenantCache.set(ownerUid, tenantId);
      return tenantId;
    },

    getSnapshot: async (snapshotId: string) => {
      const snap = await db.collection(MONITOR_SNAPSHOTS_COLLECTION).doc(snapshotId).get();
      if (!snap.exists) return null;
      return snap.data() as UnifiedMonitorSnapshotDoc;
    },

    saveSnapshot: async (snapshotId: string, snapshot: UnifiedMonitorSnapshotDoc) => {
      // Full overwrite prunes stale record keys on every successful poll
      await db.collection(MONITOR_SNAPSHOTS_COLLECTION).doc(snapshotId).set(snapshot);
    },

    getMonitorState: async (watchlistId: string) => {
      // Read-only migration fallback for legacy `watchlist_monitor_state/{watchlistId}` docs
      const snap = await db.collection(LEGACY_MONITOR_STATE_COLLECTION).doc(watchlistId).get();
      if (!snap.exists) return null;
      const data = snap.data() as Record<string, unknown> | undefined;
      return {
        watchlistId,
        ownerUid: typeof data?.ownerUid === 'string' ? data.ownerUid : '',
        lastCheckedAt: typeof data?.lastCheckedAt === 'string' ? data.lastCheckedAt : '',
        recordHashes:
          data?.recordHashes && typeof data.recordHashes === 'object'
            ? (data.recordHashes as Record<string, string>)
            : {},
      };
    },

    commitMatchLogs: async (entries: MonitorMatchLogEntry[]) => {
      const CHUNK_SIZE = 500;
      for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
        const chunk = entries.slice(i, i + CHUNK_SIZE);
        const batch = db.batch();
        for (const entry of chunk) {
          const docId = buildDeterministicMatchLogId({
            watchlistId: entry.watchlistId,
            sourceRegister: entry.sourceRegister,
            erfNumber: entry.erfNumber,
            changeHash: entry.changeHash,
          });
          const ref = db.collection('match_logs').doc(docId);
          batch.set(ref, entry);
        }
        await batch.commit();
      }
    },
  };
}
